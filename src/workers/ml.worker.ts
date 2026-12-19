import type { ModelId } from '../config/models';
import { formatBytes } from '../config/models';
import { predownloadModels } from '../storage/modelCache';
import type {
  ExecutionBackend,
  ImageAnalysisResult,
  LoadedModelTelemetry,
  ModelDownloadProgress,
  PresetMode,
  QualityTier,
  ScanResult,
  TrackGender,
  VideoScanResult,
  WorkerProgressEvent,
} from '../types/pipeline';
import type {
  MlToVideoMessage,
  VideoToMlMessage,
} from '../types/videoWorker';
import { classifyFaceGender } from '../ml/detectors/gender';
import { detectNudeNet } from '../ml/detectors/nudenet';
import { detectPersonsRfDetrSeg } from '../ml/detectors/rfDetrSeg';
import { detectFacesYuNet } from '../ml/detectors/yunet';
import {
  buildAllFaceTracks,
  buildAwrahTracks,
  buildPersonAndFaceTracks,
  type FaceWithGender,
} from '../ml/imagePipeline';
import { createCropThumbnailDataUrl } from '../ml/preprocess';
import { OrtRuntimeManager } from '../ml/runtime';
import { ByteTrackLite, type TrackerDetectionInput } from '../ml/tracker';
import {
  applyTemporalPaddingToTracks,
  matchFacesToPersons,
  resolveTrackGenderConsensus,
  type GenderVoteObservation,
} from '../ml/voting';

export type MlWorkerRequest =
  | {
      type: 'preload';
      id: string;
      modelIds: ModelId[];
    }
  | {
      type: 'analyzeImage';
      id: string;
      mediaId: string;
      imageBitmap: ImageBitmap;
      width: number;
      height: number;
      preset: PresetMode;
      tier: QualityTier;
    }
  | {
      type: 'startVideoScan';
      id: string;
      mediaId: string;
      preset: PresetMode;
      tier: QualityTier;
      temporalPaddingSec: number;
      port: MessagePort;
    }
  | {
      type: 'cancel';
      id: string;
    }
  | {
      type: 'dispose';
      id: string;
    };

export type MlWorkerResponse =
  | {
      type: 'progress';
      id: string;
      event: WorkerProgressEvent;
    }
  | {
      type: 'analyzeResult';
      id: string;
      result: ImageAnalysisResult;
    }
  | {
      type: 'videoScanResult';
      id: string;
      result: VideoScanResult;
    }
  | {
      type: 'preloadDone';
      id: string;
      downloaded: ModelId[];
      skipped: ModelId[];
    }
  | {
      type: 'disposed';
      id: string;
    }
  | {
      type: 'error';
      id: string;
      message: string;
      aborted?: boolean;
    };

interface WorkerGlobalLike {
  postMessage: (message: MlWorkerResponse) => void;
  onmessage: ((event: MessageEvent<MlWorkerRequest>) => void) | null;
}

const workerScope = self as unknown as WorkerGlobalLike;
const runtime = new OrtRuntimeManager();
const abortControllers = new Map<string, AbortController>();
const earlyCancelledIds = new Set<string>();
let queue: Promise<void> = Promise.resolve();

function emitProgress(id: string, event: WorkerProgressEvent): void {
  workerScope.postMessage({ type: 'progress', id, event });
}

function makeDownloadReporter(id: string) {
  return (p: ModelDownloadProgress) => {
    emitProgress(id, {
      phase: 'downloading',
      percent: p.percent,
      detail: `${p.modelId} · ${formatBytes(p.loadedBytes)} / ${formatBytes(p.totalBytes)}`,
    });
  };
}

function pickPrimaryBackend(loaded: readonly LoadedModelTelemetry[]): ExecutionBackend {
  if (loaded.some((m) => m.backend === 'webgpu')) return 'webgpu';
  if (loaded.some((m) => m.backend === 'wasm_mt')) return 'wasm_mt';
  return 'wasm_st';
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

async function handleAnalyzeImage(
  req: Extract<MlWorkerRequest, { type: 'analyzeImage' }>,
): Promise<void> {
  const controller = new AbortController();
  abortControllers.set(req.id, controller);

  const onDownloadProgress = makeDownloadReporter(req.id);
  const modelsLoaded: LoadedModelTelemetry[] = [];
  const totalStart = performance.now();
  let modelLoadMs = 0;

  try {
    if (earlyCancelledIds.delete(req.id)) {
      throw new DOMException('Analysis cancelled', 'AbortError');
    }

    const loadModelTracked = async (modelId: ModelId) => {
      const t0 = performance.now();
      const ctx = await runtime.getSession(modelId, {
        onProgress: onDownloadProgress,
        signal: controller.signal,
      });
      modelLoadMs += performance.now() - t0;
      modelsLoaded.push({
        modelId,
        cached: ctx.fromCache,
        backend: ctx.backend,
      });
    };

    if (req.preset === 'all_faces') {
      await loadModelTracked('yunet-2023mar');
    } else if (req.preset === 'nsfw_awrah') {
      await loadModelTracked(req.tier === 'high' ? 'nudenet-640m' : 'nudenet-320n');
    } else {
      await loadModelTracked(req.tier === 'high' ? 'person-seg-high' : 'person-seg-lite');
      await loadModelTracked('yunet-2023mar');
      await loadModelTracked('gender-lite');
    }

    if (controller.signal.aborted) {
      throw new DOMException('Analysis cancelled', 'AbortError');
    }

    emitProgress(req.id, {
      phase: 'scanning',
      percent: 15,
      detail: req.preset,
    });

    const inferStart = performance.now();
    let tracks;

    if (req.preset === 'all_faces') {
      const { faces } = await detectFacesYuNet(runtime, req.imageBitmap, {
        scoreThreshold: 0.4,
        signal: controller.signal,
      });
      const thumbnails = await Promise.all(
        faces.map((f) => createCropThumbnailDataUrl(req.imageBitmap, f.bbox)),
      );
      tracks = buildAllFaceTracks(faces, thumbnails);
    } else if (req.preset === 'nsfw_awrah') {
      const { detections } = await detectNudeNet(runtime, req.imageBitmap, req.tier, {
        scoreThreshold: 0.2,
        signal: controller.signal,
      });
      const thumbnails = await Promise.all(
        detections.map((d) => createCropThumbnailDataUrl(req.imageBitmap, d.bbox)),
      );
      tracks = buildAwrahTracks(detections, thumbnails);
    } else {
      const segResult = await detectPersonsRfDetrSeg(runtime, req.imageBitmap, req.tier, {
        scoreThreshold: 0.25,
        signal: controller.signal,
      });
      emitProgress(req.id, {
        phase: 'scanning',
        percent: 55,
        detail: 'Detecting faces',
      });
      const faceResult = await detectFacesYuNet(runtime, req.imageBitmap, {
        scoreThreshold: 0.4,
        signal: controller.signal,
      });
      const facesWithGender: FaceWithGender[] = [];
      for (const face of faceResult.faces) {
        if (controller.signal.aborted) {
          throw new DOMException('Analysis cancelled', 'AbortError');
        }
        const { prediction } = await classifyFaceGender(runtime, req.imageBitmap, face.bbox, {
          signal: controller.signal,
        });
        facesWithGender.push({ face, prediction });
      }
      const personThumbnails = await Promise.all(
        segResult.persons.map((p) => createCropThumbnailDataUrl(req.imageBitmap, p.bbox)),
      );
      const faceThumbnails = await Promise.all(
        facesWithGender.map((fg) => createCropThumbnailDataUrl(req.imageBitmap, fg.face.bbox)),
      );
      tracks = buildPersonAndFaceTracks({
        persons: segResult.persons,
        facesWithGender,
        personThumbnails,
        faceThumbnails,
      });
    }

    const inferenceMs = Math.max(0, Math.round(performance.now() - inferStart));
    const roundedModelLoadMs = Math.max(
      0,
      Math.round(Math.min(modelLoadMs, performance.now() - totalStart)),
    );

    const scanResult: ScanResult = {
      mediaId: req.mediaId,
      durationSec: 0,
      width: req.width,
      height: req.height,
      fps: 0,
      preset: req.preset,
      tier: req.tier,
      backend: pickPrimaryBackend(modelsLoaded),
      sceneCutTimestampsSec: [],
      tracks,
    };

    emitProgress(req.id, {
      phase: 'scanning',
      percent: 100,
    });

    workerScope.postMessage({
      type: 'analyzeResult',
      id: req.id,
      result: {
        scanResult,
        inferenceMs,
        modelLoadMs: roundedModelLoadMs,
        modelsLoaded,
      },
    });
  } catch (err) {
    workerScope.postMessage({
      type: 'error',
      id: req.id,
      message: err instanceof Error ? err.message : String(err),
      aborted: isAbortError(err),
    });
  } finally {
    abortControllers.delete(req.id);
    earlyCancelledIds.delete(req.id);
    try {
      req.imageBitmap.close();
    } catch {
      // Already closed
    }
  }
}

async function handlePreload(
  req: Extract<MlWorkerRequest, { type: 'preload' }>,
): Promise<void> {
  const controller = new AbortController();
  abortControllers.set(req.id, controller);
  try {
    if (earlyCancelledIds.delete(req.id)) {
      throw new DOMException('Download cancelled', 'AbortError');
    }
    const result = await predownloadModels(req.modelIds, {
      signal: controller.signal,
      onProgress: (p) => {
        emitProgress(req.id, {
          phase: 'downloading',
          percent: p.overallPercent,
          detail: `${p.currentModelId} · ${formatBytes(p.loadedBytes)} / ${formatBytes(p.totalBytes)}`,
        });
      },
    });
    workerScope.postMessage({
      type: 'preloadDone',
      id: req.id,
      downloaded: result.downloaded,
      skipped: result.skipped,
    });
  } catch (err) {
    workerScope.postMessage({
      type: 'error',
      id: req.id,
      message: err instanceof Error ? err.message : String(err),
      aborted: isAbortError(err),
    });
  } finally {
    abortControllers.delete(req.id);
    earlyCancelledIds.delete(req.id);
  }
}

async function handleVideoScan(
  req: Extract<MlWorkerRequest, { type: 'startVideoScan' }>,
): Promise<void> {
  const controller = new AbortController();
  abortControllers.set(req.id, controller);

  const port = req.port;
  const onDownloadProgress = makeDownloadReporter(req.id);
  const modelsLoaded: LoadedModelTelemetry[] = [];
  const totalStart = performance.now();
  let modelLoadMs = 0;

  const incomingQueue: VideoToMlMessage[] = [];
  let queueWake: (() => void) | null = null;
  let portClosed = false;

  const wakeQueue = () => {
    const fn = queueWake;
    queueWake = null;
    fn?.();
  };

  const drainQueueAndCloseBitmaps = () => {
    while (incomingQueue.length > 0) {
      const msg = incomingQueue.shift();
      if (msg?.type === 'frame') {
        try {
          msg.bitmap.close();
        } catch {
          // Already closed
        }
      }
    }
  };

  const safePostPort = (msg: MlToVideoMessage) => {
    if (portClosed) return;
    try {
      port.postMessage(msg);
    } catch {
      // Port already closed
    }
  };

  port.onmessage = (event: MessageEvent<VideoToMlMessage>) => {
    const msg = event.data;
    if (controller.signal.aborted && msg.type === 'frame') {
      try {
        msg.bitmap.close();
      } catch {
        // Already closed
      }
      return;
    }
    incomingQueue.push(msg);
    wakeQueue();
  };

  const onAbort = () => {
    drainQueueAndCloseBitmaps();
    wakeQueue();
  };
  controller.signal.addEventListener('abort', onAbort, { once: true });

  const nextMessage = async (): Promise<VideoToMlMessage> => {
    while (incomingQueue.length === 0) {
      if (controller.signal.aborted) {
        throw new DOMException('Video scan cancelled', 'AbortError');
      }
      await new Promise<void>((resolve) => {
        queueWake = resolve;
      });
    }
    return incomingQueue.shift()!;
  };

  try {
    if (earlyCancelledIds.delete(req.id)) {
      throw new DOMException('Video scan cancelled', 'AbortError');
    }
    const loadModelTracked = async (modelId: ModelId) => {
      const t0 = performance.now();
      const ctx = await runtime.getSession(modelId, {
        onProgress: onDownloadProgress,
        signal: controller.signal,
      });
      modelLoadMs += performance.now() - t0;
      modelsLoaded.push({
        modelId,
        cached: ctx.fromCache,
        backend: ctx.backend,
      });
    };

    if (req.preset === 'all_faces') {
      await loadModelTracked('yunet-2023mar');
    } else if (req.preset === 'nsfw_awrah') {
      await loadModelTracked(req.tier === 'high' ? 'nudenet-640m' : 'nudenet-320n');
    } else {
      await loadModelTracked(req.tier === 'high' ? 'person-seg-high' : 'person-seg-lite');
      await loadModelTracked('yunet-2023mar');
      await loadModelTracked('gender-lite');
    }

    if (controller.signal.aborted) {
      throw new DOMException('Video scan cancelled', 'AbortError');
    }

    const primaryBackend = pickPrimaryBackend(modelsLoaded);
    const tracker = new ByteTrackLite(
      req.preset === 'all_faces'
        ? { highScoreThreshold: 0.45, lowScoreThreshold: 0.25 }
        : req.preset === 'nsfw_awrah'
          ? { highScoreThreshold: 0.25, lowScoreThreshold: 0.15 }
          : { highScoreThreshold: 0.35, lowScoreThreshold: 0.2, maxMaskSide: 128 },
    );

    const votesByTrack = new Map<string, GenderVoteObservation[]>();
    const thumbnails = new Map<string, string | undefined>();
    const bestThumbScore = new Map<string, number>();
    const thumbUpdates = new Map<string, number>();

    const recordVote = (trackId: string, vote: GenderVoteObservation) => {
      let list = votesByTrack.get(trackId);
      if (!list) {
        list = [];
        votesByTrack.set(trackId, list);
      }
      list.push(vote);
    };

    const maybeUpdateThumbnail = async (
      trackId: string,
      bitmap: ImageBitmap,
      bbox: [number, number, number, number],
      score: number,
    ) => {
      const hasThumb = thumbnails.has(trackId);
      const prevBest = bestThumbScore.get(trackId) ?? 0;
      const updates = thumbUpdates.get(trackId) ?? 0;
      if (hasThumb && (updates >= 3 || score <= prevBest * 1.25)) {
        return;
      }
      const dataUrl = await createCropThumbnailDataUrl(bitmap, bbox, 96);
      if (dataUrl) {
        thumbnails.set(trackId, dataUrl);
        bestThumbScore.set(trackId, Math.max(prevBest, score));
        thumbUpdates.set(trackId, updates + 1);
      }
    };

    const scanStart = performance.now();
    safePostPort({ type: 'mlReady', backend: primaryBackend });

    let finishMetadata: Extract<VideoToMlMessage, { type: 'finish' }>['metadata'] | null =
      null;

    while (!controller.signal.aborted) {
      const msg = await nextMessage();

      if (msg.type === 'abort') {
        throw new DOMException(msg.reason || 'Video scan cancelled', 'AbortError');
      }

      if (msg.type === 'finish') {
        finishMetadata = msg.metadata;
        break;
      }

      const { bitmap, timestampSec, isSceneCut, seq } = msg;
      try {
        if (isSceneCut) {
          tracker.onSceneCut();
        }

        if (req.preset === 'all_faces') {
          const { faces } = await detectFacesYuNet(runtime, bitmap, {
            scoreThreshold: 0.25,
            signal: controller.signal,
          });
          const inputs: TrackerDetectionInput[] = faces.map((f) => ({
            kind: 'face',
            bbox: f.bbox,
            confidence: f.confidence,
          }));
          const matches = tracker.update(timestampSec, inputs);
          for (const match of matches) {
            const det = faces[match.detectionIndex];
            await maybeUpdateThumbnail(
              match.trackId,
              bitmap,
              det.bbox,
              det.confidence,
            );
          }
        } else if (req.preset === 'nsfw_awrah') {
          const { detections } = await detectNudeNet(runtime, bitmap, req.tier, {
            scoreThreshold: 0.15,
            signal: controller.signal,
          });
          const inputs: TrackerDetectionInput[] = detections.map((d) => ({
            kind: 'awrah_region',
            bbox: d.bbox,
            confidence: d.confidence,
            regionLabel: d.regionLabel,
          }));
          const matches = tracker.update(timestampSec, inputs);
          for (const match of matches) {
            const det = detections[match.detectionIndex];
            await maybeUpdateThumbnail(
              match.trackId,
              bitmap,
              det.bbox,
              det.confidence,
            );
          }
        } else {
          const segResult = await detectPersonsRfDetrSeg(runtime, bitmap, req.tier, {
            scoreThreshold: 0.2,
            maskMaxSide: 128,
            signal: controller.signal,
          });
          const faceResult = await detectFacesYuNet(runtime, bitmap, {
            scoreThreshold: 0.35,
            signal: controller.signal,
          });

          // Cap gender classification to top 16 faces per frame to avoid crowd stalls
          const rankedFaces = [...faceResult.faces]
            .sort((a, b) => {
              const scoreA = a.confidence * Math.sqrt(Math.max(1e-4, a.bbox[2] * a.bbox[3]));
              const scoreB = b.confidence * Math.sqrt(Math.max(1e-4, b.bbox[2] * b.bbox[3]));
              return scoreB - scoreA;
            })
            .slice(0, 16);

          const facesWithGender: FaceWithGender[] = [];
          for (const face of rankedFaces) {
            if (controller.signal.aborted) {
              throw new DOMException('Video scan cancelled', 'AbortError');
            }
            const { prediction } = await classifyFaceGender(
              runtime,
              bitmap,
              face.bbox,
              { signal: controller.signal },
            );
            facesWithGender.push({ face, prediction });
          }

          const { personFaceIndices, unmatchedFaceIndices } = matchFacesToPersons(
            segResult.persons,
            facesWithGender.map((fg) => fg.face),
          );

          const combinedInputs: TrackerDetectionInput[] = [
            ...segResult.persons.map((p) => ({
              kind: 'person' as const,
              bbox: p.bbox,
              confidence: p.confidence,
              mask: p.mask,
            })),
            ...unmatchedFaceIndices.map((fi) => {
              const f = facesWithGender[fi].face;
              return {
                kind: 'face' as const,
                bbox: f.bbox,
                confidence: f.confidence,
              };
            }),
          ];

          const matches = tracker.update(timestampSec, combinedInputs);
          const matchByIndex = new Map<number, string>();
          for (const m of matches) {
            matchByIndex.set(m.detectionIndex, m.trackId);
          }

          const numPersons = segResult.persons.length;
          for (let pi = 0; pi < numPersons; pi += 1) {
            const trackId = matchByIndex.get(pi);
            if (!trackId) continue;

            const person = segResult.persons[pi];
            const linkedFaces = personFaceIndices[pi];
            for (const fi of linkedFaces) {
              const { face, prediction } = facesWithGender[fi];
              recordVote(trackId, {
                timestampSec,
                gender: prediction.gender,
                faceConfidence: face.confidence,
                genderConfidence: prediction.confidence,
                faceAreaRatio: Math.max(0, face.bbox[2]) * Math.max(0, face.bbox[3]),
              });
            }

            // Prefer person thumbnails from frames where a face is visible
            const thumbScore =
              linkedFaces.length > 0 ? person.confidence * 1.5 : person.confidence;
            await maybeUpdateThumbnail(trackId, bitmap, person.bbox, thumbScore);
          }

          for (let u = 0; u < unmatchedFaceIndices.length; u += 1) {
            const detIdx = numPersons + u;
            const trackId = matchByIndex.get(detIdx);
            if (!trackId) continue;

            const fi = unmatchedFaceIndices[u];
            const { face, prediction } = facesWithGender[fi];
            recordVote(trackId, {
              timestampSec,
              gender: prediction.gender,
              faceConfidence: face.confidence,
              genderConfidence: prediction.confidence,
              faceAreaRatio: Math.max(0, face.bbox[2]) * Math.max(0, face.bbox[3]),
            });
            await maybeUpdateThumbnail(trackId, bitmap, face.bbox, face.confidence);
          }
        }

        safePostPort({
          type: 'frameDone',
          seq,
          timestampSec,
          trackCount: tracker.getTrackCount(),
        });
      } finally {
        try {
          bitmap.close();
        } catch {
          // Already closed
        }
      }
    }

    if (!finishMetadata) {
      throw new DOMException('Video scan cancelled', 'AbortError');
    }

    const rawTracks = tracker.finalize();
    const enrichedTracks = rawTracks.map((track) => {
      const thumbnailDataUrl = thumbnails.get(track.trackId);
      if (req.preset === 'women' || req.preset === 'men') {
        const consensus = resolveTrackGenderConsensus(
          votesByTrack.get(track.trackId) ?? [],
        );
        return {
          ...track,
          consensusGender: consensus.consensusGender,
          genderConfidence: consensus.genderConfidence,
          thumbnailDataUrl,
        };
      }
      if (req.preset === 'nsfw_awrah') {
        const label = track.keyframes[0]?.regionLabel ?? '';
        const inferredGender: TrackGender =
          label.startsWith('FEMALE_') || label === 'FACE_FEMALE'
            ? 'female'
            : label.startsWith('MALE_') || label === 'FACE_MALE'
              ? 'male'
              : 'unknown';
        let maxConf = 0;
        for (const kf of track.keyframes) {
          if (kf.confidence > maxConf) maxConf = kf.confidence;
        }
        return {
          ...track,
          consensusGender: inferredGender,
          genderConfidence: maxConf,
          thumbnailDataUrl,
        };
      }
      return {
        ...track,
        thumbnailDataUrl,
      };
    });

    const paddedTracks = applyTemporalPaddingToTracks(
      enrichedTracks,
      req.temporalPaddingSec,
      finishMetadata.sceneCutTimestampsSec,
      finishMetadata.durationSec,
    );

    const scanMs = Math.max(0, Math.round(performance.now() - scanStart));
    const roundedModelLoadMs = Math.max(
      0,
      Math.round(Math.min(modelLoadMs, performance.now() - totalStart)),
    );

    const scanResult: ScanResult = {
      mediaId: req.mediaId,
      durationSec: finishMetadata.durationSec,
      width: finishMetadata.width,
      height: finishMetadata.height,
      fps: finishMetadata.fps,
      preset: req.preset,
      tier: req.tier,
      backend: primaryBackend,
      sceneCutTimestampsSec: finishMetadata.sceneCutTimestampsSec,
      tracks: paddedTracks,
    };

    workerScope.postMessage({
      type: 'videoScanResult',
      id: req.id,
      result: {
        scanResult,
        decodedFrames: finishMetadata.decodedFrames,
        sampledFrames: finishMetadata.sampledFrames,
        sampleFps: finishMetadata.sampleFps,
        scanMs,
        modelLoadMs: roundedModelLoadMs,
        modelsLoaded,
      },
    });
  } catch (err) {
    const aborted = isAbortError(err);
    const message = err instanceof Error ? err.message : String(err);
    safePostPort({ type: 'mlError', message, aborted });
    workerScope.postMessage({
      type: 'error',
      id: req.id,
      message,
      aborted,
    });
  } finally {
    controller.signal.removeEventListener('abort', onAbort);
    drainQueueAndCloseBitmaps();
    abortControllers.delete(req.id);
    earlyCancelledIds.delete(req.id);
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
    const active = abortControllers.get(req.id);
    if (active) {
      active.abort();
    } else {
      earlyCancelledIds.add(req.id);
    }
    return;
  }

  queue = queue.then(async () => {
    if (req.type === 'analyzeImage') {
      await handleAnalyzeImage(req);
    } else if (req.type === 'startVideoScan') {
      await handleVideoScan(req);
    } else if (req.type === 'preload') {
      await handlePreload(req);
    } else if (req.type === 'dispose') {
      await runtime.disposeAll();
      workerScope.postMessage({ type: 'disposed', id: req.id });
    }
  });
};
