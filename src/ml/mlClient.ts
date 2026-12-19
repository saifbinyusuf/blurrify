import type { ModelId } from '../config/models';
import type {
  ImageAnalysisResult,
  PresetMode,
  QualityTier,
  StrictnessLevel,
  VideoScanResult,
  WorkerProgressEvent,
} from '../types/pipeline';
import type { MlWorkerRequest, MlWorkerResponse } from '../workers/ml.worker';

interface PendingEntry {
  resolve: (value: MlWorkerResponse) => void;
  reject: (reason?: unknown) => void;
  onProgress?: (event: WorkerProgressEvent) => void;
}

class MlClient {
  private worker: Worker | null = null;
  private pending = new Map<string, PendingEntry>();
  private nextId = 1;

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(
      new URL('../workers/ml.worker.ts', import.meta.url),
      { type: 'module' },
    );

    worker.onmessage = (event: MessageEvent<MlWorkerResponse>) => {
      const msg = event.data;
      const entry = this.pending.get(msg.id);
      if (!entry) return;

      if (msg.type === 'progress') {
        entry.onProgress?.(msg.event);
        return;
      }

      this.pending.delete(msg.id);
      if (msg.type === 'error') {
        if (msg.aborted) {
          entry.reject(new DOMException(msg.message || 'Cancelled', 'AbortError'));
        } else {
          entry.reject(new Error(msg.message || 'ML worker error'));
        }
      } else {
        entry.resolve(msg);
      }
    };

    worker.onerror = (err) => {
      const error = new Error(err.message || 'ML worker crashed');
      for (const [id, entry] of this.pending.entries()) {
        this.pending.delete(id);
        entry.reject(error);
      }
      this.worker = null;
    };

    this.worker = worker;
    return worker;
  }

  private allocateId(prefix: string): string {
    const id = `${prefix}-${this.nextId}`;
    this.nextId += 1;
    return id;
  }

  async analyzeImage(
    source: File | ImageBitmap,
    options: {
      mediaId: string;
      preset: PresetMode;
      tier: QualityTier;
      onProgress?: (event: WorkerProgressEvent) => void;
      signal?: AbortSignal;
    },
  ): Promise<ImageAnalysisResult> {
    if (options.signal?.aborted) {
      throw new DOMException('Analysis cancelled', 'AbortError');
    }

    const bitmap =
      source instanceof ImageBitmap ? source : await createImageBitmap(source);
    if (options.signal?.aborted) {
      if (!(source instanceof ImageBitmap)) {
        try {
          bitmap.close();
        } catch {
          // Already closed
        }
      }
      throw new DOMException('Analysis cancelled', 'AbortError');
    }
    const width = bitmap.width;
    const height = bitmap.height;

    const worker = this.ensureWorker();
    const id = this.allocateId('img');

    const handleAbort = () => {
      this.cancelRequest(id);
    };
    options.signal?.addEventListener('abort', handleAbort, { once: true });

    try {
      const response = await new Promise<MlWorkerResponse>((resolve, reject) => {
        this.pending.set(id, {
          resolve,
          reject,
          onProgress: options.onProgress,
        });
        const message: MlWorkerRequest = {
          type: 'analyzeImage',
          id,
          mediaId: options.mediaId,
          imageBitmap: bitmap,
          width,
          height,
          preset: options.preset,
          tier: options.tier,
        };
        worker.postMessage(message, [bitmap]);
      });

      if (response.type !== 'analyzeResult') {
        throw new Error('Unexpected ML worker response');
      }
      return response.result;
    } finally {
      options.signal?.removeEventListener('abort', handleAbort);
    }
  }

  async preloadModels(
    modelIds: readonly ModelId[],
    options?: {
      onProgress?: (event: WorkerProgressEvent) => void;
      signal?: AbortSignal;
    },
  ): Promise<{ downloaded: ModelId[]; skipped: ModelId[] }> {
    const worker = this.ensureWorker();
    const id = this.allocateId('preload');
    const handleAbort = () => {
      this.cancelRequest(id);
    };
    options?.signal?.addEventListener('abort', handleAbort, { once: true });

    try {
      const response = await new Promise<MlWorkerResponse>((resolve, reject) => {
        this.pending.set(id, {
          resolve,
          reject,
          onProgress: options?.onProgress,
        });
        worker.postMessage({
          type: 'preload',
          id,
          modelIds: [...modelIds],
        } satisfies MlWorkerRequest);
      });

      if (response.type !== 'preloadDone') {
        throw new Error('Unexpected ML worker preload response');
      }
      return { downloaded: response.downloaded, skipped: response.skipped };
    } finally {
      options?.signal?.removeEventListener('abort', handleAbort);
    }
  }

  async startVideoScan(
    port: MessagePort,
    options: {
      mediaId: string;
      preset: PresetMode;
      tier: QualityTier;
      temporalPaddingSec: number;
      autoConvert?: boolean;
      strictness?: StrictnessLevel;
      onProgress?: (event: WorkerProgressEvent) => void;
      signal?: AbortSignal;
    },
  ): Promise<VideoScanResult> {
    if (options.signal?.aborted) {
      try {
        port.close();
      } catch {
        // Already closed
      }
      throw new DOMException('Video scan cancelled', 'AbortError');
    }

    const worker = this.ensureWorker();
    const id = this.allocateId('vscan');

    const handleAbort = () => {
      this.cancelRequest(id);
    };
    options.signal?.addEventListener('abort', handleAbort, { once: true });

    try {
      const response = await new Promise<MlWorkerResponse>((resolve, reject) => {
        this.pending.set(id, {
          resolve,
          reject,
          onProgress: options.onProgress,
        });
        const message: MlWorkerRequest = {
          type: 'startVideoScan',
          id,
          mediaId: options.mediaId,
          preset: options.preset,
          tier: options.tier,
          temporalPaddingSec: options.temporalPaddingSec,
          autoConvert: options.autoConvert,
          strictness: options.strictness,
          port,
        };
        worker.postMessage(message, [port]);
      });

      if (response.type !== 'videoScanResult') {
        throw new Error('Unexpected ML worker video scan response');
      }
      return response.result;
    } finally {
      options.signal?.removeEventListener('abort', handleAbort);
    }
  }

  cancelRequest(requestId: string): void {
    this.worker?.postMessage({ type: 'cancel', id: requestId } satisfies MlWorkerRequest);
  }

  disposeWorker(): void {
    if (!this.worker) return;
    const worker = this.worker;
    this.worker = null;
    worker.terminate();
    for (const [id, entry] of this.pending.entries()) {
      this.pending.delete(id);
      entry.reject(new DOMException('Worker disposed', 'AbortError'));
    }
  }
}

export const mlClient = new MlClient();
