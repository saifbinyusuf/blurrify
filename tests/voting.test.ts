import { describe, expect, it } from 'vitest';
import {
  applyTemporalPaddingToTracks,
  computePaddedTrackInterval,
  isTrackActiveAtTimestamp,
  matchFacesToPersons,
  mergeTemporalIntervals,
  resolveTrackGenderConsensus,
} from '../src/ml/voting';
import { resolveBlurRegionsForFrame } from '../src/render/filterTracks';
import type {
  BlurRenderConfig,
  PersonTrack,
  ScanResult,
} from '../src/types/pipeline';

describe('matchFacesToPersons', () => {
  it('matches faces in the upper 62% to tightest enclosing person and rejects lower-body faces', () => {
    const persons = [
      { bbox: [0.05, 0.05, 0.9, 0.9] as [number, number, number, number] }, // large outer
      { bbox: [0.2, 0.1, 0.3, 0.8] as [number, number, number, number] }, // tight inner
    ];
    const faces = [
      { bbox: [0.28, 0.15, 0.12, 0.15] as [number, number, number, number] }, // upper of inner
      { bbox: [0.28, 0.65, 0.1, 0.1] as [number, number, number, number] }, // lower half -> unmatched
    ];

    const { personFaceIndices, unmatchedFaceIndices } = matchFacesToPersons(
      persons,
      faces,
    );
    expect(personFaceIndices[0]).toEqual([]);
    expect(personFaceIndices[1]).toEqual([0]);
    expect(unmatchedFaceIndices).toEqual([1]);
  });
});

describe('resolveTrackGenderConsensus', () => {
  it('weights votes by face confidence, gender confidence, and sqrt(area)', () => {
    // One large confident female view should outweigh two tiny noisy male glances
    const result = resolveTrackGenderConsensus([
      {
        timestampSec: 0.2,
        gender: 'male',
        faceConfidence: 0.45,
        genderConfidence: 0.6,
        faceAreaRatio: 0.002,
      },
      {
        timestampSec: 0.6,
        gender: 'male',
        faceConfidence: 0.45,
        genderConfidence: 0.6,
        faceAreaRatio: 0.002,
      },
      {
        timestampSec: 1.5,
        gender: 'female',
        faceConfidence: 0.95,
        genderConfidence: 0.96,
        faceAreaRatio: 0.04,
      },
    ]);
    expect(result.consensusGender).toBe('female');
    expect(result.voteCount).toBe(3);
    expect(result.voteScore).toBeGreaterThan(0.1);
    expect(result.genderConfidence).toBeGreaterThan(0.6);
  });

  it('returns unknown when there are no votes or score stays below threshold', () => {
    expect(resolveTrackGenderConsensus([]).consensusGender).toBe('unknown');
    expect(
      resolveTrackGenderConsensus([
        {
          timestampSec: 0,
          gender: 'unknown',
          faceConfidence: 0.8,
          genderConfidence: 0.5,
          faceAreaRatio: 0.03,
        },
      ]).consensusGender,
    ).toBe('unknown');

    expect(
      resolveTrackGenderConsensus(
        [
          {
            timestampSec: 0,
            gender: 'female',
            faceConfidence: 0.5,
            genderConfidence: 0.6,
            faceAreaRatio: 0.001,
          },
          {
            timestampSec: 0.2,
            gender: 'male',
            faceConfidence: 0.5,
            genderConfidence: 0.6,
            faceAreaRatio: 0.001,
          },
        ],
        0.015,
      ).consensusGender,
    ).toBe('unknown');
  });
});

describe('temporal padding and scene-cut boundary clamping', () => {
  const sampleTrack: PersonTrack = {
    trackId: 'person-1',
    kind: 'person',
    consensusGender: 'female',
    genderConfidence: 0.92,
    startSec: 2.2,
    endSec: 4.85,
    override: 'auto',
    keyframes: [
      { timestampSec: 2.2, bbox: [0.1, 0.1, 0.2, 0.6], confidence: 0.9 },
      { timestampSec: 4.85, bbox: [0.12, 0.1, 0.2, 0.6], confidence: 0.88 },
    ],
  };

  it('clamps lead/lag padding at shot scene cuts and [0, durationSec]', () => {
    const padded = computePaddedTrackInterval(2.2, 4.85, 0.5, [2.0, 5.0], 10.0);
    expect(padded.shotStartSec).toBe(2.0);
    expect(padded.shotEndSec).toBe(5.0);
    expect(padded.startSec).toBe(2.0); // clamped at cut 2.0 (not 1.7)
    expect(padded.endSec).toBe(5.0); // clamped at cut 5.0 (not 5.35)
    expect(padded.clippedByEndCut).toBe(true);

    const edge = computePaddedTrackInterval(0.1, 9.9, 0.5, [], 10.0);
    expect(edge.startSec).toBe(0);
    expect(edge.endSec).toBe(10.0);
    expect(edge.clippedByEndCut).toBe(false);
  });

  it('does not bleed Shot 1 padding onto Shot 2 cut frame while activating Shot 2 frame 1', () => {
    // Shot 1 track ends at 4.85, scene cut at 5.0, padded by 0.5s -> clamped to 5.0
    expect(
      isTrackActiveAtTimestamp(sampleTrack, 4.99, 0.5, [2.0, 5.0], 10.0),
    ).toBe(true);
    expect(
      isTrackActiveAtTimestamp(sampleTrack, 5.0, 0.5, [2.0, 5.0], 10.0),
    ).toBe(false);

    // Shot 2 track starts at 5.15, padded backward by 0.3s -> clamped to 5.0 (active on frame 1)
    const shot2Track: PersonTrack = {
      ...sampleTrack,
      trackId: 'person-2',
      keyframes: [
        { timestampSec: 5.15, bbox: [0.3, 0.1, 0.2, 0.6], confidence: 0.9 },
        { timestampSec: 7.0, bbox: [0.3, 0.1, 0.2, 0.6], confidence: 0.9 },
      ],
    };
    expect(
      isTrackActiveAtTimestamp(shot2Track, 5.0, 0.3, [5.0], 10.0),
    ).toBe(true);
    expect(
      isTrackActiveAtTimestamp(shot2Track, 4.95, 0.3, [5.0], 10.0),
    ).toBe(false);
  });

  it('recomputes padded bounds from immutable keyframes without compounding', () => {
    const first = applyTemporalPaddingToTracks([sampleTrack], 0.3, [2.0, 5.0], 10.0);
    expect(first[0].startSec).toBeCloseTo(2.0, 5);
    expect(first[0].endSec).toBeCloseTo(5.0, 5);

    const zero = applyTemporalPaddingToTracks(first, 0.0, [2.0, 5.0], 10.0);
    expect(zero[0].startSec).toBeCloseTo(2.2, 5);
    expect(zero[0].endSec).toBeCloseTo(4.85, 5);
  });

  it('merges overlapping, adjacent, unsorted, and tolerance-close intervals', () => {
    expect(
      mergeTemporalIntervals(
        [
          { startSec: 5.0, endSec: 6.0 },
          { startSec: 1.0, endSec: 2.5 },
          { startSec: 2.0, endSec: 3.0 },
          { startSec: 3.0, endSec: 3.5 },
        ],
        0,
      ),
    ).toEqual([
      { startSec: 1.0, endSec: 3.5 },
      { startSec: 5.0, endSec: 6.0 },
    ]);

    expect(
      mergeTemporalIntervals(
        [
          { startSec: 1.0, endSec: 2.0 },
          { startSec: 2.2, endSec: 3.0 },
        ],
        0.25,
      ),
    ).toEqual([{ startSec: 1.0, endSec: 3.0 }]);
  });

  it('gates video tracks in resolveBlurRegionsForFrame while leaving image mode unchanged', () => {
    const cfg: BlurRenderConfig = {
      style: 'gaussian',
      intensity: 75,
      maskPaddingPx: 8,
      temporalPaddingSec: 0.3,
      strictness: 'balanced',
      confidenceThreshold: 0.35,
      blurFemaleFaceInNsfwMode: false,
    };

    const videoScan: ScanResult = {
      mediaId: 'v1',
      durationSec: 10,
      width: 1920,
      height: 1080,
      fps: 30,
      preset: 'women',
      tier: 'standard',
      backend: 'webgpu',
      sceneCutTimestampsSec: [2.0, 5.0],
      tracks: [sampleTrack],
    };

    expect(resolveBlurRegionsForFrame(videoScan, cfg, 1.5)).toHaveLength(0);
    expect(resolveBlurRegionsForFrame(videoScan, cfg, 2.0)).toHaveLength(1);
    expect(resolveBlurRegionsForFrame(videoScan, cfg, 4.99)).toHaveLength(1);
    expect(resolveBlurRegionsForFrame(videoScan, cfg, 5.0)).toHaveLength(0);

    const imageScan: ScanResult = {
      ...videoScan,
      durationSec: 0,
      fps: 0,
      sceneCutTimestampsSec: [],
    };
    expect(resolveBlurRegionsForFrame(imageScan, cfg, 0)).toHaveLength(1);
  });
});
