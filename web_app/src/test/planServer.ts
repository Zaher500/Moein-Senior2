// An in-memory Study plan service that answers like the real one (Personalized_Study_Plan_service/study_plan/views.py).
// The unit tests, the e2e tests (e2e/planSupport.ts) and the previews use it. No framework here, so all can import it.

type Status = 'pending' | 'completed' | 'missed';

export interface ServerTask {
  type: 'study' | 'review';
  course_id: string;
  course_name: string;
  lecture_id: string | null;
  topic: string;
  duration_minutes: number;
  page_numbers: number[];
  source_task_id: string;
  task_id: string;
  completion_status: Status;
}

export interface ServerPlan {
  plan_id: string;
  start_date: string;
  created_at: string;
  courses: Array<{ course_id: string; course_name: string; lecture_ids: string[]; exam_date: string }>;
  schedule: Array<{ date: string; total_minutes: number; tasks: ServerTask[] }>;
}

export interface PlanReply {
  status: number;
  body: unknown;
}

const id = (group: string, n: number) => `${group}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const planId = (n: number) => id('9', n);
export const planCourseId = (n: number) => id('1', n);
export const planLectureId = (n: number) => id('3', n);

/** db/mongo.py: parts of one task count as one task. */
function progressOf(plan: ServerPlan) {
  const parts = new Map<string, Status[]>();
  for (const task of plan.schedule.flatMap((day) => day.tasks)) parts.set(task.source_task_id, [...(parts.get(task.source_task_id) ?? []), task.completion_status]);
  const states = [...parts.values()].map((all) => (all.every((status) => status === 'completed') ? 'completed' : all.includes('missed') ? 'missed' : 'pending'));
  const count = (status: Status) => states.filter((state) => state === status).length;
  return {
    total_tasks: states.length,
    completed_tasks: count('completed'),
    pending_tasks: count('pending'),
    missed_tasks: count('missed'),
    completion_percentage: states.length ? Math.round((count('completed') / states.length) * 10_000) / 100 : 0,
  };
}

export function createPlanServer(plans: ServerPlan[] = []) {
  const state = {
    /** In any order: the list answers newest first. */
    plans: [...plans],
    /** Every change that arrived: [task id, status]. */
    marks: [] as Array<[string, string]>,
  };
  const shared = (plan: ServerPlan) => ({
    plan_id: plan.plan_id,
    status: 'ready',
    start_date: plan.start_date,
    total_courses: plan.courses.length,
    total_required_minutes: plan.schedule.reduce((sum, day) => sum + day.total_minutes, 0),
    created_at: plan.created_at,
    updated_at: plan.created_at,
    progress: progressOf(plan),
  });
  const missing = (what: string): PlanReply => ({ status: 404, body: { error: `${what} not found` } });

  function handle(method: string, url: string, body: Record<string, unknown> = {}): PlanReply | null {
    const [, one, task] = url.match(/^\/api\/study-plans\/(?:([^/]+)\/(?:tasks\/([^/]+)\/)?)?$/) ?? [];
    if (method === 'GET' && !one) {
      const newest = [...state.plans].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 20);
      return { status: 200, body: { count: newest.length, plans: newest.map(shared) } };
    }
    const plan = state.plans.find((other) => other.plan_id === one);
    if (!plan) return missing('Study plan');
    if (method === 'GET') {
      const generation_parameters = { start_date: plan.start_date, daily_study_minutes: 120, courses: plan.courses.map((course) => ({ ...course, knowledge_level: 'medium' })) };
      return { status: 200, body: structuredClone({ ...shared(plan), student_id: 's1', schedule: plan.schedule, generation_parameters, generation_job_id: null }) };
    }
    if (method !== 'PATCH' || !task) return null;
    const found = plan.schedule.flatMap((day) => day.tasks).find((other) => other.task_id === task);
    if (!found) return missing('Study task');
    const completion_status = body.completion_status as Status;
    if (!['pending', 'completed', 'missed'].includes(completion_status)) return { status: 400, body: { completion_status: ['Not a valid choice.'] } };
    state.marks.push([task, completion_status]);
    found.completion_status = completion_status;
    return { status: 200, body: { message: 'Study task updated successfully', plan_id: one, task_id: task, completion_status } };
  }
  return { state, handle };
}
export type PlanServer = ReturnType<typeof createPlanServer>;

// ---- Sample plans -----------------------------------------------------------------------------------------------

export interface TaskSketch {
  /** Days from today. */
  day: number;
  /** Index into `courses`. */
  course?: number;
  topic?: string;
  review?: boolean;
  /** The number of the lecture. */
  lecture?: number;
  minutes?: number;
  pages?: number[];
  status?: Status;
  /** Tasks with the same word are parts of one task. */
  split?: string;
}
export interface PlanSketch {
  n?: number;
  today: string;
  start?: number;
  /** Names, and the days until their exams. */
  courses: Array<[name: string, exam: number]>;
  tasks: TaskSketch[];
}

export const shiftDay = (day: string, count: number) => new Date(Date.parse(`${day}T00:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10);

/** A plan written in days from today. A higher `n` is a newer plan. */
export function makePlan({ n = 1, today, start = 0, courses, tasks }: PlanSketch): ServerPlan {
  const all = tasks.map((sketch, i) => {
    const course = sketch.course ?? 0;
    const [task_id, first] = [id('7', n * 1000 + i), tasks.findIndex((other) => sketch.split && other.split === sketch.split)];
    const task: ServerTask = {
      type: sketch.review ? 'review' : 'study',
      course_id: planCourseId(course + 1),
      course_name: courses[course][0],
      lecture_id: sketch.review ? null : planLectureId(sketch.lecture ?? course * 10 + 1),
      topic: sketch.review ? `Review ${courses[course][0]}` : (sketch.topic ?? `Topic ${i + 1}`),
      duration_minutes: sketch.minutes ?? 45,
      page_numbers: sketch.pages ?? [],
      source_task_id: first >= 0 ? id('7', n * 1000 + first) : task_id,
      task_id,
      completion_status: sketch.status ?? 'pending',
    };
    return { date: shiftDay(today, sketch.day), task };
  });
  const dates = [...new Set(all.map(({ date }) => date))].sort();
  return {
    plan_id: planId(n),
    start_date: shiftDay(today, start),
    created_at: new Date(Date.UTC(2026, 9, n, 9)).toISOString(),
    courses: courses.map(([course_name, exam], i) => ({
      course_id: planCourseId(i + 1),
      course_name,
      lecture_ids: [...new Set(all.flatMap(({ task }) => (task.course_id === planCourseId(i + 1) && task.lecture_id) || []))],
      exam_date: shiftDay(today, exam),
    })),
    schedule: dates.map((date) => {
      const own = all.filter((other) => other.date === date).map(({ task }) => task);
      return { date, total_minutes: own.reduce((sum, task) => sum + task.duration_minutes, 0), tasks: own };
    }),
  };
}

const TEXTS = {
  ar: {
    courses: ['هندسة البرمجيات', 'قواعد البيانات'],
    lectures: { 1: 'مقدمة في هندسة المتطلبات', 2: 'نماذج دورة حياة البرمجيات', 11: 'الفهرسة وبنية B+ Tree' },
    topics: ['أهداف هندسة المتطلبات وأصحاب المصلحة', 'Functional and non-functional requirements, with examples from real projects', 'كيف تختار الفهرس المناسب: B+ Tree أم Hash؟', 'نموذج الشلال والنماذج التكرارية', 'التطبيع حتى الشكل الثالث (3NF)'],
  },
  en: {
    courses: ['Software Engineering', 'Databases'],
    lectures: { 1: 'Introduction to requirements engineering', 2: 'Software life cycle models', 11: 'Indexing and B+ trees' },
    topics: ['Goals of requirements engineering and stakeholders', 'Functional and non-functional requirements, with examples from real projects', 'Choosing an index: B+ tree or hash?', 'أنواع المتطلبات مع أمثلة من مشاريع حقيقية', 'Normalization up to third normal form (3NF)'],
  },
} as const;

/** Two courses, tasks behind and ahead, a split task, a review, days without tasks. */
export function samplePlan(lang: 'ar' | 'en', today: string, n = 1): ServerPlan {
  const { courses, topics } = TEXTS[lang];
  return makePlan({
    n,
    today,
    start: -3,
    courses: [[courses[0], 9], [courses[1], 5]],
    tasks: [
      { day: -3, topic: topics[3], lecture: 2, pages: [1, 2, 3], status: 'completed' },
      { day: -1, course: 1, topic: topics[4], lecture: 11, pages: [4, 5], status: 'missed' },
      { day: 0, topic: topics[0], lecture: 1, minutes: 45, pages: [1, 2, 3, 4], status: 'completed' },
      { day: 0, topic: topics[1], lecture: 1, minutes: 30, pages: [5, 6, 7, 12], split: 'a' },
      { day: 0, course: 1, topic: topics[2], lecture: 11, minutes: 60, pages: [9] },
      { day: 1, topic: topics[1], lecture: 1, minutes: 25, pages: [5, 6, 7, 12], split: 'a' },
      { day: 4, course: 1, review: true, minutes: 90 },
      { day: 7, topic: topics[3], lecture: 2, minutes: 40, pages: [8, 9] },
      { day: 8, review: true, minutes: 60 },
    ],
  });
}

/** GET /api/lectures/names/ for the samples. `deleted`: lecture numbers that are gone. */
export function planLectures(lang: 'ar' | 'en', ids: string[], deleted: number[] = []) {
  const { courses, lectures } = TEXTS[lang];
  return Object.entries(lectures)
    .filter(([n]) => ids.includes(planLectureId(Number(n))) && !deleted.includes(Number(n)))
    .map(([n, lecture_name]) => ({ lecture_id: planLectureId(Number(n)), lecture_name, course_id: planCourseId(Number(n) > 10 ? 2 : 1), course_name: courses[Number(n) > 10 ? 1 : 0] }));
}
