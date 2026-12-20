import { useEffect, useId, useRef, useState } from 'react';
import {
  Check,
  ChevronRight,
  Cpu,
  Download,
  ExternalLink,
  Moon,
  MoreHorizontal,
  Package,
  RefreshCw,
  Sun,
  WifiOff,
} from 'lucide-react';
import { BRAND } from '../config/brand';
import { useI18n } from '../i18n';
import { useTheme } from '../app/themeContext';
import type { AppPhase, MediaKind, PwaState } from '../types/pipeline';
import { BrandMark } from './BrandMark';
import { RouteLink } from './RouteLink';

interface HeaderProps {
  phase: AppPhase;
  mediaKind: MediaKind;
  pwa: PwaState;
  onNavigate: (path: string) => void;
  onResetHome: () => void;
  onOpenModels: () => void;
  onOpenCapabilities: () => void;
}

export function Header({
  phase,
  mediaKind,
  pwa,
  onNavigate,
  onResetHome,
  onOpenModels,
  onOpenCapabilities,
}: HeaderProps) {
  const { t } = useI18n();
  const { resolvedTheme, toggleTheme } = useTheme();
  const menuId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  const hasActiveMedia = phase !== 'idle';

  const themeActionLabel =
    resolvedTheme === 'dark'
      ? t('header.themeToLight')
      : t('header.themeToDark');

  useEffect(() => {
    const popoverEl = popoverRef.current;
    if (!popoverEl) return;

    const handleToggle = (event: Event) => {
      const toggleEvent = event as ToggleEvent;
      const isOpen = toggleEvent.newState === 'open';
      setMenuOpen(isOpen);

      if (!isOpen) return;
      if (
        typeof CSS !== 'undefined' &&
        typeof CSS.supports === 'function' &&
        CSS.supports('position-area: block-end')
      ) {
        return;
      }

      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const popWidth = popoverEl.offsetWidth || 216;
      const popHeight = popoverEl.offsetHeight || 132;
      const pad = 8;

      const left = Math.max(
        pad,
        Math.min(window.innerWidth - popWidth - pad, rect.right - popWidth),
      );
      const fitsBelow = rect.bottom + 8 + popHeight <= window.innerHeight - pad;
      const top = fitsBelow
        ? rect.bottom + 8
        : Math.max(pad, rect.top - 8 - popHeight);

      popoverEl.style.left = `${left}px`;
      popoverEl.style.top = `${top}px`;
    };

    popoverEl.addEventListener('toggle', handleToggle);
    return () => {
      popoverEl.removeEventListener('toggle', handleToggle);
    };
  }, []);

  const hidePopover = () => {
    const popoverEl = popoverRef.current;
    if (popoverEl && typeof popoverEl.hidePopover === 'function') {
      try {
        popoverEl.hidePopover();
      } catch {
        // Already closed
      }
    }
  };

  const steps =
    mediaKind === 'video'
      ? [
          t('header.stepSettings'),
          t('header.stepPreview'),
          t('header.stepSave'),
        ]
      : [t('header.stepSettings'), t('header.stepPreviewSave')];

  const activeStepIndex =
    mediaKind === 'video'
      ? phase === 'configuring'
        ? 0
        : phase === 'exporting' || phase === 'done'
          ? 2
          : 1
      : phase === 'configuring'
        ? 0
        : 1;
  const allStepsDone = mediaKind === 'video' && phase === 'done';

  return (
    <header className="sticky top-0 z-30 border-b border-border-subtle bg-surface/90 backdrop-blur-md">
      <div
        className={
          phase === 'idle'
            ? 'mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6 sm:py-4'
            : 'mx-auto grid max-w-6xl grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2.5 px-4 py-3.5 sm:px-6 sm:py-4 md:grid-cols-[1fr_auto_1fr]'
        }
      >
        {/* Left zone: Brand mark + offline-only indicator */}
        <div
          className={`flex items-center gap-3 ${
            phase === 'idle' ? '' : 'justify-self-start'
          }`}
        >
          <RouteLink
            to="/"
            onNavigate={(path) => {
              if (hasActiveMedia) {
                onResetHome();
              }
              onNavigate(path);
            }}
            aria-label={t('header.homeAria')}
            className="group flex items-center gap-3 rounded-lg text-start transition-opacity hover:opacity-90"
          >
            <BrandMark className="size-10 shrink-0 sm:size-11" />
            <span className="text-xl font-bold tracking-tight text-primary sm:text-2xl">
              {BRAND.name}
            </span>
          </RouteLink>

          {!pwa.isOnline && (
            <span className="inline-flex items-center gap-1 rounded-full border border-status-warn/40 bg-status-warn-bg px-2 py-0.5 text-[11px] font-medium text-status-warn">
              <WifiOff className="size-3 shrink-0" aria-hidden="true" />
              <span>{t('header.offlineStatus')}</span>
            </span>
          )}
        </div>

        {/* Center zone: Step indicator while editing */}
        {phase !== 'idle' && (
          <ol
            aria-label={t('header.stepsAria')}
            className="order-3 col-span-2 flex items-center justify-center gap-1.5 border-t border-border-subtle/70 pt-2 text-xs md:order-none md:col-span-1 md:justify-self-center md:border-t-0 md:pt-0"
          >
            {steps.map((label, idx) => {
              const isDone = allStepsDone || idx < activeStepIndex;
              const isCurrent = !allStepsDone && idx === activeStepIndex;
              return (
                <li
                  key={label}
                  aria-current={isCurrent ? 'step' : undefined}
                  className="inline-flex items-center gap-1.5"
                >
                  {idx > 0 && (
                    <ChevronRight
                      className="size-3.5 shrink-0 text-muted/60"
                      aria-hidden="true"
                    />
                  )}
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 ${
                      isCurrent
                        ? 'bg-accent-soft/45 font-semibold text-primary'
                        : isDone
                          ? 'font-medium text-secondary'
                          : 'text-muted'
                    }`}
                  >
                    <span
                      className={`inline-flex size-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                        isDone
                          ? 'bg-status-ok text-white'
                          : isCurrent
                            ? 'bg-accent text-accent-contrast'
                            : 'bg-elevated text-muted'
                      }`}
                    >
                      {isDone ? (
                        <Check className="size-2.5" aria-hidden="true" />
                      ) : (
                        idx + 1
                      )}
                    </span>
                    <span className="whitespace-nowrap">{label}</span>
                  </span>
                </li>
              );
            })}
          </ol>
        )}

        {/* Right zone: Install/Update + Theme toggle + Utility overflow menu */}
        <div
          className={`flex items-center gap-2 ${
            phase === 'idle' ? '' : 'justify-self-end'
          }`}
        >
          {pwa.canInstall && (
            <button
              type="button"
              onClick={() => {
                void pwa.promptInstall();
              }}
              aria-label={t('header.installAria')}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-accent px-3.5 py-2 text-xs font-semibold text-accent-contrast transition-colors hover:bg-accent-hover"
            >
              <Download className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">{t('header.installButton')}</span>
            </button>
          )}

          {pwa.needRefresh && (
            <button
              type="button"
              onClick={() => {
                void pwa.updateServiceWorker(true);
              }}
              aria-label={t('header.updateAria')}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-status-warn/40 bg-status-warn-bg px-3.5 py-2 text-xs font-medium text-status-warn transition-colors hover:opacity-90"
            >
              <RefreshCw className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">{t('header.updateButton')}</span>
            </button>
          )}

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={themeActionLabel}
            className="inline-flex size-10 items-center justify-center rounded-lg border border-border-strong bg-elevated text-secondary transition-colors hover:border-accent hover:text-primary"
          >
            {resolvedTheme === 'dark' ? (
              <Sun className="size-4" aria-hidden="true" />
            ) : (
              <Moon className="size-4" aria-hidden="true" />
            )}
          </button>

          <button
            ref={triggerRef}
            type="button"
            popoverTarget={menuId}
            aria-label={t('header.moreMenuAria')}
            aria-expanded={menuOpen}
            className={`inline-flex size-10 items-center justify-center rounded-lg border transition-colors ${
              menuOpen
                ? 'border-accent bg-accent-soft/35 text-primary'
                : 'border-border-strong bg-elevated text-secondary hover:border-accent hover:text-primary'
            }`}
          >
            <MoreHorizontal className="size-4" aria-hidden="true" />
          </button>
          <div
            ref={popoverRef}
            id={menuId}
            popover="auto"
            className="blurrify-popover-menu rounded-xl shadow-xl"
          >
            <div className="flex flex-col gap-0.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  hidePopover();
                  onOpenModels();
                }}
                className="flex min-h-9 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start font-medium text-primary transition-colors hover:bg-elevated"
              >
                <Package className="size-4 shrink-0 text-accent" aria-hidden="true" />
                <span>{t('footer.modelsLink')}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  hidePopover();
                  onOpenCapabilities();
                }}
                className="flex min-h-9 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start font-medium text-primary transition-colors hover:bg-elevated"
              >
                <Cpu className="size-4 shrink-0 text-accent" aria-hidden="true" />
                <span>{t('footer.diagnosticsLink')}</span>
              </button>

              <hr aria-hidden="true" className="my-1 border-border-subtle" />

              <a
                href={BRAND.repoUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => hidePopover()}
                className="flex min-h-9 w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 font-medium text-secondary transition-colors hover:bg-elevated hover:text-primary"
              >
                <span>{t('footer.sourceLink')}</span>
                <ExternalLink className="size-3.5 shrink-0" aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
