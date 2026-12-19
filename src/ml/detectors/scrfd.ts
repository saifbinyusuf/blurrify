import type { ModelId } from '../../config/models';
import type {
  ExecutionBackend,
  ModelDownloadProgress,
} from '../../types/pipeline';
import {
  clamp01,
  clampNormalizedBox,
  nonMaxSuppression,
  type NormalizedBox,
} from '../nms';
import {
  fitAndPadBottomRightRgba,
  rgbaToNchwFloat32,
  type FrameSource,
} from '../preprocess';
import {
  createFloatInputTensor,
  disposeTensors,
  tensorToFloat32,
  type OrtRuntimeManager,
} from '../runtime';
import type { FaceDetection, FaceLandmarks5 } from './yunet';

export const SCRFD_INPUT_SIZE = 640;
export const SCRFD_STRIDES = [8, 16, 32] as const;
export const SCRFD_ANCHORS_PER_CELL = 2;

export interface ScrfdTensorEntry {
  data: Float32Array;
  dims: readonly number[];
}

interface StrideGroup {
  stride: number;
  rows: number;
  cols: number;
  scores?: Float32Array;
  bboxes?: Float32Array;
  kps?: Float32Array;
}

/**
 * Decodes SCRFD ONNX output tensors robustly across both named 3D exports
 * (`scrfd_2.5g_bnkps.onnx`: `[1, 12800, 1|4|10]`) and numeric 2D exports
 * (`scrfd_10g_bnkps.onnx`: `[12800, 1|4|10]`).
 */
export function decodeScrfdOutputs(
  tensors: readonly ScrfdTensorEntry[],
  params: {
    inputSize?: number;
    scaledW: number;
    scaledH: number;
    scoreThreshold: number;
    nmsThreshold?: number;
    topK?: number;
  },
): FaceDetection[] {
  const inputSize = params.inputSize ?? SCRFD_INPUT_SIZE;
  const { scaledW, scaledH, scoreThreshold, nmsThreshold = 0.4, topK = 200 } = params;

  const groupsByRows = new Map<number, StrideGroup>();
  for (const stride of SCRFD_STRIDES) {
    const featW = Math.floor(inputSize / stride);
    const featH = Math.floor(inputSize / stride);
    const rows = featW * featH * SCRFD_ANCHORS_PER_CELL;
    groupsByRows.set(rows, { stride, rows, cols: featW });
  }

  for (const entry of tensors) {
    const dims = entry.dims;
    if (dims.length < 2) continue;
    const rows = Number(dims[dims.length - 2]);
    const lastDim = Number(dims[dims.length - 1]);
    const group = groupsByRows.get(rows);
    if (!group) continue;

    if (lastDim === 1) {
      group.scores = entry.data;
    } else if (lastDim === 4) {
      group.bboxes = entry.data;
    } else if (lastDim === 10) {
      group.kps = entry.data;
    }
  }

  const candidates: FaceDetection[] = [];
  const safeScaledW = Math.max(1, scaledW);
  const safeScaledH = Math.max(1, scaledH);

  for (const group of groupsByRows.values()) {
    const { stride, cols, scores, bboxes, kps } = group;
    if (!scores || !bboxes) continue;

    const rowsCount = Math.floor(scores.length / SCRFD_ANCHORS_PER_CELL);
    for (let cellIdx = 0; cellIdx < rowsCount; cellIdx += 1) {
      const r = Math.floor(cellIdx / cols);
      const c = cellIdx - r * cols;
      const anchorX = c * stride;
      const anchorY = r * stride;

      for (let a = 0; a < SCRFD_ANCHORS_PER_CELL; a += 1) {
        const idx = cellIdx * SCRFD_ANCHORS_PER_CELL + a;
        const score = clamp01(scores[idx]);
        if (score < scoreThreshold) continue;

        const bOff = idx * 4;
        const x1 = anchorX - bboxes[bOff] * stride;
        const y1 = anchorY - bboxes[bOff + 1] * stride;
        const x2 = anchorX + bboxes[bOff + 2] * stride;
        const y2 = anchorY + bboxes[bOff + 3] * stride;

        const norm = clampNormalizedBox(
          x1 / safeScaledW,
          y1 / safeScaledH,
          (x2 - x1) / safeScaledW,
          (y2 - y1) / safeScaledH,
        );
        if (norm[2] <= 0.002 || norm[3] <= 0.002) continue;

        let landmarks: FaceLandmarks5 | undefined;
        if (kps && kps.length >= idx * 10 + 10) {
          const kOff = idx * 10;
          landmarks = [
            clamp01((anchorX + kps[kOff] * stride) / safeScaledW),
            clamp01((anchorY + kps[kOff + 1] * stride) / safeScaledH),
            clamp01((anchorX + kps[kOff + 2] * stride) / safeScaledW),
            clamp01((anchorY + kps[kOff + 3] * stride) / safeScaledH),
            clamp01((anchorX + kps[kOff + 4] * stride) / safeScaledW),
            clamp01((anchorY + kps[kOff + 5] * stride) / safeScaledH),
            clamp01((anchorX + kps[kOff + 6] * stride) / safeScaledW),
            clamp01((anchorY + kps[kOff + 7] * stride) / safeScaledH),
            clamp01((anchorX + kps[kOff + 8] * stride) / safeScaledW),
            clamp01((anchorY + kps[kOff + 9] * stride) / safeScaledH),
          ];
        }

        candidates.push({ bbox: norm, confidence: score, landmarks });
      }
    }
  }

  return nonMaxSuppression(candidates, nmsThreshold, topK);
}

/**
 * Runs InsightFace SCRFD (2.5G or 10G bnkps) face detection with 5-point landmarks.
 * Expects 640×640 RGB NCHW float32 normalized as (pixel - 127.5) / 128.0.
 */
export async function detectFacesScrfd(
  runtime: OrtRuntimeManager,
  source: FrameSource,
  modelId: Extract<ModelId, 'scrfd-2.5g' | 'scrfd-10g'>,
  options?: {
    sourceRect?: NormalizedBox;
    scoreThreshold?: number;
    nmsThreshold?: number;
    onProgress?: (progress: ModelDownloadProgress) => void;
    signal?: AbortSignal;
  },
): Promise<{
  faces: FaceDetection[];
  backend: ExecutionBackend;
  fromCache: boolean;
}> {
  const { rgba, scaledW, scaledH } = fitAndPadBottomRightRgba(
    source,
    SCRFD_INPUT_SIZE,
    SCRFD_INPUT_SIZE,
    options?.sourceRect,
  );
  // InsightFace SCRFD uses RGB normalized by (x - 127.5) / 128.0
  const nchw = rgbaToNchwFloat32(
    rgba,
    SCRFD_INPUT_SIZE,
    SCRFD_INPUT_SIZE,
    {
      order: 'rgb',
      scale: 1 / 128,
      mean: [127.5 / 128, 127.5 / 128, 127.5 / 128],
    },
    'scrfd_640',
  );

  const { outputs, backend, fromCache } = await runtime.runSession(
    modelId,
    (ort, session) => {
      const inputName = session.inputNames[0] ?? 'input.1';
      return {
        [inputName]: createFloatInputTensor(
          ort,
          session,
          inputName,
          nchw,
          [1, 3, SCRFD_INPUT_SIZE, SCRFD_INPUT_SIZE],
        ),
      };
    },
    { onProgress: options?.onProgress, signal: options?.signal },
  );

  try {
    const entries: ScrfdTensorEntry[] = [];
    for (const key of Object.keys(outputs)) {
      const tensor = outputs[key];
      if (!tensor) continue;
      entries.push({
        data: tensorToFloat32(tensor),
        dims: tensor.dims,
      });
    }

    const faces = decodeScrfdOutputs(entries, {
      inputSize: SCRFD_INPUT_SIZE,
      scaledW,
      scaledH,
      scoreThreshold: options?.scoreThreshold ?? 0.35,
      nmsThreshold: options?.nmsThreshold ?? 0.4,
    });

    return { faces, backend, fromCache };
  } finally {
    disposeTensors(outputs);
  }
}
