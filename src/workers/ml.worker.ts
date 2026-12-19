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
import { classifyFaceGenderFairFace } from '../ml/detectors/fairface';
import {
  MOBILECLIP2_INPUT_SIZE,
  classifyPersonBodyMobileClip2,
  classifyUpperBodyCropMobileClip2,
  l2NormalizeFloat32,
  type MobileClip2ScoreResult,
} from '../ml/detectors/mobileclip2';
import { detectNudeNet } from '../ml/detectors/nudenet';
import { detectPersonsRfDetrSeg, type PersonSegDetection } from '../ml/detectors/rfDetrSeg';
import { detectFacesScrfd } from '../ml/detectors/scrfd';
import { detectSegFormerClothes } from '../ml/detectors/segformerClothes';
import {
  detectFacesYuNet,
  type FaceDetection,
  type FaceLandmarks5,
} from '../ml/detectors/yunet';
import {
  buildAllFaceTracks,
  buildAwrahTracks,
  buildPersonAndFaceTracks,
  type FaceWithGender,
} from '../ml/imagePipeline';
import { unionFaceBoxesIntoPersonDetection } from '../ml/maskUtils';
import { clamp01, clampNormalizedBox, nonMaxSuppression } from '../ml/nms';
import {
  createCropThumbnailDataUrl,
  cropPersonUpperBodyRgba,
  extractSubRegionRgba,
  type RgbaImage,
} from '../ml/preprocess';
import { OrtRuntimeManager } from '../ml/runtime';
import { ByteTrackLite, type TrackerDetectionInput } from '../ml/tracker';
import {
  applyTemporalPaddingToTracks,
  matchFacesToPersons,
  propagateSameShotReIdVotes,
  resolveDualStreamGenderConsensus,
  type BodyGenderObservation,
  type GenderVoteObservation,
  type ReIdTrackCandidate,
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

const MAX_RESERVOIR_TRACKS = 24;
const MAX_CROPS_PER_TRACK = 5;
const MIN_CROP_SPACING_SEC = 0.6;
const MAX_TWO_STAGE_ROIS_PER_FRAME = 4;
const MAX_GENDER_FACES_PER_FRAME = 16;
const MAX_IMAGE_BODY_CLIPS = 12;

interface TrackCropSample {
  timestampSec: number;
  score: number;
  areaRatio: number;
  rgba256: RgbaImage;
}

class TrackCropReservoir {
  private readonly tracks = new Map<string, TrackCropSample[]>();

  consider(
    trackId: string,
    bitmap: ImageBitmap,
    personBbox: [number, number, number, number],
    timestampSec: number,
    confidence: number,
  ): void {
    const areaRatio = Math.max(0, personBbox[2]) * Math.max(0, personBbox[3]);
    if (areaRatio < 0.005) return;

    const score = confidence * Math.sqrt(Math.max(1e-4, areaRatio));
    let list = this.tracks.get(trackId);

    if (!list) {
      if (this.tracks.size >= MAX_RESERVOIR_TRACKS) return;
      list = [];
      this.tracks.set(trackId, list);
    }

    if (list.length < MAX_CROPS_PER_TRACK) {
      const tooClose = list.some(
        (c) => Math.abs(c.timestampSec - timestampSec) < MIN_CROP_SPACING_SEC,
      );
      if (tooClose) {
        const nearestIdx = list.findIndex(
          (c) => Math.abs(c.timestampSec - timestampSec) < MIN_CROP_SPACING_SEC,
        );
        if (nearestIdx >= 0 && score > list[nearestIdx].score * 1.15) {
          list[nearestIdx] = {
            timestampSec,
            score,
            areaRatio,
            rgba256: cropPersonUpperBodyRgba(bitmap, personBbox, MOBILECLIP2_INPUT_SIZE),
          };
        }
        return;
      }
      list.push({
        timestampSec,
        score,
        areaRatio,
        rgba256: cropPersonUpperBodyRgba(bitmap, personBbox, MOBILECLIP2_INPUT_SIZE),
      });
      return;
    }

    // Replace weakest crop when a substantially clearer frame arrives
    let worstIdx = 0;
    for (let i = 1; i < list.length; i += 1) {
      if (list[i].score < list[worstIdx].score) worstIdx = i;
    }
    if (score > list[worstIdx].score * 1.1) {
      list[worstIdx] = {
        timestampSec,
        score,
        areaRatio,
        rgba256: cropPersonUpperBodyRgba(bitmap, personBbox, MOBILECLIP2_INPUT_SIZE),
      };
    }
  }

  entries(): IterableIterator<[string, TrackCropSample[]]> {
    return this.tracks.entries();
  }

  size(): number {
    return this.tracks.size;
  }

  clear(): void {
    this.tracks.clear();
  }
}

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

function projectFaceFromRoi(
  face: FaceDetection,
  roi: [number, number, number, number],
): FaceDetection {
  const bbox = clampNormalizedBox(
    roi[0] + face.bbox[0] * roi[2],
    roi[1] + face.bbox[1] * roi[3],
    face.bbox[2] * roi[2],
    face.bbox[3] * roi[3],
  );
  let landmarks: FaceLandmarks5 | undefined;
  if (face.landmarks) {
    const l = face.landmarks;
    landmarks = [
      clamp01(roi[0] + l[0] * roi[2]),
      clamp01(roi[1] + l[1] * roi[3]),
      clamp01(roi[0] + l[2] * roi[2]),
      clamp01(roi[1] + l[3] * roi[3]),
      clamp01(roi[0] + l[4] * roi[2]),
      clamp01(roi[1] + l[5] * roi[3]),
      clamp01(roi[0] + l[6] * roi[2]),
      clamp01(roi[1] + l[7] * roi[3]),
      clamp01(roi[0] + l[8] * roi[2]),
      clamp01(roi[1] + l[9] * roi[3]),
    ];
  }
  return { bbox, confidence: face.confidence, landmarks };
}

/**
 * Runs SCRFD face detection on the full frame, then performs a 2-stage
 * native-resolution crop pass on the upper 62% of up to 4 unmatched person
 * boxes so small, profile, motion-blurred, or hijab-framed faces are caught.
 */
async function detectFacesWithTwoStageCrop(
  bitmap: ImageBitmap,
  persons: readonly PersonSegDetection[],
  scrfdModelId: 'scrfd-2.5g' | 'scrfd-10g',
  signal: AbortSignal,
  scoreThreshold = 0.35,
): Promise<FaceDetection[]> {
  const fullRes = await detectFacesScrfd(runtime, bitmap, scrfdModelId, {
    scoreThreshold,
    signal,
  });

  const allFaces: FaceDetection[] = [...fullRes.faces];
  if (persons.length === 0) return allFaces;

  const { personFaceIndices } = matchFacesToPersons(persons, allFaces);
  const unmatchedPersons = persons
    .map((person, idx) => ({
      person,
      area: Math.max(0, person.bbox[2]) * Math.max(0, person.bbox[3]),
      hasFace: personFaceIndices[idx].length > 0,
    }))
    .filter((item) => !item.hasFace && item.area >= 0.008)
    .sort((a, b) => b.area - a.area)
    .slice(0, MAX_TWO_STAGE_ROIS_PER_FRAME);

  for (const item of unmatchedPersons) {
    if (signal.aborted) {
      throw new DOMException('Scan cancelled', 'AbortError');
    }
    const [px, py, pw, ph] = item.person.bbox;
    const roi = clampNormalizedBox(
      px - pw * 0.12,
      py - ph * 0.12,
      pw * 1.24,
      ph * 0.62,
    );
    if (roi[2] < 0.04 || roi[3] < 0.04) continue;

    const crop = extractSubRegionRgba(bitmap, roi, 640);
    const roiRes = await detectFacesScrfd(runtime, crop, scrfdModelId, {
      scoreThreshold: Math.max(0.25, scoreThreshold - 0.05),
      signal,
    });
    for (const det of roiRes.faces) {
      allFaces.push(projectFaceFromRoi(det, roi));
    }
  }

  return allFaces.length > fullRes.faces.length
    ? nonMaxSuppression(allFaces, 0.45, 64)
    : allFaces;
}

function computeMeanNormalizedEmbedding(
  embeddings: readonly Float32Array[],
): Float32Array | null {
  if (embeddings.length === 0) return null;
  const dim = embeddings[0].length;
  const acc = new Float32Array(dim);
  for (const emb of embeddings) {
    const len = Math.min(dim, emb.length);
    for (let i = 0; i < len; i += 1) {
      acc[i] += emb[i];
    }
  }
  return l2NormalizeFloat32(acc);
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

    const segModelId: ModelId = req.tier === 'high' ? 'person-seg-high' : 'person-seg-lite';
    const scrfdModelId: 'scrfd-2.5g' | 'scrfd-10g' =
      req.tier === 'high' ? 'scrfd-10g' : 'scrfd-2.5g';
    const fairfaceModelId: ModelId = req.tier === 'high' ? 'fairface-q8' : 'fairface-q4';
    const clipModelId: ModelId = req.tier === 'high' ? 'mobileclip2-s2' : 'mobileclip2-s0';

    if (req.preset === 'all_faces') {
      const faceId: ModelId = req.tier === 'high' ? 'scrfd-10g' : 'yunet-2023mar';
      await runtime.releaseUnusedSessions(new Set([faceId]));
      await loadModelTracked(faceId);
    } else if (req.preset === 'nsfw_awrah') {
      const nudeId: ModelId = req.tier === 'high' ? 'nudenet-640m' : 'nudenet-320n';
      await runtime.releaseUnusedSessions(new Set([nudeId, 'segformer-clothes-q8']));
      await loadModelTracked(nudeId);
      await loadModelTracked('segformer-clothes-q8');
    } else {
      await runtime.releaseUnusedSessions(
        new Set([segModelId, scrfdModelId, fairfaceModelId]),
      );
      await loadModelTracked(segModelId);
      await loadModelTracked(scrfdModelId);
      await loadModelTracked(fairfaceModelId);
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
      const faces =
        req.tier === 'high'
          ? (
              await detectFacesScrfd(runtime, req.imageBitmap, 'scrfd-10g', {
                scoreThreshold: 0.35,
                signal: controller.signal,
              })
            ).faces
          : (
              await detectFacesYuNet(runtime, req.imageBitmap, {
                scoreThreshold: 0.4,
                signal: controller.signal,
              })
            ).faces;
      const thumbnails = await Promise.all(
        faces.map((f) => createCropThumbnailDataUrl(req.imageBitmap, f.bbox)),
      );
      tracks = buildAllFaceTracks(faces, thumbnails);
    } else if (req.preset === 'nsfw_awrah') {
      const { detections } = await detectNudeNet(runtime, req.imageBitmap, req.tier, {
        scoreThreshold: 0.2,
        signal: controller.signal,
      });
      emitProgress(req.id, {
        phase: 'scanning',
        percent: 60,
        detail: 'Segmenting hair, arms, legs & face',
      });
      const { detections: segDetections } = await detectSegFormerClothes(
        runtime,
        req.imageBitmap,
        { signal: controller.signal },
      );
      const thumbnails = await Promise.all(
        detections.map((d) => createCropThumbnailDataUrl(req.imageBitmap, d.bbox)),
      );
      const segThumbnails = await Promise.all(
        segDetections.map((d) => createCropThumbnailDataUrl(req.imageBitmap, d.bbox)),
      );
      tracks = buildAwrahTracks(detections, thumbnails, segDetections, segThumbnails);
    } else {
      const segResult = await detectPersonsRfDetrSeg(runtime, req.imageBitmap, req.tier, {
        scoreThreshold: 0.25,
        signal: controller.signal,
      });
      emitProgress(req.id, {
        phase: 'scanning',
        percent: 42,
        detail: 'Detecting & aligning faces (SCRFD)',
      });
      const detectedFaces = await detectFacesWithTwoStageCrop(
        req.imageBitmap,
        segResult.persons,
        scrfdModelId,
        controller.signal,
        0.35,
      );

      const facesWithGender: FaceWithGender[] = [];
      for (const face of detectedFaces) {
        if (controller.signal.aborted) {
          throw new DOMException('Analysis cancelled', 'AbortError');
        }
        const { prediction } = await classifyFaceGenderFairFace(
          runtime,
          req.imageBitmap,
          face.bbox,
          face.landmarks,
          req.tier,
          { signal: controller.signal },
        );
        facesWithGender.push({ face, prediction });
      }

      // Release frame-loop models before loading MobileCLIP2 to bound peak VRAM
      const personBodyResults: Array<MobileClip2ScoreResult | undefined> = new Array(
        segResult.persons.length,
      );
      if (segResult.persons.length > 0) {
        await runtime.releaseUnusedSessions(new Set([clipModelId]));
        emitProgress(req.id, {
          phase: 'scanning',
          percent: 72,
          detail: 'Verifying headwear & body context (MobileCLIP2)',
        });
        await loadModelTracked(clipModelId);

        const rankedIndices = segResult.persons
          .map((p, idx) => ({
            idx,
            score: p.confidence * Math.sqrt(Math.max(1e-4, p.bbox[2] * p.bbox[3])),
          }))
          .sort((a, b) => b.score - a.score)
          .slice(0, MAX_IMAGE_BODY_CLIPS);

        for (const item of rankedIndices) {
          if (controller.signal.aborted) {
            throw new DOMException('Analysis cancelled', 'AbortError');
          }
          const { result } = await classifyPersonBodyMobileClip2(
            runtime,
            req.imageBitmap,
            segResult.persons[item.idx].bbox,
            req.tier,
            { signal: controller.signal },
          );
          personBodyResults[item.idx] = result;
        }
        await runtime.releaseSession(clipModelId);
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
        personBodyResults,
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

  const cropReservoir = new TrackCropReservoir();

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

    const segModelId: ModelId = req.tier === 'high' ? 'person-seg-high' : 'person-seg-lite';
    const scrfdModelId: 'scrfd-2.5g' | 'scrfd-10g' =
      req.tier === 'high' ? 'scrfd-10g' : 'scrfd-2.5g';
    const fairfaceModelId: ModelId = req.tier === 'high' ? 'fairface-q8' : 'fairface-q4';
    const clipModelId: ModelId = req.tier === 'high' ? 'mobileclip2-s2' : 'mobileclip2-s0';

    if (req.preset === 'all_faces') {
      const faceId: ModelId = req.tier === 'high' ? 'scrfd-10g' : 'yunet-2023mar';
      await runtime.releaseUnusedSessions(new Set([faceId]));
      await loadModelTracked(faceId);
    } else if (req.preset === 'nsfw_awrah') {
      const nudeId: ModelId = req.tier === 'high' ? 'nudenet-640m' : 'nudenet-320n';
      await runtime.releaseUnusedSessions(new Set([nudeId, 'segformer-clothes-q8']));
      await loadModelTracked(nudeId);
      await loadModelTracked('segformer-clothes-q8');
    } else {
      // Phase 1A: Load frame-loop models only; defer MobileCLIP2 to Phase 1B
      await runtime.releaseUnusedSessions(
        new Set([segModelId, scrfdModelId, fairfaceModelId]),
      );
      await loadModelTracked(segModelId);
      await loadModelTracked(scrfdModelId);
      await loadModelTracked(fairfaceModelId);
    }

    if (controller.signal.aborted) {
      throw new DOMException('Video scan cancelled', 'AbortError');
    }

    const primaryBackend = pickPrimaryBackend(modelsLoaded);
    const tracker = new ByteTrackLite(
      req.preset === 'all_faces'
        ? { highScoreThreshold: 0.42, lowScoreThreshold: 0.22 }
        : req.preset === 'nsfw_awrah'
          ? { highScoreThreshold: 0.25, lowScoreThreshold: 0.15, maxMaskSide: 128 }
          : { highScoreThreshold: 0.35, lowScoreThreshold: 0.2, maxMaskSide: 128 },
    );

    const faceVotesByTrack = new Map<string, GenderVoteObservation[]>();
    const thumbnails = new Map<string, string | undefined>();
    const bestThumbScore = new Map<string, number>();
    const thumbUpdates = new Map<string, number>();

    const recordFaceVote = (trackId: string, vote: GenderVoteObservation) => {
      let list = faceVotesByTrack.get(trackId);
      if (!list) {
        list = [];
        faceVotesByTrack.set(trackId, list);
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
    let sampledIdx = 0;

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
          const faces =
            req.tier === 'high'
              ? (
                  await detectFacesScrfd(runtime, bitmap, 'scrfd-10g', {
                    scoreThreshold: 0.28,
                    signal: controller.signal,
                  })
                ).faces
              : (
                  await detectFacesYuNet(runtime, bitmap, {
                    scoreThreshold: 0.25,
                    signal: controller.signal,
                  })
                ).faces;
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

          // Run pixel-accurate SegFormer-B2-Clothes on frame 0, scene cuts, and every 2nd sampled frame
          if (isSceneCut || sampledIdx % 2 === 0) {
            const { detections: segDetections } = await detectSegFormerClothes(
              runtime,
              bitmap,
              { signal: controller.signal },
            );
            for (const sd of segDetections) {
              inputs.push({
                kind: 'awrah_region',
                bbox: sd.bbox,
                confidence: sd.confidence,
                mask: sd.mask,
                regionLabel: sd.regionLabel,
              });
            }
          }

          const matches = tracker.update(timestampSec, inputs);
          for (const match of matches) {
            const input = inputs[match.detectionIndex];
            await maybeUpdateThumbnail(
              match.trackId,
              bitmap,
              input.bbox,
              input.confidence,
            );
          }
        } else {
          const segResult = await detectPersonsRfDetrSeg(runtime, bitmap, req.tier, {
            scoreThreshold: 0.2,
            maskMaxSide: 128,
            signal: controller.signal,
          });
          const detectedFaces = await detectFacesWithTwoStageCrop(
            bitmap,
            segResult.persons,
            scrfdModelId,
            controller.signal,
            0.32,
          );

          // Cap gender classification to top 16 faces per frame to avoid crowd stalls
          const rankedFaces = [...detectedFaces]
            .sort((a, b) => {
              const scoreA = a.confidence * Math.sqrt(Math.max(1e-4, a.bbox[2] * a.bbox[3]));
              const scoreB = b.confidence * Math.sqrt(Math.max(1e-4, b.bbox[2] * b.bbox[3]));
              return scoreB - scoreA;
            })
            .slice(0, MAX_GENDER_FACES_PER_FRAME);

          const facesWithGender: FaceWithGender[] = [];
          for (const face of rankedFaces) {
            if (controller.signal.aborted) {
              throw new DOMException('Video scan cancelled', 'AbortError');
            }
            const { prediction } = await classifyFaceGenderFairFace(
              runtime,
              bitmap,
              face.bbox,
              face.landmarks,
              req.tier,
              { signal: controller.signal },
            );
            facesWithGender.push({ face, prediction });
          }

          const { personFaceIndices, unmatchedFaceIndices } = matchFacesToPersons(
            segResult.persons,
            facesWithGender.map((fg) => fg.face),
          );

          // Union matched (expanded) face boxes into each person's mask BEFORE tracking
          // so RF-DETR-Seg never clips a moving hijabi woman's face or headscarf edge.
          const mergedPersons = segResult.persons.map((p, pi) => {
            const matchedFaceBoxes = personFaceIndices[pi].map(
              (fi) => facesWithGender[fi].face.bbox,
            );
            return unionFaceBoxesIntoPersonDetection(p, matchedFaceBoxes, 128);
          });

          const combinedInputs: TrackerDetectionInput[] = [
            ...segResult.persons.map((p, pi) => ({
              kind: 'person' as const,
              bbox: mergedPersons[pi].bbox,
              confidence: p.confidence,
              mask: mergedPersons[pi].mask,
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
              recordFaceVote(trackId, {
                timestampSec,
                gender: prediction.gender,
                faceConfidence: face.confidence,
                genderConfidence: prediction.confidence,
                faceAreaRatio: Math.max(0, face.bbox[2]) * Math.max(0, face.bbox[3]),
              });
            }

            // Reservoir up to 5 crisp upper-body crops per track for Phase 1B MobileCLIP2
            cropReservoir.consider(
              trackId,
              bitmap,
              mergedPersons[pi].bbox,
              timestampSec,
              person.confidence,
            );

            // Prefer person thumbnails from frames where a face is visible
            const thumbScore =
              linkedFaces.length > 0 ? person.confidence * 1.5 : person.confidence;
            await maybeUpdateThumbnail(
              trackId,
              bitmap,
              mergedPersons[pi].bbox,
              thumbScore,
            );
          }

          for (let u = 0; u < unmatchedFaceIndices.length; u += 1) {
            const detIdx = numPersons + u;
            const trackId = matchByIndex.get(detIdx);
            if (!trackId) continue;

            const fi = unmatchedFaceIndices[u];
            const { face, prediction } = facesWithGender[fi];
            recordFaceVote(trackId, {
              timestampSec,
              gender: prediction.gender,
              faceConfidence: face.confidence,
              genderConfidence: prediction.confidence,
              faceAreaRatio: Math.max(0, face.bbox[2]) * Math.max(0, face.bbox[3]),
            });
            await maybeUpdateThumbnail(trackId, bitmap, face.bbox, face.confidence);
          }
        }

        sampledIdx += 1;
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

    // Phase 1B: Unload frame-loop models before loading MobileCLIP2, then run
    // zero-shot hijab/body verification & compute visual Re-ID embeddings per track.
    const bodyVotesByTrack = new Map<string, BodyGenderObservation[]>();
    const embeddingsByTrack = new Map<string, Float32Array | null>();

    if (
      (req.preset === 'women' || req.preset === 'men') &&
      cropReservoir.size() > 0
    ) {
      await runtime.releaseUnusedSessions(new Set([clipModelId]));
      emitProgress(req.id, {
        phase: 'scanning',
        percent: 96,
        detail: `Verifying tracks & headwear (${req.tier === 'high' ? 'MobileCLIP2-S2' : 'MobileCLIP2-S0'})…`,
      });
      await loadModelTracked(clipModelId);

      try {
        for (const [trackId, crops] of cropReservoir.entries()) {
          if (controller.signal.aborted) {
            throw new DOMException('Video scan cancelled', 'AbortError');
          }
          const obsList: BodyGenderObservation[] = [];
          const embs: Float32Array[] = [];
          for (const crop of crops) {
            if (controller.signal.aborted) {
              throw new DOMException('Video scan cancelled', 'AbortError');
            }
            const { result } = await classifyUpperBodyCropMobileClip2(
              runtime,
              crop.rgba256,
              req.tier,
              { signal: controller.signal },
            );
            obsList.push({
              timestampSec: crop.timestampSec,
              gender: result.gender,
              confidence: result.confidence,
              femaleProb: result.femaleProb,
              maleProb: result.maleProb,
              hijabProb: result.hijabProb,
              areaRatio: crop.areaRatio,
            });
            embs.push(result.embedding);
          }
          bodyVotesByTrack.set(trackId, obsList);
          embeddingsByTrack.set(trackId, computeMeanNormalizedEmbedding(embs));
        }
      } finally {
        cropReservoir.clear();
        await runtime.releaseSession(clipModelId);
      }
    }

    // Same-shot visual Re-ID vote propagation across brief fast-motion track breaks
    let propagatedVotes: Map<
      string,
      { faceVotes: GenderVoteObservation[]; bodyVotes: BodyGenderObservation[] }
    > | null = null;
    if (req.preset === 'women' || req.preset === 'men') {
      const candidates: ReIdTrackCandidate[] = rawTracks
        .filter((tr) => tr.kind === 'person')
        .map((tr) => ({
          trackId: tr.trackId,
          startSec: tr.startSec,
          endSec: tr.endSec,
          embedding: embeddingsByTrack.get(tr.trackId) ?? null,
          faceVotes: faceVotesByTrack.get(tr.trackId) ?? [],
          bodyVotes: bodyVotesByTrack.get(tr.trackId) ?? [],
        }));
      propagatedVotes = propagateSameShotReIdVotes(
        candidates,
        finishMetadata.sceneCutTimestampsSec,
      );
    }

    const enrichedTracks = rawTracks.map((track) => {
      const thumbnailDataUrl = thumbnails.get(track.trackId);
      if (req.preset === 'women' || req.preset === 'men') {
        const pooled = propagatedVotes?.get(track.trackId);
        const faceObs = pooled?.faceVotes ?? faceVotesByTrack.get(track.trackId) ?? [];
        const bodyObs = pooled?.bodyVotes ?? bodyVotesByTrack.get(track.trackId) ?? [];
        const consensus = resolveDualStreamGenderConsensus(faceObs, bodyObs);
        return {
          ...track,
          consensusGender: consensus.consensusGender,
          genderConfidence: consensus.genderConfidence,
          hijabDetected: consensus.hijabDetected,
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
      backend: pickPrimaryBackend(modelsLoaded),
      sceneCutTimestampsSec: finishMetadata.sceneCutTimestampsSec,
      tracks: paddedTracks,
    };

    emitProgress(req.id, {
      phase: 'scanning',
      percent: 100,
      processedFrames: finishMetadata.decodedFrames,
      totalFrames: finishMetadata.decodedFrames,
    });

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
    cropReservoir.clear();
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
