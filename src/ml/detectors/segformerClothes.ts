import type {
  CompactMask,
  ExecutionBackend,
  ModelDownloadProgress,
} from '../../types/pipeline';
import { clamp01, clampNormalizedBox, type NormalizedBox } from '../nms';
import {
  resizeDirectRgba,
  rgbaToNchwFloat32,
  type FrameSource,
} from '../preprocess';
import {
  createFloatInputTensor,
  disposeTensors,
  tensorToFloat32,
  type OrtRuntimeManager,
} from '../runtime';

export const SEGFORMER_CLOTHES_INPUT_SIZE = 512;

/**
 * Verified ATR 18-class label mapping from Xenova/segformer_b2_clothes config.json:
 *   0: Background, 1: Hat, 2: Hair, 3: Sunglasses, 4: Upper-clothes, 5: Skirt,
 *   6: Pants, 7: Dress, 8: Belt, 9: Left-shoe, 10: Right-shoe, 11: Face,
 *   12: Left-leg, 13: Right-leg, 14: Left-arm, 15: Right-arm, 16: Bag, 17: Scarf
 */
export const SEGFORMER_AWRAH_GROUPS = {
  AWRAH_HAIR: [2],
  AWRAH_ARMS: [14, 15],
  AWRAH_LEGS: [12, 13],
  AWRAH_FACE: [11],
} as const;

export const SEGFORMER_AWRAH_CLASSES = [
  'AWRAH_HAIR',
  'AWRAH_ARMS',
  'AWRAH_LEGS',
  'AWRAH_FACE',
] as const;

export type SegFormerAwrahLabel = (typeof SEGFORMER_AWRAH_CLASSES)[number];

export interface SegFormerAwrahDetection {
  regionLabel: SegFormerAwrahLabel;
  bbox: NormalizedBox;
  confidence: number;
  mask: CompactMask;
}

const CLASS_TO_GROUP: ReadonlyArray<number> = (() => {
  const map = new Array<number>(18).fill(-1);
  SEGFORMER_AWRAH_CLASSES.forEach((label, groupIdx) => {
    for (const classId of SEGFORMER_AWRAH_GROUPS[label]) {
      map[classId] = groupIdx;
    }
  });
  return map;
})();

/**
 * Decodes SegFormer-B2-Clothes semantic logits `[1, 18, H, W]` into tight
 * per-class CompactMask detections for Islamic awrah / modesty zones.
 */
export function decodeSegFormerClothesMasks(params: {
  logits: Float32Array;
  dims: readonly number[];
  minAreaRatio?: number;
  minConfidence?: number;
}): SegFormerAwrahDetection[] {
  const {
    logits,
    dims,
    minAreaRatio = 0.0015,
    minConfidence = 0.45,
  } = params;

  if (dims.length !== 4) return [];
  const numClasses = Number(dims[1]);
  const h = Number(dims[2]);
  const w = Number(dims[3]);
  if (numClasses < 16 || h <= 0 || w <= 0) return [];

  const plane = h * w;
  const numGroups = SEGFORMER_AWRAH_CLASSES.length;

  const groupMasks = Array.from({ length: numGroups }, () => new Uint8Array(plane));
  const groupCount = new Int32Array(numGroups);
  const groupConfSum = new Float64Array(numGroups);
  const minX = new Int32Array(numGroups).fill(w);
  const minY = new Int32Array(numGroups).fill(h);
  const maxX = new Int32Array(numGroups).fill(-1);
  const maxY = new Int32Array(numGroups).fill(-1);

  const clsLimit = Math.min(numClasses, 18);

  for (let y = 0; y < h; y += 1) {
    const rowOff = y * w;
    for (let x = 0; x < w; x += 1) {
      const p = rowOff + x;

      // Find top-1 class and compute softmax probability for numerical stability
      let bestCls = 0;
      let maxLogit = logits[p];
      for (let c = 1; c < clsLimit; c += 1) {
        const val = logits[c * plane + p];
        if (val > maxLogit) {
          maxLogit = val;
          bestCls = c;
        }
      }

      const groupIdx = CLASS_TO_GROUP[bestCls];
      if (groupIdx < 0) continue;

      let expSum = 0;
      for (let c = 0; c < clsLimit; c += 1) {
        const diff = logits[c * plane + p] - maxLogit;
        // exp(-12) ≈ 6e-6: negligible contribution to 8-bit alpha
        if (diff > -12) {
          expSum += Math.exp(diff);
        }
      }
      const prob = expSum > 0 ? 1 / expSum : 0;
      if (prob < minConfidence) continue;

      // Soft anti-aliased alpha ramp between 0.40 and 0.72
      const alpha = Math.round(clamp01((prob - 0.4) / 0.32) * 255);
      if (alpha === 0) continue;

      groupMasks[groupIdx][p] = alpha;
      groupCount[groupIdx] += 1;
      groupConfSum[groupIdx] += prob;
      if (x < minX[groupIdx]) minX[groupIdx] = x;
      if (x > maxX[groupIdx]) maxX[groupIdx] = x;
      if (y < minY[groupIdx]) minY[groupIdx] = y;
      if (y > maxY[groupIdx]) maxY[groupIdx] = y;
    }
  }

  const detections: SegFormerAwrahDetection[] = [];
  const minPixels = Math.max(4, Math.round(plane * minAreaRatio));

  for (let g = 0; g < numGroups; g += 1) {
    const count = groupCount[g];
    if (count < minPixels || maxX[g] < minX[g] || maxY[g] < minY[g]) continue;

    const x0 = minX[g];
    const y0 = minY[g];
    const cropW = maxX[g] - x0 + 1;
    const cropH = maxY[g] - y0 + 1;
    const srcMask = groupMasks[g];
    const alphaData = new Uint8Array(cropW * cropH);

    for (let cy = 0; cy < cropH; cy += 1) {
      const srcRow = (y0 + cy) * w + x0;
      const dstRow = cy * cropW;
      for (let cx = 0; cx < cropW; cx += 1) {
        alphaData[dstRow + cx] = srcMask[srcRow + cx];
      }
    }

    const bbox = clampNormalizedBox(x0 / w, y0 / h, cropW / w, cropH / h);
    detections.push({
      regionLabel: SEGFORMER_AWRAH_CLASSES[g],
      bbox,
      confidence: Math.min(1, groupConfSum[g] / count),
      mask: { width: cropW, height: cropH, alphaData },
    });
  }

  return detections;
}

/**
 * Runs Xenova/segformer_b2_clothes (Q8 ONNX) at 512×512 RGB ImageNet normalization
 * to generate pixel-accurate masks for Hair, Arms, Legs, and Face.
 */
export async function detectSegFormerClothes(
  runtime: OrtRuntimeManager,
  source: FrameSource,
  options?: {
    minAreaRatio?: number;
    minConfidence?: number;
    onProgress?: (progress: ModelDownloadProgress) => void;
    signal?: AbortSignal;
  },
): Promise<{
  detections: SegFormerAwrahDetection[];
  backend: ExecutionBackend;
  fromCache: boolean;
}> {
  const modelId = await runtime.resolveModelId('segformer-clothes-q8');
  const rgba = resizeDirectRgba(
    source,
    SEGFORMER_CLOTHES_INPUT_SIZE,
    SEGFORMER_CLOTHES_INPUT_SIZE,
  );
  // Verified from HF preprocessor_config.json: 512×512 RGB, ImageNet mean/std
  const nchw = rgbaToNchwFloat32(
    rgba,
    SEGFORMER_CLOTHES_INPUT_SIZE,
    SEGFORMER_CLOTHES_INPUT_SIZE,
    {
      order: 'rgb',
      scale: 1 / 255,
      mean: [0.485, 0.456, 0.406],
      std: [0.229, 0.224, 0.225],
    },
    'segformer_512',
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
          [1, 3, SEGFORMER_CLOTHES_INPUT_SIZE, SEGFORMER_CLOTHES_INPUT_SIZE],
        ),
      };
    },
    { onProgress: options?.onProgress, signal: options?.signal },
  );

  try {
    const outTensor = outputs.logits ?? outputs[Object.keys(outputs)[0]];
    const detections = decodeSegFormerClothesMasks({
      logits: tensorToFloat32(outTensor),
      dims: outTensor.dims,
      minAreaRatio: options?.minAreaRatio,
      minConfidence: options?.minConfidence,
    });
    return { detections, backend, fromCache };
  } finally {
    disposeTensors(outputs);
  }
}
