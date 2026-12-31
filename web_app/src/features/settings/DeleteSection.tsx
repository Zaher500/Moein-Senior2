import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useErrorText } from '../../i18n/useErrorText';
import { describeError } from '../../shared/api/messages';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Dialog, DialogActions } from '../../shared/ui/Dialog';
import { Fold } from '../../shared/ui/Fold';
import { useCurrentUser } from '../auth/guards';
import { deleteWithProof, holds, whetherDeleted, WrongPassword, type Proof } from './account';
import { CurrentPassword, ForManager, type PasswordProblem } from './CurrentPassword';
import { useSavedToast } from './EditDialog';
import { LoneRow } from './Section';

const ID = 'settings-delete';

export function DeleteSection() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  // Also after the dialog was closed: opened again, it still has to be found out.
  const [unknown, setUnknown] = useState(false);
  return (
    <>
      <LoneRow id={ID} label={t('settings.delete.title')} action={t('settings.delete.open')} onAction={() => setOpen(true)} danger />
      {open && <DeleteDialog unknown={unknown} setUnknown={setUnknown} onClose={() => setOpen(false)} />}
    </>
  );
}

function DeleteDialog({ unknown, setUnknown, onClose }: { unknown: boolean; setUnknown: (unknown: boolean) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const toast = useSavedToast();
  const { user } = useCurrentUser();
  const textId = useId();
  const [proof, setProof] = useState<Proof>('');
  const [problem, setProblem] = useState<PasswordProblem | null>(null);
  /** The delete is on its way, or we are looking whether it was done: the same to the student. */
  const [deleting, setDeleting] = useState(false);

  /** At once, and not only when the button is drawn again: a second press sends nothing. */
  const running = useRef(false);
  // Deleted: the session ends, and this page with it.
  const remove = useMutation({
    networkMode: 'always',
    gcTime: 0,
    mutationFn: () => (unknown ? whetherDeleted() : deleteWithProof(queryClient, proof, () => setDeleting(true))),
    onSuccess: (result) => setUnknown(result === 'unknown'),
    onError: (error) => {
      if (!(error instanceof WrongPassword)) return;
      setProblem('wrong');
      document.getElementById(`${ID}-current`)?.focus();
    },
    onSettled: () => {
      running.current = false;
      setDeleting(false);
    },
  });
  const busy = remove.isPending;

  // The password field, or the button, had the focus and went away while it ran.
  const submit = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!busy && document.activeElement === document.body) submit.current?.focus();
  }, [busy]);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (running.current) return;
    if (unknown) setDeleting(true);
    else if (!holds(proof)) {
      setProblem('required');
      document.getElementById(`${ID}-current`)?.focus();
      return;
    }
    running.current = true;
    toast.saving();
    remove.mutate();
  };

  const failed =
    remove.data === 'kept' ? t('settings.delete.kept') : remove.error && !(remove.error instanceof WrongPassword) ? errorText(describeError(remove.error)) : null;

  return (
    <Dialog title={t('settings.delete.title')} onClose={onClose} busy={busy} alert describedBy={textId}>
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        <p id={textId} aria-live="polite" className="text-body-md text-on-surface-variant">
          {t(unknown ? 'settings.delete.unknown' : 'settings.delete.text')}
        </p>
        {/* It folds, so the dialog does not jump to its new size. Folded it takes no room, nor the space before it. */}
        <Fold open={!unknown} className="-mx-1 -mt-4">
          <div className="px-1 pt-4 pb-1">
            <ForManager username={user.username} />
            <CurrentPassword
              id={`${ID}-current`}
              label={t('settings.delete.password')}
              value={proof}
              onChange={(value) => {
                setProof(value);
                setProblem(null);
              }}
              problem={problem}
              disabled={unknown}
              readOnly={busy}
              autofocus={!unknown}
            />
          </div>
        </Fold>
        {!unknown && failed && !busy && <Banner tone="error">{failed}</Banner>}
        <Fold open={deleting} className="-mt-4">
          <p role="status" className="pt-4 text-body-md text-on-surface">
            {deleting && t('settings.delete.deleting')}
          </p>
        </Fold>
        <DialogActions>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t(unknown ? 'common.close' : 'common.cancel')}
          </Button>
          <Button ref={submit} type="submit" variant={unknown ? 'primary' : 'danger'} loading={busy}>
            {t(unknown ? 'settings.delete.again' : 'settings.delete.confirm')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
