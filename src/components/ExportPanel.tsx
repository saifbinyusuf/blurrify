import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Columns2,
  Download,
  Eye,
  Film,
  HardDrive,
  RotateCcw,
  X,
} from 'lucide-react';
import { formatBytes } from '../config/models';
import { useI18n, type MessageKey } from '../i18n';
import { formatDuration } from '../lib/media';
import { shouldBlurTrack } from '../render/filterTracks';
import { formatSecCompact } from '../render/reviewHelpers';
import type {
  BrowserCapabilities,
  ExportAudioMode,
  ExportOptions,
  LoadedMediaFile,
  VideoExportResult,
  VideoScanResult,
  WorkerProgressEvent,
} from '../types/pipeline';
import {
  computeExportDimensions,
  estimateExportBytes,
  shouldRecommendDiskStreaming,
} from '../video/exportHelpers';

interface ExportPanelProps {
  videoFile: LoadedMediaFile;
  scanResult: VideoScanResult;
  exportOptions: ExportOptions;
  fromAutoConvert: boolean;
  capabilities: BrowserCapabilities | null;
  isExporting: boolean;
  isStreamingToDisk: boolean;
  progress: WorkerProgressEvent | null;
  exportResult: VideoExportResult | null;
  exportPreviewUrl: string | null;
  errorMessage: string | null;
  onStartMemoryExport: (overrideOptions?: ExportOptions) => void;
  onStartDiskStreamExport: (overrideOptions?: ExportOptions) => Promise<void>;
  onToggle720p: (enabled: boolean) => void;
  onCancelExport: () => void;
  onDownload: () => void;
  onOpenReview: () => void;
  onBackToSettings: () => void;
  onConvertAnother: () => void;
}

function getAudioModeLabel(
  mode: ExportAudioMode,
  container: 'mp4' | 'webm',
  audioCodec: string | null,
  t: (key: MessageKey, vars?: Record<string, string | number>) => string,
): string {
  switch (mode) {
    case 'passthrough':
      return audioCodec
        ? `${t('videoExport.summaryAudioPassthrough')} (${audioCodec.toUpperCase()})`
        : t('videoExport.summaryAudioPassthrough');
    case 'transcoded_opus':
      return t('videoExport.summaryAudioTranscodedOpus');
    case 'muted':
      return t('videoExport.summaryAudioMuted');
    case 'none':
      return t('videoExport.summaryAudioNone');
    case 'omitted_incompatible':
      return t('videoExport.summaryAudioOmitted', {
        container: container.toUpperCase(),
      });
  }
}

export function ExportPanel({
  videoFile,
  scanResult: scanData,
  exportOptions,
  fromAutoConvert,
  capabilities,
  isExporting,
  isStreamingToDisk,
  progress,
  exportResult,
  exportPreviewUrl,
  errorMessage,
  onStartMemoryExport,
  onStartDiskStreamExport,
  onToggle720p,
  onCancelExport,
  onDownload,
  onOpenReview,
  onBackToSettings,
  onConvertAnother,
}: ExportPanelProps) {
  const { t } = useI18n();
  const baseId = useId();
  const progressLabelId = useId();
  const guardrail720pId = useId();

  const [sideBySide, setSideBySide] = useState(false);
  const exportedVideoRef = useRef<HTMLVideoElement | null>(null);
  const originalVideoRef = useRef<HTMLVideoElement | null>(null);

  const { scanResult } = scanData;
  const { renderConfig } = exportOptions;

  // Sync original (muted) video playback to exported video during side-by-side compare
  useEffect(() => {
    if (!sideBySide || !exportPreviewUrl) return;
    const exportedEl = exportedVideoRef.current;
    const originalEl = originalVideoRef.current;
    if (!exportedEl || !originalEl) return;

    const syncTime = (force = false) => {
      if (!originalEl || !Number.isFinite(exportedEl.currentTime)) return;
      const drift = Math.abs(originalEl.currentTime - exportedEl.currentTime);
      if (force || drift > 0.25) {
        try {
          originalEl.currentTime = exportedEl.currentTime;
        } catch {
          // Ignore seek errors while metadata loads
        }
      }
    };

    const handlePlay = () => {
      syncTime(true);
      originalEl.playbackRate = exportedEl.playbackRate;
      void originalEl.play().catch(() => {});
    };
    const handlePause = () => {
      originalEl.pause();
      syncTime(true);
    };
    const handleSeeked = () => {
      syncTime(true);
    };
    const handleRateChange = () => {
      originalEl.playbackRate = exportedEl.playbackRate;
    };
    const handleTimeUpdate = () => {
      syncTime(false);
    };

    syncTime(true);
    originalEl.playbackRate = exportedEl.playbackRate;
    if (!exportedEl.paused) {
      void originalEl.play().catch(() => {});
    }

    exportedEl.addEventListener('play', handlePlay);
    exportedEl.addEventListener('pause', handlePause);
    exportedEl.addEventListener('seeked', handleSeeked);
    exportedEl.addEventListener('ratechange', handleRateChange);
    exportedEl.addEventListener('timeupdate', handleTimeUpdate);

    return () => {
      exportedEl.removeEventListener('play', handlePlay);
      exportedEl.removeEventListener('pause', handlePause);
      exportedEl.removeEventListener('seeked', handleSeeked);
      exportedEl.removeEventListener('ratechange', handleRateChange);
      exportedEl.removeEventListener('timeupdate', handleTimeUpdate);
      originalEl.pause();
    };
  }, [sideBySide, exportPreviewUrl]);

  const targetDims = useMemo(
    () =>
      computeExportDimensions(
        scanResult.width,
        scanResult.height,
        exportOptions.maxHeight ?? null,
      ),
    [scanResult.width, scanResult.height, exportOptions.maxHeight],
  );

  const estimatedBytes = useMemo(
    () =>
      estimateExportBytes({
        durationSec: scanResult.durationSec,
        width: scanResult.width,
        height: scanResult.height,
        fps: scanResult.fps,
        sourceSizeBytes: videoFile.sizeBytes,
        maxHeight: exportOptions.maxHeight ?? null,
      }),
    [
      scanResult.durationSec,
      scanResult.width,
      scanResult.height,
      scanResult.fps,
      videoFile.sizeBytes,
      exportOptions.maxHeight,
    ],
  );

  const recommendStream = shouldRecommendDiskStreaming({
    sourceSizeBytes: videoFile.sizeBytes,
    estimatedOutputBytes: estimatedBytes,
  });

  const blurredCount = useMemo(
    () =>
      scanResult.tracks.filter((track) =>
        shouldBlurTrack(track, scanResult.preset, renderConfig),
      ).length,
    [scanResult.tracks, scanResult.preset, renderConfig],
  );
  const overrideCount = useMemo(
    () => scanResult.tracks.filter((track) => track.override !== 'auto').length,
    [scanResult.tracks],
  );

  const styleLabel =
    renderConfig.style === 'gaussian'
      ? t('config.styleGaussian')
      : renderConfig.style === 'pixelate'
        ? t('config.stylePixelate')
        : t('config.styleBlack');

  const codecLabel =
    capabilities?.selectedVideoCodec?.label ??
    t('capabilitiesDialog.mediaLabels.imagesOnly');
  const containerTag =
    capabilities?.selectedVideoCodec?.container.toUpperCase() ?? 'MP4';
  const encoderUnavailable =
    capabilities !== null && !capabilities.videoSupported;

  // 1. Error State
  if (errorMessage !== null) {
    return (
      <section className="mx-auto max-w-2xl space-y-5 rounded-2xl border border-status-danger/40 bg-surface p-6 text-start">
        <div className="flex items-start gap-3">
          <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-status-danger-bg text-status-danger">
            <AlertTriangle className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h1
              id="main-heading"
              tabIndex={-1}
              className="text-lg font-bold tracking-tight text-primary"
            >
              {t('videoExport.errorHeading')}
            </h1>
            <p role="alert" className="mt-1 text-sm text-secondary">
              {errorMessage}
            </p>
            <p className="mt-2 truncate text-xs text-muted">{videoFile.name}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onStartMemoryExport()}
            className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-accent-contrast transition-colors hover:bg-accent-hover"
          >
            <RotateCcw className="size-4" aria-hidden="true" />
            <span>{t('videoExport.retryButton')}</span>
          </button>

          {exportOptions.maxHeight !== 720 && (
            <button
              type="button"
              onClick={() =>
                onStartMemoryExport({ ...exportOptions, maxHeight: 720 })
              }
              className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border-strong bg-elevated px-4 py-2 text-xs font-semibold text-primary transition-colors hover:border-accent"
            >
              <span>{t('videoExport.retry720pButton')}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenReview}
            className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border-strong bg-elevated px-4 py-2 text-xs font-semibold text-primary transition-colors hover:border-accent"
          >
            <Eye className="size-4" aria-hidden="true" />
            <span>{t('videoExport.openReviewButton')}</span>
          </button>

          <button
            type="button"
            onClick={onBackToSettings}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-border-strong bg-elevated px-3.5 py-2 text-xs font-medium text-secondary transition-colors hover:border-accent hover:text-primary"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            <span>{t('videoExport.backToSettings')}</span>
          </button>
        </div>
      </section>
    );
  }

  // 2. Exporting State
  if (isExporting) {
    const percent =
      progress && Number.isFinite(progress.percent)
        ? Math.max(0, Math.min(100, Math.round(progress.percent)))
        : null;
    const isIndeterminate = progress === null || percent === 0;

    return (
      <section className="mx-auto max-w-2xl space-y-6 rounded-2xl border border-border-strong bg-surface p-6 text-start">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft/50 text-accent">
              <Film className="size-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h1
                id="main-heading"
                tabIndex={-1}
                className="text-lg font-bold tracking-tight text-primary"
              >
                {t('videoExport.exportingHeading')}
              </h1>
              <p className="mt-0.5 truncate text-xs text-muted">
                {videoFile.name} · {targetDims.width}×{targetDims.height}
                {scanResult.durationSec > 0
                  ? ` · ${formatDuration(scanResult.durationSec)}`
                  : ''}
              </p>
              <p className="mt-1 text-xs font-medium text-secondary">
                {styleLabel} · {renderConfig.intensity}% ·{' '}
                {exportOptions.muteAudio
                  ? t('videoExport.summaryAudioMuted')
                  : t('videoExport.summaryAudioPassthrough')}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {fromAutoConvert && (
              <span className="inline-flex items-center rounded-full border border-accent/40 bg-accent-soft/40 px-2.5 py-1 text-xs font-semibold text-accent">
                {t('videoExport.autoConvertBadge')}
              </span>
            )}
            {isStreamingToDisk && (
              <span className="inline-flex items-center gap-1 rounded-full border border-status-ok/40 bg-status-ok-bg px-2.5 py-1 text-xs font-semibold text-status-ok">
                <HardDrive className="size-3.5" aria-hidden="true" />
                <span>{t('videoExport.streamingBadge')}</span>
              </span>
            )}
            <span className="inline-flex items-center rounded-full border border-border-strong bg-elevated px-2.5 py-1 text-xs font-semibold text-accent">
              {containerTag}
            </span>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span
              id={progressLabelId}
              className="truncate font-medium text-secondary"
            >
              {progress?.detail ?? t('videoExport.preparingDetail')}
            </span>
            <span className="shrink-0 font-semibold text-primary tabular-nums">
              {isIndeterminate
                ? '—'
                : t('videoExport.percentLabel', { percent: percent ?? 0 })}
            </span>
          </div>

          <progress
            className="blurrify-progress"
            max={100}
            value={isIndeterminate ? undefined : (percent ?? 0)}
            aria-labelledby={progressLabelId}
          />
        </div>

        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-border-subtle bg-elevated p-3">
            <dt className="text-[11px] font-medium text-muted">
              {t('videoExport.framesLabel')}
            </dt>
            <dd className="mt-1 text-sm font-semibold text-primary tabular-nums">
              {progress?.processedFrames !== undefined
                ? progress.totalFrames !== undefined
                  ? `${progress.processedFrames} / ${progress.totalFrames}`
                  : String(progress.processedFrames)
                : '—'}
            </dd>
          </div>

          <div className="rounded-xl border border-border-subtle bg-elevated p-3">
            <dt className="text-[11px] font-medium text-muted">
              {t('videoExport.speedLabel')}
            </dt>
            <dd className="mt-1 text-sm font-semibold text-primary tabular-nums">
              {progress?.fps !== undefined
                ? t('videoExport.fpsValue', { fps: progress.fps })
                : '—'}
            </dd>
          </div>

          <div className="rounded-xl border border-border-subtle bg-elevated p-3">
            <dt className="text-[11px] font-medium text-muted">
              {t('videoExport.etaLabel')}
            </dt>
            <dd className="mt-1 text-sm font-semibold text-primary tabular-nums">
              {progress?.etaSec !== undefined
                ? formatDuration(progress.etaSec)
                : t('videoExport.etaCalculating')}
            </dd>
          </div>

          <div className="rounded-xl border border-border-subtle bg-elevated p-3">
            <dt className="text-[11px] font-medium text-muted">
              {t('videoExport.formatAudioLabel')}
            </dt>
            <dd className="mt-1 text-sm font-semibold text-accent">
              {containerTag} ·{' '}
              {exportOptions.muteAudio ? 'Muted' : 'Audio'}
            </dd>
          </div>
        </dl>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-4">
          <p className="text-xs text-muted">{t('videoExport.privacyHint')}</p>
          <button
            type="button"
            onClick={onCancelExport}
            className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-border-strong bg-elevated px-3.5 py-1.5 text-xs font-semibold text-primary transition-colors hover:border-status-danger hover:bg-status-danger-bg hover:text-status-danger"
          >
            <X className="size-3.5" aria-hidden="true" />
            <span>{t('videoExport.cancelButton')}</span>
          </button>
        </div>
      </section>
    );
  }

  // 3. Done State
  if (exportResult) {
    const realtimeRatio =
      exportResult.exportMs > 0
        ? (exportResult.durationSec / (exportResult.exportMs / 1000)).toFixed(2)
        : '—';
    const rendererLabel =
      exportResult.renderer === 'webgl2' ? 'WebGL2' : 'Canvas 2D';
    const resolutionText = exportResult.downscaled
      ? t('videoExport.summaryResolutionDownscaled', {
          width: exportResult.width,
          height: exportResult.height,
        })
      : exportResult.adjustedOddDimensions
        ? t('videoExport.summaryResolutionAdjusted', {
            width: exportResult.width,
            height: exportResult.height,
          })
        : t('videoExport.summaryResolutionOriginal', {
            width: exportResult.width,
            height: exportResult.height,
          });
    const audioText = getAudioModeLabel(
      exportResult.audioMode,
      exportResult.container,
      exportResult.audioCodec,
      t,
    );
    const canDownload = Boolean(exportResult.blob || exportPreviewUrl);

    return (
      <section className="mx-auto max-w-4xl space-y-6 rounded-2xl border border-border-strong bg-surface p-6 text-start">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full border border-status-ok/40 bg-status-ok-bg px-2.5 py-0.5 text-[11px] font-semibold text-status-ok">
                <CheckCircle2 className="size-3.5" aria-hidden="true" />
                <span>
                  {exportResult.streamedToDisk
                    ? t('videoExport.savedToDiskBadge')
                    : t('videoExport.readyToDownloadBadge')}
                </span>
              </span>
              {fromAutoConvert && (
                <span className="inline-flex items-center rounded-full border border-accent/40 bg-accent-soft/40 px-2.5 py-0.5 text-[11px] font-semibold text-accent">
                  {t('videoExport.autoConvertBadge')}
                </span>
              )}
            </div>
            <h1
              id="main-heading"
              tabIndex={-1}
              className="text-2xl font-bold tracking-tight text-primary"
            >
              {t('videoExport.doneHeading')}
            </h1>
            <p className="truncate text-xs font-medium text-secondary">
              {exportResult.filename}
            </p>
          </div>

          {canDownload && (
            <button
              type="button"
              onClick={onDownload}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-sm font-semibold text-accent-contrast shadow-sm transition-colors hover:bg-accent-hover"
            >
              <Download className="size-4" aria-hidden="true" />
              <span>
                {exportResult.streamedToDisk
                  ? t('videoExport.saveCopyButton')
                  : t('videoExport.downloadButton', {
                      container: exportResult.container.toUpperCase(),
                    })}
              </span>
            </button>
          )}
        </div>

        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-status-ok/35 bg-status-ok-bg px-4 py-3 text-xs leading-relaxed text-secondary"
        >
          {exportResult.streamedToDisk
            ? t('videoExport.savedToDiskStatus', {
                size: formatBytes(exportResult.sizeBytes),
              })
            : fromAutoConvert
              ? t('videoExport.autoConvertDoneStatus', {
                  size: formatBytes(exportResult.sizeBytes),
                })
              : t('videoExport.doneStatus', {
                  size: formatBytes(exportResult.sizeBytes),
                })}
        </div>

        {/* Quick Check Preview */}
        <div className="space-y-3 rounded-2xl border border-border-subtle bg-elevated p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-primary">
              {t('videoExport.quickCheckTitle')}
            </h2>
            {exportPreviewUrl && (
              <button
                type="button"
                aria-pressed={sideBySide}
                onClick={() => setSideBySide((prev) => !prev)}
                className={`inline-flex min-h-8 items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-semibold transition-colors ${
                  sideBySide
                    ? 'border-accent bg-accent-soft/40 text-accent'
                    : 'border-border-strong bg-surface text-secondary hover:border-accent hover:text-primary'
                }`}
              >
                <Columns2 className="size-3.5" aria-hidden="true" />
                <span>{t('videoExport.sideBySideToggle')}</span>
              </button>
            )}
          </div>

          {exportPreviewUrl ? (
            sideBySide ? (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <figure className="space-y-1.5">
                  <figcaption className="text-[11px] font-semibold text-muted">
                    {t('videoExport.originalLabel')}
                  </figcaption>
                  <div className="overflow-hidden rounded-xl border border-border-subtle bg-canvas">
                    <video
                      ref={originalVideoRef}
                      src={videoFile.objectUrl}
                      muted
                      playsInline
                      className="max-h-72 w-full object-contain"
                    />
                  </div>
                </figure>

                <figure className="space-y-1.5">
                  <figcaption className="text-[11px] font-semibold text-accent">
                    {t('videoExport.exportedLabel')}
                  </figcaption>
                  <div className="overflow-hidden rounded-xl border border-accent/40 bg-canvas">
                    <video
                      ref={exportedVideoRef}
                      src={exportPreviewUrl}
                      controls
                      playsInline
                      className="max-h-72 w-full object-contain"
                    />
                  </div>
                </figure>
              </div>
            ) : (
              <div className="overflow-hidden rounded-xl border border-border-subtle bg-canvas">
                <video
                  ref={exportedVideoRef}
                  src={exportPreviewUrl}
                  controls
                  playsInline
                  className="max-h-96 w-full object-contain"
                />
              </div>
            )
          ) : (
            <p className="rounded-xl border border-border-subtle bg-surface px-4 py-3 text-xs text-muted">
              {t('videoExport.previewUnavailable')}
            </p>
          )}
        </div>

        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="rounded-xl border border-border-subtle bg-elevated p-3.5">
            <dt className="text-[11px] font-medium text-muted">
              {t('videoExport.summaryOutputSize')}
            </dt>
            <dd className="mt-1 text-sm font-semibold text-primary tabular-nums">
              {t('videoExport.summaryOutputSizeCompare', {
                output: formatBytes(exportResult.sizeBytes),
                source: formatBytes(videoFile.sizeBytes),
              })}
            </dd>
          </div>

          <div className="rounded-xl border border-border-subtle bg-elevated p-3.5">
            <dt className="text-[11px] font-medium text-muted">
              {t('videoExport.summaryCodec')}
            </dt>
            <dd className="mt-1 text-sm font-semibold text-primary">
              {exportResult.container.toUpperCase()} · {exportResult.codec}
            </dd>
          </div>

          <div className="rounded-xl border border-border-subtle bg-elevated p-3.5">
            <dt className="text-[11px] font-medium text-muted">
              {t('videoExport.summaryResolution')}
            </dt>
            <dd className="mt-1 text-sm font-semibold text-primary tabular-nums">
              {resolutionText}
            </dd>
          </div>

          <div className="rounded-xl border border-border-subtle bg-elevated p-3.5">
            <dt className="text-[11px] font-medium text-muted">
              {t('videoExport.summaryAudio')}
            </dt>
            <dd className="mt-1 text-sm font-semibold text-primary">
              {audioText}
            </dd>
          </div>

          <div className="rounded-xl border border-border-subtle bg-elevated p-3.5">
            <dt className="text-[11px] font-medium text-muted">
              {t('videoExport.summaryRenderStats')}
            </dt>
            <dd className="mt-1 text-sm font-semibold text-primary tabular-nums">
              {t('videoExport.summaryRenderStatsValue', {
                duration: formatSecCompact(exportResult.exportMs / 1000),
                ratio: realtimeRatio,
                renderer: rendererLabel,
              })}
            </dd>
          </div>

          <div className="rounded-xl border border-border-subtle bg-elevated p-3.5">
            <dt className="text-[11px] font-medium text-muted">
              {t('videoExport.summaryTracks')}
            </dt>
            <dd className="mt-1 text-sm font-semibold text-primary tabular-nums">
              {t('videoExport.summaryTracksValue', {
                blurred: blurredCount,
                total: scanResult.tracks.length,
                overrides: overrideCount,
              })}
            </dd>
          </div>
        </dl>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenReview}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-border-strong bg-elevated px-3.5 py-2 text-xs font-semibold text-primary transition-colors hover:border-accent"
            >
              <Eye className="size-3.5" aria-hidden="true" />
              <span>{t('videoExport.openReviewButton')}</span>
            </button>
            <button
              type="button"
              onClick={onBackToSettings}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-border-strong bg-elevated px-3.5 py-2 text-xs font-semibold text-secondary transition-colors hover:border-accent hover:text-primary"
            >
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              <span>{t('videoExport.backToSettings')}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onConvertAnother}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-border-strong bg-elevated px-3.5 py-2 text-xs font-semibold text-secondary transition-colors hover:border-accent hover:text-primary"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            <span>{t('videoExport.convertAnother')}</span>
          </button>
        </div>
      </section>
    );
  }

  // 4. Preflight State (Large >500 MB streaming guardrail OR VideoEncoder unavailable)
  const canStream = Boolean(capabilities?.fileSystemAccess);

  return (
    <section className="mx-auto max-w-3xl space-y-6 rounded-2xl border border-border-strong bg-surface p-6 text-start">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full border border-accent/40 bg-accent-soft/40 px-2.5 py-0.5 text-[11px] font-semibold text-accent">
              <CheckCircle2 className="size-3.5" aria-hidden="true" />
              <span>
                {fromAutoConvert
                  ? t('videoExport.autoConvertBadge')
                  : t('videoExport.manualBadge')}
              </span>
            </span>
          </div>
          <h1
            id="main-heading"
            tabIndex={-1}
            className="text-2xl font-bold tracking-tight text-primary"
          >
            {t('videoExport.heading')}
          </h1>
          <p className="truncate text-xs font-medium text-secondary">
            {videoFile.name}
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenReview}
          className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border-strong bg-elevated px-4 py-2 text-xs font-semibold text-primary transition-colors hover:border-accent"
        >
          <Eye className="size-4" aria-hidden="true" />
          <span>{t('videoExport.openReviewButton')}</span>
        </button>
      </div>

      {encoderUnavailable && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-status-warn/40 bg-status-warn-bg px-4 py-3 text-xs text-status-warn"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{t('videoExport.videoEncoderMissing')}</span>
        </div>
      )}

      {recommendStream && !encoderUnavailable && (
        <div className="space-y-3 rounded-xl border border-status-warn/40 bg-status-warn-bg px-4 py-4 text-xs">
          <div className="flex items-start gap-2.5">
            <HardDrive
              className="mt-0.5 size-4 shrink-0 text-status-warn"
              aria-hidden="true"
            />
            <div className="space-y-1">
              <p className="font-semibold text-status-warn">
                {t('videoExport.largeExportTitle', {
                  size: formatBytes(estimatedBytes),
                })}
              </p>
              <p className="leading-relaxed text-secondary">
                {canStream
                  ? t('videoExport.largeExportHint')
                  : t('videoExport.largeExportFallbackHint')}
              </p>
            </div>
          </div>

          {Math.min(scanResult.width, scanResult.height) > 720 && (
            <label
              htmlFor={guardrail720pId}
              className="flex cursor-pointer items-center gap-2 ps-6 text-xs font-medium text-primary"
            >
              <input
                id={guardrail720pId}
                type="checkbox"
                checked={exportOptions.maxHeight === 720}
                onChange={(e) => onToggle720p(e.target.checked)}
                className="size-4 rounded"
              />
              <span>{t('videoExport.downscale720pOption')}</span>
            </label>
          )}
        </div>
      )}

      {!encoderUnavailable && (
        <div className="flex flex-wrap items-center gap-3">
          {canStream && (
            <button
              type="button"
              onClick={() => {
                void onStartDiskStreamExport();
              }}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-sm font-semibold text-accent-contrast shadow-sm transition-colors hover:bg-accent-hover"
            >
              <HardDrive className="size-4" aria-hidden="true" />
              <span>{t('videoExport.startStreamButton')}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onStartMemoryExport()}
            className={`inline-flex min-h-11 items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold transition-colors ${
              canStream && recommendStream
                ? 'border border-border-strong bg-elevated text-primary hover:border-accent'
                : 'bg-accent text-accent-contrast shadow-sm hover:bg-accent-hover'
            }`}
          >
            <Download className="size-4" aria-hidden="true" />
            <span>{t('videoExport.startMemoryButton')}</span>
          </button>
        </div>
      )}

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-border-subtle bg-elevated p-3.5">
          <dt className="text-[11px] font-medium text-muted">
            {t('videoExport.summaryCodec')}
          </dt>
          <dd className="mt-1 text-sm font-semibold text-primary">
            {codecLabel}
          </dd>
        </div>

        <div className="rounded-xl border border-border-subtle bg-elevated p-3.5">
          <dt className="text-[11px] font-medium text-muted">
            {t('videoExport.summaryResolution')}
          </dt>
          <dd className="mt-1 text-sm font-semibold text-primary tabular-nums">
            {exportOptions.maxHeight === 720
              ? t('videoExport.summaryResolution720p')
              : targetDims.adjustedOddDimensions
                ? t('videoExport.summaryResolutionAdjusted', {
                    width: targetDims.width,
                    height: targetDims.height,
                  })
                : t('videoExport.summaryResolutionOriginal', {
                    width: targetDims.width,
                    height: targetDims.height,
                  })}
          </dd>
        </div>

        <div className="rounded-xl border border-border-subtle bg-elevated p-3.5">
          <dt className="text-[11px] font-medium text-muted">
            {t('videoExport.summaryAudio')}
          </dt>
          <dd className="mt-1 text-sm font-semibold text-primary">
            {exportOptions.muteAudio
              ? t('videoExport.summaryAudioMuted')
              : t('videoExport.summaryAudioPassthrough')}
          </dd>
        </div>

        <div className="rounded-xl border border-border-subtle bg-elevated p-3.5">
          <dt className="text-[11px] font-medium text-muted">
            {t('videoExport.summaryStrictness')}
          </dt>
          <dd className="mt-1 text-sm font-semibold text-primary">
            {renderConfig.strictness === 'strict'
              ? t('config.strictnessStrict')
              : t('config.strictnessBalanced')}
          </dd>
        </div>

        <div className="rounded-xl border border-border-subtle bg-elevated p-3.5 sm:col-span-2">
          <dt className="text-[11px] font-medium text-muted">
            {t('videoExport.summaryStyle')}
          </dt>
          <dd className="mt-1 text-sm font-semibold text-primary tabular-nums">
            {t('videoExport.summaryStyleDetail', {
              style: styleLabel,
              intensity: renderConfig.intensity,
              padding: renderConfig.maskPaddingPx,
              temporal: renderConfig.temporalPaddingSec.toFixed(2),
            })}
          </dd>
        </div>

        <div className="rounded-xl border border-border-subtle bg-elevated p-3.5 sm:col-span-2">
          <dt className="text-[11px] font-medium text-muted">
            {t('videoExport.summaryTracks')}
          </dt>
          <dd className="mt-1 text-sm font-semibold text-primary tabular-nums">
            {t('videoExport.summaryTracksValue', {
              blurred: blurredCount,
              total: scanResult.tracks.length,
              overrides: overrideCount,
            })}
          </dd>
        </div>
      </dl>

      <div
        id={`${baseId}-footer`}
        className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-4"
      >
        <button
          type="button"
          onClick={onBackToSettings}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-border-strong bg-elevated px-3.5 py-2 text-xs font-semibold text-primary transition-colors hover:border-accent"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          <span>{t('videoExport.backToSettings')}</span>
        </button>

        <button
          type="button"
          onClick={onConvertAnother}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-border-strong bg-elevated px-3.5 py-2 text-xs font-semibold text-secondary transition-colors hover:border-accent hover:text-primary"
        >
          <RotateCcw className="size-3.5" aria-hidden="true" />
          <span>{t('videoExport.convertAnother')}</span>
        </button>
      </div>
    </section>
  );
}
