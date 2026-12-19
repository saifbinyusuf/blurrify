import {
  ALL_FORMATS,
  AudioSampleSink,
  AudioSampleSource,
  BlobSource,
  BufferTarget,
  EncodedAudioPacketSource,
  EncodedPacket,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  Mp4OutputFormat,
  Output,
  Quality,
  StreamTarget,
  WebMOutputFormat,
  canEncodeAudio,
  type AudioSample,
  type Rotation,
  type StreamTargetChunk,
} from 'mediabunny';
import {
  AdaptiveFrameSampler,
  SCENE_CUT_GRID_SIZE,
  SceneCutDetector,
  getAdaptiveSampleFps,
  getMotionAdaptiveSampleRates,
} from '../ml/sceneCut';
import { resolveBlurRegionsForFrame } from '../render/filterTracks';
import { BlurCompositor } from '../render/webglBlur';
import type {
  ExecutionBackend,
  ExportAudioMode,
  ExportOptions,
  PresetMode,
  QualityTier,
  ScanResult,
  WorkerProgressEvent,
} from '../types/pipeline';
import type {
  MlToVideoMessage,
  VideoToMlMessage,
} from '../types/videoWorker';
import {
  buildExportFilename,
  computeExportDimensions,
  computeTargetVideoBitrate,
  selectVideoEncoderConfig,
} from '../video/exportHelpers';

export type VideoWorkerRequest =
  | {
      type: 'scanPass1';
      id: string;
      mediaId: string;
      file: File;
      preset: PresetMode;
      tier: QualityTier;
      temporalPaddingSec: number;
      sampleFpsOverride?: number;
      port: MessagePort;
    }
  | {
      type: 'exportPass2';
      id: string;
      file: File;
      scanResult: ScanResult;
      exportOptions: ExportOptions;
      suggestedFilename?: string;
      fileHandle?: FileSystemFileHandle;
    }
  | {
      type: 'cancel';
      id: string;
    };

export interface VideoExportWorkerPayload {
  buffer: ArrayBuffer | null;
  filename: string;
  mimeType: string;
  container: 'mp4' | 'webm';
  codec: string;
  codecLabel: string;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  downscaled: boolean;
  adjustedOddDimensions: boolean;
  durationSec: number;
  encodedFrames: number;
  sizeBytes: number;
  exportMs: number;
  renderer: 'webgl2' | 'canvas2d';
  audioMode: ExportAudioMode;
  audioCodec: string | null;
  streamedToDisk: boolean;
}

export type VideoWorkerResponse =
  | {
      type: 'progress';
      id: string;
      event: WorkerProgressEvent;
    }
  | {
      type: 'scanPass1Complete';
      id: string;
    }
  | {
      type: 'exportPass2Complete';
      id: string;
      payload: VideoExportWorkerPayload;
    }
  | {
      type: 'error';
      id: string;
      message: string;
      aborted?: boolean;
    };

interface WorkerGlobalLike {
  postMessage: (message: VideoWorkerResponse, transfer?: Transferable[]) => void;
  onmessage: ((event: MessageEvent<VideoWorkerRequest>) => void) | null;
}

const workerScope = self as unknown as WorkerGlobalLike;
const activeCancels = new Map<string, () => void>();
const earlyCancelledIds = new Set<string>();
let queue: Promise<void> = Promise.resolve();

const MAX_DECODE_QUEUE_SIZE = 8;
const MAX_ENCODE_QUEUE_SIZE = 8;
const MAX_PENDING_MUX_PACKETS = 16;
const MAX_INFLIGHT_ML_FRAMES = 2;
const KEYFRAME_INTERVAL_SEC = 2.0;
const SCENE_CUT_MIN_KEYFRAME_GAP_SEC = 0.5;
const STREAM_TARGET_CHUNK_SIZE = 16 * 1024 * 1024;

function emitProgress(id: string, event: WorkerProgressEvent): void {
  workerScope.postMessage({ type: 'progress', id, event });
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

function computeMlDimensions(
  displayW: number,
  displayH: number,
  tier: QualityTier,
): { width: number; height: number } {
  const maxLongSide = tier === 'high' ? 1920 : 1280;
  const safeW = Math.max(16, Math.round(displayW));
  const safeH = Math.max(16, Math.round(displayH));
  const longSide = Math.max(safeW, safeH);
  if (longSide <= maxLongSide) {
    return { width: safeW, height: safeH };
  }
  const scale = maxLongSide / longSide;
  return {
    width: Math.max(16, Math.round(safeW * scale)),
    height: Math.max(16, Math.round(safeH * scale)),
  };
}

function drawRotatedVideoFrame(
  ctx: OffscreenCanvasRenderingContext2D,
  frame: VideoFrame,
  outW: number,
  outH: number,
  rotation: Rotation,
): void {
  if (rotation === 0) {
    ctx.drawImage(frame, 0, 0, outW, outH);
    return;
  }

  ctx.save();
  if (rotation === 90) {
    ctx.translate(outW, 0);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(frame, 0, 0, outH, outW);
  } else if (rotation === 180) {
    ctx.translate(outW, outH);
    ctx.rotate(Math.PI);
    ctx.drawImage(frame, 0, 0, outW, outH);
  } else {
    ctx.translate(0, outH);
    ctx.rotate(-Math.PI / 2);
    ctx.drawImage(frame, 0, 0, outH, outW);
  }
  ctx.restore();
}

async function handleScanPass1(
  req: Extract<VideoWorkerRequest, { type: 'scanPass1' }>,
): Promise<void> {
  const port = req.port;
  let aborted = false;
  let finishedSent = false;
  let portClosed = false;
  let input: Input | null = null;
  let decoder: VideoDecoder | null = null;

  let mlReadyResolve: ((backend: ExecutionBackend) => void) | null = null;
  let mlReadyReject: ((err: Error) => void) | null = null;
  let mlReadyBackend: ExecutionBackend | null = null;
  let mlError: Error | null = null;
  let decoderError: Error | null = null;
  let inFlightMlFrames = 0;
  let lastCompletedTimestampSec = 0;
  let latestTrackCount = 0;

  let backpressureResolvers: Array<() => void> = [];
  const wakeBackpressure = () => {
    if (backpressureResolvers.length === 0) return;
    const pending = backpressureResolvers;
    backpressureResolvers = [];
    for (const resolve of pending) resolve();
  };

  const waitForBackpressureRelief = (timeoutMs = 50): Promise<void> =>
    new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      backpressureResolvers.push(done);
    });

  const cancel = () => {
    if (aborted) return;
    aborted = true;
    mlReadyReject?.(new DOMException('Video scan cancelled', 'AbortError'));
    mlReadyResolve = null;
    mlReadyReject = null;
    wakeBackpressure();
  };
  activeCancels.set(req.id, cancel);

  const safePostPort = (msg: VideoToMlMessage) => {
    if (portClosed) return;
    try {
      port.postMessage(msg);
    } catch {
      // Port already closed
    }
  };

  const mlReadyPromise = new Promise<ExecutionBackend>((resolve, reject) => {
    mlReadyResolve = resolve;
    mlReadyReject = reject;
  });
  void mlReadyPromise.catch(() => {});

  port.onmessage = (event: MessageEvent<MlToVideoMessage>) => {
    const msg = event.data;
    if (msg.type === 'mlReady') {
      mlReadyBackend = msg.backend;
      mlReadyResolve?.(msg.backend);
      mlReadyResolve = null;
      mlReadyReject = null;
      return;
    }
    if (msg.type === 'frameDone') {
      inFlightMlFrames = Math.max(0, inFlightMlFrames - 1);
      lastCompletedTimestampSec = Math.max(
        lastCompletedTimestampSec,
        msg.timestampSec,
      );
      latestTrackCount = msg.trackCount;
      wakeBackpressure();
      return;
    }
    if (msg.type === 'mlError') {
      const err = msg.aborted
        ? new DOMException(msg.message || 'Video scan cancelled', 'AbortError')
        : new Error(msg.message || 'ML worker error');
      mlError = err;
      mlReadyReject?.(err);
      mlReadyResolve = null;
      mlReadyReject = null;
      wakeBackpressure();
    }
  };

  try {
    if (earlyCancelledIds.delete(req.id)) {
      aborted = true;
      throw new DOMException('Video scan cancelled', 'AbortError');
    }
    if (typeof VideoDecoder === 'undefined') {
      throw new Error(
        'WebCodecs VideoDecoder is not available in this browser.',
      );
    }
    if (typeof OffscreenCanvas === 'undefined') {
      throw new Error(
        'OffscreenCanvas is not available in this browser worker.',
      );
    }

    // Wait for ML worker to finish loading ONNX models before demuxing frames
    const activeBackend = await mlReadyPromise;
    if (aborted) {
      throw new DOMException('Video scan cancelled', 'AbortError');
    }

    input = new Input({
      source: new BlobSource(req.file),
      formats: ALL_FORMATS,
    });

    const videoTrack = await input.getPrimaryVideoTrack();
    if (!videoTrack) {
      throw new Error('No decodable video track found in this file.');
    }

    const decoderConfig = await videoTrack.getDecoderConfig();
    if (!decoderConfig) {
      throw new Error('Unable to determine video decoder configuration.');
    }

    const support = await VideoDecoder.isConfigSupported(decoderConfig);
    if (!support.supported) {
      const codecLabel = (await videoTrack.getCodec()) ?? decoderConfig.codec;
      throw new Error(
        `This browser cannot decode the video codec (${codecLabel}) via WebCodecs.`,
      );
    }

    const rawDuration = await input
      .computeDuration()
      .catch(() => videoTrack.computeDuration().catch(() => 0));
    const displayW =
      (await videoTrack.getDisplayWidth().catch(() => 0)) ||
      (await videoTrack.getCodedWidth().catch(() => 0)) ||
      640;
    const displayH =
      (await videoTrack.getDisplayHeight().catch(() => 0)) ||
      (await videoTrack.getCodedHeight().catch(() => 0)) ||
      360;
    const rotation = await videoTrack.getRotation().catch((): Rotation => 0);

    const stats = await videoTrack.computePacketStats(120).catch(() => null);
    const sourceFps =
      stats &&
      Number.isFinite(stats.averagePacketRate) &&
      stats.averagePacketRate > 0 &&
      stats.averagePacketRate <= 240
        ? stats.averagePacketRate
        : 30;

    const sampleFps =
      req.sampleFpsOverride ??
      getAdaptiveSampleFps(req.preset, req.tier, sourceFps);
    const estimatedTotalFrames = Math.max(
      1,
      Math.round(Math.max(rawDuration, 1) * sourceFps),
    );

    const { width: mlW, height: mlH } = computeMlDimensions(
      displayW,
      displayH,
      req.tier,
    );

    const cutCanvas = new OffscreenCanvas(
      SCENE_CUT_GRID_SIZE,
      SCENE_CUT_GRID_SIZE,
    );
    const cutCtx = cutCanvas.getContext('2d', { willReadFrequently: true });
    if (!cutCtx) {
      throw new Error('Failed to create 2D context for scene-cut detection.');
    }

    const mlCanvas = new OffscreenCanvas(mlW, mlH);
    const mlCtx = mlCanvas.getContext('2d');
    if (!mlCtx) {
      throw new Error('Failed to create 2D context for video frame sampling.');
    }

    const sceneCutDetector = new SceneCutDetector();
    const sampler =
      req.sampleFpsOverride !== undefined
        ? new AdaptiveFrameSampler(req.sampleFpsOverride)
        : new AdaptiveFrameSampler(
            getMotionAdaptiveSampleRates(req.preset, req.tier, sourceFps),
          );
    const sceneCutTimestampsSec: number[] = [];

    let decodedFrames = 0;
    let sampledFrames = 0;
    let lastFrameTimestampSec = 0;
    const scanStartMs = performance.now();
    let lastProgressAt = 0;

    const reportProgress = (force = false) => {
      const now = performance.now();
      if (!force && now - lastProgressAt < 120) return;
      lastProgressAt = now;

      const effectiveDuration = Math.max(rawDuration, lastFrameTimestampSec, 0.001);
      const progressSec =
        sampledFrames > 0 && lastCompletedTimestampSec > 0
          ? lastCompletedTimestampSec
          : lastFrameTimestampSec * 0.05;
      const ratio = Math.max(0, Math.min(0.99, progressSec / effectiveDuration));
      const elapsedSec = Math.max(0.05, (now - scanStartMs) / 1000);
      const fps = decodedFrames / elapsedSec;
      const etaSec =
        ratio > 0.02 ? (elapsedSec * (1 - ratio)) / ratio : undefined;

      emitProgress(req.id, {
        phase: 'scanning',
        percent: Math.round(ratio * 100),
        processedFrames: decodedFrames,
        totalFrames: rawDuration > 0 ? estimatedTotalFrames : undefined,
        fps: Number.isFinite(fps) ? Math.round(fps * 10) / 10 : undefined,
        etaSec:
          etaSec !== undefined && Number.isFinite(etaSec)
            ? Math.max(0, Math.round(etaSec))
            : undefined,
        detail: `${mlReadyBackend ?? activeBackend} · ${sampledFrames} sampled · ${sceneCutTimestampsSec.length} cuts · ${latestTrackCount} tracks`,
      });
    };

    decoder = new VideoDecoder({
      output: (frame: VideoFrame) => {
        try {
          if (aborted || decoderError || mlError) return;
          const timestampSec = frame.timestamp / 1_000_000;
          if (!Number.isFinite(timestampSec) || timestampSec < 0) return;

          decodedFrames += 1;
          if (timestampSec > lastFrameTimestampSec) {
            lastFrameTimestampSec = timestampSec;
          }

          drawRotatedVideoFrame(
            cutCtx,
            frame,
            SCENE_CUT_GRID_SIZE,
            SCENE_CUT_GRID_SIZE,
            rotation,
          );
          const cutRgba = cutCtx.getImageData(
            0,
            0,
            SCENE_CUT_GRID_SIZE,
            SCENE_CUT_GRID_SIZE,
          ).data;
          const cutEval = sceneCutDetector.evaluateFrame(cutRgba, timestampSec);
          if (cutEval.isSceneCut) {
            sceneCutTimestampsSec.push(timestampSec);
          }

          if (
            sampler.shouldSample(
              timestampSec,
              cutEval.isSceneCut,
              cutEval.spatialMad,
            )
          ) {
            drawRotatedVideoFrame(mlCtx, frame, mlW, mlH, rotation);
            const bitmap = mlCanvas.transferToImageBitmap();
            const seq = sampledFrames;
            sampledFrames += 1;
            inFlightMlFrames += 1;
            port.postMessage(
              {
                type: 'frame',
                seq,
                timestampSec,
                isSceneCut: cutEval.isSceneCut,
                bitmap,
              } satisfies VideoToMlMessage,
              [bitmap],
            );
          }
        } catch (err) {
          decoderError = err instanceof Error ? err : new Error(String(err));
          wakeBackpressure();
        } finally {
          frame.close();
        }
      },
      error: (err) => {
        decoderError = err instanceof Error ? err : new Error(String(err));
        wakeBackpressure();
      },
    });

    decoder.ondequeue = () => wakeBackpressure();
    decoder.configure(decoderConfig);

    emitProgress(req.id, {
      phase: 'scanning',
      percent: 0,
      processedFrames: 0,
      totalFrames: rawDuration > 0 ? estimatedTotalFrames : undefined,
      detail: `${activeBackend} · 0 sampled · 0 cuts · 0 tracks`,
    });

    const sink = new EncodedPacketSink(videoTrack);
    let sawKeyframe = false;

    for await (const packet of sink.packets()) {
      if (aborted || decoderError || mlError) break;

      if (!sawKeyframe) {
        if (packet.type !== 'key') continue;
        sawKeyframe = true;
      }

      while (
        !aborted &&
        !decoderError &&
        !mlError &&
        (decoder.decodeQueueSize >= MAX_DECODE_QUEUE_SIZE ||
          inFlightMlFrames >= MAX_INFLIGHT_ML_FRAMES)
      ) {
        reportProgress(false);
        await waitForBackpressureRelief(50);
      }

      if (aborted || decoderError || mlError) break;

      decoder.decode(packet.toEncodedVideoChunk());
      reportProgress(false);
    }

    if (aborted) {
      throw new DOMException('Video scan cancelled', 'AbortError');
    }
    if (mlError) {
      throw mlError;
    }
    if (decoderError) {
      throw decoderError;
    }

    if (decoder.state === 'configured') {
      await decoder.flush();
    }

    while (!aborted && !mlError && !decoderError && inFlightMlFrames > 0) {
      reportProgress(false);
      await waitForBackpressureRelief(50);
    }

    if (aborted) {
      throw new DOMException('Video scan cancelled', 'AbortError');
    }
    if (mlError) {
      throw mlError;
    }
    if (decoderError) {
      throw decoderError;
    }

    const durationSec = rawDuration > 0 ? rawDuration : lastFrameTimestampSec;

    emitProgress(req.id, {
      phase: 'scanning',
      percent: req.preset === 'women' || req.preset === 'men' ? 94 : 100,
      processedFrames: decodedFrames,
      totalFrames: decodedFrames,
      detail: `${activeBackend} · ${sampledFrames} sampled · ${sceneCutTimestampsSec.length} cuts · ${latestTrackCount} tracks`,
    });

    finishedSent = true;
    safePostPort({
      type: 'finish',
      metadata: {
        durationSec,
        width: displayW,
        height: displayH,
        fps: sourceFps,
        decodedFrames,
        sampledFrames,
        sampleFps,
        sceneCutTimestampsSec,
      },
    });

    workerScope.postMessage({ type: 'scanPass1Complete', id: req.id });
  } catch (err) {
    const abortedFlag = aborted || isAbortError(err);
    const message = err instanceof Error ? err.message : String(err);
    if (!finishedSent) {
      safePostPort({ type: 'abort', reason: message });
    }
    workerScope.postMessage({
      type: 'error',
      id: req.id,
      message,
      aborted: abortedFlag,
    });
  } finally {
    activeCancels.delete(req.id);
    earlyCancelledIds.delete(req.id);
    if (decoder && decoder.state !== 'closed') {
      try {
        decoder.close();
      } catch {
        // Already closed
      }
    }
    if (input) {
      try {
        input.dispose();
      } catch {
        // Already disposed
      }
    }
    portClosed = true;
    try {
      port.onmessage = null;
      port.close();
    } catch {
      // Already closed
    }
  }
}

async function handleExportPass2(
  req: Extract<VideoWorkerRequest, { type: 'exportPass2' }>,
): Promise<void> {
  let aborted = false;
  let discardDiskStream = false;
  let input: Input | null = null;
  let output: Output | null = null;
  let decoder: VideoDecoder | null = null;
  let encoder: VideoEncoder | null = null;
  let compositor: BlurCompositor | null = null;
  let pendingAudioPacketIter: AsyncIterator<EncodedPacket> | null = null;
  let pendingAudioSampleIter: AsyncIterator<AudioSample> | null = null;
  let bufferedAudioPacket: EncodedPacket | null = null;
  let bufferedAudioSample: AudioSample | null = null;
  let videoPacketSource: EncodedVideoPacketSource | null = null;
  let audioPacketSource: EncodedAudioPacketSource | null = null;
  let audioSampleSource: AudioSampleSource | null = null;
  let completedSuccessfully = false;

  let pipelineError: Error | null = null;
  let backpressureResolvers: Array<() => void> = [];

  const wakeBackpressure = () => {
    if (backpressureResolvers.length === 0) return;
    const pending = backpressureResolvers;
    backpressureResolvers = [];
    for (const resolve of pending) resolve();
  };

  const waitForBackpressureRelief = (timeoutMs = 50): Promise<void> =>
    new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      backpressureResolvers.push(done);
    });

  const recordError = (err: unknown) => {
    if (!pipelineError) {
      pipelineError = err instanceof Error ? err : new Error(String(err));
    }
    wakeBackpressure();
  };

  const cancel = () => {
    if (aborted) return;
    aborted = true;
    wakeBackpressure();
  };
  activeCancels.set(req.id, cancel);

  try {
    if (earlyCancelledIds.delete(req.id)) {
      aborted = true;
      throw new DOMException('Video export cancelled', 'AbortError');
    }
    if (typeof VideoDecoder === 'undefined') {
      throw new Error(
        'WebCodecs VideoDecoder is not available in this browser.',
      );
    }
    if (typeof VideoEncoder === 'undefined') {
      throw new Error(
        'WebCodecs VideoEncoder is not available in this browser.',
      );
    }
    if (typeof VideoFrame === 'undefined') {
      throw new Error('WebCodecs VideoFrame is not available in this browser.');
    }
    if (typeof OffscreenCanvas === 'undefined') {
      throw new Error(
        'OffscreenCanvas is not available in this browser worker.',
      );
    }

    input = new Input({
      source: new BlobSource(req.file),
      formats: ALL_FORMATS,
    });

    const videoTrack = await input.getPrimaryVideoTrack();
    if (!videoTrack) {
      throw new Error('No decodable video track found in this file.');
    }

    const decoderConfig = await videoTrack.getDecoderConfig();
    if (!decoderConfig) {
      throw new Error('Unable to determine video decoder configuration.');
    }

    const decodeSupport = await VideoDecoder.isConfigSupported(decoderConfig);
    if (!decodeSupport.supported) {
      const codecLabel = (await videoTrack.getCodec()) ?? decoderConfig.codec;
      throw new Error(
        `This browser cannot decode the video codec (${codecLabel}) via WebCodecs.`,
      );
    }

    const rawDuration = await input
      .computeDuration()
      .catch(() => videoTrack.computeDuration().catch(() => req.scanResult.durationSec));
    const displayW =
      (await videoTrack.getDisplayWidth().catch(() => 0)) ||
      (await videoTrack.getCodedWidth().catch(() => 0)) ||
      req.scanResult.width ||
      640;
    const displayH =
      (await videoTrack.getDisplayHeight().catch(() => 0)) ||
      (await videoTrack.getCodedHeight().catch(() => 0)) ||
      req.scanResult.height ||
      360;
    const rotation = await videoTrack.getRotation().catch((): Rotation => 0);

    const stats = await videoTrack.computePacketStats(120).catch(() => null);
    const sourceFps =
      stats &&
      Number.isFinite(stats.averagePacketRate) &&
      stats.averagePacketRate > 0 &&
      stats.averagePacketRate <= 240
        ? stats.averagePacketRate
        : req.scanResult.fps > 0
          ? req.scanResult.fps
          : 30;
    const sourceBitrateBps =
      stats &&
      Number.isFinite(stats.averageBitrate) &&
      stats.averageBitrate > 0
        ? stats.averageBitrate
        : null;

    const {
      width: outW,
      height: outH,
      downscaled,
      adjustedOddDimensions,
    } = computeExportDimensions(
      displayW,
      displayH,
      req.exportOptions.maxHeight ?? null,
    );
    const targetBitrateBps = computeTargetVideoBitrate({
      outWidth: outW,
      outHeight: outH,
      sourceWidth: displayW,
      sourceHeight: displayH,
      fps: sourceFps,
      sourceBitrateBps,
      explicitBitrateBps: req.exportOptions.targetBitrateBps,
    });
    const encoderFramerate = Math.min(120, Math.max(1, Math.round(sourceFps)));

    const selected = await selectVideoEncoderConfig({
      width: outW,
      height: outH,
      bitrate: targetBitrateBps,
      framerate: encoderFramerate,
    });
    if (!selected) {
      throw new Error(
        `No supported WebCodecs VideoEncoder configuration found for ${outW}×${outH}.`,
      );
    }

    const outputFormat =
      selected.container === 'mp4'
        ? new Mp4OutputFormat()
        : new WebMOutputFormat();

    const streamedToDisk = Boolean(req.fileHandle);
    let streamMaxBytes = 0;
    let bufferTarget: BufferTarget | null = null;
    let target: BufferTarget | StreamTarget;

    if (req.fileHandle) {
      const fileWritable = await req.fileHandle.createWritable();
      const proxyWritable = new WritableStream<StreamTargetChunk>({
        write: async (chunk) => {
          streamMaxBytes = Math.max(
            streamMaxBytes,
            chunk.position + chunk.data.byteLength,
          );
          await fileWritable.write(chunk);
        },
        close: async () => {
          if (discardDiskStream) {
            await fileWritable.abort();
          } else {
            await fileWritable.close();
          }
        },
        abort: async () => {
          await fileWritable.abort();
        },
      });
      target = new StreamTarget(proxyWritable, {
        chunked: true,
        chunkSize: STREAM_TARGET_CHUNK_SIZE,
      });
    } else {
      bufferTarget = new BufferTarget();
      target = bufferTarget;
    }

    output = new Output({
      format: outputFormat,
      target,
    });

    videoPacketSource = new EncodedVideoPacketSource(selected.mediabunnyCodec);
    output.addVideoTrack(videoPacketSource, { rotation: 0 });

    let audioMode: ExportAudioMode = req.exportOptions.muteAudio ? 'muted' : 'none';
    let audioCodecName: string | null = null;
    let audioDecoderConfigForMeta: AudioDecoderConfig | undefined;

    if (!req.exportOptions.muteAudio) {
      const audioTrack = await input.getPrimaryAudioTrack().catch(() => null);
      if (audioTrack) {
        const inAudioCodec = await audioTrack.getCodec().catch(() => null);
        const inAudioDecoderConfig = await audioTrack
          .getDecoderConfig()
          .catch(() => null);
        const audioLang = await audioTrack.getLanguageCode().catch(() => 'und');
        const audioName = await audioTrack.getName().catch(() => null);
        const supportedAudio = outputFormat.getSupportedAudioCodecs();

        if (
          inAudioCodec &&
          supportedAudio.includes(inAudioCodec) &&
          inAudioDecoderConfig
        ) {
          const iter = new EncodedPacketSink(audioTrack).packets()[
            Symbol.asyncIterator
          ]();
          const firstStep = await iter.next();
          if (!firstStep.done) {
            pendingAudioPacketIter = iter;
            bufferedAudioPacket = firstStep.value;
            audioDecoderConfigForMeta = inAudioDecoderConfig;
            audioPacketSource = new EncodedAudioPacketSource(inAudioCodec);
            output.addAudioTrack(audioPacketSource, {
              languageCode: audioLang,
              name: audioName ?? undefined,
              decoderConfig: inAudioDecoderConfig,
            });
            audioMode = 'passthrough';
            audioCodecName = inAudioCodec;
          } else {
            await iter.return?.().catch(() => {});
            audioMode = 'none';
          }
        } else if (
          supportedAudio.includes('opus') &&
          (await audioTrack.canDecode().catch(() => false))
        ) {
          const channels = await audioTrack.getNumberOfChannels().catch(() => 2);
          const sampleRate = await audioTrack.getSampleRate().catch(() => 48000);
          const canOpus = await canEncodeAudio('opus', {
            numberOfChannels: channels,
            sampleRate,
          }).catch(() => false);
          if (canOpus) {
            const iter = new AudioSampleSink(audioTrack).samples()[
              Symbol.asyncIterator
            ]();
            const firstStep = await iter.next();
            if (!firstStep.done) {
              pendingAudioSampleIter = iter;
              bufferedAudioSample = firstStep.value;
              audioSampleSource = new AudioSampleSource({
                codec: 'opus',
                quality: new Quality({ bitrate: 128_000 }),
              });
              output.addAudioTrack(audioSampleSource, {
                languageCode: audioLang,
                name: audioName ?? undefined,
              });
              audioMode = 'transcoded_opus';
              audioCodecName = 'opus';
            } else {
              await iter.return?.().catch(() => {});
              audioMode = 'none';
            }
          } else {
            audioMode = 'omitted_incompatible';
            audioCodecName = inAudioCodec;
          }
        } else {
          audioMode = 'omitted_incompatible';
          audioCodecName = inAudioCodec;
        }
      }
    }

    if (aborted) {
      throw new DOMException('Video export cancelled', 'AbortError');
    }

    await output.start();

    let sentFirstAudioMeta = false;
    let audioSawKeyPacket = false;
    let lastAudioMaxTs = -Infinity;

    const pumpAudioUpTo = async (targetSec: number): Promise<void> => {
      if (aborted || pipelineError) return;

      if (audioPacketSource && pendingAudioPacketIter) {
        while (bufferedAudioPacket && bufferedAudioPacket.timestamp <= targetSec) {
          if (aborted || pipelineError) return;
          const pkt = bufferedAudioPacket;
          bufferedAudioPacket = null;

          let shouldAdd = true;
          if (!audioSawKeyPacket) {
            if (pkt.type !== 'key') {
              shouldAdd = false;
            } else {
              audioSawKeyPacket = true;
            }
          } else if (pkt.type === 'key' && pkt.timestamp < lastAudioMaxTs) {
            shouldAdd = false;
          }

          if (shouldAdd) {
            lastAudioMaxTs = Math.max(lastAudioMaxTs, pkt.timestamp);
            const meta =
              !sentFirstAudioMeta && audioDecoderConfigForMeta
                ? { decoderConfig: audioDecoderConfigForMeta }
                : undefined;
            if (meta) sentFirstAudioMeta = true;
            await audioPacketSource.add(pkt, meta);
          }

          const nextStep = await pendingAudioPacketIter.next();
          if (nextStep.done) {
            pendingAudioPacketIter = null;
            break;
          }
          bufferedAudioPacket = nextStep.value;
        }
      } else if (audioSampleSource && pendingAudioSampleIter) {
        while (bufferedAudioSample && bufferedAudioSample.timestamp <= targetSec) {
          if (aborted || pipelineError) return;
          const sample = bufferedAudioSample;
          bufferedAudioSample = null;
          try {
            await audioSampleSource.add(sample);
          } finally {
            sample.close();
          }

          const nextStep = await pendingAudioSampleIter.next();
          if (nextStep.done) {
            pendingAudioSampleIter = null;
            break;
          }
          bufferedAudioSample = nextStep.value;
        }
      }
    };

    const compositorCanvas = new OffscreenCanvas(outW, outH);
    compositor = new BlurCompositor(compositorCanvas);

    let rotatedCanvas: OffscreenCanvas | null = null;
    let rotatedCtx: OffscreenCanvasRenderingContext2D | null = null;
    if (rotation !== 0) {
      rotatedCanvas = new OffscreenCanvas(displayW, displayH);
      rotatedCtx = rotatedCanvas.getContext('2d');
      if (!rotatedCtx) {
        throw new Error('Failed to create 2D context for rotated video export.');
      }
    }

    const defaultFrameDurationSec = 1 / Math.max(1, sourceFps);
    const defaultFrameDurationUs = Math.max(
      1,
      Math.round(defaultFrameDurationSec * 1_000_000),
    );
    const estimatedTotalFrames = Math.max(
      1,
      Math.round(Math.max(rawDuration, 1) * sourceFps),
    );
    const sortedSceneCuts = [...req.scanResult.sceneCutTimestampsSec].sort(
      (a, b) => a - b,
    );

    let nextSceneCutIdx = 0;
    let encodedInputFrames = 0;
    let encodedOutputPackets = 0;
    let pendingMuxPackets = 0;
    let sentFirstVideoMeta = false;
    let lastEncodedTimestampUs = -1;
    let lastVideoTimestampSec = 0;
    let lastKeyFrameSec = -Infinity;
    let activeRenderer: 'webgl2' | 'canvas2d' = 'webgl2';
    let lastAudioPumpVideoSec = -Infinity;
    let lastProgressAt = 0;
    const exportStartMs = performance.now();

    let videoMuxChain: Promise<void> = Promise.resolve();

    const reportProgress = (force = false) => {
      const now = performance.now();
      if (!force && now - lastProgressAt < 120) return;
      lastProgressAt = now;

      const effectiveDuration = Math.max(
        rawDuration,
        lastVideoTimestampSec,
        0.001,
      );
      const ratio = Math.max(
        0,
        Math.min(0.95, lastVideoTimestampSec / effectiveDuration),
      );
      const elapsedSec = Math.max(0.05, (now - exportStartMs) / 1000);
      const fps = encodedInputFrames / elapsedSec;
      const etaSec =
        ratio > 0.02 ? (elapsedSec * (1 - ratio)) / ratio : undefined;
      const containerLabel = selected.container.toUpperCase();

      emitProgress(req.id, {
        phase: 'exporting',
        percent: Math.round(ratio * 100),
        processedFrames: encodedInputFrames,
        totalFrames: rawDuration > 0 ? estimatedTotalFrames : undefined,
        fps: Number.isFinite(fps) ? Math.round(fps * 10) / 10 : undefined,
        etaSec:
          etaSec !== undefined && Number.isFinite(etaSec)
            ? Math.max(0, Math.round(etaSec))
            : undefined,
        detail: `${containerLabel} · ${outW}×${outH} · ${activeRenderer === 'webgl2' ? 'WebGL2' : 'Canvas 2D'}${streamedToDisk ? ' · Streaming' : ''}`,
      });
    };

    encoder = new VideoEncoder({
      output: (chunk, meta) => {
        if (aborted || pipelineError || !videoPacketSource) return;
        let packet = EncodedPacket.fromEncodedChunk(chunk);
        if (packet.duration <= 0) {
          packet = packet.clone({ duration: defaultFrameDurationSec });
        }

        let chunkMeta: EncodedVideoChunkMetadata | undefined;
        if (!sentFirstVideoMeta) {
          sentFirstVideoMeta = true;
          chunkMeta = meta?.decoderConfig
            ? meta
            : {
                decoderConfig: {
                  codec: selected.codec,
                  codedWidth: outW,
                  codedHeight: outH,
                },
              };
        } else if (meta?.decoderConfig) {
          chunkMeta = meta;
        }

        encodedOutputPackets += 1;
        pendingMuxPackets += 1;
        const sourceRef = videoPacketSource;
        videoMuxChain = videoMuxChain
          .then(() => {
            if (aborted || pipelineError) return;
            return sourceRef.add(packet, chunkMeta);
          })
          .catch((err) => {
            recordError(err);
          })
          .finally(() => {
            pendingMuxPackets = Math.max(0, pendingMuxPackets - 1);
            wakeBackpressure();
          });
      },
      error: (err) => {
        recordError(err);
      },
    });
    encoder.ondequeue = () => wakeBackpressure();
    encoder.configure(selected.encoderConfig);

    decoder = new VideoDecoder({
      output: (frame: VideoFrame) => {
        try {
          if (aborted || pipelineError || !encoder || !compositor) return;

          let tsUs = Number.isFinite(frame.timestamp)
            ? Math.max(0, Math.round(frame.timestamp))
            : lastEncodedTimestampUs + defaultFrameDurationUs;
          if (tsUs <= lastEncodedTimestampUs) {
            tsUs = lastEncodedTimestampUs + 1000;
          }
          lastEncodedTimestampUs = tsUs;

          const durationUs =
            frame.duration !== null &&
            Number.isFinite(frame.duration) &&
            frame.duration > 0
              ? Math.round(frame.duration)
              : defaultFrameDurationUs;
          const timestampSec = tsUs / 1_000_000;
          lastVideoTimestampSec = Math.max(lastVideoTimestampSec, timestampSec);

          let crossedSceneCut = false;
          while (
            nextSceneCutIdx < sortedSceneCuts.length &&
            sortedSceneCuts[nextSceneCutIdx] <= timestampSec
          ) {
            crossedSceneCut = true;
            nextSceneCutIdx += 1;
          }

          const regions = resolveBlurRegionsForFrame(
            req.scanResult,
            req.exportOptions.renderConfig,
            timestampSec,
          );

          if (rotation !== 0 && rotatedCanvas && rotatedCtx) {
            drawRotatedVideoFrame(
              rotatedCtx,
              frame,
              displayW,
              displayH,
              rotation,
            );
            activeRenderer = compositor.render(
              rotatedCanvas,
              regions,
              req.exportOptions.renderConfig,
              {
                width: outW,
                height: outH,
                referenceHeight: displayH,
              },
            );
          } else {
            activeRenderer = compositor.render(
              frame,
              regions,
              req.exportOptions.renderConfig,
              {
                width: outW,
                height: outH,
                referenceHeight: displayH,
              },
            );
          }

          const keyFrame =
            encodedInputFrames === 0 ||
            timestampSec - lastKeyFrameSec >= KEYFRAME_INTERVAL_SEC ||
            (crossedSceneCut &&
              timestampSec - lastKeyFrameSec >= SCENE_CUT_MIN_KEYFRAME_GAP_SEC);
          if (keyFrame) {
            lastKeyFrameSec = timestampSec;
          }

          const outFrame = new VideoFrame(compositor.outputCanvas, {
            timestamp: tsUs,
            duration: durationUs,
          });
          try {
            encoder.encode(outFrame, { keyFrame });
          } finally {
            outFrame.close();
          }

          encodedInputFrames += 1;
        } catch (err) {
          recordError(err);
        } finally {
          frame.close();
        }
      },
      error: (err) => {
        recordError(err);
      },
    });
    decoder.ondequeue = () => wakeBackpressure();
    decoder.configure(decoderConfig);

    emitProgress(req.id, {
      phase: 'exporting',
      percent: 0,
      processedFrames: 0,
      totalFrames: rawDuration > 0 ? estimatedTotalFrames : undefined,
      detail: `${selected.container.toUpperCase()} · ${outW}×${outH} · Preparing encoder…`,
    });

    const videoSink = new EncodedPacketSink(videoTrack);
    let sawVideoKeyframe = false;

    for await (const packet of videoSink.packets()) {
      if (aborted || pipelineError) break;

      if (!sawVideoKeyframe) {
        if (packet.type !== 'key') continue;
        sawVideoKeyframe = true;
      }

      while (
        !aborted &&
        !pipelineError &&
        (decoder.decodeQueueSize >= MAX_DECODE_QUEUE_SIZE ||
          encoder.encodeQueueSize >= MAX_ENCODE_QUEUE_SIZE ||
          pendingMuxPackets >= MAX_PENDING_MUX_PACKETS)
      ) {
        reportProgress(false);
        await waitForBackpressureRelief(50);
      }

      if (aborted || pipelineError) break;

      decoder.decode(packet.toEncodedVideoChunk());

      const pumpAnchorSec = Math.max(lastVideoTimestampSec, packet.timestamp);
      if (pumpAnchorSec - lastAudioPumpVideoSec >= 0.25) {
        lastAudioPumpVideoSec = pumpAnchorSec;
        await pumpAudioUpTo(pumpAnchorSec + 0.5);
      }

      reportProgress(false);
    }

    if (aborted) {
      throw new DOMException('Video export cancelled', 'AbortError');
    }
    if (pipelineError) {
      throw pipelineError;
    }

    if (decoder.state === 'configured') {
      await decoder.flush();
    }
    if (aborted) {
      throw new DOMException('Video export cancelled', 'AbortError');
    }
    if (pipelineError) {
      throw pipelineError;
    }

    if (encoder.state === 'configured') {
      await encoder.flush();
    }
    await videoMuxChain;
    if (aborted) {
      throw new DOMException('Video export cancelled', 'AbortError');
    }
    if (pipelineError) {
      throw pipelineError;
    }

    videoPacketSource.close();

    emitProgress(req.id, {
      phase: 'exporting',
      percent: 97,
      processedFrames: encodedInputFrames,
      totalFrames: encodedInputFrames,
      detail: `Finalizing ${selected.container.toUpperCase()} container…`,
    });

    await pumpAudioUpTo(Infinity);
    audioPacketSource?.close();
    audioSampleSource?.close();

    if (aborted) {
      throw new DOMException('Video export cancelled', 'AbortError');
    }
    if (pipelineError) {
      throw pipelineError;
    }

    await output.finalize();
    completedSuccessfully = true;

    const exportMs = Math.max(1, Math.round(performance.now() - exportStartMs));
    const expectedExt = `.${selected.container}`;
    const filename =
      req.suggestedFilename &&
      req.suggestedFilename.toLowerCase().endsWith(expectedExt)
        ? req.suggestedFilename
        : buildExportFilename(req.file.name, selected.container);
    const mimeType =
      selected.container === 'mp4' ? 'video/mp4' : 'video/webm';
    const finalBuffer = bufferTarget?.buffer ?? null;
    const sizeBytes = finalBuffer ? finalBuffer.byteLength : streamMaxBytes;
    const finalDurationSec =
      rawDuration > 0
        ? rawDuration
        : lastVideoTimestampSec + defaultFrameDurationSec;

    emitProgress(req.id, {
      phase: 'exporting',
      percent: 100,
      processedFrames: encodedInputFrames,
      totalFrames: encodedInputFrames,
      detail: `Done · ${selected.container.toUpperCase()}`,
    });

    const payload: VideoExportWorkerPayload = {
      buffer: finalBuffer,
      filename,
      mimeType,
      container: selected.container,
      codec: selected.codec,
      codecLabel: selected.label,
      width: outW,
      height: outH,
      sourceWidth: displayW,
      sourceHeight: displayH,
      downscaled,
      adjustedOddDimensions,
      durationSec: finalDurationSec,
      encodedFrames: Math.max(encodedInputFrames, encodedOutputPackets),
      sizeBytes,
      exportMs,
      renderer: activeRenderer,
      audioMode,
      audioCodec: audioCodecName,
      streamedToDisk,
    };

    if (finalBuffer) {
      workerScope.postMessage(
        { type: 'exportPass2Complete', id: req.id, payload },
        [finalBuffer],
      );
    } else {
      workerScope.postMessage({
        type: 'exportPass2Complete',
        id: req.id,
        payload,
      });
    }
  } catch (err) {
    discardDiskStream = true;
    const abortedFlag = aborted || isAbortError(err);
    const message = err instanceof Error ? err.message : String(err);
    workerScope.postMessage({
      type: 'error',
      id: req.id,
      message,
      aborted: abortedFlag,
    });
  } finally {
    activeCancels.delete(req.id);
    earlyCancelledIds.delete(req.id);
    if (bufferedAudioSample) {
      try {
        bufferedAudioSample.close();
      } catch {
        // Already closed
      }
      bufferedAudioSample = null;
    }
    if (pendingAudioSampleIter) {
      await pendingAudioSampleIter.return?.().catch(() => {});
      pendingAudioSampleIter = null;
    }
    if (pendingAudioPacketIter) {
      await pendingAudioPacketIter.return?.().catch(() => {});
      pendingAudioPacketIter = null;
    }
    if (decoder && decoder.state !== 'closed') {
      try {
        decoder.close();
      } catch {
        // Already closed
      }
    }
    if (encoder && encoder.state !== 'closed') {
      try {
        encoder.close();
      } catch {
        // Already closed
      }
    }
    if (!completedSuccessfully && output) {
      discardDiskStream = true;
      await output.cancel().catch(() => {});
    }
    compositor?.dispose();
    if (input) {
      try {
        input.dispose();
      } catch {
        // Already disposed
      }
    }
  }
}

workerScope.onmessage = (event) => {
  const req = event.data;
  if (req.type === 'cancel') {
    const cancel = activeCancels.get(req.id);
    if (cancel) {
      cancel();
    } else {
      earlyCancelledIds.add(req.id);
    }
    return;
  }

  queue = queue.then(async () => {
    if (req.type === 'scanPass1') {
      await handleScanPass1(req);
    } else if (req.type === 'exportPass2') {
      await handleExportPass2(req);
    }
  });
};
