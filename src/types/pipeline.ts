export type PresetMode = 'women' | 'nsfw_awrah' | 'men' | 'all_faces';
export type QualityTier = 'standard' | 'high';
export type StrictnessLevel = 'balanced' | 'strict';
export type BlurStyle = 'gaussian' | 'pixelate' | 'solid_black';
export type ExecutionBackend = 'webgpu' | 'wasm_mt' | 'wasm_st';
export type TrackGender = 'female' | 'male' | 'unknown';
export type TrackOverride = 'auto' | 'force_blur' | 'force_unblur';

export interface BlurRenderConfig {
  style: BlurStyle;
  intensity: number;          // 1..100
  maskPaddingPx: number;      // 0..40
  temporalPaddingSec: number; // 0..1.0 (default 0.3)
  strictness: StrictnessLevel;
  confidenceThreshold: number;
  blurFemaleFaceInNsfwMode: boolean;
  nsfwExtraClasses?: string[];
}

export interface CompactMask {
  width: number;
  height: number;
  /** Quantized 0..255 alpha mask within bbox */
  alphaData: Uint8Array;
}

export interface DetectionKeyframe {
  timestampSec: number;
  /** Normalized 0..1 coordinates relative to frame width/height */
  bbox: [x: number, y: number, w: number, h: number];
  confidence: number;
  mask?: CompactMask;
  regionLabel?: string; // e.g., 'FACE_FEMALE', 'FEMALE_BREAST_EXPOSED'
}

export interface PersonTrack {
  trackId: string;
  kind: 'person' | 'face' | 'awrah_region';
  consensusGender: TrackGender;
  genderConfidence: number;
  startSec: number;
  endSec: number;
  thumbnailDataUrl?: string; // Local memory only, never persisted or sent
  override: TrackOverride;
  /** Optional indicator when dual-stream body/headwear classifier detects hijab/headscarf/abaya */
  hijabDetected?: boolean;
  keyframes: DetectionKeyframe[];
}

export interface ScanResult {
  mediaId: string;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  preset: PresetMode;
  tier: QualityTier;
  backend: ExecutionBackend;
  sceneCutTimestampsSec: number[];
  tracks: PersonTrack[];
}

export interface ExportOptions {
  renderConfig: BlurRenderConfig;
  muteAudio: boolean;
  maxHeight?: 720 | 1080 | null; // Optional mobile downscale guardrail
  targetBitrateBps?: number;
}

export type ExportAudioMode =
  | 'passthrough'
  | 'transcoded_opus'
  | 'muted'
  | 'none'
  | 'omitted_incompatible';

export interface VideoExportResult {
  blob: Blob | null;
  filename: string;
  mimeType: string;
  container: 'mp4' | 'webm';
  codec: string;
  codecLabel: string;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  downscaled: boolean;
  adjustedOddDimensions: boolean;
  durationSec: number;
  encodedFrames: number;
  sizeBytes: number;
  exportMs: number;
  renderer: 'webgl2' | 'canvas2d';
  audioMode: ExportAudioMode;
  audioCodec: string | null;
  streamedToDisk: boolean;
}

export interface WorkerProgressEvent {
  phase: 'downloading' | 'scanning' | 'exporting';
  percent: number; // 0..100
  processedFrames?: number;
  totalFrames?: number;
  fps?: number;
  etaSec?: number;
  detail?: string;
}

// --- App Shell & Capability Types ---

export type AppPhase =
  | 'idle'
  | 'configuring'
  | 'downloading_models'
  | 'scanning'
  | 'reviewing'
  | 'exporting'
  | 'done'
  | 'error';
export type MediaKind = 'video' | 'image';

export type ModelLicense =
  | 'Apache-2.0'
  | 'MIT'
  | 'AGPL-3.0'
  | 'CC-BY-NC-4.0'
  | 'Research-NC';

export interface ModelManifestEntry {
  url: string;
  bytes: number;
  sha256: string;
  license: ModelLicense;
}

export interface ModelManifest {
  version: string;
  models: Record<string, ModelManifestEntry>;
}

export interface ModelCacheEntryStatus {
  modelId: string;
  cached: boolean;
  bytes: number;
  expectedBytes: number;
  sha256: string | null;
  cachedAt: string | null;
  url: string;
  license: ModelLicense;
}

export interface ModelCacheSummary {
  cacheAvailable: boolean;
  entries: Record<string, ModelCacheEntryStatus>;
  cachedCount: number;
  totalCount: number;
  cachedBytes: number;
  totalBytes: number;
}

export interface ModelDownloadProgress {
  modelId: string;
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  fromCache?: boolean;
}

export interface LoadedModelTelemetry {
  modelId: string;
  cached: boolean;
  backend: ExecutionBackend;
}

export interface ImageAnalysisResult {
  scanResult: ScanResult;
  inferenceMs: number;
  modelLoadMs: number;
  modelsLoaded: LoadedModelTelemetry[];
}

export interface VideoScanResult {
  scanResult: ScanResult;
  decodedFrames: number;
  sampledFrames: number;
  sampleFps: number;
  scanMs: number;
  modelLoadMs: number;
  modelsLoaded: LoadedModelTelemetry[];
}

export interface LoadedMediaFile {
  id: string;
  file: File;
  kind: MediaKind;
  name: string;
  sizeBytes: number;
  mimeType: string;
  objectUrl: string;
  width: number | null;
  height: number | null;
  durationSec: number | null;
}

export interface CodecCandidate {
  codec: string;
  container: 'mp4' | 'webm';
  label: string;
}

export interface CodecProbeResult {
  candidate: CodecCandidate;
  supported: boolean;
}

export interface BrowserCapabilities {
  webgpu: boolean;
  webgpuAdapterInfo: string | null;
  wasm: boolean;
  wasmSimd: boolean;
  crossOriginIsolated: boolean;
  sharedArrayBuffer: boolean;
  videoDecoder: boolean;
  videoEncoder: boolean;
  selectedVideoCodec: CodecCandidate | null;
  probedCodecs: CodecProbeResult[];
  offscreenCanvas: boolean;
  webgl2: boolean;
  requestVideoFrameCallback: boolean;
  fileSystemAccess: boolean;
  cacheApi: boolean;
  serviceWorkerApi: boolean;
  hardwareConcurrency: number | null;
  deviceMemoryGb: number | null;
  isMobileOrLowRam: boolean;
  recommendedBackend: ExecutionBackend;
  videoSupported: boolean;
  imageSupported: boolean;
}

export interface SessionConfig {
  preset: PresetMode;
  tier: QualityTier;
  strictness: StrictnessLevel;
  blurStyle: BlurStyle;
  muteAudio: boolean;
  autoConvert: boolean;
  downscale720p: boolean;
}

export interface PwaState {
  isOnline: boolean;
  swRegistered: boolean;
  offlineReady: boolean;
  needRefresh: boolean;
  canInstall: boolean;
  isInstalled: boolean;
  promptInstall: () => Promise<boolean>;
  updateServiceWorker: (reloadPage?: boolean) => Promise<void>;
}
