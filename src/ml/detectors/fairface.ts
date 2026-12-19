import type { ModelId } from '../../config/models';
import type {
  ExecutionBackend,
  ModelDownloadProgress,
  QualityTier,
  TrackGender,
} from '../../types/pipeline';
import { cropAlignedFaceRgba } from '../faceAlign';
import { softmax2, type NormalizedBox } from '../nms';
import { rgbaToNchwFloat32, type FrameSource } from '../preprocess';
import {
  createFloatInputTensor,
  disposeTensors,
  tensorToFloat32,
  type OrtRuntimeManager,
} from '../runtime';
import type { FaceLandmarks5 } from './yunet';

export const FAIRFACE_INPUT_SIZE = 224;

export interface GenderPrediction {
  gender: TrackGender;
  confidence: number;
  femaleProb: number;
  maleProb: number;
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
 * Classifies gender on a tight, landmark-aligned 224×224 face crop using
 * FairFace ViT (`fairface-q4` for Standard, `fairface-q8` for High Accuracy).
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
  const modelId: ModelId = tier === 'high' ? 'fairface-q8' : 'fairface-q4';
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
    {
      order: 'rgb',
      scale: 1 / 255,
      mean: [0.5, 0.5, 0.5],
      std: [0.5, 0.5, 0.5],
    },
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
