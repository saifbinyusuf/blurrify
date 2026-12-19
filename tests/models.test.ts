import { describe, expect, it } from 'vitest';
import {
  MODEL_LIST,
  estimateDownloadBytes,
  formatBytes,
  getDefaultConfidenceThreshold,
  getRequiredModelIds,
} from '../src/config/models';

describe('getRequiredModelIds and estimateDownloadBytes', () => {
  it('requires only YuNet for all_faces across both tiers', () => {
    expect(getRequiredModelIds('all_faces', 'standard')).toEqual(['yunet-2023mar']);
    expect(getRequiredModelIds('all_faces', 'high')).toEqual(['yunet-2023mar']);
    expect(estimateDownloadBytes('all_faces', 'standard')).toBe(232_589);
  });

  it('selects NudeNet 320n vs 640m for nsfw_awrah tiers', () => {
    expect(getRequiredModelIds('nsfw_awrah', 'standard')).toEqual(['nudenet-320n']);
    expect(getRequiredModelIds('nsfw_awrah', 'high')).toEqual(['nudenet-640m']);
    expect(estimateDownloadBytes('nsfw_awrah', 'high')).toBeGreaterThan(
      estimateDownloadBytes('nsfw_awrah', 'standard'),
    );
  });

  it('selects person segmentation + face + gender models for women and men presets', () => {
    expect(getRequiredModelIds('women', 'standard')).toEqual([
      'person-seg-lite',
      'yunet-2023mar',
      'gender-lite',
    ]);
    expect(getRequiredModelIds('men', 'high')).toEqual([
      'person-seg-high',
      'yunet-2023mar',
      'gender-lite',
    ]);
  });

  it('stores valid 64-character SHA-256 hex digests for every model', () => {
    expect(MODEL_LIST).toHaveLength(6);
    for (const model of MODEL_LIST) {
      expect(model.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(model.url).toMatch(/^https:\/\/huggingface\.co\//);
      expect(model.approxBytes).toBeGreaterThan(0);
    }
  });
});

describe('getDefaultConfidenceThreshold', () => {
  it('returns preset-tuned thresholds', () => {
    expect(getDefaultConfidenceThreshold('all_faces')).toBe(0.6);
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
