import { request } from '../../shared/api/client';

// Study plan service (docs/Moein-Frontend-API-Reference.md §10). Dates are "YYYY-MM-DD" and stay text (planDates.ts).

export type TaskStatus = 'pending' | 'completed' | 'missed';

export interface PlanTask {
  task_id: string;
  /** The same for all parts of a task that was split over several days. */
  source_task_id: string | null;
  type: 'study' | 'review';
  course_id: string;
  course_name: string;
  /** Null for a review. */
  lecture_id: string | null;
  /** From the model; for a review always English ("Review ..."), so it is not shown. */
  topic: string;
  duration_minutes: number;
  page_numbers: number[];
  completion_status: TaskStatus;
}

export interface PlanProgress {
  total_tasks: number;
  completed_tasks: number;
  pending_tasks: number;
  missed_tasks: number;
  completion_percentage: number;
}

/** A plan in the list: without its days. */
export interface PlanSummary {
  plan_id: string;
  start_date: string;
  created_at: string;
  /** The name is null when the plan was saved without one. */
  courses: Array<{ course_id: string; course_name: string | null; exam_date: string }>;
  progress: PlanProgress;
}

export interface Plan {
  plan_id: string;
  start_date: string;
  /** Only the days that have tasks. */
  schedule: Array<{ date: string; tasks: PlanTask[] }>;
  generation_parameters: { courses: Array<{ course_id: string; course_name?: string; lecture_ids: string[]; exam_date: string }> };
  progress: PlanProgress;
}

export interface LectureName {
  lecture_id: string;
  lecture_name: string;
}

/** Newest first, 20 at most. */
export const listPlans = async (signal?: AbortSignal) => (await request<{ plans: PlanSummary[] }>('/api/study-plans/', { signal })).plans;

export const getPlan = (planId: string, signal?: AbortSignal) => request<Plan>(`/api/study-plans/${planId}/`, { signal });

/** 404: it is gone already. */
export const deletePlan = (planId: string) => request<void>(`/api/study-plans/${planId}/delete/`, { method: 'DELETE' });

/** Sending the same again changes nothing. */
export const setTaskStatus = (planId: string, taskId: string, status: TaskStatus) =>
  request<unknown>(`/api/study-plans/${planId}/tasks/${taskId}/`, { method: 'PATCH', json: { completion_status: status } });

/** At most 50 ids. A lecture that is not in the answer was deleted. */
export const lectureNames = async (ids: string[], signal?: AbortSignal) =>
  (await request<{ lectures: LectureName[] }>('/api/lectures/names/', { query: { ids: ids.join() }, signal })).lectures;
