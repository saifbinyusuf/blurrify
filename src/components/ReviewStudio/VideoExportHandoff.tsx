import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  RotateCcw,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { shouldBlurTrack } from '../../render/filterTracks';
import type {
  BrowserCapabilities,
  ExportOptions,
  LoadedMediaFile,
  VideoScanResult,
} from '../../types/pipeline';

interface VideoExportHandoffProps {
  videoFile: LoadedMediaFile;
  result: VideoScanResult;
  exportOptions: ExportOptions;
  fromAutoConvert: boolean;
  capabilities: BrowserCapabilities | null;
  onOpenReview: () => void;
  onBackToSettings: () => void;
  onConvertAnother: () => void;
}

export function VideoExportHandoff({
  videoFile,
  result,
  exportOptions,
  fromAutoConvert,
  capabilities,
  onOpenReview,
  onBackToSettings,
  onConvertAnother,
}: VideoExportHandoffProps) {
  const { t } = useI18n();
  const { scanResult } = result;
  const { renderConfig } = exportOptions;

  const blurredCount = scanResult.tracks.filter((track) =>
    shouldBlurTrack(track, scanResult.preset, renderConfig),
  ).length;
  const overrideCount = scanResult.tracks.filter(
    (track) => track.override !== 'auto',
  ).length;

  const styleLabel =
    renderConfig.style === 'gaussian'
      ? t('config.styleGaussian')
      : renderConfig.style === 'pixelate'
        ? t('config.stylePixelate')
        : t('config.styleBlack');

  const codecLabel =
    capabilities?.selectedVideoCodec?.label ??
    t('capabilitiesDialog.mediaLabels.imagesOnly');

  const encoderUnavailable =
    capabilities !== null && !capabilities.videoSupported;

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
          className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-accent-contrast transition-colors hover:bg-accent-hover"
        >
          <Eye className="size-4" aria-hidden="true" />
          <span>{t('videoExport.openReviewButton')}</span>
        </button>
      </div>

      <div
        role="status"
        className="rounded-xl border border-status-ok/35 bg-status-ok-bg px-4 py-3 text-xs leading-relaxed text-secondary"
      >
        {t('videoExport.phase5Hint')}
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
              : t('videoExport.summaryResolutionOriginal', {
                  width: scanResult.width,
                  height: scanResult.height,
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

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-4">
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
