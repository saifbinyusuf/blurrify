import { useCallback, useId, useRef, useState } from 'react';
import {
  ArrowLeft,
  Download,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import { useI18n } from '../../i18n';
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
  onResetDefaults?: () => void;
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
  onResetDefaults,
}: ReviewStudioProps) {
  const { t } = useI18n();
  const baseId = useId();
  const previewRef = useRef<VideoPreviewHandle | null>(null);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [hoveredTrackId, setHoveredTrackId] = useState<string | null>(null);

  const { scanResult } = result;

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
            onClick={() => onExportVideo()}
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

          <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-border-subtle bg-surface px-4 py-3 text-xs">
            <label
              htmlFor={`${baseId}-mute-export`}
              className="flex cursor-pointer items-center gap-2 text-secondary"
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
              className="flex cursor-pointer items-center gap-2 text-secondary"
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
          </div>
        </div>

        {/* Right Inspector Sidebar */}
        <aside className="space-y-4 lg:col-span-4">
          <StyleControls
            preset={scanResult.preset}
            renderConfig={renderConfig}
            onChange={onRenderConfigChange}
            onResetDefaults={onResetDefaults}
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
