import { useEffect, useId, useRef } from 'react';
import { AlertTriangle } from 'lucide-react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const titleId = useId();
  const descId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.returnValue = '';
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const handleClose = () => {
    const dialog = dialogRef.current;
    const result = dialog?.returnValue ?? '';
    if (dialog) {
      dialog.returnValue = '';
    }
    if (result === 'confirm') {
      onConfirm();
    } else {
      onCancel();
    }
  };

  if (!open) {
    return null;
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descId}
      onClose={handleClose}
      {...({ closedby: 'closerequest' } as Record<string, string>)}
      className="w-[min(26rem,calc(100vw-2rem))] rounded-2xl p-0 shadow-2xl"
    >
      <form method="dialog" className="space-y-5 p-5 text-start">
        <div className="flex items-start gap-3">
          <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-status-warn-bg text-status-warn">
            <AlertTriangle className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <h1 id={titleId} className="text-base font-bold text-primary">
              {title}
            </h1>
            <p id={descId} className="text-sm leading-relaxed text-secondary">
              {message}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5">
          <button
            type="submit"
            value="cancel"
            autoFocus
            className="inline-flex min-h-10 items-center justify-center rounded-xl border border-border-strong bg-elevated px-4 py-2 text-xs font-semibold text-primary transition-colors hover:border-accent"
          >
            {cancelLabel}
          </button>
          <button
            type="submit"
            value="confirm"
            className="inline-flex min-h-10 items-center justify-center rounded-xl bg-status-danger px-4 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90"
          >
            {confirmLabel}
          </button>
        </div>
      </form>
    </dialog>
  );
}
