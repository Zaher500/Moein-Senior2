import type { Plan, PlanProgress, PlanSummary, PlanTask } from './api';

// What the pages say about a plan, worked out from its tasks.

export const tasksOf = (plan: Plan): PlanTask[] => plan.schedule.flatMap((day) => day.tasks);

/** The parts of one task have the same source. */
function groups(tasks: readonly PlanTask[]): PlanTask[][] {
  const bySource = new Map<string, PlanTask[]>();
  for (const task of tasks) {
    const key = task.source_task_id || task.task_id;
    const parts = bySource.get(key);
    if (parts) parts.push(task);
    else bySource.set(key, [task]);
  }
  return [...bySource.values()];
}

/** The server's own rule: a split task is one task, done when all its parts are done. */
export function progressOf(tasks: readonly PlanTask[]): PlanProgress {
  const all = groups(tasks);
  const completed = all.filter((parts) => parts.every((part) => part.completion_status === 'completed')).length;
  const missed = all.filter((parts) => parts.some((part) => part.completion_status === 'missed')).length;
  return {
    total_tasks: all.length,
    completed_tasks: completed,
    missed_tasks: missed,
    pending_tasks: all.length - completed - missed,
    completion_percentage: all.length ? Math.round((completed / all.length) * 10_000) / 100 : 0,
  };
}

export const allDone = (progress: PlanProgress) => progress.total_tasks > 0 && progress.completed_tasks === progress.total_tasks;

export interface Part {
  part: number;
  total: number;
}

/** "Part 1 of 2", for the tasks that were split. By task id. */
export function partsOf(plan: Plan): ReadonlyMap<string, Part> {
  const split = groups(tasksOf(plan)).filter((parts) => parts.length > 1);
  return new Map(split.flatMap((parts) => parts.map((task, i): [string, Part] => [task.task_id, { part: i + 1, total: parts.length }])));
}

export interface Exam {
  courseId: string;
  name: string;
  date: string;
  progress: PlanProgress;
}

/** One exam for each course, the nearest first. */
export function examsOf(plan: Plan): Exam[] {
  const tasks = tasksOf(plan);
  return plan.generation_parameters.courses
    .map((course) => {
      const own = tasks.filter((task) => task.course_id === course.course_id);
      return { courseId: course.course_id, name: course.course_name ?? own[0]?.course_name ?? '', date: course.exam_date, progress: progressOf(own) };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}

export type ListedExam = Pick<Exam, 'courseId' | 'date'> & { name: string | null };

/** The same for a plan in the list, which has no tasks. */
export const listedExams = (row: Pick<PlanSummary, 'courses'>): ListedExam[] =>
  row.courses.map((course) => ({ courseId: course.course_id, name: course.course_name, date: course.exam_date })).sort((a, b) => a.date.localeCompare(b.date));

/** An exam today still counts: the day is not over. */
export const hasExamAhead = (plan: Pick<PlanSummary, 'courses'>, today: string) => plan.courses.some((course) => course.exam_date >= today);

/**
 * The current plan: the newest one with an exam ahead and tasks that are not done. `keptId` is the one on screen:
 * it stays when its last task is marked as done, instead of vanishing under the finger.
 */
export const currentPlan = (newestFirst: readonly PlanSummary[], today: string, keptId?: string) =>
  newestFirst.find((plan) => hasExamAhead(plan, today) && (plan.plan_id === keptId || !allDone(plan.progress)));

export interface PlanDay {
  date: string;
  tasks: PlanTask[];
  exams: Exam[];
}

/** The days with tasks or an exam. Today is always there; the past ones come latest first. */
export function daysOf(plan: Plan, today: string): { today: PlanDay; coming: PlanDay[]; past: PlanDay[] } {
  const days = new Map<string, PlanDay>();
  const dayAt = (date: string) => {
    const day = days.get(date) ?? { date, tasks: [], exams: [] };
    days.set(date, day);
    return day;
  };
  for (const { date, tasks } of plan.schedule) dayAt(date).tasks.push(...tasks);
  for (const exam of examsOf(plan)) dayAt(exam.date).exams.push(exam);
  const sorted = [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
  return {
    today: days.get(today) ?? { date: today, tasks: [], exams: [] },
    coming: sorted.filter((day) => day.date > today),
    past: sorted.filter((day) => day.date < today).reverse(),
  };
}

export const minutesOf = (tasks: readonly PlanTask[]) => tasks.reduce((sum, task) => sum + task.duration_minutes, 0);

/** 1, 2, 3, 7 → "1–3" and "7" */
export function pageRanges(pages: readonly number[]): string[] {
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  const ranges: Array<[from: number, to: number]> = [];
  for (const page of sorted) {
    const last = ranges.at(-1);
    if (last && page === last[1] + 1) last[1] = page;
    else ranges.push([page, page]);
  }
  return ranges.map(([from, to]) => (from === to ? String(from) : `${from}–${to}`));
}
