import { describe, expect, it } from 'vitest';
import {
  decodeFairFaceLogits,
  decodeFairFaceLogitsBatch,
} from '../src/ml/detectors/fairface';
import {
  l2NormalizeFloat32,
  scoreMobileClip2Embedding,
} from '../src/ml/detectors/mobileclip2';
import {
  NUDENET_LABELS,
  decodeNudeNetOutputs,
} from '../src/ml/detectors/nudenet';
import { decodeRfDetrSegOutputs } from '../src/ml/detectors/rfDetrSeg';
import { decodeScrfdOutputs } from '../src/ml/detectors/scrfd';
import { decodeSegFormerClothesMasks } from '../src/ml/detectors/segformerClothes';
import { decodeYuNetOutputs } from '../src/ml/detectors/yunet';
import {
  computeEyeRollAngleRad,
  cropAlignedFaceRgba,
} from '../src/ml/faceAlign';
import { buildPersonAndFaceTracks } from '../src/ml/imagePipeline';
import { unionFaceBoxesIntoPersonDetection } from '../src/ml/maskUtils';
import {
  computeGIoU,
  computeIoU,
  float16BitsToFloat32,
  float32ToFloat16Bits,
  nonMaxSuppression,
} from '../src/ml/nms';
import {
  fitAndPadBottomRightRgba,
  rgbaToNchwFloat32,
  rgbaToNchwFloat32Into,
} from '../src/ml/preprocess';
import promptData from '../src/ml/prompts/mobileclip2Prompts.json';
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

  it('computes GIoU accurately for overlapping and disjoint boxes', () => {
    expect(computeGIoU([0.1, 0.1, 0.4, 0.4], [0.1, 0.1, 0.4, 0.4])).toBeCloseTo(1, 5);
    const disjoint = computeGIoU([0, 0, 0.2, 0.2], [0.4, 0, 0.2, 0.2]);
    expect(disjoint).toBeLessThan(0);
    expect(disjoint).toBeGreaterThan(-1);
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

describe('decodeFairFaceLogits', () => {
  it('classifies Female (index 0) and Male (index 1) from softmax probs and logits', () => {
    // CRITICAL: FairFace label order is inverted vs legacy GoogleNet!
    expect(decodeFairFaceLogits([0.9, 0.1]).gender).toBe('female');
    expect(decodeFairFaceLogits([0.15, 0.85]).gender).toBe('male');
    expect(decodeFairFaceLogits([0.52, 0.48]).gender).toBe('unknown');
    expect(decodeFairFaceLogits([2.5, -2.5]).gender).toBe('female');
    expect(decodeFairFaceLogits([-2.5, 2.5]).gender).toBe('male');

    const batch = decodeFairFaceLogitsBatch(
      new Float32Array([2.5, -2.5, -2.5, 2.5, 0.51, 0.49]),
      3,
    );
    expect(batch.map((p) => p.gender)).toEqual(['female', 'male', 'unknown']);
  });
});

describe('decodeScrfdOutputs', () => {
  it('decodes both 3D named (2.5g) and 2D numeric (10g) SCRFD outputs with 5 landmarks', () => {
    const rows8 = 80 * 80 * 2;
    const rows16 = 40 * 40 * 2;
    const rows32 = 20 * 20 * 2;

    const s8 = new Float32Array(rows8);
    const b8 = new Float32Array(rows8 * 4);
    const k8 = new Float32Array(rows8 * 10);

    // Cell (row=20, col=40), anchor 0 -> anchor=(320, 160)
    const idx = (20 * 80 + 40) * 2;
    s8[idx] = 0.92;
    b8[idx * 4 + 0] = 5; // left = 40px
    b8[idx * 4 + 1] = 6; // top = 48px
    b8[idx * 4 + 2] = 5; // right = 40px
    b8[idx * 4 + 3] = 6; // bottom = 48px
    k8[idx * 10 + 0] = -2; // left eye x = 304
    k8[idx * 10 + 1] = -1; // left eye y = 152
    k8[idx * 10 + 2] = 2; // right eye x = 336
    k8[idx * 10 + 3] = -1; // right eye y = 152

    // 3D shape (2.5g style)
    const faces3d = decodeScrfdOutputs(
      [
        { data: s8, dims: [1, rows8, 1] },
        { data: b8, dims: [1, rows8, 4] },
        { data: k8, dims: [1, rows8, 10] },
        { data: new Float32Array(rows16), dims: [1, rows16, 1] },
        { data: new Float32Array(rows32), dims: [1, rows32, 1] },
      ],
      { scaledW: 640, scaledH: 360, scoreThreshold: 0.5 },
    );
    expect(faces3d).toHaveLength(1);
    expect(faces3d[0].confidence).toBeCloseTo(0.92, 4);
    expect(faces3d[0].bbox[0]).toBeCloseTo(280 / 640, 3);
    expect(faces3d[0].bbox[1]).toBeCloseTo(112 / 360, 3);
    expect(faces3d[0].landmarks).toBeDefined();
    expect(faces3d[0].landmarks![0]).toBeCloseTo(304 / 640, 3);

    // 2D shape (10g style)
    const faces2d = decodeScrfdOutputs(
      [
        { data: s8, dims: [rows8, 1] },
        { data: b8, dims: [rows8, 4] },
        { data: k8, dims: [rows8, 10] },
      ],
      { scaledW: 640, scaledH: 360, scoreThreshold: 0.5 },
    );
    expect(faces2d).toHaveLength(1);
    expect(faces2d[0].landmarks![2]).toBeCloseTo(336 / 640, 3);
  });
});

describe('faceAlign and unionFaceBoxesIntoPersonDetection', () => {
  it('computes eye roll angle and returns aligned crops of exact target size', () => {
    const angle = computeEyeRollAngleRad([0.4, 0.4, 0.6, 0.5], 200, 200);
    expect(angle).toBeCloseTo(Math.atan2(20, 40), 4);

    const img = {
      width: 64,
      height: 64,
      data: new Uint8ClampedArray(64 * 64 * 4).fill(180),
    };
    const aligned = cropAlignedFaceRgba(
      img,
      [0.25, 0.25, 0.5, 0.5],
      [0.35, 0.4, 0.65, 0.5, 0.5, 0.55, 0.4, 0.65, 0.6, 0.7],
      32,
      1.15,
    );
    expect(aligned).toHaveLength(32 * 32 * 4);
  });

  it('expands person bbox & mask upward when face extends above a head-clipped silhouette', () => {
    const mask = {
      width: 20,
      height: 20,
      alphaData: new Uint8Array(400).fill(255),
    };
    const merged = unionFaceBoxesIntoPersonDetection(
      { bbox: [0.3, 0.35, 0.3, 0.55], mask },
      [[0.38, 0.18, 0.14, 0.18]],
      64,
    );
    expect(merged.bbox[1]).toBeLessThan(0.2);
    expect(merged.mask).toBeDefined();
    // Top-center pixel inside the expanded face ellipse should be fully opaque (255)
    const topCenterX = Math.floor(merged.mask!.width / 2);
    const topCenterY = Math.floor(merged.mask!.height * 0.12);
    expect(merged.mask!.alphaData[topCenterY * merged.mask!.width + topCenterX]).toBe(255);
  });

  it('uses fast in-place face-box union when expanded face lies inside person bbox', () => {
    const alphaData = new Uint8Array(40 * 40);
    alphaData[39 * 40 + 39] = 123;
    const merged = unionFaceBoxesIntoPersonDetection(
      { bbox: [0.1, 0.1, 0.6, 0.8], mask: { width: 40, height: 40, alphaData } },
      [[0.32, 0.2, 0.12, 0.14]],
      128,
    );
    expect(merged.bbox).toEqual([0.1, 0.1, 0.6, 0.8]);
    expect(merged.mask!.width).toBe(40);
    expect(merged.mask!.height).toBe(40);
    expect(merged.mask!.alphaData[39 * 40 + 39]).toBe(123);
    expect(merged.mask!.alphaData[8 * 40 + 18]).toBe(255);
  });

  it('supports direct sourceRect cropping and LUT-accelerated batch NCHW conversion', () => {
    const src = {
      width: 16,
      height: 16,
      data: new Uint8ClampedArray(16 * 16 * 4),
    };
    for (let y = 0; y < 16; y += 1) {
      for (let x = 0; x < 16; x += 1) {
        const o = (y * 16 + x) * 4;
        src.data[o] = x >= 8 ? 200 : 20;
        src.data[o + 1] = 100;
        src.data[o + 2] = 50;
        src.data[o + 3] = 255;
      }
    }
    const cropped = fitAndPadBottomRightRgba(src, 8, 8, [0.5, 0, 0.5, 1]);
    expect(cropped.scaledW).toBe(4);
    expect(cropped.scaledH).toBe(8);
    expect(cropped.rgba[0]).toBe(200);

    const nchwSingle = rgbaToNchwFloat32(cropped.rgba, 8, 8, {
      order: 'rgb',
      scale: 1 / 255,
      mean: [0.5, 0.5, 0.5],
      std: [0.5, 0.5, 0.5],
    });
    const batchBuf = new Float32Array(2 * 3 * 64);
    rgbaToNchwFloat32Into(
      cropped.rgba,
      8,
      8,
      {
        order: 'rgb',
        scale: 1 / 255,
        mean: [0.5, 0.5, 0.5],
        std: [0.5, 0.5, 0.5],
      },
      batchBuf,
      3 * 64,
    );
    expect(batchBuf[3 * 64]).toBeCloseTo(nchwSingle[0], 6);
    expect(batchBuf[3 * 64 + 64]).toBeCloseTo(nchwSingle[64], 6);
  });
});

describe('scoreMobileClip2Embedding', () => {
  it('detects hijabi female, unveiled female, and male headwear embeddings with accurate hijabProb', () => {
    const hijabVec = l2NormalizeFloat32(promptData.variants.s0.female_hijab[0].embedding);
    const hijabScore = scoreMobileClip2Embedding(hijabVec, 's0');
    expect(hijabScore.gender).toBe('female');
    expect(hijabScore.hijabProb).toBeGreaterThan(0.65);

    const unveiledVec = l2NormalizeFloat32(promptData.variants.s0.female_general[0].embedding);
    const unveiledScore = scoreMobileClip2Embedding(unveiledVec, 's0');
    expect(unveiledScore.gender).toBe('female');
    expect(unveiledScore.hijabProb).toBeLessThan(0.5);

    const maleKufiVec = l2NormalizeFloat32(promptData.variants.s2.male_headwear[0].embedding);
    const maleScore = scoreMobileClip2Embedding(maleKufiVec, 's2');
    expect(maleScore.gender).toBe('male');
    expect(maleScore.hijabProb).toBeLessThan(0.2);
  });
});

describe('decodeSegFormerClothesMasks', () => {
  it('extracts Hair, Arms, Legs, and Face CompactMasks from [1, 18, H, W] logits', () => {
    const H = 16;
    const W = 16;
    const plane = H * W;
    const logits = new Float32Array(18 * plane).fill(-2);

    // Paint Background (0) default
    for (let p = 0; p < plane; p += 1) logits[p] = 2;
    // Paint Hair (2) top block (4x6 = 24 px)
    for (let y = 1; y < 5; y += 1) {
      for (let x = 5; x < 11; x += 1) logits[2 * plane + y * W + x] = 6;
    }
    // Paint Left-arm (14) & Right-arm (15)
    for (let y = 6; y < 10; y += 1) {
      logits[14 * plane + y * W + 3] = 6;
      logits[15 * plane + y * W + 12] = 6;
    }

    const dets = decodeSegFormerClothesMasks({
      logits,
      dims: [1, 18, H, W],
      minAreaRatio: 0.01,
    });
    const labels = dets.map((d) => d.regionLabel).sort();
    expect(labels).toEqual(['AWRAH_ARMS', 'AWRAH_HAIR']);
    const hair = dets.find((d) => d.regionLabel === 'AWRAH_HAIR')!;
    expect(hair.mask.width).toBe(6);
    expect(hair.mask.height).toBe(4);
    expect(hair.mask.alphaData[0]).toBeGreaterThan(200);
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

  it('controls SegFormer pixel-accurate Awrah classes via nsfwExtraClasses and strictness', () => {
    const scan: ScanResult = {
      mediaId: 'm3',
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
          trackId: 'hair-1',
          kind: 'awrah_region',
          consensusGender: 'unknown',
          genderConfidence: 0.9,
          startSec: 0,
          endSec: 0,
          override: 'auto',
          keyframes: [{ timestampSec: 0, bbox: [0.3, 0.1, 0.2, 0.2], confidence: 0.9, regionLabel: 'AWRAH_HAIR' }],
        },
        {
          trackId: 'face-1',
          kind: 'awrah_region',
          consensusGender: 'unknown',
          genderConfidence: 0.9,
          startSec: 0,
          endSec: 0,
          override: 'auto',
          keyframes: [{ timestampSec: 0, bbox: [0.3, 0.2, 0.2, 0.2], confidence: 0.9, regionLabel: 'AWRAH_FACE' }],
        },
      ],
    };

    // Balanced with no extras: neither blurs automatically
    expect(resolveBlurRegionsForFrame(scan, baseConfig)).toHaveLength(0);
    // Toggling AWRAH_HAIR blurs hair only
    expect(
      resolveBlurRegionsForFrame(scan, { ...baseConfig, nsfwExtraClasses: ['AWRAH_HAIR'] }).map(
        (r) => r.trackId,
      ),
    ).toEqual(['hair-1']);
    // Strict mode enables AWRAH_HAIR/ARMS/LEGS automatically, keeping AWRAH_FACE explicit
    expect(
      resolveBlurRegionsForFrame(scan, { ...baseConfig, strictness: 'strict' }).map(
        (r) => r.trackId,
      ),
    ).toEqual(['hair-1']);
  });
});
