import { afterEach, describe, expect, it } from 'vitest';
import { createPlanServer, makePlan, samplePlan, type PlanSketch } from '../../test/planServer';
import type { Plan, PlanSummary } from './api';
import { addDays, dayOf, daysBetween, formatDay } from './planDates';
import { currentPlan, daysOf, examsOf, pageRanges, partsOf, progressOf, tasksOf } from './planProgress';

const TODAY = '2026-12-29';
/** As the server answers it. */
const answered = (sketch: Omit<PlanSketch, 'today'>): Plan => {
  const plan = makePlan({ today: TODAY, ...sketch });
  return createPlanServer([plan]).handle('GET', `/api/study-plans/${plan.plan_id}/`)!.body as Plan;
};

describe('days', () => {
  const zone = process.env.TZ;
  afterEach(() => {
    process.env.TZ = zone;
  });

  it.each(['Pacific/Kiritimati', 'Asia/Damascus', 'UTC', 'America/New_York', 'Pacific/Pago_Pago'])('in %s: today is the day on the clock there, and a day of the plan keeps its date', (name) => {
    process.env.TZ = name;
    expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(name);
    expect(dayOf(new Date(2026, 11, 29, 0, 0, 1))).toBe('2026-12-29');
    expect(dayOf(new Date(2026, 11, 29, 23, 59, 59))).toBe('2026-12-29');
    expect(formatDay('2026-12-29', 'en', 'weekday')).toBe('Tuesday 29 December');
    expect(formatDay('2027-01-01', 'ar', 'full')).toBe('1 يناير 2027');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    // Also over the nights when the clocks change.
    expect(daysBetween('2027-03-01', '2027-04-01')).toBe(31);
    expect(daysBetween('2026-10-01', '2026-11-30')).toBe(60);
    expect(daysBetween('2026-12-29', '2026-12-28')).toBe(-1);
  });
});

describe('progress', () => {
  it('the same as the server says, for every mix: a split task is done when all its parts are, and missed when one is', () => {
    const states = ['pending', 'completed', 'missed'] as const;
    for (const a of states)
      for (const b of states)
        for (const c of states) {
          const plan = answered({ courses: [['A', 5]], tasks: [{ day: 0, split: 'x', status: a }, { day: 1, split: 'x', status: b }, { day: 2, status: c }] });
          expect(progressOf(tasksOf(plan)), `${a} ${b} ${c}`).toEqual(plan.progress);
        }
  });

  it('no tasks: nothing done, and no division by zero', () => {
    expect(progressOf([])).toMatchObject({ total_tasks: 0, completion_percentage: 0 });
  });

  it('parts are numbered over the days; a task in one piece has none', () => {
    const plan = answered({ courses: [['A', 5]], tasks: [{ day: 0, split: 'x' }, { day: 0 }, { day: 3, split: 'x' }] });
    const [first, whole, second] = [0, 1, 2].map((i) => partsOf(plan).get(tasksOf(plan)[i].task_id));
    expect([first, whole, second]).toEqual([{ part: 1, total: 2 }, undefined, { part: 2, total: 2 }]);
  });
});

describe('the current plan', () => {
  /** As it is in the list. */
  const plan = (n: number, exam: number, status: 'pending' | 'completed' | 'missed' = 'pending') => {
    const server = createPlanServer([makePlan({ today: TODAY, n, courses: [['A', exam]], tasks: [{ day: -1, status }] })]);
    return (server.handle('GET', '/api/study-plans/')!.body as { plans: PlanSummary[] }).plans[0];
  };

  it('the newest with an exam ahead and tasks that are not done', () => {
    const [done, over, running, older] = [plan(9, 4, 'completed'), plan(8, -1), plan(7, 4), plan(6, 9)];
    expect(currentPlan([done, over, running, older], TODAY)).toBe(running);
    expect(currentPlan([done, over], TODAY)).toBeUndefined();
  });

  it('an exam today still counts, and a missed task is not done', () => {
    const today = plan(1, 0, 'missed');
    expect(currentPlan([today], TODAY)).toBe(today);
    expect(currentPlan([today], addDays(TODAY, 1))).toBeUndefined();
  });

  it('the one on screen stays when its last task is done, but not when its exam is over', () => {
    const [done, older] = [plan(2, 4, 'completed'), plan(1, 9)];
    expect(currentPlan([done, older], TODAY)).toBe(older);
    expect(currentPlan([done, older], TODAY, done.plan_id)).toBe(done);
    expect(currentPlan([done, older], addDays(TODAY, 5), done.plan_id)).toBe(older);
  });
});

describe('days of a plan', () => {
  it('today is always there; exams are days too; the past comes latest first', () => {
    const plan = answered({ courses: [['A', 6], ['B', 0]], tasks: [{ day: -4 }, { day: -2 }, { day: 3 }] });
    const days = daysOf(plan, TODAY);
    expect(days.today).toMatchObject({ date: TODAY, tasks: [], exams: [{ name: 'B' }] });
    expect(days.coming.map((day) => [day.date, day.tasks.length, day.exams.length])).toEqual([['2027-01-01', 1, 0], ['2027-01-04', 0, 1]]);
    expect(days.past.map((day) => day.date)).toEqual(['2026-12-27', '2026-12-25']);
  });

  it('exams: the nearest first; the name comes from the tasks when the plan does not say it', () => {
    const plan = answered({ courses: [['Late', 9], ['Soon', 2]], tasks: [{ day: 0 }, { day: 0, course: 1 }] });
    for (const course of plan.generation_parameters.courses) delete course.course_name;
    expect(examsOf(plan).map((exam) => exam.name)).toEqual(['Soon', 'Late']);
  });

  it('the progress of the courses adds up to the whole, with split tasks and reviews', () => {
    const plan = createPlanServer([samplePlan('en', TODAY)]).handle('GET', `/api/study-plans/${samplePlan('en', TODAY).plan_id}/`)!.body as Plan;
    const [whole, courses] = [progressOf(tasksOf(plan)), examsOf(plan).map((exam) => exam.progress)];
    for (const key of ['total_tasks', 'completed_tasks', 'missed_tasks', 'pending_tasks'] as const) expect(courses.reduce((sum, course) => sum + course[key], 0)).toBe(whole[key]);
    expect(courses.map((course) => course.total_tasks)).toEqual([3, 5]);
  });

  it('the sample has everything the pages show', () => {
    const plan = createPlanServer([samplePlan('ar', TODAY)]).handle('GET', `/api/study-plans/${samplePlan('ar', TODAY).plan_id}/`)!.body as Plan;
    expect(plan.progress).toMatchObject({ total_tasks: 8, completed_tasks: 2, missed_tasks: 1 });
  });
});

it('pages are written as ranges', () => {
  expect([[], [5], [1, 2, 3], [7, 1, 2, 2, 12]].map(pageRanges)).toEqual([[], ['5'], ['1–3'], ['1–2', '7', '12']]);
});
