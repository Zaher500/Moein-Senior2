import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '../../shared/api/queryClient';
import { useCurrentUser } from '../auth/guards';
import { getQuiz, listInProgress } from './api';
import { readAttemptResult, readKeptResult } from './attemptResult';

/** While a quiz is still being prepared its page looks again by itself. */
const PREPARING_CHECK_MS = 10_000;

export function useQuiz(quizId: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.quizzes.detail(quizId),
    queryFn: ({ signal }) => getQuiz(quizId, signal),
    select: (quiz) => ({ ...quiz, questions: [...quiz.questions].sort((a, b) => a.order - b.order) }),
    enabled,
    refetchInterval: ({ state }) => (state.data?.status === 'PENDING' || state.data?.status === 'PROCESSING' ? PREPARING_CHECK_MS : false),
  });
}

/** Always asked again when a page opens: it decides between Start and Continue. */
export function useInProgress(enabled: boolean) {
  return useQuery({ queryKey: queryKeys.quizzes.inProgress(), queryFn: ({ signal }) => listInProgress(signal), enabled, gcTime: 0, staleTime: 0 });
}

export function useAttemptResult(quizId: string, attemptId: string, enabled: boolean) {
  const { user } = useCurrentUser();
  return useQuery({
    queryKey: queryKeys.quizzes.result(attemptId),
    queryFn: ({ signal }) => readAttemptResult(user.user_id, quizId, attemptId, signal),
    initialData: () => readKeptResult(user.user_id, attemptId),
    staleTime: Infinity,
    enabled,
  });
}
