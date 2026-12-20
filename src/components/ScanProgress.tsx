import { useId } from 'react';
import { AlertTriangle, ArrowLeft, Film, RotateCcw, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { formatDuration } from '../lib/media';
import type {
  LoadedMediaFile,
  PresetMode,
  QualityTier,
  WorkerProgressEvent,
} from '../types/pipeline';

interface ScanProgressProps {
  videoFile: LoadedMediaFile;
  preset: PresetMode;
  tier: QualityTier;
  progress: WorkerProgressEvent | null;
  errorMessage: string | null;
  autoConvert?: boolean;
  onCancel: () => void;
  onRetry: () => void;
  onBackToSettings: () => void;
}

export function ScanProgress({
  videoFile,
  preset,
  tier,
  progress,
  errorMessage,
  autoConvert = false,
  onCancel,
  onRetry,
  onBackToSettings,
}: ScanProgressProps) {
  const { t } = useI18n();
  const progressLabelId = useId();

  const isError = errorMessage !== null;
  const isDownloading = progress?.phase === 'downloading';
  const rawPercent =
    progress && Number.isFinite(progress.percent)
      ? Math.max(0, Math.min(100, progress.percent))
      : null;
  const displayPercent = rawPercent !== null ? Math.round(rawPercent) : null;
  const isIndeterminate =
    !isError && (progress === null || rawPercent === null || rawPercent === 0);
  const heading =
    progress === null
      ? t('videoScan.preparingHeading')
      : isDownloading
        ? t('videoScan.downloadingHeading')
        : t('videoScan.scanningHeading');

  if (isError) {
    return (
      <section className="mx-auto max-w-2xl space-y-5 rounded-2xl border border-status-danger/40 bg-surface p-6">
        <div className="flex items-start gap-3">
          <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-status-danger-bg text-status-danger">
            <AlertTriangle className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1 text-start">
            <h1
              id="main-heading"
              tabIndex={-1}
              className="text-lg font-bold tracking-tight text-primary"
            >
              {t('videoScan.errorHeading')}
            </h1>
            <p className="mt-1 text-sm text-secondary">{errorMessage}</p>
            <p className="mt-2 truncate text-xs text-muted">{videoFile.name}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-accent-contrast transition-colors hover:bg-accent-hover"
          >
            <RotateCcw className="size-4" aria-hidden="true" />
            <span>{t('videoScan.retryButton')}</span>
          </button>
          <button
            type="button"
            onClick={onBackToSettings}
            className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border-strong bg-elevated px-4 py-2 text-sm font-medium text-primary transition-colors hover:border-accent"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            <span>{t('videoScan.backToSettings')}</span>
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="mx-auto max-w-2xl space-y-6 rounded-2xl border border-border-strong bg-surface p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft/50 text-accent">
            <Film className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0 text-start">
            <h1
              id="main-heading"
              tabIndex={-1}
              className="text-lg font-bold tracking-tight text-primary"
            >
              {heading}
            </h1>
            <p className="mt-0.5 truncate text-xs text-muted">
              {videoFile.name}
              {videoFile.durationSec !== null
                ? ` · ${formatDuration(videoFile.durationSec)}`
                : ''}
            </p>
            <p className="mt-1 text-xs font-medium text-secondary">
              {t(`presets.${preset}.title`)} ·{' '}
              {tier === 'high' ? t('config.tierHigh') : t('config.tierStandard')}
            </p>
          </div>
        </div>

        {autoConvert && (
          <span className="inline-flex shrink-0 items-center rounded-full border border-accent/40 bg-accent-soft/40 px-2.5 py-1 text-xs font-semibold text-accent">
            {t('videoScan.autoConvertBadge')}
          </span>
        )}
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span id={progressLabelId} className="truncate font-medium text-secondary">
            {progress?.detail ?? t('videoScan.preparingDetail')}
          </span>
          <span className="shrink-0 font-semibold text-primary tabular-nums">
            {isIndeterminate
              ? '—'
              : t('videoScan.percentLabel', { percent: displayPercent ?? 0 })}
          </span>
        </div>

        <progress
          key={progress?.phase ?? 'preparing'}
          className="blurrify-progress"
          max={100}
          value={isIndeterminate ? undefined : (rawPercent ?? 0)}
          aria-labelledby={progressLabelId}
        />

        {progress?.etaSec !== undefined && (
          <p className="text-end text-xs text-muted tabular-nums">
            {t('videoScan.etaRemaining', {
              time: formatDuration(progress.etaSec),
            })}
          </p>
        )}

        <div
          role="status"
          aria-live="polite"
          className="sr-only"
        >
          {heading}{' '}
          {isIndeterminate
            ? ''
            : t('videoScan.percentLabel', { percent: displayPercent ?? 0 })}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-4">
        <p className="text-xs text-muted">{t('videoScan.privacyHint')}</p>
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-border-strong bg-elevated px-3.5 py-1.5 text-xs font-semibold text-primary transition-colors hover:border-status-danger hover:bg-status-danger-bg hover:text-status-danger"
        >
          <X className="size-3.5" aria-hidden="true" />
          <span>{t('videoScan.cancelButton')}</span>
        </button>
      </div>
    </section>
  );
}
