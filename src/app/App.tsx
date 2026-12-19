import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, Play } from 'lucide-react';
import { estimateDownloadBytes, formatBytes } from '../config/models';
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
import { fetchModelManifest, getCacheStatus } from '../storage/modelCache';
import type {
  AppPhase,
  BrowserCapabilities,
  LoadedMediaFile,
  MediaKind,
  ModelCacheSummary,
  SessionConfig,
} from '../types/pipeline';
import { CapabilitiesDialog } from '../components/CapabilitiesDialog';
import { CompatibilityBanner } from '../components/CompatibilityBanner';
import { Dropzone } from '../components/Dropzone';
import { Header } from '../components/Header';
import { ImageBatchStudio } from '../components/ImageBatchStudio';
import { MediaSummaryCard } from '../components/MediaSummaryCard';
import { ModelManagerDrawer } from '../components/ModelManagerDrawer';
import { PresetConfigurator } from '../components/PresetConfigurator';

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
  const [foundationNoticeOpen, setFoundationNoticeOpen] = useState(false);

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
    setMediaFiles((prev) => {
      revokeAllMedia(prev);
      return [];
    });
    setPhase('idle');
    setDropError(null);
    setFoundationNoticeOpen(false);
  }, [revokeAllMedia]);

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
      setFoundationNoticeOpen(false);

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
          setFoundationNoticeOpen(false);
        }
        return remaining;
      });
    },
    [],
  );

  const estimatedSize = formatBytes(
    estimateDownloadBytes(config.preset, config.tier),
  );
  const backendText = capabilities
    ? t(`capabilitiesDialog.backendLabels.${capabilities.recommendedBackend}`)
    : 'WASM';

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
                  onClick={() => {
                    if (mediaKind === 'image') {
                      setFoundationNoticeOpen(false);
                      setPhase('reviewing');
                    } else {
                      setFoundationNoticeOpen(true);
                    }
                  }}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-sm font-semibold text-accent-contrast shadow-sm transition-colors hover:bg-accent-hover"
                >
                  <Play className="size-4 shrink-0" aria-hidden="true" />
                  <span>
                    {mediaKind === 'video'
                      ? t('config.startButtonVideo')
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

              {foundationNoticeOpen && (
                <div
                  role="status"
                  className="flex items-start gap-3 rounded-xl border border-status-ok/40 bg-status-ok-bg px-4 py-3.5 text-sm"
                >
                  <CheckCircle2
                    className="mt-0.5 size-5 shrink-0 text-status-ok"
                    aria-hidden="true"
                  />
                  <div>
                    <p className="font-semibold text-status-ok">
                      {t('config.foundationTitle')}
                    </p>
                    <p className="mt-0.5 text-secondary">
                      {t('config.foundationBody', {
                        preset: t(`presets.${config.preset}.title`),
                        tier:
                          config.tier === 'high'
                            ? t('config.tierHigh')
                            : t('config.tierStandard'),
                        size: estimatedSize,
                        backend: backendText,
                      })}
                    </p>
                  </div>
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
