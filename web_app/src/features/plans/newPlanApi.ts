import type { QueryClient } from '@tanstack/react-query';
import { request } from '../../shared/api/client';
import { isApiError } from '../../shared/api/errors';
import { queryKeys } from '../../shared/api/queryClient';

// Making a plan: Personalized_Study_Plan_service/study_plan/views.py (generate_study_plan, study_plan_job_status).

export type Level = 'beginner' | 'intermediate' | 'advanced';

export interface PlanRequest {
  start_date: string;
  daily_study_minutes: number;
  courses: Array<{ course_id: string; lecture_ids: string[]; exam_date: string; knowledge_level: Level }>;
}

/** One for each exam date. The minutes are of everything until then, not only of this exam. */
export interface DeadlineCheck {
  exam_date: string;
  required_minutes: number;
  available_minutes: number;
  missing_minutes: number;
}

interface PlanJob {
  /** pending, queued, processing, retry_pending, completed, insufficient_time, failed; perhaps more one day. */
  status: string;
  plan_id: string | null;
  deadline_checks?: DeadlineCheck[];
  error?: string;
}

/** The service asks for every course before it answers. The gateway gives up after 60 s and says so itself. */
const GENERATE_TIMEOUT_MS = 65_000;

/** Every call makes another plan: only makePlan.ts sends it. */
export const generatePlan = (plan: PlanRequest) => request<{ job_id: string }>('/api/study-plans/generate/', { method: 'POST', json: plan, timeoutMs: GENERATE_TIMEOUT_MS });

export const getJob = (jobId: string, signal?: AbortSignal) => request<PlanJob>(`/api/study-plans/jobs/${jobId}/`, { signal });

// The student's courses and lectures, as the steps need them. The same places in the cache as the courses' own
// pages (features/courses/queries.ts), so the whole answers are kept there.

export interface CourseRow {
  course_id: string;
  course_name: string;
  lecture_count: number;
  created_at: string;
}
export interface LectureRow {
  lecture_id: string;
  lecture_name: string;
  summary_status: string;
  created_at: string;
}

const OFFLINE = { networkMode: 'always', refetchOnReconnect: true } as const;
const seg = encodeURIComponent;

type Signal = { signal: AbortSignal };

export const coursesQuery = {
  ...OFFLINE,
  queryKey: queryKeys.courses.list(),
  queryFn: ({ signal }: Signal) => request<{ courses: CourseRow[] }>('/api/courses/', { signal }),
  // Newest first, as on "My courses".
  select: ({ courses }: { courses: CourseRow[] }) => [...courses].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)),
};

export const courseLecturesQuery = (courseId: string) => ({
  ...OFFLINE,
  queryKey: queryKeys.courses.lectures(courseId),
  queryFn: ({ signal }: Signal) => request<{ lectures: LectureRow[] }>(`/api/courses/${seg(courseId)}/lectures/`, { signal }),
  select: (data: { lectures: LectureRow[] }) => data.lectures,
});

const ASK_AGAIN_MS = 15_000;

/** Only a ready lecture can be chosen. */
export type LectureState = 'ready' | 'reading' | 'failed';
export const stateOf = (status: string): LectureState => (status === 'READY' ? 'ready' : status === 'FAILED' ? 'failed' : 'reading');

/** Asking for a lecture makes the server look whether it is ready. */
export const lectureStatusQuery = (lectureId: string) => ({
  ...OFFLINE,
  queryKey: queryKeys.lectures.detail(lectureId),
  queryFn: ({ signal }: Signal) => request<LectureRow>(`/api/lectures/${seg(lectureId)}/`, { signal }),
  select: (lecture: LectureRow) => lecture.summary_status,
  refetchInterval: ({ state }: { state: { data?: LectureRow } }) => (state.data && stateOf(state.data.summary_status) === 'reading' ? ASK_AGAIN_MS : (false as const)),
});

/** What became of lectures that were chosen earlier. Those that are missing in the answer were deleted. */
export const chosenLecturesQuery = (chosen: ReadonlyArray<{ id: string; lectures: ReadonlyArray<{ id: string }> }>) => ({
  ...OFFLINE,
  queryKey: queryKeys.plans.chosen(chosen.flatMap((course) => course.lectures.map((lecture) => lecture.id))),
  gcTime: 0, // asked each time the page is opened
  retry: false, // each request below is tried again by itself
  queryFn: async ({ client }: { client: QueryClient }): Promise<LectureRow[]> => {
    const lecturesOf = async (course: (typeof chosen)[number]) => {
      const { queryKey, queryFn } = courseLecturesQuery(course.id);
      const { lectures } = await client.fetchQuery({ ...OFFLINE, queryKey, queryFn, staleTime: 0 }).catch((error: unknown) => {
        if (isApiError(error) && error.status === 404) return { lectures: [] }; // the whole course was deleted
        throw error;
      });
      const wanted = lectures.filter((lecture) => course.lectures.some(({ id }) => id === lecture.lecture_id));
      // The list does not follow a lecture that is being read; asking for the lecture itself does.
      return Promise.all(
        wanted.map((lecture) => {
          if (stateOf(lecture.summary_status) !== 'reading') return lecture;
          const { queryKey: key, queryFn: ask } = lectureStatusQuery(lecture.lecture_id);
          return client.fetchQuery({ ...OFFLINE, queryKey: key, queryFn: ask, staleTime: 0 });
        }),
      );
    };
    return (await Promise.all(chosen.map(lecturesOf))).flat();
  },
});
