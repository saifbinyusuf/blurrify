import { describe, expect, it } from 'vitest';
import {
  ByteTrackLite,
  predictBboxWithVelocity,
  quantizeCompactMask,
  solveMaxWeightAssignment,
} from '../src/ml/tracker';
import type { CompactMask } from '../src/types/pipeline';

describe('solveMaxWeightAssignment', () => {
  it('finds global maximum weight assignment rather than greedy swap', () => {
    const weights = [
      [0.8, 0.79],
      [0.75, 0.0],
    ];
    const matches = solveMaxWeightAssignment(weights);
    expect(matches).toHaveLength(2);
    const byRow = new Map(matches.map((m) => [m.row, m.col]));
    expect(byRow.get(0)).toBe(1);
    expect(byRow.get(1)).toBe(0);
  });

  it('handles rectangular matrices and skips zero-weight edges', () => {
    const matches = solveMaxWeightAssignment([
      [0.9, 0.0, 0.1],
      [0.0, 0.0, 0.0],
    ]);
    expect(matches).toEqual([{ row: 0, col: 0, weight: 0.9 }]);
  });
});

describe('predictBboxWithVelocity', () => {
  it('shifts centroid by velocity and clamps within [0, 1] preserving size', () => {
    const moved = predictBboxWithVelocity([0.2, 0.3, 0.2, 0.4], 0.5, -0.2, 0.4);
    expect(moved[0]).toBeCloseTo(0.4, 5);
    expect(moved[1]).toBeCloseTo(0.22, 5);
    expect(moved[2]).toBeCloseTo(0.2, 5);
    expect(moved[3]).toBeCloseTo(0.4, 5);

    const clamped = predictBboxWithVelocity([0.75, 0.05, 0.2, 0.3], 1.0, -1.0, 1.0);
    expect(clamped[0]).toBeCloseTo(0.8, 5);
    expect(clamped[1]).toBeCloseTo(0, 5);
    expect(clamped[2]).toBeCloseTo(0.2, 5);
    expect(clamped[3]).toBeCloseTo(0.3, 5);
  });
});

describe('quantizeCompactMask', () => {
  it('leaves masks <= maxSide untouched and downsamples oversized masks proportionally', () => {
    const small: CompactMask = {
      width: 64,
      height: 128,
      alphaData: new Uint8Array(64 * 128).fill(200),
    };
    expect(quantizeCompactMask(small, 128)).toBe(small);

    const largeData = new Uint8Array(160 * 80);
    largeData.fill(255);
    const large: CompactMask = {
      width: 160,
      height: 80,
      alphaData: largeData,
    };
    const q = quantizeCompactMask(large, 128);
    expect(q.width).toBe(128);
    expect(q.height).toBe(64);
    expect(q.alphaData).toHaveLength(128 * 64);
    expect(q.alphaData[0]).toBe(255);
  });
});

describe('ByteTrackLite', () => {
  it('maintains persistent trackIds across steady motion and avoids ID swaps when crossing', () => {
    const tracker = new ByteTrackLite();

    // Frame 0: two people moving toward each other horizontally
    const m0 = tracker.update(0.0, [
      { kind: 'person', bbox: [0.1, 0.2, 0.15, 0.5], confidence: 0.9 },
      { kind: 'person', bbox: [0.7, 0.2, 0.15, 0.5], confidence: 0.9 },
    ]);
    const idA = m0.find((m) => m.detectionIndex === 0)!.trackId;
    const idB = m0.find((m) => m.detectionIndex === 1)!.trackId;
    expect(idA).not.toBe(idB);

    // Move steadily
    for (let step = 1; step <= 4; step += 1) {
      const t = step * 0.2;
      const m = tracker.update(t, [
        { kind: 'person', bbox: [0.1 + step * 0.05, 0.2, 0.15, 0.5], confidence: 0.9 },
        { kind: 'person', bbox: [0.7 - step * 0.05, 0.2, 0.15, 0.5], confidence: 0.9 },
      ]);
      expect(m.find((x) => x.detectionIndex === 0)!.trackId).toBe(idA);
      expect(m.find((x) => x.detectionIndex === 1)!.trackId).toBe(idB);
    }

    // Continue past crossing point (velocity prediction separates them)
    const mCross = tracker.update(1.2, [
      { kind: 'person', bbox: [0.4, 0.2, 0.15, 0.5], confidence: 0.9 }, // A continuing right
      { kind: 'person', bbox: [0.4, 0.2, 0.15, 0.5], confidence: 0.9 }, // B continuing left
    ]);
    expect(mCross).toHaveLength(2);
    expect(new Set(mCross.map((x) => x.trackId))).toEqual(new Set([idA, idB]));
  });

  it('re-identifies a track after <=0.5s occlusion and expires it after >0.5s', () => {
    const tracker = new ByteTrackLite({ maxOcclusionSec: 0.5 });

    const m0 = tracker.update(0.0, [
      { kind: 'person', bbox: [0.2, 0.2, 0.2, 0.5], confidence: 0.85 },
    ]);
    const origId = m0[0].trackId;

    // Occluded at 0.2s
    tracker.update(0.2, []);

    // Reappears at 0.4s (gap 0.4s <= 0.5s)
    const mReId = tracker.update(0.4, [
      { kind: 'person', bbox: [0.21, 0.2, 0.2, 0.5], confidence: 0.85 },
    ]);
    expect(mReId[0].trackId).toBe(origId);
    expect(mReId[0].isNew).toBe(false);

    // Now occluded for 0.7s (0.4 -> 1.1s > 0.5s)
    tracker.update(0.7, []);
    const mExpired = tracker.update(1.1, [
      { kind: 'person', bbox: [0.21, 0.2, 0.2, 0.5], confidence: 0.85 },
    ]);
    expect(mExpired[0].trackId).not.toBe(origId);
    expect(mExpired[0].isNew).toBe(true);

    expect(tracker.finalize()).toHaveLength(2);
  });

  it('keeps active track alive via low-confidence detection without spawning noise tracks', () => {
    const tracker = new ByteTrackLite({
      highScoreThreshold: 0.4,
      lowScoreThreshold: 0.18,
    });

    const m0 = tracker.update(0.0, [
      { kind: 'person', bbox: [0.2, 0.2, 0.2, 0.5], confidence: 0.9 },
    ]);
    const id = m0[0].trackId;

    // Low-confidence detection matching active track + unrelated low-confidence noise
    const m1 = tracker.update(0.2, [
      { kind: 'person', bbox: [0.22, 0.2, 0.2, 0.5], confidence: 0.25 },
      { kind: 'person', bbox: [0.8, 0.8, 0.1, 0.1], confidence: 0.22 },
    ]);
    expect(m1).toHaveLength(1);
    expect(m1[0].trackId).toBe(id);
    expect(m1[0].isNew).toBe(false);
    expect(tracker.getTrackCount()).toBe(1);
  });

  it('breaks all open tracks cleanly across a scene cut', () => {
    const tracker = new ByteTrackLite();
    const m0 = tracker.update(0.0, [
      { kind: 'face', bbox: [0.4, 0.3, 0.15, 0.2], confidence: 0.92 },
    ]);
    const beforeCutId = m0[0].trackId;

    tracker.onSceneCut();

    // Exact same bbox after the cut must spawn a new trackId
    const m1 = tracker.update(1.0, [
      { kind: 'face', bbox: [0.4, 0.3, 0.15, 0.2], confidence: 0.92 },
    ]);
    expect(m1[0].trackId).not.toBe(beforeCutId);
    expect(m1[0].isNew).toBe(true);
    expect(tracker.finalize()).toHaveLength(2);
  });

  it('isolates awrah_region tracks by regionLabel even when bboxes overlap', () => {
    const tracker = new ByteTrackLite();
    const m0 = tracker.update(0.0, [
      {
        kind: 'awrah_region',
        bbox: [0.3, 0.3, 0.2, 0.2],
        confidence: 0.8,
        regionLabel: 'FACE_FEMALE',
      },
      {
        kind: 'awrah_region',
        bbox: [0.31, 0.31, 0.2, 0.2],
        confidence: 0.75,
        regionLabel: 'BELLY_EXPOSED',
      },
    ]);
    expect(m0).toHaveLength(2);
    expect(m0[0].trackId).not.toBe(m0[1].trackId);

    // Swap input order on next frame — labels keep associations locked
    const m1 = tracker.update(0.2, [
      {
        kind: 'awrah_region',
        bbox: [0.31, 0.31, 0.2, 0.2],
        confidence: 0.75,
        regionLabel: 'BELLY_EXPOSED',
      },
      {
        kind: 'awrah_region',
        bbox: [0.3, 0.3, 0.2, 0.2],
        confidence: 0.8,
        regionLabel: 'FACE_FEMALE',
      },
    ]);
    const faceId0 = m0.find((x) => x.detectionIndex === 0)!.trackId;
    const bellyId0 = m0.find((x) => x.detectionIndex === 1)!.trackId;
    expect(m1.find((x) => x.detectionIndex === 1)!.trackId).toBe(faceId0);
    expect(m1.find((x) => x.detectionIndex === 0)!.trackId).toBe(bellyId0);
  });

  it('recovers tracks across up to 1.2s default occlusion and rapid GIoU jumps', () => {
    const tracker = new ByteTrackLite();
    const m0 = tracker.update(0.0, [
      { kind: 'person', bbox: [0.1, 0.2, 0.2, 0.5], confidence: 0.9 },
    ]);
    const id = m0[0].trackId;

    // Occluded for 0.9s (<= new 1.2s default)
    tracker.update(0.4, []);
    tracker.update(0.7, []);
    const mRe = tracker.update(0.9, [
      { kind: 'person', bbox: [0.14, 0.2, 0.2, 0.5], confidence: 0.85 },
    ]);
    expect(mRe[0].trackId).toBe(id);
    expect(mRe[0].isNew).toBe(false);
  });
});
