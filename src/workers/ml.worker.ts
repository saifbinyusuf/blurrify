import type { ModelId } from '../config/models';
import {
  AggregateModelDownloadTracker,
  isModelCacheAvailable,
  loadModelBytes,
  planModelDownloads,
  predownloadModels,
} from '../storage/modelCache';
import type {
  ExecutionBackend,
  ImageAnalysisResult,
  LoadedModelTelemetry,
  PresetMode,
  QualityTier,
  ScanResult,
  StrictnessLevel,
  TrackGender,
  VideoScanResult,
  WorkerProgressEvent,
} from '../types/pipeline';
import type {
  MlToVideoMessage,
  VideoToMlMessage,
} from '../types/videoWorker';
import {
  classifyFaceGendersFairFaceBatch,
  type FairFaceCropTarget,
} from '../ml/detectors/fairface';
import {
  MOBILECLIP2_INPUT_SIZE,
  classifyUpperBodyCropsMobileClip2Batch,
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
import {
  clamp01,
  clampNormalizedBox,
  computeIoU,
  nonMaxSuppression,
  type NormalizedBox,
} from '../ml/nms';
import {
  createCropThumbnailDataUrl,
  cropPersonUpperBodyRgba,
  type RgbaImage,
} from '../ml/preprocess';
import { OrtRuntimeManager, type RuntimeProbeResult } from '../ml/runtime';
import { ByteTrackLite, type TrackerDetectionInput } from '../ml/tracker';
import {
  applyTemporalPaddingToTracks,
  computeGenderVoteWeight,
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
      autoConvert?: boolean;
      strictness?: StrictnessLevel;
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

// Consensus-locked FairFace ViT throttling constants (modesty-safe with periodic drift checks)
const FAIRFACE_LOCK_MIN_VOTES = 12;
const FAIRFACE_LOCK_MIN_WEIGHT = 0.8;
const FAIRFACE_LOCK_MIN_AGREEMENT = 0.95;
const FAIRFACE_DRIFT_CHECK_INTERVAL_SEC = 1.5;

// Back-turned 2-stage SCRFD throttle constants
const TWO_STAGE_MISS_STREAK_THRESHOLD = 3;
const TWO_STAGE_THROTTLE_PERIOD = 4;

interface TrackVoteRunningState {
  voteCount: number;
  femaleWeight: number;
  maleWeight: number;
  lastVoteSec: number;
  lastMaxFaceArea: number;
}

interface BackTurnedThrottleState {
  missStreak: number;
  skipCounter: number;
}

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

interface PreparedModelsHandle {
  deferredPreloaded: boolean;
  loadModelTracked: (
    modelId: ModelId,
    loadOpts?: { reportDownload?: boolean },
  ) => Promise<void>;
  getModelLoadMs: () => number;
}

async function prepareModelsForRun(params: {
  reqId: string;
  phase1aIds: readonly ModelId[];
  deferredModelIds: readonly ModelId[];
  probe: RuntimeProbeResult;
  signal: AbortSignal;
  modelsLoaded: LoadedModelTelemetry[];
}): Promise<PreparedModelsHandle> {
  const { reqId, phase1aIds, deferredModelIds, probe, signal, modelsLoaded } = params;
  let modelLoadMs = 0;

  if (!probe.canKeepSessionsWarm) {
    await runtime.releaseUnusedSessions(new Set(phase1aIds));
  }

  const canCacheDeferred = probe.canKeepSessionsWarm || isModelCacheAvailable();
  const upfrontIds: ModelId[] = canCacheDeferred
    ? [...phase1aIds, ...deferredModelIds]
    : [...phase1aIds];

  const plan = await planModelDownloads(upfrontIds, {
    skipModelIds: runtime.getWarmModelIds(),
    signal,
  });

  const downloadedThisRun = new Set<ModelId>(
    plan.modelsToDownload.map((m) => m.modelId),
  );

  const tracker = new AggregateModelDownloadTracker(
    plan.modelsToDownload,
    (agg) => {
      const detail = agg.done ? 'Initializing tools…' : 'Downloading tools…';
      emitProgress(reqId, {
        phase: 'downloading',
        percent: agg.percent,
        detail,
      });
    },
  );

  const loadModelTracked = async (
    modelId: ModelId,
    loadOpts?: { reportDownload?: boolean },
  ): Promise<void> => {
    const t0 = performance.now();
    const ctx = await runtime.getSession(modelId, {
      manifest: plan.manifest,
      onProgress:
        loadOpts?.reportDownload === false ? undefined : tracker.handleModelProgress,
      signal,
    });
    modelLoadMs += performance.now() - t0;
    modelsLoaded.push({
      modelId: ctx.resolvedModelId,
      cached: ctx.fromCache && !downloadedThisRun.has(ctx.resolvedModelId),
      backend: ctx.backend,
    });
  };

  if (plan.modelsToDownload.length > 0) {
    tracker.emitInitial();
  }

  if (probe.canKeepSessionsWarm) {
    const prefetchPromise = runtime.prefetchModelBytes(upfrontIds, {
      manifest: plan.manifest,
      onProgress: tracker.handleModelProgress,
      signal,
    });
    const loadPhase1a = (async () => {
      for (const id of phase1aIds) {
        await loadModelTracked(id);
      }
    })();
    await Promise.all([loadPhase1a, prefetchPromise]);
  } else {
    // Low-RAM/mobile: stream deferred models straight to Cache API and drop their buffers
    // before holding Phase 1A model bytes/sessions in memory.
    if (canCacheDeferred) {
      for (const id of deferredModelIds) {
        if (!downloadedThisRun.has(id)) continue;
        if (signal.aborted) {
          throw new DOMException('Cancelled', 'AbortError');
        }
        await loadModelBytes(id, {
          manifest: plan.manifest,
          onProgress: tracker.handleModelProgress,
          signal,
        });
      }
    }

    const prefetchPromise = runtime.prefetchModelBytes(phase1aIds, {
      manifest: plan.manifest,
      onProgress: tracker.handleModelProgress,
      signal,
    });
    const loadPhase1a = (async () => {
      for (const id of phase1aIds) {
        await loadModelTracked(id);
      }
    })();
    await Promise.all([loadPhase1a, prefetchPromise]);
  }

  return {
    deferredPreloaded: canCacheDeferred,
    loadModelTracked,
    getModelLoadMs: () => modelLoadMs,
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

function shouldClassifyTrackFace(
  state: TrackVoteRunningState | undefined,
  timestampSec: number,
  faceArea: number,
): boolean {
  if (!state) return true;
  if (state.voteCount < FAIRFACE_LOCK_MIN_VOTES) return true;
  const totalW = state.femaleWeight + state.maleWeight;
  if (totalW < FAIRFACE_LOCK_MIN_WEIGHT) return true;
  const agreement = Math.max(state.femaleWeight, state.maleWeight) / totalW;
  if (agreement < FAIRFACE_LOCK_MIN_AGREEMENT) return true;
  // Periodic drift sanity check + immediate re-check when a much closer/clearer view appears
  if (timestampSec - state.lastVoteSec >= FAIRFACE_DRIFT_CHECK_INTERVAL_SEC) return true;
  if (faceArea > state.lastMaxFaceArea * 1.6) return true;
  return false;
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
 * single-pass hardware ROI crop on the upper 62% of up to 4 unmatched person
 * boxes so small, profile, motion-blurred, or hijab-framed faces are caught
 * without double-resampling in JS.
 */
async function detectFacesWithTwoStageCrop(
  bitmap: ImageBitmap,
  persons: readonly PersonSegDetection[],
  scrfdModelId: 'scrfd-2.5g' | 'scrfd-10g',
  signal: AbortSignal,
  scoreThreshold = 0.35,
  skipPersonIndices?: ReadonlySet<number>,
): Promise<{
  faces: FaceDetection[];
  twoStageAttemptedPersonIndices: number[];
  twoStageFoundFacePersonIndices: Set<number>;
}> {
  const fullRes = await detectFacesScrfd(runtime, bitmap, scrfdModelId, {
    scoreThreshold,
    signal,
  });

  const allFaces: FaceDetection[] = [...fullRes.faces];
  const twoStageAttemptedPersonIndices: number[] = [];
  const twoStageFoundFacePersonIndices = new Set<number>();

  if (persons.length === 0) {
    return {
      faces: allFaces,
      twoStageAttemptedPersonIndices,
      twoStageFoundFacePersonIndices,
    };
  }

  const { personFaceIndices } = matchFacesToPersons(persons, allFaces);
  const unmatchedPersons = persons
    .map((person, idx) => ({
      person,
      idx,
      area: Math.max(0, person.bbox[2]) * Math.max(0, person.bbox[3]),
      hasFace: personFaceIndices[idx].length > 0,
    }))
    .filter(
      (item) =>
        !item.hasFace &&
        item.area >= 0.008 &&
        !skipPersonIndices?.has(item.idx),
    )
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

    twoStageAttemptedPersonIndices.push(item.idx);
    const roiRes = await detectFacesScrfd(runtime, bitmap, scrfdModelId, {
      sourceRect: roi,
      scoreThreshold: Math.max(0.25, scoreThreshold - 0.05),
      signal,
    });
    if (roiRes.faces.length > 0) {
      twoStageFoundFacePersonIndices.add(item.idx);
      for (const det of roiRes.faces) {
        allFaces.push(projectFaceFromRoi(det, roi));
      }
    }
  }

  const faces =
    allFaces.length > fullRes.faces.length
      ? nonMaxSuppression(allFaces, 0.45, 64)
      : allFaces;

  return {
    faces,
    twoStageAttemptedPersonIndices,
    twoStageFoundFacePersonIndices,
  };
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

  const modelsLoaded: LoadedModelTelemetry[] = [];
  const totalStart = performance.now();

  try {
    if (earlyCancelledIds.delete(req.id)) {
      throw new DOMException('Analysis cancelled', 'AbortError');
    }

    const probe = await runtime.init();

    const segModelId = await runtime.resolveModelId(
      req.tier === 'high' ? 'person-seg-high' : 'person-seg-lite',
    );
    const scrfdModelId: 'scrfd-2.5g' | 'scrfd-10g' =
      req.tier === 'high' ? 'scrfd-10g' : 'scrfd-2.5g';
    const fairfaceModelId = await runtime.resolveModelId(
      req.tier === 'high' ? 'fairface-q8' : 'fairface-q4',
    );
    const clipModelId: ModelId = req.tier === 'high' ? 'mobileclip2-s2' : 'mobileclip2-s0';

    let phase1aIds: ModelId[];
    let deferredModelIds: ModelId[] = [];
    if (req.preset === 'all_faces') {
      phase1aIds = [req.tier === 'high' ? 'scrfd-10g' : 'yunet-2023mar'];
    } else if (req.preset === 'nsfw_awrah') {
      const nudeId: ModelId = req.tier === 'high' ? 'nudenet-640m' : 'nudenet-320n';
      const segformerId = await runtime.resolveModelId('segformer-clothes-q8');
      phase1aIds = [nudeId, segformerId];
    } else {
      phase1aIds = [segModelId, scrfdModelId, fairfaceModelId];
      deferredModelIds = [clipModelId];
    }

    const prepared = await prepareModelsForRun({
      reqId: req.id,
      phase1aIds,
      deferredModelIds,
      probe,
      signal: controller.signal,
      modelsLoaded,
    });

    if (controller.signal.aborted) {
      throw new DOMException('Analysis cancelled', 'AbortError');
    }

    emitProgress(req.id, {
      phase: 'scanning',
      percent: 15,
      detail: 'Analyzing photo…',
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
        detail: 'Detecting areas…',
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
        detail: 'Detecting faces…',
      });
      const { faces: detectedFaces } = await detectFacesWithTwoStageCrop(
        req.imageBitmap,
        segResult.persons,
        scrfdModelId,
        controller.signal,
        0.35,
      );

      const { predictions } = await classifyFaceGendersFairFaceBatch(
        runtime,
        req.imageBitmap,
        detectedFaces,
        req.tier,
        { maxBatchSize: 8, signal: controller.signal },
      );
      const facesWithGender: FaceWithGender[] = detectedFaces.map((face, idx) => ({
        face,
        prediction: predictions[idx],
      }));

      // Release frame-loop models before MobileCLIP2 only on low-RAM/mobile devices
      const personBodyResults: Array<MobileClip2ScoreResult | undefined> = new Array(
        segResult.persons.length,
      );
      if (segResult.persons.length > 0) {
        if (!probe.canKeepSessionsWarm) {
          await runtime.releaseUnusedSessions(new Set([clipModelId]));
        }
        emitProgress(req.id, {
          phase: 'scanning',
          percent: 72,
          detail: 'Refining detections…',
        });
        await prepared.loadModelTracked(clipModelId, {
          reportDownload: !prepared.deferredPreloaded,
        });

        const rankedIndices = segResult.persons
          .map((p, idx) => ({
            idx,
            score: p.confidence * Math.sqrt(Math.max(1e-4, p.bbox[2] * p.bbox[3])),
          }))
          .sort((a, b) => b.score - a.score)
          .slice(0, MAX_IMAGE_BODY_CLIPS);

        const crops = rankedIndices.map((item) =>
          cropPersonUpperBodyRgba(
            req.imageBitmap,
            segResult.persons[item.idx].bbox,
            MOBILECLIP2_INPUT_SIZE,
          ),
        );
        const batchBodyRes = await classifyUpperBodyCropsMobileClip2Batch(
          runtime,
          crops,
          req.tier,
          { batchSize: 8, signal: controller.signal },
        );
        for (let i = 0; i < rankedIndices.length; i += 1) {
          personBodyResults[rankedIndices[i].idx] = batchBodyRes.results[i];
        }
        if (!probe.canKeepSessionsWarm) {
          await runtime.releaseSession(clipModelId);
        }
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
      Math.round(Math.min(prepared.getModelLoadMs(), performance.now() - totalStart)),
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
    if (!controller.signal.aborted) {
      controller.abort();
    }
    runtime.clearPrefetchedBytes();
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
          detail: 'Downloading tools (one-time setup)…',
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
  const modelsLoaded: LoadedModelTelemetry[] = [];
  const totalStart = performance.now();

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

    const probe = await runtime.init();
    const skipThumbnails = Boolean(req.autoConvert);
    // In Balanced 1-Click Auto-Convert for nsfw_awrah, Review Studio is skipped and all
    // SegFormer AWRAH_* layers default OFF, so skipping SegFormer is 100% bit-identical.
    const runSegFormer = !(
      req.autoConvert &&
      req.preset === 'nsfw_awrah' &&
      (req.strictness ?? 'balanced') === 'balanced'
    );

    const segModelId = await runtime.resolveModelId(
      req.tier === 'high' ? 'person-seg-high' : 'person-seg-lite',
    );
    const scrfdModelId: 'scrfd-2.5g' | 'scrfd-10g' =
      req.tier === 'high' ? 'scrfd-10g' : 'scrfd-2.5g';
    const fairfaceModelId = await runtime.resolveModelId(
      req.tier === 'high' ? 'fairface-q8' : 'fairface-q4',
    );
    const clipModelId: ModelId = req.tier === 'high' ? 'mobileclip2-s2' : 'mobileclip2-s0';

    let phase1aIds: ModelId[];
    let deferredModelIds: ModelId[] = [];
    if (req.preset === 'all_faces') {
      phase1aIds = [req.tier === 'high' ? 'scrfd-10g' : 'yunet-2023mar'];
    } else if (req.preset === 'nsfw_awrah') {
      const nudeId: ModelId = req.tier === 'high' ? 'nudenet-640m' : 'nudenet-320n';
      phase1aIds = [nudeId];
      if (runSegFormer) {
        phase1aIds.push(await runtime.resolveModelId('segformer-clothes-q8'));
      }
    } else {
      phase1aIds = [segModelId, scrfdModelId, fairfaceModelId];
      deferredModelIds = [clipModelId];
    }

    const prepared = await prepareModelsForRun({
      reqId: req.id,
      phase1aIds,
      deferredModelIds,
      probe,
      signal: controller.signal,
      modelsLoaded,
    });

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
    const trackVoteState = new Map<string, TrackVoteRunningState>();
    const backTurnedState = new Map<string, BackTurnedThrottleState>();
    let prevFrameTrackedPersons: Array<{ trackId: string; bbox: NormalizedBox }> = [];
    let lastTrackedInputs: TrackerDetectionInput[] = [];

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

      const signed = computeGenderVoteWeight(vote);
      if (signed !== 0) {
        let st = trackVoteState.get(trackId);
        if (!st) {
          st = {
            voteCount: 0,
            femaleWeight: 0,
            maleWeight: 0,
            lastVoteSec: vote.timestampSec,
            lastMaxFaceArea: vote.faceAreaRatio,
          };
          trackVoteState.set(trackId, st);
        }
        st.voteCount += 1;
        if (signed > 0) st.femaleWeight += signed;
        else st.maleWeight += -signed;
        st.lastVoteSec = vote.timestampSec;
        if (vote.faceAreaRatio > st.lastMaxFaceArea) {
          st.lastMaxFaceArea = vote.faceAreaRatio;
        }
      }
    };

    const maybeUpdateThumbnail = async (
      trackId: string,
      bitmap: ImageBitmap,
      bbox: [number, number, number, number],
      score: number,
    ) => {
      if (skipThumbnails) return;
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

      // Strictly static frame fast-path: carry forward exact previous detections with 0 ML work
      if (msg.type === 'staticReuse') {
        if (lastTrackedInputs.length > 0) {
          tracker.update(msg.timestampSec, lastTrackedInputs);
        }
        sampledIdx += 1;
        safePostPort({
          type: 'frameDone',
          seq: msg.seq,
          timestampSec: msg.timestampSec,
          trackCount: tracker.getTrackCount(),
        });
        continue;
      }

      const { bitmap, timestampSec, isSceneCut, seq } = msg;
      try {
        if (isSceneCut) {
          tracker.onSceneCut();
          prevFrameTrackedPersons = [];
          backTurnedState.clear();
          lastTrackedInputs = [];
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
          lastTrackedInputs = inputs;
          const matches = tracker.update(timestampSec, inputs);
          if (!skipThumbnails) {
            for (const match of matches) {
              const det = faces[match.detectionIndex];
              await maybeUpdateThumbnail(
                match.trackId,
                bitmap,
                det.bbox,
                det.confidence,
              );
            }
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
          if (runSegFormer && (isSceneCut || sampledIdx % 2 === 0)) {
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

          lastTrackedInputs = inputs;
          const matches = tracker.update(timestampSec, inputs);
          if (!skipThumbnails) {
            for (const match of matches) {
              const input = inputs[match.detectionIndex];
              await maybeUpdateThumbnail(
                match.trackId,
                bitmap,
                input.bbox,
                input.confidence,
              );
            }
          }
        } else {
          const segResult = await detectPersonsRfDetrSeg(runtime, bitmap, req.tier, {
            scoreThreshold: 0.2,
            maskMaxSide: 128,
            signal: controller.signal,
          });

          // Identify low-motion back-turned tracks whose 2-stage SCRFD can be throttled safely
          const skipTwoStageIndices = new Set<number>();
          if (prevFrameTrackedPersons.length > 0 && segResult.persons.length > 0) {
            for (let pi = 0; pi < segResult.persons.length; pi += 1) {
              const pb = segResult.persons[pi].bbox;
              let bestIoU = 0.65;
              let bestId: string | null = null;
              for (const prev of prevFrameTrackedPersons) {
                const iou = computeIoU(pb, prev.bbox);
                if (iou > bestIoU) {
                  bestIoU = iou;
                  bestId = prev.trackId;
                }
              }
              if (bestId) {
                const bt = backTurnedState.get(bestId);
                if (bt && bt.missStreak >= TWO_STAGE_MISS_STREAK_THRESHOLD) {
                  bt.skipCounter += 1;
                  if (bt.skipCounter % TWO_STAGE_THROTTLE_PERIOD !== 0) {
                    skipTwoStageIndices.add(pi);
                  }
                }
              }
            }
          }

          const {
            faces: detectedFaces,
            twoStageAttemptedPersonIndices,
            twoStageFoundFacePersonIndices,
          } = await detectFacesWithTwoStageCrop(
            bitmap,
            segResult.persons,
            scrfdModelId,
            controller.signal,
            0.32,
            skipTwoStageIndices,
          );

          // Step 1: Match faces to persons & union headwear masks BEFORE tracking
          const { personFaceIndices, unmatchedFaceIndices } = matchFacesToPersons(
            segResult.persons,
            detectedFaces,
          );

          const mergedPersons = segResult.persons.map((p, pi) => {
            const matchedFaceBoxes = personFaceIndices[pi].map(
              (fi) => detectedFaces[fi].bbox,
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
              const f = detectedFaces[fi];
              return {
                kind: 'face' as const,
                bbox: f.bbox,
                confidence: f.confidence,
              };
            }),
          ];

          lastTrackedInputs = combinedInputs;

          // Step 2: Run ByteTrackLite FIRST so we know each detection's persistent trackId
          const matches = tracker.update(timestampSec, combinedInputs);
          const matchByIndex = new Map<number, string>();
          for (const m of matches) {
            matchByIndex.set(m.detectionIndex, m.trackId);
          }

          const numPersons = segResult.persons.length;
          const nextTrackedPersons: Array<{ trackId: string; bbox: NormalizedBox }> = [];

          // Update back-turned throttle state per person track
          const attemptedSet = new Set(twoStageAttemptedPersonIndices);
          for (let pi = 0; pi < numPersons; pi += 1) {
            const trackId = matchByIndex.get(pi);
            if (!trackId) continue;
            nextTrackedPersons.push({ trackId, bbox: segResult.persons[pi].bbox });

            if (personFaceIndices[pi].length > 0 || twoStageFoundFacePersonIndices.has(pi)) {
              backTurnedState.delete(trackId);
            } else if (attemptedSet.has(pi)) {
              const prev = backTurnedState.get(trackId);
              if (prev) {
                prev.missStreak += 1;
              } else {
                backTurnedState.set(trackId, { missStreak: 1, skipCounter: 0 });
              }
            }
          }
          prevFrameTrackedPersons = nextTrackedPersons;

          // Step 3: Collect ONLY faces whose track is not yet consensus-locked (or due for drift check)
          interface PendingFaceClassify {
            trackId: string;
            face: FaceDetection;
            faceArea: number;
            rankScore: number;
          }
          const pendingFaces: PendingFaceClassify[] = [];

          for (let pi = 0; pi < numPersons; pi += 1) {
            const trackId = matchByIndex.get(pi);
            if (!trackId) continue;
            const voteState = trackVoteState.get(trackId);
            for (const fi of personFaceIndices[pi]) {
              const face = detectedFaces[fi];
              const faceArea = Math.max(0, face.bbox[2]) * Math.max(0, face.bbox[3]);
              if (shouldClassifyTrackFace(voteState, timestampSec, faceArea)) {
                pendingFaces.push({
                  trackId,
                  face,
                  faceArea,
                  rankScore: face.confidence * Math.sqrt(Math.max(1e-4, faceArea)),
                });
              }
            }
          }

          for (let u = 0; u < unmatchedFaceIndices.length; u += 1) {
            const detIdx = numPersons + u;
            const trackId = matchByIndex.get(detIdx);
            if (!trackId) continue;
            const face = detectedFaces[unmatchedFaceIndices[u]];
            const faceArea = Math.max(0, face.bbox[2]) * Math.max(0, face.bbox[3]);
            if (shouldClassifyTrackFace(trackVoteState.get(trackId), timestampSec, faceArea)) {
              pendingFaces.push({
                trackId,
                face,
                faceArea,
                rankScore: face.confidence * Math.sqrt(Math.max(1e-4, faceArea)),
              });
            }
          }

          // Step 4: Batch-classify all needed faces in ONE FairFace ViT GPU dispatch
          if (pendingFaces.length > 0) {
            const rankedPending =
              pendingFaces.length > MAX_GENDER_FACES_PER_FRAME
                ? [...pendingFaces]
                    .sort((a, b) => b.rankScore - a.rankScore)
                    .slice(0, MAX_GENDER_FACES_PER_FRAME)
                : pendingFaces;
            const cropTargets: FairFaceCropTarget[] = rankedPending.map((item) => ({
              bbox: item.face.bbox,
              landmarks: item.face.landmarks,
            }));
            const { predictions } = await classifyFaceGendersFairFaceBatch(
              runtime,
              bitmap,
              cropTargets,
              req.tier,
              { maxBatchSize: 8, signal: controller.signal },
            );

            for (let i = 0; i < rankedPending.length; i += 1) {
              const item = rankedPending[i];
              const prediction = predictions[i];
              recordFaceVote(item.trackId, {
                timestampSec,
                gender: prediction.gender,
                faceConfidence: item.face.confidence,
                genderConfidence: prediction.confidence,
                faceAreaRatio: item.faceArea,
              });
            }
          }

          // Step 5: Reservoir upper-body crops & (when not Auto-Convert) update thumbnails
          for (let pi = 0; pi < numPersons; pi += 1) {
            const trackId = matchByIndex.get(pi);
            if (!trackId) continue;
            const person = segResult.persons[pi];
            cropReservoir.consider(
              trackId,
              bitmap,
              mergedPersons[pi].bbox,
              timestampSec,
              person.confidence,
            );
            if (!skipThumbnails) {
              const thumbScore =
                personFaceIndices[pi].length > 0
                  ? person.confidence * 1.5
                  : person.confidence;
              await maybeUpdateThumbnail(
                trackId,
                bitmap,
                mergedPersons[pi].bbox,
                thumbScore,
              );
            }
          }

          if (!skipThumbnails) {
            for (let u = 0; u < unmatchedFaceIndices.length; u += 1) {
              const detIdx = numPersons + u;
              const trackId = matchByIndex.get(detIdx);
              if (!trackId) continue;
              const face = detectedFaces[unmatchedFaceIndices[u]];
              await maybeUpdateThumbnail(trackId, bitmap, face.bbox, face.confidence);
            }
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

    // Phase 1B: Run mini-batched MobileCLIP2 zero-shot hijab/body verification & Re-ID
    const bodyVotesByTrack = new Map<string, BodyGenderObservation[]>();
    const embeddingsByTrack = new Map<string, Float32Array | null>();

    if (
      (req.preset === 'women' || req.preset === 'men') &&
      cropReservoir.size() > 0
    ) {
      if (!probe.canKeepSessionsWarm) {
        await runtime.releaseUnusedSessions(new Set([clipModelId]));
      }
      emitProgress(req.id, {
        phase: 'scanning',
        percent: 96,
        detail: 'Refining detections…',
      });
      await prepared.loadModelTracked(clipModelId, {
        reportDownload: !prepared.deferredPreloaded,
      });

      try {
        const flatMeta: Array<{ trackId: string; sample: TrackCropSample }> = [];
        const flatCrops: RgbaImage[] = [];
        for (const [trackId, crops] of cropReservoir.entries()) {
          for (const sample of crops) {
            flatMeta.push({ trackId, sample });
            flatCrops.push(sample.rgba256);
          }
        }

        const { results: batchResults } = await classifyUpperBodyCropsMobileClip2Batch(
          runtime,
          flatCrops,
          req.tier,
          { batchSize: 8, signal: controller.signal },
        );

        const embsByTrack = new Map<string, Float32Array[]>();
        for (let i = 0; i < flatMeta.length; i += 1) {
          const { trackId, sample } = flatMeta[i];
          const res = batchResults[i];
          let obsList = bodyVotesByTrack.get(trackId);
          if (!obsList) {
            obsList = [];
            bodyVotesByTrack.set(trackId, obsList);
          }
          obsList.push({
            timestampSec: sample.timestampSec,
            gender: res.gender,
            confidence: res.confidence,
            femaleProb: res.femaleProb,
            maleProb: res.maleProb,
            hijabProb: res.hijabProb,
            areaRatio: sample.areaRatio,
          });
          let embList = embsByTrack.get(trackId);
          if (!embList) {
            embList = [];
            embsByTrack.set(trackId, embList);
          }
          embList.push(res.embedding);
        }

        for (const [trackId, embs] of embsByTrack.entries()) {
          embeddingsByTrack.set(trackId, computeMeanNormalizedEmbedding(embs));
        }
      } finally {
        cropReservoir.clear();
        if (!probe.canKeepSessionsWarm) {
          await runtime.releaseSession(clipModelId);
        }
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
      Math.round(Math.min(prepared.getModelLoadMs(), performance.now() - totalStart)),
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
    if (!controller.signal.aborted) {
      controller.abort();
    }
    runtime.clearPrefetchedBytes();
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
