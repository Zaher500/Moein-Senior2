import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useToast, whenToastFits } from '../../shared/ui/Toast';
import { useCurrentUser } from '../auth/guards';
import { subscribeWaiting } from './deviceStorage';
import { watchQuizzes, type QuizNews } from './watchQuizzes';

/** Long enough to be noticed by someone who is reading. */
const TOAST_MS = 15_000;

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
    const stops: Array<() => void> = [];
    const watch = watchQuizzes(user.user_id, queryClient, (news) => stops.push(whenToastFits(() => tell(news))));
    const stopListening = subscribeWaiting(watch.changed);
    return () => {
      stopListening();
      watch.stop();
      stops.forEach((stop) => stop());
    };
  }, [queryClient, user.user_id]);
  return null;
}
