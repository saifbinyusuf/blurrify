import { useEffect, useId, useRef, type MouseEvent } from 'react';
import { X } from 'lucide-react';
import { MODEL_LIST, formatBytes } from '../config/models';
import { useI18n } from '../i18n';

interface ModelRegistryDialogProps {
  open: boolean;
  onClose: () => void;
}

export function ModelRegistryDialog({
  open,
  onClose,
}: ModelRegistryDialogProps) {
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

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={handleBackdropClick}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="w-[min(48rem,calc(100vw-2rem))] rounded-2xl p-0 shadow-2xl"
    >
      <div className="flex max-h-[85vh] flex-col">
        <div className="flex items-start justify-between gap-4 border-b border-border-subtle px-5 py-4">
          <div>
            <h2 id={titleId} className="text-lg font-semibold text-primary">
              {t('modelsDialog.title')}
            </h2>
            <p className="mt-1 text-xs text-secondary">
              {t('modelsDialog.subtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('modelsDialog.closeButton')}
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-border-strong bg-elevated text-secondary hover:text-primary"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto px-5 py-4">
          <div className="overflow-x-auto rounded-xl border border-border-subtle">
            <table className="w-full border-collapse text-start text-xs">
              <thead className="bg-elevated text-secondary">
                <tr>
                  <th scope="col" className="px-3 py-2.5 text-start font-semibold">
                    {t('modelsDialog.colModel')}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-start font-semibold">
                    {t('modelsDialog.colRole')}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-start font-semibold">
                    {t('modelsDialog.colInput')}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-start font-semibold">
                    {t('modelsDialog.colSize')}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-start font-semibold">
                    {t('modelsDialog.colLicense')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle bg-surface">
                {MODEL_LIST.map((model) => (
                  <tr key={model.id}>
                    <td className="px-3 py-2.5 align-top">
                      <p className="font-semibold text-primary">{model.name}</p>
                      <p className="mt-0.5 text-[11px] text-muted">
                        {model.notes}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 align-top text-secondary">
                      {model.role}
                    </td>
                    <td className="px-3 py-2.5 align-top whitespace-nowrap text-muted">
                      <code>{model.inputShape}</code>
                    </td>
                    <td className="px-3 py-2.5 align-top whitespace-nowrap font-medium text-primary">
                      {formatBytes(model.approxBytes)}
                    </td>
                    <td className="px-3 py-2.5 align-top whitespace-nowrap">
                      <span
                        className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                          model.license === 'AGPL-3.0'
                            ? 'bg-status-warn-bg text-status-warn'
                            : 'bg-status-ok-bg text-status-ok'
                        }`}
                      >
                        {model.license}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="rounded-xl border border-border-subtle bg-elevated px-3.5 py-2.5 text-xs text-secondary">
            {t('modelsDialog.phase2Note')}
          </p>
        </div>

        <div className="flex justify-end border-t border-border-subtle px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-border-strong bg-elevated px-4 py-2 text-xs font-semibold text-primary hover:border-accent"
          >
            {t('modelsDialog.closeButton')}
          </button>
        </div>
      </div>
    </dialog>
  );
}
