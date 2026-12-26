import type { QueryClient } from '@tanstack/react-query';
import { isApiError } from '../../shared/api/errors';
import { queryKeys } from '../../shared/api/queryClient';
import { getQuiz, getQuizStatus, listScores, startAttempt } from './api';
import { forgetWaiting, readWaiting } from './deviceStorage';

// The quizzes this browser is waiting for (deviceStorage), looked at while the student is anywhere
// in the app. The page of a quiz looks at its own.

const MINUTE = 60_000;
/** How often: a quiz is usually ready in a minute or two. After an hour only when the app is opened or looked at again. */
export function checkDelay(age: number): number | null {
  if (age < 3 * MINUTE) return 8_000;
  if (age < 10 * MINUTE) return 20_000;
  return age < 60 * MINUTE ? 60_000 : null;
}

let viewing: string | null = null;
/** The quiz whose page is open: it says so itself, without a message. */
export function viewQuiz(quizId: string): () => void {
  viewing = quizId;
  return () => {
    if (viewing === quizId) viewing = null;
  };
}

const exclusive = <T>(run: () => Promise<T>): Promise<T> =>
  typeof navigator !== 'undefined' && navigator.locks ? (navigator.locks.request('moein.quiz.ready', run) as Promise<T>) : run();

/**
 * A quiz this browser waited for is ready: its attempt is started quietly, once, so it can be found again
 * from any device (the server lists only quizzes that were started). Never when it was already taken.
 * False when it was not waited for (any more).
 */
export function settleReady(userId: string, quizId: string): Promise<boolean> {
  return exclusive(async () => {
    if (!readWaiting(userId).some((quiz) => quiz.id === quizId)) return false;
    if (!(await listScores()).some((score) => score.quiz_id === quizId)) await startAttempt(quizId);
    forgetWaiting(userId, quizId);
    return true;
  });
}

export type QuizNews = { quizId: string; title: string; status: 'READY' | 'FAILED' };

/** Looks until stopped; `tell` hears of each quiz once. */
export function watchQuizzes(userId: string, queryClient: QueryClient, tell: (news: QuizNews) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let looking = false;
  const told = new Set<string>();
  const failed = new Set<string>();

  const plan = () => {
    clearTimeout(timer);
    if (stopped || looking || document.visibilityState === 'hidden') return;
    const delays = readWaiting(userId).flatMap((quiz) => (failed.has(quiz.id) ? [] : (checkDelay(Date.now() - quiz.at) ?? [])));
    if (delays.length) timer = setTimeout(() => void look(), Math.min(...delays));
  };
  async function look() {
    if (stopped || looking) return;
    looking = true;
    for (const { id } of readWaiting(userId)) {
      if (id === viewing || failed.has(id)) continue;
      try {
        const { status } = await getQuizStatus(id);
        if (status !== 'READY' && status !== 'FAILED') continue;
        const quiz = await getQuiz(id);
        if (stopped) return;
        queryClient.setQueryData(queryKeys.quizzes.detail(id), quiz);
        // Not when its page was opened, or another tab was faster, meanwhile.
        const mine = readWaiting(userId).some((other) => other.id === id) && id !== viewing;
        if (status === 'FAILED') failed.add(id);
        if (mine && !told.has(id)) {
          told.add(id);
          tell({ quizId: id, title: quiz.title, status });
        }
        if (status === 'READY') await settleReady(userId, id);
        void queryClient.invalidateQueries({ queryKey: queryKeys.quizzes.lists() });
      } catch (error) {
        if (isApiError(error) && error.status === 404) forgetWaiting(userId, id);
        // Anything else: the next look.
      }
    }
    looking = false;
    plan();
  }
  const onVisible = () => {
    if (document.visibilityState === 'visible') void look();
  };
  document.addEventListener('visibilitychange', onVisible);
  void look();
  return {
    /** The list of quizzes waited for has changed. */
    changed: plan,
    stop() {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    },
  };
}
