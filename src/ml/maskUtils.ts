import type { CompactMask } from '../types/pipeline';
import { clamp01, clampNormalizedBox, unionNormalizedBoxes, type NormalizedBox } from './nms';

/**
 * Expands a face bounding box asymmetrically to fully cover forehead, hijab crown,
 * sides, and chin so clipped person silhouettes never expose a face or headscarf edge.
 */
export function expandFaceBoxForHeadwear(
  faceBox: NormalizedBox,
  options?: {
    padXRatio?: number;
    padTopRatio?: number;
    padBottomRatio?: number;
  },
): NormalizedBox {
  const padX = (options?.padXRatio ?? 0.22) * faceBox[2];
  const padTop = (options?.padTopRatio ?? 0.28) * faceBox[3];
  const padBottom = (options?.padBottomRatio ?? 0.16) * faceBox[3];
  return clampNormalizedBox(
    faceBox[0] - padX,
    faceBox[1] - padTop,
    faceBox[2] + padX * 2,
    faceBox[3] + padTop + padBottom,
  );
}

function sampleCompactMaskBilinear(
  mask: CompactMask,
  u: number,
  v: number,
): number {
  const { width, height, alphaData } = mask;
  if (u < 0 || u > 1 || v < 0 || v > 1) return 0;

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
  const bot =
    alphaData[y1 * width + x0] * (1 - tx) +
    alphaData[y1 * width + x1] * tx;
  return top * (1 - ty) + bot * ty;
}

/**
 * Computes a soft-edged rounded-ellipse alpha value in [0, 255] for a point
 * (nx, ny) inside an expanded face box.
 */
function computeHeadwearMaskAlpha(
  nx: number,
  ny: number,
  box: NormalizedBox,
): number {
  if (box[2] <= 0 || box[3] <= 0) return 0;
  // Normalized coordinates relative to box center in [-1, 1]
  const dx = ((nx - box[0]) / box[2]) * 2 - 1;
  const dy = ((ny - box[1]) / box[3]) * 2 - 1;
  if (Math.abs(dx) > 1.05 || Math.abs(dy) > 1.05) return 0;

  // Superellipse (p=3) hugs rounded headscarves & jawlines more tightly than a sharp box
  const r = Math.pow(Math.abs(dx) ** 3 + Math.abs(dy) ** 3, 1 / 3);
  if (r <= 0.88) return 255;
  if (r >= 1.05) return 0;
  const t = 1 - (r - 0.88) / (1.05 - 0.88);
  return Math.round(clamp01(t) * 255);
}

/**
 * Unions one or more matched face boxes (expanded for headwear coverage) directly
 * into a person detection's bounding box and CompactMask silhouette.
 */
export function unionFaceBoxesIntoPersonDetection(
  person: { bbox: NormalizedBox; mask?: CompactMask },
  faceBoxes: readonly NormalizedBox[],
  maxSide = 128,
): { bbox: NormalizedBox; mask?: CompactMask } {
  if (faceBoxes.length === 0) {
    return person;
  }

  const expandedFaces = faceBoxes.map((fb) => expandFaceBoxForHeadwear(fb));
  let mergedBbox = person.bbox;
  for (const ef of expandedFaces) {
    mergedBbox = unionNormalizedBoxes(mergedBbox, ef);
  }

  const mask = person.mask;
  if (
    !mask ||
    mask.width <= 0 ||
    mask.height <= 0 ||
    mask.alphaData.length !== mask.width * mask.height ||
    mergedBbox[2] <= 0 ||
    mergedBbox[3] <= 0
  ) {
    return { bbox: mergedBbox, mask: person.mask };
  }

  const mergedAspect = mergedBbox[2] / Math.max(1e-5, mergedBbox[3]);
  const safeMax = Math.max(16, Math.round(maxSide));
  let outW: number;
  let outH: number;
  if (mergedAspect >= 1) {
    outW = safeMax;
    outH = Math.max(16, Math.round(safeMax / mergedAspect));
  } else {
    outH = safeMax;
    outW = Math.max(16, Math.round(safeMax * mergedAspect));
  }

  const out = new Uint8Array(outW * outH);
  const pb = person.bbox;

  for (let y = 0; y < outH; y += 1) {
    const ny = mergedBbox[1] + ((y + 0.5) / outH) * mergedBbox[3];
    const pv = pb[3] > 0 ? (ny - pb[1]) / pb[3] : -1;
    const rowOffset = y * outW;

    for (let x = 0; x < outW; x += 1) {
      const nx = mergedBbox[0] + ((x + 0.5) / outW) * mergedBbox[2];
      const pu = pb[2] > 0 ? (nx - pb[0]) / pb[2] : -1;

      let alpha =
        pu >= 0 && pu <= 1 && pv >= 0 && pv <= 1
          ? Math.round(sampleCompactMaskBilinear(mask, pu, pv))
          : 0;

      for (let f = 0; f < expandedFaces.length; f += 1) {
        const faceAlpha = computeHeadwearMaskAlpha(nx, ny, expandedFaces[f]);
        if (faceAlpha > alpha) alpha = faceAlpha;
      }

      out[rowOffset + x] = alpha;
    }
  }

  return {
    bbox: mergedBbox,
    mask: { width: outW, height: outH, alphaData: out },
  };
}
