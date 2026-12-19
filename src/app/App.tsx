import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Play } from 'lucide-react';
import { bucketDuration, trackEvent } from '../analytics/telemetry';
import { useI18n } from '../i18n';
import {
  detectBrowserCapabilities,
  shouldRecommend720pGuardrail,
} from '../lib/capabilities';
import {
  extractMediaMetadata,
  validateDroppedFiles,
} from '../lib/media';
import { usePwa } from '../lib/usePwa';
import {
  buildVideoExportOptions,
  createDefaultBlurRenderConfig,
} from '../render/maskInterpolator';
import { fetchModelManifest, getCacheStatus } from '../storage/modelCache';
import type {
  AppPhase,
  BlurRenderConfig,
  BrowserCapabilities,
  ExportOptions,
  LoadedMediaFile,
  MediaKind,
  ModelCacheSummary,
  SessionConfig,
  TrackOverride,
  VideoScanResult,
  WorkerProgressEvent,
} from '../types/pipeline';
import { videoClient } from '../video/videoClient';
import { CapabilitiesDialog } from '../components/CapabilitiesDialog';
import { CompatibilityBanner } from '../components/CompatibilityBanner';
import { Dropzone } from '../components/Dropzone';
import { Header } from '../components/Header';
import { ImageBatchStudio } from '../components/ImageBatchStudio';
import { MediaSummaryCard } from '../components/MediaSummaryCard';
import { ModelManagerDrawer } from '../components/ModelManagerDrawer';
import { PresetConfigurator } from '../components/PresetConfigurator';
import {
  ReviewStudio,
  VideoExportHandoff,
} from '../components/ReviewStudio';
import { ScanProgress } from '../components/ScanProgress';

const DEFAULT_CONFIG: SessionConfig = {
  preset: 'women',
  tier: 'standard',
  strictness: 'balanced',
  blurStyle: 'gaussian',
  muteAudio: false,
  autoConvert: false,
  downscale720p: false,
};

export function App() {
  const { t } = useI18n();
  const pwa = usePwa();

  const [capabilities, setCapabilities] = useState<BrowserCapabilities | null>(
    null,
  );
  const [phase, setPhase] = useState<AppPhase>('idle');
  const [mediaKind, setMediaKind] = useState<MediaKind>('image');
  const [mediaFiles, setMediaFiles] = useState<LoadedMediaFile[]>([]);
  const [dropError, setDropError] = useState<string | null>(null);
  const [config, setConfig] = useState<SessionConfig>(DEFAULT_CONFIG);
  const [videoScanProgress, setVideoScanProgress] =
    useState<WorkerProgressEvent | null>(null);
  const [videoScanResult, setVideoScanResult] =
    useState<VideoScanResult | null>(null);
  const [videoScanError, setVideoScanError] = useState<string | null>(null);
  const [videoRenderConfig, setVideoRenderConfig] = useState<BlurRenderConfig>(
    () => createDefaultBlurRenderConfig(DEFAULT_CONFIG),
  );
  const [pendingVideoExport, setPendingVideoExport] = useState<{
    options: ExportOptions;
    fromAutoConvert: boolean;
  } | null>(null);
  const videoScanAbortRef = useRef<AbortController | null>(null);

  const [capabilitiesOpen, setCapabilitiesOpen] = useState(false);
  const [modelsOpen, setModelsOpen] = useState(false);
  const [cachedModelsSummary, setCachedModelsSummary] = useState<{
    cached: number;
    total: number;
  } | null>(null);

  const refreshModelCacheSummary = useCallback(async () => {
    try {
      const manifest = await fetchModelManifest().catch(() => undefined);
      const summary = await getCacheStatus(manifest);
      setCachedModelsSummary({
        cached: summary.cachedCount,
        total: summary.totalCount,
      });
    } catch {
      // Ignore cache API probe failures
    }
  }, []);

  useEffect(() => {
    let active = true;
    void fetchModelManifest()
      .catch(() => undefined)
      .then((manifest) => getCacheStatus(manifest))
      .then((summary) => {
        if (active) {
          setCachedModelsSummary({
            cached: summary.cachedCount,
            total: summary.totalCount,
          });
        }
      })
      .catch(() => {
        // Ignore cache API probe failures
      });
    return () => {
      active = false;
    };
  }, []);

  const handleModelCacheChange = useCallback((summary: ModelCacheSummary) => {
    setCachedModelsSummary({
      cached: summary.cachedCount,
      total: summary.totalCount,
    });
  }, []);

  const mediaFilesRef = useRef<LoadedMediaFile[]>([]);
  useEffect(() => {
    mediaFilesRef.current = mediaFiles;
  }, [mediaFiles]);

  useEffect(() => {
    return () => {
      videoScanAbortRef.current?.abort();
      for (const item of mediaFilesRef.current) {
        URL.revokeObjectURL(item.objectUrl);
      }
    };
  }, []);

  useEffect(() => {
    let active = true;
    void detectBrowserCapabilities().then((caps) => {
      if (active) setCapabilities(caps);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (phase === 'idle' || mediaFiles.length === 0) {
      document.title = t('app.titleLanding');
    } else if (
      (phase === 'downloading_models' || phase === 'scanning') &&
      mediaKind === 'video'
    ) {
      document.title = t('app.titleVideoScan', { name: mediaFiles[0].name });
    } else if (phase === 'reviewing' && mediaKind === 'video') {
      document.title = t('app.titleReviewStudio', { name: mediaFiles[0].name });
    } else if (phase === 'exporting' && mediaKind === 'video') {
      document.title = t('app.titleVideoExport', { name: mediaFiles[0].name });
    } else if (phase === 'reviewing' && mediaKind === 'image') {
      const label =
        mediaFiles.length === 1
          ? mediaFiles[0].name
          : t('config.imageBatchSummary', { count: mediaFiles.length });
      document.title = t('app.titleImageStudio', { name: label });
    } else {
      const label =
        mediaFiles.length === 1
          ? mediaFiles[0].name
          : t('config.imageBatchSummary', { count: mediaFiles.length });
      document.title = t('app.titleConfigure', { name: label });
    }
  }, [phase, mediaKind, mediaFiles, t]);

  const revokeAllMedia = useCallback((files: LoadedMediaFile[]) => {
    for (const item of files) {
      URL.revokeObjectURL(item.objectUrl);
    }
  }, []);

  const handleResetHome = useCallback(() => {
    videoScanAbortRef.current?.abort();
    videoScanAbortRef.current = null;
    setMediaFiles((prev) => {
      revokeAllMedia(prev);
      return [];
    });
    setPhase('idle');
    setDropError(null);
    setVideoScanProgress(null);
    setVideoScanResult(null);
    setVideoScanError(null);
    setPendingVideoExport(null);
  }, [revokeAllMedia]);

  const handleStartVideoScan = useCallback(async () => {
    const videoFile = mediaFiles[0];
    if (!videoFile || mediaKind !== 'video') return;

    videoScanAbortRef.current?.abort();
    const controller = new AbortController();
    videoScanAbortRef.current = controller;

    setVideoScanError(null);
    setVideoScanResult(null);
    setVideoScanProgress(null);
    setPendingVideoExport(null);
    const initialRenderConfig = createDefaultBlurRenderConfig(config);
    setVideoRenderConfig(initialRenderConfig);
    setPhase('scanning');

    try {
      const result = await videoClient.scanVideoPass1(videoFile.file, {
        mediaId: videoFile.id,
        preset: config.preset,
        tier: config.tier,
        temporalPaddingSec: initialRenderConfig.temporalPaddingSec,
        signal: controller.signal,
        onProgress: (event) => {
          setVideoScanProgress(event);
          if (event.phase === 'downloading') {
            setPhase('downloading_models');
          } else if (event.phase === 'scanning') {
            setPhase('scanning');
          }
        },
      });

      if (controller.signal.aborted) return;

      setVideoScanResult(result);
      if (config.autoConvert) {
        setPendingVideoExport({
          options: buildVideoExportOptions(initialRenderConfig, config),
          fromAutoConvert: true,
        });
        setPhase('exporting');
      } else {
        setPhase('reviewing');
      }
      void refreshModelCacheSummary();

      for (const m of result.modelsLoaded) {
        trackEvent('model_loaded', {
          model_group: m.modelId,
          tier: config.tier,
          cached: m.cached,
          backend: m.backend,
        });
      }
      trackEvent('scan_completed', {
        media_type: 'video',
        mode: config.preset,
        tier: config.tier,
        duration_bucket: bucketDuration(result.scanResult.durationSec),
        backend: result.scanResult.backend,
      });
    } catch (err) {
      if (
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof Error && err.name === 'AbortError') ||
        controller.signal.aborted
      ) {
        setVideoScanProgress(null);
        setVideoScanError(null);
        setPhase('configuring');
        return;
      }
      setVideoScanError(err instanceof Error ? err.message : String(err));
      setPhase('error');
    } finally {
      if (videoScanAbortRef.current === controller) {
        videoScanAbortRef.current = null;
      }
    }
  }, [config, mediaFiles, mediaKind, refreshModelCacheSummary]);

  const handleUpdateVideoTrackOverride = useCallback(
    (trackId: string, override: TrackOverride) => {
      setVideoScanResult((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          scanResult: {
            ...prev.scanResult,
            tracks: prev.scanResult.tracks.map((tr) =>
              tr.trackId === trackId ? { ...tr, override } : tr,
            ),
          },
        };
      });
    },
    [],
  );

  const handleResetVideoTrackOverrides = useCallback(() => {
    setVideoScanResult((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        scanResult: {
          ...prev.scanResult,
          tracks: prev.scanResult.tracks.map((tr) =>
            tr.override === 'auto' ? tr : { ...tr, override: 'auto' },
          ),
        },
      };
    });
  }, []);

  const handleExportVideoFromReview = useCallback(() => {
    if (!videoScanResult) return;
    setPendingVideoExport({
      options: buildVideoExportOptions(videoRenderConfig, config),
      fromAutoConvert: false,
    });
    setPhase('exporting');
  }, [videoScanResult, videoRenderConfig, config]);

  const handleOpenReviewFromExport = useCallback(() => {
    setPhase('reviewing');
  }, []);

  const handleCancelVideoScan = useCallback(() => {
    videoScanAbortRef.current?.abort();
  }, []);

  const handleFilesSelected = useCallback(
    async (incoming: File[]) => {
      const validation = validateDroppedFiles(incoming);
      if (!validation.ok) {
        if (validation.errorCode === 'unsupported') {
          setDropError(
            t('dropzone.errors.unsupported', {
              names: validation.rejectedNames.join(', '),
            }),
          );
        } else {
          setDropError(t(`dropzone.errors.${validation.errorCode}`));
        }
        return;
      }

      setDropError(null);
      setVideoScanProgress(null);
      setVideoScanResult(null);
      setVideoScanError(null);
      setPendingVideoExport(null);

      const loaded = await Promise.all(
        incoming.map((f) => extractMediaMetadata(f, validation.kind)),
      );

      setMediaFiles((prev) => {
        revokeAllMedia(prev);
        return loaded;
      });
      setMediaKind(validation.kind);

      if (validation.kind === 'video' && loaded[0]) {
        const shouldDownscale = shouldRecommend720pGuardrail({
          width: loaded[0].width,
          height: loaded[0].height,
          durationSec: loaded[0].durationSec,
          isMobileOrLowRam: capabilities?.isMobileOrLowRam ?? false,
        });
        setConfig((prev) => ({ ...prev, downscale720p: shouldDownscale }));
      } else {
        setConfig((prev) => ({ ...prev, downscale720p: false }));
      }

      setPhase('configuring');
    },
    [capabilities, revokeAllMedia, t],
  );

  const handleAddImages = useCallback(
    async (incoming: File[]) => {
      const validation = validateDroppedFiles(incoming);
      if (!validation.ok || validation.kind !== 'image') {
        setDropError(
          !validation.ok && validation.errorCode === 'unsupported'
            ? t('dropzone.errors.unsupported', {
                names: validation.rejectedNames.join(', '),
              })
            : t('dropzone.errors.mixed_media'),
        );
        return;
      }
      setDropError(null);
      const loaded = await Promise.all(
        incoming.map((f) => extractMediaMetadata(f, 'image')),
      );
      setMediaFiles((prev) => [...prev, ...loaded]);
    },
    [t],
  );

  const handleRemoveFile = useCallback(
    (id: string) => {
      setMediaFiles((prev) => {
        const target = prev.find((f) => f.id === id);
        if (target) {
          URL.revokeObjectURL(target.objectUrl);
        }
        const remaining = prev.filter((f) => f.id !== id);
        if (remaining.length === 0) {
          setPhase('idle');
          setVideoScanProgress(null);
          setVideoScanResult(null);
          setVideoScanError(null);
          setPendingVideoExport(null);
        }
        return remaining;
      });
    },
    [],
  );

  const videoDecoderUnavailable =
    mediaKind === 'video' && capabilities !== null && !capabilities.videoDecoder;
  const activeBackend = capabilities?.recommendedBackend ?? 'wasm_st';

  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-primary">
      <a
        href="#main-heading"
        className="visually-hidden fixed start-4 top-4 z-50 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-contrast shadow-lg"
      >
        {t('app.skipToContent')}
      </a>

      <Header
        capabilities={capabilities}
        pwa={pwa}
        hasActiveMedia={phase !== 'idle'}
        cachedModelsSummary={cachedModelsSummary}
        onResetHome={handleResetHome}
        onOpenCapabilities={() => setCapabilitiesOpen(true)}
        onOpenModels={() => setModelsOpen(true)}
      />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
        <div className="space-y-8">
          <CompatibilityBanner capabilities={capabilities} />

          {phase === 'idle' ? (
            <>
              <section className="mx-auto max-w-3xl text-center">
                <p className="inline-flex items-center rounded-full border border-border-strong bg-surface px-3 py-1 text-xs font-medium text-accent">
                  {t('hero.eyebrow')}
                </p>
                <h1
                  id="main-heading"
                  tabIndex={-1}
                  className="mt-4 text-3xl font-bold tracking-tight text-primary sm:text-4xl"
                >
                  {t('hero.heading')}
                </h1>
                <p className="mt-3 text-base leading-relaxed text-secondary sm:text-lg">
                  {t('hero.subheading')}
                </p>
              </section>

              <Dropzone
                errorMessage={dropError}
                onFilesSelected={(files) => {
                  void handleFilesSelected(files);
                }}
              />

              <PresetConfigurator
                config={config}
                onChange={setConfig}
                mode="landing"
              />
            </>
          ) : phase === 'reviewing' && mediaKind === 'image' ? (
            <ImageBatchStudio
              files={mediaFiles}
              sessionConfig={config}
              capabilities={capabilities}
              onUpdateSessionConfig={setConfig}
              onAddImages={(files) => {
                void handleAddImages(files);
              }}
              onRemoveImage={handleRemoveFile}
              onBackToConfigure={() => setPhase('configuring')}
              onResetHome={handleResetHome}
              onCacheMutated={() => {
                void refreshModelCacheSummary();
              }}
            />
          ) : (phase === 'downloading_models' ||
              phase === 'scanning' ||
              phase === 'error') &&
            mediaKind === 'video' &&
            mediaFiles[0] ? (
            <ScanProgress
              videoFile={mediaFiles[0]}
              preset={config.preset}
              tier={config.tier}
              backend={activeBackend}
              progress={videoScanProgress}
              errorMessage={phase === 'error' ? videoScanError : null}
              autoConvert={config.autoConvert}
              onCancel={handleCancelVideoScan}
              onRetry={() => {
                void handleStartVideoScan();
              }}
              onBackToSettings={() => {
                setVideoScanError(null);
                setVideoScanProgress(null);
                setPhase('configuring');
              }}
            />
          ) : phase === 'reviewing' &&
            mediaKind === 'video' &&
            mediaFiles[0] &&
            videoScanResult ? (
            <ReviewStudio
              videoFile={mediaFiles[0]}
              result={videoScanResult}
              capabilities={capabilities}
              sessionConfig={config}
              renderConfig={videoRenderConfig}
              onRenderConfigChange={setVideoRenderConfig}
              onSessionConfigChange={setConfig}
              onTrackOverride={handleUpdateVideoTrackOverride}
              onResetOverrides={handleResetVideoTrackOverrides}
              onExportVideo={handleExportVideoFromReview}
              onRescan={() => {
                void handleStartVideoScan();
              }}
              onBackToSettings={() => setPhase('configuring')}
              onConvertAnother={handleResetHome}
            />
          ) : phase === 'exporting' &&
            mediaKind === 'video' &&
            mediaFiles[0] &&
            videoScanResult &&
            pendingVideoExport ? (
            <VideoExportHandoff
              videoFile={mediaFiles[0]}
              result={videoScanResult}
              exportOptions={pendingVideoExport.options}
              fromAutoConvert={pendingVideoExport.fromAutoConvert}
              capabilities={capabilities}
              onOpenReview={handleOpenReviewFromExport}
              onBackToSettings={() => setPhase('configuring')}
              onConvertAnother={handleResetHome}
            />
          ) : (
            <section className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <button
                    type="button"
                    onClick={handleResetHome}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline"
                  >
                    <ArrowLeft className="size-3.5" aria-hidden="true" />
                    <span>{t('config.backToDropzone')}</span>
                  </button>
                  <h1
                    id="main-heading"
                    tabIndex={-1}
                    className="mt-1 text-2xl font-bold tracking-tight text-primary"
                  >
                    {t('config.sectionTitle')}
                  </h1>
                </div>

                <button
                  type="button"
                  disabled={videoDecoderUnavailable}
                  onClick={() => {
                    if (mediaKind === 'image') {
                      setPhase('reviewing');
                    } else {
                      void handleStartVideoScan();
                    }
                  }}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-sm font-semibold text-accent-contrast shadow-sm transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Play className="size-4 shrink-0" aria-hidden="true" />
                  <span>
                    {mediaKind === 'video'
                      ? config.autoConvert
                        ? t('config.startButtonVideoAutoConvert')
                        : t('config.startButtonVideo')
                      : t('config.startButtonImages')}
                  </span>
                </button>
              </div>

              {dropError && (
                <div
                  role="alert"
                  className="rounded-xl border border-status-danger/40 bg-status-danger-bg px-4 py-3 text-sm font-medium text-status-danger"
                >
                  {dropError}
                </div>
              )}

              {videoDecoderUnavailable && (
                <div
                  role="alert"
                  className="rounded-xl border border-status-warn/40 bg-status-warn-bg px-4 py-3 text-sm font-medium text-status-warn"
                >
                  {t('config.videoDecoderMissing')}
                </div>
              )}

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <div className="lg:col-span-5">
                  <MediaSummaryCard
                    mediaKind={mediaKind}
                    files={mediaFiles}
                    capabilities={capabilities}
                    downscale720p={config.downscale720p}
                    onToggleDownscale720p={(checked) =>
                      setConfig((prev) => ({ ...prev, downscale720p: checked }))
                    }
                    onAddImages={(files) => {
                      void handleAddImages(files);
                    }}
                    onRemoveFile={handleRemoveFile}
                  />
                </div>

                <div className="lg:col-span-7">
                  <PresetConfigurator
                    config={config}
                    onChange={setConfig}
                    mode="configure"
                    mediaKind={mediaKind}
                  />
                </div>
              </div>
            </section>
          )}
        </div>
      </main>

      <footer className="border-t border-border-subtle bg-surface/60">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 text-xs text-muted sm:px-6">
          <p>{t('footer.privacy')}</p>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setCapabilitiesOpen(true)}
              className="font-medium text-secondary hover:text-accent"
            >
              {t('footer.diagnosticsLink')}
            </button>
            <button
              type="button"
              onClick={() => setModelsOpen(true)}
              className="font-medium text-secondary hover:text-accent"
            >
              {t('footer.modelsLink')}
            </button>
          </div>
        </div>
      </footer>

      <CapabilitiesDialog
        open={capabilitiesOpen}
        onClose={() => setCapabilitiesOpen(false)}
        capabilities={capabilities}
        pwa={pwa}
      />

      <ModelManagerDrawer
        open={modelsOpen}
        onClose={() => setModelsOpen(false)}
        onCacheChange={handleModelCacheChange}
      />
    </div>
  );
}
