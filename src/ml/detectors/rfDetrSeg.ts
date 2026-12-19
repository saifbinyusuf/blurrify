import type { ModelId } from '../../config/models';
import type {
  CompactMask,
  ExecutionBackend,
  ModelDownloadProgress,
  QualityTier,
} from '../../types/pipeline';
import {
  clamp01,
  clampNormalizedBox,
  nonMaxSuppression,
  sigmoid,
  type NormalizedBox,
} from '../nms';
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

export const RFDETR_PERSON_CLASS_ID = 1;

export interface PersonSegDetection {
  bbox: NormalizedBox;
  confidence: number;
  mask?: CompactMask;
}

function getRfDetrInputSize(tier: QualityTier): number {
  return tier === 'high' ? 432 : 312;
}

function extractCompactMaskForBox(
  masksData: Float32Array,
  queryIndex: number,
  maskH: number,
  maskW: number,
  bbox: NormalizedBox,
  maxSide = 160,
): CompactMask | undefined {
  if (maskH <= 0 || maskW <= 0 || bbox[2] <= 0 || bbox[3] <= 0) {
    return undefined;
  }

  const bboxAspect = bbox[2] / Math.max(1e-5, bbox[3]);
  let outW: number;
  let outH: number;
  if (bboxAspect >= 1) {
    outW = maxSide;
    outH = Math.max(16, Math.round(maxSide / bboxAspect));
  } else {
    outH = maxSide;
    outW = Math.max(16, Math.round(maxSide * bboxAspect));
  }

  const alphaData = new Uint8Array(outW * outH);
  const queryOffset = queryIndex * maskH * maskW;

  for (let y = 0; y < outH; y += 1) {
    const ny = bbox[1] + ((y + 0.5) / outH) * bbox[3];
    const my = clamp01(ny) * (maskH - 1);
    const y0 = Math.floor(my);
    const y1 = Math.min(maskH - 1, y0 + 1);
    const ty = my - y0;

    for (let x = 0; x < outW; x += 1) {
      const nx = bbox[0] + ((x + 0.5) / outW) * bbox[2];
      const mx = clamp01(nx) * (maskW - 1);
      const x0 = Math.floor(mx);
      const x1 = Math.min(maskW - 1, x0 + 1);
      const tx = mx - x0;

      const v00 = masksData[queryOffset + y0 * maskW + x0];
      const v10 = masksData[queryOffset + y0 * maskW + x1];
      const v01 = masksData[queryOffset + y1 * maskW + x0];
      const v11 = masksData[queryOffset + y1 * maskW + x1];

      const top = v00 * (1 - tx) + v10 * tx;
      const bot = v01 * (1 - tx) + v11 * tx;
      const logit = top * (1 - ty) + bot * ty;
      const prob = sigmoid(logit);

      // Soft ramp between 0.35 and 0.65 for clean anti-aliased silhouettes
      const alpha = clamp01((prob - 0.35) / 0.3);
      alphaData[y * outW + x] = Math.round(alpha * 255);
    }
  }

  return { width: outW, height: outH, alphaData };
}

export function decodeRfDetrSegOutputs(params: {
  boxes: Float32Array;
  boxesDims: readonly number[];
  logits: Float32Array;
  logitsDims: readonly number[];
  masks?: Float32Array;
  masksDims?: readonly number[];
  scoreThreshold: number;
  nmsThreshold?: number;
  maxDetections?: number;
  maskMaxSide?: number;
}): PersonSegDetection[] {
  const {
    boxes,
    boxesDims,
    logits,
    logitsDims,
    masks,
    masksDims,
    scoreThreshold,
    nmsThreshold = 0.65,
    maxDetections = 50,
    maskMaxSide = 160,
  } = params;

  const numQueries = boxesDims[1] ?? logitsDims[1] ?? 0;
  const numClasses = logitsDims[2] ?? 0;
  if (numQueries <= 0 || numClasses <= RFDETR_PERSON_CLASS_ID) {
    return [];
  }

  const maskH = masksDims && masksDims.length >= 4 ? masksDims[2] : 0;
  const maskW = masksDims && masksDims.length >= 4 ? masksDims[3] : 0;

  const candidates: Array<{
    queryIndex: number;
    bbox: NormalizedBox;
    confidence: number;
  }> = [];

  for (let q = 0; q < numQueries; q += 1) {
    const score = sigmoid(logits[q * numClasses + RFDETR_PERSON_CLASS_ID]);
    if (score < scoreThreshold) continue;

    const bOffset = q * 4;
    const cx = boxes[bOffset];
    const cy = boxes[bOffset + 1];
    const w = boxes[bOffset + 2];
    const h = boxes[bOffset + 3];

    const bbox = clampNormalizedBox(cx - w / 2, cy - h / 2, w, h);
    if (bbox[2] <= 0.005 || bbox[3] <= 0.005) continue;

    candidates.push({ queryIndex: q, bbox, confidence: score });
  }

  const kept = nonMaxSuppression(candidates, nmsThreshold, maxDetections);
  return kept.map((det) => ({
    bbox: det.bbox,
    confidence: det.confidence,
    mask:
      masks && maskH > 0 && maskW > 0
        ? extractCompactMaskForBox(masks, det.queryIndex, maskH, maskW, det.bbox, maskMaxSide)
        : undefined,
  }));
}

export async function detectPersonsRfDetrSeg(
  runtime: OrtRuntimeManager,
  source: FrameSource,
  tier: QualityTier,
  options?: {
    scoreThreshold?: number;
    nmsThreshold?: number;
    maskMaxSide?: number;
    onProgress?: (progress: ModelDownloadProgress) => void;
    signal?: AbortSignal;
  },
): Promise<{
  persons: PersonSegDetection[];
  backend: ExecutionBackend;
  fromCache: boolean;
}> {
  const modelId: ModelId = tier === 'high' ? 'person-seg-high' : 'person-seg-lite';
  const inputSize = getRfDetrInputSize(tier);
  const rgba = resizeDirectRgba(source, inputSize, inputSize);
  const nchw = rgbaToNchwFloat32(rgba, inputSize, inputSize, {
    order: 'rgb',
    scale: 1 / 255,
    mean: [0.485, 0.456, 0.406],
    std: [0.229, 0.224, 0.225],
  });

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
          [1, 3, inputSize, inputSize],
        ),
      };
    },
    { onProgress: options?.onProgress, signal: options?.signal },
  );

  try {
    const boxesTensor = outputs.dets ?? outputs.pred_boxes;
    const logitsTensor = outputs.labels ?? outputs.logits;
    const masksTensor = outputs.masks ?? outputs.pred_masks;

    if (!boxesTensor || !logitsTensor) {
      const found = Object.keys(outputs).join(', ');
      throw new Error(
        `Unexpected RF-DETR-Seg output tensor names (got: ${found})`,
      );
    }

    const persons = decodeRfDetrSegOutputs({
      boxes: tensorToFloat32(boxesTensor),
      boxesDims: boxesTensor.dims,
      logits: tensorToFloat32(logitsTensor),
      logitsDims: logitsTensor.dims,
      masks: masksTensor ? tensorToFloat32(masksTensor) : undefined,
      masksDims: masksTensor?.dims,
      scoreThreshold: options?.scoreThreshold ?? 0.25,
      nmsThreshold: options?.nmsThreshold ?? 0.65,
      maskMaxSide: options?.maskMaxSide,
    });

    return { persons, backend, fromCache };
  } finally {
    disposeTensors(outputs);
  }
}
