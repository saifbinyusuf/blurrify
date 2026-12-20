import { BRAND } from '../config/brand';
import { MODEL_LIST, MODEL_REGISTRY, type ModelId } from '../config/models';
import type {
  ModelCacheEntryStatus,
  ModelCacheSummary,
  ModelDownloadProgress,
  ModelManifest,
  ModelManifestEntry,
} from '../types/pipeline';

export const MODEL_CACHE_NAME = BRAND.modelCacheName;
export const ORT_RUNTIME_CACHE_NAME = 'blurrify-ort-runtime-v1';

const HEADER_BYTES = 'X-Blurrify-Bytes';
const HEADER_SHA256 = 'X-Blurrify-Sha256';
const HEADER_MODEL_ID = 'X-Blurrify-Model-Id';
const HEADER_CACHED_AT = 'X-Blurrify-Cached-At';

function resolveOrigin(): string {
  if (typeof globalThis.location !== 'undefined' && globalThis.location.origin) {
    return globalThis.location.origin;
  }
  return 'http://localhost';
}

function resolveManifestUrl(overrideUrl?: string): string {
  const raw =
    overrideUrl ??
    (typeof import.meta !== 'undefined' &&
    import.meta.env &&
    typeof import.meta.env.VITE_MODELS_MANIFEST_URL === 'string' &&
    import.meta.env.VITE_MODELS_MANIFEST_URL.trim()
      ? import.meta.env.VITE_MODELS_MANIFEST_URL.trim()
      : BRAND.modelsManifestUrl);
  return new URL(raw, resolveOrigin()).href;
}

function hasCacheApi(): boolean {
  return typeof globalThis.caches !== 'undefined' && typeof globalThis.caches.open === 'function';
}

export function isModelCacheAvailable(): boolean {
  return hasCacheApi();
}

function buildFallbackManifest(): ModelManifest {
  const models: Record<string, ModelManifestEntry> = {};
  for (const entry of MODEL_LIST) {
    models[entry.id] = {
      url: entry.url,
      bytes: entry.approxBytes,
      sha256: entry.sha256,
      license: entry.license,
    };
  }
  return { version: '2.1.0', models };
}

function resolveEntryFromManifest(modelId: ModelId, manifest?: ModelManifest): ModelManifestEntry {
  const fromManifest = manifest?.models?.[modelId];
  if (fromManifest && fromManifest.url && fromManifest.sha256) {
    return fromManifest;
  }
  const fallback = MODEL_REGISTRY[modelId];
  return {
    url: fallback.url,
    bytes: fallback.approxBytes,
    sha256: fallback.sha256,
    license: fallback.license,
  };
}

/**
 * Computes the lowercase hexadecimal SHA-256 digest of a buffer using Web Crypto.
 */
export async function computeSha256Hex(buffer: ArrayBuffer | Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || typeof subtle.digest !== 'function') {
    throw new Error(
      'Web Crypto SHA-256 verification is unavailable. Open blurrify over HTTPS or localhost.',
    );
  }
  const view =
    buffer instanceof Uint8Array
      ? new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
      : new Uint8Array(buffer);
  const digestBuffer = await subtle.digest('SHA-256', view as BufferSource);
  const digestBytes = new Uint8Array(digestBuffer);
  let hex = '';
  for (let i = 0; i < digestBytes.length; i += 1) {
    hex += digestBytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Fetches the model manifest (caching it in Cache API for offline fallback).
 */
export async function fetchModelManifest(options?: {
  forceRefresh?: boolean;
  manifestUrl?: string;
  signal?: AbortSignal;
}): Promise<ModelManifest> {
  const manifestUrl = resolveManifestUrl(options?.manifestUrl);
  const cacheAvailable = hasCacheApi();

  if (!options?.forceRefresh && cacheAvailable && typeof navigator !== 'undefined' && !navigator.onLine) {
    const cache = await globalThis.caches.open(MODEL_CACHE_NAME);
    const cached = await cache.match(manifestUrl);
    if (cached) {
      return (await cached.json()) as ModelManifest;
    }
    return buildFallbackManifest();
  }

  try {
    const response = await fetch(manifestUrl, {
      mode: 'cors',
      credentials: 'omit',
      cache: options?.forceRefresh ? 'no-cache' : 'default',
      signal: options?.signal,
    });
    if (!response.ok) {
      throw new Error(`Manifest request failed with HTTP ${response.status}`);
    }
    const text = await response.text();
    const parsed = JSON.parse(text) as ModelManifest;
    if (!parsed || typeof parsed !== 'object' || !parsed.models) {
      throw new Error('Invalid models manifest structure');
    }
    if (cacheAvailable) {
      try {
        const cache = await globalThis.caches.open(MODEL_CACHE_NAME);
        await cache.put(
          manifestUrl,
          new Response(text, {
            status: 200,
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
          }),
        );
      } catch {
        // Non-fatal: manifest still returned in memory
      }
    }
    return parsed;
  } catch (err) {
    if (options?.signal?.aborted) {
      throw err;
    }
    if (cacheAvailable) {
      try {
        const cache = await globalThis.caches.open(MODEL_CACHE_NAME);
        const cached = await cache.match(manifestUrl);
        if (cached) {
          return (await cached.json()) as ModelManifest;
        }
      } catch {
        // Fall through to bundled registry defaults
      }
    }
    return buildFallbackManifest();
  }
}

/**
 * Reads Cache API status for every model in the registry.
 */
export async function getCacheStatus(manifest?: ModelManifest): Promise<ModelCacheSummary> {
  const activeManifest = manifest ?? buildFallbackManifest();
  const cacheAvailable = hasCacheApi();
  const entries: Record<string, ModelCacheEntryStatus> = {};
  let cachedCount = 0;
  let cachedBytes = 0;
  let totalBytes = 0;

  const cache = cacheAvailable ? await globalThis.caches.open(MODEL_CACHE_NAME) : null;

  for (const model of MODEL_LIST) {
    const manifestEntry = resolveEntryFromManifest(model.id, activeManifest);
    totalBytes += manifestEntry.bytes;

    let cached = false;
    let bytes = 0;
    let sha256: string | null = null;
    let cachedAt: string | null = null;

    if (cache) {
      const response = await cache.match(manifestEntry.url);
      if (response) {
        const storedSha = response.headers.get(HEADER_SHA256);
        const storedBytes = Number(response.headers.get(HEADER_BYTES) ?? 0);
        const storedAt = response.headers.get(HEADER_CACHED_AT);
        const shaValid =
          !storedSha ||
          storedSha.toLowerCase() === manifestEntry.sha256.toLowerCase();

        if (shaValid) {
          cached = true;
          bytes = Number.isFinite(storedBytes) && storedBytes > 0 ? storedBytes : manifestEntry.bytes;
          sha256 = storedSha;
          cachedAt = storedAt;
          cachedCount += 1;
          cachedBytes += bytes;
        }
      }
    }

    entries[model.id] = {
      modelId: model.id,
      cached,
      bytes,
      expectedBytes: manifestEntry.bytes,
      sha256,
      cachedAt,
      url: manifestEntry.url,
      license: manifestEntry.license,
    };
  }

  return {
    cacheAvailable,
    entries,
    cachedCount,
    totalCount: MODEL_LIST.length,
    cachedBytes,
    totalBytes,
  };
}

function concatChunks(chunks: Uint8Array[], totalLength: number): Uint8Array {
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

/**
 * Loads an ONNX model's bytes from Cache API when available & SHA-256 matches,
 * otherwise streams it from Hugging Face Hub, verifies SHA-256, and persists it.
 */
export async function loadModelBytes(
  modelId: ModelId,
  options?: {
    onProgress?: (progress: ModelDownloadProgress) => void;
    signal?: AbortSignal;
    manifest?: ModelManifest;
  },
): Promise<{
  bytes: ArrayBuffer;
  fromCache: boolean;
  sha256: string;
  totalBytes: number;
}> {
  const manifest = options?.manifest ?? (await fetchModelManifest({ signal: options?.signal }));
  const entry = resolveEntryFromManifest(modelId, manifest);
  const expectedSha = entry.sha256.toLowerCase();
  const cacheAvailable = hasCacheApi();
  const cache = cacheAvailable ? await globalThis.caches.open(MODEL_CACHE_NAME) : null;

  if (cache) {
    const cachedResponse = await cache.match(entry.url);
    if (cachedResponse) {
      const storedSha = cachedResponse.headers.get(HEADER_SHA256)?.toLowerCase() ?? null;
      if (storedSha === expectedSha) {
        const buffer = await cachedResponse.arrayBuffer();
        const totalBytes = buffer.byteLength;
        options?.onProgress?.({
          modelId,
          loadedBytes: totalBytes,
          totalBytes,
          percent: 100,
          fromCache: true,
        });
        return {
          bytes: buffer,
          fromCache: true,
          sha256: storedSha,
          totalBytes,
        };
      }
      // Stale or mismatched cached entry: verify actual hash or evict and re-download
      const buffer = await cachedResponse.arrayBuffer();
      const actualCachedSha = await computeSha256Hex(buffer);
      if (actualCachedSha === expectedSha) {
        options?.onProgress?.({
          modelId,
          loadedBytes: buffer.byteLength,
          totalBytes: buffer.byteLength,
          percent: 100,
          fromCache: true,
        });
        return {
          bytes: buffer,
          fromCache: true,
          sha256: actualCachedSha,
          totalBytes: buffer.byteLength,
        };
      }
      await cache.delete(entry.url);
    }
  }

  options?.onProgress?.({
    modelId,
    loadedBytes: 0,
    totalBytes: entry.bytes,
    percent: 0,
    fromCache: false,
  });

  const response = await fetch(entry.url, {
    mode: 'cors',
    credentials: 'omit',
    signal: options?.signal,
  });

  if (!response.ok) {
    throw new Error(
      `Failed to download model "${modelId}" (HTTP ${response.status} ${response.statusText})`,
    );
  }

  const headerLength = Number(response.headers.get('content-length') ?? 0);
  const totalBytes = Number.isFinite(headerLength) && headerLength > 0 ? headerLength : entry.bytes;

  let merged: Uint8Array;
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let loadedBytes = 0;
    let lastEmitMs = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          chunks.push(value);
          loadedBytes += value.byteLength;
          const now = Date.now();
          if (now - lastEmitMs >= 80 || loadedBytes >= totalBytes) {
            lastEmitMs = now;
            const percent =
              totalBytes > 0 ? Math.min(99, Math.round((loadedBytes / totalBytes) * 100)) : 0;
            options?.onProgress?.({
              modelId,
              loadedBytes,
              totalBytes: Math.max(totalBytes, loadedBytes),
              percent,
              fromCache: false,
            });
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    merged = concatChunks(chunks, loadedBytes);
  } else {
    const rawBuffer = await response.arrayBuffer();
    merged = new Uint8Array(rawBuffer);
  }

  const actualSha = await computeSha256Hex(merged);
  if (actualSha !== expectedSha) {
    throw new Error(
      `SHA-256 verification failed for model "${modelId}": expected ${expectedSha.slice(0, 12)}…, got ${actualSha.slice(0, 12)}…`,
    );
  }

  const finalBytes = merged.byteLength;
  if (cache) {
    try {
      await cache.put(
        entry.url,
        new Response(merged as unknown as BodyInit, {
          status: 200,
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(finalBytes),
            [HEADER_MODEL_ID]: modelId,
            [HEADER_SHA256]: actualSha,
            [HEADER_BYTES]: String(finalBytes),
            [HEADER_CACHED_AT]: new Date().toISOString(),
          },
        }),
      );
    } catch {
      // Non-fatal if storage quota is full; caller still receives verified bytes
    }
  }

  options?.onProgress?.({
    modelId,
    loadedBytes: finalBytes,
    totalBytes: finalBytes,
    percent: 100,
    fromCache: false,
  });

  const outBuffer =
    merged.byteOffset === 0 && merged.byteLength === merged.buffer.byteLength
      ? (merged.buffer as ArrayBuffer)
      : (merged.buffer.slice(
          merged.byteOffset,
          merged.byteOffset + merged.byteLength,
        ) as ArrayBuffer);

  return {
    bytes: outBuffer,
    fromCache: false,
    sha256: actualSha,
    totalBytes: finalBytes,
  };
}

/**
 * Inspects Cache API upfront to determine which required models actually need
 * to be downloaded so a single aggregated progress pass can be displayed.
 */
export interface PlannedModelDownload {
  modelId: ModelId;
  bytes: number;
}

export interface ModelDownloadPlan {
  manifest: ModelManifest;
  modelsToDownload: PlannedModelDownload[];
  cachedModelIds: ModelId[];
  totalDownloadBytes: number;
}

export async function planModelDownloads(
  modelIds: readonly ModelId[],
  options?: {
    manifest?: ModelManifest;
    skipModelIds?: ReadonlySet<ModelId>;
    signal?: AbortSignal;
  },
): Promise<ModelDownloadPlan> {
  const uniqueIds = Array.from(new Set(modelIds));
  const manifest = options?.manifest ?? (await fetchModelManifest({ signal: options?.signal }));
  const cache = hasCacheApi() ? await globalThis.caches.open(MODEL_CACHE_NAME) : null;

  const modelsToDownload: PlannedModelDownload[] = [];
  const cachedModelIds: ModelId[] = [];
  let totalDownloadBytes = 0;

  for (const modelId of uniqueIds) {
    if (options?.signal?.aborted) {
      throw new DOMException('Model download cancelled', 'AbortError');
    }
    if (options?.skipModelIds?.has(modelId)) {
      cachedModelIds.push(modelId);
      continue;
    }

    const entry = resolveEntryFromManifest(modelId, manifest);
    let isCached = false;

    if (cache) {
      const cachedResponse = await cache.match(entry.url);
      if (cachedResponse) {
        const storedSha = cachedResponse.headers.get(HEADER_SHA256)?.toLowerCase() ?? null;
        if (storedSha === entry.sha256.toLowerCase()) {
          isCached = true;
        }
      }
    }

    if (isCached) {
      cachedModelIds.push(modelId);
    } else {
      modelsToDownload.push({ modelId, bytes: entry.bytes });
      totalDownloadBytes += entry.bytes;
    }
  }

  return {
    manifest,
    modelsToDownload,
    cachedModelIds,
    totalDownloadBytes,
  };
}

export interface AggregateDownloadProgress {
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  completedModels: number;
  totalModels: number;
  done: boolean;
}

interface TrackedModelState {
  loadedBytes: number;
  totalBytes: number;
  done: boolean;
}

/**
 * Aggregates concurrent per-model download progress events into a single
 * smooth, byte-weighted, strictly monotonic 0..100 progress stream.
 */
export class AggregateModelDownloadTracker {
  private readonly models = new Map<string, TrackedModelState>();
  private readonly onAggregate: (progress: AggregateDownloadProgress) => void;
  private readonly throttleMs: number;
  private readonly now: () => number;

  private hasEmitted = false;
  private hasEmittedDone = false;
  private maxEmittedPercent = 0;
  private lastEmittedLoadedBytes = 0;
  private lastEmitTimeMs = 0;

  constructor(
    plannedModels: ReadonlyArray<{ modelId: string; bytes: number }>,
    onAggregate: (progress: AggregateDownloadProgress) => void,
    options?: {
      throttleMs?: number;
      now?: () => number;
    },
  ) {
    this.onAggregate = onAggregate;
    this.throttleMs = options?.throttleMs ?? 80;
    this.now = options?.now ?? (() => Date.now());

    for (const item of plannedModels) {
      this.models.set(item.modelId, {
        loadedBytes: 0,
        totalBytes: Math.max(1, item.bytes),
        done: false,
      });
    }
  }

  emitInitial(): void {
    if (this.models.size === 0) return;
    let totalBytes = 0;
    for (const state of this.models.values()) {
      totalBytes += state.totalBytes;
    }
    this.hasEmitted = true;
    this.lastEmitTimeMs = this.now();
    this.onAggregate({
      loadedBytes: 0,
      totalBytes,
      percent: 0,
      completedModels: 0,
      totalModels: this.models.size,
      done: false,
    });
  }

  handleModelProgress = (p: ModelDownloadProgress): void => {
    if (p.fromCache) {
      const existing = this.models.get(p.modelId);
      if (!existing || existing.done) return;
      existing.done = true;
      existing.loadedBytes = existing.totalBytes;
    } else {
      let state = this.models.get(p.modelId);
      if (!state) {
        state = {
          loadedBytes: 0,
          totalBytes: Math.max(
            1,
            Number.isFinite(p.totalBytes) && p.totalBytes > 0 ? p.totalBytes : 1,
          ),
          done: false,
        };
        this.models.set(p.modelId, state);
      }
      if (state.done) return;

      if (Number.isFinite(p.totalBytes) && p.totalBytes > 0) {
        state.totalBytes = Math.max(p.totalBytes, p.loadedBytes, 1);
      }
      if (Number.isFinite(p.loadedBytes) && p.loadedBytes >= 0) {
        state.loadedBytes = Math.min(
          state.totalBytes,
          Math.max(state.loadedBytes, p.loadedBytes),
        );
      }
      if (p.percent >= 100) {
        state.done = true;
        state.loadedBytes = state.totalBytes;
      }
    }

    let loadedBytes = 0;
    let totalBytes = 0;
    let completedModels = 0;
    for (const state of this.models.values()) {
      loadedBytes += state.loadedBytes;
      totalBytes += state.totalBytes;
      if (state.done) completedModels += 1;
    }

    const totalModels = this.models.size;
    const allDone = totalModels > 0 && completedModels === totalModels;
    if (!allDone) {
      this.hasEmittedDone = false;
    }

    const rawPercent = allDone
      ? 100
      : totalBytes <= 0 || loadedBytes <= 0
        ? 0
        : Math.min(99.4, Math.max(0.1, Math.floor((loadedBytes / totalBytes) * 1000) / 10));

    const percent = allDone ? 100 : Math.max(this.maxEmittedPercent, rawPercent);
    const nowMs = this.now();
    const shouldEmit =
      !this.hasEmitted ||
      (allDone && !this.hasEmittedDone) ||
      (this.maxEmittedPercent === 0 && percent > 0) ||
      ((percent > this.maxEmittedPercent || loadedBytes > this.lastEmittedLoadedBytes) &&
        nowMs - this.lastEmitTimeMs >= this.throttleMs);

    if (!shouldEmit) return;

    this.hasEmitted = true;
    this.hasEmittedDone = allDone;
    this.maxEmittedPercent = percent;
    this.lastEmittedLoadedBytes = loadedBytes;
    this.lastEmitTimeMs = nowMs;

    this.onAggregate({
      loadedBytes,
      totalBytes,
      percent,
      completedModels,
      totalModels,
      done: allDone,
    });
  };
}

/**
 * Downloads a list of models into Cache API sequentially with aggregate progress reporting.
 */
export async function predownloadModels(
  modelIds: readonly ModelId[],
  options?: {
    onProgress?: (progress: {
      currentModelId: ModelId;
      modelIndex: number;
      totalModels: number;
      modelPercent: number;
      overallPercent: number;
      loadedBytes: number;
      totalBytes: number;
    }) => void;
    signal?: AbortSignal;
    manifest?: ModelManifest;
  },
): Promise<{ downloaded: ModelId[]; skipped: ModelId[] }> {
  const manifest = options?.manifest ?? (await fetchModelManifest({ signal: options?.signal }));
  const uniqueIds = Array.from(new Set(modelIds));
  const totalBytes = uniqueIds.reduce(
    (sum, id) => sum + resolveEntryFromManifest(id, manifest).bytes,
    0,
  );

  let completedBytes = 0;
  const downloaded: ModelId[] = [];
  const skipped: ModelId[] = [];

  for (let i = 0; i < uniqueIds.length; i += 1) {
    const modelId = uniqueIds[i];
    if (options?.signal?.aborted) {
      throw new DOMException('Model download cancelled', 'AbortError');
    }
    const entry = resolveEntryFromManifest(modelId, manifest);

    const result = await loadModelBytes(modelId, {
      manifest,
      signal: options?.signal,
      onProgress: (p) => {
        const currentLoaded = completedBytes + Math.min(p.loadedBytes, entry.bytes);
        const overallPercent =
          totalBytes > 0 ? Math.min(100, Math.round((currentLoaded / totalBytes) * 100)) : 100;
        options?.onProgress?.({
          currentModelId: modelId,
          modelIndex: i,
          totalModels: uniqueIds.length,
          modelPercent: p.percent,
          overallPercent,
          loadedBytes: currentLoaded,
          totalBytes,
        });
      },
    });

    completedBytes += entry.bytes;
    if (result.fromCache) {
      skipped.push(modelId);
    } else {
      downloaded.push(modelId);
    }
  }

  return { downloaded, skipped };
}

/**
 * Deletes a single cached model from Cache API.
 */
export async function deleteCachedModel(modelId: ModelId): Promise<boolean> {
  if (!hasCacheApi()) return false;
  const manifest = await fetchModelManifest().catch(() => buildFallbackManifest());
  const entry = resolveEntryFromManifest(modelId, manifest);
  const cache = await globalThis.caches.open(MODEL_CACHE_NAME);
  return cache.delete(entry.url);
}

/**
 * Removes the entire blurrify model cache storage.
 */
export async function clearModelCache(): Promise<void> {
  if (!hasCacheApi()) return;
  await globalThis.caches.delete(MODEL_CACHE_NAME);
}

/**
 * Mirrors OrtRuntimeManager's JSPI + WebGPU probe so offline cache priming
 * fetches the exact WASM/MJS runtime pair this browser will execute.
 */
export async function detectPreferredOrtVariant(): Promise<'jspi' | 'wasm'> {
  const supportsJspi =
    typeof WebAssembly === 'object' &&
    'Suspending' in WebAssembly &&
    'promising' in WebAssembly;
  if (!supportsJspi) return 'wasm';

  const gpu =
    typeof navigator !== 'undefined' && 'gpu' in navigator
      ? (navigator as Navigator & { gpu?: GPU }).gpu
      : undefined;
  if (!gpu || typeof gpu.requestAdapter !== 'function') return 'wasm';

  try {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    return adapter ? 'jspi' : 'wasm';
  } catch {
    return 'wasm';
  }
}

/**
 * Best-effort warm-up of the active browser's ONNX Runtime JS/WASM pair so
 * CacheStorage (`blurrify-ort-runtime-v1`) is primed for offline airplane mode,
 * even on a first visit before the service worker controls the page.
 */
export async function warmOrtRuntimeCache(
  signal?: AbortSignal,
  variant?: 'jspi' | 'wasm',
): Promise<void> {
  if (typeof globalThis.fetch !== 'function') return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  if (!hasCacheApi()) return;

  const resolvedVariant = variant ?? (await detectPreferredOrtVariant());
  const base =
    resolvedVariant === 'jspi'
      ? 'ort-wasm-simd-threaded.jspi'
      : 'ort-wasm-simd-threaded';
  const urls = [`/ort/${base}.mjs`, `/ort/${base}.wasm`];

  let cache: Cache;
  try {
    cache = await globalThis.caches.open(ORT_RUNTIME_CACHE_NAME);
  } catch {
    return;
  }

  for (const relUrl of urls) {
    try {
      const fullUrl = new URL(relUrl, resolveOrigin()).href;
      const existing = await cache.match(fullUrl);
      if (existing) continue;
      const response = await fetch(relUrl, { signal, credentials: 'same-origin' });
      if (response.ok) {
        await cache.put(fullUrl, response.clone());
      }
    } catch {
      // Best-effort offline priming only
    }
  }
}
