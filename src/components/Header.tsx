import {
  Cpu,
  Download,
  Moon,
  Package,
  RefreshCw,
  ShieldCheck,
  Sun,
  WifiOff,
} from 'lucide-react';
import { BRAND } from '../config/brand';
import { useI18n } from '../i18n';
import { useTheme } from '../app/themeContext';
import type { BrowserCapabilities, PwaState } from '../types/pipeline';
import { BrandMark } from './BrandMark';
import { RouteLink } from './RouteLink';

interface HeaderProps {
  currentPath: string;
  capabilities: BrowserCapabilities | null;
  pwa: PwaState;
  hasActiveMedia: boolean;
  cachedModelsSummary?: { cached: number; total: number } | null;
  onNavigate: (path: string) => void;
  onResetHome: () => void;
  onOpenCapabilities: () => void;
  onOpenModels: () => void;
}

const HEADER_NAV_LINKS: ReadonlyArray<{ path: string; label: string }> = [
  { path: '/compare', label: 'Compare' },
  { path: '/how-it-works', label: 'How It Works' },
];

export function Header({
  currentPath,
  capabilities,
  pwa,
  hasActiveMedia,
  cachedModelsSummary,
  onNavigate,
  onResetHome,
  onOpenCapabilities,
  onOpenModels,
}: HeaderProps) {
  const { t } = useI18n();
  const { resolvedTheme, toggleTheme } = useTheme();

  const backendShort = capabilities
    ? capabilities.recommendedBackend === 'webgpu'
      ? 'WebGPU'
      : capabilities.recommendedBackend === 'wasm_mt'
        ? 'WASM MT'
        : 'WASM ST'
    : null;

  const mediaShort = capabilities
    ? capabilities.selectedVideoCodec
      ? capabilities.selectedVideoCodec.container === 'mp4'
        ? t('capabilitiesDialog.mediaLabels.mp4')
        : t('capabilitiesDialog.mediaLabels.webm')
      : t('capabilitiesDialog.mediaLabels.imagesOnly')
    : null;

  const capabilityPillLabel =
    backendShort && mediaShort
      ? t('header.capabilitySummary', {
          backend: backendShort,
          media: mediaShort,
        })
      : t('header.capabilityChecking');

  const themeActionLabel =
    resolvedTheme === 'dark'
      ? t('header.themeToLight')
      : t('header.themeToDark');

  return (
    <header className="sticky top-0 z-30 border-b border-border-subtle bg-surface/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <RouteLink
            to="/"
            onNavigate={(path) => {
              if (hasActiveMedia) {
                onResetHome();
              }
              onNavigate(path);
            }}
            aria-label={t('header.homeAria')}
            className="group flex items-center gap-2.5 rounded-lg text-start transition-opacity hover:opacity-90"
          >
            <BrandMark className="size-8 shrink-0" />
            <span className="text-lg font-bold tracking-tight text-primary">
              {BRAND.name}
            </span>
          </RouteLink>

          <span className="inline-flex items-center gap-1.5 rounded-full border border-status-ok/30 bg-status-ok-bg px-2.5 py-1 text-xs font-medium text-status-ok">
            {pwa.isOnline ? (
              <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <WifiOff className="size-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>
              {!pwa.isOnline
                ? t('header.offlineStatus')
                : pwa.offlineReady || pwa.swRegistered
                  ? t('header.offlineReadyBadge')
                  : t('header.localOnlyBadge')}
            </span>
          </span>
        </div>

        <nav
          aria-label="Primary navigation and workspace utilities"
          className="flex flex-wrap items-center gap-2"
        >
          {!hasActiveMedia && (
            <div className="hidden items-center gap-1 pe-1 md:flex">
              {HEADER_NAV_LINKS.map((item) => {
                const isCurrent = currentPath === item.path;
                return (
                  <RouteLink
                    key={item.path}
                    to={item.path}
                    onNavigate={onNavigate}
                    aria-current={isCurrent ? 'page' : undefined}
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      isCurrent
                        ? 'bg-accent-soft/40 text-accent'
                        : 'text-secondary hover:text-primary'
                    }`}
                  >
                    {item.label}
                  </RouteLink>
                );
              })}
            </div>
          )}

          <button
            type="button"
            onClick={onOpenCapabilities}
            aria-label={t('header.capabilityAria')}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border-strong bg-elevated px-3 py-1.5 text-xs font-medium text-secondary transition-colors hover:border-accent hover:text-primary"
          >
            <Cpu className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
            <span>{capabilityPillLabel}</span>
          </button>

          <button
            type="button"
            onClick={onOpenModels}
            aria-label={t('header.modelsAria')}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border-strong bg-elevated px-3 py-1.5 text-xs font-medium text-secondary transition-colors hover:border-accent hover:text-primary"
          >
            <Package className="size-3.5 shrink-0" aria-hidden="true" />
            <span>
              {cachedModelsSummary && cachedModelsSummary.cached > 0
                ? t('header.modelsButtonWithCount', {
                    cached: cachedModelsSummary.cached,
                    total: cachedModelsSummary.total,
                  })
                : t('header.modelsButton')}
            </span>
          </button>

          {pwa.canInstall && (
            <button
              type="button"
              onClick={() => {
                void pwa.promptInstall();
              }}
              aria-label={t('header.installAria')}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-contrast transition-colors hover:bg-accent-hover"
            >
              <Download className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{t('header.installButton')}</span>
            </button>
          )}

          {pwa.needRefresh && (
            <button
              type="button"
              onClick={() => {
                void pwa.updateServiceWorker(true);
              }}
              aria-label={t('header.updateAria')}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-status-warn/40 bg-status-warn-bg px-3 py-1.5 text-xs font-medium text-status-warn transition-colors hover:opacity-90"
            >
              <RefreshCw className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{t('header.updateButton')}</span>
            </button>
          )}

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={themeActionLabel}
            className="inline-flex size-9 items-center justify-center rounded-lg border border-border-strong bg-elevated text-secondary transition-colors hover:border-accent hover:text-primary"
          >
            {resolvedTheme === 'dark' ? (
              <Sun className="size-4" aria-hidden="true" />
            ) : (
              <Moon className="size-4" aria-hidden="true" />
            )}
          </button>
        </nav>
      </div>
    </header>
  );
}
