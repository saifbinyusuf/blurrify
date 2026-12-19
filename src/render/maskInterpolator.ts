import { getDefaultConfidenceThreshold } from '../config/models';
import { clamp01, type NormalizedBox } from '../ml/nms';
import { computePaddedTrackInterval } from '../ml/voting';
import type {
  BlurRenderConfig,
  CompactMask,
  DetectionKeyframe,
  ExportOptions,
  PersonTrack,
  ScanResult,
  SessionConfig,
} from '../types/pipeline';
import { shouldBlurTrack } from './filterTracks';

export interface InterpolatedKeyframe {
  timestampSec: number;
  bbox: NormalizedBox;
  confidence: number;
  mask?: CompactMask;
  regionLabel?: string;
  /** Extra dilation padding (in reference pixels) added automatically during fast motion */
  motionBoostPx?: number;
}

export interface BracketingKeyframes {
  prev: DetectionKeyframe;
  next: DetectionKeyframe;
  alpha: number;
}

export interface TimelineDensityBucket {
  startSec: number;
  endSec: number;
  totalCount: number;
  blurredCount: number;
}

export interface TimelineDetectionDensity {
  bucketCount: number;
  durationSec: number;
  maxTotal: number;
  maxBlurred: number;
  buckets: TimelineDensityBucket[];
}

/**
 * Finds the two keyframes bracketing timestampSec and the interpolation factor
 * alpha in [0, 1] between prev and next. Assumes keyframes are sorted by timestampSec.
 */
export function findBracketingKeyframes(
  keyframes: readonly DetectionKeyframe[],
  timestampSec: number,
): BracketingKeyframes | null {
  const n = keyframes.length;
  if (n === 0) return null;
  if (n === 1 || timestampSec <= keyframes[0].timestampSec) {
    return { prev: keyframes[0], next: keyframes[0], alpha: 0 };
  }
  const last = keyframes[n - 1];
  if (timestampSec >= last.timestampSec) {
    return { prev: last, next: last, alpha: 0 };
  }

  let lo = 0;
  let hi = n - 2;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const midTs = keyframes[mid].timestampSec;
    const nextTs = keyframes[mid + 1].timestampSec;
    if (timestampSec < midTs) {
      hi = mid - 1;
    } else if (timestampSec > nextTs) {
      lo = mid + 1;
    } else {
      lo = mid;
      break;
    }
  }

  const prev = keyframes[lo];
  const next = keyframes[lo + 1];
  const dt = next.timestampSec - prev.timestampSec;
  const alpha = dt > 1e-6 ? clamp01((timestampSec - prev.timestampSec) / dt) : 0;
  return { prev, next, alpha };
}

/**
 * Linearly interpolates two normalized [x, y, w, h] bounding boxes and clamps
 * the result safely within [0, 1].
 */
export function interpolateBbox(
  a: NormalizedBox,
  b: NormalizedBox,
  alpha: number,
): NormalizedBox {
  const t = clamp01(alpha);
  const inv = 1 - t;
  const x = clamp01(a[0] * inv + b[0] * t);
  const y = clamp01(a[1] * inv + b[1] * t);
  const rawW = clamp01(a[2] * inv + b[2] * t);
  const rawH = clamp01(a[3] * inv + b[3] * t);
  const w = Math.min(rawW, 1 - x);
  const h = Math.min(rawH, 1 - y);
  return [x, y, w, h];
}

function sampleMaskBilinear(mask: CompactMask, u: number, v: number): number {
  const { width, height, alphaData } = mask;
  const fx = clamp01(u) * width - 0.5;
  const fy = clamp01(v) * height - 0.5;
  const x0 = Math.max(0, Math.min(width - 1, Math.floor(fx)));
  const y0 = Math.max(0, Math.min(height - 1, Math.floor(fy)));
  const x1 = Math.max(0, Math.min(width - 1, x0 + 1));
  const y1 = Math.max(0, Math.min(height - 1, y0 + 1));
  const tx = Math.max(0, Math.min(1, fx - x0));
  const ty = Math.max(0, Math.min(1, fy - y0));

  const top =
    alphaData[y0 * width + x0] * (1 - tx) +
    alphaData[y0 * width + x1] * tx;
  const bottom =
    alphaData[y1 * width + x0] * (1 - tx) +
    alphaData[y1 * width + x1] * tx;
  return top * (1 - ty) + bottom * ty;
}

function isValidCompactMask(mask: CompactMask | undefined): mask is CompactMask {
  return Boolean(
    mask &&
      mask.width > 0 &&
      mask.height > 0 &&
      mask.alphaData.length === mask.width * mask.height,
  );
}

/**
 * Measures normalized inter-keyframe motion magnitude (centroid shift + size change).
 */
export function computeBoxMotionDelta(
  a: NormalizedBox,
  b: NormalizedBox,
): number {
  const cxA = a[0] + a[2] / 2;
  const cyA = a[1] + a[3] / 2;
  const cxB = b[0] + b[2] / 2;
  const cyB = b[1] + b[3] / 2;
  const shift = Math.hypot(cxA - cxB, cyA - cyB);
  const scaleChange = Math.hypot(a[2] - b[2], a[3] - b[3]) * 0.5;
  return Math.max(shift, scaleChange);
}

function blendAlphaMotionAware(
  va: number,
  vb: number,
  inv: number,
  t: number,
  motionDelta: number,
): number {
  const lerpVal = va * inv + vb * t;
  if (motionDelta <= 0.012) {
    return Math.round(lerpVal);
  }
  const envelopeWeight = 0.75 + 0.25 * Math.min(1, motionDelta * 12);
  const envelope = Math.max(va, vb) * envelopeWeight;
  return Math.min(255, Math.round(Math.max(lerpVal, envelope)));
}

/**
 * Blends two quantized CompactMask alpha maps using fast element-wise lerp when
 * dimensions match, or bilinear normalized-space resampling when dimensions differ.
 * When motionDelta > 0.012, applies a motion-safe max/envelope boost to prevent
 * semi-transparent unblurred face ghosting between keyframes.
 */
export function interpolateCompactMask(
  maskA: CompactMask | undefined,
  maskB: CompactMask | undefined,
  alpha: number,
  motionDelta = 0,
): CompactMask | undefined {
  const validA = isValidCompactMask(maskA);
  const validB = isValidCompactMask(maskB);
  if (!validA && !validB) return undefined;
  if (validA && !validB) return maskA;
  if (!validA && validB) return maskB;

  const t = clamp01(alpha);
  if (t <= 1e-6) return maskA;
  if (t >= 1 - 1e-6) return maskB;

  const inv = 1 - t;
  const a = maskA!;
  const b = maskB!;

  if (a.width === b.width && a.height === b.height) {
    const len = a.alphaData.length;
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i += 1) {
      out[i] = blendAlphaMotionAware(
        a.alphaData[i],
        b.alphaData[i],
        inv,
        t,
        motionDelta,
      );
    }
    return { width: a.width, height: a.height, alphaData: out };
  }

  const outW = Math.max(1, Math.round(a.width * inv + b.width * t));
  const outH = Math.max(1, Math.round(a.height * inv + b.height * t));
  const out = new Uint8Array(outW * outH);

  for (let y = 0; y < outH; y += 1) {
    const v = (y + 0.5) / outH;
    const rowOffset = y * outW;
    for (let x = 0; x < outW; x += 1) {
      const u = (x + 0.5) / outW;
      const va = sampleMaskBilinear(a, u, v);
      const vb = sampleMaskBilinear(b, u, v);
      out[rowOffset + x] = blendAlphaMotionAware(va, vb, inv, t, motionDelta);
    }
  }

  return { width: outW, height: outH, alphaData: out };
}

/**
 * Produces an interpolated keyframe for a track at timestampSec.
 */
export function interpolateTrackKeyframe(
  track: PersonTrack,
  timestampSec: number,
): InterpolatedKeyframe | null {
  const bracket = findBracketingKeyframes(track.keyframes, timestampSec);
  if (!bracket) return null;

  const { prev, next, alpha } = bracket;
  if (prev === next || alpha <= 1e-6) {
    return {
      timestampSec,
      bbox: prev.bbox,
      confidence: prev.confidence,
      mask: prev.mask,
      regionLabel: prev.regionLabel ?? next.regionLabel,
    };
  }
  if (alpha >= 1 - 1e-6) {
    return {
      timestampSec,
      bbox: next.bbox,
      confidence: next.confidence,
      mask: next.mask,
      regionLabel: next.regionLabel ?? prev.regionLabel,
    };
  }

  const inv = 1 - alpha;
  const motionDelta = computeBoxMotionDelta(prev.bbox, next.bbox);
  const motionBoostPx =
    motionDelta > 0.012 ? Math.min(16, Math.round(motionDelta * 160)) : 0;

  return {
    timestampSec,
    bbox: interpolateBbox(prev.bbox, next.bbox, alpha),
    confidence: prev.confidence * inv + next.confidence * alpha,
    mask: interpolateCompactMask(prev.mask, next.mask, alpha, motionDelta),
    regionLabel:
      alpha < 0.5
        ? (prev.regionLabel ?? next.regionLabel)
        : (next.regionLabel ?? prev.regionLabel),
    motionBoostPx,
  };
}

/**
 * Computes per-bucket detection and blurred-track density across a video timeline,
 * respecting temporal lead/lag padding, scene-cut clamping, strictness, and overrides.
 */
export function computeTimelineDetectionDensity(
  scanResult: ScanResult,
  renderConfig: BlurRenderConfig,
  bucketCount = 100,
): TimelineDetectionDensity {
  const count = Math.max(1, Math.round(bucketCount));
  const durationSec = Math.max(
    0,
    Number.isFinite(scanResult.durationSec) ? scanResult.durationSec : 0,
  );
  const bucketWidth = durationSec > 0 ? durationSec / count : 1;

  const buckets: TimelineDensityBucket[] = Array.from(
    { length: count },
    (_, i) => ({
      startSec: durationSec > 0 ? i * bucketWidth : 0,
      endSec: durationSec > 0 ? (i + 1) * bucketWidth : 0,
      totalCount: 0,
      blurredCount: 0,
    }),
  );

  if (durationSec <= 0 || scanResult.tracks.length === 0) {
    return {
      bucketCount: count,
      durationSec,
      maxTotal: 0,
      maxBlurred: 0,
      buckets,
    };
  }

  let maxTotal = 0;
  let maxBlurred = 0;

  for (const track of scanResult.tracks) {
    if (track.keyframes.length === 0) continue;

    let rawStartSec = track.keyframes[0].timestampSec;
    let rawEndSec = track.keyframes[0].timestampSec;
    for (let i = 1; i < track.keyframes.length; i += 1) {
      const ts = track.keyframes[i].timestampSec;
      if (ts < rawStartSec) rawStartSec = ts;
      if (ts > rawEndSec) rawEndSec = ts;
    }

    const interval = computePaddedTrackInterval(
      rawStartSec,
      rawEndSec,
      renderConfig.temporalPaddingSec,
      scanResult.sceneCutTimestampsSec,
      durationSec,
    );
    const willBlur = shouldBlurTrack(track, scanResult.preset, renderConfig);

    const startIdx = Math.max(
      0,
      Math.min(count - 1, Math.floor(interval.startSec / bucketWidth)),
    );
    const effectiveEnd =
      interval.clippedByEndCut && rawEndSec < interval.shotEndSec - 1e-6
        ? Math.max(interval.startSec, interval.endSec - 1e-6)
        : interval.endSec;
    const endIdx = Math.max(
      startIdx,
      Math.min(
        count - 1,
        Math.floor(Math.max(0, effectiveEnd - 1e-9) / bucketWidth),
      ),
    );

    for (let i = startIdx; i <= endIdx; i += 1) {
      const bucket = buckets[i];
      const overlaps =
        interval.clippedByEndCut && rawEndSec < interval.shotEndSec - 1e-6
          ? bucket.startSec < interval.endSec - 1e-6 &&
            bucket.endSec > interval.startSec + 1e-9
          : bucket.startSec <= interval.endSec + 1e-6 &&
            bucket.endSec > interval.startSec - 1e-9;
      if (!overlaps) continue;

      bucket.totalCount += 1;
      if (bucket.totalCount > maxTotal) maxTotal = bucket.totalCount;
      if (willBlur) {
        bucket.blurredCount += 1;
        if (bucket.blurredCount > maxBlurred) maxBlurred = bucket.blurredCount;
      }
    }
  }

  return {
    bucketCount: count,
    durationSec,
    maxTotal,
    maxBlurred,
    buckets,
  };
}

/**
 * Builds the default BlurRenderConfig for a session's preset, tier, and style settings.
 */
export function createDefaultBlurRenderConfig(
  config: SessionConfig,
): BlurRenderConfig {
  return {
    style: config.blurStyle,
    intensity: 75,
    maskPaddingPx: 8,
    temporalPaddingSec: 0.3,
    strictness: config.strictness,
    confidenceThreshold: getDefaultConfidenceThreshold(config.preset),
    blurFemaleFaceInNsfwMode: false,
    nsfwExtraClasses: [],
  };
}

/**
 * Builds Pass 2 ExportOptions from the active review render config and session toggles.
 */
export function buildVideoExportOptions(
  renderConfig: BlurRenderConfig,
  sessionConfig: Pick<SessionConfig, 'muteAudio' | 'downscale720p'>,
): ExportOptions {
  return {
    renderConfig: {
      ...renderConfig,
      nsfwExtraClasses: renderConfig.nsfwExtraClasses
        ? [...renderConfig.nsfwExtraClasses]
        : undefined,
    },
    muteAudio: sessionConfig.muteAudio,
    maxHeight: sessionConfig.downscale720p ? 720 : null,
  };
}
