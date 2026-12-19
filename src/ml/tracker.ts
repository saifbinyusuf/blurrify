import type {
  CompactMask,
  DetectionKeyframe,
  PersonTrack,
} from '../types/pipeline';
import { clamp01, computeGIoU, computeIoU, type NormalizedBox } from './nms';

export interface TrackerDetectionInput {
  kind: PersonTrack['kind'];
  bbox: NormalizedBox;
  confidence: number;
  mask?: CompactMask;
  regionLabel?: string;
}

export interface TrackMatchResult {
  detectionIndex: number;
  trackId: string;
  isNew: boolean;
}

export interface ByteTrackLiteOptions {
  highScoreThreshold?: number;
  lowScoreThreshold?: number;
  stage1IoUThreshold?: number;
  stage2IoUThreshold?: number;
  maxOcclusionSec?: number;
  velocitySmoothing?: number;
  maxVelocityPerSec?: number;
  maxMaskSide?: number;
  trackIdPrefixMap?: Partial<Record<PersonTrack['kind'], string>>;
}

interface InternalTrack {
  trackId: string;
  kind: PersonTrack['kind'];
  regionLabel?: string;
  status: 'active' | 'lost';
  lastBbox: NormalizedBox;
  lastTimestampSec: number;
  vx: number;
  vy: number;
  hasVelocity: boolean;
  keyframes: DetectionKeyframe[];
}

const DEFAULT_PREFIX_MAP: Record<PersonTrack['kind'], string> = {
  person: 'person',
  face: 'face',
  awrah_region: 'awrah',
};

/**
 * Downsamples a CompactMask proportionally if either side exceeds maxSide,
 * returning the original mask untouched if it already fits within maxSide.
 */
export function quantizeCompactMask(
  mask: CompactMask,
  maxSide = 128,
): CompactMask {
  const safeMax = Math.max(16, Math.round(maxSide));
  if (mask.width <= safeMax && mask.height <= safeMax) {
    return mask;
  }

  const aspect = mask.width / Math.max(1, mask.height);
  let outW: number;
  let outH: number;
  if (aspect >= 1) {
    outW = safeMax;
    outH = Math.max(1, Math.round(safeMax / aspect));
  } else {
    outH = safeMax;
    outW = Math.max(1, Math.round(safeMax * aspect));
  }

  const alphaData = new Uint8Array(outW * outH);
  const srcW = mask.width;
  const srcH = mask.height;
  const src = mask.alphaData;

  for (let y = 0; y < outH; y += 1) {
    const sy = ((y + 0.5) * srcH) / outH - 0.5;
    const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(sy)));
    const y1 = Math.max(0, Math.min(srcH - 1, y0 + 1));
    const ty = Math.max(0, Math.min(1, sy - y0));

    for (let x = 0; x < outW; x += 1) {
      const sx = ((x + 0.5) * srcW) / outW - 0.5;
      const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(sx)));
      const x1 = Math.max(0, Math.min(srcW - 1, x0 + 1));
      const tx = Math.max(0, Math.min(1, sx - x0));

      const top = src[y0 * srcW + x0] * (1 - tx) + src[y0 * srcW + x1] * tx;
      const bot = src[y1 * srcW + x0] * (1 - tx) + src[y1 * srcW + x1] * tx;
      alphaData[y * outW + x] = Math.round(top * (1 - ty) + bot * ty);
    }
  }

  return { width: outW, height: outH, alphaData };
}

/**
 * Predicts a normalized bounding box shifted by linear centroid velocity over dtSec,
 * clamped to keep the box within [0, 1] while preserving width and height.
 */
export function predictBboxWithVelocity(
  bbox: NormalizedBox,
  vx: number,
  vy: number,
  dtSec: number,
): NormalizedBox {
  const w = Math.max(0, Math.min(1, bbox[2]));
  const h = Math.max(0, Math.min(1, bbox[3]));
  const cx = bbox[0] + bbox[2] / 2 + vx * dtSec;
  const cy = bbox[1] + bbox[3] / 2 + vy * dtSec;
  const maxX = Math.max(0, 1 - w);
  const maxY = Math.max(0, 1 - h);
  const x = Math.max(0, Math.min(maxX, cx - w / 2));
  const y = Math.max(0, Math.min(maxY, cy - h / 2));
  return [x, y, w, h];
}

/**
 * Kuhn-Munkres (Hungarian) maximum-weight assignment for non-negative R x C matrices.
 * Returns only assigned pairs with positive weight (> 0).
 */
export function solveMaxWeightAssignment(
  weights: readonly (readonly number[])[],
): Array<{ row: number; col: number; weight: number }> {
  const numRows = weights.length;
  if (numRows === 0) return [];
  const numCols = weights[0]?.length ?? 0;
  if (numCols === 0) return [];

  let maxWeight = 0;
  for (let r = 0; r < numRows; r += 1) {
    for (let c = 0; c < numCols; c += 1) {
      if (weights[r][c] > maxWeight) {
        maxWeight = weights[r][c];
      }
    }
  }
  if (maxWeight <= 0) return [];

  const n = Math.max(numRows, numCols);
  // 1-indexed arrays for classic Hungarian algorithm
  const u = new Float64Array(n + 1);
  const v = new Float64Array(n + 1);
  const p = new Int32Array(n + 1);
  const way = new Int32Array(n + 1);

  for (let i = 1; i <= n; i += 1) {
    p[0] = i;
    let j0 = 0;
    const minv = new Float64Array(n + 1);
    minv.fill(Number.POSITIVE_INFINITY);
    const used = new Uint8Array(n + 1);

    do {
      used[j0] = 1;
      const i0 = p[j0];
      let delta = Number.POSITIVE_INFINITY;
      let j1 = 0;

      for (let j = 1; j <= n; j += 1) {
        if (used[j]) continue;
        const w =
          i0 - 1 < numRows && j - 1 < numCols
            ? Math.max(0, weights[i0 - 1][j - 1])
            : 0;
        const cost = maxWeight - w;
        const cur = cost - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }

      for (let j = 0; j <= n; j += 1) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);

    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }

  const matches: Array<{ row: number; col: number; weight: number }> = [];
  for (let j = 1; j <= n; j += 1) {
    const r = p[j] - 1;
    const c = j - 1;
    if (r >= 0 && r < numRows && c >= 0 && c < numCols) {
      const w = weights[r][c];
      if (w > 0) {
        matches.push({ row: r, col: c, weight: w });
      }
    }
  }

  return matches;
}

function clampVelocity(v: number, limit: number): number {
  if (!Number.isFinite(v)) return 0;
  if (v > limit) return limit;
  if (v < -limit) return -limit;
  return v;
}

function isCompatible(track: InternalTrack, det: TrackerDetectionInput): boolean {
  if (track.kind !== det.kind) return false;
  if (track.kind === 'awrah_region' && track.regionLabel !== det.regionLabel) {
    return false;
  }
  return true;
}

export class ByteTrackLite {
  private readonly highScoreThreshold: number;
  private readonly lowScoreThreshold: number;
  private readonly stage1IoUThreshold: number;
  private readonly stage2IoUThreshold: number;
  private readonly maxOcclusionSec: number;
  private readonly velocitySmoothing: number;
  private readonly maxVelocityPerSec: number;
  private readonly maxMaskSide: number;
  private readonly prefixMap: Record<PersonTrack['kind'], string>;

  private openTracks: InternalTrack[] = [];
  private completedTracks: PersonTrack[] = [];
  private nextSeqByKind: Record<PersonTrack['kind'], number> = {
    person: 1,
    face: 1,
    awrah_region: 1,
  };
  private totalSpawned = 0;

  constructor(options?: ByteTrackLiteOptions) {
    this.highScoreThreshold = options?.highScoreThreshold ?? 0.4;
    this.lowScoreThreshold = options?.lowScoreThreshold ?? 0.18;
    this.stage1IoUThreshold = options?.stage1IoUThreshold ?? 0.2;
    this.stage2IoUThreshold = options?.stage2IoUThreshold ?? 0.15;
    this.maxOcclusionSec = options?.maxOcclusionSec ?? 1.2;
    this.velocitySmoothing = clamp01(options?.velocitySmoothing ?? 0.6);
    this.maxVelocityPerSec = options?.maxVelocityPerSec ?? 2.5;
    this.maxMaskSide = options?.maxMaskSide ?? 128;
    this.prefixMap = {
      ...DEFAULT_PREFIX_MAP,
      ...options?.trackIdPrefixMap,
    };
  }

  private toPersonTrack(track: InternalTrack): PersonTrack {
    const startSec = track.keyframes[0]?.timestampSec ?? track.lastTimestampSec;
    const endSec =
      track.keyframes[track.keyframes.length - 1]?.timestampSec ?? startSec;
    return {
      trackId: track.trackId,
      kind: track.kind,
      consensusGender: 'unknown',
      genderConfidence: 0,
      startSec,
      endSec,
      override: 'auto',
      keyframes: track.keyframes,
    };
  }

  private createKeyframe(
    timestampSec: number,
    det: TrackerDetectionInput,
  ): DetectionKeyframe {
    return {
      timestampSec,
      bbox: det.bbox,
      confidence: det.confidence,
      mask: det.mask ? quantizeCompactMask(det.mask, this.maxMaskSide) : undefined,
      regionLabel: det.regionLabel,
    };
  }

  private applyMatch(
    track: InternalTrack,
    det: TrackerDetectionInput,
    timestampSec: number,
  ): void {
    const dt = timestampSec - track.lastTimestampSec;
    if (dt > 1e-4) {
      const lastCx = track.lastBbox[0] + track.lastBbox[2] / 2;
      const lastCy = track.lastBbox[1] + track.lastBbox[3] / 2;
      const detCx = det.bbox[0] + det.bbox[2] / 2;
      const detCy = det.bbox[1] + det.bbox[3] / 2;
      const obsVx = clampVelocity((detCx - lastCx) / dt, this.maxVelocityPerSec);
      const obsVy = clampVelocity((detCy - lastCy) / dt, this.maxVelocityPerSec);

      if (!track.hasVelocity) {
        track.vx = obsVx;
        track.vy = obsVy;
        track.hasVelocity = true;
      } else {
        const a = this.velocitySmoothing;
        track.vx = clampVelocity(
          a * obsVx + (1 - a) * track.vx,
          this.maxVelocityPerSec,
        );
        track.vy = clampVelocity(
          a * obsVy + (1 - a) * track.vy,
          this.maxVelocityPerSec,
        );
      }
    }

    track.lastBbox = det.bbox;
    track.lastTimestampSec = timestampSec;
    track.status = 'active';
    track.keyframes.push(this.createKeyframe(timestampSec, det));
  }

  /**
   * Closes all currently open tracks at a hard scene cut so subsequent frames
   * cannot bridge track IDs across shot boundaries.
   */
  onSceneCut(): void {
    for (const track of this.openTracks) {
      this.completedTracks.push(this.toPersonTrack(track));
    }
    this.openTracks = [];
  }

  /**
   * Associates a sampled frame's detections against open tracks using two-stage
   * ByteTrack-lite Hungarian matching with linear velocity prediction.
   */
  update(
    timestampSec: number,
    detections: readonly TrackerDetectionInput[],
  ): TrackMatchResult[] {
    // Expire tracks that exceeded the occlusion gap window
    const surviving: InternalTrack[] = [];
    for (const track of this.openTracks) {
      if (
        track.status === 'lost' &&
        timestampSec - track.lastTimestampSec > this.maxOcclusionSec + 1e-6
      ) {
        this.completedTracks.push(this.toPersonTrack(track));
      } else {
        surviving.push(track);
      }
    }
    this.openTracks = surviving;

    const highIndices: number[] = [];
    const lowIndices: number[] = [];
    for (let i = 0; i < detections.length; i += 1) {
      const conf = detections[i].confidence;
      if (conf >= this.highScoreThreshold) {
        highIndices.push(i);
      } else if (conf >= this.lowScoreThreshold) {
        lowIndices.push(i);
      }
    }

    const results: TrackMatchResult[] = [];
    const matchedTrackIndices = new Set<number>();
    const matchedHighPositions = new Set<number>();

    // Stage 1: match all open tracks (active + lost) against high-confidence detections
    if (this.openTracks.length > 0 && highIndices.length > 0) {
      const weights: number[][] = this.openTracks.map((track) => {
        const dt = Math.max(
          0,
          Math.min(timestampSec - track.lastTimestampSec, this.maxOcclusionSec),
        );
        const predBox = predictBboxWithVelocity(
          track.lastBbox,
          track.vx,
          track.vy,
          dt,
        );
        const predCx = predBox[0] + predBox[2] / 2;
        const predCy = predBox[1] + predBox[3] / 2;

        return highIndices.map((detIdx) => {
          const det = detections[detIdx];
          if (!isCompatible(track, det)) return 0;

          const iouPred = computeIoU(predBox, det.bbox);
          const iouLast = computeIoU(track.lastBbox, det.bbox);
          const effectiveIoU = Math.max(iouPred, 0.92 * iouLast);
          const giou01 =
            (Math.max(
              computeGIoU(predBox, det.bbox),
              computeGIoU(track.lastBbox, det.bbox) * 0.92,
            ) +
              1) *
            0.5;

          const diag = Math.max(
            1e-4,
            Math.hypot(
              Math.max(predBox[2], det.bbox[2]),
              Math.max(predBox[3], det.bbox[3]),
            ),
          );
          const dist = Math.hypot(
            predCx - (det.bbox[0] + det.bbox[2] / 2),
            predCy - (det.bbox[1] + det.bbox[3] / 2),
          );
          const prox = Math.max(0, 1 - dist / (diag * 1.5));

          if (
            effectiveIoU >= this.stage1IoUThreshold ||
            (effectiveIoU >= 0.03 && prox >= 0.48) ||
            (giou01 >= 0.42 && prox >= 0.62)
          ) {
            return 0.6 * effectiveIoU + 0.15 * giou01 + 0.25 * prox;
          }
          return 0;
        });
      });

      const assignments = solveMaxWeightAssignment(weights);
      for (const { row, col } of assignments) {
        matchedTrackIndices.add(row);
        matchedHighPositions.add(col);
        const track = this.openTracks[row];
        const detIdx = highIndices[col];
        this.applyMatch(track, detections[detIdx], timestampSec);
        results.push({
          detectionIndex: detIdx,
          trackId: track.trackId,
          isNew: false,
        });
      }
    }

    // Stage 2: match remaining active (not lost) tracks against low-confidence detections
    const remainingActiveIndices: number[] = [];
    for (let ti = 0; ti < this.openTracks.length; ti += 1) {
      if (!matchedTrackIndices.has(ti) && this.openTracks[ti].status === 'active') {
        remainingActiveIndices.push(ti);
      }
    }

    if (remainingActiveIndices.length > 0 && lowIndices.length > 0) {
      const weights: number[][] = remainingActiveIndices.map((ti) => {
        const track = this.openTracks[ti];
        const dt = Math.max(
          0,
          Math.min(timestampSec - track.lastTimestampSec, this.maxOcclusionSec),
        );
        const predBox = predictBboxWithVelocity(
          track.lastBbox,
          track.vx,
          track.vy,
          dt,
        );

        return lowIndices.map((detIdx) => {
          const det = detections[detIdx];
          if (!isCompatible(track, det)) return 0;

          const iouPred = computeIoU(predBox, det.bbox);
          const iouLast = computeIoU(track.lastBbox, det.bbox);
          const effectiveIoU = Math.max(iouPred, 0.92 * iouLast);
          if (effectiveIoU >= this.stage2IoUThreshold) {
            return effectiveIoU;
          }
          const giou01 = (computeGIoU(predBox, det.bbox) + 1) * 0.5;
          const diag = Math.max(
            1e-4,
            Math.hypot(
              Math.max(predBox[2], det.bbox[2]),
              Math.max(predBox[3], det.bbox[3]),
            ),
          );
          const dist = Math.hypot(
            predBox[0] + predBox[2] / 2 - (det.bbox[0] + det.bbox[2] / 2),
            predBox[1] + predBox[3] / 2 - (det.bbox[1] + det.bbox[3] / 2),
          );
          const prox = Math.max(0, 1 - dist / (diag * 1.5));
          return giou01 >= 0.38 && prox >= 0.58 ? 0.5 * giou01 + 0.5 * prox : 0;
        });
      });

      const assignments = solveMaxWeightAssignment(weights);
      for (const { row, col } of assignments) {
        const ti = remainingActiveIndices[row];
        const detIdx = lowIndices[col];
        matchedTrackIndices.add(ti);
        const track = this.openTracks[ti];
        this.applyMatch(track, detections[detIdx], timestampSec);
        results.push({
          detectionIndex: detIdx,
          trackId: track.trackId,
          isNew: false,
        });
      }
    }

    // Mark unmatched open tracks as lost and damp velocity gently
    for (let ti = 0; ti < this.openTracks.length; ti += 1) {
      if (matchedTrackIndices.has(ti)) continue;
      const track = this.openTracks[ti];
      if (track.status === 'lost') {
        track.vx *= 0.85;
        track.vy *= 0.85;
      }
      track.status = 'lost';
    }

    // Spawn new tracks for unmatched high-confidence detections only
    for (let pos = 0; pos < highIndices.length; pos += 1) {
      if (matchedHighPositions.has(pos)) continue;
      const detIdx = highIndices[pos];
      const det = detections[detIdx];
      const prefix = this.prefixMap[det.kind];
      const seq = this.nextSeqByKind[det.kind];
      this.nextSeqByKind[det.kind] = seq + 1;
      const trackId = `${prefix}-${seq}`;
      this.totalSpawned += 1;

      this.openTracks.push({
        trackId,
        kind: det.kind,
        regionLabel: det.regionLabel,
        status: 'active',
        lastBbox: det.bbox,
        lastTimestampSec: timestampSec,
        vx: 0,
        vy: 0,
        hasVelocity: false,
        keyframes: [this.createKeyframe(timestampSec, det)],
      });

      results.push({
        detectionIndex: detIdx,
        trackId,
        isNew: true,
      });
    }

    return results;
  }

  getTrackCount(): number {
    return this.totalSpawned;
  }

  finalize(): PersonTrack[] {
    for (const track of this.openTracks) {
      this.completedTracks.push(this.toPersonTrack(track));
    }
    this.openTracks = [];

    return [...this.completedTracks].sort(
      (a, b) => a.startSec - b.startSec || a.trackId.localeCompare(b.trackId),
    );
  }
}
