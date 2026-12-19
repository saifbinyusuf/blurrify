import { describe, expect, it } from 'vitest';
import {
  PreparedTrackIndex,
  resolveBlurRegionsForFrame,
} from '../src/render/filterTracks';
import {
  buildVideoExportOptions,
  computeTimelineDetectionDensity,
  createDefaultBlurRenderConfig,
  findBracketingKeyframes,
  interpolateBbox,
  interpolateCompactMask,
  interpolateTrackKeyframe,
} from '../src/render/maskInterpolator';
import type {
  BlurRenderConfig,
  CompactMask,
  DetectionKeyframe,
  PersonTrack,
  ScanResult,
  SessionConfig,
} from '../src/types/pipeline';

function makeMask(width: number, height: number, fillValue: number): CompactMask {
  const alphaData = new Uint8Array(width * height);
  alphaData.fill(fillValue);
  return { width, height, alphaData };
}

describe('findBracketingKeyframes', () => {
  const kfs: DetectionKeyframe[] = [
    { timestampSec: 1.0, bbox: [0.1, 0.1, 0.2, 0.4], confidence: 0.8 },
    { timestampSec: 2.0, bbox: [0.3, 0.1, 0.2, 0.4], confidence: 0.9 },
    { timestampSec: 2.0, bbox: [0.32, 0.1, 0.2, 0.4], confidence: 0.92 },
    { timestampSec: 4.0, bbox: [0.5, 0.2, 0.2, 0.4], confidence: 0.7 },
  ];

  it('handles empty, single, before-start, and after-end timestamps', () => {
    expect(findBracketingKeyframes([], 1.0)).toBeNull();

    const single = findBracketingKeyframes([kfs[0]], 9.0);
    expect(single).toEqual({ prev: kfs[0], next: kfs[0], alpha: 0 });

    const before = findBracketingKeyframes(kfs, 0.2);
    expect(before?.prev).toBe(kfs[0]);
    expect(before?.next).toBe(kfs[0]);
    expect(before?.alpha).toBe(0);

    const after = findBracketingKeyframes(kfs, 10.0);
    expect(after?.prev).toBe(kfs[3]);
    expect(after?.next).toBe(kfs[3]);
    expect(after?.alpha).toBe(0);
  });

  it('finds exact hits, interior interpolation alpha, and duplicate timestamps safely', () => {
    const mid = findBracketingKeyframes(kfs, 1.25);
    expect(mid?.prev).toBe(kfs[0]);
    expect(mid?.next).toBe(kfs[1]);
    expect(mid?.alpha).toBeCloseTo(0.25, 5);

    const exact = findBracketingKeyframes(kfs, 2.0);
    expect(exact).not.toBeNull();
    expect(exact!.prev.timestampSec).toBe(2.0);
    expect(Number.isFinite(exact!.alpha)).toBe(true);

    const secondHalf = findBracketingKeyframes(kfs, 3.0);
    expect(secondHalf?.prev).toBe(kfs[2]);
    expect(secondHalf?.next).toBe(kfs[3]);
    expect(secondHalf?.alpha).toBeCloseTo(0.5, 5);
  });
});

describe('interpolateBbox', () => {
  it('interpolates endpoints, midpoints, and clamps bounds safely into [0, 1]', () => {
    const a: [number, number, number, number] = [0.1, 0.2, 0.2, 0.4];
    const b: [number, number, number, number] = [0.5, 0.4, 0.4, 0.2];

    expect(interpolateBbox(a, b, 0)).toEqual(a);
    expect(interpolateBbox(a, b, 1)).toEqual(b);

    const mid = interpolateBbox(a, b, 0.5);
    expect(mid[0]).toBeCloseTo(0.3, 5);
    expect(mid[1]).toBeCloseTo(0.3, 5);
    expect(mid[2]).toBeCloseTo(0.3, 5);
    expect(mid[3]).toBeCloseTo(0.3, 5);

    const clamped = interpolateBbox(
      [0.8, 0.8, 0.5, 0.5],
      [0.9, 0.9, 0.5, 0.5],
      0.5,
    );
    expect(clamped[0]).toBeCloseTo(0.85, 5);
    expect(clamped[2]).toBeCloseTo(0.15, 5);
    expect(clamped[1]).toBeCloseTo(0.85, 5);
    expect(clamped[3]).toBeCloseTo(0.15, 5);
  });
});

describe('interpolateCompactMask', () => {
  it('handles missing masks, endpoints, and same-size linear blending', () => {
    expect(interpolateCompactMask(undefined, undefined, 0.5)).toBeUndefined();

    const mA = makeMask(4, 4, 0);
    const mB = makeMask(4, 4, 200);
    expect(interpolateCompactMask(mA, undefined, 0.5)).toBe(mA);
    expect(interpolateCompactMask(undefined, mB, 0.5)).toBe(mB);
    expect(interpolateCompactMask(mA, mB, 0)).toBe(mA);
    expect(interpolateCompactMask(mA, mB, 1)).toBe(mB);

    const blended = interpolateCompactMask(mA, mB, 0.25);
    expect(blended?.width).toBe(4);
    expect(blended?.height).toBe(4);
    expect(blended?.alphaData[0]).toBe(50);
  });

  it('bilinearly resamples and blends masks with different dimensions', () => {
    const mA = makeMask(2, 2, 100);
    const mB = makeMask(6, 6, 200);
    const blended = interpolateCompactMask(mA, mB, 0.5);
    expect(blended?.width).toBe(4);
    expect(blended?.height).toBe(4);
    expect(blended?.alphaData.length).toBe(16);
    for (const val of blended!.alphaData) {
      expect(val).toBe(150);
    }
  });

  it('applies anti-ghosting union envelope and motionBoostPx when subject moves fast', () => {
    const mA = makeMask(4, 4, 255);
    const mB = makeMask(4, 4, 0);
    const staticBlend = interpolateCompactMask(mA, mB, 0.5, 0);
    const movingBlend = interpolateCompactMask(mA, mB, 0.5, 0.08);
    expect(staticBlend!.alphaData[0]).toBe(128);
    expect(movingBlend!.alphaData[0]).toBeGreaterThan(220);

    const fastTrack: PersonTrack = {
      trackId: 'fast-1',
      kind: 'person',
      consensusGender: 'female',
      genderConfidence: 0.95,
      startSec: 0,
      endSec: 0.5,
      override: 'auto',
      keyframes: [
        { timestampSec: 0, bbox: [0.1, 0.2, 0.2, 0.5], confidence: 0.9, mask: mA },
        { timestampSec: 0.5, bbox: [0.22, 0.2, 0.2, 0.5], confidence: 0.9, mask: mB },
      ],
    };
    const mid = interpolateTrackKeyframe(fastTrack, 0.25);
    expect(mid?.motionBoostPx).toBeGreaterThan(0);
    expect(mid?.mask?.alphaData[0]).toBeGreaterThan(220);
  });
});

describe('interpolateTrackKeyframe and resolveBlurRegionsForFrame', () => {
  const track: PersonTrack = {
    trackId: 'person-1',
    kind: 'person',
    consensusGender: 'female',
    genderConfidence: 0.94,
    startSec: 1.0,
    endSec: 2.0,
    override: 'auto',
    keyframes: [
      {
        timestampSec: 1.0,
        bbox: [0.1, 0.2, 0.2, 0.5],
        confidence: 0.9,
        mask: makeMask(4, 4, 80),
        regionLabel: 'LABEL_A',
      },
      {
        timestampSec: 1.5,
        bbox: [0.2, 0.2, 0.2, 0.5],
        confidence: 0.2, // brief ByteTrack stage-2 dip
        mask: makeMask(4, 4, 160),
        regionLabel: 'LABEL_B',
      },
      {
        timestampSec: 2.0,
        bbox: [0.3, 0.2, 0.2, 0.5],
        confidence: 0.85,
        mask: makeMask(4, 4, 240),
        regionLabel: 'LABEL_C',
      },
    ],
  };

  const renderConfig: BlurRenderConfig = {
    style: 'gaussian',
    intensity: 75,
    maskPaddingPx: 8,
    temporalPaddingSec: 0.3,
    strictness: 'balanced',
    confidenceThreshold: 0.4,
    blurFemaleFaceInNsfwMode: false,
  };

  it('interpolates bbox, mask (motion-safe envelope), confidence, and nearest regionLabel mid-interval', () => {
    const kf = interpolateTrackKeyframe(track, 1.25);
    expect(kf).not.toBeNull();
    expect(kf!.bbox[0]).toBeCloseTo(0.15, 5);
    expect(kf!.confidence).toBeCloseTo(0.55, 5);
    // bbox shifts 0.10 (> 0.012 threshold), so anti-ghosting envelope keeps max(80, 160)=160 opaque
    expect(kf!.mask?.alphaData[0]).toBe(160);
    expect(kf!.motionBoostPx).toBe(16);
    expect(kf!.regionLabel).toBe('LABEL_B');
  });

  it('keeps video track blurred across brief single-frame confidence dips and clamps at scene cuts', () => {
    const scan: ScanResult = {
      mediaId: 'vid-1',
      durationSec: 5.0,
      width: 1280,
      height: 720,
      fps: 30,
      preset: 'women',
      tier: 'standard',
      backend: 'webgpu',
      sceneCutTimestampsSec: [2.2],
      tracks: [track],
    };

    // At 1.5s, raw confidence is 0.2 (< threshold 0.4), but peak track confidence is 0.9
    const dipRegions = resolveBlurRegionsForFrame(scan, renderConfig, 1.5);
    expect(dipRegions).toHaveLength(1);
    expect(dipRegions[0].bbox[0]).toBeCloseTo(0.2, 5);
    expect(dipRegions[0].confidence).toBeCloseTo(0.2, 5);

    // At 1.25s, bbox and mask are interpolated with anti-ghosting envelope during motion
    const midRegions = resolveBlurRegionsForFrame(scan, renderConfig, 1.25);
    expect(midRegions).toHaveLength(1);
    expect(midRegions[0].bbox[0]).toBeCloseTo(0.15, 5);
    expect(midRegions[0].mask?.alphaData[0]).toBe(160);
    expect(midRegions[0].motionBoostPx).toBe(16);

    // Scene cut at 2.2s prevents forward pad bleeding from shot 1
    expect(resolveBlurRegionsForFrame(scan, renderConfig, 2.19)).toHaveLength(1);
    expect(resolveBlurRegionsForFrame(scan, renderConfig, 2.2)).toHaveLength(0);

    // PreparedTrackIndex matches monotonic & random seeks and defers mask blending to GPU cleanly
    const index = new PreparedTrackIndex(scan, renderConfig);
    expect(index.activeTrackCount).toBe(1);
    const gpuMid = index.resolveForTimestamp(1.25, { deferMaskBlendToGpu: true });
    expect(gpuMid).toHaveLength(1);
    expect(gpuMid[0].mask).toBeUndefined();
    expect(gpuMid[0].gpuMaskBlend).toBeDefined();
    expect(gpuMid[0].gpuMaskBlend!.alpha).toBeCloseTo(0.5, 5);
    expect(gpuMid[0].gpuMaskBlend!.prevMask).toBe(track.keyframes[0].mask);
    expect(gpuMid[0].gpuMaskBlend!.nextMask).toBe(track.keyframes[1].mask);
    // Random backward seek resets sweep cursor cleanly
    const seekBack = index.resolveForTimestamp(1.0, { deferMaskBlendToGpu: true });
    expect(seekBack).toHaveLength(1);
    expect(seekBack[0].mask).toBe(track.keyframes[0].mask);
  });
});

describe('computeTimelineDetectionDensity', () => {
  it('computes blurred vs unblurred counts across strictness, padding, overrides, and cuts', () => {
    const femaleTrack: PersonTrack = {
      trackId: 'person-1',
      kind: 'person',
      consensusGender: 'female',
      genderConfidence: 0.9,
      startSec: 1.0,
      endSec: 2.0,
      override: 'auto',
      keyframes: [
        { timestampSec: 1.0, bbox: [0.1, 0.1, 0.2, 0.5], confidence: 0.85 },
        { timestampSec: 2.0, bbox: [0.12, 0.1, 0.2, 0.5], confidence: 0.85 },
      ],
    };
    const unknownTrack: PersonTrack = {
      trackId: 'person-2',
      kind: 'person',
      consensusGender: 'unknown',
      genderConfidence: 0,
      startSec: 1.0,
      endSec: 2.0,
      override: 'auto',
      keyframes: [
        { timestampSec: 1.0, bbox: [0.5, 0.1, 0.2, 0.5], confidence: 0.85 },
        { timestampSec: 2.0, bbox: [0.52, 0.1, 0.2, 0.5], confidence: 0.85 },
      ],
    };

    const scan: ScanResult = {
      mediaId: 'v-dens',
      durationSec: 10,
      width: 1280,
      height: 720,
      fps: 30,
      preset: 'women',
      tier: 'standard',
      backend: 'webgpu',
      sceneCutTimestampsSec: [2.2],
      tracks: [femaleTrack, unknownTrack],
    };

    const balancedCfg: BlurRenderConfig = {
      style: 'gaussian',
      intensity: 75,
      maskPaddingPx: 8,
      temporalPaddingSec: 0.5,
      strictness: 'balanced',
      confidenceThreshold: 0.35,
      blurFemaleFaceInNsfwMode: false,
    };

    const balanced = computeTimelineDetectionDensity(scan, balancedCfg, 10);
    expect(balanced.buckets[1].totalCount).toBe(2);
    expect(balanced.buckets[1].blurredCount).toBe(1);
    // Clamped at scene cut 2.2s -> bucket 2 ([2, 3)) still sees it, bucket 3 ([3, 4)) does not
    expect(balanced.buckets[2].totalCount).toBe(2);
    expect(balanced.buckets[3].totalCount).toBe(0);

    // Strict mode blurs unknown track too
    const strict = computeTimelineDetectionDensity(
      scan,
      { ...balancedCfg, strictness: 'strict' },
      10,
    );
    expect(strict.buckets[1].blurredCount).toBe(2);

    // Manual override updates density immediately
    const overriddenScan: ScanResult = {
      ...scan,
      tracks: [
        { ...femaleTrack, override: 'force_unblur' },
        { ...unknownTrack, override: 'force_blur' },
      ],
    };
    const overridden = computeTimelineDetectionDensity(overriddenScan, balancedCfg, 10);
    expect(overridden.buckets[1].blurredCount).toBe(1);
  });
});

describe('session config render/export helpers', () => {
  it('builds default BlurRenderConfig and ExportOptions cleanly', () => {
    const session: SessionConfig = {
      preset: 'all_faces',
      tier: 'standard',
      strictness: 'strict',
      blurStyle: 'pixelate',
      muteAudio: true,
      autoConvert: true,
      downscale720p: true,
    };

    const renderCfg = createDefaultBlurRenderConfig(session);
    expect(renderCfg.style).toBe('pixelate');
    expect(renderCfg.strictness).toBe('strict');
    expect(renderCfg.confidenceThreshold).toBe(0.5);
    expect(renderCfg.temporalPaddingSec).toBe(0.3);

    const exportOpts = buildVideoExportOptions(renderCfg, session);
    expect(exportOpts.muteAudio).toBe(true);
    expect(exportOpts.maxHeight).toBe(720);
    expect(exportOpts.renderConfig.style).toBe('pixelate');
    expect(exportOpts.renderConfig).not.toBe(renderCfg);
  });
});
