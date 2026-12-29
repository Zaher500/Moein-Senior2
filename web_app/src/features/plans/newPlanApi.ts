import { request } from '../../shared/api/client';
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

export interface PlanJob {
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
const isWaiting = (status: string | undefined) => status === 'PROCESSING' || status === 'PENDING';

/** Asking for a lecture makes the server look whether it is ready. */
export const lectureStatusQuery = (lectureId: string) => ({
  ...OFFLINE,
  queryKey: queryKeys.lectures.detail(lectureId),
  queryFn: ({ signal }: Signal) => request<LectureRow>(`/api/lectures/${seg(lectureId)}/`, { signal }),
  select: (lecture: LectureRow) => lecture.summary_status,
  refetchInterval: ({ state }: { state: { data?: LectureRow } }) => (isWaiting(state.data?.summary_status) ? ASK_AGAIN_MS : (false as const)),
});
