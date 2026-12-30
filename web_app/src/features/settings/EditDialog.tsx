import type { FormEvent, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useErrorText } from '../../i18n/useErrorText';
import { isApiError } from '../../shared/api/errors';
import { describeError } from '../../shared/api/messages';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Dialog, DialogActions } from '../../shared/ui/Dialog';
import { useToast } from '../../shared/ui/Toast';

/** The last "saved" message, closed when something else is being saved: it does not belong beside a new error. */
let lastToast = 0;
export function useSavedToast() {
  const toast = useToast();
  return {
    saved: (message: string) => (lastToast = toast.show({ message, tone: 'success' })),
    saving: () => toast.dismiss(lastToast, 'cleared'),
  };
}

interface EditDialogProps {
  title: string;
  save: string;
  /** Something is different from what is saved. */
  changed: boolean;
  busy: boolean;
  /** What went wrong and belongs to no field. */
  error: unknown;
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
}

/** The frame of the dialogs that change one thing. While it saves it cannot be closed; an error leaves all as it was typed. */
export function EditDialog({ title, save, changed, busy, error, onSubmit, onClose, children }: EditDialogProps) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!busy && changed) onSubmit();
  };
  return (
    <Dialog title={title} onClose={onClose} busy={busy}>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        {children}
        {!!error && !busy && <Banner tone="error">{errorText(isApiError(error) ? describeError(error) : { key: 'errors.unknown' })}</Banner>}
        <DialogActions>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" loading={busy} disabled={!changed}>
            {save}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
