import type { PersonTrack, TrackGender } from '../types/pipeline';
import type { NormalizedBox } from './nms';

export interface GenderVoteObservation {
  timestampSec: number;
  gender: TrackGender;
  faceConfidence: number;
  genderConfidence?: number;
  faceAreaRatio: number;
}

export interface BodyGenderObservation {
  timestampSec: number;
  gender: TrackGender;
  confidence: number;
  femaleProb: number;
  maleProb: number;
  hijabProb: number;
  areaRatio: number;
}

export interface GenderConsensusResult {
  consensusGender: TrackGender;
  genderConfidence: number;
  voteScore: number;
  voteCount: number;
  hijabDetected?: boolean;
}

export interface TimeInterval {
  startSec: number;
  endSec: number;
}

export interface PaddedTrackInterval {
  startSec: number;
  endSec: number;
  shotStartSec: number;
  shotEndSec: number;
  clippedByEndCut: boolean;
}

export interface FaceToPersonMatchOptions {
  upperYRatio?: number;
  topToleranceRatio?: number;
  xToleranceRatio?: number;
}

/**
 * Matches each detected face to the tightest enclosing person bounding box whose
 * upper region contains the face center. Returns matched indices per person and
 * any unmatched face indices (useful as fallback face boxes).
 */
export function matchFacesToPersons<
  TPerson extends { bbox: NormalizedBox },
  TFace extends { bbox: NormalizedBox },
>(
  persons: readonly TPerson[],
  faces: readonly TFace[],
  options?: FaceToPersonMatchOptions,
): {
  personFaceIndices: number[][];
  unmatchedFaceIndices: number[];
} {
  const upperYRatio = options?.upperYRatio ?? 0.65;
  const topToleranceRatio = options?.topToleranceRatio ?? 0.22;
  const xToleranceRatio = options?.xToleranceRatio ?? 0.1;

  const personFaceIndices: number[][] = persons.map(() => []);
  const unmatchedFaceIndices: number[] = [];

  for (let fi = 0; fi < faces.length; fi += 1) {
    const fb = faces[fi].bbox;
    const fcx = fb[0] + fb[2] / 2;
    const fcy = fb[1] + fb[3] / 2;
    const faceArea = Math.max(0, fb[2]) * Math.max(0, fb[3]);

    let bestPersonIdx = -1;
    let bestScore = -1;

    for (let pi = 0; pi < persons.length; pi += 1) {
      const pb = persons[pi].bbox;
      const inX =
        fcx >= pb[0] - pb[2] * xToleranceRatio &&
        fcx <= pb[0] + pb[2] * (1 + xToleranceRatio);
      const inUpperY =
        fcy >= pb[1] - pb[3] * topToleranceRatio &&
        fcy <= pb[1] + pb[3] * upperYRatio;
      if (!inX || !inUpperY) continue;

      const personArea = Math.max(1e-5, pb[2] * pb[3]);
      const containmentScore = faceArea / personArea;
      if (containmentScore > bestScore) {
        bestScore = containmentScore;
        bestPersonIdx = pi;
      }
    }

    if (bestPersonIdx >= 0) {
      personFaceIndices[bestPersonIdx].push(fi);
    } else {
      unmatchedFaceIndices.push(fi);
    }
  }

  return { personFaceIndices, unmatchedFaceIndices };
}

/**
 * Signed confidence-weighted gender vote:
 *   sign * faceConfidence * genderConfidence * sqrt(faceAreaRatio)
 * where female = +1, male = -1, unknown = 0.
 */
export function computeGenderVoteWeight(obs: GenderVoteObservation): number {
  const sign =
    obs.gender === 'female' ? 1 : obs.gender === 'male' ? -1 : 0;
  if (sign === 0) return 0;
  const weight =
    Math.max(0, obs.faceConfidence) *
    Math.max(0, obs.genderConfidence ?? 1) *
    Math.sqrt(Math.max(1e-4, obs.faceAreaRatio));
  return sign * weight;
}

/**
 * Resolves bidirectional track-level gender consensus from all observations
 * accumulated across a track.
 */
export function resolveTrackGenderConsensus(
  observations: readonly GenderVoteObservation[],
  threshold = 0.015,
): GenderConsensusResult {
  let femaleWeight = 0;
  let maleWeight = 0;
  let femaleConfWeightedSum = 0;
  let maleConfWeightedSum = 0;
  let voteCount = 0;

  for (const obs of observations) {
    const signed = computeGenderVoteWeight(obs);
    if (signed === 0) continue;

    const absWeight = Math.abs(signed);
    const conf = Math.max(0, Math.min(1, obs.genderConfidence ?? obs.faceConfidence));
    voteCount += 1;

    if (signed > 0) {
      femaleWeight += absWeight;
      femaleConfWeightedSum += absWeight * conf;
    } else {
      maleWeight += absWeight;
      maleConfWeightedSum += absWeight * conf;
    }
  }

  const voteScore = femaleWeight - maleWeight;
  const totalWeight = femaleWeight + maleWeight;

  if (totalWeight <= 0 || Math.abs(voteScore) < threshold) {
    return {
      consensusGender: 'unknown',
      genderConfidence:
        totalWeight > 0 ? Math.max(femaleWeight, maleWeight) / totalWeight : 0,
      voteScore,
      voteCount,
    };
  }

  if (voteScore >= threshold) {
    const avgWinConf = femaleConfWeightedSum / femaleWeight;
    return {
      consensusGender: 'female',
      genderConfidence: Math.min(1, avgWinConf * (femaleWeight / totalWeight)),
      voteScore,
      voteCount,
    };
  }

  const avgWinConf = maleConfWeightedSum / maleWeight;
  return {
    consensusGender: 'male',
    genderConfidence: Math.min(1, avgWinConf * (maleWeight / totalWeight)),
    voteScore,
    voteCount,
  };
}

/**
 * Computes cosine similarity between two equal-length vectors.
 */
export function cosineSimilarity(
  a: readonly number[] | Float32Array,
  b: readonly number[] | Float32Array,
): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA * normB);
  return denom > 1e-8 ? dot / denom : 0;
}

/**
 * Modesty-safe dual-stream fusion combining:
 * - Stream A: Face-based gender votes (FairFace ViT on aligned tight face crops)
 * - Stream B: Body/headwear semantic votes (MobileCLIP2 zero-shot prompts on upper-body crops)
 *
 * When strong hijab/headscarf/abaya evidence is detected (meanHijabProb >= 0.62),
 * Stream B receives 75% weight so an occluded/shadowed face vote cannot wrongly
 * override a hijabi woman to male. When zero faces are detected, Stream B resolves
 * back-turned, niqabi, or motion-blurred tracks directly.
 */
export function resolveDualStreamGenderConsensus(
  faceObservations: readonly GenderVoteObservation[],
  bodyObservations: readonly BodyGenderObservation[],
  options?: {
    threshold?: number;
    hijabThreshold?: number;
  },
): GenderConsensusResult {
  const threshold = options?.threshold ?? 0.08;
  const hijabThreshold = options?.hijabThreshold ?? 0.62;

  // Stream A: normalized signed face score in [-1, +1]
  let faceFemaleW = 0;
  let faceMaleW = 0;
  let faceVotes = 0;
  for (const obs of faceObservations) {
    const signed = computeGenderVoteWeight(obs);
    if (signed === 0) continue;
    faceVotes += 1;
    if (signed > 0) faceFemaleW += signed;
    else faceMaleW += -signed;
  }
  const faceTotalW = faceFemaleW + faceMaleW;
  const faceScore = faceTotalW > 0 ? (faceFemaleW - faceMaleW) / faceTotalW : 0;
  const faceReliability = Math.min(1, faceTotalW / 0.12);

  // Stream B: normalized signed body/hijab score in [-1, +1] + mean hijab probability
  let bodyWeightedScore = 0;
  let bodyTotalW = 0;
  let hijabWeightedSum = 0;
  let bodyVotes = 0;
  for (const obs of bodyObservations) {
    const w = Math.max(0.05, Math.sqrt(Math.max(1e-4, obs.areaRatio)));
    const pDiff = obs.femaleProb - obs.maleProb; // [-1, +1]
    bodyWeightedScore += pDiff * w;
    hijabWeightedSum += obs.hijabProb * w;
    bodyTotalW += w;
    bodyVotes += 1;
  }
  const bodyScore = bodyTotalW > 0 ? bodyWeightedScore / bodyTotalW : 0;
  const meanHijabProb = bodyTotalW > 0 ? hijabWeightedSum / bodyTotalW : 0;
  const hijabDetected = meanHijabProb >= hijabThreshold;
  const bodyReliability = Math.min(1, bodyVotes / 2);

  const voteCount = faceVotes + bodyVotes;
  if (faceTotalW <= 0 && bodyTotalW <= 0) {
    return {
      consensusGender: 'unknown',
      genderConfidence: 0,
      voteScore: 0,
      voteCount: 0,
      hijabDetected: false,
    };
  }

  let fusedScore: number;
  if (faceTotalW <= 0) {
    fusedScore = bodyScore;
  } else if (bodyTotalW <= 0) {
    fusedScore = faceScore;
  } else {
    const baseBodyWeight = hijabDetected ? 0.75 : 0.45;
    const baseFaceWeight = 1 - baseBodyWeight;
    const wBody = baseBodyWeight * Math.max(0.25, bodyReliability);
    const wFace = baseFaceWeight * Math.max(0.25, faceReliability);
    const sumW = wBody + wFace;
    fusedScore = (bodyScore * wBody + faceScore * wFace) / sumW;

    // Additional safeguard: if strong hijab/niqab consensus agrees with modest confidence,
    // prevent borderline negative face noise from flipping the track to male.
    if (hijabDetected && meanHijabProb >= 0.72 && bodyScore > 0.2 && fusedScore < threshold) {
      fusedScore = Math.max(fusedScore, Math.min(0.65, bodyScore * 0.7));
    }
  }

  if (Math.abs(fusedScore) < threshold) {
    return {
      consensusGender: 'unknown',
      genderConfidence: Math.min(0.55, 0.5 + Math.abs(fusedScore) * 0.5),
      voteScore: fusedScore,
      voteCount,
      hijabDetected,
    };
  }

  const confidence = Math.min(1, Math.max(0.5, 0.5 + Math.abs(fusedScore) * 0.5));
  return {
    consensusGender: fusedScore >= threshold ? 'female' : 'male',
    genderConfidence: confidence,
    voteScore: fusedScore,
    voteCount,
    hijabDetected,
  };
}

export interface ReIdTrackCandidate {
  trackId: string;
  startSec: number;
  endSec: number;
  embedding: Float32Array | null;
  faceVotes: GenderVoteObservation[];
  bodyVotes: BodyGenderObservation[];
}

function hasSceneCutBetween(
  aEndSec: number,
  bStartSec: number,
  sceneCutTimestampsSec: readonly number[],
): boolean {
  const lo = Math.min(aEndSec, bStartSec);
  const hi = Math.max(aEndSec, bStartSec);
  for (const cut of sceneCutTimestampsSec) {
    if (cut > lo + 1e-4 && cut <= hi + 1e-4) {
      return true;
    }
  }
  return false;
}

/**
 * Links broken same-shot person tracklets whose visual embeddings match closely
 * (cosine similarity >= minSimilarity) across short temporal gaps (<= maxGapSec),
 * sharing attenuated gender observations so brief fast-motion breaks preserve votes.
 */
export function propagateSameShotReIdVotes(
  tracks: readonly ReIdTrackCandidate[],
  sceneCutTimestampsSec: readonly number[],
  options?: {
    maxGapSec?: number;
    minSimilarity?: number;
  },
): Map<string, { faceVotes: GenderVoteObservation[]; bodyVotes: BodyGenderObservation[] }> {
  const maxGapSec = options?.maxGapSec ?? 2.5;
  const minSimilarity = options?.minSimilarity ?? 0.82;

  const sorted = [...tracks].sort((a, b) => a.startSec - b.startSec);
  const parent = sorted.map((_, idx) => idx);

  const find = (i: number): number => {
    let cur = i;
    while (parent[cur] !== cur) {
      parent[cur] = parent[parent[cur]];
      cur = parent[cur];
    }
    return cur;
  };
  const unite = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  for (let i = 0; i < sorted.length; i += 1) {
    const a = sorted[i];
    if (!a.embedding) continue;
    for (let j = i + 1; j < sorted.length; j += 1) {
      const b = sorted[j];
      if (!b.embedding) continue;

      // Only merge non-overlapping sequential tracklets within maxGapSec
      const gap = b.startSec - a.endSec;
      if (gap < -0.15) continue;
      if (gap > maxGapSec) break;

      if (hasSceneCutBetween(a.endSec, b.startSec, sceneCutTimestampsSec)) {
        continue;
      }

      const sim = cosineSimilarity(a.embedding, b.embedding);
      if (sim >= minSimilarity) {
        unite(i, j);
      }
    }
  }

  const groupMembers = new Map<number, ReIdTrackCandidate[]>();
  for (let i = 0; i < sorted.length; i += 1) {
    const root = find(i);
    let list = groupMembers.get(root);
    if (!list) {
      list = [];
      groupMembers.set(root, list);
    }
    list.push(sorted[i]);
  }

  const result = new Map<
    string,
    { faceVotes: GenderVoteObservation[]; bodyVotes: BodyGenderObservation[] }
  >();

  for (const members of groupMembers.values()) {
    if (members.length === 1) {
      const single = members[0];
      result.set(single.trackId, {
        faceVotes: [...single.faceVotes],
        bodyVotes: [...single.bodyVotes],
      });
      continue;
    }

    const pooledFace: GenderVoteObservation[] = [];
    const pooledBody: BodyGenderObservation[] = [];
    for (const m of members) {
      pooledFace.push(...m.faceVotes);
      pooledBody.push(...m.bodyVotes);
    }
    for (const m of members) {
      result.set(m.trackId, {
        faceVotes: pooledFace,
        bodyVotes: pooledBody,
      });
    }
  }

  return result;
}

function sanitizeSceneCuts(
  sceneCutTimestampsSec: readonly number[],
  durationSec: number,
): number[] {
  const valid: number[] = [];
  for (const ts of sceneCutTimestampsSec) {
    if (Number.isFinite(ts) && ts > 0 && ts < durationSec) {
      valid.push(ts);
    }
  }
  valid.sort((a, b) => a - b);
  return valid;
}

export function findShotBounds(
  rawStartSec: number,
  rawEndSec: number,
  sceneCutTimestampsSec: readonly number[],
  durationSec: number,
): { shotStartSec: number; shotEndSec: number; clippedByEndCut: boolean } {
  const safeDuration = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0);
  const cuts = sanitizeSceneCuts(sceneCutTimestampsSec, safeDuration);

  let shotStartSec = 0;
  let shotEndSec = safeDuration;

  for (const cut of cuts) {
    if (cut <= rawStartSec + 1e-6) {
      shotStartSec = cut;
    } else if (cut > rawEndSec + 1e-6 && cut > shotStartSec) {
      shotEndSec = cut;
      break;
    }
  }

  const clippedByEndCut = shotEndSec < safeDuration - 1e-6;
  return { shotStartSec, shotEndSec, clippedByEndCut };
}

/**
 * Expands a track interval by +-temporalPaddingSec while clamping to its
 * containing shot boundaries (scene cuts) and [0, durationSec].
 */
export function computePaddedTrackInterval(
  rawStartSec: number,
  rawEndSec: number,
  temporalPaddingSec: number,
  sceneCutTimestampsSec: readonly number[],
  durationSec: number,
): PaddedTrackInterval {
  const safeDuration = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0);
  const pad = Math.max(0, Number.isFinite(temporalPaddingSec) ? temporalPaddingSec : 0);
  const safeRawStart = Math.max(0, Math.min(safeDuration, rawStartSec));
  const safeRawEnd = Math.max(safeRawStart, Math.min(safeDuration, rawEndSec));

  const { shotStartSec, shotEndSec, clippedByEndCut } = findShotBounds(
    safeRawStart,
    safeRawEnd,
    sceneCutTimestampsSec,
    safeDuration,
  );

  const startSec = Math.max(0, shotStartSec, safeRawStart - pad);
  const endSec = Math.max(
    startSec,
    Math.min(safeDuration, shotEndSec, safeRawEnd + pad),
  );

  return { startSec, endSec, shotStartSec, shotEndSec, clippedByEndCut };
}

function getTrackRawBounds(track: PersonTrack): { rawStartSec: number; rawEndSec: number } {
  if (track.keyframes.length === 0) {
    return { rawStartSec: track.startSec, rawEndSec: track.endSec };
  }
  let rawStartSec = track.keyframes[0].timestampSec;
  let rawEndSec = track.keyframes[0].timestampSec;
  for (let i = 1; i < track.keyframes.length; i += 1) {
    const ts = track.keyframes[i].timestampSec;
    if (ts < rawStartSec) rawStartSec = ts;
    if (ts > rawEndSec) rawEndSec = ts;
  }
  return { rawStartSec, rawEndSec };
}

/**
 * Returns shallow-copied tracks with startSec/endSec computed from immutable
 * keyframes expanded by +-temporalPaddingSec and clamped at scene cuts.
 */
export function applyTemporalPaddingToTracks(
  tracks: readonly PersonTrack[],
  temporalPaddingSec: number,
  sceneCutTimestampsSec: readonly number[],
  durationSec: number,
): PersonTrack[] {
  return tracks.map((track) => {
    const { rawStartSec, rawEndSec } = getTrackRawBounds(track);
    const padded = computePaddedTrackInterval(
      rawStartSec,
      rawEndSec,
      temporalPaddingSec,
      sceneCutTimestampsSec,
      durationSec,
    );
    return {
      ...track,
      startSec: padded.startSec,
      endSec: padded.endSec,
    };
  });
}

/**
 * Determines whether a track is active at timestampSec under temporalPaddingSec
 * and scene-cut boundaries. Tracks padded forward up to a scene cut are
 * excluded at the cut timestamp itself so Shot 1 does not bleed onto Shot 2.
 */
export function isTrackActiveAtTimestamp(
  track: PersonTrack,
  timestampSec: number,
  temporalPaddingSec: number,
  sceneCutTimestampsSec: readonly number[],
  durationSec: number,
): boolean {
  if (durationSec <= 0) return true;
  if (track.keyframes.length === 0) return false;

  const { rawStartSec, rawEndSec } = getTrackRawBounds(track);
  const interval = computePaddedTrackInterval(
    rawStartSec,
    rawEndSec,
    temporalPaddingSec,
    sceneCutTimestampsSec,
    durationSec,
  );

  if (timestampSec < interval.startSec - 1e-6) {
    return false;
  }

  if (interval.clippedByEndCut && rawEndSec < interval.shotEndSec - 1e-6) {
    return timestampSec < interval.endSec - 1e-6;
  }

  return timestampSec <= interval.endSec + 1e-6;
}

/**
 * Sorts and merges overlapping, adjacent, or tolerance-close time intervals.
 */
export function mergeTemporalIntervals(
  intervals: readonly TimeInterval[],
  gapToleranceSec = 0,
): TimeInterval[] {
  const tolerance = Math.max(0, Number.isFinite(gapToleranceSec) ? gapToleranceSec : 0);
  const valid = intervals
    .filter(
      (itv) =>
        Number.isFinite(itv.startSec) &&
        Number.isFinite(itv.endSec) &&
        itv.endSec >= itv.startSec,
    )
    .map((itv) => ({ startSec: itv.startSec, endSec: itv.endSec }))
    .sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);

  if (valid.length <= 1) return valid;

  const merged: TimeInterval[] = [valid[0]];
  for (let i = 1; i < valid.length; i += 1) {
    const next = valid[i];
    const current = merged[merged.length - 1];
    if (next.startSec <= current.endSec + tolerance) {
      current.endSec = Math.max(current.endSec, next.endSec);
    } else {
      merged.push(next);
    }
  }

  return merged;
}
