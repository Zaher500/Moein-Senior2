import { useTranslation } from 'react-i18next';
import { ConfirmDialog } from './ConfirmDialog';

interface ConfirmDeleteDialogProps {
  /** The name of what will be deleted, as the student knows it. */
  name: string;
  /** What will be lost, in one short sentence. Say only what the backend really deletes. */
  body: string;
  onConfirm: () => void;
  onClose: () => void;
  /** The delete is running (dialogs that wait for the server, like a course delete). */
  busy?: boolean;
  /** Why the last attempt failed; the confirm button becomes "Try again". */
  error?: string | null;
}

/**
 * Every delete in the app asks here first (README, "Deleting"): the item's name, what will be
 * lost, and "Delete" / "Cancel" with Cancel focused (the safe choice). Render only while open.
 */
export function ConfirmDeleteDialog({ name, body, onConfirm, onClose, busy, error }: ConfirmDeleteDialogProps) {
  const { t } = useTranslation();
  return (
    <ConfirmDialog
      title={t('common.deleteTitle', { name })}
      confirmLabel={t('common.delete')}
      onConfirm={onConfirm}
      onClose={onClose}
      busy={busy}
      error={error}
      tone="danger"
    >
      <p>{body}</p>
    </ConfirmDialog>
  );
}
