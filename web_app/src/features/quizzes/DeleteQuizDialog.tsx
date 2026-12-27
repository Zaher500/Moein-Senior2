import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useUndoDelete } from '../../shared/undo/useUndoDelete';
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog';
import { useCurrentUser } from '../auth/guards';
import { forgetQuiz, quizDeletes, type PendingQuizDelete } from './quizDeletes';

/**
 * Asks before a quiz is deleted, then offers Undo for 10 s (useUndoDelete). The title says "the quiz":
 * a quiz often has the name of its lecture, which stays. `onStarted`: the row is gone.
 */
export function DeleteQuizDialog({ quiz, onClose, onStarted }: { quiz: PendingQuizDelete; onClose: () => void; onStarted?: () => void }) {
  const { t } = useTranslation();
  const { user } = useCurrentUser();
  const queryClient = useQueryClient();
  const start = useUndoDelete(quizDeletes);
  const { quizId, name } = quiz;
  const confirm = () => {
    onClose();
    start(quiz, {
      texts: { pending: t('quiz.delete.pending', { name }), done: t('quiz.delete.done', { name }), failed: t('quiz.delete.failed', { name }) },
      onDone: () => forgetQuiz(queryClient, user.user_id, quizId),
      onUndone: () => requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-quiz-link="${quizId}"]`)?.focus()),
    });
    onStarted?.();
  };
  return (
    <ConfirmDialog title={t('quiz.delete.title', { name })} confirmLabel={t('common.delete')} onConfirm={confirm} onClose={onClose}>
      <p>{t('quiz.delete.body')}</p>
    </ConfirmDialog>
  );
}
