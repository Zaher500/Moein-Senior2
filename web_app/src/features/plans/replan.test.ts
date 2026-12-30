import { describe, expect, it } from 'vitest';
import { createPlanServer, makePlan, planId, replanSchedule, shiftDay, type PlanSketch, type ServerPlan, type TaskSketch } from '../../test/planServer';
import type { Plan } from './api';
import { enoughDaily, replanDate, replanOf } from './replan';

const today = '2026-12-29';
const asPlan = (plan: ServerPlan) => createPlanServer([plan]).handle('GET', `/api/study-plans/${plan.plan_id}/`)!.body as Plan;
const plan = (sketch: Omit<PlanSketch, 'today'>) => makePlan({ today, ...sketch });
const topics = (tasks: { topic: string }[]) => tasks.map((task) => task.topic);

describe('what would be moved', () => {
  const sample = plan({
    start: -5,
    courses: [['Ahead', 5], ['Today', 0], ['Over', -1]],
    tasks: [
      { day: -3, topic: 'late' },
      { day: -3, topic: 'missed', status: 'missed' },
      { day: -3, topic: 'done', status: 'completed' },
      { day: -2, course: 1, topic: 'exam today' },
      { day: -2, course: 2, topic: 'exam over', status: 'missed' },
      { day: 0, topic: 'today' },
      { day: 2, topic: 'coming' },
    ],
  });
  it('unfinished tasks of the exams ahead; what is left from an exam today or before stays', () => {
    const found = replanOf(asPlan(sample), today);
    expect(topics(found.moves)).toEqual(['late', 'missed', 'today', 'coming']);
    expect(topics(found.late)).toEqual(['late', 'missed']);
    expect(topics(found.tooLate)).toEqual(['exam today', 'exam over']);
  });
  it('the service agrees: these move, and nothing else', () => {
    const { schedule } = replanSchedule(sample, today, 120);
    const past = schedule!.filter((day) => day.date < today).flatMap((day) => topics(day.tasks));
    expect(past).toEqual(['done', 'exam today', 'exam over']);
  });
  it('a plan that has not begun is rearranged from its first day', () => {
    expect(replanDate({ start_date: '2027-01-03' }, today)).toBe('2027-01-03');
    expect(replanDate({ start_date: '2026-12-01' }, today)).toBe(today);
  });
});

describe('the smallest daily time that is enough', () => {
  const least = (server: ServerPlan, date = today) => {
    const checks = replanSchedule(server, date, 5).deadline_checks;
    return checks ? enoughDaily(asPlan(server), date, checks) : 5;
  };
  it('what is done today already takes its time from today', () => {
    // 100 minutes in two days, 60 done today: 50 a day would leave today nothing.
    expect(least(plan({ courses: [['A', 2]], tasks: [{ day: 0, minutes: 60, status: 'completed' }, { day: 0, minutes: 100 }] }))).toBe(80);
    expect(least(plan({ courses: [['A', 2]], tasks: [{ day: 0, minutes: 100 }] }))).toBe(50);
    // Too much is done today: it all has to go into tomorrow.
    expect(least(plan({ courses: [['A', 2]], tasks: [{ day: 0, minutes: 300, status: 'completed' }, { day: 0, minutes: 100 }] }))).toBe(100);
  });
  it('the hardest exam decides; a whole day may not be enough', () => {
    expect(least(plan({ courses: [['A', 1], ['B', 10]], tasks: [{ day: 0, minutes: 200 }, { day: 0, course: 1, minutes: 200 }] }))).toBe(200);
    expect(least(plan({ courses: [['A', 1]], tasks: [{ day: 0, minutes: 1440 }] }))).toBe(1440);
    expect(least(plan({ courses: [['A', 1]], tasks: [{ day: 0, minutes: 1441 }] }))).toBeNull();
  });

  it('against the service itself, for 1500 plans at random: it takes this time, and not 5 minutes less', () => {
    let seed = 7;
    const random = (from: number, to: number) => {
      seed = (seed * 16807) % 2147483647;
      return from + (seed % (to - from + 1));
    };
    const seen = { some: 0, none: 0, least: 0 };
    for (let round = 0; round < 1500; round++) {
      const courses: PlanSketch['courses'] = Array.from({ length: random(1, 4) }, (_, i) => [`C${i}`, random(-2, 14)]);
      const heavy = random(0, 9) === 0 ? 20 : 1;
      const tasks: TaskSketch[] = Array.from({ length: random(1, 14) }, () => {
        const course = random(0, courses.length - 1);
        return { course, day: random(-6, 10), minutes: random(1, 40) * heavy * random(1, 4), status: (['pending', 'completed', 'missed'] as const)[random(0, 2)], review: random(0, 4) === 0 };
      });
      const server = plan({ start: random(-8, 3), courses, tasks });
      const date = replanDate(server, today);
      const takes = (minutes: number) => !!replanSchedule(server, date, minutes).schedule;
      const minutes = least(server, date);
      if (minutes === null) {
        seen.none++;
        expect(takes(1440), `round ${round}`).toBe(false);
        continue;
      }
      expect(minutes % 5).toBe(0);
      expect(takes(minutes), `round ${round}: ${minutes}`).toBe(true);
      if (minutes === 5) seen.least++;
      else {
        seen.some++;
        expect(takes(minutes - 5), `round ${round}: ${minutes - 5}`).toBe(false);
      }
    }
    // The cases are really different ones.
    expect(Math.min(seen.some, seen.none, seen.least)).toBeGreaterThan(20);
  });
});

it('the mock service loses no minute, moves nothing that is done, and keeps every id once', () => {
  const server = plan({ start: -3, courses: [['A', 4], ['B', 8]], tasks: [{ day: -2, minutes: 90, status: 'missed' }, { day: -1, course: 1, minutes: 200 }, { day: 0, minutes: 30, status: 'completed' }, { day: 3, course: 1, minutes: 45 }] });
  const all = (days: ServerPlan['schedule']) => days.flatMap((day) => day.tasks);
  const { schedule } = replanSchedule(server, today, 60);
  const sum = (days: ServerPlan['schedule']) => all(days).reduce((total, task) => total + task.duration_minutes, 0);
  expect(sum(schedule!)).toBe(sum(server.schedule));
  expect(new Set(all(schedule!).map((task) => task.task_id)).size).toBe(all(schedule!).length);
  expect(schedule!.every((day) => day.date >= today && day.date < shiftDay(today, 8) && day.total_minutes <= 60)).toBe(true);
  expect(planId(1)).toBe(server.plan_id);
});
