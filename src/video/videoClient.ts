import { mlClient } from '../ml/mlClient';
import type {
  ExportOptions,
  PresetMode,
  QualityTier,
  ScanResult,
  StrictnessLevel,
  VideoExportResult,
  VideoScanResult,
  WorkerProgressEvent,
} from '../types/pipeline';
import type {
  VideoWorkerRequest,
  VideoWorkerResponse,
} from '../workers/video.worker';

interface PendingEntry {
  resolve: (value: VideoWorkerResponse) => void;
  reject: (reason?: unknown) => void;
  onProgress?: (event: WorkerProgressEvent) => void;
}

/**
 * Guards against cross-worker progress races by dropping late `downloading`
 * events after `scanning` starts, resetting on valid phase transitions, and
 * preventing backward percentage jumps within the same phase.
 */
export function createMonotonicProgressForwarder(
  onProgress?: (event: WorkerProgressEvent) => void,
): (event: WorkerProgressEvent) => void {
  let currentPhase: WorkerProgressEvent['phase'] | null = null;
  let maxPercentInPhase = -1;

  return (event: WorkerProgressEvent) => {
    if (!onProgress) return;
    if (currentPhase === 'scanning' && event.phase === 'downloading') {
      return;
    }

    const clampedPercent = Number.isFinite(event.percent)
      ? Math.max(0, Math.min(100, event.percent))
      : 0;

    if (currentPhase !== event.phase) {
      currentPhase = event.phase;
      maxPercentInPhase = clampedPercent;
      onProgress({ ...event, percent: clampedPercent });
      return;
    }

    if (clampedPercent < maxPercentInPhase) {
      return;
    }

    maxPercentInPhase = clampedPercent;
    onProgress({ ...event, percent: clampedPercent });
  };
}

class VideoClient {
  private worker: Worker | null = null;
  private pending = new Map<string, PendingEntry>();
  private nextId = 1;

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(
      new URL('../workers/video.worker.ts', import.meta.url),
      { type: 'module' },
    );

    worker.onmessage = (event: MessageEvent<VideoWorkerResponse>) => {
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
          entry.reject(new Error(msg.message || 'Video worker error'));
        }
      } else {
        entry.resolve(msg);
      }
    };

    worker.onerror = (err) => {
      const error = new Error(err.message || 'Video worker crashed');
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

  private runVideoWorkerScan(
    file: File,
    port: MessagePort,
    options: {
      id: string;
      mediaId: string;
      preset: PresetMode;
      tier: QualityTier;
      temporalPaddingSec: number;
      sampleFpsOverride?: number;
      onProgress?: (event: WorkerProgressEvent) => void;
      signal: AbortSignal;
    },
  ): Promise<void> {
    const worker = this.ensureWorker();
    const handleAbort = () => {
      this.cancelRequest(options.id);
    };
    options.signal.addEventListener('abort', handleAbort, { once: true });

    return new Promise<VideoWorkerResponse>((resolve, reject) => {
      this.pending.set(options.id, {
        resolve,
        reject,
        onProgress: options.onProgress,
      });
      const message: VideoWorkerRequest = {
        type: 'scanPass1',
        id: options.id,
        mediaId: options.mediaId,
        file,
        preset: options.preset,
        tier: options.tier,
        temporalPaddingSec: options.temporalPaddingSec,
        sampleFpsOverride: options.sampleFpsOverride,
        port,
      };
      worker.postMessage(message, [port]);
    })
      .then((response) => {
        if (response.type !== 'scanPass1Complete') {
          throw new Error('Unexpected video worker response');
        }
      })
      .finally(() => {
        options.signal.removeEventListener('abort', handleAbort);
      });
  }

  async scanVideoPass1(
    file: File,
    options: {
      mediaId: string;
      preset: PresetMode;
      tier: QualityTier;
      temporalPaddingSec: number;
      sampleFpsOverride?: number;
      autoConvert?: boolean;
      strictness?: StrictnessLevel;
      onProgress?: (event: WorkerProgressEvent) => void;
      signal?: AbortSignal;
    },
  ): Promise<VideoScanResult> {
    if (options.signal?.aborted) {
      throw new DOMException('Video scan cancelled', 'AbortError');
    }

    const channel = new MessageChannel();
    const linkedAbort = new AbortController();
    let rootError: unknown = null;

    const recordRootError = (err: unknown) => {
      if (rootError === null) {
        rootError = err;
      } else if (
        rootError instanceof DOMException &&
        rootError.name === 'AbortError' &&
        !(err instanceof DOMException && err.name === 'AbortError')
      ) {
        rootError = err;
      }
      if (!linkedAbort.signal.aborted) {
        linkedAbort.abort();
      }
    };

    const onUserAbort = () => {
      recordRootError(new DOMException('Video scan cancelled', 'AbortError'));
    };
    options.signal?.addEventListener('abort', onUserAbort, { once: true });

    const forwardProgress = createMonotonicProgressForwarder(options.onProgress);
    const videoId = this.allocateId('vpass1');
    const mlPromise = mlClient
      .startVideoScan(channel.port2, {
        mediaId: options.mediaId,
        preset: options.preset,
        tier: options.tier,
        temporalPaddingSec: options.temporalPaddingSec,
        autoConvert: options.autoConvert,
        strictness: options.strictness,
        onProgress: forwardProgress,
        signal: linkedAbort.signal,
      })
      .catch((err: unknown) => {
        recordRootError(err);
        throw err;
      });

    const videoPromise = this.runVideoWorkerScan(file, channel.port1, {
      id: videoId,
      mediaId: options.mediaId,
      preset: options.preset,
      tier: options.tier,
      temporalPaddingSec: options.temporalPaddingSec,
      sampleFpsOverride: options.sampleFpsOverride,
      onProgress: forwardProgress,
      signal: linkedAbort.signal,
    }).catch((err: unknown) => {
      recordRootError(err);
      throw err;
    });

    try {
      const [mlResult] = await Promise.all([mlPromise, videoPromise]);
      return mlResult;
    } catch (err) {
      throw rootError ?? err;
    } finally {
      options.signal?.removeEventListener('abort', onUserAbort);
    }
  }

  async exportVideoPass2(
    file: File,
    scanResult: ScanResult,
    exportOptions: ExportOptions,
    options?: {
      suggestedFilename?: string;
      fileHandle?: FileSystemFileHandle;
      onProgress?: (event: WorkerProgressEvent) => void;
      signal?: AbortSignal;
    },
  ): Promise<VideoExportResult> {
    if (options?.signal?.aborted) {
      throw new DOMException('Video export cancelled', 'AbortError');
    }

    const worker = this.ensureWorker();
    const id = this.allocateId('vpass2');
    const handleAbort = () => {
      this.cancelRequest(id);
    };
    options?.signal?.addEventListener('abort', handleAbort, { once: true });

    try {
      const response = await new Promise<VideoWorkerResponse>(
        (resolve, reject) => {
          this.pending.set(id, {
            resolve,
            reject,
            onProgress: options?.onProgress,
          });
          const message: VideoWorkerRequest = {
            type: 'exportPass2',
            id,
            file,
            scanResult,
            exportOptions,
            suggestedFilename: options?.suggestedFilename,
            fileHandle: options?.fileHandle,
          };
          worker.postMessage(message);
        },
      );

      if (response.type !== 'exportPass2Complete') {
        throw new Error('Unexpected video worker export response');
      }

      const { buffer, ...rest } = response.payload;
      const blob = buffer ? new Blob([buffer], { type: rest.mimeType }) : null;
      return {
        ...rest,
        blob,
      };
    } finally {
      options?.signal?.removeEventListener('abort', handleAbort);
    }
  }

  cancelRequest(requestId: string): void {
    this.worker?.postMessage({
      type: 'cancel',
      id: requestId,
    } satisfies VideoWorkerRequest);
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

export const videoClient = new VideoClient();
