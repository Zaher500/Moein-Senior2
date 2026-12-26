import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useToast } from '../../shared/ui/Toast';
import { useCurrentUser } from '../auth/guards';
import { subscribeWaiting } from './deviceStorage';
import { watchQuizzes, type QuizNews } from './watchQuizzes';

/** Long enough to be noticed by someone who is reading. */
const TOAST_MS = 15_000;

/** Not over an open dialog (it would be behind it), and on phones, which show one toast, not in the place of an Undo. */
const canTell = () =>
  !document.querySelector('dialog:modal') && !(window.matchMedia?.('(width < 40rem)').matches && document.querySelector('.toast-countdown, [data-testid="toast-seconds"]'));

/** In the shell while a quiz is being prepared: says once when it is ready, or could not be made. */
export function QuizWatch() {
  const { t } = useTranslation();
  const { user } = useCurrentUser();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const tell = useEffectEvent(({ quizId, title, status }: QuizNews) => {
    const ready = status === 'READY';
    toast.show({
      tone: ready ? 'success' : 'info',
      message: t(ready ? 'quiz.watch.ready' : 'quiz.watch.failed', { title }),
      durationMs: TOAST_MS,
      action: { label: t(ready ? 'quiz.watch.open' : 'quiz.watch.show'), icon: 'quiz', onClick: () => void navigate(`/quizzes/${quizId}`) },
    });
  });
  useEffect(() => {
    const timers = new Set<ReturnType<typeof setInterval>>();
    const watch = watchQuizzes(user.user_id, queryClient, (news) => {
      if (canTell()) return tell(news);
      const timer = setInterval(() => {
        if (!canTell()) return;
        clearInterval(timer);
        timers.delete(timer);
        tell(news);
      }, 1000);
      timers.add(timer);
    });
    const stopListening = subscribeWaiting(watch.changed);
    return () => {
      stopListening();
      watch.stop();
      timers.forEach(clearInterval);
    };
  }, [queryClient, user.user_id]);
  return null;
}
