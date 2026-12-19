import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ChangeEvent,
} from 'react';
import {
  Archive,
  ArrowLeft,
  ChevronDown,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import {
  bucketBatchSize,
  trackEvent,
} from '../analytics/telemetry';
import { getDefaultConfidenceThreshold } from '../config/models';
import { useI18n } from '../i18n';
import {
  createBatchZipBlob,
  renderBlurredImageBlob,
  triggerBlobDownload,
} from '../lib/imageExport';
import { ACCEPT_IMAGE_STRING } from '../lib/media';
import { NUDENET_CONFIGURABLE_CLASSES } from '../ml/detectors/nudenet';
import {
  SEGFORMER_AWRAH_CLASSES,
  type SegFormerAwrahLabel,
} from '../ml/detectors/segformerClothes';
import { mlClient } from '../ml/mlClient';
import { resolveBlurRegionsForFrame } from '../render/filterTracks';
import { BlurCompositor } from '../render/webglBlur';
import type {
  BlurRenderConfig,
  BlurStyle,
  BrowserCapabilities,
  ExecutionBackend,
  LoadedMediaFile,
  PresetMode,
  QualityTier,
  ScanResult,
  SessionConfig,
  StrictnessLevel,
  TrackOverride,
  WorkerProgressEvent,
} from '../types/pipeline';

interface ImageEntryState {
  status: 'pending' | 'scanning' | 'done' | 'error';
  scanResult?: ScanResult;
  inferenceMs?: number;
  errorMessage?: string;
}

interface ImageBatchStudioProps {
  files: LoadedMediaFile[];
  sessionConfig: SessionConfig;
  capabilities: BrowserCapabilities | null;
  onUpdateSessionConfig: (next: SessionConfig) => void;
  onAddImages: (files: File[]) => void;
  onRemoveImage: (id: string) => void;
  onBackToConfigure: () => void;
  onResetHome: () => void;
  onCacheMutated?: () => void;
}

function sliderStyle(value: number, min: number, max: number): CSSProperties {
  return {
    '--attr-min': String(min),
    '--attr-max': String(max),
    '--control-value': String(value),
  } as CSSProperties;
}

export function ImageBatchStudio({
  files,
  sessionConfig,
  onUpdateSessionConfig,
  onAddImages,
  onRemoveImage,
  onBackToConfigure,
  onResetHome,
  onCacheMutated,
}: ImageBatchStudioProps) {
  const { t } = useI18n();
  const baseId = useId();
  const addInputRef = useRef<HTMLInputElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const compositorRef = useRef<BlurCompositor | null>(null);
  const bitmapCacheRef = useRef<Map<string, ImageBitmap>>(new Map());
  const scanAbortRef = useRef<AbortController | null>(null);
  const cancelActiveScanRef = useRef<(() => void) | null>(null);
  const scanningIdsRef = useRef<Set<string>>(new Set());
  const autoConvertedKeyRef = useRef<string | null>(null);

  const [selectedId, setSelectedId] = useState<string>(files[0]?.id ?? '');
  const [entries, setEntries] = useState<Record<string, ImageEntryState>>({});
  const entriesRef = useRef<Record<string, ImageEntryState>>({});
  const onCacheMutatedRef = useRef(onCacheMutated);
  useEffect(() => {
    onCacheMutatedRef.current = onCacheMutated;
  }, [onCacheMutated]);

  const updateEntries = useCallback(
    (
      updater: (
        prev: Record<string, ImageEntryState>,
      ) => Record<string, ImageEntryState>,
    ) => {
      const next = updater(entriesRef.current);
      entriesRef.current = next;
      setEntries(next);
    },
    [],
  );

  const [activePreset, setActivePreset] = useState<PresetMode>(sessionConfig.preset);
  const [activeTier, setActiveTier] = useState<QualityTier>(sessionConfig.tier);
  const [scannedPreset, setScannedPreset] = useState<PresetMode>(sessionConfig.preset);
  const [scannedTier, setScannedTier] = useState<QualityTier>(sessionConfig.tier);
  const [scanRunId, setScanRunId] = useState(0);

  const [renderConfig, setRenderConfig] = useState<BlurRenderConfig>(() => ({
    style: sessionConfig.blurStyle,
    intensity: 75,
    maskPaddingPx: 8,
    temporalPaddingSec: 0.3,
    strictness: sessionConfig.strictness,
    confidenceThreshold: getDefaultConfidenceThreshold(sessionConfig.preset),
    blurFemaleFaceInNsfwMode: false,
    nsfwExtraClasses: [],
  }));

  const [showOriginal, setShowOriginal] = useState(false);
  const [activeRenderer, setActiveRenderer] = useState<'webgl2' | 'canvas2d'>('webgl2');
  const [workerProgress, setWorkerProgress] = useState<WorkerProgressEvent | null>(null);
  const [scanningIndex, setScanningIndex] = useState<{ current: number; total: number } | null>(null);
  const [isExporting, setIsExporting] = useState<null | { mode: 'single' | 'zip'; current: number; total: number }>(null);
  const [autoConvertBanner, setAutoConvertBanner] = useState<string | null>(null);

  // Derived active selection so removing images never needs an effect-driven setState
  const effectiveSelectedId = files.some((f) => f.id === selectedId)
    ? selectedId
    : (files[0]?.id ?? '');

  // Clean up GPU compositor, cached ImageBitmaps, and any active scan on unmount
  useEffect(() => {
    const bitmaps = bitmapCacheRef.current;
    return () => {
      scanAbortRef.current?.abort();
      compositorRef.current?.dispose();
      compositorRef.current = null;
      for (const bm of bitmaps.values()) {
        try {
          bm.close();
        } catch {
          // Already closed
        }
      }
      bitmaps.clear();
    };
  }, []);

  // Run pending images sequentially through ML Worker
  useEffect(() => {
    const pendingFiles = files.filter((file) => {
      const state = entriesRef.current[file.id];
      const needsRescan =
        state?.status === 'done' &&
        state.scanResult &&
        (state.scanResult.preset !== scannedPreset ||
          state.scanResult.tier !== scannedTier);
      return (!state || state.status === 'pending' || needsRescan) && !scanningIdsRef.current.has(file.id);
    });

    if (pendingFiles.length === 0) return;

    const controller = new AbortController();
    scanAbortRef.current = controller;
    const scanningIds = scanningIdsRef.current;
    let effectDisposed = false;
    let userCancelled = false;
    const cancelRun = () => {
      userCancelled = true;
      controller.abort();
    };
    cancelActiveScanRef.current = cancelRun;
    const reportedModels = new Set<string>();

    const runQueue = async () => {
      for (let i = 0; i < pendingFiles.length; i += 1) {
        if (effectDisposed || userCancelled || controller.signal.aborted) break;
        const file = pendingFiles[i];
        scanningIds.add(file.id);
        setScanningIndex({ current: i + 1, total: pendingFiles.length });
        updateEntries((prev) => ({
          ...prev,
          [file.id]: { status: 'scanning' },
        }));

        try {
          const result = await mlClient.analyzeImage(file.file, {
            mediaId: file.id,
            preset: scannedPreset,
            tier: scannedTier,
            signal: controller.signal,
            onProgress: (ev) => {
              if (!effectDisposed && !userCancelled) setWorkerProgress(ev);
            },
          });

          if (effectDisposed) return;
          if (userCancelled || controller.signal.aborted) {
            updateEntries((prev) => ({
              ...prev,
              [file.id]: { status: 'error', errorMessage: t('modelsDialog.statusCancelled') },
            }));
            break;
          }

          let downloadedAny = false;
          for (const m of result.modelsLoaded) {
            if (!m.cached) downloadedAny = true;
            if (!reportedModels.has(m.modelId)) {
              reportedModels.add(m.modelId);
              trackEvent('model_loaded', {
                model_group: m.modelId,
                tier: scannedTier,
                cached: m.cached,
                backend: m.backend,
              });
            }
          }
          if (downloadedAny) {
            onCacheMutatedRef.current?.();
          }

          trackEvent('scan_completed', {
            media_type: 'image',
            mode: scannedPreset,
            tier: scannedTier,
            duration_bucket: '<30s',
            backend: result.scanResult.backend,
          });

          updateEntries((prev) => ({
            ...prev,
            [file.id]: {
              status: 'done',
              scanResult: result.scanResult,
              inferenceMs: result.inferenceMs,
            },
          }));
        } catch (err) {
          if (effectDisposed) return;
          if (userCancelled || (err instanceof DOMException && err.name === 'AbortError')) {
            updateEntries((prev) => ({
              ...prev,
              [file.id]: { status: 'error', errorMessage: t('modelsDialog.statusCancelled') },
            }));
            break;
          }
          updateEntries((prev) => ({
            ...prev,
            [file.id]: {
              status: 'error',
              errorMessage: err instanceof Error ? err.message : String(err),
            },
          }));
        } finally {
          if (!effectDisposed) {
            scanningIds.delete(file.id);
          }
        }
      }

      if (!effectDisposed) {
        setScanningIndex(null);
        setWorkerProgress(null);
        if (cancelActiveScanRef.current === cancelRun) {
          cancelActiveScanRef.current = null;
        }
      }
    };

    void runQueue();

    return () => {
      effectDisposed = true;
      controller.abort();
      if (cancelActiveScanRef.current === cancelRun) {
        cancelActiveScanRef.current = null;
      }
      for (const file of pendingFiles) {
        scanningIds.delete(file.id);
        if (entriesRef.current[file.id]?.status === 'scanning') {
          entriesRef.current = {
            ...entriesRef.current,
            [file.id]: { status: 'pending' },
          };
        }
      }
    };
  }, [files, scannedPreset, scannedTier, scanRunId, updateEntries, t]);

  const activeFile = useMemo(
    () => files.find((f) => f.id === effectiveSelectedId) ?? files[0],
    [files, effectiveSelectedId],
  );
  const activeEntry = activeFile ? entries[activeFile.id] : undefined;

  const activeRegions = useMemo(() => {
    if (!activeEntry?.scanResult) return [];
    return resolveBlurRegionsForFrame(activeEntry.scanResult, renderConfig, 0);
  }, [activeEntry, renderConfig]);

  // Render live preview canvas whenever image, regions, style, or compare toggle changes
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas || !activeFile) return;

    let cancelled = false;

    const draw = async () => {
      let bitmap = bitmapCacheRef.current.get(activeFile.id);
      if (!bitmap) {
        bitmap = await createImageBitmap(activeFile.file);
        if (cancelled) {
          bitmap.close();
          return;
        }
        bitmapCacheRef.current.set(activeFile.id, bitmap);
      }

      if (!compositorRef.current) {
        compositorRef.current = new BlurCompositor(canvas);
      }

      const regionsToDraw = showOriginal ? [] : activeRegions;
      const renderer = compositorRef.current.render(
        bitmap,
        regionsToDraw,
        renderConfig,
      );
      if (!cancelled) {
        setActiveRenderer(renderer);
      }
    };

    void draw();

    return () => {
      cancelled = true;
    };
  }, [activeFile, activeRegions, renderConfig, showOriginal]);

  const handleDownloadSingle = useCallback(
    async (file: LoadedMediaFile, scanResult: ScanResult) => {
      setIsExporting({ mode: 'single', current: 1, total: 1 });
      try {
        const exported = await renderBlurredImageBlob(file.file, scanResult, renderConfig);
        triggerBlobDownload(exported.blob, exported.filename);
        trackEvent('image_converted', {
          mode: scanResult.preset,
          blur_style: renderConfig.style,
          batch_size_bucket: '1',
        });
        return exported.filename;
      } finally {
        setIsExporting(null);
      }
    },
    [renderConfig],
  );

  const handleDownloadZip = useCallback(async () => {
    const ready = files
      .map((file) => ({ file, scanResult: entries[file.id]?.scanResult }))
      .filter((x): x is { file: LoadedMediaFile; scanResult: ScanResult } => Boolean(x.scanResult));
    if (ready.length === 0) return;

    setIsExporting({ mode: 'zip', current: 0, total: ready.length });
    try {
      const zipEntries: Array<{ filename: string; bytes: Uint8Array }> = [];
      for (let i = 0; i < ready.length; i += 1) {
        setIsExporting({ mode: 'zip', current: i + 1, total: ready.length });
        const exported = await renderBlurredImageBlob(
          ready[i].file.file,
          ready[i].scanResult,
          renderConfig,
        );
        const bytes = new Uint8Array(await exported.blob.arrayBuffer());
        zipEntries.push({ filename: exported.filename, bytes });
      }
      const zipBlob = createBatchZipBlob(zipEntries);
      const zipName = `blurrify-batch-${ready.length}.zip`;
      triggerBlobDownload(zipBlob, zipName);
      trackEvent('image_converted', {
        mode: scannedPreset,
        blur_style: renderConfig.style,
        batch_size_bucket: bucketBatchSize(ready.length),
      });
      return zipName;
    } finally {
      setIsExporting(null);
    }
  }, [entries, files, renderConfig, scannedPreset]);

  // 1-Click Auto-Convert fast path for image batches
  useEffect(() => {
    if (!sessionConfig.autoConvert || files.length === 0) return;
    const allDone = files.every((f) => entries[f.id]?.status === 'done' && entries[f.id]?.scanResult);
    if (!allDone) return;

    const key = `${scannedPreset}-${scannedTier}-${files.map((f) => f.id).join(',')}`;
    if (autoConvertedKeyRef.current === key) return;
    autoConvertedKeyRef.current = key;

    const trigger = async () => {
      if (files.length === 1 && entries[files[0].id]?.scanResult) {
        const name = await handleDownloadSingle(files[0], entries[files[0].id].scanResult!);
        if (name) {
          setAutoConvertBanner(t('imageStudio.autoConvertDone', { target: name }));
        }
      } else {
        const zipName = await handleDownloadZip();
        if (zipName) {
          setAutoConvertBanner(t('imageStudio.autoConvertDone', { target: zipName }));
        }
      }
    };
    void trigger();
  }, [entries, files, handleDownloadSingle, handleDownloadZip, scannedPreset, scannedTier, sessionConfig.autoConvert, t]);

  const handleTrackOverride = (trackId: string, override: TrackOverride) => {
    if (!activeFile) return;
    updateEntries((prev) => {
      const current = prev[activeFile.id];
      if (!current?.scanResult) return prev;
      return {
        ...prev,
        [activeFile.id]: {
          ...current,
          scanResult: {
            ...current.scanResult,
            tracks: current.scanResult.tracks.map((tr) =>
              tr.trackId === trackId ? { ...tr, override } : tr,
            ),
          },
        },
      };
    });
  };

  const handleRescan = () => {
    setAutoConvertBanner(null);
    autoConvertedKeyRef.current = null;
    scanningIdsRef.current.clear();
    setScannedPreset(activePreset);
    setScannedTier(activeTier);
    setRenderConfig((prev) => ({
      ...prev,
      confidenceThreshold: getDefaultConfidenceThreshold(activePreset),
    }));
    onUpdateSessionConfig({
      ...sessionConfig,
      preset: activePreset,
      tier: activeTier,
    });
    updateEntries(() => ({}));
    setScanRunId((n) => n + 1);
  };

  const handleRetryImage = (id: string) => {
    scanningIdsRef.current.delete(id);
    updateEntries((prev) => ({
      ...prev,
      [id]: { status: 'pending' },
    }));
    setScanRunId((n) => n + 1);
  };

  const handleAddInput = (e: ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (picked.length > 0) {
      onAddImages(picked);
    }
  };

  const handleToggleExtraClass = (label: string, checked: boolean) => {
    setRenderConfig((prev) => {
      const current = new Set(prev.nsfwExtraClasses ?? []);
      if (checked) current.add(label);
      else current.delete(label);
      return { ...prev, nsfwExtraClasses: Array.from(current) };
    });
  };

  const presetDirty = activePreset !== scannedPreset || activeTier !== scannedTier;
  const readyCount = files.filter((f) => entries[f.id]?.status === 'done').length;
  const isBusyScanning = scanningIndex !== null;

  const formatBackend = (backend: ExecutionBackend) =>
    t(`imageStudio.backendShort.${backend}`);

  return (
    <section className="space-y-5">
      {/* Top Studio Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <button
            type="button"
            onClick={onBackToConfigure}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            <span>{t('imageStudio.backToConfig')}</span>
          </button>
          <h1
            id="main-heading"
            tabIndex={-1}
            className="mt-1 text-2xl font-bold tracking-tight text-primary"
          >
            {t('imageStudio.heading')}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onResetHome}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-border-strong bg-elevated px-3.5 py-2 text-xs font-semibold text-secondary transition-colors hover:border-accent hover:text-primary"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            <span>{t('imageStudio.convertAnother')}</span>
          </button>

          {activeFile && activeEntry?.scanResult && (
            <button
              type="button"
              disabled={isExporting !== null}
              onClick={() => {
                void handleDownloadSingle(activeFile, activeEntry.scanResult!);
              }}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-accent-contrast shadow-sm transition-colors hover:bg-accent-hover disabled:opacity-60"
            >
              {isExporting?.mode === 'single' ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="size-4" aria-hidden="true" />
              )}
              <span>
                {isExporting?.mode === 'single'
                  ? t('imageStudio.exporting')
                  : t('imageStudio.downloadImage')}
              </span>
            </button>
          )}

          {files.length > 1 && (
            <button
              type="button"
              disabled={isExporting !== null || readyCount === 0}
              onClick={() => {
                void handleDownloadZip();
              }}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-accent bg-accent-soft/40 px-4 py-2 text-xs font-semibold text-primary transition-colors hover:bg-accent-soft/70 disabled:opacity-50"
            >
              {isExporting?.mode === 'zip' ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <Archive className="size-4 text-accent" aria-hidden="true" />
              )}
              <span>
                {isExporting?.mode === 'zip'
                  ? t('imageStudio.exportingZip', {
                      current: isExporting.current,
                      total: isExporting.total,
                    })
                  : t('imageStudio.downloadZip', { count: readyCount })}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Active Worker Progress HUD */}
      {isBusyScanning && (
        <div
          role="status"
          aria-live="polite"
          className="space-y-2 rounded-xl border border-accent/40 bg-accent-soft/20 px-4 py-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-semibold text-primary">
              <Loader2 className="size-4 animate-spin text-accent" aria-hidden="true" />
              <span>
                {workerProgress?.phase === 'downloading'
                  ? t('imageStudio.downloadingTitle')
                  : t('imageStudio.scanningTitle', {
                      current: scanningIndex.current,
                      total: scanningIndex.total,
                    })}
              </span>
              {workerProgress?.detail && (
                <span className="font-normal text-secondary">
                  · {workerProgress.detail}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                if (cancelActiveScanRef.current) {
                  cancelActiveScanRef.current();
                } else {
                  scanAbortRef.current?.abort();
                }
              }}
              className="inline-flex items-center gap-1 rounded-md border border-border-strong bg-surface px-2 py-1 text-[11px] font-medium text-secondary hover:text-status-danger"
            >
              <X className="size-3" aria-hidden="true" />
              <span>{t('imageStudio.cancelScan')}</span>
            </button>
          </div>
          <progress
            className="blurrify-progress"
            max={100}
            value={workerProgress ? workerProgress.percent : undefined}
          />
          <p className="text-[11px] text-muted">{t('imageStudio.scanningHint')}</p>
        </div>
      )}

      {autoConvertBanner && (
        <div
          role="status"
          className="rounded-xl border border-status-ok/40 bg-status-ok-bg px-4 py-2.5 text-xs font-medium text-status-ok"
        >
          {autoConvertBanner}
        </div>
      )}

      {/* Main Studio Split Layout */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Center Viewport + Filmstrip */}
        <div className="space-y-4 lg:col-span-8">
          <div className="overflow-hidden rounded-2xl border border-border-strong bg-surface">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-4 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-primary">
                  {activeFile?.name}
                </p>
                <p className="text-[11px] text-muted">
                  {activeFile?.width && activeFile?.height
                    ? `${activeFile.width} × ${activeFile.height}`
                    : ''}
                  {activeEntry?.scanResult && (
                    <>
                      {' · '}
                      {t('imageStudio.blurredCount', {
                        count: activeRegions.length,
                      })}
                      {' · '}
                      {t('imageStudio.inferenceTime', {
                        ms: activeEntry.inferenceMs ?? 0,
                      })}
                      {' · '}
                      {formatBackend(activeEntry.scanResult.backend)}
                      {' · '}
                      {t('imageStudio.rendererLabel', {
                        renderer: activeRenderer === 'webgl2' ? 'WebGL2' : 'Canvas 2D',
                      })}
                    </>
                  )}
                </p>
              </div>

              <button
                type="button"
                aria-pressed={showOriginal}
                onClick={() => setShowOriginal((v) => !v)}
                className={`inline-flex min-h-8 items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-semibold transition-colors ${
                  showOriginal
                    ? 'border-status-warn/50 bg-status-warn-bg text-status-warn'
                    : 'border-border-strong bg-elevated text-secondary hover:border-accent hover:text-primary'
                }`}
              >
                {showOriginal ? (
                  <Eye className="size-3.5" aria-hidden="true" />
                ) : (
                  <EyeOff className="size-3.5" aria-hidden="true" />
                )}
                <span>
                  {showOriginal
                    ? t('imageStudio.showingOriginal')
                    : t('imageStudio.compareOriginal')}
                </span>
              </button>
            </div>

            <div className="relative flex min-h-[20rem] items-center justify-center bg-canvas p-3">
              <canvas
                ref={previewCanvasRef}
                aria-label={
                  showOriginal
                    ? t('imageStudio.showingOriginal')
                    : t('imageStudio.showingBlurred')
                }
                className="max-h-[60vh] max-w-full rounded-lg shadow-md"
              />

              {activeEntry?.status === 'error' && (
                <div className="absolute inset-4 flex flex-col items-center justify-center gap-3 rounded-xl border border-status-danger/40 bg-surface/95 p-6 text-center">
                  <p className="text-sm font-semibold text-status-danger">
                    {activeEntry.errorMessage}
                  </p>
                  {activeFile && (
                    <button
                      type="button"
                      onClick={() => handleRetryImage(activeFile.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-2 text-xs font-semibold text-accent-contrast"
                    >
                      <RefreshCw className="size-3.5" aria-hidden="true" />
                      <span>{t('imageStudio.retryImage')}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Batch Filmstrip */}
          <div className="rounded-2xl border border-border-subtle bg-surface p-3">
            <div className="mb-2.5 flex items-center justify-between gap-2 px-1">
              <span className="text-xs font-semibold text-secondary">
                {t('config.imageBatchSummary', { count: files.length })}
              </span>
              <div>
                <input
                  ref={addInputRef}
                  id={`${baseId}-add-images`}
                  type="file"
                  multiple
                  accept={ACCEPT_IMAGE_STRING}
                  onChange={handleAddInput}
                  className="visually-hidden"
                />
                <button
                  type="button"
                  onClick={() => addInputRef.current?.click()}
                  className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-border-strong bg-elevated px-2.5 py-1 text-xs font-medium text-primary hover:border-accent"
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  <span>{t('imageStudio.addMoreImages')}</span>
                </button>
              </div>
            </div>

            <div className="flex gap-2.5 overflow-x-auto pb-1">
              {files.map((item) => {
                const state = entries[item.id];
                const isSelected = activeFile?.id === item.id;
                const badgeText =
                  state?.status === 'done'
                    ? `${state.scanResult?.tracks.length ?? 0}`
                    : state?.status === 'scanning'
                      ? '…'
                      : state?.status === 'error'
                        ? '!'
                        : '·';

                return (
                  <div
                    key={item.id}
                    className={`group relative shrink-0 overflow-hidden rounded-xl border transition-colors ${
                      isSelected
                        ? 'border-accent ring-1 ring-accent'
                        : 'border-border-strong hover:border-accent/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className="block w-24 text-start"
                    >
                      <img
                        src={item.objectUrl}
                        alt={item.name}
                        className="h-16 w-24 bg-canvas object-cover"
                      />
                      <div className="flex items-center justify-between gap-1 bg-elevated px-1.5 py-1">
                        <span className="truncate text-[10px] font-medium text-primary">
                          {item.name}
                        </span>
                        <span
                          className={`rounded px-1 text-[9px] font-semibold ${
                            state?.status === 'error'
                              ? 'bg-status-danger-bg text-status-danger'
                              : state?.status === 'done'
                                ? 'bg-status-ok-bg text-status-ok'
                                : 'bg-surface text-muted'
                          }`}
                        >
                          {badgeText}
                        </span>
                      </div>
                    </button>

                    {files.length > 1 && (
                      <button
                        type="button"
                        onClick={() => onRemoveImage(item.id)}
                        aria-label={t('imageStudio.removeImageAria', {
                          name: item.name,
                        })}
                        className="absolute end-1 top-1 inline-flex size-5 items-center justify-center rounded-full bg-surface/90 text-muted hover:text-status-danger"
                      >
                        <Trash2 className="size-3" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right Inspector Sidebar */}
        <aside className="space-y-4 lg:col-span-4">
          {/* Preset / Tier quick switch */}
          <div className="space-y-3 rounded-2xl border border-border-subtle bg-surface p-4">
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1 text-[11px] font-semibold text-secondary">
                <span>{t('presets.legend')}</span>
                <select
                  value={activePreset}
                  onChange={(e) => setActivePreset(e.target.value as PresetMode)}
                  className="block w-full rounded-lg border border-border-strong bg-elevated px-2.5 py-1.5 text-xs font-medium text-primary"
                >
                  <option value="women">{t('presets.women.title')}</option>
                  <option value="nsfw_awrah">{t('presets.nsfw_awrah.title')}</option>
                  <option value="men">{t('presets.men.title')}</option>
                  <option value="all_faces">{t('presets.all_faces.title')}</option>
                </select>
              </label>

              <label className="space-y-1 text-[11px] font-semibold text-secondary">
                <span>{t('config.tierLabel')}</span>
                <select
                  value={activeTier}
                  onChange={(e) => setActiveTier(e.target.value as QualityTier)}
                  className="block w-full rounded-lg border border-border-strong bg-elevated px-2.5 py-1.5 text-xs font-medium text-primary"
                >
                  <option value="standard">{t('config.tierStandard')}</option>
                  <option value="high">{t('config.tierHigh')}</option>
                </select>
              </label>
            </div>

            {presetDirty && (
              <div className="space-y-2 rounded-lg border border-status-warn/40 bg-status-warn-bg p-2.5 text-[11px] text-status-warn">
                <p>{t('imageStudio.presetTierNotice')}</p>
                <button
                  type="button"
                  onClick={handleRescan}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-contrast hover:bg-accent-hover"
                >
                  <RefreshCw className="size-3.5" aria-hidden="true" />
                  <span>{t('imageStudio.rescanButton')}</span>
                </button>
              </div>
            )}
          </div>

          {/* Instant Live Style Controls */}
          <div className="space-y-4 rounded-2xl border border-border-strong bg-surface p-4">
            <div>
              <h2 className="text-sm font-semibold text-primary">
                {t('imageStudio.styleSectionTitle')}
              </h2>
              <p className="text-[11px] text-muted">
                {t('imageStudio.styleSectionHint')}
              </p>
            </div>

            <fieldset className="space-y-1.5">
              <legend className="text-xs font-semibold text-secondary">
                {t('config.styleLabel')}
              </legend>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { value: 'gaussian', label: t('config.styleGaussian') },
                    { value: 'pixelate', label: t('config.stylePixelate') },
                    { value: 'solid_black', label: t('config.styleBlack') },
                  ] satisfies ReadonlyArray<{ value: BlurStyle; label: string }>
                ).map((opt) => {
                  const active = renderConfig.style === opt.value;
                  const id = `${baseId}-live-style-${opt.value}`;
                  return (
                    <label
                      key={opt.value}
                      htmlFor={id}
                      className={`radio-pill flex min-h-9 cursor-pointer items-center justify-center rounded-lg border px-2 text-center text-[11px] transition-colors ${
                        active
                          ? 'border-accent bg-accent-soft/40 font-semibold text-primary'
                          : 'border-border-strong bg-elevated text-secondary hover:border-accent/60'
                      }`}
                    >
                      <input
                        id={id}
                        type="radio"
                        name={`${baseId}-live-style`}
                        value={opt.value}
                        checked={active}
                        onChange={() =>
                          setRenderConfig((prev) => ({ ...prev, style: opt.value }))
                        }
                        className="sr-radio"
                      />
                      <span>{opt.label}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            {/* Intensity Slider */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <label
                  htmlFor={`${baseId}-intensity`}
                  className="font-semibold text-secondary"
                >
                  {t('imageStudio.intensityLabel')}
                </label>
                <span className="font-medium text-primary">
                  {renderConfig.intensity}%
                </span>
              </div>
              <input
                id={`${baseId}-intensity`}
                type="range"
                min={1}
                max={100}
                value={renderConfig.intensity}
                aria-valuetext={`${renderConfig.intensity}%`}
                style={sliderStyle(renderConfig.intensity, 1, 100)}
                onChange={(e) =>
                  setRenderConfig((prev) => ({
                    ...prev,
                    intensity: Number(e.target.value),
                  }))
                }
                className="blurrify-slider"
              />
            </div>

            {/* Mask Padding Slider */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <label
                  htmlFor={`${baseId}-padding`}
                  className="font-semibold text-secondary"
                >
                  {t('imageStudio.paddingLabel')}
                </label>
                <span className="font-medium text-primary">
                  {t('imageStudio.paddingValue', {
                    px: renderConfig.maskPaddingPx,
                  })}
                </span>
              </div>
              <input
                id={`${baseId}-padding`}
                type="range"
                min={0}
                max={40}
                value={renderConfig.maskPaddingPx}
                aria-valuetext={`${renderConfig.maskPaddingPx} px`}
                style={sliderStyle(renderConfig.maskPaddingPx, 0, 40)}
                onChange={(e) =>
                  setRenderConfig((prev) => ({
                    ...prev,
                    maskPaddingPx: Number(e.target.value),
                  }))
                }
                className="blurrify-slider"
              />
            </div>

            {/* Strictness toggle for Women / Men */}
            {(scannedPreset === 'women' || scannedPreset === 'men') && (
              <fieldset className="space-y-1.5">
                <legend className="text-xs font-semibold text-secondary">
                  {t('imageStudio.strictnessLabel')}
                </legend>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { value: 'balanced', label: t('config.strictnessBalanced') },
                      { value: 'strict', label: t('config.strictnessStrict') },
                    ] satisfies ReadonlyArray<{ value: StrictnessLevel; label: string }>
                  ).map((opt) => {
                    const active = renderConfig.strictness === opt.value;
                    const id = `${baseId}-live-strict-${opt.value}`;
                    return (
                      <label
                        key={opt.value}
                        htmlFor={id}
                        className={`radio-pill flex min-h-9 cursor-pointer items-center justify-center rounded-lg border px-2 text-center text-[11px] transition-colors ${
                          active
                            ? 'border-accent bg-accent-soft/40 font-semibold text-primary'
                            : 'border-border-strong bg-elevated text-secondary hover:border-accent/60'
                        }`}
                      >
                        <input
                          id={id}
                          type="radio"
                          name={`${baseId}-live-strict`}
                          value={opt.value}
                          checked={active}
                          onChange={() =>
                            setRenderConfig((prev) => ({
                              ...prev,
                              strictness: opt.value,
                            }))
                          }
                          className="sr-radio"
                        />
                        <span>{opt.label}</span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            )}

            {/* Female face & pixel-accurate Modest Awrah masks for NSFW mode */}
            {scannedPreset === 'nsfw_awrah' && (
              <div className="space-y-2">
                <label
                  htmlFor={`${baseId}-nsfw-face`}
                  className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border-subtle bg-elevated px-3 py-2 text-xs text-primary"
                >
                  <input
                    id={`${baseId}-nsfw-face`}
                    type="checkbox"
                    checked={renderConfig.blurFemaleFaceInNsfwMode}
                    onChange={(e) =>
                      setRenderConfig((prev) => ({
                        ...prev,
                        blurFemaleFaceInNsfwMode: e.target.checked,
                      }))
                    }
                    className="size-4 rounded"
                  />
                  <span>{t('imageStudio.blurFemaleFaceLabel')}</span>
                </label>

                <fieldset className="space-y-1.5 rounded-lg border border-border-subtle bg-elevated/60 p-2.5">
                  <legend className="px-1 text-[11px] font-semibold text-secondary">
                    {t('imageStudio.pixelAwrahTitle')}
                  </legend>
                  <div className="grid grid-cols-2 gap-1.5">
                    {SEGFORMER_AWRAH_CLASSES.map((cls: SegFormerAwrahLabel) => {
                      const checked = (renderConfig.nsfwExtraClasses ?? []).includes(cls);
                      const labelKey =
                        cls === 'AWRAH_HAIR'
                          ? 'imageStudio.pixelAwrahHair'
                          : cls === 'AWRAH_ARMS'
                            ? 'imageStudio.pixelAwrahArms'
                            : cls === 'AWRAH_LEGS'
                              ? 'imageStudio.pixelAwrahLegs'
                              : 'imageStudio.pixelAwrahFace';
                      return (
                        <label
                          key={cls}
                          className="flex cursor-pointer items-center gap-2 rounded-md border border-border-subtle bg-surface px-2 py-1.5 text-[11px] font-medium text-primary"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              handleToggleExtraClass(cls, e.target.checked)
                            }
                            className="size-3.5 rounded"
                          />
                          <span>{t(labelKey)}</span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              </div>
            )}

            {/* Native Advanced Disclosure */}
            <details className="blurrify-details rounded-xl border border-border-subtle bg-elevated/60 px-3 py-2.5">
              <summary className="text-xs font-semibold text-secondary hover:text-primary">
                <ChevronDown className="details-chevron" aria-hidden="true" />
                <span>{t('imageStudio.advancedTitle')}</span>
              </summary>

              <div className="mt-3 space-y-3 pt-1">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <label
                      htmlFor={`${baseId}-conf`}
                      className="font-medium text-secondary"
                    >
                      {t('imageStudio.confidenceLabel')}
                    </label>
                    <span className="font-medium text-primary">
                      {Math.round(renderConfig.confidenceThreshold * 100)}%
                    </span>
                  </div>
                  <input
                    id={`${baseId}-conf`}
                    type="range"
                    min={0.15}
                    max={0.9}
                    step={0.05}
                    value={renderConfig.confidenceThreshold}
                    aria-valuetext={`${Math.round(renderConfig.confidenceThreshold * 100)}%`}
                    style={sliderStyle(renderConfig.confidenceThreshold, 0.15, 0.9)}
                    onChange={(e) =>
                      setRenderConfig((prev) => ({
                        ...prev,
                        confidenceThreshold: Number(e.target.value),
                      }))
                    }
                    className="blurrify-slider"
                  />
                </div>

                {scannedPreset === 'nsfw_awrah' && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold text-secondary">
                      {t('imageStudio.extraAwrahLabel')}
                    </p>
                    <div className="grid grid-cols-1 gap-1">
                      {NUDENET_CONFIGURABLE_CLASSES.map((cls) => {
                        const checked = (renderConfig.nsfwExtraClasses ?? []).includes(cls);
                        return (
                          <label
                            key={cls}
                            className="flex cursor-pointer items-center gap-2 text-[11px] text-secondary"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                handleToggleExtraClass(cls, e.target.checked)
                              }
                              className="size-3.5 rounded"
                            />
                            <code>{cls}</code>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </details>
          </div>

          {/* Detected Regions / Tracks Override List */}
          <div className="space-y-3 rounded-2xl border border-border-strong bg-surface p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-primary">
                {t('imageStudio.tracksSectionTitle')}
              </h2>
              <span className="rounded-md bg-elevated px-2 py-0.5 text-[11px] font-medium text-muted">
                {t('imageStudio.detectedCount', {
                  count: activeEntry?.scanResult?.tracks.length ?? 0,
                })}
              </span>
            </div>

            {!activeEntry?.scanResult || activeEntry.scanResult.tracks.length === 0 ? (
              <p className="rounded-xl border border-border-subtle bg-elevated px-3 py-3 text-xs leading-relaxed text-muted">
                {activeEntry?.status === 'scanning'
                  ? t('imageStudio.statusScanning')
                  : t('imageStudio.tracksEmpty')}
              </p>
            ) : (
              <ul className="max-h-72 space-y-2 overflow-y-auto pe-1">
                {activeEntry.scanResult.tracks.map((track) => {
                  const kf = track.keyframes[0];
                  const isBlurred = activeRegions.some((r) => r.trackId === track.trackId);
                  const genderLabel =
                    track.consensusGender === 'female'
                      ? t('imageStudio.genderFemale')
                      : track.consensusGender === 'male'
                        ? t('imageStudio.genderMale')
                        : t('imageStudio.genderUnknown');
                  const badgeLabel =
                    kf?.regionLabel ??
                    `${
                      track.kind === 'person'
                        ? t('imageStudio.kindPerson')
                        : t('imageStudio.kindFace')
                    } · ${genderLabel}`;

                  return (
                    <li
                      key={track.trackId}
                      className="flex items-center gap-2.5 rounded-xl border border-border-subtle bg-elevated p-2"
                    >
                      {track.thumbnailDataUrl ? (
                        <img
                          src={track.thumbnailDataUrl}
                          alt={badgeLabel}
                          className="size-11 shrink-0 rounded-lg border border-border-subtle bg-canvas object-cover"
                        />
                      ) : (
                        <div className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-canvas text-[10px] font-semibold text-muted">
                          {track.trackId.slice(-2)}
                        </div>
                      )}

                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-center justify-between gap-1">
                          <span
                            className={`truncate rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              isBlurred
                                ? 'bg-accent-soft/50 text-accent'
                                : 'bg-surface text-muted'
                            }`}
                          >
                            {badgeLabel}
                          </span>
                          <span className="shrink-0 text-[10px] text-muted">
                            {Math.round((kf?.confidence ?? 0) * 100)}%
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-1">
                          {(
                            [
                              { value: 'auto', label: t('imageStudio.overrideAuto') },
                              { value: 'force_blur', label: t('imageStudio.overrideBlur') },
                              { value: 'force_unblur', label: t('imageStudio.overrideUnblur') },
                            ] satisfies ReadonlyArray<{ value: TrackOverride; label: string }>
                          ).map((opt) => {
                            const active = track.override === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                aria-pressed={active}
                                onClick={() => handleTrackOverride(track.trackId, opt.value)}
                                className={`rounded-md border px-1 py-1 text-[10px] font-semibold transition-colors ${
                                  active
                                    ? 'border-accent bg-accent text-accent-contrast'
                                    : 'border-border-strong bg-surface text-secondary hover:border-accent/60'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}
