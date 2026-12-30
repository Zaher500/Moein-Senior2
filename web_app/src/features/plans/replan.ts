import type { QueryClient } from '@tanstack/react-query';
import { isApiError } from '../../shared/api/errors';
import { queryKeys } from '../../shared/api/queryClient';
import { isGone, getPlan, replanPlan, type Plan, type PlanTask, type ReplanCheck } from './api';
import { addDays, daysBetween } from './planDates';
import { MAX_MINUTES, MIN_MINUTES } from './planTime';
import { minutesOf, tasksOf } from './planProgress';
import { changePlan, currentUser, marksSaved } from './taskMarks';

// Rearranging a plan: the service moves every unfinished task of the exams ahead to the days from `replanDate` on.
// (Personalized_Study_Plan_service/study_plan/services/replanner.py)

/** Today, or the first day of a plan that has not begun. The service would take its own day, which may be another one. */
export const replanDate = (plan: Pick<Plan, 'start_date'>, today: string) => (plan.start_date > today ? plan.start_date : today);

const unfinished = (task: PlanTask) => task.completion_status !== 'completed';
/** Whether a task moves: it is not done, and its exam is after this day. */
function movesFrom(plan: Plan, date: string) {
  const exams = new Map(plan.generation_parameters.courses.map((course) => [course.course_id, course.exam_date]));
  return (task: PlanTask) => unfinished(task) && (exams.get(task.course_id) ?? '') > date;
}

export interface Replan {
  /** What it would move. */
  moves: PlanTask[];
  /** Those of them that are left from days before today: the reason to offer it. */
  late: PlanTask[];
  /** Left from days before today, and their exam is today or over: they stay there. */
  tooLate: PlanTask[];
}
export function replanOf(plan: Plan, today: string): Replan {
  const moving = movesFrom(plan, replanDate(plan, today));
  const past = plan.schedule.filter((day) => day.date < today).flatMap((day) => day.tasks);
  return {
    moves: tasksOf(plan).filter(moving),
    late: past.filter(moving),
    tooLate: past.filter((task) => unfinished(task) && !moving(task)),
  };
}

/** What stays on a day (it is done, or its exam is over) takes its time from that day. For each check: so many minutes on each day until its exam. */
function takenUntilExams(plan: Plan, date: string, checks: readonly ReplanCheck[]): number[][] {
  const moving = movesFrom(plan, date);
  const taken = new Map(plan.schedule.map((day) => [day.date, minutesOf(day.tasks.filter((task) => !moving(task)))]));
  return checks.map((check) => Array.from({ length: Math.max(0, daysBetween(date, check.exam_date)) }, (_, i) => taken.get(addDays(date, i)) ?? 0));
}
const shortage = (check: ReplanCheck, taken: number[], minutes: number) => Math.max(0, check.required_minutes - taken.reduce((sum, used) => sum + Math.max(0, minutes - used), 0));

/** The same checks for another daily time. */
export function checksWith(plan: Plan, date: string, checks: readonly ReplanCheck[], minutes: number): ReplanCheck[] {
  const taken = takenUntilExams(plan, date, checks);
  return checks.map((check, i) => ({ ...check, shortage_minutes: shortage(check, taken[i], minutes) }));
}

/**
 * The smallest daily time that is enough for all exams together, in steps of 5 minutes; null when no day is long
 * enough. It is not one division (see above), so the times are tried, from the shortest on.
 */
export function enoughDaily(plan: Plan, date: string, checks: readonly ReplanCheck[]): number | null {
  const taken = takenUntilExams(plan, date, checks);
  for (let minutes = MIN_MINUTES; minutes <= MAX_MINUTES; minutes += 5) {
    if (checks.every((check, i) => !shortage(check, taken[i], minutes))) return minutes;
  }
  return null;
}

export type ReplanOutcome =
  | 'done'
  /** Too little time before these exams. Nothing was moved. */
  | { short: ReplanCheck[] }
  /** Something else changed the plan meanwhile. It is loaded again; nothing was moved. */
  | 'changed'
  | 'gone'
  /** A mark that was on its way could not be saved: its task would be moved though the student has done it. */
  | 'marks'
  | 'failed'
  /** No answer, and the plan could not be read either. */
  | 'unsure';

/** After a lost answer the service may still be saving. */
const SAVING_MS = 1000;

/** `unsure`: the time before nobody knew. It is looked up first, and only sent again when it had not arrived. */
export async function replan(client: QueryClient, planId: string, today: string, minutes: number, unsure: boolean): Promise<ReplanOutcome> {
  if (!(await marksSaved())) return 'marks';
  const user = currentUser();
  const plan = client.getQueryData<Plan>(queryKeys.plans.detail(planId));
  if (!plan) return 'gone';
  const date = replanDate(plan, today);
  const take = async (now: Plan) => {
    if (currentUser() === user) await changePlan(client, planId, () => now);
  };
  /** What became of a request without an answer: the plan keeps a list of the times it was rearranged. */
  const lookUp = async (): Promise<ReplanOutcome> => {
    try {
      const now = await getPlan(planId);
      await take(now);
      const last = now.replan_history?.at(-1);
      if ((now.replan_history?.length ?? 0) <= (plan.replan_history?.length ?? 0)) return 'failed';
      return last?.replan_date === date && last.daily_study_minutes === minutes ? 'done' : 'changed';
    } catch (error) {
      return isGone(error) ? 'gone' : 'unsure';
    }
  };
  if (unsure) {
    const outcome = await lookUp();
    if (outcome !== 'failed') return outcome;
  }
  try {
    await take(await replanPlan(planId, date, minutes));
    return 'done';
  } catch (error) {
    // Not the service's: our own code failed, perhaps after the plan was saved. The plan knows.
    if (!isApiError(error)) return lookUp();
    const { status, body } = error;
    if (status === 404) return 'gone';
    if (status === 409) {
      const checks = (body as { deadline_checks?: ReplanCheck[] } | undefined)?.deadline_checks;
      if (checks) return checks.some((check) => check.shortage_minutes > 0) ? { short: checks } : 'failed';
      const outcome = await lookUp();
      return outcome === 'failed' || outcome === 'done' ? 'changed' : outcome;
    }
    if (status >= 400 && status < 500) return 'failed';
    await new Promise((resolve) => setTimeout(resolve, SAVING_MS));
    return lookUp();
  }
}
