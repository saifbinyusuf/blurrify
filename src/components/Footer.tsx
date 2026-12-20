import { Cpu, ExternalLink, Package, ShieldCheck } from 'lucide-react';
import { BRAND } from '../config/brand';
import { useI18n } from '../i18n';
import { getGuideRoutes, getToolRoutes } from '../seo/routes';
import { BrandMark } from './BrandMark';
import { RouteLink } from './RouteLink';

interface FooterProps {
  compact: boolean;
  onNavigate: (path: string) => void;
  onOpenModels: () => void;
  onOpenCapabilities: () => void;
}

function GitHubIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 .5C5.648.5.5 5.648.5 12c0 5.084 3.292 9.397 7.865 10.917.575.106.785-.25.785-.556 0-.274-.01-1-.015-1.963-3.199.695-3.874-1.542-3.874-1.542-.523-1.328-1.277-1.682-1.277-1.682-1.044-.713.079-.699.079-.699 1.154.081 1.761 1.185 1.761 1.185 1.026 1.758 2.692 1.25 3.347.956.104-.743.402-1.25.731-1.538-2.554-.29-5.239-1.277-5.239-5.683 0-1.255.448-2.281 1.183-3.085-.118-.29-.513-1.459.113-3.042 0 0 .965-.309 3.162 1.179a11.01 11.01 0 0 1 2.878-.387c.976.005 1.96.132 2.878.387 2.196-1.488 3.159-1.179 3.159-1.179.628 1.583.233 2.752.115 3.042.736.804 1.182 1.83 1.182 3.085 0 4.417-2.689 5.39-5.252 5.674.413.356.781 1.059.781 2.134 0 1.54-.014 2.782-.014 3.16 0 .309.208.668.791.555C20.211 21.393 23.5 17.082 23.5 12 23.5 5.648 18.352.5 12 .5Z" />
    </svg>
  );
}

export function Footer({
  compact,
  onNavigate,
  onOpenModels,
  onOpenCapabilities,
}: FooterProps) {
  const { t } = useI18n();

  if (compact) {
    return (
      <footer className="border-t border-border-subtle bg-surface/40">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-4 py-3 text-xs text-muted sm:px-6">
          <p className="inline-flex items-center gap-1.5">
            <ShieldCheck className="size-3.5 shrink-0 text-status-ok" aria-hidden="true" />
            <span>{t('footer.compactPrivacy')}</span>
          </p>

          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
            <button
              type="button"
              onClick={onOpenModels}
              className="group inline-flex items-center gap-1.5 font-medium text-secondary transition-colors hover:text-accent"
            >
              <Package
                className="size-3.5 shrink-0 text-muted transition-colors group-hover:text-accent"
                aria-hidden="true"
              />
              <span>{t('footer.modelsShort')}</span>
            </button>
            <button
              type="button"
              onClick={onOpenCapabilities}
              className="group inline-flex items-center gap-1.5 font-medium text-secondary transition-colors hover:text-accent"
            >
              <Cpu
                className="size-3.5 shrink-0 text-muted transition-colors group-hover:text-accent"
                aria-hidden="true"
              />
              <span>{t('footer.diagnosticsShort')}</span>
            </button>
            <span aria-hidden="true" className="text-border-strong">
              ·
            </span>
            <span className="tabular-nums">
              {BRAND.displayName} · v{BRAND.version}
            </span>
          </div>
        </div>
      </footer>
    );
  }

  return (
    <footer className="border-t border-border-subtle bg-surface/50">
      <div className="mx-auto max-w-6xl px-4 py-8 text-xs text-muted sm:px-6 sm:py-10">
        <div className="grid grid-cols-1 gap-8 md:grid-cols-12 md:gap-10">
          {/* Brand anchor */}
          <div className="space-y-3 md:col-span-4">
            <RouteLink
              to="/"
              onNavigate={onNavigate}
              className="inline-flex items-center gap-2.5 font-bold text-primary transition-opacity hover:opacity-85"
            >
              <BrandMark className="size-7 shrink-0" />
              <span className="text-base font-bold tracking-tight">
                {BRAND.displayName}
              </span>
            </RouteLink>
            <p className="max-w-xs text-xs leading-relaxed text-secondary">
              {t('footer.privacy')}
            </p>
            <p className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-elevated/80 px-2.5 py-1 text-[11px] font-medium text-secondary">
              <ShieldCheck
                className="size-3.5 shrink-0 text-status-ok"
                aria-hidden="true"
              />
              <span>{t('footer.localPill')}</span>
            </p>
          </div>

          {/* Equal-prominence vertical link columns */}
          <div className="grid grid-cols-2 gap-x-6 gap-y-8 sm:grid-cols-3 md:col-span-8">
            <div className="space-y-3">
              <p className="text-[11px] font-semibold tracking-wider text-primary uppercase">
                {t('footer.toolsLabel')}
              </p>
              <ul className="space-y-2.5">
                {getToolRoutes().map((tool) => (
                  <li key={tool.path}>
                    <RouteLink
                      to={tool.path}
                      onNavigate={onNavigate}
                      className="text-[13px] text-secondary transition-colors hover:text-accent"
                    >
                      {tool.breadcrumbLabel}
                    </RouteLink>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-3">
              <p className="text-[11px] font-semibold tracking-wider text-primary uppercase">
                {t('footer.guidesLabel')}
              </p>
              <ul className="space-y-2.5">
                {getGuideRoutes().map((guide) => (
                  <li key={guide.path}>
                    <RouteLink
                      to={guide.path}
                      onNavigate={onNavigate}
                      className="text-[13px] text-secondary transition-colors hover:text-accent"
                    >
                      {guide.breadcrumbLabel}
                    </RouteLink>
                  </li>
                ))}
              </ul>
            </div>

            <div className="col-span-2 space-y-3 sm:col-span-1">
              <p className="text-[11px] font-semibold tracking-wider text-primary uppercase">
                {t('footer.resourcesLabel')}
              </p>
              <ul className="space-y-2.5">
                <li>
                  <button
                    type="button"
                    onClick={onOpenModels}
                    className="group inline-flex items-center gap-2.5 text-start text-[13px] font-medium text-secondary transition-colors hover:text-accent"
                  >
                    <Package
                      className="size-4 shrink-0 text-muted transition-colors group-hover:text-accent"
                      aria-hidden="true"
                    />
                    <span>{t('footer.modelsLink')}</span>
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={onOpenCapabilities}
                    className="group inline-flex items-center gap-2.5 text-start text-[13px] font-medium text-secondary transition-colors hover:text-accent"
                  >
                    <Cpu
                      className="size-4 shrink-0 text-muted transition-colors group-hover:text-accent"
                      aria-hidden="true"
                    />
                    <span>{t('footer.diagnosticsLink')}</span>
                  </button>
                </li>
                <li>
                  <a
                    href={BRAND.repoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group inline-flex items-center gap-2.5 text-[13px] font-medium text-secondary transition-colors hover:text-accent"
                  >
                    <GitHubIcon className="size-4 shrink-0 text-muted transition-colors group-hover:text-accent" />
                    <span>{t('footer.sourceLink')}</span>
                    <ExternalLink
                      className="size-3 shrink-0 opacity-60"
                      aria-hidden="true"
                    />
                  </a>
                </li>
              </ul>
            </div>
          </div>
        </div>

        <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle/70 pt-5 text-xs text-muted">
          <span>{t('footer.subfooterNote')}</span>
          <span className="tabular-nums">
            {BRAND.displayName} · v{BRAND.version}
          </span>
        </div>
      </div>
    </footer>
  );
}
