import type { NormalizedBox } from './nms';

export interface RgbaImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export type FrameSource = ImageBitmap | RgbaImage;

function isRgbaImage(source: FrameSource): source is RgbaImage {
  return 'data' in source && source.data instanceof Uint8ClampedArray;
}

function getSourceDimensions(source: FrameSource): { width: number; height: number } {
  return { width: source.width, height: source.height };
}

const canvas2dCache = new Map<
  string,
  { canvas: OffscreenCanvas; ctx: OffscreenCanvasRenderingContext2D }
>();
const MAX_CACHED_CANVASES = 10;

export function getCachedCanvas2D(
  width: number,
  height: number,
): {
  canvas: OffscreenCanvas;
  ctx: OffscreenCanvasRenderingContext2D;
} {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const key = `${w}x${h}`;
  const cached = canvas2dCache.get(key);
  if (cached) {
    // Refresh insertion order for simple LRU eviction
    canvas2dCache.delete(key);
    canvas2dCache.set(key, cached);
    cached.ctx.clearRect(0, 0, w, h);
    cached.ctx.imageSmoothingEnabled = true;
    cached.ctx.imageSmoothingQuality = 'high';
    return cached;
  }

  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Failed to acquire 2D OffscreenCanvas context for ML preprocessing');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const entry = { canvas, ctx };
  if (canvas2dCache.size >= MAX_CACHED_CANVASES) {
    const oldestKey = canvas2dCache.keys().next().value;
    if (oldestKey !== undefined) {
      canvas2dCache.delete(oldestKey);
    }
  }
  canvas2dCache.set(key, entry);
  return entry;
}

function bilinearSampleRegion(
  src: RgbaImage,
  sx0: number,
  sy0: number,
  sw: number,
  sh: number,
  dstW: number,
  dstH: number,
  dstOffsetX = 0,
  dstOffsetY = 0,
  drawW = dstW,
  drawH = dstH,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  // Alpha = 255 for padded areas
  for (let i = 3; i < out.length; i += 4) {
    out[i] = 255;
  }

  for (let dy = 0; dy < drawH; dy += 1) {
    const outY = dy + dstOffsetY;
    if (outY < 0 || outY >= dstH) continue;
    const fy = sy0 + ((dy + 0.5) * sh) / drawH - 0.5;
    const y0 = Math.max(0, Math.min(src.height - 1, Math.floor(fy)));
    const y1 = Math.max(0, Math.min(src.height - 1, y0 + 1));
    const ty = Math.max(0, Math.min(1, fy - y0));

    for (let dx = 0; dx < drawW; dx += 1) {
      const outX = dx + dstOffsetX;
      if (outX < 0 || outX >= dstW) continue;
      const fx = sx0 + ((dx + 0.5) * sw) / drawW - 0.5;
      const x0 = Math.max(0, Math.min(src.width - 1, Math.floor(fx)));
      const x1 = Math.max(0, Math.min(src.width - 1, x0 + 1));
      const tx = Math.max(0, Math.min(1, fx - x0));

      const i00 = (y0 * src.width + x0) * 4;
      const i10 = (y0 * src.width + x1) * 4;
      const i01 = (y1 * src.width + x0) * 4;
      const i11 = (y1 * src.width + x1) * 4;
      const o = (outY * dstW + outX) * 4;

      for (let c = 0; c < 4; c += 1) {
        const top = src.data[i00 + c] * (1 - tx) + src.data[i10 + c] * tx;
        const bot = src.data[i01 + c] * (1 - tx) + src.data[i11 + c] * tx;
        out[o + c] = Math.round(top * (1 - ty) + bot * ty);
      }
    }
  }

  return out;
}

/**
 * Stretches/resizes source straight to dstW x dstH RGBA pixels.
 */
export function resizeDirectRgba(
  source: FrameSource,
  dstW: number,
  dstH: number,
): Uint8ClampedArray {
  if (isRgbaImage(source)) {
    return bilinearSampleRegion(source, 0, 0, source.width, source.height, dstW, dstH);
  }
  const { ctx } = getCachedCanvas2D(dstW, dstH);
  ctx.drawImage(source, 0, 0, dstW, dstH);
  return ctx.getImageData(0, 0, dstW, dstH).data;
}

/**
 * Scales source (or an optional normalized sub-region `sourceRect`) proportionally
 * to fit inside targetW x targetH anchored at (0, 0) and fills right/bottom padding
 * with opaque black (matches YuNet, SCRFD & NudeNet).
 *
 * Passing `sourceRect` avoids an intermediate CPU canvas readback + pure-JS double-resample.
 */
export function fitAndPadBottomRightRgba(
  source: FrameSource,
  targetW: number,
  targetH: number,
  sourceRect?: NormalizedBox,
): {
  rgba: Uint8ClampedArray;
  scaledW: number;
  scaledH: number;
  scale: number;
} {
  const { width: fullW, height: fullH } = getSourceDimensions(source);
  const sx = sourceRect
    ? Math.max(0, Math.min(fullW - 1, Math.floor(sourceRect[0] * fullW)))
    : 0;
  const sy = sourceRect
    ? Math.max(0, Math.min(fullH - 1, Math.floor(sourceRect[1] * fullH)))
    : 0;
  const sw = sourceRect
    ? Math.max(1, Math.min(fullW - sx, Math.ceil(sourceRect[2] * fullW)))
    : fullW;
  const sh = sourceRect
    ? Math.max(1, Math.min(fullH - sy, Math.ceil(sourceRect[3] * fullH)))
    : fullH;

  const scale = Math.min(targetW / Math.max(1, sw), targetH / Math.max(1, sh));
  const scaledW = Math.max(1, Math.min(targetW, Math.round(sw * scale)));
  const scaledH = Math.max(1, Math.min(targetH, Math.round(sh * scale)));

  if (isRgbaImage(source)) {
    const rgba = bilinearSampleRegion(
      source,
      sx,
      sy,
      sw,
      sh,
      targetW,
      targetH,
      0,
      0,
      scaledW,
      scaledH,
    );
    return { rgba, scaledW, scaledH, scale };
  }

  const { ctx } = getCachedCanvas2D(targetW, targetH);
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, targetW, targetH);
  if (sourceRect) {
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, scaledW, scaledH);
  } else {
    ctx.drawImage(source, 0, 0, scaledW, scaledH);
  }
  return {
    rgba: ctx.getImageData(0, 0, targetW, targetH).data,
    scaledW,
    scaledH,
    scale,
  };
}

/**
 * Expands a normalized bounding box around its center into a square crop
 * clamped to source bounds, then resizes it to dstW x dstH RGBA pixels.
 */
export function cropAndResizeRgba(
  source: FrameSource,
  normalizedBbox: NormalizedBox,
  dstW: number,
  dstH: number,
  expandFactor = 1.35,
): Uint8ClampedArray {
  const { width: srcW, height: srcH } = getSourceDimensions(source);
  const cx = (normalizedBbox[0] + normalizedBbox[2] / 2) * srcW;
  const cy = (normalizedBbox[1] + normalizedBbox[3] / 2) * srcH;
  const side = Math.max(1, Math.max(normalizedBbox[2] * srcW, normalizedBbox[3] * srcH) * expandFactor);

  const sx = Math.max(0, Math.min(srcW - 1, cx - side / 2));
  const sy = Math.max(0, Math.min(srcH - 1, cy - side / 2));
  const sw = Math.max(1, Math.min(srcW - sx, side));
  const sh = Math.max(1, Math.min(srcH - sy, side));

  if (isRgbaImage(source)) {
    return bilinearSampleRegion(source, sx, sy, sw, sh, dstW, dstH);
  }

  const { ctx } = getCachedCanvas2D(dstW, dstH);
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, dstW, dstH);
  return ctx.getImageData(0, 0, dstW, dstH).data;
}

/**
 * Extracts a normalized ROI crop at native resolution (capped to maxLongSide)
 * as an RgbaImage suitable for 2-stage face detection or semantic classification.
 */
export function extractSubRegionRgba(
  source: FrameSource,
  normalizedRoi: NormalizedBox,
  maxLongSide = 640,
): RgbaImage {
  const { width: srcW, height: srcH } = getSourceDimensions(source);
  const sx = Math.max(0, Math.min(srcW - 1, Math.floor(normalizedRoi[0] * srcW)));
  const sy = Math.max(0, Math.min(srcH - 1, Math.floor(normalizedRoi[1] * srcH)));
  const sw = Math.max(1, Math.min(srcW - sx, Math.ceil(normalizedRoi[2] * srcW)));
  const sh = Math.max(1, Math.min(srcH - sy, Math.ceil(normalizedRoi[3] * srcH)));

  const scale = Math.min(1, maxLongSide / Math.max(sw, sh));
  const dw = Math.max(1, Math.round(sw * scale));
  const dh = Math.max(1, Math.round(sh * scale));

  if (isRgbaImage(source)) {
    return {
      data: bilinearSampleRegion(source, sx, sy, sw, sh, dw, dh),
      width: dw,
      height: dh,
    };
  }

  const { ctx } = getCachedCanvas2D(dw, dh);
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, dw, dh);
  return {
    data: ctx.getImageData(0, 0, dw, dh).data,
    width: dw,
    height: dh,
  };
}

/**
 * Extracts an upper-body/headwear square-padded RGB crop (default upper 72% of
 * person box, expanded 1.12× around top/sides so headscarf/abaya context stays
 * intact) resized to dstSize×dstSize RGBA pixels for MobileCLIP2.
 */
export function cropPersonUpperBodyRgba(
  source: FrameSource,
  personBbox: NormalizedBox,
  dstSize = 256,
  options?: {
    heightFraction?: number;
    expandFactor?: number;
  },
): RgbaImage {
  const heightFraction = options?.heightFraction ?? 0.72;
  const expandFactor = options?.expandFactor ?? 1.12;
  const { width: srcW, height: srcH } = getSourceDimensions(source);

  const roiH = personBbox[3] * heightFraction;
  const roiW = personBbox[2];
  const cx = (personBbox[0] + roiW / 2) * srcW;
  const cy = (personBbox[1] + roiH / 2) * srcH;
  const side = Math.max(1, Math.max(roiW * srcW, roiH * srcH) * expandFactor);

  // Bias upward slightly so headscarf crown & top of head are never clipped
  const sx = Math.max(0, Math.min(srcW - 1, cx - side / 2));
  const sy = Math.max(0, Math.min(srcH - 1, cy - side * 0.56));
  const sw = Math.max(1, Math.min(srcW - sx, side));
  const sh = Math.max(1, Math.min(srcH - sy, side));

  if (isRgbaImage(source)) {
    return {
      data: bilinearSampleRegion(source, sx, sy, sw, sh, dstSize, dstSize),
      width: dstSize,
      height: dstSize,
    };
  }

  const { ctx } = getCachedCanvas2D(dstSize, dstSize);
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, dstSize, dstSize);
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, dstSize, dstSize);
  return {
    data: ctx.getImageData(0, 0, dstSize, dstSize).data,
    width: dstSize,
    height: dstSize,
  };
}

export interface NchwConvertOptions {
  order: 'rgb' | 'bgr';
  scale?: number;
  mean?: [number, number, number];
  std?: [number, number, number];
}

interface NormalizationLuts {
  lut0: Float32Array;
  lut1: Float32Array;
  lut2: Float32Array;
}

const lutCache = new Map<string, NormalizationLuts>();

function getNormalizationLuts(options: NchwConvertOptions): NormalizationLuts {
  const scale = options.scale ?? 1;
  const mean = options.mean ?? [0, 0, 0];
  const std = options.std ?? [1, 1, 1];
  const key = `${scale}|${mean[0]},${mean[1]},${mean[2]}|${std[0]},${std[1]},${std[2]}`;
  const existing = lutCache.get(key);
  if (existing) return existing;

  const lut0 = new Float32Array(256);
  const lut1 = new Float32Array(256);
  const lut2 = new Float32Array(256);
  const invS0 = 1 / std[0];
  const invS1 = 1 / std[1];
  const invS2 = 1 / std[2];

  for (let v = 0; v < 256; v += 1) {
    const s = v * scale;
    lut0[v] = (s - mean[0]) * invS0;
    lut1[v] = (s - mean[1]) * invS1;
    lut2[v] = (s - mean[2]) * invS2;
  }

  const entry = { lut0, lut1, lut2 };
  if (lutCache.size > 32) {
    lutCache.clear();
  }
  lutCache.set(key, entry);
  return entry;
}

const scratchNchwPool = new Map<string, Float32Array>();

/**
 * Returns a reusable worker-local Float32Array scratch buffer to prevent
 * multi-megabyte GC churn during video scanning.
 */
export function getScratchNchwBuffer(key: string, length: number): Float32Array {
  const existing = scratchNchwPool.get(key);
  if (existing && existing.length === length) {
    return existing;
  }
  const fresh = new Float32Array(length);
  scratchNchwPool.set(key, fresh);
  return fresh;
}

/**
 * Converts interleaved RGBA uint8 pixels into a contiguous NCHW Float32Array slice
 * written directly into `out` starting at `offset` (used for zero-GC single & batched inference).
 */
export function rgbaToNchwFloat32Into(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: NchwConvertOptions,
  out: Float32Array,
  offset = 0,
): Float32Array {
  const planeSize = width * height;
  const isBgr = options.order === 'bgr';
  const c0Idx = isBgr ? 2 : 0;
  const c1Idx = 1;
  const c2Idx = isBgr ? 0 : 2;
  const { lut0, lut1, lut2 } = getNormalizationLuts(options);

  const off0 = offset;
  const off1 = offset + planeSize;
  const off2 = offset + planeSize * 2;

  for (let i = 0, p = 0; i < planeSize; i += 1, p += 4) {
    out[off0 + i] = lut0[rgba[p + c0Idx]];
    out[off1 + i] = lut1[rgba[p + c1Idx]];
    out[off2 + i] = lut2[rgba[p + c2Idx]];
  }

  return out;
}

/**
 * Converts interleaved RGBA uint8 pixels into a contiguous NCHW Float32Array `[1, 3, H, W]`.
 * `mean` and `std` are applied after scaling in the chosen `order`.
 */
export function rgbaToNchwFloat32(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: NchwConvertOptions,
  scratchKey?: string,
): Float32Array {
  const totalLen = 3 * width * height;
  const out = scratchKey
    ? getScratchNchwBuffer(scratchKey, totalLen)
    : new Float32Array(totalLen);
  return rgbaToNchwFloat32Into(rgba, width, height, options, out, 0);
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(''));
}

/**
 * Creates a small local-only JPEG data URL crop thumbnail for the track inspector sidebar.
 */
export async function createCropThumbnailDataUrl(
  source: ImageBitmap,
  normalizedBbox: NormalizedBox,
  maxSize = 96,
): Promise<string | undefined> {
  if (typeof OffscreenCanvas === 'undefined') return undefined;
  try {
    const sx = Math.max(0, Math.floor(normalizedBbox[0] * source.width));
    const sy = Math.max(0, Math.floor(normalizedBbox[1] * source.height));
    const sw = Math.max(1, Math.min(source.width - sx, Math.ceil(normalizedBbox[2] * source.width)));
    const sh = Math.max(1, Math.min(source.height - sy, Math.ceil(normalizedBbox[3] * source.height)));

    const scale = Math.min(1, maxSize / Math.max(sw, sh));
    const dw = Math.max(16, Math.round(sw * scale));
    const dh = Math.max(16, Math.round(sh * scale));

    const canvas = new OffscreenCanvas(dw, dh);
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, dw, dh);

    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.78 });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return `data:image/jpeg;base64,${uint8ToBase64(bytes)}`;
  } catch {
    return undefined;
  }
}
