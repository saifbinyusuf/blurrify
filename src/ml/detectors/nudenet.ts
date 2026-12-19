import type { ModelId } from '../../config/models';
import type {
  ExecutionBackend,
  ModelDownloadProgress,
  QualityTier,
} from '../../types/pipeline';
import {
  clampNormalizedBox,
  perClassNMS,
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

/**
 * Exact 18-class label order matching upstream notAI-tech/NudeNet v3.
 */
export const NUDENET_LABELS = [
  'FEMALE_GENITALIA_COVERED',
  'FACE_FEMALE',
  'BUTTOCKS_EXPOSED',
  'FEMALE_BREAST_EXPOSED',
  'FEMALE_GENITALIA_EXPOSED',
  'MALE_BREAST_EXPOSED',
  'ANUS_EXPOSED',
  'FEET_EXPOSED',
  'BELLY_COVERED',
  'FEET_COVERED',
  'ARMPITS_COVERED',
  'ARMPITS_EXPOSED',
  'FACE_MALE',
  'BELLY_EXPOSED',
  'MALE_GENITALIA_EXPOSED',
  'ANUS_COVERED',
  'FEMALE_BREAST_COVERED',
  'BUTTOCKS_COVERED',
] as const;

export type NudeNetLabel = (typeof NUDENET_LABELS)[number];

export const NUDENET_ALWAYS_BLUR_CLASSES: ReadonlySet<string> = new Set([
  'FEMALE_BREAST_EXPOSED',
  'FEMALE_GENITALIA_EXPOSED',
  'MALE_GENITALIA_EXPOSED',
  'BUTTOCKS_EXPOSED',
  'ANUS_EXPOSED',
  'BELLY_EXPOSED',
]);

export const NUDENET_CONFIGURABLE_CLASSES: readonly NudeNetLabel[] = [
  'FEMALE_BREAST_COVERED',
  'FEMALE_GENITALIA_COVERED',
  'BUTTOCKS_COVERED',
  'BELLY_COVERED',
  'ARMPITS_EXPOSED',
  'FEET_EXPOSED',
  'MALE_BREAST_EXPOSED',
];

export interface NudeNetDetection {
  bbox: NormalizedBox;
  confidence: number;
  classId: number;
  regionLabel: NudeNetLabel;
}

export function decodeNudeNetOutputs(params: {
  output: Float32Array;
  dims: readonly number[];
  inputSize: number;
  scaledW: number;
  scaledH: number;
  scoreThreshold: number;
  nmsThreshold?: number;
  maxDetections?: number;
}): NudeNetDetection[] {
  const {
    output,
    dims,
    scaledW,
    scaledH,
    scoreThreshold,
    nmsThreshold = 0.45,
    maxDetections = 100,
  } = params;

  if (dims.length !== 3) return [];
  const numChannels = dims[1];
  const numAnchors = dims[2];
  const numClasses = numChannels - 4;
  if (numClasses <= 0 || numAnchors <= 0) return [];

  const candidates: NudeNetDetection[] = [];

  for (let i = 0; i < numAnchors; i += 1) {
    let bestClassId = -1;
    let bestScore = scoreThreshold;

    for (let c = 0; c < numClasses; c += 1) {
      const score = output[(4 + c) * numAnchors + i];
      if (score >= bestScore) {
        bestScore = score;
        bestClassId = c;
      }
    }

    if (bestClassId < 0 || bestClassId >= NUDENET_LABELS.length) continue;

    const cx = output[i];
    const cy = output[numAnchors + i];
    const w = output[2 * numAnchors + i];
    const h = output[3 * numAnchors + i];

    const norm = clampNormalizedBox(
      (cx - w / 2) / scaledW,
      (cy - h / 2) / scaledH,
      w / scaledW,
      h / scaledH,
    );
    if (norm[2] <= 0 || norm[3] <= 0) continue;

    candidates.push({
      bbox: norm,
      confidence: bestScore,
      classId: bestClassId,
      regionLabel: NUDENET_LABELS[bestClassId],
    });
  }

  return perClassNMS(candidates, nmsThreshold, maxDetections);
}

export async function detectNudeNet(
  runtime: OrtRuntimeManager,
  source: FrameSource,
  tier: QualityTier,
  options?: {
    scoreThreshold?: number;
    nmsThreshold?: number;
    onProgress?: (progress: ModelDownloadProgress) => void;
    signal?: AbortSignal;
  },
): Promise<{
  detections: NudeNetDetection[];
  backend: ExecutionBackend;
  fromCache: boolean;
}> {
  const modelId: ModelId = tier === 'high' ? 'nudenet-640m' : 'nudenet-320n';
  const inputSize = tier === 'high' ? 640 : 320;
  const { rgba, scaledW, scaledH } = fitAndPadBottomRightRgba(
    source,
    inputSize,
    inputSize,
  );
  const nchw = rgbaToNchwFloat32(
    rgba,
    inputSize,
    inputSize,
    {
      order: 'rgb',
      scale: 1 / 255,
    },
    `nudenet_${inputSize}`,
  );

  const { outputs, backend, fromCache } = await runtime.runSession(
    modelId,
    (ort, session) => {
      const inputName = session.inputNames[0] ?? 'images';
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
    const firstKey = Object.keys(outputs)[0];
    const outTensor = outputs[firstKey];
    const detections = decodeNudeNetOutputs({
      output: tensorToFloat32(outTensor),
      dims: outTensor.dims,
      inputSize,
      scaledW,
      scaledH,
      scoreThreshold: options?.scoreThreshold ?? 0.2,
      nmsThreshold: options?.nmsThreshold ?? 0.45,
    });

    return { detections, backend, fromCache };
  } finally {
    disposeTensors(outputs);
  }
}
