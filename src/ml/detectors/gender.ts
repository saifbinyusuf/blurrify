import type {
  ExecutionBackend,
  ModelDownloadProgress,
  TrackGender,
} from '../../types/pipeline';
import { softmax2, type NormalizedBox } from '../nms';
import {
  cropAndResizeRgba,
  rgbaToNchwFloat32,
  type FrameSource,
} from '../preprocess';
import {
  createFloatInputTensor,
  disposeTensors,
  tensorToFloat32,
  type OrtRuntimeManager,
} from '../runtime';

export const GENDER_INPUT_SIZE = 224;

export interface GenderPrediction {
  gender: TrackGender;
  confidence: number;
  femaleProb: number;
  maleProb: number;
}

/**
 * Decodes Adience GoogleNet gender output (`['Male', 'Female']`).
 * Accepts either softmax probabilities or raw logits.
 */
export function decodeGenderLogits(
  data: Float32Array | readonly number[],
  minMargin = 0.1,
): GenderPrediction {
  const v0 = Number(data[0] ?? 0);
  const v1 = Number(data[1] ?? 0);

  const alreadyProbabilities =
    v0 >= 0 && v0 <= 1 && v1 >= 0 && v1 <= 1 && Math.abs(v0 + v1 - 1) <= 0.05;
  const [maleProb, femaleProb] = alreadyProbabilities ? [v0, v1] : softmax2(v0, v1);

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

export async function classifyFaceGender(
  runtime: OrtRuntimeManager,
  source: FrameSource,
  faceBbox: NormalizedBox,
  options?: {
    onProgress?: (progress: ModelDownloadProgress) => void;
    signal?: AbortSignal;
  },
): Promise<{
  prediction: GenderPrediction;
  backend: ExecutionBackend;
  fromCache: boolean;
}> {
  // Expand box slightly for hair/jawline context used by Adience GoogleNet
  const rgba = cropAndResizeRgba(
    source,
    faceBbox,
    GENDER_INPUT_SIZE,
    GENDER_INPUT_SIZE,
    1.35,
  );
  // GoogleNet (Adience) expects 224x224 BGR with mean subtraction [104, 117, 123]
  const nchw = rgbaToNchwFloat32(rgba, GENDER_INPUT_SIZE, GENDER_INPUT_SIZE, {
    order: 'bgr',
    scale: 1,
    mean: [104, 117, 123],
  });

  const { outputs, backend, fromCache } = await runtime.runSession(
    'gender-lite',
    (ort, session) => {
      const inputName = session.inputNames[0] ?? 'input';
      return {
        [inputName]: createFloatInputTensor(
          ort,
          session,
          inputName,
          nchw,
          [1, 3, GENDER_INPUT_SIZE, GENDER_INPUT_SIZE],
        ),
      };
    },
    { onProgress: options?.onProgress, signal: options?.signal },
  );

  try {
    const firstKey = Object.keys(outputs)[0];
    const data = tensorToFloat32(outputs[firstKey]);
    return {
      prediction: decodeGenderLogits(data),
      backend,
      fromCache,
    };
  } finally {
    disposeTensors(outputs);
  }
}
