import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../shared/api/queryClient';
import { createDeleteQueue } from '../../shared/undo/deleteQueue';
import { subscribeSessionEnded } from '../auth/session';
import { deleteQuiz, type InProgressAttempt, type listMine } from './api';
import { attemptStore } from './attemptStore';
import { forgetWaiting, unsavedAttempts } from './deviceStorage';
import type { QuizRow } from './quizLists';

export interface PendingQuizDelete {
  quizId: string;
  /** As the student sees it in the list. */
  name: string;
}

/** Deletes of quizzes, with undo (shared/undo/deleteQueue.ts). */
export const quizDeletes = createDeleteQueue<PendingQuizDelete>({
  keyOf: (quiz) => quiz.quizId,
  send: (quiz) => deleteQuiz(quiz.quizId),
  onSessionEnded: subscribeSessionEnded,
});

/** The server has deleted it: its answers, its page and its rows go too. At once, so the row does not come back for a moment. */
export function forgetQuiz(queryClient: QueryClient, userId: string, quizId: string) {
  forgetWaiting(userId, quizId);
  for (const attempt of unsavedAttempts(userId)) if (attempt.quizId === quizId) attemptStore.close(attempt.attemptId);
  queryClient.removeQueries({ queryKey: queryKeys.quizzes.detail(quizId) });
  queryClient.setQueryData<QuizRow[]>(queryKeys.quizzes.rows(), (rows) => rows?.filter((row) => row.quizId !== quizId));
  queryClient.setQueriesData<InProgressAttempt[]>({ queryKey: queryKeys.quizzes.inProgress() }, (open) => open?.filter((attempt) => attempt.quiz_id !== quizId));
  queryClient.setQueryData<InfiniteData<Awaited<ReturnType<typeof listMine>>>>(
    queryKeys.quizzes.pages(),
    (all) => all && { ...all, pages: all.pages.map((page) => ({ ...page, count: page.count - 1, quizzes: page.quizzes.filter((quiz) => quiz.quiz_id !== quizId) })) },
  );
  void queryClient.invalidateQueries({ queryKey: queryKeys.quizzes.lists() });
}
