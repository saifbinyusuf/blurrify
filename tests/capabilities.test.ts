import { describe, expect, it } from 'vitest';
import {
  VIDEO_CODEC_LADDER,
  detectMobileOrLowRam,
  needsEvenDimensionAdjustment,
  probeVideoEncoderCodec,
  selectPreferredBackend,
  shouldRecommend720pGuardrail,
} from '../src/lib/capabilities';

describe('selectPreferredBackend', () => {
  it('prefers webgpu whenever available', () => {
    expect(
      selectPreferredBackend({
        hasWebGpu: true,
        crossOriginIsolated: false,
        hasSharedArrayBuffer: false,
      }),
    ).toBe('webgpu');
  });

  it('selects wasm_mt when crossOriginIsolated and SharedArrayBuffer are enabled', () => {
    expect(
      selectPreferredBackend({
        hasWebGpu: false,
        crossOriginIsolated: true,
        hasSharedArrayBuffer: true,
      }),
    ).toBe('wasm_mt');
  });

  it('falls back to wasm_st when WebGPU and cross-origin isolation are unavailable', () => {
    expect(
      selectPreferredBackend({
        hasWebGpu: false,
        crossOriginIsolated: false,
        hasSharedArrayBuffer: true,
      }),
    ).toBe('wasm_st');
  });
});

describe('probeVideoEncoderCodec', () => {
  it('selects the first supported H.264 codec in ladder order', async () => {
    const result = await probeVideoEncoderCodec(async (cfg) => ({
      supported: cfg.codec === 'avc1.4d0028' || cfg.codec === 'vp09.00.10.08',
    }));
    expect(result.selected?.codec).toBe('avc1.4d0028');
    expect(result.selected?.container).toBe('mp4');
    expect(result.probed).toHaveLength(VIDEO_CODEC_LADDER.length);
  });

  it('falls back to VP9 WebM when H.264 profiles are unavailable', async () => {
    const result = await probeVideoEncoderCodec(async (cfg) => ({
      supported: cfg.codec === 'vp09.00.10.08',
    }));
    expect(result.selected?.codec).toBe('vp09.00.10.08');
    expect(result.selected?.container).toBe('webm');
  });

  it('returns null selected codec when all ladder candidates fail or throw', async () => {
    const result = await probeVideoEncoderCodec(async () => {
      throw new Error('unsupported');
    });
    expect(result.selected).toBeNull();
    expect(result.probed.every((p) => !p.supported)).toBe(true);
  });
});

describe('dimension and mobile guardrails', () => {
  it('detects odd video dimensions for H.264 parity', () => {
    expect(needsEvenDimensionAdjustment(1920, 1080)).toBe(false);
    expect(needsEvenDimensionAdjustment(1921, 1080)).toBe(true);
    expect(needsEvenDimensionAdjustment(1280, 721)).toBe(true);
  });

  it('detects mobile or low-RAM devices', () => {
    expect(
      detectMobileOrLowRam({
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)',
        deviceMemoryGb: 8,
        maxTouchPoints: 5,
        viewportWidth: 390,
      }),
    ).toBe(true);
    expect(
      detectMobileOrLowRam({
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
        deviceMemoryGb: 4,
        maxTouchPoints: 0,
        viewportWidth: 1440,
      }),
    ).toBe(true);
    expect(
      detectMobileOrLowRam({
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
        deviceMemoryGb: 16,
        maxTouchPoints: 0,
        viewportWidth: 1440,
      }),
    ).toBe(false);
  });

  it('recommends 720p guardrail only for mobile/low-RAM devices with >1080p or >5min clips', () => {
    expect(
      shouldRecommend720pGuardrail({
        width: 3840,
        height: 2160,
        durationSec: 30,
        isMobileOrLowRam: true,
      }),
    ).toBe(true);
    expect(
      shouldRecommend720pGuardrail({
        width: 1920,
        height: 1080,
        durationSec: 360,
        isMobileOrLowRam: true,
      }),
    ).toBe(true);
    expect(
      shouldRecommend720pGuardrail({
        width: 1920,
        height: 1080,
        durationSec: 60,
        isMobileOrLowRam: true,
      }),
    ).toBe(false);
    expect(
      shouldRecommend720pGuardrail({
        width: 3840,
        height: 2160,
        durationSec: 600,
        isMobileOrLowRam: false,
      }),
    ).toBe(false);
  });
});
