import { describe, expect, it } from 'vitest';
import { bucketRealtimeRatio } from '../src/analytics/telemetry';
import type { WorkerProgressEvent } from '../src/types/pipeline';
import {
  DISK_STREAMING_THRESHOLD_BYTES,
  buildExportFilename,
  computeExportDimensions,
  computeTargetVideoBitrate,
  estimateExportBytes,
  resolveAvcLevelHex,
  resolveVp9CodecCandidates,
  selectVideoDecoderConfig,
  selectVideoEncoderConfig,
  shouldRecommendDiskStreaming,
} from '../src/video/exportHelpers';
import { createMonotonicProgressForwarder } from '../src/video/videoClient';

describe('computeExportDimensions', () => {
  it('keeps even dimensions unchanged when no downscale cap is active', () => {
    expect(computeExportDimensions(1920, 1080, null)).toEqual({
      width: 1920,
      height: 1080,
      downscaled: false,
      adjustedOddDimensions: false,
    });
  });

  it('floors odd source dimensions by 1px for H.264 even-parity compatibility', () => {
    expect(computeExportDimensions(1921, 1080, null)).toEqual({
      width: 1920,
      height: 1080,
      downscaled: false,
      adjustedOddDimensions: true,
    });
    expect(computeExportDimensions(1280, 721, null)).toEqual({
      width: 1280,
      height: 720,
      downscaled: false,
      adjustedOddDimensions: true,
    });
    expect(computeExportDimensions(721, 1281, null)).toEqual({
      width: 720,
      height: 1280,
      downscaled: false,
      adjustedOddDimensions: true,
    });
  });

  it('downscales landscape, portrait, and square clips to 720p short side without upscaling', () => {
    expect(computeExportDimensions(1920, 1080, 720)).toEqual({
      width: 1280,
      height: 720,
      downscaled: true,
      adjustedOddDimensions: false,
    });
    expect(computeExportDimensions(3840, 2160, 720)).toEqual({
      width: 1280,
      height: 720,
      downscaled: true,
      adjustedOddDimensions: false,
    });
    expect(computeExportDimensions(1080, 1920, 720)).toEqual({
      width: 720,
      height: 1280,
      downscaled: true,
      adjustedOddDimensions: false,
    });
    expect(computeExportDimensions(1080, 1080, 720)).toEqual({
      width: 720,
      height: 720,
      downscaled: true,
      adjustedOddDimensions: false,
    });
    expect(computeExportDimensions(854, 480, 720)).toEqual({
      width: 854,
      height: 480,
      downscaled: false,
      adjustedOddDimensions: false,
    });
  });
});

describe('resolveAvcLevelHex & resolveVp9CodecCandidates', () => {
  it('elevates H.264 level for 1080p Baseline and 4K High profiles', () => {
    expect(resolveAvcLevelHex(1280, 720, 4_000_000, '1f')).toBe('1f');
    expect(resolveAvcLevelHex(1920, 1080, 8_000_000, '1f')).toBe('28');
    expect(resolveAvcLevelHex(3840, 2160, 25_000_000, '28')).toBe('33');
  });

  it('returns canonical vp09.00.10.08 first with level-matched fallback when needed', () => {
    const candidates = resolveVp9CodecCandidates(1920, 1080, 8_000_000);
    expect(candidates[0]).toBe('vp09.00.10.08');
    expect(candidates[1]).toBe('vp09.00.40.08');
  });
});

describe('selectVideoEncoderConfig', () => {
  it('follows ladder priority order and sets avc format for H.264 profiles', async () => {
    const seen: VideoEncoderConfig[] = [];
    const selected = await selectVideoEncoderConfig({
      width: 1920,
      height: 1080,
      bitrate: 8_000_000,
      framerate: 30,
      isConfigSupportedFn: async (cfg) => {
        seen.push(cfg);
        return {
          supported:
            cfg.codec === 'avc1.4d0028' || cfg.codec === 'vp09.00.10.08',
        };
      },
    });

    expect(seen[0].codec).toBe('avc1.640028');
    expect(seen[0].avc).toEqual({ format: 'avc' });
    expect(selected?.codec).toBe('avc1.4d0028');
    expect(selected?.container).toBe('mp4');
    expect(selected?.mediabunnyCodec).toBe('avc');
    expect(selected?.encoderConfig.avc).toEqual({ format: 'avc' });
  });

  it('elevates Baseline level for 1080p when High and Main fail', async () => {
    const selected = await selectVideoEncoderConfig({
      width: 1920,
      height: 1080,
      bitrate: 8_000_000,
      framerate: 30,
      isConfigSupportedFn: async (cfg) => ({
        supported: cfg.codec === 'avc1.420028',
      }),
    });

    expect(selected?.codec).toBe('avc1.420028');
    expect(selected?.container).toBe('mp4');
  });

  it('falls back to WebM VP9 without avc field when H.264 is unsupported', async () => {
    const selected = await selectVideoEncoderConfig({
      width: 1280,
      height: 720,
      bitrate: 4_000_000,
      framerate: 30,
      isConfigSupportedFn: async (cfg) => ({
        supported: cfg.codec === 'vp09.00.10.08',
      }),
    });

    expect(selected?.codec).toBe('vp09.00.10.08');
    expect(selected?.container).toBe('webm');
    expect(selected?.mediabunnyCodec).toBe('vp9');
    expect(selected?.encoderConfig.avc).toBeUndefined();
  });

  it('falls back to prefer-software pass when default pass rejects all candidates', async () => {
    const selected = await selectVideoEncoderConfig({
      width: 1280,
      height: 720,
      bitrate: 4_000_000,
      framerate: 30,
      isConfigSupportedFn: async (cfg) => ({
        supported:
          cfg.hardwareAcceleration === 'prefer-software' &&
          cfg.codec === 'avc1.640028',
      }),
    });

    expect(selected?.codec).toBe('avc1.640028');
    expect(selected?.encoderConfig.hardwareAcceleration).toBe('prefer-software');
    expect(selected?.encoderConfig.bitrateMode).toBeUndefined();
    expect(selected?.encoderConfig.latencyMode).toBeUndefined();
  });

  it('prefers hardware-accelerated Main profile over software-fallback High profile', async () => {
    const selected = await selectVideoEncoderConfig({
      width: 1920,
      height: 1080,
      bitrate: 8_000_000,
      framerate: 30,
      isConfigSupportedFn: async (cfg) => ({
        supported:
          (cfg.hardwareAcceleration === 'prefer-hardware' &&
            cfg.codec === 'avc1.4d0028') ||
          (cfg.hardwareAcceleration === 'no-preference' &&
            cfg.codec === 'avc1.640028'),
      }),
    });

    expect(selected?.codec).toBe('avc1.4d0028');
    expect(selected?.encoderConfig.hardwareAcceleration).toBe('prefer-hardware');
  });

  it('selects hardware-accelerated VideoDecoder first with no-preference fallback', async () => {
    const hwCfg = await selectVideoDecoderConfig(
      { codec: 'avc1.640028', codedWidth: 1920, codedHeight: 1080 },
      async (cfg) => ({
        supported: cfg.hardwareAcceleration === 'prefer-hardware',
      }),
    );
    expect(hwCfg?.hardwareAcceleration).toBe('prefer-hardware');

    const fallbackCfg = await selectVideoDecoderConfig(
      { codec: 'avc1.640028', codedWidth: 1920, codedHeight: 1080 },
      async (cfg) => ({
        supported: cfg.hardwareAcceleration === 'no-preference',
      }),
    );
    expect(fallbackCfg?.hardwareAcceleration).toBe('no-preference');
  });

  it('returns null when no codec is supported or probe throws', async () => {
    const selected = await selectVideoEncoderConfig({
      width: 1280,
      height: 720,
      bitrate: 4_000_000,
      framerate: 30,
      isConfigSupportedFn: async () => {
        throw new Error('unsupported');
      },
    });
    expect(selected).toBeNull();
  });
});

describe('bitrate, filename, streaming threshold, and telemetry helpers', () => {
  it('computes reasonable target bitrates with explicit override and source scaling', () => {
    expect(
      computeTargetVideoBitrate({
        outWidth: 1280,
        outHeight: 720,
        sourceWidth: 1280,
        sourceHeight: 720,
        fps: 30,
        explicitBitrateBps: 5_000_000,
      }),
    ).toBe(5_000_000);

    const hdDefault = computeTargetVideoBitrate({
      outWidth: 1920,
      outHeight: 1080,
      sourceWidth: 1920,
      sourceHeight: 1080,
      fps: 30,
    });
    expect(hdDefault).toBeGreaterThan(5_000_000);
    expect(hdDefault).toBeLessThan(15_000_000);

    const scaled720 = computeTargetVideoBitrate({
      outWidth: 1280,
      outHeight: 720,
      sourceWidth: 1920,
      sourceHeight: 1080,
      fps: 30,
      sourceBitrateBps: 10_000_000,
    });
    expect(scaled720).toBeLessThan(10_000_000);
    expect(scaled720).toBeGreaterThan(2_000_000);
  });

  it('sanitizes export filenames cleanly for mp4 and webm', () => {
    expect(buildExportFilename('family:trip/2026.mov', 'mp4')).toBe(
      'family_trip_2026-blurred.mp4',
    );
    expect(buildExportFilename('clip', 'webm')).toBe('clip-blurred.webm');
    expect(buildExportFilename('   ', 'mp4')).toBe('video-blurred.mp4');
  });

  it('estimates output size and flags >500 MiB exports for disk streaming', () => {
    const estSmall = estimateExportBytes({
      durationSec: 10,
      width: 1280,
      height: 720,
      fps: 30,
      sourceSizeBytes: 5_000_000,
    });
    expect(estSmall).toBeGreaterThan(1_000_000);
    expect(
      shouldRecommendDiskStreaming({
        sourceSizeBytes: 5_000_000,
        estimatedOutputBytes: estSmall,
      }),
    ).toBe(false);

    expect(
      shouldRecommendDiskStreaming({
        sourceSizeBytes: DISK_STREAMING_THRESHOLD_BYTES + 1,
        estimatedOutputBytes: 10_000_000,
      }),
    ).toBe(true);

    expect(
      shouldRecommendDiskStreaming({
        sourceSizeBytes: 10_000_000,
        estimatedOutputBytes: DISK_STREAMING_THRESHOLD_BYTES + 1,
      }),
    ).toBe(true);
  });

  it('buckets realtime export speed ratios accurately', () => {
    expect(bucketRealtimeRatio(10, 40_000)).toBe('<0.5x');
    expect(bucketRealtimeRatio(10, 15_000)).toBe('0.5x-1x');
    expect(bucketRealtimeRatio(10, 7_000)).toBe('1x-2x');
    expect(bucketRealtimeRatio(10, 3_000)).toBe('>2x');
    expect(bucketRealtimeRatio(0, 1000)).toBe('<0.5x');
  });
});

describe('createMonotonicProgressForwarder', () => {
  it('keeps progress monotonic within a phase, allows equal-percent updates, resets on downloading -> scanning, and drops late downloading events', () => {
    const received: WorkerProgressEvent[] = [];
    const forward = createMonotonicProgressForwarder((ev) => received.push(ev));

    forward({ phase: 'downloading', percent: 10, detail: 'Downloading…' });
    forward({ phase: 'downloading', percent: 5, detail: 'Stale lower percent' });
    forward({ phase: 'downloading', percent: 10, detail: 'Updated detail' });
    forward({ phase: 'downloading', percent: 100, detail: 'Initializing tools…' });

    // Valid transition resets phase maximum cleanly
    forward({ phase: 'scanning', percent: 0, detail: 'Scanning video…' });
    // Late downloading event after scanning started must be ignored
    forward({ phase: 'downloading', percent: 95, detail: 'Late download' });
    forward({ phase: 'scanning', percent: 40, etaSec: 5, detail: 'Scanning video…' });
    forward({ phase: 'scanning', percent: 35, detail: 'Backward dip' });
    forward({ phase: 'scanning', percent: 40, etaSec: 4, detail: 'Scanning video…' });

    expect(received).toEqual([
      { phase: 'downloading', percent: 10, detail: 'Downloading…' },
      { phase: 'downloading', percent: 10, detail: 'Updated detail' },
      { phase: 'downloading', percent: 100, detail: 'Initializing tools…' },
      { phase: 'scanning', percent: 0, detail: 'Scanning video…' },
      { phase: 'scanning', percent: 40, etaSec: 5, detail: 'Scanning video…' },
      { phase: 'scanning', percent: 40, etaSec: 4, detail: 'Scanning video…' },
    ]);
  });
});
