import {
  ArrowLeft,
  CheckCircle2,
  Film,
  RefreshCw,
  Scissors,
  User,
} from 'lucide-react';
import { useI18n } from '../i18n';
import type { LoadedMediaFile, VideoScanResult } from '../types/pipeline';

interface VideoScanSummaryProps {
  videoFile: LoadedMediaFile;
  result: VideoScanResult;
  onRescan: () => void;
  onBackToSettings: () => void;
  onConvertAnother: () => void;
}

function formatSecPrecise(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0.00s';
  if (sec < 60) return `${sec.toFixed(2)}s`;
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
}

export function VideoScanSummary({
  videoFile,
  result,
  onRescan,
  onBackToSettings,
  onConvertAnother,
}: VideoScanSummaryProps) {
  const { t } = useI18n();
  const { scanResult } = result;
  const backendShort = t(`imageStudio.backendShort.${scanResult.backend}`);

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="text-start">
          <button
            type="button"
            onClick={onBackToSettings}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            <span>{t('videoScan.backToSettings')}</span>
          </button>
          <h1
            id="main-heading"
            tabIndex={-1}
            className="mt-1 flex items-center gap-2 text-2xl font-bold tracking-tight text-primary"
          >
            <CheckCircle2
              className="size-6 shrink-0 text-status-ok"
              aria-hidden="true"
            />
            <span>{t('videoScan.completeTitle')}</span>
          </h1>
          <p className="mt-1 text-sm text-secondary">
            {t('videoScan.completeSubtitle', {
              tracks: scanResult.tracks.length,
              cuts: scanResult.sceneCutTimestampsSec.length,
              frames: result.decodedFrames,
              sampled: result.sampledFrames,
              sampleFps: Number(result.sampleFps.toFixed(1)),
            })}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onRescan}
            className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border-strong bg-elevated px-4 py-2 text-xs font-semibold text-primary transition-colors hover:border-accent"
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            <span>{t('videoScan.rescanButton')}</span>
          </button>
          <button
            type="button"
            onClick={onConvertAnother}
            className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-accent-contrast transition-colors hover:bg-accent-hover"
          >
            <Film className="size-3.5" aria-hidden="true" />
            <span>{t('videoScan.convertAnother')}</span>
          </button>
        </div>
      </div>

      <div
        role="status"
        className="rounded-xl border border-status-ok/35 bg-status-ok-bg px-4 py-3 text-start text-xs text-secondary"
      >
        <strong className="font-semibold text-status-ok">{videoFile.name}</strong>
        {' — '}
        {t('videoScan.phase4Hint')}
      </div>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-xl border border-border-subtle bg-surface p-3.5 text-start">
          <dt className="text-[11px] font-medium text-muted">
            {t('videoScan.metricResolution')}
          </dt>
          <dd className="mt-1 text-sm font-semibold text-primary tabular-nums">
            {scanResult.width}×{scanResult.height}
            <span className="ms-1 text-xs font-normal text-muted">
              {Math.round(scanResult.fps)}fps
            </span>
          </dd>
        </div>

        <div className="rounded-xl border border-border-subtle bg-surface p-3.5 text-start">
          <dt className="text-[11px] font-medium text-muted">
            {t('videoScan.metricBackend')}
          </dt>
          <dd className="mt-1 text-sm font-semibold text-accent">{backendShort}</dd>
        </div>

        <div className="rounded-xl border border-border-subtle bg-surface p-3.5 text-start">
          <dt className="text-[11px] font-medium text-muted">
            {t('videoScan.metricDuration')}
          </dt>
          <dd className="mt-1 text-sm font-semibold text-primary tabular-nums">
            {formatSecPrecise(result.scanMs / 1000)}
          </dd>
        </div>

        <div className="rounded-xl border border-border-subtle bg-surface p-3.5 text-start">
          <dt className="text-[11px] font-medium text-muted">
            {t('videoScan.metricFrames')}
          </dt>
          <dd className="mt-1 text-sm font-semibold text-primary tabular-nums">
            {result.decodedFrames} / {result.sampledFrames}
          </dd>
        </div>

        <div className="rounded-xl border border-border-subtle bg-surface p-3.5 text-start">
          <dt className="text-[11px] font-medium text-muted">
            {t('videoScan.metricSceneCuts')}
          </dt>
          <dd className="mt-1 text-sm font-semibold text-primary tabular-nums">
            {scanResult.sceneCutTimestampsSec.length}
          </dd>
        </div>

        <div className="rounded-xl border border-border-subtle bg-surface p-3.5 text-start">
          <dt className="text-[11px] font-medium text-muted">
            {t('videoScan.metricTracks')}
          </dt>
          <dd className="mt-1 text-sm font-semibold text-primary tabular-nums">
            {scanResult.tracks.length}
          </dd>
        </div>
      </dl>

      <div className="rounded-2xl border border-border-strong bg-surface p-4 text-start">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-primary">
          <Scissors className="size-4 text-accent" aria-hidden="true" />
          <span>{t('videoScan.sceneCutsTitle')}</span>
        </h2>
        {scanResult.sceneCutTimestampsSec.length === 0 ? (
          <p className="mt-2 text-xs text-muted">{t('videoScan.sceneCutsEmpty')}</p>
        ) : (
          <ul className="mt-3 flex flex-wrap gap-2">
            {scanResult.sceneCutTimestampsSec.map((ts, idx) => (
              <li
                key={`${ts}-${idx}`}
                className="rounded-full border border-border-strong bg-elevated px-2.5 py-1 text-xs font-medium text-secondary tabular-nums"
              >
                {formatSecPrecise(ts)}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-2xl border border-border-strong bg-surface p-4 text-start">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-primary">
            {t('videoScan.tracksTitle')}
          </h2>
          <span className="text-xs font-medium text-muted tabular-nums">
            {scanResult.tracks.length}
          </span>
        </div>

        {scanResult.tracks.length === 0 ? (
          <p className="mt-3 rounded-xl border border-border-subtle bg-elevated px-4 py-6 text-center text-xs text-muted">
            {t('videoScan.tracksEmpty')}
          </p>
        ) : (
          <ul className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {scanResult.tracks.map((track) => {
              const hasMask = track.keyframes.some((kf) => Boolean(kf.mask));
              const kindLabel =
                track.kind === 'person'
                  ? t('imageStudio.kindPerson')
                  : track.kind === 'face'
                    ? t('imageStudio.kindFace')
                    : t('imageStudio.kindAwrah');
              const genderLabel =
                track.consensusGender === 'female'
                  ? t('imageStudio.genderFemale')
                  : track.consensusGender === 'male'
                    ? t('imageStudio.genderMale')
                    : t('imageStudio.genderUnknown');
              const regionLabel = track.keyframes[0]?.regionLabel;

              return (
                <li
                  key={track.trackId}
                  className="flex items-start gap-3 rounded-xl border border-border-subtle bg-elevated p-3"
                >
                  {track.thumbnailDataUrl ? (
                    <img
                      src={track.thumbnailDataUrl}
                      alt={track.trackId}
                      width={56}
                      height={56}
                      className="size-14 shrink-0 rounded-lg border border-border-subtle bg-canvas object-cover"
                    />
                  ) : (
                    <div className="flex size-14 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-canvas text-muted">
                      <User className="size-5" aria-hidden="true" />
                    </div>
                  )}

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-bold text-primary">
                        {track.trackId}
                      </span>
                      <span className="rounded bg-surface px-1.5 py-0.5 text-[10px] font-semibold text-secondary">
                        {regionLabel ?? kindLabel}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span
                        className={`rounded-full px-2 py-0.5 font-semibold ${
                          track.consensusGender === 'female'
                            ? 'bg-accent-soft/55 text-accent'
                            : track.consensusGender === 'male'
                              ? 'bg-surface text-secondary'
                              : 'bg-status-warn-bg text-status-warn'
                        }`}
                      >
                        {genderLabel}
                        {track.genderConfidence > 0
                          ? ` ${Math.round(track.genderConfidence * 100)}%`
                          : ''}
                      </span>
                      <span className="text-muted">
                        {hasMask ? t('videoScan.maskBadge') : t('videoScan.boxBadge')}
                      </span>
                    </div>

                    <p className="text-[11px] text-muted tabular-nums">
                      {t('videoScan.spanValue', {
                        start: formatSecPrecise(track.startSec),
                        end: formatSecPrecise(track.endSec),
                      })}{' '}
                      · {t('videoScan.keyframesBadge', { count: track.keyframes.length })}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
