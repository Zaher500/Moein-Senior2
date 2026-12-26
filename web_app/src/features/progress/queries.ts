import { useQueries, useQuery } from '@tanstack/react-query';
import { queryKeys } from '../../shared/api/queryClient';
import { listCourseLectures, listCourses, listLectureNames, listMine, type LectureName } from '../quizzes/api';
import { canQuiz } from '../quizzes/fileTypes';
import { getProgress, getReviewTopics, type TopicStats } from './api';
import { weakTopics } from './progress';

/** It failed: also while it is tried again (a refetch counts from 0). */
export const failedOnce = (query: { failureCount: number; errorUpdateCount: number }) => query.failureCount > 0 || query.errorUpdateCount > 0;

/** Under the key of the lists of quizzes: a submit and a delete make them all old. */
export const useProgress = () => useQuery({ queryKey: queryKeys.quizzes.progress(), queryFn: ({ signal }) => getProgress(signal) });
export const useReviewTopics = () => useQuery({ queryKey: queryKeys.quizzes.reviewTopics(), queryFn: async ({ signal }) => (await getReviewTopics(signal)).topic_performance });

/** Is there a quiz that was not finished yet? Asked only when there is no result. */
export const useAnyQuiz = (enabled: boolean) => useQuery({ queryKey: queryKeys.quizzes.any(), queryFn: async ({ signal }) => (await listMine(1, 1, signal)).count > 0, enabled });

const AT_ONCE = 50;
export function useLectureNames(ids: string[]) {
  const parts = Array.from({ length: Math.ceil(ids.length / AT_ONCE) }, (_, i) => ids.slice(i * AT_ONCE, (i + 1) * AT_ONCE));
  return useQueries({
    queries: parts.map((part) => ({ queryKey: queryKeys.quizzes.names(part.join()), queryFn: ({ signal }: { signal: AbortSignal }) => listLectureNames(part, signal) })),
    combine: (results) => ({
      names: new Map(results.flatMap((result) => result.data?.lectures.map((lecture): [string, LectureName] => [lecture.lecture_id, lecture]) ?? [])),
      /** There is an answer, or the first try failed. */
      settled: results.every((result) => result.data || failedOnce(result)),
      failed: results.some((result) => !result.data && failedOnce(result)),
      isFetching: results.some((result) => result.isFetching),
      retry: () => results.forEach((result) => !result.data && void result.refetch()),
    }),
  });
}

/** The courses of the weak topics: their names, and the lectures a quiz can be made from. */
export function useTopicCourses(topics: TopicStats[] | undefined, names: ReadonlyMap<string, LectureName>) {
  const weak = weakTopics(topics ?? []);
  const wanted = [...new Set(weak.flatMap((topic) => (topic.scope_type === 'course' ? topic.scope_id : topic.scope_type === 'lecture' ? (names.get(topic.scope_id)?.course_id ?? []) : [])))];
  const courses = useQuery({ queryKey: queryKeys.courses.list(), queryFn: ({ signal }) => listCourses(signal), enabled: wanted.length > 0 });
  const existing = wanted.filter((id) => courses.data?.courses.some((course) => course.course_id === id));
  const lectures = useQueries({
    queries: existing.map((id) => ({ queryKey: queryKeys.courses.lectures(id), queryFn: ({ signal }: { signal: AbortSignal }) => listCourseLectures(id, signal) })),
    combine: (results) => ({
      settled: results.every((result) => result.data || failedOnce(result)),
      byCourse: new Map(
        results.flatMap(({ data }, i) =>
          data ? [[existing[i], data.lectures.map((lecture) => ({ id: lecture.lecture_id, usable: lecture.has_file && lecture.file_exists && canQuiz(/\.([^.]+)$/.exec(lecture.filename ?? '')?.[1].toLowerCase() ?? '') }))] as const] : [],
        ),
      ),
    }),
  });
  return {
    names: courses.data && new Map(courses.data.courses.map((course) => [course.course_id, course.course_name])),
    lectures: lectures.byCourse,
    settled: !wanted.length || (courses.data ? lectures.settled : failedOnce(courses)),
  };
}
