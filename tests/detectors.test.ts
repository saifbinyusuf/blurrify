import { describe, expect, it } from 'vitest';
import { decodeGenderLogits } from '../src/ml/detectors/gender';
import {
  NUDENET_LABELS,
  decodeNudeNetOutputs,
} from '../src/ml/detectors/nudenet';
import { decodeRfDetrSegOutputs } from '../src/ml/detectors/rfDetrSeg';
import { decodeYuNetOutputs } from '../src/ml/detectors/yunet';
import { buildPersonAndFaceTracks } from '../src/ml/imagePipeline';
import {
  computeIoU,
  float16BitsToFloat32,
  float32ToFloat16Bits,
  nonMaxSuppression,
} from '../src/ml/nms';
import { resolveBlurRegionsForFrame } from '../src/render/filterTracks';
import type { BlurRenderConfig, ScanResult } from '../src/types/pipeline';

describe('nms and float16 helpers', () => {
  it('computes IoU accurately and suppresses overlapping boxes', () => {
    expect(computeIoU([0, 0, 0.5, 0.5], [0, 0, 0.5, 0.5])).toBeCloseTo(1, 5);
    expect(computeIoU([0, 0, 0.2, 0.2], [0.5, 0.5, 0.2, 0.2])).toBe(0);

    const kept = nonMaxSuppression(
      [
        { bbox: [0.1, 0.1, 0.4, 0.4], confidence: 0.9 },
        { bbox: [0.12, 0.11, 0.39, 0.39], confidence: 0.7 },
        { bbox: [0.6, 0.6, 0.2, 0.2], confidence: 0.8 },
      ],
      0.5,
    );
    expect(kept).toHaveLength(2);
    expect(kept[0].confidence).toBe(0.9);
    expect(kept[1].confidence).toBe(0.8);
  });

  it('round-trips float32 <-> float16 bit patterns accurately', () => {
    const src = new Float32Array([0, 1, -1, 0.5, -2.25, 3.14, 128.5, -0.001]);
    const bits = float32ToFloat16Bits(src);
    const dst = float16BitsToFloat32(bits);
    for (let i = 0; i < src.length; i += 1) {
      expect(dst[i]).toBeCloseTo(src[i], 2);
    }
  });
});

describe('decodeYuNetOutputs', () => {
  it('decodes stride-8 face boxes and normalizes against scaled image dimensions', () => {
    const grid8 = 80 * 80;
    const grid16 = 40 * 40;
    const grid32 = 20 * 20;

    const cls_8 = new Float32Array(grid8);
    const obj_8 = new Float32Array(grid8);
    const bbox_8 = new Float32Array(grid8 * 4);

    // Place one strong face at (row=20, col=40) -> center (320, 160)
    const idx = 20 * 80 + 40;
    cls_8[idx] = 0.81;
    obj_8[idx] = 0.81;
    bbox_8[idx * 4 + 0] = 0; // dx
    bbox_8[idx * 4 + 1] = 0; // dy
    bbox_8[idx * 4 + 2] = Math.log(10); // w = 80px
    bbox_8[idx * 4 + 3] = Math.log(12); // h = 96px

    const faces = decodeYuNetOutputs(
      {
        cls_8,
        obj_8,
        bbox_8,
        cls_16: new Float32Array(grid16),
        obj_16: new Float32Array(grid16),
        bbox_16: new Float32Array(grid16 * 4),
        cls_32: new Float32Array(grid32),
        obj_32: new Float32Array(grid32),
        bbox_32: new Float32Array(grid32 * 4),
      },
      {
        padW: 640,
        padH: 640,
        scaledW: 640,
        scaledH: 360,
        scoreThreshold: 0.5,
      },
    );

    expect(faces).toHaveLength(1);
    expect(faces[0].confidence).toBeCloseTo(0.81, 4);
    expect(faces[0].bbox[0]).toBeCloseTo((320 - 40) / 640, 3);
    expect(faces[0].bbox[1]).toBeCloseTo((160 - 48) / 360, 3);
    expect(faces[0].bbox[2]).toBeCloseTo(80 / 640, 3);
    expect(faces[0].bbox[3]).toBeCloseTo(96 / 360, 3);
  });
});

describe('decodeGenderLogits', () => {
  it('classifies Male (index 0) and Female (index 1) from softmax probs and logits', () => {
    expect(decodeGenderLogits([0.1, 0.9]).gender).toBe('female');
    expect(decodeGenderLogits([0.85, 0.15]).gender).toBe('male');
    expect(decodeGenderLogits([0.52, 0.48]).gender).toBe('unknown');
    expect(decodeGenderLogits([-2.5, 2.5]).gender).toBe('female');
  });
});

describe('decodeRfDetrSegOutputs', () => {
  it('filters COCO class 1 (person) and produces a cropped CompactMask', () => {
    const Q = 2;
    const C = 91;
    const M = 16;

    const boxes = new Float32Array([
      0.5, 0.5, 0.4, 0.8, // query 0: person
      0.2, 0.2, 0.2, 0.2, // query 1: non-person (class 3 car)
    ]);
    const logits = new Float32Array(Q * C).fill(-5);
    logits[0 * C + 1] = 3.0; // person high score
    logits[1 * C + 3] = 4.0; // car high score (should be ignored)

    const masks = new Float32Array(Q * M * M).fill(-4);
    // Fill query 0 center with positive mask logits
    for (let y = 4; y < 12; y += 1) {
      for (let x = 5; x < 11; x += 1) {
        masks[y * M + x] = 4.0;
      }
    }

    const persons = decodeRfDetrSegOutputs({
      boxes,
      boxesDims: [1, Q, 4],
      logits,
      logitsDims: [1, Q, C],
      masks,
      masksDims: [1, Q, M, M],
      scoreThreshold: 0.3,
    });

    expect(persons).toHaveLength(1);
    expect(persons[0].confidence).toBeGreaterThan(0.9);
    expect(persons[0].mask).toBeDefined();
    expect(persons[0].mask!.alphaData.length).toBe(
      persons[0].mask!.width * persons[0].mask!.height,
    );
    const maxAlpha = Math.max(...persons[0].mask!.alphaData);
    expect(maxAlpha).toBeGreaterThan(200);
  });
});

describe('decodeNudeNetOutputs', () => {
  it('decodes exact 18-class NudeNet labels, unscales padding, and applies NMS', () => {
    expect(NUDENET_LABELS).toHaveLength(18);
    const numAnchors = 3;
    const numChannels = 22;
    const output = new Float32Array(numChannels * numAnchors);

    const setAnchor = (i: number, cx: number, cy: number, w: number, h: number, cls: number, score: number) => {
      output[0 * numAnchors + i] = cx;
      output[1 * numAnchors + i] = cy;
      output[2 * numAnchors + i] = w;
      output[3 * numAnchors + i] = h;
      output[(4 + cls) * numAnchors + i] = score;
    };

    // Anchor 0 & 1: overlapping BELLY_EXPOSED (class 13) -> NMS keeps 0
    setAnchor(0, 160, 120, 80, 60, 13, 0.88);
    setAnchor(1, 162, 121, 78, 58, 13, 0.65);
    // Anchor 2: FACE_FEMALE (class 1)
    setAnchor(2, 160, 40, 40, 40, 1, 0.77);

    const dets = decodeNudeNetOutputs({
      output,
      dims: [1, numChannels, numAnchors],
      inputSize: 320,
      scaledW: 320,
      scaledH: 200,
      scoreThreshold: 0.25,
    });

    expect(dets).toHaveLength(2);
    expect(dets[0].regionLabel).toBe('BELLY_EXPOSED');
    expect(dets[1].regionLabel).toBe('FACE_FEMALE');
    expect(dets[0].bbox[1]).toBeCloseTo((120 - 30) / 200, 3);
  });
});

describe('buildPersonAndFaceTracks & resolveBlurRegionsForFrame', () => {
  const baseConfig: BlurRenderConfig = {
    style: 'gaussian',
    intensity: 75,
    maskPaddingPx: 8,
    temporalPaddingSec: 0.3,
    strictness: 'balanced',
    confidenceThreshold: 0.35,
    blurFemaleFaceInNsfwMode: false,
    nsfwExtraClasses: [],
  };

  it('associates faces inside upper 50% of persons and keeps unmatched faces as fallback', () => {
    const tracks = buildPersonAndFaceTracks({
      persons: [
        { bbox: [0.1, 0.1, 0.3, 0.8], confidence: 0.9 },
        { bbox: [0.55, 0.15, 0.25, 0.7], confidence: 0.85 },
      ],
      facesWithGender: [
        {
          face: { bbox: [0.18, 0.14, 0.12, 0.16], confidence: 0.95 },
          prediction: { gender: 'female', confidence: 0.92, femaleProb: 0.92, maleProb: 0.08 },
        },
        {
          face: { bbox: [0.88, 0.1, 0.08, 0.1], confidence: 0.8 },
          prediction: { gender: 'male', confidence: 0.88, femaleProb: 0.12, maleProb: 0.88 },
        },
      ],
    });

    expect(tracks).toHaveLength(3);
    expect(tracks[0].consensusGender).toBe('female');
    expect(tracks[1].consensusGender).toBe('unknown'); // back turned
    expect(tracks[2].kind).toBe('face');
    expect(tracks[2].consensusGender).toBe('male');

    const scan: ScanResult = {
      mediaId: 'm1',
      durationSec: 0,
      width: 1000,
      height: 800,
      fps: 0,
      preset: 'women',
      tier: 'standard',
      backend: 'wasm_mt',
      sceneCutTimestampsSec: [],
      tracks,
    };

    // Balanced: only confirmed female
    expect(resolveBlurRegionsForFrame(scan, baseConfig).map((r) => r.trackId)).toEqual(['person-1']);

    // Strict: confirmed female + unknown person
    expect(
      resolveBlurRegionsForFrame(scan, { ...baseConfig, strictness: 'strict' }).map((r) => r.trackId),
    ).toEqual(['person-1', 'person-2']);

    // Overrides: force_unblur female, force_blur male fallback
    const overridden: ScanResult = {
      ...scan,
      tracks: scan.tracks.map((tr) =>
        tr.trackId === 'person-1'
          ? { ...tr, override: 'force_unblur' }
          : tr.trackId === 'face-fallback-2'
            ? { ...tr, override: 'force_blur' }
            : tr,
      ),
    };
    expect(resolveBlurRegionsForFrame(overridden, baseConfig).map((r) => r.trackId)).toEqual([
      'face-fallback-2',
    ]);
  });

  it('respects NSFW always-blur, FACE_FEMALE toggle, and extra modesty classes', () => {
    const scan: ScanResult = {
      mediaId: 'm2',
      durationSec: 0,
      width: 640,
      height: 640,
      fps: 0,
      preset: 'nsfw_awrah',
      tier: 'standard',
      backend: 'webgpu',
      sceneCutTimestampsSec: [],
      tracks: [
        {
          trackId: 't1',
          kind: 'awrah_region',
          consensusGender: 'female',
          genderConfidence: 0.9,
          startSec: 0,
          endSec: 0,
          override: 'auto',
          keyframes: [{ timestampSec: 0, bbox: [0.1, 0.1, 0.2, 0.2], confidence: 0.8, regionLabel: 'BELLY_EXPOSED' }],
        },
        {
          trackId: 't2',
          kind: 'awrah_region',
          consensusGender: 'female',
          genderConfidence: 0.9,
          startSec: 0,
          endSec: 0,
          override: 'auto',
          keyframes: [{ timestampSec: 0, bbox: [0.4, 0.1, 0.2, 0.2], confidence: 0.85, regionLabel: 'FACE_FEMALE' }],
        },
        {
          trackId: 't3',
          kind: 'awrah_region',
          consensusGender: 'unknown',
          genderConfidence: 0.7,
          startSec: 0,
          endSec: 0,
          override: 'auto',
          keyframes: [{ timestampSec: 0, bbox: [0.7, 0.7, 0.2, 0.2], confidence: 0.7, regionLabel: 'FEET_EXPOSED' }],
        },
      ],
    };

    expect(resolveBlurRegionsForFrame(scan, { ...baseConfig, confidenceThreshold: 0.25 }).map((r) => r.trackId)).toEqual(['t1']);

    expect(
      resolveBlurRegionsForFrame(scan, {
        ...baseConfig,
        confidenceThreshold: 0.25,
        blurFemaleFaceInNsfwMode: true,
        nsfwExtraClasses: ['FEET_EXPOSED'],
      }).map((r) => r.trackId),
    ).toEqual(['t1', 't2', 't3']);
  });
});
