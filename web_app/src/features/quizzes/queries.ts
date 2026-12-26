import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '../../shared/api/queryClient';
import { useCurrentUser } from '../auth/guards';
import { getQuiz, listInProgress } from './api';
import { readAttemptResult, readKeptResult } from './attemptResult';
import { checkDelay } from './watchQuizzes';

export function useQuiz(quizId: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.quizzes.detail(quizId),
    queryFn: ({ signal }) => getQuiz(quizId, signal),
    select: (quiz) => ({ ...quiz, questions: [...quiz.questions].sort((a, b) => a.order - b.order) }),
    enabled,
    // While it is being prepared its page looks again by itself, for as long as it is open.
    refetchInterval: ({ state: { data } }) => (data?.status === 'PENDING' || data?.status === 'PROCESSING' ? (checkDelay(Date.now() - Date.parse(data.created_at)) ?? 60_000) : false),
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
