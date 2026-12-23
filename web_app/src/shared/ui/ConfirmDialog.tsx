import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Banner } from './Banner';
import { Button } from './Button';
import { Dialog, DialogActions } from './Dialog';

interface ConfirmDialogProps {
  title: string;
  /** What will happen, in one or two sentences. */
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
  /** The confirmed action is running: the dialog stays open and cannot be dismissed. */
  busy?: boolean;
  /** Why the last attempt failed. Shown inside the dialog; the confirm button becomes "Try again". */
  error?: string | null;
  tone?: 'danger' | 'primary';
}

/** Asks before an action that cannot be undone. Focus starts on Cancel, the safe choice. */
export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  onConfirm,
  onClose,
  busy = false,
  error,
  tone = 'danger',
}: ConfirmDialogProps) {
  const { t } = useTranslation();
  const bodyId = useId();
  return (
    <Dialog title={title} onClose={onClose} busy={busy} alert describedBy={bodyId}>
      <div id={bodyId} className="text-body-md text-on-surface-variant">
        {children}
      </div>
      {error && <Banner tone="error">{error}</Banner>}
      <DialogActions>
        <Button variant="secondary" onClick={onClose} disabled={busy} data-autofocus>
          {t('common.cancel')}
        </Button>
        <Button variant={tone} onClick={onConfirm} loading={busy}>
          {error ? t('common.retry') : confirmLabel}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
