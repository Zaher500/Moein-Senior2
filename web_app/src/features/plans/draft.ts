import { stateOf, type DeadlineCheck, type LectureRow, type Level, type PlanRequest } from './newPlanApi';
import { daysBetween } from './planDates';
import { isDailyTime, MAX_MINUTES, MIN_MINUTES } from './planTime';

// The choices for a new plan, and what must be true before they are sent. The limits are the server's
// (generate_study_plan in Personalized_Study_Plan_service/study_plan/views.py).

export const MAX_COURSES = 10;
export const MAX_LECTURES = 20;

export interface DraftCourse {
  id: string;
  name: string;
  lectures: Array<{ id: string; name: string }>;
  /** '' until it is chosen. */
  exam: string;
  level: Level;
}
export interface PlanDraft {
  /** Null: the day on which the plan is created. */
  start: string | null;
  minutes: number;
  courses: DraftCourse[];
}

export const NEW_DRAFT: PlanDraft = { start: null, minutes: 120, courses: [] };

export const lecturesIn = (draft: PlanDraft) => draft.courses.reduce((sum, course) => sum + course.lectures.length, 0);
export const startOf = (draft: PlanDraft, today: string) => draft.start ?? today;

/** The lectures of one course as they are chosen now. A course without any is not in the plan; its exam is kept as long as it has one. */
export function chooseLectures(draft: PlanDraft, course: { id: string; name: string }, lectures: DraftCourse['lectures']): PlanDraft {
  const known = draft.courses.some((other) => other.id === course.id);
  const courses = known
    ? draft.courses.map((other) => (other.id === course.id ? { ...other, name: course.name, lectures } : other))
    : [...draft.courses, { ...course, lectures, exam: '', level: 'intermediate' as const }];
  return { ...draft, courses: courses.filter((other) => other.lectures.length) };
}

export const changeCourse = (draft: PlanDraft, courseId: string, change: Partial<DraftCourse>): PlanDraft => ({
  ...draft,
  courses: draft.courses.map((course) => (course.id === courseId ? { ...course, ...change } : course)),
});

export function withoutLecture(draft: PlanDraft, lectureId: string): PlanDraft {
  const courses = draft.courses.map((course) => ({ ...course, lectures: course.lectures.filter((lecture) => lecture.id !== lectureId) }));
  return { ...draft, courses: courses.filter((course) => course.lectures.length) };
}

/** `found`: what the server knows of the lectures `asked` for. Deleted ones and those that are not ready go; a new name is taken over. */
export function withKnownLectures(draft: PlanDraft, asked: readonly string[], found: readonly LectureRow[]): { draft: PlanDraft; deleted: string[]; notReady: string[] } {
  const known = new Map(found.map((lecture) => [lecture.lecture_id, lecture]));
  const names = { deleted: [] as string[], notReady: [] as string[] };
  const courses = draft.courses.map((course) => ({
    ...course,
    lectures: course.lectures.flatMap((lecture) => {
      if (!asked.includes(lecture.id)) return [lecture];
      const now = known.get(lecture.id);
      if (now && stateOf(now.summary_status) === 'ready') return [{ ...lecture, name: now.lecture_name }];
      names[now ? 'notReady' : 'deleted'].push(now?.lecture_name ?? lecture.name);
      return [];
    }),
  }));
  return { draft: { ...draft, courses: courses.filter((course) => course.lectures.length) }, ...names };
}

/** Opened again on a later day: the dates that are over are to be chosen again. */
export function withoutPastDates(draft: PlanDraft, today: string): PlanDraft {
  const past = draft.start !== null && draft.start < today;
  if (!past && draft.courses.every((course) => !course.exam || course.exam > today)) return draft;
  return {
    ...draft,
    start: past ? null : draft.start,
    courses: draft.courses.map((course) => (course.exam > today ? course : { ...course, exam: '' })),
  };
}

interface TimeProblems {
  start?: 'missing' | 'past';
  minutes?: 'range';
  /** By course id. */
  exams: Map<string, 'missing' | 'early'>;
}
export function timeProblems(draft: PlanDraft, today: string): TimeProblems | null {
  const start = startOf(draft, today);
  const problems: TimeProblems = { exams: new Map() };
  if (!start) problems.start = 'missing';
  else if (start < today) problems.start = 'past';
  if (!isDailyTime(draft.minutes)) problems.minutes = 'range';
  for (const { id, exam } of draft.courses) {
    if (!exam) problems.exams.set(id, 'missing');
    else if (exam <= start) problems.exams.set(id, 'early');
  }
  return problems.start || problems.minutes || problems.exams.size ? problems : null;
}

/** What to say about them in one line: the first one, in the order of the page. `name`: of the course. */
export function firstProblem(problems: TimeProblems, draft: PlanDraft): { text: 'start' | 'startPast' | 'minutes' | 'exam' | 'examEarly'; name?: string } {
  if (problems.start) return { text: problems.start === 'past' ? 'startPast' : 'start' };
  if (problems.minutes) return { text: 'minutes' };
  const course = draft.courses.find(({ id }) => problems.exams.has(id))!;
  return { text: problems.exams.get(course.id) === 'early' ? 'examEarly' : 'exam', name: course.name };
}

export type Step = 1 | 2 | 3;
/** The first step where something is missing; the last one when all is there. */
export const firstOpenStep = (draft: PlanDraft, today: string): Step => (!draft.courses.length ? 1 : timeProblems(draft, today) ? 2 : 3);

export const requestOf = (draft: PlanDraft, today: string): PlanRequest => ({
  start_date: startOf(draft, today),
  daily_study_minutes: draft.minutes,
  courses: draft.courses.map((course) => ({
    course_id: course.id,
    lecture_ids: course.lectures.map((lecture) => lecture.id),
    exam_date: course.exam,
    knowledge_level: course.level,
  })),
});

/**
 * The daily time that is enough for every exam, or null when no day is long enough. `required_minutes` already
 * holds everything up to that exam, so the hardest exam decides. The server's tasks are in steps of 5 minutes.
 */
export function enoughMinutes(checks: readonly DeadlineCheck[], start: string): number | null {
  const needed = checks.map((check) => check.required_minutes / daysBetween(start, check.exam_date));
  if (!needed.length || needed.some((minutes) => !Number.isFinite(minutes) || minutes < 0)) return null;
  const minutes = Math.max(MIN_MINUTES, Math.ceil(Math.max(...needed.map(Math.ceil)) / 5) * 5);
  return minutes <= MAX_MINUTES ? minutes : null;
}
