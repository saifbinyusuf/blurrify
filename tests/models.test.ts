import { describe, expect, it } from 'vitest';
import {
  estimateDownloadBytes,
  formatBytes,
  getRequiredModelIds,
} from '../src/config/models';

describe('getRequiredModelIds and estimateDownloadBytes', () => {
  it('requires only YuNet for all_faces across both tiers', () => {
    expect(getRequiredModelIds('all_faces', 'standard')).toEqual(['yunet-2023mar']);
    expect(getRequiredModelIds('all_faces', 'high')).toEqual(['yunet-2023mar']);
    expect(estimateDownloadBytes('all_faces', 'standard')).toBe(356_000);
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
});

describe('formatBytes', () => {
  it('formats byte values cleanly', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(356_000)).toBe('348 KB');
    expect(formatBytes(10_500_000)).toBe('10 MB');
  });
});
