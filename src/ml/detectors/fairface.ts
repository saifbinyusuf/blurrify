import type { ModelId } from '../../config/models';
import type {
  ExecutionBackend,
  ModelDownloadProgress,
  QualityTier,
  TrackGender,
} from '../../types/pipeline';
import { cropAlignedFaceRgba } from '../faceAlign';
import { softmax2, type NormalizedBox } from '../nms';
import {
  getScratchNchwBuffer,
  rgbaToNchwFloat32,
  rgbaToNchwFloat32Into,
  type FrameSource,
} from '../preprocess';
import {
  createFloatInputTensor,
  disposeTensors,
  sessionSupportsDynamicBatch,
  tensorToFloat32,
  type OrtRuntimeManager,
} from '../runtime';
import type { FaceLandmarks5 } from './yunet';

export const FAIRFACE_INPUT_SIZE = 224;
const FAIRFACE_CROP_FLOATS = 3 * FAIRFACE_INPUT_SIZE * FAIRFACE_INPUT_SIZE;
const FAIRFACE_NORM_OPTS = {
  order: 'rgb' as const,
  scale: 1 / 255,
  mean: [0.5, 0.5, 0.5] as [number, number, number],
  std: [0.5, 0.5, 0.5] as [number, number, number],
};

export interface GenderPrediction {
  gender: TrackGender;
  confidence: number;
  femaleProb: number;
  maleProb: number;
}

export interface FairFaceCropTarget {
  bbox: NormalizedBox;
  landmarks?: FaceLandmarks5;
}

/**
 * Decodes FairFace ViT (`onnx-community/fairface_gender_image_detection-ONNX`)
 * output logits or probabilities.
 *
 * CRITICAL: verified label order from Hugging Face config.json is:
 *   index 0 = 'Female'
 *   index 1 = 'Male'
 * (Inverted compared to the legacy Adience GoogleNet model!)
 */
export function decodeFairFaceLogits(
  data: Float32Array | readonly number[],
  minMargin = 0.08,
): GenderPrediction {
  const v0 = Number(data[0] ?? 0);
  const v1 = Number(data[1] ?? 0);

  const alreadyProbabilities =
    v0 >= 0 && v0 <= 1 && v1 >= 0 && v1 <= 1 && Math.abs(v0 + v1 - 1) <= 0.05;
  const [femaleProb, maleProb] = alreadyProbabilities
    ? [v0, v1]
    : softmax2(v0, v1);

  const margin = Math.abs(femaleProb - maleProb);
  if (margin < minMargin) {
    return {
      gender: 'unknown',
      confidence: Math.max(femaleProb, maleProb),
      femaleProb,
      maleProb,
    };
  }

  return femaleProb > maleProb
    ? { gender: 'female', confidence: femaleProb, femaleProb, maleProb }
    : { gender: 'male', confidence: maleProb, femaleProb, maleProb };
}

/**
 * Decodes a batched FairFace ViT output tensor `[N, 2]` into N GenderPredictions.
 */
export function decodeFairFaceLogitsBatch(
  data: Float32Array | readonly number[],
  batchSize: number,
  minMargin = 0.08,
): GenderPrediction[] {
  const results: GenderPrediction[] = new Array(batchSize);
  for (let i = 0; i < batchSize; i += 1) {
    const off = i * 2;
    results[i] = decodeFairFaceLogits(
      [Number(data[off] ?? 0), Number(data[off + 1] ?? 0)],
      minMargin,
    );
  }
  return results;
}

/**
 * Classifies gender on a tight, landmark-aligned 224×224 face crop using
 * FairFace ViT (automatically selecting native WebGPU Q4F16/FP16 or WASM Q4/Q8).
 */
export async function classifyFaceGenderFairFace(
  runtime: OrtRuntimeManager,
  source: FrameSource,
  faceBbox: NormalizedBox,
  landmarks: FaceLandmarks5 | undefined,
  tier: QualityTier,
  options?: {
    onProgress?: (progress: ModelDownloadProgress) => void;
    signal?: AbortSignal;
  },
): Promise<{
  prediction: GenderPrediction;
  backend: ExecutionBackend;
  fromCache: boolean;
}> {
  const baseModelId: ModelId = tier === 'high' ? 'fairface-q8' : 'fairface-q4';
  const modelId = await runtime.resolveModelId(baseModelId);
  // Tight 1.15× crop focuses on facial features rather than dark hijab fabric
  const rgba = cropAlignedFaceRgba(
    source,
    faceBbox,
    landmarks,
    FAIRFACE_INPUT_SIZE,
    1.15,
  );
  // Verified from HF preprocessor_config.json: RGB, rescale 1/255, mean=0.5, std=0.5
  const nchw = rgbaToNchwFloat32(
    rgba,
    FAIRFACE_INPUT_SIZE,
    FAIRFACE_INPUT_SIZE,
    FAIRFACE_NORM_OPTS,
    'fairface_224',
  );

  const { outputs, backend, fromCache } = await runtime.runSession(
    modelId,
    (ort, session) => {
      const inputName = session.inputNames[0] ?? 'pixel_values';
      return {
        [inputName]: createFloatInputTensor(
          ort,
          session,
          inputName,
          nchw,
          [1, 3, FAIRFACE_INPUT_SIZE, FAIRFACE_INPUT_SIZE],
        ),
      };
    },
    { onProgress: options?.onProgress, signal: options?.signal },
  );

  try {
    const outTensor = outputs.logits ?? outputs[Object.keys(outputs)[0]];
    const data = tensorToFloat32(outTensor);
    return {
      prediction: decodeFairFaceLogits(data),
      backend,
      fromCache,
    };
  } finally {
    disposeTensors(outputs);
  }
}

const batchUnsupportedModels = new Set<ModelId>();

/**
 * Classifies multiple aligned face crops in a single batched `[N, 3, 224, 224]` GPU/WASM
 * dispatch when the model exposes a dynamic batch axis, falling back transparently to
 * sequential `batch = 1` execution if the ONNX graph has a static batch dimension.
 */
export async function classifyFaceGendersFairFaceBatch(
  runtime: OrtRuntimeManager,
  source: FrameSource,
  faces: readonly FairFaceCropTarget[],
  tier: QualityTier,
  options?: {
    maxBatchSize?: number;
    onProgress?: (progress: ModelDownloadProgress) => void;
    signal?: AbortSignal;
  },
): Promise<{
  predictions: GenderPrediction[];
  backend: ExecutionBackend;
  fromCache: boolean;
}> {
  if (faces.length === 0) {
    return { predictions: [], backend: 'webgpu', fromCache: true };
  }
  if (faces.length === 1) {
    const res = await classifyFaceGenderFairFace(
      runtime,
      source,
      faces[0].bbox,
      faces[0].landmarks,
      tier,
      options,
    );
    return {
      predictions: [res.prediction],
      backend: res.backend,
      fromCache: res.fromCache,
    };
  }

  const baseModelId: ModelId = tier === 'high' ? 'fairface-q8' : 'fairface-q4';
  const modelId = await runtime.resolveModelId(baseModelId);
  const ctx = await runtime.getSession(modelId, options);
  const inputName = ctx.session.inputNames[0] ?? 'pixel_values';
  const canBatch =
    !batchUnsupportedModels.has(ctx.resolvedModelId) &&
    sessionSupportsDynamicBatch(ctx.session, inputName);

  if (canBatch) {
    const maxBatch = Math.max(2, options?.maxBatchSize ?? 8);
    const predictions: GenderPrediction[] = [];
    let activeBackend = ctx.backend;
    let fromCache = ctx.fromCache;

    try {
      for (let start = 0; start < faces.length; start += maxBatch) {
        if (options?.signal?.aborted) {
          throw new DOMException('Scan cancelled', 'AbortError');
        }
        const chunk = faces.slice(start, start + maxBatch);
        const batchLen = chunk.length;
        const batchBuf = getScratchNchwBuffer(
          `fairface_batch_${batchLen}`,
          batchLen * FAIRFACE_CROP_FLOATS,
        );

        for (let i = 0; i < batchLen; i += 1) {
          const rgba = cropAlignedFaceRgba(
            source,
            chunk[i].bbox,
            chunk[i].landmarks,
            FAIRFACE_INPUT_SIZE,
            1.15,
          );
          rgbaToNchwFloat32Into(
            rgba,
            FAIRFACE_INPUT_SIZE,
            FAIRFACE_INPUT_SIZE,
            FAIRFACE_NORM_OPTS,
            batchBuf,
            i * FAIRFACE_CROP_FLOATS,
          );
        }

        const runRes = await runtime.runSession(
          ctx.resolvedModelId,
          (ort, session) => {
            const name = session.inputNames[0] ?? 'pixel_values';
            return {
              [name]: createFloatInputTensor(
                ort,
                session,
                name,
                batchBuf,
                [batchLen, 3, FAIRFACE_INPUT_SIZE, FAIRFACE_INPUT_SIZE],
              ),
            };
          },
          options,
        );
        activeBackend = runRes.backend;
        fromCache = fromCache && runRes.fromCache;

        try {
          const outTensor =
            runRes.outputs.logits ?? runRes.outputs[Object.keys(runRes.outputs)[0]];
          const data = tensorToFloat32(outTensor);
          if (data.length < batchLen * 2) {
            throw new Error('Unexpected batched FairFace output size');
          }
          predictions.push(...decodeFairFaceLogitsBatch(data, batchLen));
        } finally {
          disposeTensors(runRes.outputs);
        }
      }

      return { predictions, backend: activeBackend, fromCache };
    } catch (err) {
      if (
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        throw err;
      }
      // Static-batch or runtime quirk: permanently fall back to batch=1 for this model
      batchUnsupportedModels.add(ctx.resolvedModelId);
    }
  }

  const predictions: GenderPrediction[] = [];
  let activeBackend = ctx.backend;
  let fromCache = ctx.fromCache;
  for (const face of faces) {
    if (options?.signal?.aborted) {
      throw new DOMException('Scan cancelled', 'AbortError');
    }
    const res = await classifyFaceGenderFairFace(
      runtime,
      source,
      face.bbox,
      face.landmarks,
      tier,
      options,
    );
    predictions.push(res.prediction);
    activeBackend = res.backend;
    fromCache = fromCache && res.fromCache;
  }
  return { predictions, backend: activeBackend, fromCache };
}
