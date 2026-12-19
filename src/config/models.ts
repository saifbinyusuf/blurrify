import { BRAND } from './brand';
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
  inputShape: string;
  license: 'Apache-2.0' | 'MIT' | 'AGPL-3.0';
  notes: string;
}

export const MODEL_REGISTRY: Record<ModelId, ModelRegistryEntry> = {
  'yunet-2023mar': {
    id: 'yunet-2023mar',
    name: 'OpenCV Zoo YuNet (2023mar)',
    role: 'Face Detection',
    fileName: 'face_detection_yunet_2023mar.onnx',
    url: `${BRAND.hfModelsBaseUrl}/face_detection_yunet_2023mar.onnx`,
    approxBytes: 356_000,
    inputShape: 'Dynamic / 640×640',
    license: 'Apache-2.0',
    notes: 'Ultra-fast face detector handling small and angled faces.',
  },
  'gender-lite': {
    id: 'gender-lite',
    name: 'Face-Gender Classifier Lite',
    role: 'Gender Classification',
    fileName: 'face_gender_lite.onnx',
    url: `${BRAND.hfModelsBaseUrl}/face_gender_lite.onnx`,
    approxBytes: 8_500_000,
    inputShape: '224×224 RGB',
    license: 'Apache-2.0',
    notes: 'Runs only on detected face crops for track-level consensus voting.',
  },
  'person-seg-lite': {
    id: 'person-seg-lite',
    name: 'RF-DETR-Seg Nano',
    role: 'Person Segmentation (Standard)',
    fileName: 'rf_detr_seg_nano.onnx',
    url: `${BRAND.hfModelsBaseUrl}/rf_detr_seg_nano.onnx`,
    approxBytes: 10_500_000,
    inputShape: '384×384 / 512×512',
    license: 'Apache-2.0',
    notes: 'Silhouette segmentation avoiding AGPL person weights.',
  },
  'person-seg-high': {
    id: 'person-seg-high',
    name: 'RF-DETR-Seg Medium',
    role: 'Person Segmentation (High)',
    fileName: 'rf_detr_seg_medium.onnx',
    url: `${BRAND.hfModelsBaseUrl}/rf_detr_seg_medium.onnx`,
    approxBytes: 42_000_000,
    inputShape: '640×640',
    license: 'Apache-2.0',
    notes: 'Cleaner limb and modest clothing boundaries in dense scenes.',
  },
  'nudenet-320n': {
    id: 'nudenet-320n',
    name: 'NudeNet v3 320n',
    role: 'NSFW / Awrah (Standard)',
    fileName: 'nudenet_320n.onnx',
    url: `${BRAND.hfModelsBaseUrl}/nudenet_320n.onnx`,
    approxBytes: 11_400_000,
    inputShape: '320×320',
    license: 'AGPL-3.0',
    notes: '18 granular anatomical and clothing-state classes.',
  },
  'nudenet-640m': {
    id: 'nudenet-640m',
    name: 'NudeNet v3 640m',
    role: 'NSFW / Awrah (High)',
    fileName: 'nudenet_640m.onnx',
    url: `${BRAND.hfModelsBaseUrl}/nudenet_640m.onnx`,
    approxBytes: 104_000_000,
    inputShape: '640×640',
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
