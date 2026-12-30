import { QueryClient } from '@tanstack/react-query';
import { isApiError } from './errors';

const MAX_RETRIES = 2;

/** Retry only failures that may pass on a second try: no response at all, or a 5xx. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (failureCount >= MAX_RETRIES) return false;
  if (!isApiError(error)) return false; // a bug in our code will not fix itself
  if (error.code === 'aborted') return false; // the caller cancelled on purpose
  if (error.status === 0) return true; // network error or timeout
  return error.status >= 500;
}

/** 1 s, 2 s, ... capped at 8 s. */
export function retryDelay(attempt: number): number {
  return Math.min(1000 * 2 ** attempt, 8000);
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: shouldRetry, // 4xx means the request itself is wrong: retrying cannot help
        retryDelay, // exponential backoff so a struggling service gets room to recover
        refetchOnWindowFocus: false, // avoid surprise refetches (and quota use) on every tab switch
        staleTime: 30_000, // data this fresh is reused across screens without a new request
      },
      mutations: {
        retry: false, // writes are not idempotent (sign-up, send message): never repeat them silently
      },
    },
  });
}

/** Query keys in one place so invalidation always matches. */
export const queryKeys = {
  auth: {
    /** Current user; keyed by user id so another account never reuses the cache. */
    me: (userId: string) => ['auth', 'me', userId] as const,
  },
  courses: {
    /** Prefix of every course query: invalidating it refreshes the list and every course page. */
    all: ['courses'] as const,
    list: () => ['courses', 'list'] as const,
    /** Prefix of everything about one course. */
    one: (courseId: string) => ['courses', courseId] as const,
    /** GET /api/courses/<id>/lectures/: the course header and its lectures (the course page's only source). */
    lectures: (courseId: string) => ['courses', courseId, 'lectures'] as const,
  },
  lectures: {
    /** Prefix of everything about one lecture (detail, summary, file). */
    all: (lectureId: string) => ['lectures', lectureId] as const,
    detail: (lectureId: string) => ['lectures', lectureId, 'detail'] as const,
    /** GET /api/lectures/<id>/summary/ (only requested while the lecture is READY). */
    summary: (lectureId: string) => ['lectures', lectureId, 'summary'] as const,
    names: (ids: readonly string[]) => ['lectures', 'names', ...ids] as const,
  },
  assistant: {
    /** The student's conversations. */
    list: () => ['assistant', 'list'] as const,
    /** One conversation and its messages. */
    detail: (conversationId: string) => ['assistant', 'detail', conversationId] as const,
  },
  plans: {
    /** The study plans, without their days. */
    list: () => ['plans', 'list'] as const,
    /** One plan with its days and tasks. */
    detail: (planId: string) => ['plans', 'detail', planId] as const,
    lectureNames: (ids: readonly string[]) => ['plans', 'lectureNames', ...ids] as const,
    /** The lectures chosen for a new plan, by their ids. */
    chosen: (ids: readonly string[]) => ['plans', 'chosen', ...ids] as const,
    /** A plan that is being made. */
    job: (jobId: string) => ['plans', 'job', jobId] as const,
  },
  recordings: {
    /** Every recording and its state. */
    list: () => ['recordings', 'list'] as const,
    /** Prefix of the texts of one recording. */
    one: (jobId: string) => ['recordings', 'texts', jobId] as const,
    /** Its texts, as they were in one state: the next state has more of them. */
    texts: (jobId: string, state: string) => ['recordings', 'texts', jobId, state] as const,
  },
  quizzes: {
    /** One quiz and its questions. */
    detail: (quizId: string) => ['quizzes', 'detail', quizId] as const,
    /** The attempts that are not submitted yet. */
    inProgress: () => ['quizzes', 'inProgress'] as const,
    result: (attemptId: string) => ['quizzes', 'result', attemptId] as const,
    /** Names of lectures, by their ids. */
    names: (ids: string) => ['quizzes', 'names', ids] as const,
    /** Prefix of the lists of quizzes. */
    lists: () => ['quizzes', 'lists'] as const,
    /** Every quiz as a row, for lecture and course pages. */
    rows: () => ['quizzes', 'lists', 'rows'] as const,
    /** The quizzes page, page by page. */
    pages: () => ['quizzes', 'lists', 'pages'] as const,
    /** Is there any quiz? */
    any: () => ['quizzes', 'lists', 'any'] as const,
    /** The two parts of the progress page. Under the lists: a submit and a delete make them old too. */
    progress: () => ['quizzes', 'lists', 'progress'] as const,
    reviewTopics: () => ['quizzes', 'lists', 'reviewTopics'] as const,
  },
};
