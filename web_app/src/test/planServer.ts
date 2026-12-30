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
  /** 120 when it is not there. */
  daily_minutes?: number;
  replan_history?: Array<{ replan_date: string; remaining_minutes: number; daily_study_minutes: number; saved_at: string }>;
}

export interface ServerJob {
  job_id: string;
  status: string;
  plan_id: string | null;
  deadline_checks?: Array<{ exam_date: string; required_minutes: number; available_minutes: number; missing_minutes: number }>;
  error?: string;
  /** What was asked for. Not in the answer. */
  request: { start_date: string; daily_study_minutes: number; courses: Array<{ course_id: string; lecture_ids: string[]; exam_date: string; knowledge_level: string }> };
}

export interface PlanReply {
  status: number;
  body: unknown;
}

const id = (group: string, n: number) => `${group}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const planId = (n: number) => id('9', n);
export const jobId = (n: number) => id('8', n);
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

/** services/replanner.py, step by step. */
export function replanSchedule(plan: ServerPlan, replan_date: string, daily: number) {
  const exam = new Map(plan.courses.map((course) => [course.course_id, course.exam_date]));
  const kept = new Map<string, ServerTask[]>();
  const remaining: Array<{ task: ServerTask; deadline: string; day: string; left: number; used: boolean }> = [];
  const add = (days: Map<string, ServerTask[]>, day: string, task: ServerTask) => days.set(day, [...(days.get(day) ?? []), task]);
  for (const { date, tasks } of plan.schedule) {
    for (const task of tasks) {
      const deadline = exam.get(task.course_id)!;
      if (task.completion_status === 'completed' || deadline <= replan_date) add(kept, date, task);
      else remaining.push({ task, deadline, day: date, left: task.duration_minutes, used: false });
    }
  }
  if (!remaining.length) return { schedule: plan.schedule, remaining_minutes: 0 };
  remaining.sort((a, b) => a.deadline.localeCompare(b.deadline) || Number(a.task.type === 'review') - Number(b.task.type === 'review') || a.day.localeCompare(b.day));
  const sum = (items: number[]) => items.reduce((all, one) => all + one, 0);
  const free = (day: string) => Math.max(0, daily - sum((kept.get(day) ?? []).map((task) => task.duration_minutes)));
  const capacity = (end: string, from: string) => {
    let total = 0;
    for (let day = from; day < end; day = shiftDay(day, 1)) total += free(day);
    return total;
  };
  const deadlines = (items: typeof remaining) => [...new Set(items.map((item) => item.deadline))].sort();
  const deadline_checks = deadlines(remaining).map((exam_date) => {
    const required_minutes = sum(remaining.filter((item) => item.deadline <= exam_date).map((item) => item.left));
    const available_minutes = capacity(exam_date, replan_date);
    return { exam_date, required_minutes, available_minutes, shortage_minutes: Math.max(0, required_minutes - available_minutes) };
  });
  if (deadline_checks.some((check) => check.shortage_minutes > 0)) return { deadline_checks };
  const remaining_minutes = sum(remaining.map((item) => item.left));
  const planned = new Map<string, ServerTask[]>();
  const last = deadlines(remaining).at(-1)!;
  let parts = 0;
  for (let day = replan_date; day < last && remaining.some((item) => item.left > 0); day = shiftDay(day, 1)) {
    const room = free(day);
    if (!room) continue;
    const active = remaining.filter((item) => item.left > 0);
    const daysLeft = (Date.parse(last) - Date.parse(day)) / 86_400_000;
    const average = Math.ceil(sum(active.map((item) => item.left)) / daysLeft / 5) * 5;
    const urgent = Math.max(0, ...deadlines(active).map((deadline) => sum(active.filter((item) => item.deadline <= deadline).map((item) => item.left)) - capacity(deadline, shiftDay(day, 1))));
    let target = Math.min(room, Math.max(average, urgent));
    if (target < active[0].left && active[0].left <= room) target = active[0].left;
    for (const item of active) {
      if (!target) break;
      const amount = Math.min(target, item.left);
      const task: ServerTask = { ...item.task, duration_minutes: amount, completion_status: 'pending' };
      if (item.used) task.task_id = `${item.task.task_id.slice(0, 24)}${String(++parts).padStart(4, 'a')}${item.task.task_id.slice(28)}`;
      item.used = true;
      add(planned, day, task);
      item.left -= amount;
      target -= amount;
    }
  }
  if (remaining.some((item) => item.left > 0)) return { deadline_checks };
  const schedule = [...new Set([...kept.keys(), ...planned.keys()])].sort().map((date) => {
    const tasks = [...(kept.get(date) ?? []), ...(planned.get(date) ?? [])];
    return { date, total_minutes: sum(tasks.map((task) => task.duration_minutes)), tasks };
  });
  return { schedule, remaining_minutes };
}

export function createPlanServer(plans: ServerPlan[] = []) {
  const state = {
    /** In any order: the list answers newest first. */
    plans: [...plans],
    /** Every change that arrived: [task id, status]. */
    marks: [] as Array<[string, string]>,
    /** Every request to rearrange a plan. */
    replans: [] as Array<{ replan_date: string; daily_study_minutes: number }>,
    /** Every plan that was asked for, oldest first. A test moves them on: `job.status = ...`, or finish(job). */
    jobs: [] as ServerJob[],
    /** The ids of lectures whose text is not there yet. */
    notReady: [] as string[],
    /** course id → name, for the plans that are made here. */
    names: new Map<string, string>(),
  };
  const shared = (plan: ServerPlan) => ({
    plan_id: plan.plan_id,
    status: 'ready',
    start_date: plan.start_date,
    total_courses: plan.courses.length,
    courses: plan.courses.map(({ course_id, course_name, exam_date }) => ({ course_id, course_name, exam_date })),
    total_required_minutes: plan.schedule.reduce((sum, day) => sum + day.total_minutes, 0),
    created_at: plan.created_at,
    updated_at: plan.created_at,
    progress: progressOf(plan),
  });
  const missing = (what: string): PlanReply => ({ status: 404, body: { error: `${what} not found` } });

  /** generate_study_plan, as far as the app can see it. */
  function generate(body: Record<string, unknown>): PlanReply {
    const { start_date, daily_study_minutes, courses } = body as unknown as ServerJob['request'];
    const refused = (error: string): PlanReply => ({ status: 400, body: { error } });
    if (!Number.isInteger(daily_study_minutes) || daily_study_minutes < 5 || daily_study_minutes > 1440) return refused('daily_study_minutes must be between 5 and 1440');
    if (!courses?.length || courses.length > 10 || new Set(courses.map((course) => course.course_id)).size < courses.length) return refused('courses');
    if (courses.some((course) => !(course.exam_date > start_date))) return refused('Exam date must be after start_date');
    if (courses.some((course) => !['beginner', 'intermediate', 'advanced'].includes(course.knowledge_level) || !course.lecture_ids.length)) return refused('Invalid course');
    const lectures = courses.flatMap((course) => course.lecture_ids);
    if (lectures.length > 20) return refused('Maximum 20 lectures per request');
    const lecture_id = lectures.find((one) => state.notReady.includes(one));
    if (lecture_id) return { status: 409, body: { error: 'Lecture text is not ready', lecture_id } };
    const job: ServerJob = { job_id: jobId(state.jobs.length + 1), status: 'queued', plan_id: null, request: { start_date, daily_study_minutes, courses } };
    state.jobs.push(job);
    return { status: 202, body: { job_id: job.job_id, message: 'Study plan generation submitted' } };
  }

  /** The worker is done: the plan is there, one task for each lecture, from the first day on. */
  function finish(job: ServerJob = state.jobs.at(-1)!) {
    const { start_date, courses } = job.request;
    const n = 100 + state.jobs.indexOf(job);
    const tasks = courses.flatMap((course) => course.lecture_ids.map((lecture_id) => ({ course, lecture_id })));
    state.plans.push({
      plan_id: planId(n),
      start_date,
      created_at: new Date(Date.UTC(2026, 11, 1, n)).toISOString(),
      courses: courses.map(({ course_id, lecture_ids, exam_date }) => ({ course_id, lecture_ids, exam_date, course_name: state.names.get(course_id) ?? '' })),
      schedule: tasks.map(({ course, lecture_id }, i) => ({
        date: shiftDay(start_date, i),
        total_minutes: 45,
        tasks: [{ type: 'study', course_id: course.course_id, course_name: state.names.get(course.course_id) ?? '', lecture_id, topic: `Topic ${i + 1}`, duration_minutes: 45, page_numbers: [], source_task_id: id('7', n * 1000 + i), task_id: id('7', n * 1000 + i), completion_status: 'pending' }],
      })),
    });
    Object.assign(job, { status: 'completed', plan_id: planId(n) });
  }

  const whole = (plan: ServerPlan) => {
    const generation_parameters = { start_date: plan.start_date, daily_study_minutes: plan.daily_minutes ?? 120, courses: plan.courses.map((course) => ({ ...course, knowledge_level: 'medium' })) };
    return structuredClone({ ...shared(plan), student_id: 's1', schedule: plan.schedule, generation_parameters, generation_job_id: null, ...(plan.replan_history && { replan_history: plan.replan_history }) });
  };

  /** replan_saved_study_plan. */
  function replan(wanted: string, body: Record<string, unknown>): PlanReply {
    const plan = state.plans.find((other) => other.plan_id === wanted);
    if (!plan) return missing('Study plan');
    const { replan_date, daily_study_minutes = plan.daily_minutes ?? 120 } = body as { replan_date: string; daily_study_minutes?: number };
    state.replans.push({ replan_date, daily_study_minutes });
    if (!Number.isInteger(daily_study_minutes) || daily_study_minutes < 5 || daily_study_minutes > 1440) return { status: 400, body: { error: 'daily_study_minutes must be between 5 and 1440' } };
    if (!/^\d{4}-\d\d-\d\d$/.test(replan_date ?? '')) return { status: 400, body: { error: 'Invalid replan_date. Use YYYY-MM-DD' } };
    if (replan_date < plan.start_date) return { status: 400, body: { error: 'Replan date cannot be before original start date' } };
    const result = replanSchedule(plan, replan_date, daily_study_minutes);
    if (!result.schedule) return { status: 409, body: { status: 'insufficient_time', message: 'Not enough time before exams', deadline_checks: result.deadline_checks } };
    plan.schedule = result.schedule;
    plan.daily_minutes = daily_study_minutes;
    plan.replan_history = [...(plan.replan_history ?? []), { replan_date, remaining_minutes: result.remaining_minutes, daily_study_minutes, saved_at: new Date(Date.UTC(2026, 11, 1, state.replans.length)).toISOString() }];
    return { status: 200, body: { message: 'Study plan replanned successfully', plan: whole(plan) } };
  }

  function handle(method: string, url: string, body: Record<string, unknown> = {}): PlanReply | null {
    if (url === '/api/study-plans/generate/') return method === 'POST' ? generate(body) : null;
    const [, wanted] = url.match(/^\/api\/study-plans\/jobs\/([^/]+)\/$/) ?? [];
    if (wanted) {
      const job = state.jobs.find((other) => other.job_id === wanted);
      return job ? { status: 200, body: { ...job, request: undefined } } : missing('Study plan job');
    }
    const [, doomed] = url.match(/^\/api\/study-plans\/([^/]+)\/delete\/$/) ?? [];
    if (doomed) {
      const at = state.plans.findIndex((other) => other.plan_id === doomed);
      if (at < 0) return missing('Study plan');
      state.plans.splice(at, 1);
      return { status: 204, body: null };
    }
    const [, moved] = url.match(/^\/api\/study-plans\/([^/]+)\/replan\/$/) ?? [];
    if (moved) return replan(moved, body);
    const [, one, task] = url.match(/^\/api\/study-plans\/(?:([^/]+)\/(?:tasks\/([^/]+)\/)?)?$/) ?? [];
    if (method === 'GET' && !one) {
      const newest = [...state.plans].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 20);
      return { status: 200, body: { count: newest.length, plans: newest.map(shared) } };
    }
    const plan = state.plans.find((other) => other.plan_id === one);
    if (!plan) return missing('Study plan');
    if (method === 'GET') return { status: 200, body: whole(plan) };
    if (method !== 'PATCH' || !task) return null;
    const found = plan.schedule.flatMap((day) => day.tasks).find((other) => other.task_id === task);
    if (!found) return missing('Study task');
    const completion_status = body.completion_status as Status;
    if (!['pending', 'completed', 'missed'].includes(completion_status)) return { status: 400, body: { completion_status: ['Not a valid choice.'] } };
    state.marks.push([task, completion_status]);
    found.completion_status = completion_status;
    return { status: 200, body: { message: 'Study task updated successfully', plan_id: one, task_id: task, completion_status } };
  }
  return { state, handle, finish };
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
