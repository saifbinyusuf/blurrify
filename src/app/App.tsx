import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Play } from 'lucide-react';
import {
  bucketDuration,
  bucketRealtimeRatio,
  bucketResolution,
  trackEvent,
} from '../analytics/telemetry';
import { BRAND } from '../config/brand';
import { useI18n } from '../i18n';
import { applyClientHead } from '../seo/head';
import { getGuideRoutes, getToolRoutes } from '../seo/routes';
import { useAppRoute } from '../seo/router';
import {
  detectBrowserCapabilities,
  shouldRecommend720pGuardrail,
} from '../lib/capabilities';
import { triggerBlobDownload } from '../lib/imageExport';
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
  VideoExportResult,
  VideoScanResult,
  WorkerProgressEvent,
} from '../types/pipeline';
import {
  buildExportFilename,
  estimateExportBytes,
  openExportSaveFilePicker,
  shouldRecommendDiskStreaming,
} from '../video/exportHelpers';
import { videoClient } from '../video/videoClient';
import { CapabilitiesDialog } from '../components/CapabilitiesDialog';
import { CompatibilityBanner } from '../components/CompatibilityBanner';
import { Dropzone } from '../components/Dropzone';
import { ExportPanel } from '../components/ExportPanel';
import { Header } from '../components/Header';
import { ImageBatchStudio } from '../components/ImageBatchStudio';
import { MediaSummaryCard } from '../components/MediaSummaryCard';
import { ModelManagerDrawer } from '../components/ModelManagerDrawer';
import { PresetConfigurator } from '../components/PresetConfigurator';
import { ReviewStudio } from '../components/ReviewStudio';
import { RouteLink } from '../components/RouteLink';
import { ScanProgress } from '../components/ScanProgress';
import {
  BreadcrumbNav,
  SeoContentSections,
} from '../components/SeoContentSections';

const DEFAULT_CONFIG: SessionConfig = {
  preset: 'women',
  tier: 'standard',
  strictness: 'balanced',
  blurStyle: 'gaussian',
  muteAudio: false,
  autoConvert: false,
  downscale720p: false,
};

export interface AppProps {
  initialPath?: string;
}

export function App({ initialPath }: AppProps = {}) {
  const { t } = useI18n();
  const pwa = usePwa();
  const { route, navigate } = useAppRoute(initialPath);

  const [capabilities, setCapabilities] = useState<BrowserCapabilities | null>(
    null,
  );
  const [phase, setPhase] = useState<AppPhase>('idle');
  const [mediaKind, setMediaKind] = useState<MediaKind>('image');
  const [mediaFiles, setMediaFiles] = useState<LoadedMediaFile[]>([]);
  const [dropError, setDropError] = useState<string | null>(null);
  const [routedConfig, setRoutedConfig] = useState<{
    config: SessionConfig;
    presetOverridePath: string | null;
  }>(() => ({
    config: {
      ...DEFAULT_CONFIG,
      preset: route.defaultPreset ?? DEFAULT_CONFIG.preset,
    },
    presetOverridePath: null,
  }));

  const config = useMemo<SessionConfig>(() => {
    if (
      phase === 'idle' &&
      route.defaultPreset &&
      routedConfig.presetOverridePath !== route.path &&
      routedConfig.config.preset !== route.defaultPreset
    ) {
      return { ...routedConfig.config, preset: route.defaultPreset };
    }
    return routedConfig.config;
  }, [phase, route.defaultPreset, route.path, routedConfig]);

  const setConfig = useCallback(
    (updater: SessionConfig | ((prev: SessionConfig) => SessionConfig)) => {
      setRoutedConfig((prev) => {
        const effectivePrev =
          phase === 'idle' &&
          route.defaultPreset &&
          prev.presetOverridePath !== route.path &&
          prev.config.preset !== route.defaultPreset
            ? { ...prev.config, preset: route.defaultPreset }
            : prev.config;
        const next =
          typeof updater === 'function' ? updater(effectivePrev) : updater;
        const presetChanged = next.preset !== effectivePrev.preset;
        return {
          config: next,
          presetOverridePath: presetChanged
            ? route.path
            : prev.presetOverridePath,
        };
      });
    },
    [phase, route.defaultPreset, route.path],
  );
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
  const [videoExportProgress, setVideoExportProgress] =
    useState<WorkerProgressEvent | null>(null);
  const [videoExportResult, setVideoExportResult] =
    useState<VideoExportResult | null>(null);
  const [videoExportPreviewUrl, setVideoExportPreviewUrl] = useState<
    string | null
  >(null);
  const [videoExportError, setVideoExportError] = useState<string | null>(null);
  const [videoExportStreaming, setVideoExportStreaming] = useState(false);
  const [isVideoExporting, setIsVideoExporting] = useState(false);
  const videoScanAbortRef = useRef<AbortController | null>(null);
  const videoExportAbortRef = useRef<AbortController | null>(null);
  const videoExportPreviewUrlRef = useRef<string | null>(null);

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

  const revokeExportPreviewUrl = useCallback(() => {
    if (videoExportPreviewUrlRef.current) {
      URL.revokeObjectURL(videoExportPreviewUrlRef.current);
      videoExportPreviewUrlRef.current = null;
    }
    setVideoExportPreviewUrl(null);
  }, []);

  const clearVideoExportState = useCallback(() => {
    videoExportAbortRef.current?.abort();
    videoExportAbortRef.current = null;
    revokeExportPreviewUrl();
    setVideoExportProgress(null);
    setVideoExportResult(null);
    setVideoExportError(null);
    setVideoExportStreaming(false);
    setIsVideoExporting(false);
  }, [revokeExportPreviewUrl]);

  const mediaFilesRef = useRef<LoadedMediaFile[]>([]);
  useEffect(() => {
    mediaFilesRef.current = mediaFiles;
  }, [mediaFiles]);

  useEffect(() => {
    return () => {
      videoScanAbortRef.current?.abort();
      videoExportAbortRef.current?.abort();
      if (videoExportPreviewUrlRef.current) {
        URL.revokeObjectURL(videoExportPreviewUrlRef.current);
        videoExportPreviewUrlRef.current = null;
      }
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
    let dynamicTitle: string | undefined;
    if (phase === 'idle' || mediaFiles.length === 0) {
      dynamicTitle = route.title;
    } else if (
      (phase === 'downloading_models' || phase === 'scanning') &&
      mediaKind === 'video'
    ) {
      dynamicTitle = t('app.titleVideoScan', { name: mediaFiles[0].name });
    } else if (phase === 'reviewing' && mediaKind === 'video') {
      dynamicTitle = t('app.titleReviewStudio', { name: mediaFiles[0].name });
    } else if (phase === 'exporting' && mediaKind === 'video') {
      dynamicTitle = t('app.titleVideoExport', { name: mediaFiles[0].name });
    } else if (phase === 'done' && mediaKind === 'video') {
      dynamicTitle = t('app.titleVideoDone', { name: mediaFiles[0].name });
    } else if (phase === 'reviewing' && mediaKind === 'image') {
      const label =
        mediaFiles.length === 1
          ? mediaFiles[0].name
          : t('config.imageBatchSummary', { count: mediaFiles.length });
      dynamicTitle = t('app.titleImageStudio', { name: label });
    } else {
      const label =
        mediaFiles.length === 1
          ? mediaFiles[0].name
          : t('config.imageBatchSummary', { count: mediaFiles.length });
      dynamicTitle = t('app.titleConfigure', { name: label });
    }
    applyClientHead(route, BRAND.siteUrl, dynamicTitle);
  }, [phase, mediaKind, mediaFiles, route, t]);

  const revokeAllMedia = useCallback((files: LoadedMediaFile[]) => {
    for (const item of files) {
      URL.revokeObjectURL(item.objectUrl);
    }
  }, []);

  const handleResetHome = useCallback(() => {
    videoScanAbortRef.current?.abort();
    videoScanAbortRef.current = null;
    clearVideoExportState();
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
  }, [clearVideoExportState, revokeAllMedia]);

  const runVideoExport = useCallback(
    async (
      scanRes: VideoScanResult,
      exportOpts: ExportOptions,
      fromAutoConvert: boolean,
      fileHandle?: FileSystemFileHandle,
    ) => {
      const videoFile = mediaFilesRef.current[0];
      if (!videoFile) return;

      videoExportAbortRef.current?.abort();
      const controller = new AbortController();
      videoExportAbortRef.current = controller;

      revokeExportPreviewUrl();
      setVideoExportProgress(null);
      setVideoExportResult(null);
      setVideoExportError(null);
      setVideoExportStreaming(Boolean(fileHandle));
      setIsVideoExporting(true);
      setPendingVideoExport({ options: exportOpts, fromAutoConvert });
      setPhase('exporting');

      const preferredContainer =
        capabilities?.selectedVideoCodec?.container ?? 'mp4';
      const suggestedFilename = buildExportFilename(
        videoFile.name,
        preferredContainer,
      );

      try {
        const result = await videoClient.exportVideoPass2(
          videoFile.file,
          scanRes.scanResult,
          exportOpts,
          {
            suggestedFilename,
            fileHandle,
            signal: controller.signal,
            onProgress: (event) => {
              setVideoExportProgress(event);
            },
          },
        );

        if (controller.signal.aborted) return;

        let previewUrl: string | null = null;
        if (result.blob) {
          previewUrl = URL.createObjectURL(result.blob);
        } else if (fileHandle) {
          try {
            const savedFile = await fileHandle.getFile();
            previewUrl = URL.createObjectURL(savedFile);
          } catch {
            previewUrl = null;
          }
        }

        if (previewUrl) {
          videoExportPreviewUrlRef.current = previewUrl;
        }
        setVideoExportPreviewUrl(previewUrl);
        setVideoExportResult(result);
        setIsVideoExporting(false);
        setPhase('done');

        trackEvent('video_converted', {
          mode: scanRes.scanResult.preset,
          strictness: exportOpts.renderConfig.strictness,
          blur_style: exportOpts.renderConfig.style,
          duration_bucket: bucketDuration(result.durationSec),
          resolution_bucket: bucketResolution(result.width, result.height),
          audio_muted: result.audioMode === 'muted',
          realtime_ratio_bucket: bucketRealtimeRatio(
            result.durationSec,
            result.exportMs,
          ),
        });

        if (fromAutoConvert && !result.streamedToDisk && result.blob) {
          triggerBlobDownload(result.blob, result.filename);
        }
      } catch (err) {
        if (
          (err instanceof DOMException && err.name === 'AbortError') ||
          (err instanceof Error && err.name === 'AbortError') ||
          controller.signal.aborted
        ) {
          setIsVideoExporting(false);
          setVideoExportStreaming(false);
          setVideoExportProgress(null);
          setVideoExportError(null);
          setPhase('reviewing');
          return;
        }
        setVideoExportError(err instanceof Error ? err.message : String(err));
        setIsVideoExporting(false);
        setVideoExportStreaming(false);
      } finally {
        if (videoExportAbortRef.current === controller) {
          videoExportAbortRef.current = null;
        }
      }
    },
    [capabilities, revokeExportPreviewUrl],
  );

  const handleStartVideoScan = useCallback(async () => {
    const videoFile = mediaFiles[0];
    if (!videoFile || mediaKind !== 'video') return;

    videoScanAbortRef.current?.abort();
    const controller = new AbortController();
    videoScanAbortRef.current = controller;

    clearVideoExportState();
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
        autoConvert: config.autoConvert,
        strictness: config.strictness,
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

      if (config.autoConvert) {
        const exportOpts = buildVideoExportOptions(initialRenderConfig, config);
        const encoderUnavailable =
          capabilities !== null && !capabilities.videoSupported;
        const estimatedBytes = estimateExportBytes({
          durationSec: result.scanResult.durationSec,
          width: result.scanResult.width,
          height: result.scanResult.height,
          fps: result.scanResult.fps,
          sourceSizeBytes: videoFile.sizeBytes,
          maxHeight: exportOpts.maxHeight ?? null,
        });
        const needsStreamPreflight = shouldRecommendDiskStreaming({
          sourceSizeBytes: videoFile.sizeBytes,
          estimatedOutputBytes: estimatedBytes,
        });

        setPendingVideoExport({ options: exportOpts, fromAutoConvert: true });
        setPhase('exporting');
        if (!encoderUnavailable && !needsStreamPreflight) {
          void runVideoExport(result, exportOpts, true);
        }
      } else {
        setPhase('reviewing');
      }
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
  }, [
    capabilities,
    clearVideoExportState,
    config,
    mediaFiles,
    mediaKind,
    refreshModelCacheSummary,
    runVideoExport,
  ]);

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

  const handleExportVideoFromReview = useCallback(
    async (options?: { preferDiskStream?: boolean }) => {
      const videoFile = mediaFiles[0];
      if (!videoScanResult || !videoFile) return;

      const exportOpts = buildVideoExportOptions(videoRenderConfig, config);
      const encoderUnavailable =
        capabilities !== null && !capabilities.videoSupported;

      if (options?.preferDiskStream && capabilities?.fileSystemAccess) {
        const container = capabilities.selectedVideoCodec?.container ?? 'mp4';
        const suggestedName = buildExportFilename(videoFile.name, container);
        try {
          const handle = await openExportSaveFilePicker(
            suggestedName,
            container,
          );
          if (!handle) {
            return;
          }
          void runVideoExport(videoScanResult, exportOpts, false, handle);
        } catch (err) {
          setPendingVideoExport({ options: exportOpts, fromAutoConvert: false });
          setVideoExportError(err instanceof Error ? err.message : String(err));
          setIsVideoExporting(false);
          setPhase('exporting');
        }
        return;
      }

      const estimatedBytes = estimateExportBytes({
        durationSec: videoScanResult.scanResult.durationSec,
        width: videoScanResult.scanResult.width,
        height: videoScanResult.scanResult.height,
        fps: videoScanResult.scanResult.fps,
        sourceSizeBytes: videoFile.sizeBytes,
        maxHeight: exportOpts.maxHeight ?? null,
      });
      const needsStreamPreflight = shouldRecommendDiskStreaming({
        sourceSizeBytes: videoFile.sizeBytes,
        estimatedOutputBytes: estimatedBytes,
      });

      clearVideoExportState();
      setPendingVideoExport({ options: exportOpts, fromAutoConvert: false });
      setPhase('exporting');
      if (!encoderUnavailable && !needsStreamPreflight) {
        void runVideoExport(videoScanResult, exportOpts, false);
      }
    },
    [
      capabilities,
      clearVideoExportState,
      config,
      mediaFiles,
      runVideoExport,
      videoRenderConfig,
      videoScanResult,
    ],
  );

  const handleStartDiskStreamExport = useCallback(
    async (overrideOptions?: ExportOptions) => {
      const videoFile = mediaFiles[0];
      if (!videoScanResult || !videoFile || !pendingVideoExport) return;
      const exportOpts = overrideOptions ?? pendingVideoExport.options;
      const container = capabilities?.selectedVideoCodec?.container ?? 'mp4';
      const suggestedName = buildExportFilename(videoFile.name, container);

      try {
        const handle = await openExportSaveFilePicker(suggestedName, container);
        if (!handle) return;
        await runVideoExport(
          videoScanResult,
          exportOpts,
          pendingVideoExport.fromAutoConvert,
          handle,
        );
      } catch (err) {
        setVideoExportError(err instanceof Error ? err.message : String(err));
      }
    },
    [capabilities, mediaFiles, pendingVideoExport, runVideoExport, videoScanResult],
  );

  const handleDownloadExport = useCallback(() => {
    if (!videoExportResult) return;
    if (videoExportResult.blob) {
      triggerBlobDownload(videoExportResult.blob, videoExportResult.filename);
      return;
    }
    if (videoExportPreviewUrl) {
      const anchor = document.createElement('a');
      anchor.href = videoExportPreviewUrl;
      anchor.download = videoExportResult.filename;
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    }
  }, [videoExportPreviewUrl, videoExportResult]);

  const handleOpenReviewFromExport = useCallback(() => {
    clearVideoExportState();
    setPhase('reviewing');
  }, [clearVideoExportState]);

  const handleCancelVideoExport = useCallback(() => {
    videoExportAbortRef.current?.abort();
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

      clearVideoExportState();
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
    [capabilities, clearVideoExportState, revokeAllMedia, setConfig, t],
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
        currentPath={route.path}
        capabilities={capabilities}
        pwa={pwa}
        hasActiveMedia={phase !== 'idle'}
        cachedModelsSummary={cachedModelsSummary}
        onNavigate={(targetPath) => {
          if (phase !== 'idle') {
            handleResetHome();
          }
          navigate(targetPath);
        }}
        onResetHome={handleResetHome}
        onOpenCapabilities={() => setCapabilitiesOpen(true)}
        onOpenModels={() => setModelsOpen(true)}
      />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
        <div className="space-y-8">
          <CompatibilityBanner capabilities={capabilities} />

          {phase === 'idle' ? (
            <>
              <div className="space-y-3">
                <BreadcrumbNav route={route} onNavigate={navigate} />
                <section className="mx-auto max-w-3xl text-center">
                  <p className="inline-flex items-center rounded-full border border-border-strong bg-surface px-3 py-1 text-xs font-medium text-accent">
                    {route.eyebrow}
                  </p>
                  <h1
                    id="main-heading"
                    tabIndex={-1}
                    className="mt-4 text-3xl font-bold tracking-tight text-primary sm:text-4xl"
                  >
                    {route.h1}
                  </h1>
                  <p className="mt-3 text-base leading-relaxed text-secondary sm:text-lg">
                    {route.subheading}
                  </p>
                </section>
              </div>

              {route.kind !== 'guide' && (
                <>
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
              )}

              <SeoContentSections route={route} onNavigate={navigate} />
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
              onExportVideo={(opts) => {
                void handleExportVideoFromReview(opts);
              }}
              onRescan={() => {
                void handleStartVideoScan();
              }}
              onBackToSettings={() => {
                clearVideoExportState();
                setPhase('configuring');
              }}
              onConvertAnother={handleResetHome}
            />
          ) : (phase === 'exporting' || phase === 'done') &&
            mediaKind === 'video' &&
            mediaFiles[0] &&
            videoScanResult &&
            pendingVideoExport ? (
            <ExportPanel
              videoFile={mediaFiles[0]}
              scanResult={videoScanResult}
              exportOptions={pendingVideoExport.options}
              fromAutoConvert={pendingVideoExport.fromAutoConvert}
              capabilities={capabilities}
              isExporting={isVideoExporting}
              isStreamingToDisk={videoExportStreaming}
              progress={videoExportProgress}
              exportResult={videoExportResult}
              exportPreviewUrl={videoExportPreviewUrl}
              errorMessage={videoExportError}
              onStartMemoryExport={(overrideOptions) => {
                const exportOpts =
                  overrideOptions ?? pendingVideoExport.options;
                void runVideoExport(
                  videoScanResult,
                  exportOpts,
                  pendingVideoExport.fromAutoConvert,
                );
              }}
              onStartDiskStreamExport={handleStartDiskStreamExport}
              onToggle720p={(enabled) => {
                setConfig((prev) => ({ ...prev, downscale720p: enabled }));
                setPendingVideoExport((prev) =>
                  prev
                    ? {
                        ...prev,
                        options: {
                          ...prev.options,
                          maxHeight: enabled ? 720 : null,
                        },
                      }
                    : prev,
                );
              }}
              onCancelExport={handleCancelVideoExport}
              onDownload={handleDownloadExport}
              onOpenReview={handleOpenReviewFromExport}
              onBackToSettings={() => {
                clearVideoExportState();
                setPhase('configuring');
              }}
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
        <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 text-xs text-muted sm:px-6">
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-3">
            <div className="space-y-2">
              <p className="font-semibold tracking-wide text-primary uppercase">
                Offline Blur Tools
              </p>
              <ul className="space-y-1.5">
                {getToolRoutes().map((tool) => (
                  <li key={tool.path}>
                    <RouteLink
                      to={tool.path}
                      onNavigate={(targetPath) => {
                        if (phase !== 'idle') handleResetHome();
                        navigate(targetPath);
                      }}
                      className="text-secondary hover:text-accent"
                    >
                      {tool.breadcrumbLabel}
                    </RouteLink>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-2">
              <p className="font-semibold tracking-wide text-primary uppercase">
                Guides &amp; Architecture
              </p>
              <ul className="space-y-1.5">
                {getGuideRoutes().map((guide) => (
                  <li key={guide.path}>
                    <RouteLink
                      to={guide.path}
                      onNavigate={(targetPath) => {
                        if (phase !== 'idle') handleResetHome();
                        navigate(targetPath);
                      }}
                      className="text-secondary hover:text-accent"
                    >
                      {guide.breadcrumbLabel}
                    </RouteLink>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-2">
              <p className="font-semibold tracking-wide text-primary uppercase">
                Diagnostics &amp; Open Source
              </p>
              <ul className="space-y-1.5">
                <li>
                  <button
                    type="button"
                    onClick={() => setCapabilitiesOpen(true)}
                    className="font-medium text-secondary hover:text-accent"
                  >
                    {t('footer.diagnosticsLink')}
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => setModelsOpen(true)}
                    className="font-medium text-secondary hover:text-accent"
                  >
                    {t('footer.modelsLink')}
                  </button>
                </li>
                <li>
                  <a
                    href={BRAND.repoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-secondary hover:text-accent"
                  >
                    {t('footer.sourceLink')}
                  </a>
                </li>
                <li>
                  <a
                    href="/llms.txt"
                    className="font-medium text-secondary hover:text-accent"
                  >
                    llms.txt (AI Reference)
                  </a>
                </li>
              </ul>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-4">
            <p>{t('footer.privacy')}</p>
            <p>
              <RouteLink
                to="/"
                onNavigate={(targetPath) => {
                  if (phase !== 'idle') handleResetHome();
                  navigate(targetPath);
                }}
                className="font-semibold text-secondary hover:text-accent"
              >
                {BRAND.displayName}
              </RouteLink>{' '}
              · v{BRAND.version}
            </p>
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
