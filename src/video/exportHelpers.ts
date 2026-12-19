import { VIDEO_CODEC_LADDER } from '../lib/capabilities';

export const DISK_STREAMING_THRESHOLD_BYTES = 500 * 1024 * 1024;

export interface ExportDimensions {
  width: number;
  height: number;
  downscaled: boolean;
  adjustedOddDimensions: boolean;
}

export interface TargetVideoBitrateParams {
  outWidth: number;
  outHeight: number;
  sourceWidth: number;
  sourceHeight: number;
  fps: number;
  sourceBitrateBps?: number | null;
  explicitBitrateBps?: number;
}

export interface SelectedVideoEncoder {
  codec: string;
  container: 'mp4' | 'webm';
  label: string;
  mediabunnyCodec: 'avc' | 'vp9';
  encoderConfig: VideoEncoderConfig;
}

export type VideoEncoderSupportCheck = (
  config: VideoEncoderConfig,
) => Promise<{ supported?: boolean }>;

interface SaveFilePickerType {
  description?: string;
  accept: Record<string, string[]>;
}

interface SaveFilePickerOptions {
  suggestedName?: string;
  types?: SaveFilePickerType[];
}

interface WindowWithSaveFilePicker {
  showSaveFilePicker?: (
    options?: SaveFilePickerOptions,
  ) => Promise<FileSystemFileHandle>;
}

const AVC_LEVEL_TABLE: readonly {
  level: number;
  maxMacroblocks: number;
  maxBitrate: number;
}[] = [
  { level: 0x1f, maxMacroblocks: 3600, maxBitrate: 14_000_000 },
  { level: 0x20, maxMacroblocks: 5120, maxBitrate: 20_000_000 },
  { level: 0x28, maxMacroblocks: 8192, maxBitrate: 20_000_000 },
  { level: 0x29, maxMacroblocks: 8192, maxBitrate: 50_000_000 },
  { level: 0x2a, maxMacroblocks: 8704, maxBitrate: 50_000_000 },
  { level: 0x32, maxMacroblocks: 22080, maxBitrate: 135_000_000 },
  { level: 0x33, maxMacroblocks: 36864, maxBitrate: 240_000_000 },
  { level: 0x34, maxMacroblocks: 36864, maxBitrate: 240_000_000 },
  { level: 0x3c, maxMacroblocks: 139264, maxBitrate: 240_000_000 },
  { level: 0x3d, maxMacroblocks: 139264, maxBitrate: 480_000_000 },
  { level: 0x3e, maxMacroblocks: 139264, maxBitrate: 800_000_000 },
];

const VP9_LEVEL_TABLE: readonly {
  levelStr: string;
  maxPictureSize: number;
  maxBitrate: number;
}[] = [
  { levelStr: '31', maxPictureSize: 983_040, maxBitrate: 12_000_000 },
  { levelStr: '40', maxPictureSize: 2_228_224, maxBitrate: 18_000_000 },
  { levelStr: '41', maxPictureSize: 2_228_224, maxBitrate: 30_000_000 },
  { levelStr: '50', maxPictureSize: 8_912_896, maxBitrate: 60_000_000 },
  { levelStr: '51', maxPictureSize: 8_912_896, maxBitrate: 120_000_000 },
  { levelStr: '60', maxPictureSize: 35_651_584, maxBitrate: 180_000_000 },
];

/**
 * Computes H.264/VP9-safe even output dimensions with optional short-side downscaling
 * (so vertical 1080x1920 clips scale to 720x1280 just like 1920x1080 -> 1280x720).
 */
export function computeExportDimensions(
  sourceWidth: number,
  sourceHeight: number,
  maxHeight?: 720 | 1080 | null,
): ExportDimensions {
  const rawW = Math.max(
    2,
    Math.round(Number.isFinite(sourceWidth) && sourceWidth > 0 ? sourceWidth : 2),
  );
  const rawH = Math.max(
    2,
    Math.round(
      Number.isFinite(sourceHeight) && sourceHeight > 0 ? sourceHeight : 2,
    ),
  );
  const rawOdd = rawW % 2 !== 0 || rawH % 2 !== 0;
  const shortSide = Math.min(rawW, rawH);

  if (maxHeight && shortSide > maxHeight) {
    const scale = maxHeight / shortSide;
    let width = Math.max(2, Math.round((rawW * scale) / 2) * 2);
    let height = Math.max(2, Math.round((rawH * scale) / 2) * 2);
    if (Math.min(width, height) > maxHeight) {
      if (width <= height) {
        width = Math.max(2, width - 2);
      } else {
        height = Math.max(2, height - 2);
      }
    }
    return {
      width,
      height,
      downscaled: true,
      adjustedOddDimensions: rawOdd,
    };
  }

  const width = Math.max(2, rawW - (rawW % 2));
  const height = Math.max(2, rawH - (rawH % 2));
  return {
    width,
    height,
    downscaled: false,
    adjustedOddDimensions: width !== rawW || height !== rawH,
  };
}

/**
 * Estimates a clean target video bitrate for WebCodecs encoding, scaling proportionally
 * from source bitrate when known and clamping to practical bounds.
 */
export function computeTargetVideoBitrate(
  params: TargetVideoBitrateParams,
): number {
  if (
    params.explicitBitrateBps !== undefined &&
    Number.isFinite(params.explicitBitrateBps) &&
    params.explicitBitrateBps > 0
  ) {
    return Math.round(
      Math.max(250_000, Math.min(80_000_000, params.explicitBitrateBps)),
    );
  }

  const clampedFps = Math.max(
    15,
    Math.min(60, Number.isFinite(params.fps) && params.fps > 0 ? params.fps : 30),
  );
  const defaultBps = Math.round(
    Math.max(
      800_000,
      Math.min(45_000_000, params.outWidth * params.outHeight * clampedFps * 0.14),
    ),
  );

  if (
    params.sourceBitrateBps !== undefined &&
    params.sourceBitrateBps !== null &&
    Number.isFinite(params.sourceBitrateBps) &&
    params.sourceBitrateBps > 150_000
  ) {
    const areaRatio = Math.max(
      0.05,
      Math.min(
        1,
        (params.outWidth * params.outHeight) /
          Math.max(1, params.sourceWidth * params.sourceHeight),
      ),
    );
    const scaledSource = params.sourceBitrateBps * Math.pow(areaRatio, 0.85);
    const minBps = Math.max(600_000, defaultBps * 0.45);
    const maxBps = Math.min(45_000_000, defaultBps * 1.6);
    return Math.round(Math.max(minBps, Math.min(maxBps, scaledSource)));
  }

  return defaultBps;
}

/**
 * Computes the minimum H.264/AVC level hex string (>= minLevelHex) that fits
 * the target dimensions and bitrate.
 */
export function resolveAvcLevelHex(
  width: number,
  height: number,
  bitrateBps: number,
  minLevelHex: string,
): string {
  const macroblocks = Math.ceil(Math.max(16, width) / 16) * Math.ceil(Math.max(16, height) / 16);
  const minLevel = Number.parseInt(minLevelHex, 16);
  const floorLevel = Number.isFinite(minLevel) ? minLevel : 0x1f;

  for (const entry of AVC_LEVEL_TABLE) {
    if (entry.level < floorLevel) continue;
    if (entry.maxMacroblocks >= macroblocks && entry.maxBitrate >= bitrateBps) {
      return entry.level.toString(16).padStart(2, '0');
    }
  }
  return '3e';
}

/**
 * Returns deduplicated VP9 Profile 0 codec strings starting with canonical
 * `vp09.00.10.08` and adding a level-matched fallback if different.
 */
export function resolveVp9CodecCandidates(
  width: number,
  height: number,
  bitrateBps: number,
): string[] {
  const pixels = Math.max(1, width) * Math.max(1, height);
  let levelStr = '60';
  for (const entry of VP9_LEVEL_TABLE) {
    if (entry.maxPictureSize >= pixels && entry.maxBitrate >= bitrateBps) {
      levelStr = entry.levelStr;
      break;
    }
  }
  const canonical = 'vp09.00.10.08';
  const matched = `vp09.00.${levelStr}.08`;
  return canonical === matched ? [canonical] : [canonical, matched];
}

function buildCodecStringsForCandidate(
  baseCodec: string,
  width: number,
  height: number,
  bitrate: number,
): string[] {
  if (baseCodec.startsWith('avc1.') && baseCodec.length === 11) {
    const prefix = baseCodec.slice(0, 9);
    const minLevelHex = baseCodec.slice(9, 11);
    const resolvedHex = resolveAvcLevelHex(width, height, bitrate, minLevelHex);
    const matched = `${prefix}${resolvedHex}`;
    if (matched === baseCodec) return [baseCodec];
    return [matched];
  }
  if (baseCodec.startsWith('vp09.')) {
    return resolveVp9CodecCandidates(width, height, bitrate);
  }
  return [baseCodec];
}

/**
 * Probes the WebCodecs VideoDecoder preferring hardware acceleration first,
 * falling back cleanly to the browser default if hardware decode is unavailable.
 */
export async function selectVideoDecoderConfig(
  baseConfig: VideoDecoderConfig,
  isConfigSupportedFn?: (
    config: VideoDecoderConfig,
  ) => Promise<{ supported?: boolean }>,
): Promise<VideoDecoderConfig | null> {
  const checkFn =
    isConfigSupportedFn ??
    (typeof VideoDecoder !== 'undefined' &&
    typeof VideoDecoder.isConfigSupported === 'function'
      ? (cfg: VideoDecoderConfig) => VideoDecoder.isConfigSupported(cfg)
      : undefined);

  if (!checkFn) return null;

  const candidates: VideoDecoderConfig[] = [
    { ...baseConfig, hardwareAcceleration: 'prefer-hardware' },
    { ...baseConfig, hardwareAcceleration: 'no-preference' },
  ];

  for (const cfg of candidates) {
    try {
      const res = await checkFn(cfg);
      if (res.supported) {
        return cfg;
      }
    } catch {
      // Try next decoder hint
    }
  }
  return null;
}

/**
 * Probes the WebCodecs VideoEncoder codec ladder in exact priority order:
 * avc1.640028 -> avc1.4d0028 -> avc1.42001f -> vp09.00.10.08.
 *
 * Uses a 3-pass hardware-first strategy (`prefer-hardware` -> `no-preference` -> `prefer-software`)
 * so a hardware-accelerated Main/Baseline profile is selected over a slow software High fallback.
 */
export async function selectVideoEncoderConfig(params: {
  width: number;
  height: number;
  bitrate: number;
  framerate: number;
  isConfigSupportedFn?: VideoEncoderSupportCheck;
}): Promise<SelectedVideoEncoder | null> {
  const checkFn: VideoEncoderSupportCheck | undefined =
    params.isConfigSupportedFn ??
    (typeof VideoEncoder !== 'undefined' &&
    typeof VideoEncoder.isConfigSupported === 'function'
      ? (cfg) => VideoEncoder.isConfigSupported(cfg)
      : undefined);

  if (!checkFn) return null;

  const passes: ReadonlyArray<'hardware' | 'default' | 'software'> = [
    'hardware',
    'default',
    'software',
  ];

  for (const pass of passes) {
    for (const candidate of VIDEO_CODEC_LADDER) {
      const codecStrings = buildCodecStringsForCandidate(
        candidate.codec,
        params.width,
        params.height,
        params.bitrate,
      );
      const isAvc = candidate.container === 'mp4';

      for (const codec of codecStrings) {
        const config: VideoEncoderConfig =
          pass === 'software'
            ? {
                codec,
                width: params.width,
                height: params.height,
                bitrate: params.bitrate,
                framerate: params.framerate,
                hardwareAcceleration: 'prefer-software',
                ...(isAvc ? { avc: { format: 'avc' as const } } : {}),
              }
            : {
                codec,
                width: params.width,
                height: params.height,
                bitrate: params.bitrate,
                framerate: params.framerate,
                bitrateMode: 'variable',
                latencyMode: 'quality',
                hardwareAcceleration:
                  pass === 'hardware' ? 'prefer-hardware' : 'no-preference',
                ...(isAvc ? { avc: { format: 'avc' as const } } : {}),
              };

        try {
          const result = await checkFn(config);
          if (result.supported) {
            return {
              codec,
              container: candidate.container,
              label: candidate.label,
              mediabunnyCodec: isAvc ? 'avc' : 'vp9',
              encoderConfig: config,
            };
          }
        } catch {
          // Try next codec candidate
        }
      }
    }
  }

  return null;
}

/**
 * Generates a safe output filename ending with `-blurred.mp4` or `-blurred.webm`.
 */
export function buildExportFilename(
  originalName: string,
  container: 'mp4' | 'webm',
): string {
  const dotIdx = originalName.lastIndexOf('.');
  const base =
    dotIdx > 0 ? originalName.slice(0, dotIdx) : originalName || 'video';
  const safeBase = base.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'video';
  return `${safeBase}-blurred.${container}`;
}

/**
 * Rough estimate of the final muxed video size in bytes for >500 MB streaming guardrails.
 */
export function estimateExportBytes(params: {
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  sourceSizeBytes: number;
  maxHeight?: 720 | 1080 | null;
}): number {
  if (!Number.isFinite(params.durationSec) || params.durationSec <= 0) {
    return Math.max(0, params.sourceSizeBytes);
  }
  const dims = computeExportDimensions(
    params.width,
    params.height,
    params.maxHeight ?? null,
  );
  const videoBps = computeTargetVideoBitrate({
    outWidth: dims.width,
    outHeight: dims.height,
    sourceWidth: params.width,
    sourceHeight: params.height,
    fps: params.fps,
  });
  const totalBytesPerSec = (videoBps + 160_000) / 8;
  return Math.max(0, Math.round(totalBytesPerSec * params.durationSec));
}

/**
 * Recommends File System Access disk streaming when source or estimated output exceeds 500 MiB.
 */
export function shouldRecommendDiskStreaming(params: {
  sourceSizeBytes: number;
  estimatedOutputBytes: number;
}): boolean {
  return (
    params.sourceSizeBytes > DISK_STREAMING_THRESHOLD_BYTES ||
    params.estimatedOutputBytes > DISK_STREAMING_THRESHOLD_BYTES
  );
}

/**
 * Opens the browser Save File Picker for direct disk streaming (returns null on cancel or unsupported).
 */
export async function openExportSaveFilePicker(
  suggestedName: string,
  container: 'mp4' | 'webm',
): Promise<FileSystemFileHandle | null> {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as WindowWithSaveFilePicker;
  if (typeof win.showSaveFilePicker !== 'function') return null;

  try {
    return await win.showSaveFilePicker({
      suggestedName,
      types: [
        {
          description: container === 'mp4' ? 'MP4 Video' : 'WebM Video',
          accept:
            container === 'mp4'
              ? { 'video/mp4': ['.mp4'] }
              : { 'video/webm': ['.webm'] },
        },
      ],
    });
  } catch (err) {
    if (
      (err instanceof DOMException && err.name === 'AbortError') ||
      (err instanceof Error && err.name === 'AbortError')
    ) {
      return null;
    }
    throw err;
  }
}
