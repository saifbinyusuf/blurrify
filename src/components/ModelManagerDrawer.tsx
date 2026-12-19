import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type MouseEvent,
} from 'react';
import {
  CheckCircle2,
  Download,
  HardDrive,
  Loader2,
  Trash2,
  X,
} from 'lucide-react';
import { MODEL_LIST, formatBytes, type ModelId } from '../config/models';
import { useI18n } from '../i18n';
import {
  clearModelCache,
  deleteCachedModel,
  fetchModelManifest,
  getCacheStatus,
  loadModelBytes,
  predownloadModels,
  warmOrtRuntimeCache,
} from '../storage/modelCache';
import type { ModelCacheSummary } from '../types/pipeline';

interface ModelManagerDrawerProps {
  open: boolean;
  onClose: () => void;
  onCacheChange?: (summary: ModelCacheSummary) => void;
}

export function ModelManagerDrawer({
  open,
  onClose,
  onCacheChange,
}: ModelManagerDrawerProps) {
  const { t } = useI18n();
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [summary, setSummary] = useState<ModelCacheSummary | null>(null);
  const [busyMode, setBusyMode] = useState<'none' | 'all' | 'clearing' | ModelId>('none');
  const [modelProgress, setModelProgress] = useState<Record<string, number>>({});
  const [overallProgress, setOverallProgress] = useState<{
    percent: number;
    loadedBytes: number;
    totalBytes: number;
    currentModelId: string | null;
  } | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);

  const refreshStatus = useCallback(async () => {
    const manifest = await fetchModelManifest().catch(() => undefined);
    const next = await getCacheStatus(manifest);
    setSummary(next);
    onCacheChange?.(next);
    return next;
  }, [onCacheChange]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
      void refreshStatus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open, refreshStatus]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleBackdropClick = (e: MouseEvent<HTMLDialogElement>) => {
    if (e.target === dialogRef.current) {
      onClose();
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
    abortRef.current = null;
  };

  const handleDownloadAll = async () => {
    if (busyMode !== 'none') return;
    setStatusMessage(null);
    setBusyMode('all');

    const controller = new AbortController();
    abortRef.current = controller;
    const allIds = MODEL_LIST.map((m) => m.id);

    try {
      await warmOrtRuntimeCache(controller.signal);
      await predownloadModels(allIds, {
        signal: controller.signal,
        onProgress: (p) => {
          setOverallProgress({
            percent: p.overallPercent,
            loadedBytes: p.loadedBytes,
            totalBytes: p.totalBytes,
            currentModelId: p.currentModelId,
          });
          setModelProgress((prev) => ({
            ...prev,
            [p.currentModelId]: p.modelPercent,
          }));
        },
      });
      await refreshStatus();
      setStatusMessage({
        kind: 'ok',
        text: t('modelsDialog.statusAllReady', { count: MODEL_LIST.length }),
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setStatusMessage({
          kind: 'ok',
          text: t('modelsDialog.statusCancelled'),
        });
      } else {
        setStatusMessage({
          kind: 'error',
          text: err instanceof Error ? err.message : String(err),
        });
      }
    } finally {
      abortRef.current = null;
      setBusyMode('none');
      setOverallProgress(null);
      setModelProgress({});
    }
  };

  const handleDownloadOne = async (modelId: ModelId, modelName: string) => {
    if (busyMode !== 'none') return;
    setStatusMessage(null);
    setBusyMode(modelId);
    setModelProgress((prev) => ({ ...prev, [modelId]: 0 }));

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await warmOrtRuntimeCache(controller.signal);
      await loadModelBytes(modelId, {
        signal: controller.signal,
        onProgress: (p) => {
          setModelProgress((prev) => ({ ...prev, [modelId]: p.percent }));
        },
      });
      await refreshStatus();
      setStatusMessage({
        kind: 'ok',
        text: t('modelsDialog.statusDownloaded', { name: modelName }),
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setStatusMessage({
          kind: 'ok',
          text: t('modelsDialog.statusCancelled'),
        });
      } else {
        setStatusMessage({
          kind: 'error',
          text: err instanceof Error ? err.message : String(err),
        });
      }
    } finally {
      abortRef.current = null;
      setBusyMode('none');
      setModelProgress((prev) => {
        const next = { ...prev };
        delete next[modelId];
        return next;
      });
    }
  };

  const handleRemoveOne = async (modelId: ModelId, modelName: string) => {
    if (busyMode !== 'none') return;
    setStatusMessage(null);
    setBusyMode(modelId);
    try {
      await deleteCachedModel(modelId);
      await refreshStatus();
      setStatusMessage({
        kind: 'ok',
        text: t('modelsDialog.statusRemoved', { name: modelName }),
      });
    } finally {
      setBusyMode('none');
    }
  };

  const handleClearAll = async () => {
    if (busyMode !== 'none') return;
    setStatusMessage(null);
    setBusyMode('clearing');
    try {
      await clearModelCache();
      await refreshStatus();
      setStatusMessage({
        kind: 'ok',
        text: t('modelsDialog.statusCleared'),
      });
    } finally {
      setBusyMode('none');
    }
  };

  const allCached =
    summary !== null && summary.cachedCount === summary.totalCount && summary.totalCount > 0;
  const cachedRatio =
    summary && summary.totalBytes > 0
      ? Math.min(100, Math.round((summary.cachedBytes / summary.totalBytes) * 100))
      : 0;

  if (!open && busyMode === 'none') {
    return null;
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={handleBackdropClick}
      className="model-drawer p-0 shadow-2xl"
    >
      <div className="flex h-full flex-col bg-surface">
        <div className="flex items-start justify-between gap-4 border-b border-border-subtle px-5 py-4">
          <div>
            <h2 id={titleId} className="text-lg font-semibold text-primary">
              {t('modelsDialog.title')}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-secondary">
              {t('modelsDialog.subtitle')}
            </p>
          </div>
          <button
            type="button"
            autoFocus
            onClick={onClose}
            aria-label={t('modelsDialog.closeButton')}
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-border-strong bg-elevated text-secondary hover:text-primary"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {summary && !summary.cacheAvailable && (
            <div
              role="alert"
              className="rounded-xl border border-status-warn/40 bg-status-warn-bg px-3.5 py-2.5 text-xs text-status-warn"
            >
              {t('modelsDialog.cacheUnavailable')}
            </div>
          )}

          {/* Storage summary card */}
          <div className="space-y-3 rounded-xl border border-border-strong bg-elevated p-4">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-primary">
                <HardDrive className="size-4 text-accent" aria-hidden="true" />
                <span>
                  {summary
                    ? t('modelsDialog.summaryCached', {
                        cached: summary.cachedCount,
                        total: summary.totalCount,
                        cachedBytes: formatBytes(summary.cachedBytes),
                        totalBytes: formatBytes(summary.totalBytes),
                      })
                    : '…'}
                </span>
              </span>
              {summary && (
                <span className="font-medium text-muted">{cachedRatio}%</span>
              )}
            </div>

            <progress
              className="blurrify-progress"
              max={100}
              value={overallProgress ? overallProgress.percent : cachedRatio}
            />

            {overallProgress && (
              <p className="text-[11px] text-secondary">
                {t('modelsDialog.downloadingAll', {
                  percent: overallProgress.percent,
                })}{' '}
                · {formatBytes(overallProgress.loadedBytes)} /{' '}
                {formatBytes(overallProgress.totalBytes)}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {busyMode === 'all' ? (
                <button
                  type="button"
                  onClick={handleCancel}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-status-danger/40 bg-status-danger-bg px-3.5 py-1.5 text-xs font-semibold text-status-danger"
                >
                  <X className="size-3.5" aria-hidden="true" />
                  <span>{t('modelsDialog.cancelButton')}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busyMode !== 'none' || allCached || summary?.cacheAvailable === false}
                  onClick={() => {
                    void handleDownloadAll();
                  }}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-contrast transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-55"
                >
                  <Download className="size-3.5" aria-hidden="true" />
                  <span>
                    {allCached
                      ? t('modelsDialog.allCachedLabel')
                      : t('modelsDialog.downloadAllButton')}
                  </span>
                </button>
              )}

              <button
                type="button"
                disabled={busyMode !== 'none' || !summary || summary.cachedCount === 0}
                onClick={() => {
                  void handleClearAll();
                }}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 py-1.5 text-xs font-medium text-secondary transition-colors hover:border-status-danger hover:text-status-danger disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
                <span>
                  {busyMode === 'clearing'
                    ? t('modelsDialog.clearingCache')
                    : t('modelsDialog.clearCacheButton')}
                </span>
              </button>
            </div>
          </div>

          {statusMessage && (
            <p
              role={statusMessage.kind === 'error' ? 'alert' : 'status'}
              aria-live="polite"
              className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                statusMessage.kind === 'error'
                  ? 'border-status-danger/40 bg-status-danger-bg text-status-danger'
                  : 'border-status-ok/40 bg-status-ok-bg text-status-ok'
              }`}
            >
              {statusMessage.text}
            </p>
          )}

          {/* Per-model cards */}
          <ul className="space-y-3">
            {MODEL_LIST.map((model) => {
              const entry = summary?.entries[model.id];
              const isCached = Boolean(entry?.cached);
              const isDownloadingThis =
                busyMode === model.id ||
                overallProgress?.currentModelId === model.id;
              const pct = modelProgress[model.id];

              return (
                <li
                  key={model.id}
                  className="space-y-2.5 rounded-xl border border-border-subtle bg-elevated/60 p-3.5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="text-sm font-semibold text-primary">
                          {model.name}
                        </p>
                        <span
                          className={`inline-block rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                            model.license === 'AGPL-3.0' ||
                            model.license === 'CC-BY-NC-4.0' ||
                            model.license === 'Research-NC'
                              ? 'bg-status-warn-bg text-status-warn'
                              : 'bg-status-ok-bg text-status-ok'
                          }`}
                        >
                          {model.license}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-secondary">{model.role}</p>
                      <p className="mt-1 text-[11px] leading-snug text-muted">
                        {model.notes}
                      </p>
                      <p className="mt-1 text-[11px] text-muted">
                        {t('modelsDialog.upstreamLabel')}:{' '}
                        <code className="break-all">{model.upstreamRepo}</code>
                      </p>
                    </div>

                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        isCached
                          ? 'bg-status-ok-bg text-status-ok'
                          : 'bg-surface text-muted'
                      }`}
                    >
                      {isCached && (
                        <CheckCircle2 className="size-3" aria-hidden="true" />
                      )}
                      <span>
                        {isCached
                          ? t('modelsDialog.cachedBadge')
                          : t('modelsDialog.notCachedBadge')}
                      </span>
                    </span>
                  </div>

                  {isDownloadingThis && typeof pct === 'number' && (
                    <progress
                      className="blurrify-progress"
                      max={100}
                      value={pct}
                    />
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px] text-muted">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                      <span>
                        {formatBytes(
                          isCached && entry?.bytes ? entry.bytes : model.approxBytes,
                        )}
                      </span>
                      <span>
                        {t('modelsDialog.inputLabel')}: <code>{model.inputShape}</code>
                      </span>
                      <span className="truncate">
                        {t('modelsDialog.shaVerifiedLabel')}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {isCached ? (
                        <button
                          type="button"
                          disabled={busyMode !== 'none'}
                          aria-label={t('modelsDialog.removeOneAria', {
                            name: model.name,
                          })}
                          onClick={() => {
                            void handleRemoveOne(model.id, model.name);
                          }}
                          className="inline-flex min-h-7 items-center gap-1 rounded-md border border-border-strong bg-surface px-2 py-1 text-[11px] font-medium text-secondary hover:border-status-danger hover:text-status-danger disabled:opacity-50"
                        >
                          <Trash2 className="size-3" aria-hidden="true" />
                          <span>{t('modelsDialog.removeOneButton')}</span>
                        </button>
                      ) : isDownloadingThis && busyMode === model.id ? (
                        <button
                          type="button"
                          onClick={handleCancel}
                          className="inline-flex min-h-7 items-center gap-1 rounded-md border border-status-danger/40 bg-status-danger-bg px-2 py-1 text-[11px] font-semibold text-status-danger"
                        >
                          <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                          <span>{t('modelsDialog.cancelButton')}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyMode !== 'none'}
                          aria-label={t('modelsDialog.downloadOneAria', {
                            name: model.name,
                          })}
                          onClick={() => {
                            void handleDownloadOne(model.id, model.name);
                          }}
                          className="inline-flex min-h-7 items-center gap-1 rounded-md border border-border-strong bg-surface px-2 py-1 text-[11px] font-semibold text-primary hover:border-accent hover:text-accent disabled:opacity-50"
                        >
                          <Download className="size-3" aria-hidden="true" />
                          <span>{t('modelsDialog.downloadOneButton')}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>

          <p className="rounded-xl border border-border-subtle bg-elevated px-3.5 py-2.5 text-[11px] leading-relaxed text-secondary">
            {t('modelsDialog.licenseNote')}
          </p>
        </div>

        <div className="flex justify-end border-t border-border-subtle px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-border-strong bg-elevated px-4 py-2 text-xs font-semibold text-primary hover:border-accent"
          >
            {t('modelsDialog.closeButton')}
          </button>
        </div>
      </div>
    </dialog>
  );
}
