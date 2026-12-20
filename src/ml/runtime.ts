import type * as OrtModule from 'onnxruntime-web';
import {
  MODEL_REGISTRY,
  resolveModelIdForBackend,
  type ModelId,
} from '../config/models';
import { loadModelBytes, warmOrtRuntimeCache } from '../storage/modelCache';
import type {
  ExecutionBackend,
  ModelDownloadProgress,
  ModelManifest,
} from '../types/pipeline';
import { float16BitsToFloat32, float32ToFloat16Bits } from './nms';

export type OrtNamespace = typeof OrtModule;

interface SessionEntry {
  session: OrtModule.InferenceSession;
  backend: ExecutionBackend;
}

export interface RuntimeProbeResult {
  ort: OrtNamespace;
  ortVariant: 'jspi' | 'wasm';
  webgpuAvailable: boolean;
  supportsF16: boolean;
  maxBufferSize: number;
  canKeepSessionsWarm: boolean;
  wasmBackend: 'wasm_mt' | 'wasm_st';
}

function getNavigatorGpu(): GPU | undefined {
  if (typeof navigator === 'undefined' || !('gpu' in navigator)) return undefined;
  return (navigator as Navigator & { gpu?: GPU }).gpu;
}

function detectLowRamOrMobileWorker(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
  const mem =
    'deviceMemory' in navigator
      ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
      : undefined;
  return typeof mem === 'number' && mem <= 4;
}

export function disposeTensors(
  tensors: Record<string, OrtModule.Tensor | undefined> | undefined,
): void {
  if (!tensors) return;
  for (const key of Object.keys(tensors)) {
    const tensor = tensors[key];
    if (tensor && typeof tensor.dispose === 'function') {
      try {
        tensor.dispose();
      } catch {
        // Ignore double-dispose
      }
    }
  }
}

type Float16ArrayLike = ArrayLike<number> & { set(values: ArrayLike<number>): void };
type Float16ArrayCtor = new (length: number) => Float16ArrayLike;

function getFloat16ArrayCtor(): Float16ArrayCtor | undefined {
  const ctor = (globalThis as unknown as { Float16Array?: Float16ArrayCtor }).Float16Array;
  return typeof ctor === 'function' ? ctor : undefined;
}

/**
 * Checks whether an ONNX session's primary image input supports dynamic batching (`N > 1`).
 */
export function sessionSupportsDynamicBatch(
  session: OrtModule.InferenceSession,
  inputName?: string,
): boolean {
  const metaList = session.inputMetadata as
    | ReadonlyArray<{ name: string; shape?: ReadonlyArray<number | string> }>
    | undefined;
  if (!metaList || metaList.length === 0) return false;
  const meta = inputName
    ? metaList.find((m) => m.name === inputName) ?? metaList[0]
    : metaList[0];
  const shape = meta?.shape;
  if (!shape || shape.length < 4) return false;
  const batchDim = shape[0];
  return typeof batchDim === 'string' || batchDim === -1;
}

/**
 * Reads an ONNX tensor's numeric data as a Float32Array, transparently converting
 * float16 outputs (both native Float16Array and Uint16Array bit patterns).
 */
export function tensorToFloat32(tensor: OrtModule.Tensor): Float32Array {
  const data = tensor.data;
  if (data instanceof Float32Array) {
    return data;
  }
  if (tensor.type === 'float16') {
    const F16 = getFloat16ArrayCtor();
    if (F16 && data instanceof F16) {
      return Float32Array.from(data as ArrayLike<number>);
    }
    if (data instanceof Uint16Array) {
      return float16BitsToFloat32(data);
    }
  }
  return Float32Array.from(data as ArrayLike<number>);
}

/**
 * Creates a float32 or float16 ONNX input tensor depending on what the model expects.
 */
export function createFloatInputTensor(
  ort: OrtNamespace,
  session: OrtModule.InferenceSession,
  inputName: string,
  values: Float32Array,
  dims: readonly number[],
): OrtModule.Tensor {
  const metaList = session.inputMetadata as ReadonlyArray<{ name: string; type?: string }> | undefined;
  const meta = metaList?.find((m) => m.name === inputName);
  const expectsFloat16 = meta?.type === 'float16';

  if (expectsFloat16) {
    const F16 = getFloat16ArrayCtor();
    if (F16) {
      const f16 = new F16(values.length);
      f16.set(values);
      return new ort.Tensor('float16', f16 as unknown as Uint16Array, dims as number[]);
    }
    const bits = float32ToFloat16Bits(values);
    return new ort.Tensor('float16', bits, dims as number[]);
  }

  return new ort.Tensor('float32', values, dims as number[]);
}

export class OrtRuntimeManager {
  private initPromise: Promise<RuntimeProbeResult> | null = null;
  private sessions = new Map<ModelId, SessionEntry>();
  private prefetchedBytes = new Map<
    ModelId,
    Promise<{ bytes: ArrayBuffer; fromCache: boolean }>
  >();
  private webgpuFailedModels = new Set<ModelId>();
  private webgpuDisabledGlobally = false;
  private deviceLossHooked = false;
  private ortRuntimeWarmed = false;

  async init(): Promise<RuntimeProbeResult> {
    if (!this.initPromise) {
      this.initPromise = this.initInternal().catch((err) => {
        this.initPromise = null;
        throw err;
      });
    }
    return this.initPromise;
  }

  private async initInternal(): Promise<RuntimeProbeResult> {
    const supportsJspi =
      typeof WebAssembly === 'object' &&
      'Suspending' in WebAssembly &&
      'promising' in WebAssembly;

    let webgpuAvailable = false;
    let supportsF16 = false;
    let maxBufferSize = 0;
    const gpu = getNavigatorGpu();
    if (gpu && typeof gpu.requestAdapter === 'function') {
      try {
        const adapter = await gpu.requestAdapter({
          powerPreference: 'high-performance',
        });
        if (adapter) {
          webgpuAvailable = true;
          supportsF16 = adapter.features.has('shader-f16');
          maxBufferSize = adapter.limits?.maxBufferSize ?? 0;
        }
      } catch {
        webgpuAvailable = false;
        supportsF16 = false;
        maxBufferSize = 0;
      }
    }

    const useJspi = supportsJspi && webgpuAvailable;
    const ort = (
      useJspi
        ? await import('onnxruntime-web/jspi')
        : await import('onnxruntime-web/wasm')
    ) as unknown as OrtNamespace;

    const origin =
      typeof self !== 'undefined' && self.location?.origin
        ? self.location.origin
        : 'http://localhost';
    ort.env.wasm.wasmPaths = new URL('/ort/', origin).href;
    ort.env.wasm.proxy = false;
    ort.env.wasm.simd = true;
    ort.env.logLevel = 'error';

    if (useJspi && ort.env.webgpu) {
      ort.env.webgpu.powerPreference = 'high-performance';
    }

    const canMultiThread =
      typeof self !== 'undefined' &&
      Boolean(self.crossOriginIsolated) &&
      typeof SharedArrayBuffer !== 'undefined';

    const hardwareThreads =
      typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number'
        ? navigator.hardwareConcurrency
        : 4;
    // Leave 2 cores for video decode/encode & UI on high-core CPUs, scaling up to 8 WASM threads
    const optimalThreads =
      hardwareThreads > 2 ? Math.min(8, hardwareThreads - 2) : Math.max(1, hardwareThreads);
    ort.env.wasm.numThreads = canMultiThread ? optimalThreads : 1;

    const isLowRamOrMobile = detectLowRamOrMobileWorker();
    const deviceMemory =
      typeof navigator !== 'undefined' && 'deviceMemory' in navigator
        ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
        : undefined;
    const canKeepSessionsWarm =
      !isLowRamOrMobile &&
      ((typeof deviceMemory === 'number' && deviceMemory >= 8) ||
        (useJspi && maxBufferSize >= 512 * 1024 * 1024));

    return {
      ort,
      ortVariant: useJspi ? 'jspi' : 'wasm',
      webgpuAvailable: useJspi && webgpuAvailable,
      supportsF16,
      maxBufferSize,
      canKeepSessionsWarm,
      wasmBackend: canMultiThread ? 'wasm_mt' : 'wasm_st',
    };
  }

  /**
   * Resolves a base model ID to its optimal WebGPU FP16/Q4F16 counterpart when
   * WebGPU is active, or falls back cleanly to the compact WASM Q8/Q4 model.
   */
  async resolveModelId(baseId: ModelId): Promise<ModelId> {
    const probe = await this.init();
    return resolveModelIdForBackend(baseId, {
      webgpu: probe.webgpuAvailable && !this.webgpuDisabledGlobally,
      supportsF16: probe.supportsF16,
      failedWebgpuModels: this.webgpuFailedModels,
    });
  }

  getWarmModelIds(): Set<ModelId> {
    const ids = new Set<ModelId>();
    for (const id of this.sessions.keys()) ids.add(id);
    for (const id of this.prefetchedBytes.keys()) ids.add(id);
    return ids;
  }

  clearPrefetchedBytes(): void {
    this.prefetchedBytes.clear();
  }

  /**
   * Starts parallel Cache API / network byte loads for multiple models so
   * subsequent `getSession` calls don't serialize on I/O.
   */
  prefetchModelBytes(
    modelIds: readonly ModelId[],
    options?: {
      manifest?: ModelManifest;
      onProgress?: (progress: ModelDownloadProgress) => void;
      signal?: AbortSignal;
    },
  ): Promise<void> {
    const pending: Array<Promise<{ bytes: ArrayBuffer; fromCache: boolean }>> = [];
    for (const modelId of modelIds) {
      if (this.sessions.has(modelId)) {
        continue;
      }
      const existing = this.prefetchedBytes.get(modelId);
      if (existing) {
        pending.push(existing);
        continue;
      }
      const promise = loadModelBytes(modelId, {
        manifest: options?.manifest,
        onProgress: options?.onProgress,
        signal: options?.signal,
      })
        .then((res) => ({ bytes: res.bytes, fromCache: res.fromCache }))
        .catch((err) => {
          this.prefetchedBytes.delete(modelId);
          throw err;
        });
      void promise.catch(() => {});
      this.prefetchedBytes.set(modelId, promise);
      pending.push(promise);
    }
    return Promise.all(pending).then(() => undefined);
  }

  private async takeOrLoadModelBytes(
    modelId: ModelId,
    options?: {
      manifest?: ModelManifest;
      onProgress?: (progress: ModelDownloadProgress) => void;
      signal?: AbortSignal;
    },
  ): Promise<{ bytes: ArrayBuffer; fromCache: boolean }> {
    const prefetched = this.prefetchedBytes.get(modelId);
    if (prefetched) {
      this.prefetchedBytes.delete(modelId);
      return prefetched;
    }
    const loaded = await loadModelBytes(modelId, {
      manifest: options?.manifest,
      onProgress: options?.onProgress,
      signal: options?.signal,
    });
    return { bytes: loaded.bytes, fromCache: loaded.fromCache };
  }

  private hookDeviceLoss(ort: OrtNamespace): void {
    if (this.deviceLossHooked) return;
    try {
      const maybeDevice = ort.env.webgpu?.device;
      if (!maybeDevice) return;
      this.deviceLossHooked = true;
      void Promise.resolve(maybeDevice)
        .then((device) => {
          if (!device || typeof device.lost?.then !== 'function') return;
          return device.lost.then((info) => {
            if (info.reason !== 'destroyed') {
              this.webgpuDisabledGlobally = true;
              for (const [modelId, entry] of this.sessions.entries()) {
                if (entry.backend === 'webgpu') {
                  void entry.session.release().catch(() => {});
                  this.sessions.delete(modelId);
                  this.webgpuFailedModels.add(modelId);
                }
              }
            }
          });
        })
        .catch(() => {
          this.deviceLossHooked = false;
        });
    } catch {
      // Optional hook
    }
  }

  async getSession(
    modelId: ModelId,
    options?: {
      manifest?: ModelManifest;
      onProgress?: (progress: ModelDownloadProgress) => void;
      signal?: AbortSignal;
      forceWasm?: boolean;
    },
  ): Promise<{
    ort: OrtNamespace;
    session: OrtModule.InferenceSession;
    backend: ExecutionBackend;
    fromCache: boolean;
    resolvedModelId: ModelId;
  }> {
    const probe = await this.init();
    const existing = this.sessions.get(modelId);
    if (existing && !(options?.forceWasm && existing.backend === 'webgpu')) {
      return {
        ort: probe.ort,
        session: existing.session,
        backend: existing.backend,
        fromCache: true,
        resolvedModelId: modelId,
      };
    }

    const entryMeta = MODEL_REGISTRY[modelId];
    const tryWebGpu =
      !options?.forceWasm &&
      probe.webgpuAvailable &&
      !this.webgpuDisabledGlobally &&
      !entryMeta.preferWasm &&
      !this.webgpuFailedModels.has(modelId);

    // If a WebGPU-only FP16 variant cannot use WebGPU, redirect immediately to its compact WASM fallback
    if (!tryWebGpu && entryMeta.wasmFallback) {
      return this.getSession(entryMeta.wasmFallback, {
        ...options,
        forceWasm: true,
      });
    }

    const loaded = await this.takeOrLoadModelBytes(modelId, options);
    const modelBytesView = new Uint8Array(loaded.bytes);

    if (tryWebGpu) {
      try {
        const session = await probe.ort.InferenceSession.create(modelBytesView, {
          executionProviders: [
            {
              name: 'webgpu',
              validationMode: 'disabled',
              storageBufferCacheMode: 'simple',
            },
          ],
          graphOptimizationLevel: 'all',
        });
        this.hookDeviceLoss(probe.ort);
        this.sessions.set(modelId, { session, backend: 'webgpu' });
        if (!this.ortRuntimeWarmed) {
          this.ortRuntimeWarmed = true;
          void warmOrtRuntimeCache(undefined, probe.ortVariant);
        }
        return {
          ort: probe.ort,
          session,
          backend: 'webgpu',
          fromCache: loaded.fromCache,
          resolvedModelId: modelId,
        };
      } catch {
        this.webgpuFailedModels.add(modelId);
        if (entryMeta.wasmFallback) {
          return this.getSession(entryMeta.wasmFallback, {
            ...options,
            forceWasm: true,
          });
        }
      }
    }

    const session = await probe.ort.InferenceSession.create(modelBytesView, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
      extra: {
        session: {
          set_denormal_as_zero: '1',
        },
      },
    });
    this.sessions.set(modelId, { session, backend: probe.wasmBackend });
    if (!this.ortRuntimeWarmed) {
      this.ortRuntimeWarmed = true;
      void warmOrtRuntimeCache(undefined, probe.ortVariant);
    }
    return {
      ort: probe.ort,
      session,
      backend: probe.wasmBackend,
      fromCache: loaded.fromCache,
      resolvedModelId: modelId,
    };
  }

  /**
   * Executes a session with automatic single-retry fallback from WebGPU to WASM
   * (redirecting FP16 WebGPU variants to their compact Q8/Q4 WASM counterparts)
   * if WebGPU throws at runtime (e.g. unsupported op, OOM, or device loss).
   */
  async runSession(
    modelId: ModelId,
    buildFeeds: (
      ort: OrtNamespace,
      session: OrtModule.InferenceSession,
    ) => Record<string, OrtModule.Tensor>,
    options?: {
      onProgress?: (progress: ModelDownloadProgress) => void;
      signal?: AbortSignal;
    },
  ): Promise<{
    outputs: Record<string, OrtModule.Tensor>;
    backend: ExecutionBackend;
    fromCache: boolean;
  }> {
    let ctx = await this.getSession(modelId, options);
    let feeds = buildFeeds(ctx.ort, ctx.session);

    try {
      const outputs = (await ctx.session.run(feeds)) as Record<string, OrtModule.Tensor>;
      return {
        outputs,
        backend: ctx.backend,
        fromCache: ctx.fromCache,
      };
    } catch (err) {
      disposeTensors(feeds);

      if (ctx.backend === 'webgpu') {
        const failedId = ctx.resolvedModelId;
        this.webgpuFailedModels.add(failedId);
        const failed = this.sessions.get(failedId);
        if (failed) {
          this.sessions.delete(failedId);
          void failed.session.release().catch(() => {});
        }
        const fallbackId = MODEL_REGISTRY[failedId].wasmFallback ?? failedId;
        ctx = await this.getSession(fallbackId, {
          ...options,
          forceWasm: true,
        });
        feeds = buildFeeds(ctx.ort, ctx.session);
        try {
          const outputs = (await ctx.session.run(feeds)) as Record<string, OrtModule.Tensor>;
          return {
            outputs,
            backend: ctx.backend,
            fromCache: true,
          };
        } finally {
          disposeTensors(feeds);
        }
      }

      throw err;
    } finally {
      disposeTensors(feeds);
    }
  }

  async releaseSession(modelId: ModelId): Promise<void> {
    const entry = this.sessions.get(modelId);
    if (!entry) return;
    this.sessions.delete(modelId);
    await entry.session.release().catch(() => {});
  }

  async releaseUnusedSessions(keepIds: ReadonlySet<ModelId>): Promise<void> {
    const toRelease: Array<Promise<void>> = [];
    for (const [modelId, entry] of this.sessions.entries()) {
      if (!keepIds.has(modelId)) {
        this.sessions.delete(modelId);
        toRelease.push(entry.session.release().catch(() => {}));
      }
    }
    if (toRelease.length > 0) {
      await Promise.all(toRelease);
    }
  }

  async disposeAll(): Promise<void> {
    this.prefetchedBytes.clear();
    const entries = Array.from(this.sessions.values());
    this.sessions.clear();
    await Promise.all(
      entries.map((entry) => entry.session.release().catch(() => {})),
    );
  }
}
