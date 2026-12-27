import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useSyncExternalStore } from 'react';
import { request } from '../../shared/api/client';
import { queryKeys } from '../../shared/api/queryClient';
import { hiddenIds, watchDeletes } from '../../shared/undo/deleteQueue';
import type { CourseLecturesResponse, CourseSummary, LectureDetail } from '../courses/api';

const better = (a: { rank: number; at: number }, b: { rank: number; at: number }) => a.rank - b.rank || b.at - a.at;

export interface StarterNames {
  /** Lectures. */
  explain: string;
  quiz: string;
  /** A course. */
  compare: string;
}

/**
 * Names from the student's own courses for the three starters: the newest lecture, one of another
 * course if there is one, and a course. Null while loading, after an error, and without lectures.
 * What is being deleted (its undo still runs) is left out. This list has no status, so one that another
 * page has already loaded is used: READY lectures first, those known not to be ready last.
 * The same request and cache as My courses, but only types come from its code: imported, that code would
 * load with every conversation too (it cost the page a point in Lighthouse).
 */
export function useStarterNames(): StarterNames | null {
  const queryClient = useQueryClient();
  const hidden = useSyncExternalStore(watchDeletes, hiddenIds);
  const { data } = useQuery({
    queryKey: queryKeys.courses.list(),
    queryFn: ({ signal }) => request<{ count: number; courses: CourseSummary[] }>('/api/courses/', { signal }),
  });
  return useMemo(() => {
    const courses = (data?.courses ?? [])
      .filter((course) => !hidden.includes(course.course_id))
      .map((course) => {
        const page = queryClient.getQueryData<CourseLecturesResponse>(queryKeys.courses.lectures(course.course_id));
        const lectures = course.lectures
          .filter((l) => l.has_file && l.lecture_name.trim() && !hidden.includes(l.lecture_id))
          .map(({ lecture_id: id, lecture_name, created_at }) => {
            const status = (queryClient.getQueryData<LectureDetail>(queryKeys.lectures.detail(id)) ?? page?.lectures.find((l) => l.lecture_id === id))?.summary_status;
            return { lecture_name, at: Date.parse(created_at), rank: status === 'READY' ? 0 : status ? 2 : 1 };
          });
        return { name: course.course_name.trim(), lectures: lectures.sort(better) };
      })
      .filter((course) => course.name && course.lectures.length > 0)
      .sort((a, b) => better(a.lectures[0], b.lectures[0]));
    const [first, second, third] = courses;
    if (!first) return null;
    return {
      explain: first.lectures[0].lecture_name,
      compare: (third ?? first).name,
      quiz: (second?.lectures[0] ?? first.lectures[1] ?? first.lectures[0]).lecture_name,
    };
  }, [data, hidden, queryClient]);
}
