import { useCallback, useId, useRef, useState } from 'react';
import {
  ArrowLeft,
  Download,
  RefreshCw,
  RotateCcw,
  Scissors,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { formatSecCompact } from '../../render/reviewHelpers';
import type {
  BlurRenderConfig,
  BrowserCapabilities,
  LoadedMediaFile,
  SessionConfig,
  TrackOverride,
  VideoScanResult,
} from '../../types/pipeline';
import { StyleControls } from './StyleControls';
import { TrackOverrideList } from './TrackOverrideList';
import {
  VideoPreviewCanvas,
  type VideoPreviewHandle,
} from './VideoPreviewCanvas';

interface ReviewStudioProps {
  videoFile: LoadedMediaFile;
  result: VideoScanResult;
  capabilities: BrowserCapabilities | null;
  sessionConfig: SessionConfig;
  renderConfig: BlurRenderConfig;
  onRenderConfigChange: (next: BlurRenderConfig) => void;
  onSessionConfigChange: (next: SessionConfig) => void;
  onTrackOverride: (trackId: string, override: TrackOverride) => void;
  onResetOverrides: () => void;
  onExportVideo: (options?: { preferDiskStream?: boolean }) => void;
  onRescan: () => void;
  onBackToSettings: () => void;
  onConvertAnother: () => void;
}

export function ReviewStudio({
  videoFile,
  result,
  capabilities,
  sessionConfig,
  renderConfig,
  onRenderConfigChange,
  onSessionConfigChange,
  onTrackOverride,
  onResetOverrides,
  onExportVideo,
  onRescan,
  onBackToSettings,
  onConvertAnother,
}: ReviewStudioProps) {
  const { t } = useI18n();
  const baseId = useId();
  const previewRef = useRef<VideoPreviewHandle | null>(null);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [hoveredTrackId, setHoveredTrackId] = useState<string | null>(null);
  const [streamToDisk, setStreamToDisk] = useState(false);

  const { scanResult } = result;
  const backendShort = t(`imageStudio.backendShort.${scanResult.backend}`);

  const exportLabel =
    capabilities?.selectedVideoCodec?.container === 'webm'
      ? t('reviewStudio.exportButtonWebm')
      : capabilities?.selectedVideoCodec?.container === 'mp4'
        ? t('reviewStudio.exportButtonMp4')
        : t('reviewStudio.exportButtonGeneric');

  const handleSeek = useCallback((timeSec: number) => {
    previewRef.current?.seekTo(timeSec);
    setCurrentTimeSec(timeSec);
  }, []);

  return (
    <section className="space-y-5">
      {/* Studio Header Bar */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="text-start">
          <button
            type="button"
            onClick={onBackToSettings}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            <span>{t('reviewStudio.backToSettings')}</span>
          </button>
          <h1
            id="main-heading"
            tabIndex={-1}
            className="mt-1 text-2xl font-bold tracking-tight text-primary"
          >
            {t('reviewStudio.heading')}
          </h1>
          <p className="mt-1 text-xs leading-relaxed text-secondary">
            {t('reviewStudio.subheading')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onRescan}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-border-strong bg-elevated px-3.5 py-2 text-xs font-semibold text-primary transition-colors hover:border-accent"
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            <span>{t('reviewStudio.rescanButton')}</span>
          </button>

          <button
            type="button"
            onClick={onConvertAnother}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-border-strong bg-elevated px-3.5 py-2 text-xs font-semibold text-secondary transition-colors hover:border-accent hover:text-primary"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            <span>{t('reviewStudio.convertAnother')}</span>
          </button>

          <button
            type="button"
            onClick={() => onExportVideo({ preferDiskStream: streamToDisk })}
            className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-accent-contrast shadow-sm transition-colors hover:bg-accent-hover"
          >
            <Download className="size-4" aria-hidden="true" />
            <span>{exportLabel}</span>
          </button>
        </div>
      </div>

      {/* Main Split Studio */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Center Video Preview + Compact Telemetry */}
        <div className="space-y-4 lg:col-span-8">
          <VideoPreviewCanvas
            ref={previewRef}
            videoFile={videoFile}
            scanResult={scanResult}
            renderConfig={renderConfig}
            defaultMuted={sessionConfig.muteAudio}
            hoveredTrackId={hoveredTrackId}
            onTimeChange={setCurrentTimeSec}
          />

          <div className="space-y-3 rounded-2xl border border-border-subtle bg-surface p-4 text-start">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-medium text-secondary tabular-nums">
                {t('reviewStudio.scanTelemetry', {
                  frames: result.decodedFrames,
                  sampled: result.sampledFrames,
                  sampleFps: Number(result.sampleFps.toFixed(1)),
                  backend: backendShort,
                  scanSec: formatSecCompact(result.scanMs / 1000),
                })}
              </p>

              <div className="flex flex-wrap items-center gap-3 text-xs">
                <label
                  htmlFor={`${baseId}-mute-export`}
                  className="flex cursor-pointer items-center gap-1.5 text-secondary"
                >
                  <input
                    id={`${baseId}-mute-export`}
                    type="checkbox"
                    checked={sessionConfig.muteAudio}
                    onChange={(e) =>
                      onSessionConfigChange({
                        ...sessionConfig,
                        muteAudio: e.target.checked,
                      })
                    }
                    className="size-3.5 rounded"
                  />
                  <span>{t('reviewStudio.audioExportToggle')}</span>
                </label>

                <label
                  htmlFor={`${baseId}-720p-export`}
                  className="flex cursor-pointer items-center gap-1.5 text-secondary"
                >
                  <input
                    id={`${baseId}-720p-export`}
                    type="checkbox"
                    checked={sessionConfig.downscale720p}
                    onChange={(e) =>
                      onSessionConfigChange({
                        ...sessionConfig,
                        downscale720p: e.target.checked,
                      })
                    }
                    className="size-3.5 rounded"
                  />
                  <span>{t('reviewStudio.downscale720pToggle')}</span>
                </label>

                {capabilities?.fileSystemAccess && (
                  <label
                    htmlFor={`${baseId}-stream-disk-export`}
                    className="flex cursor-pointer items-center gap-1.5 text-secondary"
                  >
                    <input
                      id={`${baseId}-stream-disk-export`}
                      type="checkbox"
                      checked={streamToDisk}
                      onChange={(e) => setStreamToDisk(e.target.checked)}
                      className="size-3.5 rounded"
                    />
                    <span>{t('reviewStudio.streamToDiskToggle')}</span>
                  </label>
                )}
              </div>
            </div>

            {scanResult.sceneCutTimestampsSec.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle pt-3">
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-secondary">
                  <Scissors
                    className="size-3.5 text-status-warn"
                    aria-hidden="true"
                  />
                  <span>{t('reviewStudio.sceneCutsLabel')}</span>
                </span>
                {scanResult.sceneCutTimestampsSec.map((ts, idx) => (
                  <button
                    key={`${ts}-${idx}`}
                    type="button"
                    onClick={() => handleSeek(ts)}
                    aria-label={t('reviewStudio.jumpToCutAria', {
                      time: formatSecCompact(ts),
                    })}
                    className="rounded-full border border-border-strong bg-elevated px-2.5 py-0.5 text-[11px] font-medium text-secondary tabular-nums transition-colors hover:border-accent hover:text-primary"
                  >
                    {formatSecCompact(ts)}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Inspector Sidebar */}
        <aside className="space-y-4 lg:col-span-4">
          <StyleControls
            preset={scanResult.preset}
            renderConfig={renderConfig}
            onChange={onRenderConfigChange}
          />

          <TrackOverrideList
            scanResult={scanResult}
            renderConfig={renderConfig}
            currentTimeSec={currentTimeSec}
            hoveredTrackId={hoveredTrackId}
            onHoverTrack={setHoveredTrackId}
            onOverrideChange={onTrackOverride}
            onResetOverrides={onResetOverrides}
            onSeekToTrack={handleSeek}
          />
        </aside>
      </div>
    </section>
  );
}
