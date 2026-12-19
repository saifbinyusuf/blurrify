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
  WorkerProgressEvent,
} from '../types/pipeline';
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
  }
}

workerScope.onmessage = (event) => {
  const req = event.data;
  if (req.type === 'cancel') {
    abortControllers.get(req.id)?.abort();
    return;
  }

  queue = queue.then(async () => {
    if (req.type === 'analyzeImage') {
      await handleAnalyzeImage(req);
    } else if (req.type === 'preload') {
      await handlePreload(req);
    } else if (req.type === 'dispose') {
      await runtime.disposeAll();
      workerScope.postMessage({ type: 'disposed', id: req.id });
    }
  });
};
