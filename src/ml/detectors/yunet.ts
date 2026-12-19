import type { ExecutionBackend, ModelDownloadProgress } from '../../types/pipeline';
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

export const YUNET_INPUT_SIZE = 640;
export const YUNET_STRIDES = [8, 16, 32] as const;

/**
 * 5 normalized facial landmarks in canonical InsightFace order:
 * [leftEyeX, leftEyeY, rightEyeX, rightEyeY, noseX, noseY,
 *  leftMouthX, leftMouthY, rightMouthX, rightMouthY].
 */
export type FaceLandmarks5 = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

export interface FaceDetection {
  bbox: NormalizedBox;
  confidence: number;
  landmarks?: FaceLandmarks5;
}

export interface YuNetRawOutputs {
  cls_8: Float32Array;
  cls_16: Float32Array;
  cls_32: Float32Array;
  obj_8: Float32Array;
  obj_16: Float32Array;
  obj_32: Float32Array;
  bbox_8: Float32Array;
  bbox_16: Float32Array;
  bbox_32: Float32Array;
}

export function decodeYuNetOutputs(
  outputs: YuNetRawOutputs,
  params: {
    padW: number;
    padH: number;
    scaledW: number;
    scaledH: number;
    scoreThreshold: number;
    nmsThreshold?: number;
    topK?: number;
  },
): FaceDetection[] {
  const {
    padW,
    padH,
    scaledW,
    scaledH,
    scoreThreshold,
    nmsThreshold = 0.3,
    topK = 5000,
  } = params;

  const candidates: FaceDetection[] = [];

  for (const stride of YUNET_STRIDES) {
    const cols = Math.floor(padW / stride);
    const rows = Math.floor(padH / stride);

    const cls = outputs[`cls_${stride}`];
    const obj = outputs[`obj_${stride}`];
    const bbox = outputs[`bbox_${stride}`];
    if (!cls || !obj || !bbox) continue;

    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const idx = r * cols + c;
        const clsScore = clamp01(cls[idx]);
        const objScore = clamp01(obj[idx]);
        const score = Math.sqrt(clsScore * objScore);
        if (score < scoreThreshold) continue;

        const base = idx * 4;
        const cx = (c + bbox[base]) * stride;
        const cy = (r + bbox[base + 1]) * stride;
        const w = Math.exp(bbox[base + 2]) * stride;
        const h = Math.exp(bbox[base + 3]) * stride;
        const x1 = cx - w / 2;
        const y1 = cy - h / 2;

        const norm = clampNormalizedBox(
          x1 / scaledW,
          y1 / scaledH,
          w / scaledW,
          h / scaledH,
        );
        if (norm[2] <= 0 || norm[3] <= 0) continue;
        candidates.push({ bbox: norm, confidence: score });
      }
    }
  }

  return nonMaxSuppression(candidates, nmsThreshold, topK);
}

export async function detectFacesYuNet(
  runtime: OrtRuntimeManager,
  source: FrameSource,
  options?: {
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
    YUNET_INPUT_SIZE,
    YUNET_INPUT_SIZE,
  );
  // OpenCV YuNet expects raw 0..255 BGR NCHW float32 input
  const nchw = rgbaToNchwFloat32(
    rgba,
    YUNET_INPUT_SIZE,
    YUNET_INPUT_SIZE,
    {
      order: 'bgr',
      scale: 1,
    },
    'yunet_640',
  );

  const { outputs, backend, fromCache } = await runtime.runSession(
    'yunet-2023mar',
    (ort, session) => {
      const inputName = session.inputNames[0] ?? 'input';
      return {
        [inputName]: createFloatInputTensor(
          ort,
          session,
          inputName,
          nchw,
          [1, 3, YUNET_INPUT_SIZE, YUNET_INPUT_SIZE],
        ),
      };
    },
    { onProgress: options?.onProgress, signal: options?.signal },
  );

  try {
    const raw: YuNetRawOutputs = {
      cls_8: tensorToFloat32(outputs.cls_8),
      cls_16: tensorToFloat32(outputs.cls_16),
      cls_32: tensorToFloat32(outputs.cls_32),
      obj_8: tensorToFloat32(outputs.obj_8),
      obj_16: tensorToFloat32(outputs.obj_16),
      obj_32: tensorToFloat32(outputs.obj_32),
      bbox_8: tensorToFloat32(outputs.bbox_8),
      bbox_16: tensorToFloat32(outputs.bbox_16),
      bbox_32: tensorToFloat32(outputs.bbox_32),
    };

    const faces = decodeYuNetOutputs(raw, {
      padW: YUNET_INPUT_SIZE,
      padH: YUNET_INPUT_SIZE,
      scaledW,
      scaledH,
      scoreThreshold: options?.scoreThreshold ?? 0.4,
      nmsThreshold: options?.nmsThreshold ?? 0.3,
    });

    return { faces, backend, fromCache };
  } finally {
    disposeTensors(outputs);
  }
}
