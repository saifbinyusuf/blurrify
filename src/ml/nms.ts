export type NormalizedBox = [x: number, y: number, w: number, h: number];

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

export function clampNormalizedBox(
  x: number,
  y: number,
  w: number,
  h: number,
): NormalizedBox {
  const x1 = clamp01(x);
  const y1 = clamp01(y);
  const x2 = clamp01(x + Math.max(0, w));
  const y2 = clamp01(y + Math.max(0, h));
  return [x1, y1, Math.max(0, x2 - x1), Math.max(0, y2 - y1)];
}

export function computeIoU(a: NormalizedBox, b: NormalizedBox): number {
  const ax2 = a[0] + a[2];
  const ay2 = a[1] + a[3];
  const bx2 = b[0] + b[2];
  const by2 = b[1] + b[3];

  const interX1 = Math.max(a[0], b[0]);
  const interY1 = Math.max(a[1], b[1]);
  const interX2 = Math.min(ax2, bx2);
  const interY2 = Math.min(ay2, by2);

  const interW = Math.max(0, interX2 - interX1);
  const interH = Math.max(0, interY2 - interY1);
  const interArea = interW * interH;
  if (interArea <= 0) return 0;

  const areaA = Math.max(0, a[2]) * Math.max(0, a[3]);
  const areaB = Math.max(0, b[2]) * Math.max(0, b[3]);
  const union = areaA + areaB - interArea;
  return union > 0 ? interArea / union : 0;
}

/**
 * Computes Generalized IoU (GIoU) in [-1, 1] between two normalized boxes.
 * Useful for tracker association when fast motion eliminates overlap.
 */
export function computeGIoU(a: NormalizedBox, b: NormalizedBox): number {
  const ax1 = a[0];
  const ay1 = a[1];
  const ax2 = a[0] + Math.max(0, a[2]);
  const ay2 = a[1] + Math.max(0, a[3]);

  const bx1 = b[0];
  const by1 = b[1];
  const bx2 = b[0] + Math.max(0, b[2]);
  const by2 = b[1] + Math.max(0, b[3]);

  const interX1 = Math.max(ax1, bx1);
  const interY1 = Math.max(ay1, by1);
  const interX2 = Math.min(ax2, bx2);
  const interY2 = Math.min(ay2, by2);

  const interArea = Math.max(0, interX2 - interX1) * Math.max(0, interY2 - interY1);
  const areaA = Math.max(0, ax2 - ax1) * Math.max(0, ay2 - ay1);
  const areaB = Math.max(0, bx2 - bx1) * Math.max(0, by2 - by1);
  const union = areaA + areaB - interArea;

  const iou = union > 0 ? interArea / union : 0;

  const encX1 = Math.min(ax1, bx1);
  const encY1 = Math.min(ay1, by1);
  const encX2 = Math.max(ax2, bx2);
  const encY2 = Math.max(ay2, by2);
  const encArea = Math.max(0, encX2 - encX1) * Math.max(0, encY2 - encY1);
  if (encArea <= 0) return iou;

  return iou - (encArea - union) / encArea;
}

/**
 * Returns the tightest normalized bounding box enclosing both input boxes.
 */
export function unionNormalizedBoxes(
  a: NormalizedBox,
  b: NormalizedBox,
): NormalizedBox {
  const x1 = Math.min(a[0], b[0]);
  const y1 = Math.min(a[1], b[1]);
  const x2 = Math.max(a[0] + Math.max(0, a[2]), b[0] + Math.max(0, b[2]));
  const y2 = Math.max(a[1] + Math.max(0, a[3]), b[1] + Math.max(0, b[3]));
  return clampNormalizedBox(x1, y1, x2 - x1, y2 - y1);
}

export interface ScoredBox {
  bbox: NormalizedBox;
  confidence: number;
}

export function nonMaxSuppression<T extends ScoredBox>(
  items: readonly T[],
  iouThreshold: number,
  maxDetections = 200,
): T[] {
  if (items.length <= 1) {
    return items.slice(0, maxDetections);
  }

  const sorted = [...items].sort((a, b) => b.confidence - a.confidence);
  const kept: T[] = [];

  for (const candidate of sorted) {
    let suppressed = false;
    for (const selected of kept) {
      if (computeIoU(candidate.bbox, selected.bbox) > iouThreshold) {
        suppressed = true;
        break;
      }
    }
    if (!suppressed) {
      kept.push(candidate);
      if (kept.length >= maxDetections) break;
    }
  }

  return kept;
}

export function perClassNMS<T extends ScoredBox & { classId: number }>(
  items: readonly T[],
  iouThreshold: number,
  maxDetections = 200,
): T[] {
  const byClass = new Map<number, T[]>();
  for (const item of items) {
    let bucket = byClass.get(item.classId);
    if (!bucket) {
      bucket = [];
      byClass.set(item.classId, bucket);
    }
    bucket.push(item);
  }

  const merged: T[] = [];
  for (const bucket of byClass.values()) {
    merged.push(...nonMaxSuppression(bucket, iouThreshold, maxDetections));
  }

  return merged
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, maxDetections);
}

export function sigmoid(x: number): number {
  if (x >= 0) {
    const z = Math.exp(-x);
    return 1 / (1 + z);
  }
  const z = Math.exp(x);
  return z / (1 + z);
}

export function softmax2(a: number, b: number): [number, number] {
  const m = Math.max(a, b);
  const ea = Math.exp(a - m);
  const eb = Math.exp(b - m);
  const sum = ea + eb;
  return [ea / sum, eb / sum];
}

// Reusable scratch buffers for single-value float32 <-> float16 bit conversion
const f32View = new Float32Array(1);
const u32View = new Uint32Array(f32View.buffer);

/**
 * Converts a Float32Array to IEEE-754 binary16 bit patterns in a Uint16Array.
 * Works identically in browsers with or without native Float16Array.
 */
export function float32ToFloat16Bits(src: Float32Array): Uint16Array {
  const out = new Uint16Array(src.length);
  for (let i = 0; i < src.length; i += 1) {
    f32View[0] = src[i];
    const x = u32View[0];
    const sign = (x >>> 16) & 0x8000;
    const exp = (x >>> 23) & 0xff;
    const mant = x & 0x007fffff;

    if (exp === 0xff) {
      // Inf / NaN
      out[i] = sign | 0x7c00 | (mant ? 0x0200 : 0);
      continue;
    }

    const halfExp = exp - 127 + 15;
    if (halfExp >= 31) {
      out[i] = sign | 0x7c00;
    } else if (halfExp <= 0) {
      if (halfExp < -10) {
        out[i] = sign;
      } else {
        // Subnormal
        const fullMant = mant | 0x00800000;
        const shift = 14 - halfExp;
        const rounded = (fullMant + (1 << (shift - 1))) >>> shift;
        out[i] = sign | rounded;
      }
    } else {
      // Normal with round-to-nearest-even-ish rounding
      const halfMant = mant + 0x00001000;
      if (halfMant & 0x00800000) {
        const nextExp = halfExp + 1;
        out[i] = nextExp >= 31 ? sign | 0x7c00 : sign | (nextExp << 10);
      } else {
        out[i] = sign | (halfExp << 10) | (halfMant >>> 13);
      }
    }
  }
  return out;
}

/**
 * Converts IEEE-754 binary16 bit patterns in a Uint16Array back to Float32Array.
 */
export function float16BitsToFloat32(src: Uint16Array): Float32Array {
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 1) {
    const h = src[i];
    const sign = (h & 0x8000) << 16;
    const exp = (h >>> 10) & 0x1f;
    const mant = h & 0x03ff;

    if (exp === 0) {
      if (mant === 0) {
        u32View[0] = sign;
      } else {
        // Subnormal
        let m = mant;
        let e = -1;
        do {
          e += 1;
          m <<= 1;
        } while ((m & 0x0400) === 0);
        m &= 0x03ff;
        u32View[0] = sign | ((127 - 15 - e) << 23) | (m << 13);
      }
    } else if (exp === 31) {
      u32View[0] = sign | 0x7f800000 | (mant << 13);
    } else {
      u32View[0] = sign | ((exp - 15 + 127) << 23) | (mant << 13);
    }
    out[i] = f32View[0];
  }
  return out;
}
