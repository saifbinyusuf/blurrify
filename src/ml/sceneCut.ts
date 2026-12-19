import type { PresetMode, QualityTier } from '../types/pipeline';

export const SCENE_CUT_GRID_SIZE = 16;
export const SCENE_CUT_HIST_BINS = 16;
const LOCAL_BLOCK_SIZE = 4; // 4x4 = 16 local blocks across the 16x16 luma grid

export function getAdaptiveSampleFps(
  preset: PresetMode,
  tier: QualityTier,
  sourceFps?: number,
): number {
  let target: number;
  if (tier === 'high') {
    target = preset === 'all_faces' ? 12 : 10;
  } else {
    target =
      preset === 'all_faces' ? 8 : preset === 'nsfw_awrah' ? 6 : 5;
  }

  if (sourceFps !== undefined && Number.isFinite(sourceFps) && sourceFps > 0) {
    return Math.min(target, Math.max(1, sourceFps));
  }
  return target;
}

export interface AdaptiveSampleRates {
  baseFps: number;
  lowMotionFps: number;
  highMotionFps: number;
}

/**
 * Returns motion-adaptive sampling FPS bounds scaled to the active preset, tier,
 * and source frame rate. Static shots slow down slightly to save compute while
 * fast-motion segments ramp up to catch moving faces and headwear cleanly.
 */
export function getMotionAdaptiveSampleRates(
  preset: PresetMode,
  tier: QualityTier,
  sourceFps?: number,
): AdaptiveSampleRates {
  const clamp = (fps: number) =>
    sourceFps !== undefined && Number.isFinite(sourceFps) && sourceFps > 0
      ? Math.min(fps, Math.max(1, sourceFps))
      : fps;

  if (tier === 'high') {
    const base = preset === 'all_faces' ? 12 : 10;
    return {
      lowMotionFps: clamp(6),
      baseFps: clamp(base),
      highMotionFps: clamp(preset === 'all_faces' ? 18 : 16),
    };
  }

  const base = preset === 'all_faces' ? 8 : preset === 'nsfw_awrah' ? 6 : 6;
  return {
    lowMotionFps: clamp(4),
    baseFps: clamp(base),
    highMotionFps: clamp(preset === 'all_faces' ? 14 : 12),
  };
}

export interface LuminanceFeatures {
  luma: Uint8Array;
  histogram: Float32Array;
}

/**
 * Computes BT.601 integer luminance and a normalized 16-bin luminance histogram
 * from an RGBA buffer (typically a 16x16 downsampled frame).
 */
export function computeLuminanceGridAndHistogram(
  rgba: Uint8ClampedArray | Uint8Array,
  pixelCount = SCENE_CUT_GRID_SIZE * SCENE_CUT_GRID_SIZE,
): LuminanceFeatures {
  const count = Math.max(0, Math.min(pixelCount, Math.floor(rgba.length / 4)));
  const luma = new Uint8Array(count);
  const histogram = new Float32Array(SCENE_CUT_HIST_BINS);

  if (count === 0) {
    return { luma, histogram };
  }

  for (let i = 0; i < count; i += 1) {
    const p = i * 4;
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    const y = (77 * r + 150 * g + 29 * b) >> 8;
    luma[i] = y;
    const bin = Math.min(SCENE_CUT_HIST_BINS - 1, y >> 4);
    histogram[bin] += 1;
  }

  const invCount = 1 / count;
  for (let b = 0; b < SCENE_CUT_HIST_BINS; b += 1) {
    histogram[b] *= invCount;
  }

  return { luma, histogram };
}

/**
 * Extracts luminance grid & histogram directly from tile `tileIndex` inside a
 * horizontally batched strip RGBA buffer (`stripWidth = batchSize * 16`, height `16`),
 * avoiding per-frame `getImageData()` GPU pipeline flushes.
 */
export function computeLuminanceGridAndHistogramFromStrip(
  stripRgba: Uint8ClampedArray | Uint8Array,
  stripWidth: number,
  tileIndex: number,
  gridSize = SCENE_CUT_GRID_SIZE,
): LuminanceFeatures {
  const count = gridSize * gridSize;
  const luma = new Uint8Array(count);
  const histogram = new Float32Array(SCENE_CUT_HIST_BINS);
  const tileX = tileIndex * gridSize;

  let outIdx = 0;
  for (let row = 0; row < gridSize; row += 1) {
    const rowStart = (row * stripWidth + tileX) * 4;
    for (let col = 0; col < gridSize; col += 1) {
      const p = rowStart + col * 4;
      const r = stripRgba[p];
      const g = stripRgba[p + 1];
      const b = stripRgba[p + 2];
      const y = (77 * r + 150 * g + 29 * b) >> 8;
      luma[outIdx] = y;
      const bin = y >> 4;
      histogram[bin < SCENE_CUT_HIST_BINS ? bin : SCENE_CUT_HIST_BINS - 1] += 1;
      outIdx += 1;
    }
  }

  const invCount = 1 / count;
  for (let b = 0; b < SCENE_CUT_HIST_BINS; b += 1) {
    histogram[b] *= invCount;
  }

  return { luma, histogram };
}

/**
 * Normalized L1 histogram distance in [0, 1].
 */
export function computeHistogramDelta(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let sum = 0;
  for (let i = 0; i < len; i += 1) {
    sum += Math.abs(a[i] - b[i]);
  }
  const delta = 0.5 * sum;
  if (delta <= 0) return 0;
  if (delta >= 1) return 1;
  return delta;
}

/**
 * Normalized mean absolute luminance difference in [0, 1].
 */
export function computeLumaMad(a: Uint8Array, b: Uint8Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let sum = 0;
  for (let i = 0; i < len; i += 1) {
    sum += Math.abs(a[i] - b[i]);
  }
  const mad = sum / (len * 255);
  if (mad <= 0) return 0;
  if (mad >= 1) return 1;
  return mad;
}

/**
 * Computes the maximum local block MAD across 4×4 blocks of the 16×16 luma grid.
 * Prevents false "static frame" classification when a small subject moves inside
 * an otherwise motionless wide shot.
 */
export function computeMaxLocalBlockMad(
  a: Uint8Array,
  b: Uint8Array,
  gridSize = SCENE_CUT_GRID_SIZE,
  blockSize = LOCAL_BLOCK_SIZE,
): number {
  const expected = gridSize * gridSize;
  if (a.length < expected || b.length < expected) {
    return computeLumaMad(a, b);
  }
  const blocksPerSide = Math.floor(gridSize / blockSize);
  const blockPixels = blockSize * blockSize;
  let maxMad = 0;

  for (let by = 0; by < blocksPerSide; by += 1) {
    const y0 = by * blockSize;
    for (let bx = 0; bx < blocksPerSide; bx += 1) {
      const x0 = bx * blockSize;
      let sum = 0;
      for (let dy = 0; dy < blockSize; dy += 1) {
        const row = (y0 + dy) * gridSize + x0;
        for (let dx = 0; dx < blockSize; dx += 1) {
          sum += Math.abs(a[row + dx] - b[row + dx]);
        }
      }
      const mad = sum / (blockPixels * 255);
      if (mad > maxMad) maxMad = mad;
    }
  }

  return maxMad > 1 ? 1 : maxMad;
}

export interface SceneCutDetectorOptions {
  histogramThreshold?: number;
  spatialThreshold?: number;
  combinedThreshold?: number;
  minCutIntervalSec?: number;
}

export interface SceneCutEvaluation {
  isSceneCut: boolean;
  histDelta: number;
  spatialMad: number;
  maxBlockMad: number;
  /** True when both global MAD and every local 4x4 block are virtually unchanged vs last ML sample. */
  isStaticVsLastSample: boolean;
  score: number;
}

export class SceneCutDetector {
  private readonly histogramThreshold: number;
  private readonly spatialThreshold: number;
  private readonly combinedThreshold: number;
  private readonly minCutIntervalSec: number;

  private prevLuma: Uint8Array | null = null;
  private prevHist: Float32Array | null = null;
  private lastSampledLuma: Uint8Array | null = null;
  private lastCutTimestampSec: number | null = null;

  constructor(options?: SceneCutDetectorOptions) {
    this.histogramThreshold = options?.histogramThreshold ?? 0.42;
    this.spatialThreshold = options?.spatialThreshold ?? 0.36;
    this.combinedThreshold = options?.combinedThreshold ?? 0.35;
    this.minCutIntervalSec = options?.minCutIntervalSec ?? 0.25;
  }

  private evaluateFeatures(
    luma: Uint8Array,
    histogram: Float32Array,
    timestampSec: number,
  ): SceneCutEvaluation {
    if (this.prevLuma === null || this.prevHist === null) {
      this.prevLuma = luma;
      this.prevHist = histogram;
      return {
        isSceneCut: false,
        histDelta: 0,
        spatialMad: 0,
        maxBlockMad: 0,
        isStaticVsLastSample: false,
        score: 0,
      };
    }

    const histDelta = computeHistogramDelta(this.prevHist, histogram);
    const spatialMad = computeLumaMad(this.prevLuma, luma);
    const maxBlockMad = computeMaxLocalBlockMad(this.prevLuma, luma);
    const score = 0.55 * histDelta + 0.45 * spatialMad;

    const passesCooldown =
      this.lastCutTimestampSec === null ||
      timestampSec - this.lastCutTimestampSec >= this.minCutIntervalSec;

    // Require at least modest spatial luminance change before trusting a histogram
    // jump alone so subtle exposure shifts across a bin boundary don't false-trigger.
    const isSceneCut =
      passesCooldown &&
      (spatialMad >= this.spatialThreshold ||
        (spatialMad >= 0.08 &&
          (histDelta >= this.histogramThreshold ||
            score >= this.combinedThreshold)));

    let isStaticVsLastSample = false;
    if (!isSceneCut && this.lastSampledLuma !== null) {
      const sampleGlobalMad = computeLumaMad(this.lastSampledLuma, luma);
      if (sampleGlobalMad < 0.0025) {
        const sampleMaxBlockMad = computeMaxLocalBlockMad(this.lastSampledLuma, luma);
        isStaticVsLastSample = sampleMaxBlockMad < 0.006;
      }
    }

    this.prevLuma = luma;
    this.prevHist = histogram;

    if (isSceneCut) {
      this.lastCutTimestampSec = timestampSec;
    }

    return {
      isSceneCut,
      histDelta,
      spatialMad,
      maxBlockMad,
      isStaticVsLastSample,
      score,
    };
  }

  evaluateFrame(
    rgba: Uint8ClampedArray | Uint8Array,
    timestampSec: number,
  ): SceneCutEvaluation {
    const { luma, histogram } = computeLuminanceGridAndHistogram(rgba);
    return this.evaluateFeatures(luma, histogram, timestampSec);
  }

  evaluateStripTile(
    stripRgba: Uint8ClampedArray | Uint8Array,
    stripWidth: number,
    tileIndex: number,
    timestampSec: number,
  ): SceneCutEvaluation {
    const { luma, histogram } = computeLuminanceGridAndHistogramFromStrip(
      stripRgba,
      stripWidth,
      tileIndex,
    );
    return this.evaluateFeatures(luma, histogram, timestampSec);
  }

  /**
   * Records the latest evaluated frame's luma grid as the reference for static-frame
   * skip checks (called whenever an actual ML inference frame is dispatched).
   */
  markSampledFrame(): void {
    if (this.prevLuma) {
      this.lastSampledLuma = this.prevLuma;
    }
  }

  reset(): void {
    this.prevLuma = null;
    this.prevHist = null;
    this.lastSampledLuma = null;
    this.lastCutTimestampSec = null;
  }
}

export class AdaptiveFrameSampler {
  private readonly baseIntervalSec: number;
  private readonly lowMotionIntervalSec: number;
  private readonly highMotionIntervalSec: number;
  private lastSampledTimestampSec: number | null = null;

  constructor(sampleFpsOrRates: number | AdaptiveSampleRates) {
    if (typeof sampleFpsOrRates === 'number') {
      const iv = 1 / Math.max(0.5, sampleFpsOrRates);
      this.baseIntervalSec = iv;
      this.lowMotionIntervalSec = iv;
      this.highMotionIntervalSec = iv;
    } else {
      this.baseIntervalSec = 1 / Math.max(0.5, sampleFpsOrRates.baseFps);
      this.lowMotionIntervalSec = 1 / Math.max(0.5, sampleFpsOrRates.lowMotionFps);
      this.highMotionIntervalSec = 1 / Math.max(0.5, sampleFpsOrRates.highMotionFps);
    }
  }

  shouldSample(
    timestampSec: number,
    isSceneCut: boolean,
    spatialMad?: number,
  ): boolean {
    let intervalSec = this.baseIntervalSec;
    if (spatialMad !== undefined && Number.isFinite(spatialMad)) {
      if (spatialMad >= 0.06) {
        intervalSec = this.highMotionIntervalSec;
      } else if (spatialMad < 0.025) {
        intervalSec = this.lowMotionIntervalSec;
      }
    }

    if (
      this.lastSampledTimestampSec === null ||
      isSceneCut ||
      timestampSec - this.lastSampledTimestampSec >= intervalSec - 1e-4
    ) {
      this.lastSampledTimestampSec = timestampSec;
      return true;
    }
    return false;
  }

  reset(): void {
    this.lastSampledTimestampSec = null;
  }
}
