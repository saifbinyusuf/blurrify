import type { PresetMode, QualityTier } from '../types/pipeline';

export type ModelId =
  | 'yunet-2023mar'
  | 'gender-lite'
  | 'person-seg-lite'
  | 'person-seg-high'
  | 'nudenet-320n'
  | 'nudenet-640m';

export interface ModelRegistryEntry {
  id: ModelId;
  name: string;
  role: string;
  fileName: string;
  url: string;
  approxBytes: number;
  sha256: string;
  upstreamRepo: string;
  inputShape: string;
  license: 'Apache-2.0' | 'MIT' | 'AGPL-3.0';
  preferWasm?: boolean;
  notes: string;
}

export const MODEL_REGISTRY: Record<ModelId, ModelRegistryEntry> = {
  'yunet-2023mar': {
    id: 'yunet-2023mar',
    name: 'OpenCV Zoo YuNet (2023mar)',
    role: 'Face Detection',
    fileName: 'face_detection_yunet_2023mar.onnx',
    url: 'https://huggingface.co/opencv/face_detection_yunet/resolve/main/face_detection_yunet_2023mar.onnx',
    approxBytes: 232_589,
    sha256: '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4',
    upstreamRepo: 'opencv/face_detection_yunet',
    inputShape: '640×640 BGR',
    license: 'MIT',
    notes: 'Ultra-fast face detector handling small and angled faces.',
  },
  'gender-lite': {
    id: 'gender-lite',
    name: 'Adience GoogleNet Gender',
    role: 'Gender Classification',
    fileName: 'gender_googlenet.onnx',
    url: 'https://huggingface.co/onnxmodelzoo/gender_googlenet/resolve/main/gender_googlenet.onnx',
    approxBytes: 23_935_566,
    sha256: 'af24a4eaa9eaf70913cc9a337a0387c86f11549cbd9bbc16bffeefcdcf88cbf4',
    upstreamRepo: 'onnxmodelzoo/gender_googlenet',
    inputShape: '224×224 BGR',
    license: 'Apache-2.0',
    notes: 'Runs only on detected face crops for track-level consensus voting.',
  },
  'person-seg-lite': {
    id: 'person-seg-lite',
    name: 'RF-DETR-Seg Nano (Q8)',
    role: 'Person Segmentation (Standard)',
    fileName: 'rf_detr_seg_nano_q8.onnx',
    url: 'https://huggingface.co/Younicorn/rf-detr-seg-nano-ONNX/resolve/main/onnx/model_q8.onnx',
    approxBytes: 32_630_489,
    sha256: '8b23cb0a927f369a266bb44aa3c0c1dbbeee2f3e8151493e0c4d7b44af10b724',
    upstreamRepo: 'Younicorn/rf-detr-seg-nano-ONNX',
    inputShape: '312×312 RGB',
    license: 'Apache-2.0',
    preferWasm: true,
    notes: 'Dynamic-int8 silhouette segmentation avoiding AGPL person weights.',
  },
  'person-seg-high': {
    id: 'person-seg-high',
    name: 'RF-DETR-Seg Medium (FP16)',
    role: 'Person Segmentation (High)',
    fileName: 'rf_detr_seg_medium_fp16.onnx',
    url: 'https://huggingface.co/Younicorn/rf-detr-seg-medium-ONNX/resolve/main/onnx/model_fp16.onnx',
    approxBytes: 65_887_389,
    sha256: '581f490d4727755c5c1365fc8eadf1553900818c3e637cb84fc4fa2230844fa3',
    upstreamRepo: 'Younicorn/rf-detr-seg-medium-ONNX',
    inputShape: '432×432 RGB',
    license: 'Apache-2.0',
    notes: 'Cleaner limb and modest clothing boundaries in dense scenes.',
  },
  'nudenet-320n': {
    id: 'nudenet-320n',
    name: 'NudeNet v3 320n',
    role: 'NSFW / Awrah (Standard)',
    fileName: 'nudenet_320n.onnx',
    url: 'https://huggingface.co/zhangsongbo365/nudenet_onnx/resolve/main/320n.onnx',
    approxBytes: 12_150_158,
    sha256: '776773dd37d99aa2ffe63bec9f92a835d82f3e40d627ffb47d9c3455aec600aa',
    upstreamRepo: 'notAI-tech/NudeNet (via zhangsongbo365/nudenet_onnx)',
    inputShape: '320×320 RGB',
    license: 'AGPL-3.0',
    notes: '18 granular anatomical and clothing-state classes.',
  },
  'nudenet-640m': {
    id: 'nudenet-640m',
    name: 'NudeNet v3 640m',
    role: 'NSFW / Awrah (High)',
    fileName: 'nudenet_640m.onnx',
    url: 'https://huggingface.co/zhangsongbo365/nudenet_onnx/resolve/main/640m.onnx',
    approxBytes: 103_538_690,
    sha256: '5fd488c39acfb268efb4a92bce4fbc95967c059bd7ee1c01026fcaf81aec5c9e',
    upstreamRepo: 'notAI-tech/NudeNet (via zhangsongbo365/nudenet_onnx)',
    inputShape: '640×640 RGB',
    license: 'AGPL-3.0',
    notes: 'Higher recall on distant or partially occluded subjects.',
  },
};

export const MODEL_LIST: readonly ModelRegistryEntry[] = Object.values(MODEL_REGISTRY);

/**
 * Returns the exact set of ONNX model IDs required for a given preset and quality tier.
 */
export function getRequiredModelIds(preset: PresetMode, tier: QualityTier): ModelId[] {
  switch (preset) {
    case 'all_faces':
      return ['yunet-2023mar'];
    case 'nsfw_awrah':
      return [tier === 'high' ? 'nudenet-640m' : 'nudenet-320n'];
    case 'women':
    case 'men':
      return [
        tier === 'high' ? 'person-seg-high' : 'person-seg-lite',
        'yunet-2023mar',
        'gender-lite',
      ];
  }
}

/**
 * Returns the default preset-tuned detection confidence threshold.
 */
export function getDefaultConfidenceThreshold(preset: PresetMode): number {
  switch (preset) {
    case 'all_faces':
      return 0.6;
    case 'women':
    case 'men':
      return 0.35;
    case 'nsfw_awrah':
      return 0.25;
  }
}

/**
 * Estimates total one-time model download bytes for the selected preset and tier.
 */
export function estimateDownloadBytes(preset: PresetMode, tier: QualityTier): number {
  return getRequiredModelIds(preset, tier).reduce(
    (sum, id) => sum + MODEL_REGISTRY[id].approxBytes,
    0,
  );
}

/**
 * Formats a byte count into human-readable KB / MB / GB string.
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}
