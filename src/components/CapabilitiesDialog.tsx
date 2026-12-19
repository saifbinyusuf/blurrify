import { useEffect, useId, useRef, type MouseEvent } from 'react';
import { CheckCircle2, X, XCircle } from 'lucide-react';
import { useI18n } from '../i18n';
import type { BrowserCapabilities, PwaState } from '../types/pipeline';

interface CapabilitiesDialogProps {
  open: boolean;
  onClose: () => void;
  capabilities: BrowserCapabilities | null;
  pwa: PwaState;
}

function StatusPill({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${
        ok
          ? 'bg-status-ok-bg text-status-ok'
          : 'bg-elevated text-muted'
      }`}
    >
      {ok ? (
        <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
      ) : (
        <XCircle className="size-3.5 shrink-0" aria-hidden="true" />
      )}
      <span>{label}</span>
    </span>
  );
}

export function CapabilitiesDialog({
  open,
  onClose,
  capabilities,
  pwa,
}: CapabilitiesDialogProps) {
  const { t } = useI18n();
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const handleBackdropClick = (e: MouseEvent<HTMLDialogElement>) => {
    if (e.target === dialogRef.current) {
      onClose();
    }
  };

  if (!open) {
    return null;
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={handleBackdropClick}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="w-[min(44rem,calc(100vw-2rem))] rounded-2xl p-0 shadow-2xl"
    >
      <div className="flex max-h-[85vh] flex-col">
        <div className="flex items-start justify-between gap-4 border-b border-border-subtle px-5 py-4">
          <div>
            <h2 id={titleId} className="text-lg font-semibold text-primary">
              {t('capabilitiesDialog.title')}
            </h2>
            <p className="mt-1 text-xs text-secondary">
              {t('capabilitiesDialog.subtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('capabilitiesDialog.closeButton')}
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-border-strong bg-elevated text-secondary hover:text-primary"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-5 overflow-y-auto px-5 py-4">
          {capabilities && (
            <>
              <div className="rounded-xl border border-accent/40 bg-accent-soft/25 px-4 py-3">
                <p className="text-xs font-medium text-secondary">
                  {t('capabilitiesDialog.recommendedBackend')}
                </p>
                <p className="mt-0.5 text-sm font-semibold text-primary">
                  {t(
                    `capabilitiesDialog.backendLabels.${capabilities.recommendedBackend}`,
                  )}
                </p>
              </div>

              <dl className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="flex items-center justify-between gap-3 rounded-xl border border-border-subtle bg-elevated px-3.5 py-2.5">
                  <dt className="text-xs font-medium text-secondary">
                    {t('capabilitiesDialog.webgpu')}
                    {capabilities.webgpuAdapterInfo ? (
                      <span className="mt-0.5 block text-[11px] text-muted">
                        {capabilities.webgpuAdapterInfo}
                      </span>
                    ) : null}
                  </dt>
                  <dd>
                    <StatusPill
                      ok={capabilities.webgpu}
                      label={
                        capabilities.webgpu
                          ? t('capabilitiesDialog.statusAvailable')
                          : t('capabilitiesDialog.statusUnavailable')
                      }
                    />
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-xl border border-border-subtle bg-elevated px-3.5 py-2.5">
                  <dt className="text-xs font-medium text-secondary">
                    {t('capabilitiesDialog.crossOriginIsolation')}
                  </dt>
                  <dd>
                    <StatusPill
                      ok={capabilities.crossOriginIsolated}
                      label={
                        capabilities.crossOriginIsolated
                          ? t('capabilitiesDialog.statusEnabled')
                          : t('capabilitiesDialog.statusDisabled')
                      }
                    />
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-xl border border-border-subtle bg-elevated px-3.5 py-2.5">
                  <dt className="text-xs font-medium text-secondary">
                    {t('capabilitiesDialog.sharedArrayBuffer')}
                  </dt>
                  <dd>
                    <StatusPill
                      ok={capabilities.sharedArrayBuffer}
                      label={
                        capabilities.sharedArrayBuffer
                          ? t('capabilitiesDialog.statusAvailable')
                          : t('capabilitiesDialog.statusUnavailable')
                      }
                    />
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-xl border border-border-subtle bg-elevated px-3.5 py-2.5">
                  <dt className="text-xs font-medium text-secondary">
                    {t('capabilitiesDialog.wasmSimd')}
                  </dt>
                  <dd>
                    <StatusPill
                      ok={capabilities.wasmSimd}
                      label={
                        capabilities.wasmSimd
                          ? t('capabilitiesDialog.statusSupported')
                          : t('capabilitiesDialog.statusUnavailable')
                      }
                    />
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-xl border border-border-subtle bg-elevated px-3.5 py-2.5">
                  <dt className="text-xs font-medium text-secondary">
                    {t('capabilitiesDialog.webcodecsDecode')}
                  </dt>
                  <dd>
                    <StatusPill
                      ok={capabilities.videoDecoder}
                      label={
                        capabilities.videoDecoder
                          ? t('capabilitiesDialog.statusSupported')
                          : t('capabilitiesDialog.statusUnavailable')
                      }
                    />
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-xl border border-border-subtle bg-elevated px-3.5 py-2.5">
                  <dt className="text-xs font-medium text-secondary">
                    {t('capabilitiesDialog.webcodecsEncode')}
                  </dt>
                  <dd>
                    <StatusPill
                      ok={
                        capabilities.videoEncoder &&
                        capabilities.selectedVideoCodec !== null
                      }
                      label={
                        capabilities.videoEncoder &&
                        capabilities.selectedVideoCodec
                          ? t('capabilitiesDialog.statusSupported')
                          : t('capabilitiesDialog.statusUnavailable')
                      }
                    />
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-xl border border-border-subtle bg-elevated px-3.5 py-2.5">
                  <dt className="text-xs font-medium text-secondary">
                    {t('capabilitiesDialog.offscreenWebgl')}
                  </dt>
                  <dd>
                    <StatusPill
                      ok={capabilities.offscreenCanvas && capabilities.webgl2}
                      label={
                        capabilities.offscreenCanvas && capabilities.webgl2
                          ? t('capabilitiesDialog.statusSupported')
                          : t('capabilitiesDialog.statusUnavailable')
                      }
                    />
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-xl border border-border-subtle bg-elevated px-3.5 py-2.5">
                  <dt className="text-xs font-medium text-secondary">
                    {t('capabilitiesDialog.rvfc')}
                  </dt>
                  <dd>
                    <StatusPill
                      ok={capabilities.requestVideoFrameCallback}
                      label={
                        capabilities.requestVideoFrameCallback
                          ? t('capabilitiesDialog.statusSupported')
                          : t('capabilitiesDialog.statusUnavailable')
                      }
                    />
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-xl border border-border-subtle bg-elevated px-3.5 py-2.5">
                  <dt className="text-xs font-medium text-secondary">
                    {t('capabilitiesDialog.fileSystemAccess')}
                  </dt>
                  <dd>
                    <StatusPill
                      ok={capabilities.fileSystemAccess}
                      label={
                        capabilities.fileSystemAccess
                          ? t('capabilitiesDialog.statusAvailable')
                          : t('capabilitiesDialog.statusUnavailable')
                      }
                    />
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-xl border border-border-subtle bg-elevated px-3.5 py-2.5">
                  <dt className="text-xs font-medium text-secondary">
                    {t('capabilitiesDialog.pwaStorage')}
                  </dt>
                  <dd>
                    <StatusPill
                      ok={
                        capabilities.cacheApi &&
                        capabilities.serviceWorkerApi &&
                        pwa.swRegistered
                      }
                      label={
                        pwa.swRegistered
                          ? t('capabilitiesDialog.statusEnabled')
                          : capabilities.cacheApi &&
                              capabilities.serviceWorkerApi
                            ? t('capabilitiesDialog.statusAvailable')
                            : t('capabilitiesDialog.statusUnavailable')
                      }
                    />
                  </dd>
                </div>
              </dl>

              <div className="space-y-2">
                <h3 className="text-xs font-semibold tracking-wide text-secondary uppercase">
                  {t('capabilitiesDialog.codecLadderTitle')}
                </h3>
                <ul className="space-y-1.5">
                  {capabilities.probedCodecs.map((item) => {
                    const isSelected =
                      capabilities.selectedVideoCodec?.codec ===
                      item.candidate.codec;
                    return (
                      <li
                        key={item.candidate.codec}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-elevated px-3 py-2 text-xs"
                      >
                        <div>
                          <span className="font-medium text-primary">
                            {item.candidate.label}
                          </span>
                          <code className="ms-2 rounded bg-canvas px-1.5 py-0.5 text-[11px] text-muted">
                            {item.candidate.codec}
                          </code>
                        </div>
                        <div className="flex items-center gap-2">
                          {isSelected && (
                            <span className="rounded-full bg-accent px-2 py-0.5 text-[11px] font-semibold text-accent-contrast">
                              {t('capabilitiesDialog.selectedCodecBadge')}
                            </span>
                          )}
                          <StatusPill
                            ok={item.supported}
                            label={
                              item.supported
                                ? t('capabilitiesDialog.statusSupported')
                                : t('capabilitiesDialog.statusUnavailable')
                            }
                          />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>

              <p className="text-xs text-muted">
                {t('capabilitiesDialog.deviceProfile')}:{' '}
                {capabilities.hardwareConcurrency !== null
                  ? `${capabilities.hardwareConcurrency} CPU threads`
                  : 'CPU threads unknown'}
                {capabilities.deviceMemoryGb !== null
                  ? ` · ~${capabilities.deviceMemoryGb} GB RAM`
                  : ''}
              </p>
            </>
          )}
        </div>

        <div className="flex justify-end border-t border-border-subtle px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-border-strong bg-elevated px-4 py-2 text-xs font-semibold text-primary hover:border-accent"
          >
            {t('capabilitiesDialog.closeButton')}
          </button>
        </div>
      </div>
    </dialog>
  );
}
