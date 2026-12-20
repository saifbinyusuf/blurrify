import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Eye, Play, RefreshCw, UploadCloud } from 'lucide-react';
import {
  bucketDuration,
  bucketRealtimeRatio,
  bucketResolution,
  trackEvent,
} from '../analytics/telemetry';
import { BRAND } from '../config/brand';
import { useI18n } from '../i18n';
import { applyClientHead } from '../seo/head';
import { useAppRoute } from '../seo/router';
import type { SeoRoute } from '../seo/routes';
import {
  detectBrowserCapabilities,
  shouldRecommend720pGuardrail,
} from '../lib/capabilities';
import { triggerBlobDownload } from '../lib/imageExport';
import {
  extractClipboardMediaFiles,
  extractMediaMetadata,
  validateDroppedFiles,
} from '../lib/media';
import {
  DEFAULT_RENDER_PREFS,
  DEFAULT_USER_PREFERENCES,
  buildRenderConfigFromPreferences,
  clearStoredPreferences,
  getDefaultTierForDevice,
  hasCustomPreferences,
  persistPreferences,
  readStoredPreferences,
  type RenderStylePreferences,
} from '../lib/preferences';
import { usePwa } from '../lib/usePwa';
import { buildVideoExportOptions } from '../render/maskInterpolator';
import type {
  AppPhase,
  BlurRenderConfig,
  BrowserCapabilities,
  ExportOptions,
  LoadedMediaFile,
  MediaKind,
  PresetMode,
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
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Dropzone } from '../components/Dropzone';
import { ExportPanel } from '../components/ExportPanel';
import { Footer } from '../components/Footer';
import { Header } from '../components/Header';
import {
  ImageBatchStudio,
  type ImageWorkState,
} from '../components/ImageBatchStudio';
import { MediaSummaryCard } from '../components/MediaSummaryCard';
import { ModelManagerDrawer } from '../components/ModelManagerDrawer';
import { PresetConfigurator } from '../components/PresetConfigurator';
import { ReviewStudio } from '../components/ReviewStudio';
import { ScanProgress } from '../components/ScanProgress';
import {
  BreadcrumbNav,
  SeoContentSections,
} from '../components/SeoContentSections';

const DEFAULT_CONFIG: SessionConfig = {
  preset: 'women',
  tier: 'high',
  strictness: 'balanced',
  blurStyle: 'gaussian',
  muteAudio: false,
  autoConvert: false,
  downscale720p: false,
};

const PRESET_TO_ROUTE_PATH: Record<PresetMode, string> = {
  women: '/blur-women-in-video',
  nsfw_awrah: '/blur-awrah-nsfw-video',
  men: '/blur-men-in-video',
  all_faces: '/blur-faces-in-video',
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

  const hasStoredPrefsRef = useRef(false);
  const userChangedTierRef = useRef(false);
  const userModifiedPrefsRef = useRef(false);

  const setConfig = useCallback(
    (updater: SessionConfig | ((prev: SessionConfig) => SessionConfig)) => {
      userModifiedPrefsRef.current = true;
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
        if (next.tier !== effectivePrev.tier) {
          userChangedTierRef.current = true;
        }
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
  const [renderPrefs, setRenderPrefs] =
    useState<RenderStylePreferences>(DEFAULT_RENDER_PREFS);
  const [prefsHydrated, setPrefsHydrated] = useState(false);

  const [videoScanProgress, setVideoScanProgress] =
    useState<WorkerProgressEvent | null>(null);
  const [videoScanResult, setVideoScanResult] =
    useState<VideoScanResult | null>(null);
  const [videoScanError, setVideoScanError] = useState<string | null>(null);
  const [videoRenderConfig, setVideoRenderConfig] = useState<BlurRenderConfig>(
    () => buildRenderConfigFromPreferences(DEFAULT_CONFIG, DEFAULT_RENDER_PREFS),
  );
  const [imageWorkState, setImageWorkState] = useState<ImageWorkState>({
    busy: false,
    hasWork: false,
    hasOverrides: false,
  });
  const [pendingGuard, setPendingGuard] = useState<{
    action: () => void;
    isProcessing: boolean;
  } | null>(null);
  const [isGlobalDragging, setIsGlobalDragging] = useState(false);
  const dragDepthRef = useRef(0);

  // Hydrate persisted user preferences after client mount (SSR-safe)
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      const stored = readStoredPreferences();
      if (stored) {
        hasStoredPrefsRef.current = true;
        const nextRenderPrefs: RenderStylePreferences = {
          intensity: stored.intensity,
          maskPaddingPx: stored.maskPaddingPx,
          temporalPaddingSec: stored.temporalPaddingSec,
          blurFemaleFaceInNsfwMode: stored.blurFemaleFaceInNsfwMode,
          nsfwExtraClasses: [...stored.nsfwExtraClasses],
        };
        const effectivePreset =
          route.kind === 'tool' && route.defaultPreset
            ? route.defaultPreset
            : stored.preset;
        const hydratedSession: SessionConfig = {
          preset: effectivePreset,
          strictness: stored.strictness,
          tier: stored.tier,
          blurStyle: stored.blurStyle,
          muteAudio: stored.muteAudio,
          autoConvert: stored.autoConvert,
          downscale720p: false,
        };
        setRoutedConfig({
          config: hydratedSession,
          presetOverridePath: route.kind === 'home' ? route.path : null,
        });
        setRenderPrefs(nextRenderPrefs);
        setVideoRenderConfig(
          buildRenderConfigFromPreferences(hydratedSession, nextRenderPrefs),
        );
      }
      setPrefsHydrated(true);
    });
    return () => {
      active = false;
    };
    // Hydrate once on initial client mount only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist user preferences only after hydration and explicit user modification
  useEffect(() => {
    if (!prefsHydrated) return;
    if (!hasStoredPrefsRef.current && !userModifiedPrefsRef.current) return;
    persistPreferences({
      preset: routedConfig.config.preset,
      strictness: routedConfig.config.strictness,
      tier: routedConfig.config.tier,
      blurStyle: routedConfig.config.blurStyle,
      muteAudio: routedConfig.config.muteAudio,
      autoConvert: routedConfig.config.autoConvert,
      ...renderPrefs,
    });
  }, [prefsHydrated, renderPrefs, routedConfig.config]);

  const defaultTier = getDefaultTierForDevice(
    capabilities?.isMobileOrLowRam ?? false,
  );

  const hasCustomPrefs = useMemo(
    () =>
      hasCustomPreferences(
        {
          preset: config.preset,
          strictness: config.strictness,
          tier: config.tier,
          blurStyle: config.blurStyle,
          muteAudio: config.muteAudio,
          autoConvert: config.autoConvert,
          ...renderPrefs,
        },
        defaultTier,
      ),
    [config, defaultTier, renderPrefs],
  );

  const handleResetPreferences = useCallback(() => {
    clearStoredPreferences();
    hasStoredPrefsRef.current = false;
    userChangedTierRef.current = false;
    userModifiedPrefsRef.current = false;
    setRoutedConfig((prev) => ({
      config: {
        preset: DEFAULT_USER_PREFERENCES.preset,
        strictness: DEFAULT_USER_PREFERENCES.strictness,
        tier: defaultTier,
        blurStyle: DEFAULT_USER_PREFERENCES.blurStyle,
        muteAudio: DEFAULT_USER_PREFERENCES.muteAudio,
        autoConvert: DEFAULT_USER_PREFERENCES.autoConvert,
        downscale720p: prev.config.downscale720p,
      },
      presetOverridePath: route.path,
    }));
    setRenderPrefs(DEFAULT_RENDER_PREFS);
    setVideoRenderConfig((prev) => ({
      ...prev,
      style: DEFAULT_USER_PREFERENCES.blurStyle,
      strictness: DEFAULT_USER_PREFERENCES.strictness,
      intensity: DEFAULT_RENDER_PREFS.intensity,
      maskPaddingPx: DEFAULT_RENDER_PREFS.maskPaddingPx,
      temporalPaddingSec: DEFAULT_RENDER_PREFS.temporalPaddingSec,
      blurFemaleFaceInNsfwMode: DEFAULT_RENDER_PREFS.blurFemaleFaceInNsfwMode,
      nsfwExtraClasses: [],
    }));
  }, [defaultTier, route.path]);

  const handleLandingPresetSelect = useCallback(
    (preset: PresetMode) => {
      userModifiedPrefsRef.current = true;
      setRoutedConfig((prev) => {
        const effectivePrev =
          phase === 'idle' &&
          route.defaultPreset &&
          prev.presetOverridePath !== route.path &&
          prev.config.preset !== route.defaultPreset
            ? { ...prev.config, preset: route.defaultPreset }
            : prev.config;
        return {
          config: { ...effectivePrev, preset },
          presetOverridePath: null,
        };
      });
      navigate(PRESET_TO_ROUTE_PATH[preset], { scroll: false });
    },
    [navigate, phase, route.defaultPreset, route.path],
  );

  const handleSelectWorkflow = useCallback(
    (targetRoute: SeoRoute) => {
      if (targetRoute.defaultPreset) {
        const preset = targetRoute.defaultPreset;
        userModifiedPrefsRef.current = true;
        setRoutedConfig((prev) => ({
          config: { ...prev.config, preset },
          presetOverridePath: null,
        }));
      }
      navigate(targetRoute.path);
    },
    [navigate],
  );

  const handleUpdateRenderPrefs = useCallback((next: RenderStylePreferences) => {
    userModifiedPrefsRef.current = true;
    setRenderPrefs(next);
  }, []);

  const handleUpdateVideoRenderConfig = useCallback(
    (next: BlurRenderConfig) => {
      userModifiedPrefsRef.current = true;
      setVideoRenderConfig(next);
      setRenderPrefs({
        intensity: next.intensity,
        maskPaddingPx: next.maskPaddingPx,
        temporalPaddingSec: next.temporalPaddingSec,
        blurFemaleFaceInNsfwMode: next.blurFemaleFaceInNsfwMode,
        nsfwExtraClasses: [...(next.nsfwExtraClasses ?? [])],
      });
      setConfig((prev) =>
        prev.blurStyle === next.style && prev.strictness === next.strictness
          ? prev
          : { ...prev, blurStyle: next.style, strictness: next.strictness },
      );
    },
    [setConfig],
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
      if (!active) return;
      setCapabilities(caps);
      if (
        caps.isMobileOrLowRam &&
        !hasStoredPrefsRef.current &&
        !userChangedTierRef.current
      ) {
        setRoutedConfig((prev) => ({
          ...prev,
          config: { ...prev.config, tier: 'standard' },
        }));
      }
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
    setImageWorkState({ busy: false, hasWork: false, hasOverrides: false });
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
    const initialRenderConfig = buildRenderConfigFromPreferences(
      config,
      renderPrefs,
    );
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
    renderPrefs,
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
  const videoSupported = capabilities?.videoSupported ?? true;
  const show720pRecommended =
    mediaKind === 'video' && mediaFiles[0]
      ? shouldRecommend720pGuardrail({
          width: mediaFiles[0].width,
          height: mediaFiles[0].height,
          durationSec: mediaFiles[0].durationSec,
          isMobileOrLowRam: capabilities?.isMobileOrLowRam ?? false,
        })
      : false;

  const canResumeVideoReview =
    mediaKind === 'video' &&
    videoScanResult !== null &&
    videoScanResult.scanResult.preset === config.preset &&
    videoScanResult.scanResult.tier === config.tier;

  const handleResumeVideoReview = useCallback(() => {
    setVideoRenderConfig((prev) => ({
      ...prev,
      style: config.blurStyle,
      strictness: config.strictness,
    }));
    setPhase('reviewing');
  }, [config.blurStyle, config.strictness]);

  // Accidental data-loss guards & beforeunload protection
  const isProcessing =
    phase === 'downloading_models' ||
    phase === 'scanning' ||
    phase === 'exporting' ||
    (phase === 'reviewing' && mediaKind === 'image' && imageWorkState.busy);
  const hasVideoOverrides = Boolean(
    videoScanResult?.scanResult.tracks.some((tr) => tr.override !== 'auto'),
  );
  const hasActiveWork =
    isProcessing ||
    (mediaKind === 'video' && videoScanResult !== null && phase !== 'done') ||
    (phase === 'reviewing' && mediaKind === 'image' && imageWorkState.hasWork);
  const shouldWarnBeforeUnload =
    isProcessing ||
    (mediaKind === 'video' && phase !== 'done' && hasVideoOverrides) ||
    (phase === 'reviewing' &&
      mediaKind === 'image' &&
      imageWorkState.hasOverrides);

  useEffect(() => {
    if (!shouldWarnBeforeUnload) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [shouldWarnBeforeUnload]);

  const requestGuardedAction = useCallback(
    (action: () => void) => {
      if (hasActiveWork) {
        setPendingGuard({ action, isProcessing });
      } else {
        action();
      }
    },
    [hasActiveWork, isProcessing],
  );

  // Global drag-and-drop & clipboard paste (Ctrl/Cmd+V)
  const dropPasteMode: 'replace' | 'append_images' | null =
    capabilitiesOpen || modelsOpen || pendingGuard !== null
      ? null
      : phase === 'idle' && route.kind !== 'guide'
        ? 'replace'
        : (phase === 'configuring' || phase === 'reviewing') &&
            mediaKind === 'image'
          ? 'append_images'
          : null;

  useEffect(() => {
    dragDepthRef.current = 0;
    if (!dropPasteMode) {
      return;
    }

    const hasFiles = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes('Files');

    const handleDragEnter = (e: DragEvent) => {
      if (document.querySelector('dialog[open]')) return;
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setIsGlobalDragging(true);
    };

    const handleDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
    };

    const handleDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsGlobalDragging(false);
      }
    };

    const handleDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current = 0;
      setIsGlobalDragging(false);
      const dropped = Array.from(e.dataTransfer?.files ?? []);
      if (dropped.length === 0) return;
      if (dropPasteMode === 'replace') {
        void handleFilesSelected(dropped);
      } else {
        void handleAddImages(dropped);
      }
    };

    const clearDragState = () => {
      dragDepthRef.current = 0;
      setIsGlobalDragging(false);
    };

    const handlePaste = (e: ClipboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'TEXTAREA' ||
          target.isContentEditable ||
          (target.tagName === 'INPUT' &&
            !['checkbox', 'radio', 'range', 'file', 'button'].includes(
              (target as HTMLInputElement).type,
            )))
      ) {
        return;
      }
      const files = extractClipboardMediaFiles(
        e.clipboardData,
        dropPasteMode === 'replace',
      );
      if (files.length === 0) return;
      e.preventDefault();
      if (dropPasteMode === 'replace') {
        void handleFilesSelected(files);
      } else {
        void handleAddImages(files);
      }
    };

    window.addEventListener('dragenter', handleDragEnter);
    window.addEventListener('dragover', handleDragOver);
    window.addEventListener('dragleave', handleDragLeave);
    window.addEventListener('drop', handleDrop);
    window.addEventListener('dragend', clearDragState);
    window.addEventListener('blur', clearDragState);
    window.addEventListener('paste', handlePaste);

    return () => {
      window.removeEventListener('dragenter', handleDragEnter);
      window.removeEventListener('dragover', handleDragOver);
      window.removeEventListener('dragleave', handleDragLeave);
      window.removeEventListener('drop', handleDrop);
      window.removeEventListener('dragend', clearDragState);
      window.removeEventListener('blur', clearDragState);
      window.removeEventListener('paste', handlePaste);
    };
  }, [dropPasteMode, handleAddImages, handleFilesSelected]);

  const showGlobalDropOverlay = isGlobalDragging && dropPasteMode !== null;

  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-primary">
      <a
        href="#main-heading"
        className="visually-hidden fixed start-4 top-4 z-50 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-contrast shadow-lg"
      >
        {t('app.skipToContent')}
      </a>

      <Header
        phase={phase}
        mediaKind={mediaKind}
        pwa={pwa}
        onNavigate={(targetPath) => {
          requestGuardedAction(() => {
            if (phase !== 'idle') {
              handleResetHome();
            }
            navigate(targetPath);
          });
        }}
        onResetHome={() => {
          requestGuardedAction(handleResetHome);
        }}
        onOpenModels={() => setModelsOpen(true)}
        onOpenCapabilities={() => setCapabilitiesOpen(true)}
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
                    videoSupported={videoSupported}
                    isGlobalDragActive={
                      isGlobalDragging && dropPasteMode === 'replace'
                    }
                    onFilesSelected={(files) => {
                      void handleFilesSelected(files);
                    }}
                  />

                  <PresetConfigurator
                    config={config}
                    onChange={setConfig}
                    onPresetSelect={handleLandingPresetSelect}
                    mode="landing"
                  />
                </>
              )}

              <SeoContentSections
                route={route}
                onNavigate={navigate}
                onSelectWorkflow={handleSelectWorkflow}
              />
            </>
          ) : phase === 'reviewing' && mediaKind === 'image' ? (
            <ImageBatchStudio
              files={mediaFiles}
              sessionConfig={config}
              capabilities={capabilities}
              initialRenderPrefs={renderPrefs}
              hasCustomPreferences={hasCustomPrefs}
              dropError={dropError}
              onUpdateSessionConfig={setConfig}
              onRenderPrefsChange={handleUpdateRenderPrefs}
              onResetDefaults={handleResetPreferences}
              onWorkStateChange={setImageWorkState}
              onAddImages={(files) => {
                void handleAddImages(files);
              }}
              onRemoveImage={handleRemoveFile}
              onBackToConfigure={() => setPhase('configuring')}
              onResetHome={() => requestGuardedAction(handleResetHome)}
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
              onRenderConfigChange={handleUpdateVideoRenderConfig}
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
              onConvertAnother={() => requestGuardedAction(handleResetHome)}
              onResetDefaults={
                hasCustomPrefs ? handleResetPreferences : undefined
              }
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
                    onClick={() => requestGuardedAction(handleResetHome)}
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

                <div className="flex flex-wrap items-center gap-2.5">
                  {canResumeVideoReview && (
                    <button
                      type="button"
                      onClick={handleResumeVideoReview}
                      className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-sm font-semibold text-accent-contrast shadow-sm transition-colors hover:bg-accent-hover"
                    >
                      <Eye className="size-4 shrink-0" aria-hidden="true" />
                      <span>{t('config.resumePreviewButton')}</span>
                    </button>
                  )}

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
                    className={`inline-flex min-h-11 items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                      canResumeVideoReview
                        ? 'border border-border-strong bg-elevated text-primary hover:border-accent'
                        : 'bg-accent text-accent-contrast shadow-sm hover:bg-accent-hover'
                    }`}
                  >
                    {canResumeVideoReview ? (
                      <RefreshCw className="size-4 shrink-0" aria-hidden="true" />
                    ) : (
                      <Play className="size-4 shrink-0" aria-hidden="true" />
                    )}
                    <span>
                      {mediaKind === 'video'
                        ? canResumeVideoReview
                          ? t('config.rescanVideoButton')
                          : config.autoConvert
                            ? t('config.startButtonVideoAutoConvert')
                            : t('config.startButtonVideo')
                        : t('config.startButtonImages')}
                    </span>
                  </button>
                </div>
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
                    show720pRecommended={show720pRecommended}
                    onResetDefaults={
                      hasCustomPrefs ? handleResetPreferences : undefined
                    }
                  />
                </div>
              </div>
            </section>
          )}
        </div>
      </main>

      <Footer
        compact={phase !== 'idle'}
        onNavigate={(targetPath) => {
          requestGuardedAction(() => {
            if (phase !== 'idle') handleResetHome();
            navigate(targetPath);
          });
        }}
        onOpenModels={() => setModelsOpen(true)}
        onOpenCapabilities={() => setCapabilitiesOpen(true)}
      />

      <CapabilitiesDialog
        open={capabilitiesOpen}
        onClose={() => setCapabilitiesOpen(false)}
        capabilities={capabilities}
        pwa={pwa}
      />

      <ModelManagerDrawer
        open={modelsOpen}
        onClose={() => setModelsOpen(false)}
      />

      <ConfirmDialog
        open={pendingGuard !== null}
        title={
          pendingGuard?.isProcessing
            ? t('confirmLeave.processingTitle')
            : t('confirmLeave.unsavedTitle')
        }
        message={
          pendingGuard?.isProcessing
            ? t('confirmLeave.processingBody')
            : t('confirmLeave.unsavedBody')
        }
        confirmLabel={
          pendingGuard?.isProcessing
            ? t('confirmLeave.processingConfirm')
            : t('confirmLeave.unsavedConfirm')
        }
        cancelLabel={t('confirmLeave.stayButton')}
        onConfirm={() => {
          const action = pendingGuard?.action;
          setPendingGuard(null);
          action?.();
        }}
        onCancel={() => setPendingGuard(null)}
      />

      {showGlobalDropOverlay && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-4 z-40 flex flex-col items-center justify-center gap-3 rounded-3xl border-2 border-dashed border-accent bg-surface/90 shadow-2xl backdrop-blur-sm"
        >
          <UploadCloud className="size-12 text-accent" />
          <p className="text-lg font-bold text-primary">
            {dropPasteMode === 'replace'
              ? t('dropzone.globalDropOpen')
              : t('dropzone.globalDropAddPhotos')}
          </p>
        </div>
      )}
    </div>
  );
}
