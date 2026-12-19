import { describe, expect, it } from 'vitest';
import manifestJson from '../public/models-manifest.json';
import {
  MODEL_LIST,
  MODEL_REGISTRY,
  estimateDownloadBytes,
  formatBytes,
  getDefaultConfidenceThreshold,
  getRequiredModelIds,
  resolveModelIdForBackend,
} from '../src/config/models';
import type { ModelManifest } from '../src/types/pipeline';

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

  it('resolves native WebGPU FP16/Q4F16 models and falls back cleanly on WASM or failed WebGPU', () => {
    expect(
      getRequiredModelIds('women', 'standard', { webgpu: true, supportsF16: true }),
    ).toEqual([
      'person-seg-lite-fp16',
      'scrfd-2.5g',
      'fairface-q4f16',
      'mobileclip2-s0',
    ]);
    expect(
      getRequiredModelIds('women', 'standard', { webgpu: true, supportsF16: false }),
    ).toEqual([
      'person-seg-lite-fp16',
      'scrfd-2.5g',
      'fairface-q4',
      'mobileclip2-s0',
    ]);
    expect(
      getRequiredModelIds('women', 'high', { webgpu: true, supportsF16: true }),
    ).toEqual([
      'person-seg-high',
      'scrfd-10g',
      'fairface-fp16',
      'mobileclip2-s2',
    ]);
    expect(
      getRequiredModelIds('nsfw_awrah', 'standard', { webgpu: true, supportsF16: false }),
    ).toEqual(['nudenet-320n', 'segformer-clothes-fp16']);
    expect(
      resolveModelIdForBackend('person-seg-lite', {
        webgpu: true,
        failedWebgpuModels: new Set(['person-seg-lite-fp16']),
      }),
    ).toBe('person-seg-lite');
    expect(MODEL_REGISTRY['fairface-q8'].preferWasm).toBe(true);
    expect(MODEL_REGISTRY['segformer-clothes-q8'].preferWasm).toBe(true);
  });

  it('stores valid 64-character SHA-256 hex digests for all 16 models', () => {
    expect(MODEL_LIST).toHaveLength(16);
    for (const model of MODEL_LIST) {
      expect(model.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(model.url).toMatch(/^https:\/\/huggingface\.co\//);
      expect(model.approxBytes).toBeGreaterThan(0);
    }
  });

  it('keeps public/models-manifest.json in 1:1 parity with MODEL_REGISTRY', () => {
    const manifest = manifestJson as ModelManifest;
    const manifestIds = Object.keys(manifest.models).sort();
    const registryIds = Object.keys(MODEL_REGISTRY).sort();
    expect(manifestIds).toEqual(registryIds);

    for (const model of MODEL_LIST) {
      const entry = manifest.models[model.id];
      expect(entry.url).toBe(model.url);
      expect(entry.bytes).toBe(model.approxBytes);
      expect(entry.sha256).toBe(model.sha256);
      expect(entry.license).toBe(model.license);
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
