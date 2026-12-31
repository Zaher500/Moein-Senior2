import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { isApiError } from '../../shared/api/errors';
import { ConfirmDeleteDialog } from '../../shared/ui/ConfirmDeleteDialog';
import { useToast } from '../../shared/ui/Toast';
import { useRefreshCourses } from './courseApi';
import { isRefused, useProblemText } from './parts';

const isGone = (error: unknown) => isApiError(error) && error.status === 404;

/**
 * For what the student's dialogs send. A refusal closes the dialog, because its button is not shown any more (useCan):
 * so it is said in a toast. What somebody else deleted meanwhile leaves the page.
 */
export function useSaying() {
  const toast = useToast();
  const problem = useProblemText();
  const refresh = useRefreshCourses();
  return <A extends unknown[], T>(send: (...args: A) => Promise<T>) =>
    async (...args: A): Promise<T> => {
      try {
        return await send(...args);
      } catch (error) {
        if (isRefused(error)) toast.show({ tone: 'error', message: problem(error) });
        else if (isGone(error)) void refresh.all();
        throw error;
      }
    };
}

interface DeleteQuestionProps {
  name: string;
  /** What goes with it. */
  body: string;
  send: () => Promise<unknown>;
  onDeleted: () => void;
  onClose: () => void;
}

/** Deletes for good, so it waits for the server and there is no Undo. */
export function DeleteQuestion({ name, body, send, onDeleted, onClose }: DeleteQuestionProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const problem = useProblemText();
  const refresh = useRefreshCourses();
  const remove = useMutation({
    networkMode: 'always',
    mutationFn: send,
    onSuccess: onDeleted,
    onError: (error) => {
      // Without an answer it may be deleted.
      if (!isApiError(error) || (error.status !== 503 && !isRefused(error))) void refresh.all();
      if (!isRefused(error) && !isGone(error)) return; // said in the question
      onClose();
      toast.show({ tone: 'error', message: problem(error) });
    },
  });
  const { error } = remove;
  return (
    <ConfirmDeleteDialog
      name={name}
      body={body}
      busy={remove.isPending}
      error={error && !remove.isPending ? (isApiError(error) && error.status === 503 ? t('errors.deleteSearchUnavailable') : problem(error)) : null}
      onConfirm={() => remove.mutate()}
      onClose={onClose}
    />
  );
}
