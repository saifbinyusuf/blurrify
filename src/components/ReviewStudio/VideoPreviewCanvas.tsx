import {
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type Ref,
} from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Loader2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { isTrackActiveAtTimestamp } from '../../ml/voting';
import { resolveBlurRegionsForFrame } from '../../render/filterTracks';
import {
  computeTimelineDetectionDensity,
  interpolateTrackKeyframe,
} from '../../render/maskInterpolator';
import {
  computePreviewDimensions,
  formatTimecode,
  sliderStyle,
} from '../../render/reviewHelpers';
import { BlurCompositor } from '../../render/webglBlur';
import type {
  BlurRenderConfig,
  LoadedMediaFile,
  ScanResult,
} from '../../types/pipeline';

export interface VideoPreviewHandle {
  seekTo: (timeSec: number) => void;
}

interface VideoPreviewCanvasProps {
  videoFile: LoadedMediaFile;
  scanResult: ScanResult;
  renderConfig: BlurRenderConfig;
  defaultMuted: boolean;
  hoveredTrackId: string | null;
  onTimeChange?: (timeSec: number) => void;
  ref?: Ref<VideoPreviewHandle>;
}

const PLAYBACK_RATES = [0.5, 1, 1.5, 2] as const;

export function VideoPreviewCanvas({
  videoFile,
  scanResult,
  renderConfig,
  defaultMuted,
  hoveredTrackId,
  onTimeChange,
  ref,
}: VideoPreviewCanvasProps) {
  const { t } = useI18n();
  const baseId = useId();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const compositorRef = useRef<BlurCompositor | null>(null);

  const scanResultRef = useRef(scanResult);
  const renderConfigRef = useRef(renderConfig);
  const showOriginalRef = useRef(false);
  const onTimeChangeRef = useRef(onTimeChange);
  const lastMediaTimeRef = useRef(0);
  const lastTimeNotifyAtRef = useRef(0);
  const lastUiTimeUpdateRef = useRef(0);

  const [showOriginal, setShowOriginal] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(defaultMuted);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [durationSec, setDurationSec] = useState(
    Math.max(0, scanResult.durationSec),
  );
  const [activeRegionCount, setActiveRegionCount] = useState(0);
  const [activeRenderer, setActiveRenderer] = useState<'webgl2' | 'canvas2d'>(
    'webgl2',
  );
  const [hasRenderedFrame, setHasRenderedFrame] = useState(false);
  const [usesRvfc] = useState(() => {
    return (
      typeof HTMLVideoElement !== 'undefined' &&
      'requestVideoFrameCallback' in HTMLVideoElement.prototype
    );
  });

  // Sync latest React values into refs inside effects (never during render)
  useEffect(() => {
    scanResultRef.current = scanResult;
  }, [scanResult]);

  useEffect(() => {
    renderConfigRef.current = renderConfig;
  }, [renderConfig]);

  useEffect(() => {
    showOriginalRef.current = showOriginal;
  }, [showOriginal]);

  useEffect(() => {
    onTimeChangeRef.current = onTimeChange;
  }, [onTimeChange]);

  const previewDims = useMemo(
    () => computePreviewDimensions(scanResult.width, scanResult.height, 1280),
    [scanResult.width, scanResult.height],
  );

  const stageStyle = useMemo(
    () =>
      ({
        '--video-w': String(Math.max(1, scanResult.width || 16)),
        '--video-h': String(Math.max(1, scanResult.height || 9)),
      }) as CSSProperties,
    [scanResult.width, scanResult.height],
  );

  const density = useMemo(
    () => computeTimelineDetectionDensity(scanResult, renderConfig, 100),
    [scanResult, renderConfig],
  );

  const effectiveDuration = Math.max(durationSec, scanResult.durationSec, 0.001);
  const frameStepSec = 1 / Math.max(1, scanResult.fps || 30);

  const notifyTime = useCallback((timeSec: number, force = false) => {
    const now = performance.now();
    if (force || now - lastUiTimeUpdateRef.current >= 80) {
      lastUiTimeUpdateRef.current = now;
      setCurrentTimeSec(timeSec);
    }
    if (force || now - lastTimeNotifyAtRef.current >= 150) {
      lastTimeNotifyAtRef.current = now;
      onTimeChangeRef.current?.(timeSec);
    }
  }, []);

  const drawFrame = useCallback(
    (timeSec: number) => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas) return;
      if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
        return;
      }

      if (!compositorRef.current) {
        compositorRef.current = new BlurCompositor(canvas);
      }

      const safeTime = Number.isFinite(timeSec) && timeSec >= 0 ? timeSec : 0;
      lastMediaTimeRef.current = safeTime;

      const regions = resolveBlurRegionsForFrame(
        scanResultRef.current,
        renderConfigRef.current,
        safeTime,
        { deferMaskBlendToGpu: compositorRef.current.isWebGL2Active },
      );
      const dims = computePreviewDimensions(
        video.videoWidth,
        video.videoHeight,
        1280,
      );
      const renderer = compositorRef.current.render(
        video,
        showOriginalRef.current ? [] : regions,
        renderConfigRef.current,
        dims,
      );

      setActiveRenderer(renderer);
      setActiveRegionCount(showOriginalRef.current ? 0 : regions.length);
      setHasRenderedFrame(true);
    },
    [],
  );

  const seekTo = useCallback(
    (timeSec: number) => {
      const video = videoRef.current;
      if (!video) return;
      const targetMax =
        Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : effectiveDuration;
      const clamped = Math.max(0, Math.min(targetMax, timeSec));
      lastMediaTimeRef.current = clamped;
      video.currentTime = clamped;
      notifyTime(clamped, true);
    },
    [effectiveDuration, notifyTime],
  );

  useImperativeHandle(
    ref,
    () => ({
      seekTo,
    }),
    [seekTo],
  );

  // Dispose GPU compositor on unmount
  useEffect(() => {
    return () => {
      compositorRef.current?.dispose();
      compositorRef.current = null;
    };
  }, []);

  // Re-composite immediately when style/strictness/overrides/compare toggle change
  useEffect(() => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || video.seeking) return;
    const rafId = requestAnimationFrame(() => {
      drawFrame(lastMediaTimeRef.current || video.currentTime);
    });
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [scanResult, renderConfig, showOriginal, drawFrame]);

  // Synchronize canvas overlay via requestVideoFrameCallback (or rAF fallback) + video events
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let disposed = false;
    let rvfcId: number | null = null;
    let rafId: number | null = null;

    const scheduleRvfc = () => {
      if (disposed || !usesRvfc) return;
      rvfcId = video.requestVideoFrameCallback((_now, metadata) => {
        if (disposed) return;
        const mediaTime = Number.isFinite(metadata.mediaTime)
          ? metadata.mediaTime
          : video.currentTime;
        drawFrame(mediaTime);
        notifyTime(mediaTime, video.paused);
        scheduleRvfc();
      });
    };

    const stopRaf = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const startRafLoop = () => {
      if (disposed || usesRvfc || rafId !== null) return;
      const tick = () => {
        if (disposed || video.paused || video.ended) {
          rafId = null;
          return;
        }
        drawFrame(video.currentTime);
        notifyTime(video.currentTime, false);
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    };

    const handleLoadedData = () => {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        setDurationSec(video.duration);
      }
      drawFrame(video.currentTime);
      notifyTime(video.currentTime, true);
    };

    const handleSeeked = () => {
      drawFrame(video.currentTime);
      notifyTime(video.currentTime, true);
    };

    const handlePlay = () => {
      setIsPlaying(true);
      startRafLoop();
    };

    const handlePause = () => {
      setIsPlaying(false);
      stopRaf();
      drawFrame(video.currentTime);
      notifyTime(video.currentTime, true);
    };

    const handleEnded = () => {
      setIsPlaying(false);
      stopRaf();
      drawFrame(video.currentTime);
      notifyTime(video.currentTime, true);
    };

    const handleVolumeChange = () => {
      setIsMuted(video.muted);
    };

    const handleRateChange = () => {
      setPlaybackRate(video.playbackRate);
    };

    video.addEventListener('loadeddata', handleLoadedData);
    video.addEventListener('canplay', handleLoadedData);
    video.addEventListener('seeked', handleSeeked);
    video.addEventListener('play', handlePlay);
    video.addEventListener('pause', handlePause);
    video.addEventListener('ended', handleEnded);
    video.addEventListener('volumechange', handleVolumeChange);
    video.addEventListener('ratechange', handleRateChange);

    if (video.readyState >= 2) {
      handleLoadedData();
    }
    scheduleRvfc();

    return () => {
      disposed = true;
      stopRaf();
      if (
        rvfcId !== null &&
        typeof video.cancelVideoFrameCallback === 'function'
      ) {
        video.cancelVideoFrameCallback(rvfcId);
      }
      video.removeEventListener('loadeddata', handleLoadedData);
      video.removeEventListener('canplay', handleLoadedData);
      video.removeEventListener('seeked', handleSeeked);
      video.removeEventListener('play', handlePlay);
      video.removeEventListener('pause', handlePause);
      video.removeEventListener('ended', handleEnded);
      video.removeEventListener('volumechange', handleVolumeChange);
      video.removeEventListener('ratechange', handleRateChange);
    };
  }, [drawFrame, notifyTime, usesRvfc, videoFile.objectUrl]);

  const handleTogglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused || video.ended) {
      if (video.ended) {
        video.currentTime = 0;
      }
      void video.play().catch(() => {
        // Ignore autoplay rejection
      });
    } else {
      video.pause();
    }
  };

  const handleToggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setIsMuted(video.muted);
  };

  const handleRateChange = (rate: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = rate;
    setPlaybackRate(rate);
  };

  const handleStepFrame = (direction: -1 | 1) => {
    const video = videoRef.current;
    if (!video) return;
    if (!video.paused) video.pause();
    seekTo(video.currentTime + direction * frameStepSec);
  };

  const handleJumpSceneCut = (direction: -1 | 1) => {
    const cuts = scanResult.sceneCutTimestampsSec;
    if (cuts.length === 0) return;
    if (direction < 0) {
      for (let i = cuts.length - 1; i >= 0; i -= 1) {
        if (cuts[i] < currentTimeSec - 0.15) {
          seekTo(cuts[i]);
          return;
        }
      }
      seekTo(0);
    } else {
      for (let i = 0; i < cuts.length; i += 1) {
        if (cuts[i] > currentTimeSec + 0.15) {
          seekTo(cuts[i]);
          return;
        }
      }
      seekTo(effectiveDuration);
    }
  };

  const hoveredBox = useMemo(() => {
    if (!hoveredTrackId || showOriginal) return null;
    const track = scanResult.tracks.find((tr) => tr.trackId === hoveredTrackId);
    if (!track) return null;
    const active = isTrackActiveAtTimestamp(
      track,
      currentTimeSec,
      renderConfig.temporalPaddingSec,
      scanResult.sceneCutTimestampsSec,
      scanResult.durationSec,
    );
    if (!active) return null;
    return interpolateTrackKeyframe(track, currentTimeSec)?.bbox ?? null;
  }, [
    hoveredTrackId,
    showOriginal,
    scanResult,
    currentTimeSec,
    renderConfig.temporalPaddingSec,
  ]);

  const playheadPct = Math.max(
    0,
    Math.min(100, (currentTimeSec / effectiveDuration) * 100),
  );
  const densityMax = Math.max(1, density.maxTotal);

  return (
    <div className="overflow-hidden rounded-2xl border border-border-strong bg-surface">
      {/* Top Preview Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-4 py-2.5 text-start">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-primary">
            {videoFile.name}
          </p>
          <p className="text-[11px] text-muted tabular-nums">
            {scanResult.width}×{scanResult.height}
            {' · '}
            {Math.round(scanResult.fps)} fps
            {' · '}
            {t('reviewStudio.activeRegionsCount', { count: activeRegionCount })}
            {' · '}
            {t('reviewStudio.rendererLabel', {
              renderer: activeRenderer === 'webgl2' ? 'WebGL2' : 'Canvas 2D',
            })}
            {' · '}
            {usesRvfc ? t('reviewStudio.syncRvfc') : t('reviewStudio.syncRaf')}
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
              ? t('reviewStudio.showingOriginal')
              : t('reviewStudio.compareOriginal')}
          </span>
        </button>
      </div>

      {/* Synchronized Aspect-Matched Video + Compositor Canvas Stage */}
      <div className="bg-canvas p-3">
        <div
          dir="ltr"
          className="video-stage-frame rounded-lg bg-canvas shadow-md"
          style={stageStyle}
        >
          <video
            ref={videoRef}
            src={videoFile.objectUrl}
            aria-hidden="true"
            playsInline
            preload="auto"
            muted={isMuted}
            width={scanResult.width}
            height={scanResult.height}
            className="absolute inset-0 block size-full object-fill"
          />

          <canvas
            ref={canvasRef}
            width={previewDims.width}
            height={previewDims.height}
            role="img"
            aria-label={
              showOriginal
                ? t('reviewStudio.showingOriginal')
                : t('reviewStudio.showingBlurred')
            }
            onClick={handleTogglePlay}
            className="absolute inset-0 z-10 block size-full cursor-pointer object-fill"
          />

          {hoveredBox && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute z-20 rounded-md border-2 border-dashed border-accent bg-accent/10"
              style={{
                left: `${hoveredBox[0] * 100}%`,
                top: `${hoveredBox[1] * 100}%`,
                width: `${hoveredBox[2] * 100}%`,
                height: `${hoveredBox[3] * 100}%`,
              }}
            />
          )}

          {/* Privacy cover prevents raw unblurred frame flash before frame 0 paints */}
          {!hasRenderedFrame && (
            <div
              role="status"
              className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 bg-canvas text-xs font-medium text-secondary"
            >
              <Loader2
                className="size-5 animate-spin text-accent"
                aria-hidden="true"
              />
              <span>{t('reviewStudio.loadingFirstFrame')}</span>
            </div>
          )}
        </div>
      </div>

      {/* Detection Density Timeline & Scrubber */}
      <div className="space-y-3 border-t border-border-subtle px-4 py-3">
        <div className="space-y-1">
          <div className="relative h-9 overflow-hidden rounded-lg border border-border-subtle bg-elevated">
            <svg
              className="timeline-density-svg block size-full"
              viewBox={`0 0 ${density.bucketCount} 32`}
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              {density.buckets.map((bucket, idx) => {
                if (bucket.totalCount === 0) return null;
                const totalH = Math.max(
                  3,
                  Math.round((bucket.totalCount / densityMax) * 28),
                );
                const blurredH =
                  bucket.blurredCount > 0
                    ? Math.max(
                        3,
                        Math.round((bucket.blurredCount / densityMax) * 28),
                      )
                    : 0;
                return (
                  <g key={idx}>
                    <rect
                      x={idx + 0.08}
                      y={32 - totalH}
                      width={0.84}
                      height={totalH}
                      rx={0.18}
                      style={{ fill: 'var(--text-muted)', opacity: 0.35 }}
                    />
                    {blurredH > 0 && (
                      <rect
                        x={idx + 0.08}
                        y={32 - blurredH}
                        width={0.84}
                        height={blurredH}
                        rx={0.18}
                        style={{ fill: 'var(--accent)', opacity: 0.85 }}
                      />
                    )}
                  </g>
                );
              })}

              {scanResult.sceneCutTimestampsSec.map((ts, idx) => {
                const x = (ts / effectiveDuration) * density.bucketCount;
                return (
                  <line
                    key={`${ts}-${idx}`}
                    x1={x}
                    y1={0}
                    x2={x}
                    y2={32}
                    strokeWidth={0.45}
                    style={{ stroke: 'var(--status-warn)' }}
                  />
                );
              })}

              <line
                x1={(playheadPct / 100) * density.bucketCount}
                y1={0}
                x2={(playheadPct / 100) * density.bucketCount}
                y2={32}
                strokeWidth={0.55}
                style={{ stroke: 'var(--text-primary)' }}
              />
            </svg>
          </div>

          <input
            id={`${baseId}-scrubber`}
            type="range"
            min={0}
            max={effectiveDuration}
            step={0.01}
            value={Math.min(effectiveDuration, currentTimeSec)}
            aria-label={t('reviewStudio.scrubberAria')}
            aria-valuetext={t('reviewStudio.scrubberValueText', {
              current: formatTimecode(currentTimeSec),
              duration: formatTimecode(effectiveDuration),
            })}
            style={sliderStyle(
              Math.min(effectiveDuration, currentTimeSec),
              0,
              effectiveDuration,
            )}
            onChange={(e) => seekTo(Number(e.target.value))}
            className="blurrify-slider"
          />

          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <span
                  aria-hidden="true"
                  className="inline-block size-2 rounded-xs bg-accent"
                />
                <span>{t('reviewStudio.densityLegendBlurred')}</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <span
                  aria-hidden="true"
                  className="inline-block size-2 rounded-xs bg-muted/50"
                />
                <span>{t('reviewStudio.densityLegendUnblurred')}</span>
              </span>
              {scanResult.sceneCutTimestampsSec.length > 0 && (
                <span className="inline-flex items-center gap-1">
                  <span
                    aria-hidden="true"
                    className="inline-block h-2.5 w-0.5 bg-status-warn"
                  />
                  <span>{t('reviewStudio.densityLegendCuts')}</span>
                </span>
              )}
            </div>
            <span className="font-medium text-secondary tabular-nums">
              {formatTimecode(currentTimeSec)} /{' '}
              {formatTimecode(effectiveDuration)}
            </span>
          </div>
        </div>

        {/* Transport Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleTogglePlay}
              aria-label={
                isPlaying ? t('reviewStudio.pause') : t('reviewStudio.play')
              }
              className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg bg-accent px-3 text-xs font-semibold text-accent-contrast transition-colors hover:bg-accent-hover"
            >
              {isPlaying ? (
                <Pause className="size-4" aria-hidden="true" />
              ) : (
                <Play className="size-4" aria-hidden="true" />
              )}
              <span className="ms-1.5">
                {isPlaying ? t('reviewStudio.pause') : t('reviewStudio.play')}
              </span>
            </button>

            <button
              type="button"
              onClick={() => handleStepFrame(-1)}
              aria-label={t('reviewStudio.stepBack')}
              className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg border border-border-strong bg-elevated text-secondary transition-colors hover:border-accent hover:text-primary"
            >
              <ChevronLeft className="size-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => handleStepFrame(1)}
              aria-label={t('reviewStudio.stepForward')}
              className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg border border-border-strong bg-elevated text-secondary transition-colors hover:border-accent hover:text-primary"
            >
              <ChevronRight className="size-4" aria-hidden="true" />
            </button>

            {scanResult.sceneCutTimestampsSec.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => handleJumpSceneCut(-1)}
                  aria-label={t('reviewStudio.prevCut')}
                  className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg border border-border-strong bg-elevated text-secondary transition-colors hover:border-accent hover:text-primary"
                >
                  <SkipBack className="size-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => handleJumpSceneCut(1)}
                  aria-label={t('reviewStudio.nextCut')}
                  className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg border border-border-strong bg-elevated text-secondary transition-colors hover:border-accent hover:text-primary"
                >
                  <SkipForward className="size-4" aria-hidden="true" />
                </button>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-pressed={isMuted}
              onClick={handleToggleMute}
              aria-label={
                isMuted
                  ? t('reviewStudio.unmutePreview')
                  : t('reviewStudio.mutePreview')
              }
              className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg border border-border-strong bg-elevated text-secondary transition-colors hover:border-accent hover:text-primary"
            >
              {isMuted ? (
                <VolumeX className="size-4" aria-hidden="true" />
              ) : (
                <Volume2 className="size-4" aria-hidden="true" />
              )}
            </button>

            <label
              htmlFor={`${baseId}-speed`}
              className="flex items-center gap-1.5 text-[11px] font-medium text-secondary"
            >
              <span>{t('reviewStudio.playbackSpeed')}</span>
              <select
                id={`${baseId}-speed`}
                value={playbackRate}
                aria-label={t('reviewStudio.playbackSpeedAria')}
                onChange={(e) => handleRateChange(Number(e.target.value))}
                className="min-h-9 rounded-lg border border-border-strong bg-elevated px-2 text-xs font-semibold text-primary tabular-nums"
              >
                {PLAYBACK_RATES.map((rate) => (
                  <option key={rate} value={rate}>
                    {rate}×
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
      </div>
    </div>
  );
}
