import { describe, expect, it } from 'vitest';
import {
  MODEL_LIST,
  estimateDownloadBytes,
  formatBytes,
  getDefaultConfidenceThreshold,
  getRequiredModelIds,
} from '../src/config/models';

describe('getRequiredModelIds and estimateDownloadBytes', () => {
  it('selects YuNet (Standard) and SCRFD-10G (High) for all_faces', () => {
    expect(getRequiredModelIds('all_faces', 'standard')).toEqual(['yunet-2023mar']);
    expect(getRequiredModelIds('all_faces', 'high')).toEqual(['scrfd-10g']);
    expect(estimateDownloadBytes('all_faces', 'standard')).toBe(232_589);
  });

  it('pairs NudeNet 320n/640m with SegFormer-B2-Clothes for nsfw_awrah tiers', () => {
    expect(getRequiredModelIds('nsfw_awrah', 'standard')).toEqual([
      'nudenet-320n',
      'segformer-clothes-q8',
    ]);
    expect(getRequiredModelIds('nsfw_awrah', 'high')).toEqual([
      'nudenet-640m',
      'segformer-clothes-q8',
    ]);
    expect(estimateDownloadBytes('nsfw_awrah', 'high')).toBeGreaterThan(
      estimateDownloadBytes('nsfw_awrah', 'standard'),
    );
  });

  it('selects RF-DETR-Seg + SCRFD + FairFace ViT + MobileCLIP2 S0/S2 for women and men presets', () => {
    expect(getRequiredModelIds('women', 'standard')).toEqual([
      'person-seg-lite',
      'scrfd-2.5g',
      'fairface-q4',
      'mobileclip2-s0',
    ]);
    expect(getRequiredModelIds('men', 'high')).toEqual([
      'person-seg-high',
      'scrfd-10g',
      'fairface-q8',
      'mobileclip2-s2',
    ]);
  });

  it('stores valid 64-character SHA-256 hex digests for all 12 models', () => {
    expect(MODEL_LIST).toHaveLength(12);
    for (const model of MODEL_LIST) {
      expect(model.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(model.url).toMatch(/^https:\/\/huggingface\.co\//);
      expect(model.approxBytes).toBeGreaterThan(0);
    }
  });
});

describe('getDefaultConfidenceThreshold', () => {
  it('returns preset-tuned thresholds', () => {
    expect(getDefaultConfidenceThreshold('all_faces')).toBe(0.5);
    expect(getDefaultConfidenceThreshold('women')).toBe(0.35);
    expect(getDefaultConfidenceThreshold('men')).toBe(0.35);
    expect(getDefaultConfidenceThreshold('nsfw_awrah')).toBe(0.25);
  });
});

describe('formatBytes', () => {
  it('formats byte values cleanly', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(232_589)).toBe('227 KB');
    expect(formatBytes(12_150_158)).toBe('12 MB');
  });
});
