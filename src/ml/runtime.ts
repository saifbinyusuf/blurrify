import type * as OrtModule from 'onnxruntime-web';
import { MODEL_REGISTRY, type ModelId } from '../config/models';
import { loadModelBytes } from '../storage/modelCache';
import type {
  ExecutionBackend,
  ModelDownloadProgress,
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
  wasmBackend: 'wasm_mt' | 'wasm_st';
}

function getNavigatorGpu(): GPU | undefined {
  if (typeof navigator === 'undefined' || !('gpu' in navigator)) return undefined;
  return (navigator as Navigator & { gpu?: GPU }).gpu;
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
  private webgpuFailedModels = new Set<ModelId>();
  private webgpuDisabledGlobally = false;
  private deviceLossHooked = false;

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
    const gpu = getNavigatorGpu();
    if (gpu && typeof gpu.requestAdapter === 'function') {
      try {
        const adapter = await gpu.requestAdapter();
        if (adapter) {
          webgpuAvailable = true;
          supportsF16 = adapter.features.has('shader-f16');
        }
      } catch {
        webgpuAvailable = false;
        supportsF16 = false;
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

    const canMultiThread =
      typeof self !== 'undefined' &&
      Boolean(self.crossOriginIsolated) &&
      typeof SharedArrayBuffer !== 'undefined';

    const hardwareThreads =
      typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number'
        ? navigator.hardwareConcurrency
        : 4;
    ort.env.wasm.numThreads = canMultiThread
      ? Math.min(4, Math.max(1, hardwareThreads))
      : 1;

    return {
      ort,
      ortVariant: useJspi ? 'jspi' : 'wasm',
      webgpuAvailable: useJspi && webgpuAvailable,
      supportsF16,
      wasmBackend: canMultiThread ? 'wasm_mt' : 'wasm_st',
    };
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
      onProgress?: (progress: ModelDownloadProgress) => void;
      signal?: AbortSignal;
      forceWasm?: boolean;
    },
  ): Promise<{
    ort: OrtNamespace;
    session: OrtModule.InferenceSession;
    backend: ExecutionBackend;
    fromCache: boolean;
  }> {
    const probe = await this.init();
    const existing = this.sessions.get(modelId);
    if (existing && !(options?.forceWasm && existing.backend === 'webgpu')) {
      return {
        ort: probe.ort,
        session: existing.session,
        backend: existing.backend,
        fromCache: true,
      };
    }

    const loaded = await loadModelBytes(modelId, {
      onProgress: options?.onProgress,
      signal: options?.signal,
    });

    const entryMeta = MODEL_REGISTRY[modelId];
    const tryWebGpu =
      !options?.forceWasm &&
      probe.webgpuAvailable &&
      !this.webgpuDisabledGlobally &&
      !entryMeta.preferWasm &&
      !this.webgpuFailedModels.has(modelId);

    const modelBytesCopy = new Uint8Array(loaded.bytes);

    if (tryWebGpu) {
      try {
        const session = await probe.ort.InferenceSession.create(modelBytesCopy, {
          executionProviders: ['webgpu'],
          graphOptimizationLevel: 'all',
        });
        this.hookDeviceLoss(probe.ort);
        this.sessions.set(modelId, { session, backend: 'webgpu' });
        return {
          ort: probe.ort,
          session,
          backend: 'webgpu',
          fromCache: loaded.fromCache,
        };
      } catch {
        this.webgpuFailedModels.add(modelId);
      }
    }

    const session = await probe.ort.InferenceSession.create(modelBytesCopy, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    });
    this.sessions.set(modelId, { session, backend: probe.wasmBackend });
    return {
      ort: probe.ort,
      session,
      backend: probe.wasmBackend,
      fromCache: loaded.fromCache,
    };
  }

  /**
   * Executes a session with automatic single-retry fallback from WebGPU to WASM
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
        this.webgpuFailedModels.add(modelId);
        const failed = this.sessions.get(modelId);
        if (failed) {
          this.sessions.delete(modelId);
          void failed.session.release().catch(() => {});
        }
        ctx = await this.getSession(modelId, {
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
    const entries = Array.from(this.sessions.values());
    this.sessions.clear();
    await Promise.all(
      entries.map((entry) => entry.session.release().catch(() => {})),
    );
  }
}
