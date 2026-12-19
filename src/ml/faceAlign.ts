import type { NormalizedBox } from './nms';
import {
  cropAndResizeRgba,
  type FrameSource,
  type RgbaImage,
} from './preprocess';
import type { FaceLandmarks5 } from './detectors/yunet';

function isRgbaImage(source: FrameSource): source is RgbaImage {
  return 'data' in source && source.data instanceof Uint8ClampedArray;
}

/**
 * Computes in-plane eye roll angle (radians) from canonical 5-point landmarks
 * [leftEyeX, leftEyeY, rightEyeX, rightEyeY, ...]. Returns 0 when landmarks
 * are missing or degenerate.
 */
export function computeEyeRollAngleRad(
  landmarks: readonly number[] | undefined,
  srcW: number,
  srcH: number,
): number {
  if (!landmarks || landmarks.length < 4) return 0;
  const dx = (landmarks[2] - landmarks[0]) * srcW;
  const dy = (landmarks[3] - landmarks[1]) * srcH;
  if (Math.hypot(dx, dy) < 2) return 0;
  return Math.atan2(dy, dx);
}

function sampleRgbaRotated(
  src: RgbaImage,
  cx: number,
  cy: number,
  side: number,
  angleRad: number,
  dstSize: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(dstSize * dstSize * 4);
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);
  const scale = side / Math.max(1, dstSize);
  const half = dstSize / 2;

  for (let dy = 0; dy < dstSize; dy += 1) {
    const ry = (dy + 0.5 - half) * scale;
    const rowOut = dy * dstSize * 4;
    for (let dx = 0; dx < dstSize; dx += 1) {
      const rx = (dx + 0.5 - half) * scale;
      // Rotate destination offset back into source image coordinates
      const sx = cx + rx * cosA - ry * sinA;
      const sy = cy + rx * sinA + ry * cosA;

      const o = rowOut + dx * 4;
      if (sx < 0 || sx >= src.width - 1 || sy < 0 || sy >= src.height - 1) {
        out[o + 3] = 255;
        continue;
      }

      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = Math.min(src.width - 1, x0 + 1);
      const y1 = Math.min(src.height - 1, y0 + 1);
      const tx = sx - x0;
      const ty = sy - y0;

      const i00 = (y0 * src.width + x0) * 4;
      const i10 = (y0 * src.width + x1) * 4;
      const i01 = (y1 * src.width + x0) * 4;
      const i11 = (y1 * src.width + x1) * 4;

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
 * Extracts an upright, tightly framed face crop (`expandFactor = 1.15` default)
 * centered on facial features (minimizing dark hijab/background fabric) and
 * de-rotated using SCRFD's 5-point landmarks when eye roll is meaningful.
 */
export function cropAlignedFaceRgba(
  source: FrameSource,
  bbox: NormalizedBox,
  landmarks: FaceLandmarks5 | readonly number[] | undefined,
  dstSize = 224,
  expandFactor = 1.15,
): Uint8ClampedArray {
  const srcW = source.width;
  const srcH = source.height;
  const angleRad = computeEyeRollAngleRad(landmarks, srcW, srcH);

  // Skip rotation overhead when head is essentially upright or landmarks are extreme
  const shouldRotate = Math.abs(angleRad) >= 0.04 && Math.abs(angleRad) <= 1.25;
  if (!shouldRotate) {
    return cropAndResizeRgba(source, bbox, dstSize, dstSize, expandFactor);
  }

  const cx = (bbox[0] + bbox[2] / 2) * srcW;
  const cy = (bbox[1] + bbox[3] / 2) * srcH;
  const side = Math.max(
    1,
    Math.max(bbox[2] * srcW, bbox[3] * srcH) * expandFactor,
  );

  if (isRgbaImage(source)) {
    return sampleRgbaRotated(source, cx, cy, side, angleRad, dstSize);
  }

  if (typeof OffscreenCanvas === 'undefined') {
    return cropAndResizeRgba(source, bbox, dstSize, dstSize, expandFactor);
  }

  const canvas = new OffscreenCanvas(dstSize, dstSize);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return cropAndResizeRgba(source, bbox, dstSize, dstSize, expandFactor);
  }

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, dstSize, dstSize);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const scale = dstSize / side;
  ctx.save();
  ctx.translate(dstSize / 2, dstSize / 2);
  ctx.rotate(-angleRad);
  ctx.scale(scale, scale);
  ctx.translate(-cx, -cy);
  ctx.drawImage(source, 0, 0, srcW, srcH);
  ctx.restore();

  return ctx.getImageData(0, 0, dstSize, dstSize).data;
}
