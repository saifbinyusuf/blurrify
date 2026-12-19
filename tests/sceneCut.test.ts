import { describe, expect, it } from 'vitest';
import {
  AdaptiveFrameSampler,
  SCENE_CUT_GRID_SIZE,
  SCENE_CUT_HIST_BINS,
  SceneCutDetector,
  computeHistogramDelta,
  computeLumaMad,
  computeLuminanceGridAndHistogram,
  computeLuminanceGridAndHistogramFromStrip,
  computeMaxLocalBlockMad,
  getAdaptiveSampleFps,
} from '../src/ml/sceneCut';

function makeSolidRgba(r: number, g: number, b: number, count = 256): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(count * 4);
  for (let i = 0; i < count; i += 1) {
    const p = i * 4;
    buf[p] = r;
    buf[p + 1] = g;
    buf[p + 2] = b;
    buf[p + 3] = 255;
  }
  return buf;
}

describe('getAdaptiveSampleFps', () => {
  it('returns 5-8 fps for standard tier and 10-12 fps for high tier', () => {
    expect(getAdaptiveSampleFps('women', 'standard')).toBe(5);
    expect(getAdaptiveSampleFps('men', 'standard')).toBe(5);
    expect(getAdaptiveSampleFps('nsfw_awrah', 'standard')).toBe(6);
    expect(getAdaptiveSampleFps('all_faces', 'standard')).toBe(8);

    expect(getAdaptiveSampleFps('women', 'high')).toBe(10);
    expect(getAdaptiveSampleFps('men', 'high')).toBe(10);
    expect(getAdaptiveSampleFps('nsfw_awrah', 'high')).toBe(10);
    expect(getAdaptiveSampleFps('all_faces', 'high')).toBe(12);
  });

  it('clamps target sample rate to source fps when source is slower', () => {
    expect(getAdaptiveSampleFps('all_faces', 'high', 4)).toBe(4);
    expect(getAdaptiveSampleFps('women', 'standard', 60)).toBe(5);
    expect(getAdaptiveSampleFps('all_faces', 'standard', 0.2)).toBe(1);
  });
});

describe('luminance grid and histogram deltas', () => {
  it('computes normalized histogram and luma MAD accurately', () => {
    const dark = computeLuminanceGridAndHistogram(makeSolidRgba(0, 0, 0));
    const bright = computeLuminanceGridAndHistogram(makeSolidRgba(255, 255, 255));

    expect(dark.luma).toHaveLength(SCENE_CUT_GRID_SIZE * SCENE_CUT_GRID_SIZE);
    expect(dark.histogram).toHaveLength(SCENE_CUT_HIST_BINS);
    expect(dark.histogram[0]).toBeCloseTo(1, 5);
    expect(bright.histogram[SCENE_CUT_HIST_BINS - 1]).toBeCloseTo(1, 5);

    expect(computeHistogramDelta(dark.histogram, dark.histogram)).toBeCloseTo(0, 5);
    expect(computeHistogramDelta(dark.histogram, bright.histogram)).toBeCloseTo(1, 5);
    expect(computeLumaMad(dark.luma, dark.luma)).toBe(0);
    expect(computeLumaMad(dark.luma, bright.luma)).toBeGreaterThan(0.99);
  });
});

describe('SceneCutDetector', () => {
  it('ignores smooth motion and triggers on hard scene cuts with cooldown', () => {
    const detector = new SceneCutDetector();
    const frameA = makeSolidRgba(40, 45, 50);
    const frameASlight = makeSolidRgba(48, 52, 56);
    const frameB = makeSolidRgba(225, 220, 215);

    expect(detector.evaluateFrame(frameA, 0).isSceneCut).toBe(false);
    expect(detector.evaluateFrame(frameASlight, 0.033).isSceneCut).toBe(false);

    // Hard cut at t = 1.0s
    const cut1 = detector.evaluateFrame(frameB, 1.0);
    expect(cut1.isSceneCut).toBe(true);
    expect(cut1.histDelta).toBeGreaterThan(0.8);

    // Another hard cut inside 0.25s cooldown should be suppressed
    const suppressed = detector.evaluateFrame(frameA, 1.1);
    expect(suppressed.isSceneCut).toBe(false);

    // Hard cut after cooldown triggers again
    const cut2 = detector.evaluateFrame(frameB, 1.5);
    expect(cut2.isSceneCut).toBe(true);
  });

  it('extracts strip tiles identically and guards static-frame skip via local 4x4 block MAD', () => {
    const tiles = 3;
    const stripW = SCENE_CUT_GRID_SIZE * tiles;
    const strip = new Uint8ClampedArray(stripW * SCENE_CUT_GRID_SIZE * 4);

    // Tile 0: dark (40), Tile 1: dark (40), Tile 2: dark with one bright 4x4 block (240)
    for (let y = 0; y < SCENE_CUT_GRID_SIZE; y += 1) {
      for (let x = 0; x < stripW; x += 1) {
        const p = (y * stripW + x) * 4;
        const inTile2Block =
          x >= 2 * SCENE_CUT_GRID_SIZE &&
          x < 2 * SCENE_CUT_GRID_SIZE + 4 &&
          y < 4;
        const v = inTile2Block ? 240 : 40;
        strip[p] = v;
        strip[p + 1] = v;
        strip[p + 2] = v;
        strip[p + 3] = 255;
      }
    }

    const t0 = computeLuminanceGridAndHistogramFromStrip(strip, stripW, 0);
    const ref0 = computeLuminanceGridAndHistogram(makeSolidRgba(40, 40, 40));
    expect(Array.from(t0.luma)).toEqual(Array.from(ref0.luma));

    const t2 = computeLuminanceGridAndHistogramFromStrip(strip, stripW, 2);
    // Only 1 of 16 blocks changed -> global MAD is modest (~0.049), local block MAD is ~0.78!
    expect(computeMaxLocalBlockMad(t0.luma, t2.luma)).toBeGreaterThan(0.7);

    const detector = new SceneCutDetector();
    detector.evaluateStripTile(strip, stripW, 0, 0);
    detector.markSampledFrame();
    const identical = detector.evaluateStripTile(strip, stripW, 1, 0.25);
    expect(identical.isStaticVsLastSample).toBe(true);
    const localMotion = detector.evaluateStripTile(strip, stripW, 2, 0.5);
    expect(localMotion.isStaticVsLastSample).toBe(false);
  });
});

describe('AdaptiveFrameSampler', () => {
  it('always samples frame 0, respects interval, and forces sample on scene cuts', () => {
    const sampler = new AdaptiveFrameSampler(5); // 0.2s interval

    expect(sampler.shouldSample(0, false)).toBe(true);
    expect(sampler.shouldSample(0.05, false)).toBe(false);
    expect(sampler.shouldSample(0.15, false)).toBe(false);
    expect(sampler.shouldSample(0.2, false)).toBe(true);

    // Scene cut forces immediate sample even inside interval
    expect(sampler.shouldSample(0.24, true)).toBe(true);
    // Next interval is measured from the cut sample
    expect(sampler.shouldSample(0.35, false)).toBe(false);
    expect(sampler.shouldSample(0.44, false)).toBe(true);
  });

  it('ramps sampling rate up on high motion and down on static scenes', () => {
    const sampler = new AdaptiveFrameSampler({
      lowMotionFps: 4, // 0.25s
      baseFps: 6, // 0.167s
      highMotionFps: 16, // 0.0625s
    });

    expect(sampler.shouldSample(0, false, 0.01)).toBe(true);
    // Static shot: 0.15s < 0.25s -> skip
    expect(sampler.shouldSample(0.15, false, 0.01)).toBe(false);
    // Fast motion spike: 0.15s >= 0.0625s -> sample immediately!
    expect(sampler.shouldSample(0.15, false, 0.09)).toBe(true);
    // Continued fast motion: 0.22s - 0.15s = 0.07s >= 0.0625s -> sample!
    expect(sampler.shouldSample(0.22, false, 0.08)).toBe(true);
  });
});
