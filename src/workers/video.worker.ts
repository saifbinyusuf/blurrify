import {
  ALL_FORMATS,
  BlobSource,
  EncodedPacketSink,
  Input,
  type Rotation,
} from 'mediabunny';
import {
  AdaptiveFrameSampler,
  SCENE_CUT_GRID_SIZE,
  SceneCutDetector,
  getAdaptiveSampleFps,
  getMotionAdaptiveSampleRates,
} from '../ml/sceneCut';
import type {
  ExecutionBackend,
  PresetMode,
  QualityTier,
  WorkerProgressEvent,
} from '../types/pipeline';
import type {
  MlToVideoMessage,
  VideoToMlMessage,
} from '../types/videoWorker';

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
      type: 'cancel';
      id: string;
    };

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
      type: 'error';
      id: string;
      message: string;
      aborted?: boolean;
    };

interface WorkerGlobalLike {
  postMessage: (message: VideoWorkerResponse) => void;
  onmessage: ((event: MessageEvent<VideoWorkerRequest>) => void) | null;
}

const workerScope = self as unknown as WorkerGlobalLike;
const activeCancels = new Map<string, () => void>();
const earlyCancelledIds = new Set<string>();
let queue: Promise<void> = Promise.resolve();

const MAX_DECODE_QUEUE_SIZE = 8;
const MAX_INFLIGHT_ML_FRAMES = 2;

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
    }
  });
};
