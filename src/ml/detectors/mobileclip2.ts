import type { ModelId } from '../../config/models';
import type {
  ExecutionBackend,
  ModelDownloadProgress,
  QualityTier,
  TrackGender,
} from '../../types/pipeline';
import { sigmoid, softmax2, type NormalizedBox } from '../nms';
import {
  cropPersonUpperBodyRgba,
  getScratchNchwBuffer,
  resizeDirectRgba,
  rgbaToNchwFloat32,
  rgbaToNchwFloat32Into,
  type FrameSource,
  type RgbaImage,
} from '../preprocess';
import promptData from '../prompts/mobileclip2Prompts.json';
import {
  createFloatInputTensor,
  disposeTensors,
  sessionSupportsDynamicBatch,
  tensorToFloat32,
  type OrtRuntimeManager,
} from '../runtime';

export const MOBILECLIP2_INPUT_SIZE = 256;
const MOBILECLIP2_CROP_FLOATS = 3 * MOBILECLIP2_INPUT_SIZE * MOBILECLIP2_INPUT_SIZE;
const MOBILECLIP2_NORM_OPTS = {
  order: 'rgb' as const,
  scale: 1 / 255,
  mean: [0, 0, 0] as [number, number, number],
  std: [1, 1, 1] as [number, number, number],
};

export type MobileClip2Variant = 's0' | 's2';

interface PromptEntry {
  prompt: string;
  embedding: number[];
}

interface PromptVariantBank {
  female_hijab: PromptEntry[];
  female_general: PromptEntry[];
  male_general: PromptEntry[];
  male_headwear: PromptEntry[];
}

interface MobileClip2PromptsJson {
  version: string;
  dim: number;
  variants: Record<MobileClip2Variant, PromptVariantBank>;
}

const PROMPTS = promptData as unknown as MobileClip2PromptsJson;

export interface MobileClip2ScoreResult {
  gender: TrackGender;
  confidence: number;
  femaleProb: number;
  maleProb: number;
  hijabProb: number;
  femaleHijabScore: number;
  femaleGeneralScore: number;
  maleGeneralScore: number;
  maleHeadwearScore: number;
  embedding: Float32Array;
}

/**
 * Returns an L2-normalized copy of a vector.
 */
export function l2NormalizeFloat32(vec: Float32Array | readonly number[]): Float32Array {
  const out = new Float32Array(vec.length);
  let sumSq = 0;
  for (let i = 0; i < vec.length; i += 1) {
    const v = vec[i];
    sumSq += v * v;
  }
  const invNorm = sumSq > 1e-12 ? 1 / Math.sqrt(sumSq) : 0;
  for (let i = 0; i < vec.length; i += 1) {
    out[i] = vec[i] * invNorm;
  }
  return out;
}

function dotProduct(a: Float32Array, b: readonly number[]): number {
  const len = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < len; i += 1) {
    sum += a[i] * b[i];
  }
  return sum;
}

function topKMean(values: readonly number[], k = 2): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => b - a);
  const count = Math.min(k, sorted.length);
  let sum = 0;
  for (let i = 0; i < count; i += 1) {
    sum += sorted[i];
  }
  return sum / count;
}

/**
 * Scores an unnormalized or normalized 512-dim MobileCLIP2 image embedding
 * against precomputed hijabi/modest-wear vs male/male-headwear text prompts.
 */
export function scoreMobileClip2Embedding(
  rawEmbedding: Float32Array | readonly number[],
  variant: MobileClip2Variant,
  options?: {
    logitScale?: number;
    minMargin?: number;
  },
): MobileClip2ScoreResult {
  const bank = PROMPTS.variants[variant];
  const embedding = l2NormalizeFloat32(rawEmbedding);
  // Empirically well-calibrated temperature for MobileCLIP2 cosine similarities
  const logitScale = options?.logitScale ?? 30;
  const minMargin = options?.minMargin ?? 0.08;

  const hijabSims = bank.female_hijab.map((p) => dotProduct(embedding, p.embedding));
  const femaleSims = bank.female_general.map((p) => dotProduct(embedding, p.embedding));
  const maleSims = bank.male_general.map((p) => dotProduct(embedding, p.embedding));
  const maleHeadSims = bank.male_headwear.map((p) => dotProduct(embedding, p.embedding));

  const femaleHijabScore = topKMean(hijabSims, 2);
  const femaleGeneralScore = topKMean(femaleSims, 2);
  const maleGeneralScore = topKMean(maleSims, 2);
  const maleHeadwearScore = topKMean(maleHeadSims, 2);

  // Best female evidence vs strongest male evidence (including kufi/turban/hoodie)
  const bestFemale = Math.max(femaleHijabScore, femaleGeneralScore);
  const bestMale = Math.max(maleGeneralScore, maleHeadwearScore);

  const [femaleProb, maleProb] = softmax2(
    bestFemale * logitScale,
    bestMale * logitScale,
  );

  // Hijab probability is high only when female_hijab beats both male/male_headwear
  // prompts AND holds parity with unveiled female_general prompts.
  const hijabMargin =
    Math.min(
      femaleHijabScore - bestMale,
      femaleHijabScore - (femaleGeneralScore - 0.012),
    ) * logitScale;
  const hijabProb = sigmoid(hijabMargin);

  const margin = Math.abs(femaleProb - maleProb);
  let gender: TrackGender;
  if (margin < minMargin) {
    gender = 'unknown';
  } else {
    gender = femaleProb > maleProb ? 'female' : 'male';
  }

  return {
    gender,
    confidence: Math.max(femaleProb, maleProb),
    femaleProb,
    maleProb,
    hijabProb,
    femaleHijabScore,
    femaleGeneralScore,
    maleGeneralScore,
    maleHeadwearScore,
    embedding,
  };
}

/**
 * Runs MobileCLIP2 vision encoder on a pre-cropped 256×256 RGBA upper-body crop
 * (used in Video Phase 1B track reservoir verification).
 */
export async function classifyUpperBodyCropMobileClip2(
  runtime: OrtRuntimeManager,
  cropRgba: RgbaImage,
  tier: QualityTier,
  options?: {
    onProgress?: (progress: ModelDownloadProgress) => void;
    signal?: AbortSignal;
  },
): Promise<{
  result: MobileClip2ScoreResult;
  backend: ExecutionBackend;
  fromCache: boolean;
}> {
  const variant: MobileClip2Variant = tier === 'high' ? 's2' : 's0';
  const modelId: ModelId = tier === 'high' ? 'mobileclip2-s2' : 'mobileclip2-s0';

  const rgba =
    cropRgba.width === MOBILECLIP2_INPUT_SIZE &&
    cropRgba.height === MOBILECLIP2_INPUT_SIZE
      ? cropRgba.data
      : resizeDirectRgba(cropRgba, MOBILECLIP2_INPUT_SIZE, MOBILECLIP2_INPUT_SIZE);

  // Verified from HF onnx/{s0,s2}/preprocessor_config.json:
  // RGB, rescale 1/255, mean=[0,0,0], std=[1,1,1]
  const nchw = rgbaToNchwFloat32(
    rgba,
    MOBILECLIP2_INPUT_SIZE,
    MOBILECLIP2_INPUT_SIZE,
    MOBILECLIP2_NORM_OPTS,
    'mobileclip2_256',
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
          [1, 3, MOBILECLIP2_INPUT_SIZE, MOBILECLIP2_INPUT_SIZE],
        ),
      };
    },
    { onProgress: options?.onProgress, signal: options?.signal },
  );

  try {
    const outTensor = outputs.image_embeds ?? outputs[Object.keys(outputs)[0]];
    const raw = tensorToFloat32(outTensor);
    const result = scoreMobileClip2Embedding(raw, variant);
    return { result, backend, fromCache };
  } finally {
    disposeTensors(outputs);
  }
}

const clipBatchUnsupportedModels = new Set<ModelId>();

/**
 * Runs MobileCLIP2 vision encoder in mini-batches `[B, 3, 256, 256]` over pre-cropped
 * upper-body RGBA images (Phase 1B reservoir verification), falling back seamlessly to
 * `batch = 1` if the ONNX graph exposes a static batch dimension.
 */
export async function classifyUpperBodyCropsMobileClip2Batch(
  runtime: OrtRuntimeManager,
  crops: readonly RgbaImage[],
  tier: QualityTier,
  options?: {
    batchSize?: number;
    onProgress?: (progress: ModelDownloadProgress) => void;
    signal?: AbortSignal;
  },
): Promise<{
  results: MobileClip2ScoreResult[];
  backend: ExecutionBackend;
  fromCache: boolean;
}> {
  if (crops.length === 0) {
    return { results: [], backend: 'webgpu', fromCache: true };
  }
  if (crops.length === 1) {
    const single = await classifyUpperBodyCropMobileClip2(runtime, crops[0], tier, options);
    return {
      results: [single.result],
      backend: single.backend,
      fromCache: single.fromCache,
    };
  }

  const variant: MobileClip2Variant = tier === 'high' ? 's2' : 's0';
  const modelId: ModelId = tier === 'high' ? 'mobileclip2-s2' : 'mobileclip2-s0';
  const ctx = await runtime.getSession(modelId, options);
  const inputName = ctx.session.inputNames[0] ?? 'pixel_values';
  const canBatch =
    !clipBatchUnsupportedModels.has(ctx.resolvedModelId) &&
    sessionSupportsDynamicBatch(ctx.session, inputName);

  if (canBatch) {
    const maxBatch = Math.max(2, options?.batchSize ?? 8);
    const results: MobileClip2ScoreResult[] = [];
    let activeBackend = ctx.backend;
    let fromCache = ctx.fromCache;

    try {
      for (let start = 0; start < crops.length; start += maxBatch) {
        if (options?.signal?.aborted) {
          throw new DOMException('Video scan cancelled', 'AbortError');
        }
        const chunk = crops.slice(start, start + maxBatch);
        const batchLen = chunk.length;
        const batchBuf = getScratchNchwBuffer(
          `mobileclip2_batch_${batchLen}`,
          batchLen * MOBILECLIP2_CROP_FLOATS,
        );

        for (let i = 0; i < batchLen; i += 1) {
          const cropRgba = chunk[i];
          const rgba =
            cropRgba.width === MOBILECLIP2_INPUT_SIZE &&
            cropRgba.height === MOBILECLIP2_INPUT_SIZE
              ? cropRgba.data
              : resizeDirectRgba(
                  cropRgba,
                  MOBILECLIP2_INPUT_SIZE,
                  MOBILECLIP2_INPUT_SIZE,
                );
          rgbaToNchwFloat32Into(
            rgba,
            MOBILECLIP2_INPUT_SIZE,
            MOBILECLIP2_INPUT_SIZE,
            MOBILECLIP2_NORM_OPTS,
            batchBuf,
            i * MOBILECLIP2_CROP_FLOATS,
          );
        }

        const runRes = await runtime.runSession(
          modelId,
          (ort, session) => {
            const name = session.inputNames[0] ?? 'pixel_values';
            return {
              [name]: createFloatInputTensor(
                ort,
                session,
                name,
                batchBuf,
                [batchLen, 3, MOBILECLIP2_INPUT_SIZE, MOBILECLIP2_INPUT_SIZE],
              ),
            };
          },
          options,
        );
        activeBackend = runRes.backend;
        fromCache = fromCache && runRes.fromCache;

        try {
          const outTensor =
            runRes.outputs.image_embeds ??
            runRes.outputs[Object.keys(runRes.outputs)[0]];
          const raw = tensorToFloat32(outTensor);
          const embDim =
            outTensor.dims.length >= 2
              ? Number(outTensor.dims[outTensor.dims.length - 1])
              : Math.floor(raw.length / batchLen);
          if (embDim <= 0 || raw.length < batchLen * embDim) {
            throw new Error('Unexpected batched MobileCLIP2 output shape');
          }
          for (let i = 0; i < batchLen; i += 1) {
            const slice = raw.subarray(i * embDim, (i + 1) * embDim);
            results.push(scoreMobileClip2Embedding(slice, variant));
          }
        } finally {
          disposeTensors(runRes.outputs);
        }
      }

      return { results, backend: activeBackend, fromCache };
    } catch (err) {
      if (
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        throw err;
      }
      clipBatchUnsupportedModels.add(ctx.resolvedModelId);
    }
  }

  const results: MobileClip2ScoreResult[] = [];
  let activeBackend = ctx.backend;
  let fromCache = ctx.fromCache;
  for (const crop of crops) {
    if (options?.signal?.aborted) {
      throw new DOMException('Video scan cancelled', 'AbortError');
    }
    const single = await classifyUpperBodyCropMobileClip2(runtime, crop, tier, options);
    results.push(single.result);
    activeBackend = single.backend;
    fromCache = fromCache && single.fromCache;
  }
  return { results, backend: activeBackend, fromCache };
}

/**
 * Convenience helper for single-image analysis: extracts upper-72% head/torso
 * crop around personBbox and scores it with MobileCLIP2.
 */
export async function classifyPersonBodyMobileClip2(
  runtime: OrtRuntimeManager,
  source: FrameSource,
  personBbox: NormalizedBox,
  tier: QualityTier,
  options?: {
    onProgress?: (progress: ModelDownloadProgress) => void;
    signal?: AbortSignal;
  },
): Promise<{
  result: MobileClip2ScoreResult;
  backend: ExecutionBackend;
  fromCache: boolean;
}> {
  const crop = cropPersonUpperBodyRgba(
    source,
    personBbox,
    MOBILECLIP2_INPUT_SIZE,
  );
  return classifyUpperBodyCropMobileClip2(runtime, crop, tier, options);
}
