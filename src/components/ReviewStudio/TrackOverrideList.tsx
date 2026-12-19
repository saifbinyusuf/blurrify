import { useId, useMemo } from 'react';
import { RotateCcw, User } from 'lucide-react';
import { useI18n } from '../../i18n';
import {
  computePaddedTrackInterval,
  isTrackActiveAtTimestamp,
} from '../../ml/voting';
import { shouldBlurTrack } from '../../render/filterTracks';
import { formatSecCompact } from '../../render/reviewHelpers';
import type {
  BlurRenderConfig,
  ScanResult,
  TrackOverride,
} from '../../types/pipeline';

interface TrackOverrideListProps {
  scanResult: ScanResult;
  renderConfig: BlurRenderConfig;
  currentTimeSec: number;
  hoveredTrackId: string | null;
  onHoverTrack: (trackId: string | null) => void;
  onOverrideChange: (trackId: string, override: TrackOverride) => void;
  onResetOverrides: () => void;
  onSeekToTrack: (timeSec: number) => void;
}

export function TrackOverrideList({
  scanResult,
  renderConfig,
  currentTimeSec,
  hoveredTrackId,
  onHoverTrack,
  onOverrideChange,
  onResetOverrides,
  onSeekToTrack,
}: TrackOverrideListProps) {
  const { t } = useI18n();
  const baseId = useId();

  const { blurredCount, hasOverrides } = useMemo(() => {
    let blurred = 0;
    let overridden = false;
    for (const track of scanResult.tracks) {
      if (track.override !== 'auto') overridden = true;
      if (shouldBlurTrack(track, scanResult.preset, renderConfig)) {
        blurred += 1;
      }
    }
    return { blurredCount: blurred, hasOverrides: overridden };
  }, [scanResult.tracks, scanResult.preset, renderConfig]);

  return (
    <div className="space-y-3 rounded-2xl border border-border-strong bg-surface p-4 text-start">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-primary">
            {t('videoScan.tracksTitle')}
          </h2>
          <p className="text-[11px] text-muted tabular-nums">
            {t('reviewStudio.tracksSummary', {
              blurred: blurredCount,
              total: scanResult.tracks.length,
            })}
          </p>
        </div>

        {hasOverrides && (
          <button
            type="button"
            onClick={onResetOverrides}
            className="inline-flex min-h-7 items-center gap-1 rounded-lg border border-border-strong bg-elevated px-2.5 py-1 text-[11px] font-medium text-secondary transition-colors hover:border-accent hover:text-primary"
          >
            <RotateCcw className="size-3" aria-hidden="true" />
            <span>{t('reviewStudio.resetOverrides')}</span>
          </button>
        )}
      </div>

      {scanResult.tracks.length === 0 ? (
        <p className="rounded-xl border border-border-subtle bg-elevated px-3 py-4 text-xs leading-relaxed text-muted">
          {t('videoScan.tracksEmpty')}
        </p>
      ) : (
        <ul className="max-h-[28rem] space-y-2.5 overflow-y-auto pe-1">
          {scanResult.tracks.map((track) => {
            const hasMask = track.keyframes.some((kf) => Boolean(kf.mask));
            const willBlur = shouldBlurTrack(
              track,
              scanResult.preset,
              renderConfig,
            );
            const isActive = isTrackActiveAtTimestamp(
              track,
              currentTimeSec,
              renderConfig.temporalPaddingSec,
              scanResult.sceneCutTimestampsSec,
              scanResult.durationSec,
            );
            const isHovered = hoveredTrackId === track.trackId;

            let rawStart = track.startSec;
            let rawEnd = track.endSec;
            if (track.keyframes.length > 0) {
              rawStart = track.keyframes[0].timestampSec;
              rawEnd = track.keyframes[0].timestampSec;
              for (let i = 1; i < track.keyframes.length; i += 1) {
                const ts = track.keyframes[i].timestampSec;
                if (ts < rawStart) rawStart = ts;
                if (ts > rawEnd) rawEnd = ts;
              }
            }
            const padded = computePaddedTrackInterval(
              rawStart,
              rawEnd,
              renderConfig.temporalPaddingSec,
              scanResult.sceneCutTimestampsSec,
              scanResult.durationSec,
            );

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
            const jumpTargetSec = track.keyframes[0]?.timestampSec ?? track.startSec;

            return (
              <li
                key={track.trackId}
                onMouseEnter={() => onHoverTrack(track.trackId)}
                onMouseLeave={() => onHoverTrack(null)}
                onFocus={() => onHoverTrack(track.trackId)}
                onBlur={() => onHoverTrack(null)}
                className={`space-y-2 rounded-xl border p-2.5 transition-colors ${
                  isHovered
                    ? 'border-accent bg-accent-soft/20'
                    : isActive
                      ? 'border-accent/60 bg-elevated'
                      : 'border-border-subtle bg-elevated'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSeekToTrack(jumpTargetSec)}
                  aria-label={t('reviewStudio.jumpToTrackAria', {
                    trackId: track.trackId,
                    time: formatSecCompact(jumpTargetSec),
                  })}
                  className="flex w-full items-start gap-2.5 rounded-lg text-start transition-opacity hover:opacity-90"
                >
                  {track.thumbnailDataUrl ? (
                    <img
                      src={track.thumbnailDataUrl}
                      alt=""
                      width={48}
                      height={48}
                      className="size-12 shrink-0 rounded-lg border border-border-subtle bg-canvas object-cover"
                    />
                  ) : (
                    <span className="flex size-12 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-canvas text-muted">
                      <User className="size-4" aria-hidden="true" />
                    </span>
                  )}

                  <span className="min-w-0 flex-1 space-y-1">
                    <span className="flex flex-wrap items-center justify-between gap-1">
                      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="text-xs font-bold text-primary">
                          {track.trackId}
                        </span>
                        <span className="rounded bg-surface px-1.5 py-0.5 text-[10px] font-semibold text-secondary">
                          {regionLabel ?? kindLabel}
                        </span>
                        {isActive && (
                          <span className="rounded-full bg-accent px-1.5 py-0.5 text-[9px] font-semibold text-accent-contrast">
                            {t('reviewStudio.activeNow')}
                          </span>
                        )}
                      </span>
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                          willBlur
                            ? 'bg-accent-soft/60 text-accent'
                            : 'bg-surface text-muted'
                        }`}
                      >
                        {willBlur
                          ? t('reviewStudio.statusBlurred')
                          : t('reviewStudio.statusUnblurred')}
                      </span>
                    </span>

                    <span className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span
                        className={`rounded-full px-1.5 py-0.5 font-semibold ${
                          track.consensusGender === 'female'
                            ? 'bg-accent-soft/50 text-accent'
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
                      {track.hijabDetected && (
                        <span className="rounded-full bg-status-ok-bg px-1.5 py-0.5 text-[10px] font-semibold text-status-ok">
                          {t('reviewStudio.hijabBadge')}
                        </span>
                      )}
                      <span className="text-muted">
                        {hasMask
                          ? t('videoScan.maskBadge')
                          : t('videoScan.boxBadge')}
                      </span>
                    </span>

                    <span className="block text-[10px] text-muted tabular-nums">
                      {t('videoScan.spanValue', {
                        start: formatSecCompact(padded.startSec),
                        end: formatSecCompact(padded.endSec),
                      })}{' '}
                      ·{' '}
                      {t('videoScan.keyframesBadge', {
                        count: track.keyframes.length,
                      })}
                    </span>
                  </span>
                </button>

                <fieldset className="grid grid-cols-3 gap-1">
                  <legend className="visually-hidden">
                    {t('reviewStudio.overrideLegendAria', {
                      trackId: track.trackId,
                    })}
                  </legend>
                  {(
                    [
                      { value: 'auto', label: t('imageStudio.overrideAuto') },
                      {
                        value: 'force_blur',
                        label: t('imageStudio.overrideBlur'),
                      },
                      {
                        value: 'force_unblur',
                        label: t('imageStudio.overrideUnblur'),
                      },
                    ] satisfies ReadonlyArray<{
                      value: TrackOverride;
                      label: string;
                    }>
                  ).map((opt) => {
                    const checked = track.override === opt.value;
                    const optId = `${baseId}-${track.trackId}-${opt.value}`;
                    return (
                      <label
                        key={opt.value}
                        htmlFor={optId}
                        className={`radio-pill flex min-h-7 cursor-pointer items-center justify-center rounded-md border px-1.5 py-1 text-center text-[10px] font-semibold transition-colors ${
                          checked
                            ? 'border-accent bg-accent text-accent-contrast'
                            : 'border-border-strong bg-surface text-secondary hover:border-accent/60'
                        }`}
                      >
                        <input
                          id={optId}
                          type="radio"
                          name={`${baseId}-override-${track.trackId}`}
                          value={opt.value}
                          checked={checked}
                          onChange={() =>
                            onOverrideChange(track.trackId, opt.value)
                          }
                          className="sr-radio"
                        />
                        <span>{opt.label}</span>
                      </label>
                    );
                  })}
                </fieldset>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
