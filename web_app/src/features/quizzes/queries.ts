import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { queryKeys } from '../../shared/api/queryClient';
import { getAttemptResult, getQuiz, listCourses, listInProgress, listLectureNames, listMine } from './api';
import { resultOf } from './attemptResult';
import { PAGE } from './quizLists';
import { checkDelay } from './watchQuizzes';

const HOUR = 3_600_000;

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

/** The same for the quizzes page, which keeps it: coming back, the list is there at once and at the same place. */
export function useInProgressRows() {
  return useQuery({ queryKey: [...queryKeys.quizzes.inProgress(), 'rows'], queryFn: ({ signal }) => listInProgress(signal), staleTime: 0 });
}

export const resultQuery = (attemptId: string) => ({
  queryKey: queryKeys.quizzes.result(attemptId),
  queryFn: async ({ signal }: { signal?: AbortSignal }) => resultOf(await getAttemptResult(attemptId, signal)),
  staleTime: Infinity, // a submitted attempt never changes
});
export const useAttemptResult = (attemptId: string, enabled: boolean) => useQuery({ ...resultQuery(attemptId), enabled });

/** Names of the lectures these quizzes are from (null: none of them is from a lecture). */
export function namesQuery(quizzes: ReadonlyArray<{ lecture_id: string | null }>) {
  const ids = [...new Set(quizzes.flatMap((quiz) => quiz.lecture_id ?? []))].sort().slice(0, 50);
  return ids.length ? { queryKey: queryKeys.quizzes.names(ids.join()), queryFn: ({ signal }: { signal: AbortSignal }) => listLectureNames(ids, signal) } : null;
}

/** What the quizzes page asks for first: enough for the screen, and there sooner on a slow connection. */
const FIRST = 20;
/** The quizzes page: the newest ones, then page after page of all of them (`pageParam` 1, 2, …), newest first. */
export function useMyQuizzes() {
  return useInfiniteQuery({
    queryKey: queryKeys.quizzes.pages(),
    queryFn: async ({ pageParam, signal, client }) => {
      const page = await (pageParam ? listMine(pageParam, PAGE, signal) : listMine(1, FIRST, signal));
      // Asked for now, not after the rows are drawn.
      const names = namesQuery(page.quizzes);
      if (names) void client.prefetchQuery(names);
      return page;
    },
    initialPageParam: 0,
    getNextPageParam: ({ page, page_size, count }, _, param) => (page * page_size < count ? param + 1 : undefined),
    staleTime: 0, // a quiz may have been answered since
    refetchInterval: ({ state: { data } }) => {
      const ages = data?.pages.flatMap((page) => page.quizzes.flatMap((quiz) => (quiz.status === 'PENDING' || quiz.status === 'PROCESSING' ? [Date.now() - Date.parse(quiz.created_at)] : [])));
      const youngest = ages?.length ? Math.min(...ages) : HOUR;
      return youngest < HOUR ? (checkDelay(youngest) ?? false) : false;
    },
  });
}

/** The student's courses, newest first. The same cache as the courses page. */
export function useCourseNames(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.courses.list(),
    queryFn: ({ signal }) => listCourses(signal),
    select: ({ courses }) => [...courses].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)),
    enabled,
  });
}
