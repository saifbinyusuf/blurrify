import { AlertTriangle, Info } from 'lucide-react';
import { useI18n } from '../i18n';
import type { BrowserCapabilities } from '../types/pipeline';

interface CompatibilityBannerProps {
  capabilities: BrowserCapabilities | null;
}

export function CompatibilityBanner({ capabilities }: CompatibilityBannerProps) {
  const { t } = useI18n();

  if (!capabilities) return null;

  const showVideoWarning = !capabilities.videoSupported;
  const showSingleThreadNotice =
    capabilities.videoSupported && capabilities.recommendedBackend === 'wasm_st';

  if (!showVideoWarning && !showSingleThreadNotice) {
    return null;
  }

  return (
    <div className="space-y-3">
      {showVideoWarning && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-status-warn/40 bg-status-warn-bg px-4 py-3 text-sm text-primary"
        >
          <AlertTriangle
            className="mt-0.5 size-5 shrink-0 text-status-warn"
            aria-hidden="true"
          />
          <div>
            <p className="font-semibold text-status-warn">
              {t('compatibility.videoUnsupportedTitle')}
            </p>
            <p className="mt-0.5 text-secondary">
              {t('compatibility.videoUnsupportedBody')}
            </p>
          </div>
        </div>
      )}

      {showSingleThreadNotice && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-border-strong bg-elevated px-4 py-3 text-sm text-secondary"
        >
          <Info
            className="mt-0.5 size-5 shrink-0 text-accent"
            aria-hidden="true"
          />
          <div>
            <p className="font-semibold text-primary">
              {t('compatibility.singleThreadTitle')}
            </p>
            <p className="mt-0.5">{t('compatibility.singleThreadBody')}</p>
          </div>
        </div>
      )}
    </div>
  );
}
