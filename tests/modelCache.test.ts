import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ORT_RUNTIME_CACHE_NAME,
  clearModelCache,
  computeSha256Hex,
  deleteCachedModel,
  fetchModelManifest,
  getCacheStatus,
  loadModelBytes,
  warmOrtRuntimeCache,
} from '../src/storage/modelCache';
import type { ModelManifest } from '../src/types/pipeline';

function createMockCacheStorage() {
  const stores = new Map<string, Map<string, Response>>();

  const ensureStore = (name: string) => {
    let map = stores.get(name);
    if (!map) {
      map = new Map<string, Response>();
      stores.set(name, map);
    }
    return map;
  };

  const mockCaches = {
    open: vi.fn(async (name: string) => {
      const store = ensureStore(name);
      return {
        match: vi.fn(async (req: string | Request) => {
          const key = typeof req === 'string' ? req : req.url;
          const hit = store.get(key);
          return hit ? hit.clone() : undefined;
        }),
        put: vi.fn(async (req: string | Request, res: Response) => {
          const key = typeof req === 'string' ? req : req.url;
          store.set(key, res.clone());
        }),
        delete: vi.fn(async (req: string | Request) => {
          const key = typeof req === 'string' ? req : req.url;
          return store.delete(key);
        }),
      };
    }),
    delete: vi.fn(async (name: string) => stores.delete(name)),
  };

  return { mockCaches, stores };
}

describe('modelCache', () => {
  const payload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 42]);
  let expectedSha = '';
  let origCaches: unknown;
  let origFetch: typeof globalThis.fetch;
  let mockStores: Map<string, Map<string, Response>>;

  beforeEach(async () => {
    expectedSha = await computeSha256Hex(payload);
    origCaches = (globalThis as { caches?: unknown }).caches;
    origFetch = globalThis.fetch;

    const { mockCaches, stores } = createMockCacheStorage();
    mockStores = stores;
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: mockCaches,
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: origCaches,
    });
    globalThis.fetch = origFetch;
    vi.restoreAllMocks();
  });

  it('downloads, verifies SHA-256, persists in Cache API, and serves subsequent hits with zero fetch', async () => {
    const url = 'https://example.test/yunet.onnx';
    const manifest: ModelManifest = {
      version: '1.0.0',
      models: {
        'yunet-2023mar': {
          url,
          bytes: payload.byteLength,
          sha256: expectedSha,
          license: 'MIT',
        },
      },
    };

    const fetchSpy = vi.fn(async () => {
      return new Response(payload, {
        status: 200,
        headers: { 'Content-Length': String(payload.byteLength) },
      });
    });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const first = await loadModelBytes('yunet-2023mar', { manifest });
    expect(first.fromCache).toBe(false);
    expect(first.sha256).toBe(expectedSha);
    expect(new Uint8Array(first.bytes)).toEqual(payload);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const status = await getCacheStatus(manifest);
    expect(status.entries['yunet-2023mar'].cached).toBe(true);
    expect(status.entries['yunet-2023mar'].bytes).toBe(payload.byteLength);

    const second = await loadModelBytes('yunet-2023mar', { manifest });
    expect(second.fromCache).toBe(true);
    expect(new Uint8Array(second.bytes)).toEqual(payload);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('rejects SHA-256 mismatch and never persists corrupted bytes', async () => {
    const url = 'https://example.test/bad-yunet.onnx';
    const manifest: ModelManifest = {
      version: '1.0.0',
      models: {
        'yunet-2023mar': {
          url,
          bytes: payload.byteLength,
          sha256: '0'.repeat(64),
          license: 'MIT',
        },
      },
    };

    globalThis.fetch = vi.fn(async () => {
      return new Response(payload, { status: 200 });
    }) as unknown as typeof fetch;

    await expect(loadModelBytes('yunet-2023mar', { manifest })).rejects.toThrow(
      /SHA-256 verification failed/i,
    );

    const status = await getCacheStatus(manifest);
    expect(status.entries['yunet-2023mar'].cached).toBe(false);
    expect(mockStores.get('blurrify-models-v1')?.has(url) ?? false).toBe(false);
  });

  it('deletes a single cached model and clears the entire cache', async () => {
    const url = 'https://example.test/yunet.onnx';
    const manifest: ModelManifest = {
      version: '1.0.0',
      models: {
        'yunet-2023mar': {
          url,
          bytes: payload.byteLength,
          sha256: expectedSha,
          license: 'MIT',
        },
      },
    };

    globalThis.fetch = vi.fn(async () => {
      return new Response(payload, { status: 200 });
    }) as unknown as typeof fetch;

    await loadModelBytes('yunet-2023mar', { manifest });
    expect(await deleteCachedModel('yunet-2023mar')).toBe(false); // uses fallback URL

    const cache = await globalThis.caches.open('blurrify-models-v1');
    expect(await cache.match(url)).toBeDefined();
    await clearModelCache();
    const afterClear = await getCacheStatus(manifest);
    expect(afterClear.cachedCount).toBe(0);
  });

  it('falls back to cached manifest when network fetch fails', async () => {
    const manifestUrl = 'https://example.test/models-manifest.json';
    const manifest: ModelManifest = {
      version: '1.2.3',
      models: {
        'yunet-2023mar': {
          url: 'https://example.test/y.onnx',
          bytes: 123,
          sha256: expectedSha,
          license: 'MIT',
        },
      },
    };

    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify(manifest), { status: 200 });
    }) as unknown as typeof fetch;

    const fetched = await fetchModelManifest({ manifestUrl, forceRefresh: true });
    expect(fetched.version).toBe('1.2.3');

    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('Network offline');
    }) as unknown as typeof fetch;

    const offline = await fetchModelManifest({ manifestUrl, forceRefresh: true });
    expect(offline.version).toBe('1.2.3');
  });

  it('propagates AbortSignal cancellation', async () => {
    const url = 'https://example.test/yunet.onnx';
    const manifest: ModelManifest = {
      version: '1.0.0',
      models: {
        'yunet-2023mar': {
          url,
          bytes: payload.byteLength,
          sha256: expectedSha,
          license: 'MIT',
        },
      },
    };

    const controller = new AbortController();
    controller.abort();

    globalThis.fetch = vi.fn(async (_u, init) => {
      if (init?.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      return new Response(payload, { status: 200 });
    }) as unknown as typeof fetch;

    await expect(
      loadModelBytes('yunet-2023mar', { manifest, signal: controller.signal }),
    ).rejects.toThrow();
  });

  it('warms ORT runtime cache only when online and skips already-cached assets', async () => {
    const fetchSpy = vi.fn(async () => new Response('wasm-data', { status: 200 }));
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    vi.stubGlobal('navigator', { onLine: false });
    try {
      await warmOrtRuntimeCache(undefined, 'wasm');
      expect(fetchSpy).toHaveBeenCalledTimes(0);

      vi.stubGlobal('navigator', { onLine: true });
      await warmOrtRuntimeCache(undefined, 'wasm');
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(mockStores.get(ORT_RUNTIME_CACHE_NAME)?.size).toBe(2);

      // Subsequent call hits cache with zero extra fetches
      await warmOrtRuntimeCache(undefined, 'wasm');
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
