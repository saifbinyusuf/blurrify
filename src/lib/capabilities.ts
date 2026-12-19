import type {
  BrowserCapabilities,
  CodecCandidate,
  CodecProbeResult,
  ExecutionBackend,
} from '../types/pipeline';

export const VIDEO_CODEC_LADDER: readonly CodecCandidate[] = [
  { codec: 'avc1.640028', container: 'mp4', label: 'H.264 High Profile (MP4)' },
  { codec: 'avc1.4d0028', container: 'mp4', label: 'H.264 Main Profile (MP4)' },
  { codec: 'avc1.42001f', container: 'mp4', label: 'H.264 Baseline Profile (MP4)' },
  { codec: 'vp09.00.10.08', container: 'webm', label: 'VP9 Profile 0 (WebM fallback)' },
];

// Minimal valid WASM module containing a v128.const SIMD instruction
const WASM_SIMD_PROBE_BYTES = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x05, 0x01, 0x60, 0x00,
  0x01, 0x7b, 0x03, 0x02, 0x01, 0x00, 0x0a, 0x16, 0x01, 0x14, 0x00, 0xfd, 0x0c,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x0b,
]);

export function probeWasmSimd(): boolean {
  try {
    return (
      typeof WebAssembly === 'object' &&
      typeof WebAssembly.validate === 'function' &&
      WebAssembly.validate(WASM_SIMD_PROBE_BYTES)
    );
  } catch {
    return false;
  }
}

export function selectPreferredBackend(input: {
  hasWebGpu: boolean;
  crossOriginIsolated: boolean;
  hasSharedArrayBuffer: boolean;
}): ExecutionBackend {
  if (input.hasWebGpu) return 'webgpu';
  if (input.crossOriginIsolated && input.hasSharedArrayBuffer) return 'wasm_mt';
  return 'wasm_st';
}

export function needsEvenDimensionAdjustment(width: number, height: number): boolean {
  if (!Number.isFinite(width) || !Number.isFinite(height)) return false;
  return width % 2 !== 0 || height % 2 !== 0;
}

export function detectMobileOrLowRam(input?: {
  userAgent?: string;
  deviceMemoryGb?: number | null;
  maxTouchPoints?: number;
  viewportWidth?: number;
}): boolean {
  const ua =
    input?.userAgent ??
    (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const deviceMemory =
    input?.deviceMemoryGb !== undefined
      ? input.deviceMemoryGb
      : typeof navigator !== 'undefined' && 'deviceMemory' in navigator
        ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? null
        : null;
  const maxTouchPoints =
    input?.maxTouchPoints ??
    (typeof navigator !== 'undefined' ? navigator.maxTouchPoints ?? 0 : 0);
  const viewportWidth =
    input?.viewportWidth ??
    (typeof window !== 'undefined' ? window.innerWidth : 1280);

  if (deviceMemory !== null && deviceMemory <= 4) return true;
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
  if (maxTouchPoints > 1 && viewportWidth <= 900) return true;
  return false;
}

export function shouldRecommend720pGuardrail(input: {
  width: number | null;
  height: number | null;
  durationSec: number | null;
  isMobileOrLowRam: boolean;
}): boolean {
  if (!input.isMobileOrLowRam) return false;
  const exceeds1080p =
    (input.width !== null && input.width > 1920) ||
    (input.height !== null && input.height > 1080);
  const exceeds5Min = input.durationSec !== null && input.durationSec > 300;
  return exceeds1080p || exceeds5Min;
}

type VideoEncoderIsConfigSupported = (
  config: VideoEncoderConfig,
) => Promise<{ supported?: boolean }>;

export async function probeVideoEncoderCodec(
  isConfigSupportedFn?: VideoEncoderIsConfigSupported,
): Promise<{
  selected: CodecCandidate | null;
  probed: CodecProbeResult[];
}> {
  const fn: VideoEncoderIsConfigSupported | undefined =
    isConfigSupportedFn ??
    (typeof VideoEncoder !== 'undefined' &&
    typeof VideoEncoder.isConfigSupported === 'function'
      ? (cfg) => VideoEncoder.isConfigSupported(cfg)
      : undefined);

  if (!fn) {
    return {
      selected: null,
      probed: VIDEO_CODEC_LADDER.map((candidate) => ({ candidate, supported: false })),
    };
  }

  const probed: CodecProbeResult[] = [];
  let selected: CodecCandidate | null = null;

  for (const candidate of VIDEO_CODEC_LADDER) {
    let supported: boolean;
    try {
      const result = await fn({
        codec: candidate.codec,
        width: 1280,
        height: 720,
        bitrate: 2_500_000,
        framerate: 30,
      });
      supported = Boolean(result.supported);
    } catch {
      supported = false;
    }
    probed.push({ candidate, supported });
    if (supported && !selected) {
      selected = candidate;
    }
  }

  return { selected, probed };
}

function probeWebGL2(): boolean {
  try {
    if (typeof OffscreenCanvas !== 'undefined') {
      const off = new OffscreenCanvas(16, 16);
      if (off.getContext('webgl2')) return true;
    }
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      return Boolean(canvas.getContext('webgl2'));
    }
  } catch {
    return false;
  }
  return false;
}

async function probeWebGpu(): Promise<{ available: boolean; info: string | null }> {
  try {
    if (typeof navigator === 'undefined' || !('gpu' in navigator)) {
      return { available: false, info: null };
    }
    const gpu = (navigator as Navigator & { gpu?: GPU }).gpu;
    if (!gpu || typeof gpu.requestAdapter !== 'function') {
      return { available: false, info: null };
    }
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) {
      return { available: false, info: null };
    }
    const infoObj = adapter.info;
    const parts = [infoObj?.vendor, infoObj?.architecture, infoObj?.description]
      .filter((v): v is string => Boolean(v && v.trim()))
      .slice(0, 2);
    return {
      available: true,
      info: parts.length > 0 ? parts.join(' · ') : 'Adapter available',
    };
  } catch {
    return { available: false, info: null };
  }
}

export async function detectBrowserCapabilities(): Promise<BrowserCapabilities> {
  const wasm = typeof WebAssembly === 'object';
  const wasmSimd = probeWasmSimd();
  const crossOriginIsolated =
    typeof self !== 'undefined' && Boolean(self.crossOriginIsolated);
  const sharedArrayBuffer = typeof SharedArrayBuffer !== 'undefined';
  const videoDecoder = typeof VideoDecoder !== 'undefined';
  const videoEncoder = typeof VideoEncoder !== 'undefined';
  const offscreenCanvas = typeof OffscreenCanvas !== 'undefined';
  const webgl2 = probeWebGL2();
  const requestVideoFrameCallback =
    typeof HTMLVideoElement !== 'undefined' &&
    'requestVideoFrameCallback' in HTMLVideoElement.prototype;
  const fileSystemAccess =
    typeof window !== 'undefined' && 'showSaveFilePicker' in window;
  const cacheApi = typeof caches !== 'undefined';
  const serviceWorkerApi =
    typeof navigator !== 'undefined' && 'serviceWorker' in navigator;

  const hardwareConcurrency =
    typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number'
      ? navigator.hardwareConcurrency
      : null;
  const deviceMemoryGb =
    typeof navigator !== 'undefined' &&
    'deviceMemory' in navigator &&
    typeof (navigator as Navigator & { deviceMemory?: number }).deviceMemory === 'number'
      ? ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? null)
      : null;

  const [gpuProbe, codecProbe] = await Promise.all([
    probeWebGpu(),
    videoEncoder
      ? probeVideoEncoderCodec()
      : Promise.resolve({
          selected: null,
          probed: VIDEO_CODEC_LADDER.map((candidate) => ({
            candidate,
            supported: false,
          })),
        }),
  ]);

  const recommendedBackend = selectPreferredBackend({
    hasWebGpu: gpuProbe.available,
    crossOriginIsolated,
    hasSharedArrayBuffer: sharedArrayBuffer,
  });

  const videoSupported =
    videoDecoder && videoEncoder && codecProbe.selected !== null;
  const imageSupported =
    wasm && (webgl2 || typeof document !== 'undefined');

  return {
    webgpu: gpuProbe.available,
    webgpuAdapterInfo: gpuProbe.info,
    wasm,
    wasmSimd,
    crossOriginIsolated,
    sharedArrayBuffer,
    videoDecoder,
    videoEncoder,
    selectedVideoCodec: codecProbe.selected,
    probedCodecs: codecProbe.probed,
    offscreenCanvas,
    webgl2,
    requestVideoFrameCallback,
    fileSystemAccess,
    cacheApi,
    serviceWorkerApi,
    hardwareConcurrency,
    deviceMemoryGb,
    isMobileOrLowRam: detectMobileOrLowRam({ deviceMemoryGb }),
    recommendedBackend,
    videoSupported,
    imageSupported,
  };
}
