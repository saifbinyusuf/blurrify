import type { ModelLicense, PresetMode, QualityTier } from '../types/pipeline';

export type ModelId =
  | 'yunet-2023mar'
  | 'scrfd-2.5g'
  | 'scrfd-10g'
  | 'fairface-q4'
  | 'fairface-q4f16'
  | 'fairface-q8'
  | 'fairface-fp16'
  | 'mobileclip2-s0'
  | 'mobileclip2-s2'
  | 'person-seg-lite'
  | 'person-seg-lite-fp16'
  | 'person-seg-high'
  | 'nudenet-320n'
  | 'nudenet-640m'
  | 'segformer-clothes-q8'
  | 'segformer-clothes-fp16';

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
  license: ModelLicense;
  preferWasm?: boolean;
  /** Optional native WebGPU FP16/Q4F16 counterpart used when WebGPU is active. */
  webgpuVariant?: ModelId;
  /** Whether webgpuVariant requires WebGPU `shader-f16` support. */
  webgpuVariantRequiresF16?: boolean;
  /** Optional WASM fallback if a WebGPU-only FP16 variant fails at runtime. */
  wasmFallback?: ModelId;
  notes: string;
}

export const MODEL_REGISTRY: Record<ModelId, ModelRegistryEntry> = {
  'yunet-2023mar': {
    id: 'yunet-2023mar',
    name: 'OpenCV Zoo YuNet (2023mar)',
    role: 'Face Detection (Fast)',
    fileName: 'face_detection_yunet_2023mar.onnx',
    url: 'https://huggingface.co/opencv/face_detection_yunet/resolve/main/face_detection_yunet_2023mar.onnx',
    approxBytes: 232_589,
    sha256: '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4',
    upstreamRepo: 'opencv/face_detection_yunet',
    inputShape: '640×640 BGR',
    license: 'MIT',
    notes: 'Ultra-fast face detector for All Faces (Standard).',
  },
  'scrfd-2.5g': {
    id: 'scrfd-2.5g',
    name: 'SCRFD 2.5G (BN + 5-pt Landmarks)',
    role: 'Face Detection (Standard)',
    fileName: 'scrfd_2.5g_bnkps.onnx',
    url: 'https://huggingface.co/RuteNL/SCRFD-face-detection-ONNX/resolve/main/2.5g_bnkps.onnx',
    approxBytes: 3_291_737,
    sha256: '3f1ac54e769cb5fd76eda11ac3c088eed78d1f51a935a839d04d49b0e770219e',
    upstreamRepo: 'deepinsight/insightface (via RuteNL/SCRFD-face-detection-ONNX)',
    inputShape: '640×640 RGB',
    license: 'Research-NC',
    notes: 'Stronger recall on angled, occluded, and headscarf-framed faces with 5-point alignment.',
  },
  'scrfd-10g': {
    id: 'scrfd-10g',
    name: 'SCRFD 10G (BN + 5-pt Landmarks)',
    role: 'Face Detection (High)',
    fileName: 'scrfd_10g_bnkps.onnx',
    url: 'https://huggingface.co/RuteNL/SCRFD-face-detection-ONNX/resolve/main/10g_bnkps.onnx',
    approxBytes: 16_923_827,
    sha256: '5838f7fe053675b1c7a08b633df49e7af5495cee0493c7dcf6697200b85b5b91',
    upstreamRepo: 'deepinsight/insightface (via RuteNL/SCRFD-face-detection-ONNX)',
    inputShape: '640×640 RGB',
    license: 'Research-NC',
    notes: 'High-accuracy face & landmark detector for motion blur, side profiles, and crowds.',
  },
  'fairface-q4': {
    id: 'fairface-q4',
    name: 'FairFace ViT Gender (Q4)',
    role: 'Face Gender — Stream A (Standard)',
    fileName: 'fairface_gender_q4.onnx',
    url: 'https://huggingface.co/onnx-community/fairface_gender_image_detection-ONNX/resolve/main/onnx/model_q4.onnx',
    approxBytes: 56_757_898,
    sha256: 'd4f3a3e780b5c6ba4705697577027da1053a73bcec08d02f8bbc34359037c8ae',
    upstreamRepo: 'dima806/fairface_gender_image_detection (onnx-community)',
    inputShape: '224×224 RGB',
    license: 'Apache-2.0',
    webgpuVariant: 'fairface-q4f16',
    webgpuVariantRequiresF16: true,
    notes: 'Demographically balanced ViT (~93.4% FairFace accuracy) run on tight aligned face crops.',
  },
  'fairface-q4f16': {
    id: 'fairface-q4f16',
    name: 'FairFace ViT Gender (Q4F16 · WebGPU)',
    role: 'Face Gender — Stream A (Standard WebGPU)',
    fileName: 'fairface_gender_q4f16.onnx',
    url: 'https://huggingface.co/onnx-community/fairface_gender_image_detection-ONNX/resolve/main/onnx/model_q4f16.onnx',
    approxBytes: 49_718_585,
    sha256: 'c6a0862eaca5a7d354fcfa9ba58091b7374a44425fa2627c9dcc3076cfa16dc9',
    upstreamRepo: 'dima806/fairface_gender_image_detection (onnx-community)',
    inputShape: '224×224 RGB',
    license: 'Apache-2.0',
    wasmFallback: 'fairface-q4',
    notes: 'Compact FP16-activation 4-bit ViT for native shader-f16 WebGPU execution.',
  },
  'fairface-q8': {
    id: 'fairface-q8',
    name: 'FairFace ViT Gender (Q8 · WASM)',
    role: 'Face Gender — Stream A (High WASM)',
    fileName: 'fairface_gender_q8.onnx',
    url: 'https://huggingface.co/onnx-community/fairface_gender_image_detection-ONNX/resolve/main/onnx/model_quantized.onnx',
    approxBytes: 87_333_629,
    sha256: '66c7093cce058fa8722bb452255f63a31c1d507a69b0fc98cb8254a826cf4cf4',
    upstreamRepo: 'dima806/fairface_gender_image_detection (onnx-community)',
    inputShape: '224×224 RGB',
    license: 'Apache-2.0',
    preferWasm: true,
    webgpuVariant: 'fairface-fp16',
    notes: 'Higher-precision 8-bit ViT optimized for multi-threaded WASM CPUs.',
  },
  'fairface-fp16': {
    id: 'fairface-fp16',
    name: 'FairFace ViT Gender (FP16 · WebGPU)',
    role: 'Face Gender — Stream A (High WebGPU)',
    fileName: 'fairface_gender_fp16.onnx',
    url: 'https://huggingface.co/onnx-community/fairface_gender_image_detection-ONNX/resolve/main/onnx/model_fp16.onnx',
    approxBytes: 171_801_382,
    sha256: '62289402926cb478d94a003d239bc48c86a9a2cddc461f2d5cafecf857542a80',
    upstreamRepo: 'dima806/fairface_gender_image_detection (onnx-community)',
    inputShape: '224×224 RGB',
    license: 'Apache-2.0',
    wasmFallback: 'fairface-q8',
    notes: 'Native FP16 ViT eliminating dynamic-int8 GPU-to-CPU fallback on WebGPU.',
  },
  'mobileclip2-s0': {
    id: 'mobileclip2-s0',
    name: 'MobileCLIP2-S0 Vision Encoder',
    role: 'Hijab / Body Classifier & Re-ID (Standard)',
    fileName: 'mobileclip2_s0_vision.onnx',
    url: 'https://huggingface.co/plhery/mobileclip2-onnx/resolve/main/onnx/s0/vision_model.onnx',
    approxBytes: 45_555_784,
    sha256: '13d20ebfa8a8f63890eb2727fe4dc63009ff970f43e0f7d9d2ed999659f70c8a',
    upstreamRepo: 'apple/MobileCLIP2-S0 (via plhery/mobileclip2-onnx)',
    inputShape: '256×256 RGB',
    license: 'Research-NC',
    notes: 'Zero-shot hijab/headscarf/abaya recognition and same-shot track Re-ID (runs 3–5× per track).',
  },
  'mobileclip2-s2': {
    id: 'mobileclip2-s2',
    name: 'MobileCLIP2-S2 Vision Encoder',
    role: 'Hijab / Body Classifier & Re-ID (High)',
    fileName: 'mobileclip2_s2_vision.onnx',
    url: 'https://huggingface.co/plhery/mobileclip2-onnx/resolve/main/onnx/s2/vision_model.onnx',
    approxBytes: 143_044_797,
    sha256: 'a841f72c5a5085748bbe271a1d5718aba877822a15cba865bdbd0d37036b849e',
    upstreamRepo: 'apple/MobileCLIP2-S2 (via plhery/mobileclip2-onnx)',
    inputShape: '256×256 RGB',
    license: 'Research-NC',
    notes: 'High-accuracy zero-shot modest-wear disambiguation and appearance Re-ID embeddings.',
  },
  'person-seg-lite': {
    id: 'person-seg-lite',
    name: 'RF-DETR-Seg Nano (Q8 · WASM)',
    role: 'Person Segmentation (Standard WASM)',
    fileName: 'rf_detr_seg_nano_q8.onnx',
    url: 'https://huggingface.co/Younicorn/rf-detr-seg-nano-ONNX/resolve/main/onnx/model_q8.onnx',
    approxBytes: 32_630_489,
    sha256: '8b23cb0a927f369a266bb44aa3c0c1dbbeee2f3e8151493e0c4d7b44af10b724',
    upstreamRepo: 'Younicorn/rf-detr-seg-nano-ONNX',
    inputShape: '312×312 RGB',
    license: 'Apache-2.0',
    preferWasm: true,
    webgpuVariant: 'person-seg-lite-fp16',
    notes: 'Dynamic-int8 silhouette segmentation optimized for WASM CPUs.',
  },
  'person-seg-lite-fp16': {
    id: 'person-seg-lite-fp16',
    name: 'RF-DETR-Seg Nano (FP16 · WebGPU)',
    role: 'Person Segmentation (Standard WebGPU)',
    fileName: 'rf_detr_seg_nano_fp16.onnx',
    url: 'https://huggingface.co/Younicorn/rf-detr-seg-nano-ONNX/resolve/main/onnx/model_fp16.onnx',
    approxBytes: 62_143_366,
    sha256: '671a81c90620ca8cd02efa1f6fbf719d806d7f1d3b0caf842423b86355ea3793',
    upstreamRepo: 'Younicorn/rf-detr-seg-nano-ONNX',
    inputShape: '312×312 RGB',
    license: 'Apache-2.0',
    wasmFallback: 'person-seg-lite',
    notes: 'Native FP16 silhouette segmentation running fully on WebGPU with zero CPU fallback.',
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
  'segformer-clothes-q8': {
    id: 'segformer-clothes-q8',
    name: 'SegFormer-B2-Clothes (Q8 · WASM)',
    role: 'Pixel-Accurate Awrah Masks (WASM)',
    fileName: 'segformer_b2_clothes_q8.onnx',
    url: 'https://huggingface.co/Xenova/segformer_b2_clothes/resolve/main/onnx/model_quantized.onnx',
    approxBytes: 28_837_959,
    sha256: '2b18fbdd196a7ee12702c2fceaa6f812fe70d1154573a43bd62667b9157ee48d',
    upstreamRepo: 'mattmdjaga/segformer_b2_clothes (via Xenova)',
    inputShape: '512×512 RGB',
    license: 'MIT',
    preferWasm: true,
    webgpuVariant: 'segformer-clothes-fp16',
    notes: '18-class semantic human parsing optimized for WASM CPUs.',
  },
  'segformer-clothes-fp16': {
    id: 'segformer-clothes-fp16',
    name: 'SegFormer-B2-Clothes (FP16 · WebGPU)',
    role: 'Pixel-Accurate Awrah Masks (WebGPU)',
    fileName: 'segformer_b2_clothes_fp16.onnx',
    url: 'https://huggingface.co/Xenova/segformer_b2_clothes/resolve/main/onnx/model_fp16.onnx',
    approxBytes: 55_518_097,
    sha256: 'fb26597b765a26a3ca30a776b95916bea145c7b1a13b6cb99a27dffba51101ef',
    upstreamRepo: 'mattmdjaga/segformer_b2_clothes (via Xenova)',
    inputShape: '512×512 RGB',
    license: 'MIT',
    wasmFallback: 'segformer-clothes-q8',
    notes: 'Native FP16 semantic human parsing eliminating dynamic-int8 GPU-to-CPU fallback.',
  },
};

export const MODEL_LIST: readonly ModelRegistryEntry[] = Object.values(MODEL_REGISTRY);

export interface BackendModelSelectionOptions {
  webgpu?: boolean;
  supportsF16?: boolean;
  failedWebgpuModels?: ReadonlySet<ModelId>;
}

/**
 * Resolves a base ModelId to its native WebGPU FP16/Q4F16 variant when WebGPU is active
 * and eligible, eliminating dynamic-int8 GPU↔CPU fallback ping-pong without quality loss.
 */
export function resolveModelIdForBackend(
  baseId: ModelId,
  options?: BackendModelSelectionOptions,
): ModelId {
  if (!options?.webgpu) return baseId;
  const entry = MODEL_REGISTRY[baseId];
  const candidate = entry.webgpuVariant;
  if (!candidate) return baseId;
  if (entry.webgpuVariantRequiresF16 && !options.supportsF16) return baseId;
  if (options.failedWebgpuModels?.has(candidate)) return baseId;
  return candidate;
}

/**
 * Returns the exact set of ONNX model IDs required for a given preset, quality tier,
 * and optional active backend (WebGPU vs WASM).
 */
export function getRequiredModelIds(
  preset: PresetMode,
  tier: QualityTier,
  backendOptions?: BackendModelSelectionOptions,
): ModelId[] {
  let baseIds: ModelId[];
  switch (preset) {
    case 'all_faces':
      baseIds = [tier === 'high' ? 'scrfd-10g' : 'yunet-2023mar'];
      break;
    case 'nsfw_awrah':
      baseIds = [
        tier === 'high' ? 'nudenet-640m' : 'nudenet-320n',
        'segformer-clothes-q8',
      ];
      break;
    case 'women':
    case 'men':
      baseIds =
        tier === 'high'
          ? ['person-seg-high', 'scrfd-10g', 'fairface-q8', 'mobileclip2-s2']
          : ['person-seg-lite', 'scrfd-2.5g', 'fairface-q4', 'mobileclip2-s0'];
      break;
  }
  return backendOptions
    ? baseIds.map((id) => resolveModelIdForBackend(id, backendOptions))
    : baseIds;
}

/**
 * Returns the default preset-tuned detection confidence threshold.
 */
export function getDefaultConfidenceThreshold(preset: PresetMode): number {
  switch (preset) {
    case 'all_faces':
      return 0.5;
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
export function estimateDownloadBytes(
  preset: PresetMode,
  tier: QualityTier,
  backendOptions?: BackendModelSelectionOptions,
): number {
  return getRequiredModelIds(preset, tier, backendOptions).reduce(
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
