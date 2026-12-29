import { useSyncExternalStore } from 'react';
import { isApiError } from '../../shared/api/errors';
import { subscribeSessionEnded } from '../auth/session';
import { listPlans, type PlanSummary } from './api';
import { readMaking, writeDraft, writeMaking, type MakingPlan } from './deviceStorage';
import { lecturesIn, requestOf, type PlanDraft } from './draft';
import { holdsBack } from './making';
import { generatePlan } from './newPlanApi';

// Making a plan costs money and every request makes another one, so one press sends one request, and nothing sends
// it again by itself:
// - What was asked for is written down before it is sent. A lost answer, or a tab that is closed meanwhile, then
//   leaves "being prepared, we are not sure" behind, not a button that makes a second plan.
// - Before a new try the plans are looked at: one that was made after all is opened, not made twice.

export type MakeOutcome =
  /** The server has it; or it was sent and nobody knows (`jobId` is missing). */
  | { making: MakingPlan }
  /** An earlier request had arrived: this is its plan. */
  | { planId: string }
  /** The text of this lecture is not ready. Nothing was made. */
  | { notReady: string }
  /** notSent: it never left. refused: the server said no. */
  | { problem: 'notSent' | 'refused' };

/** The plan a lost request made, if it is there. */
export const madeBy = (making: MakingPlan, plans: readonly PlanSummary[]) =>
  plans.find(
    (plan) =>
      !making.before.includes(plan.plan_id) &&
      plan.start_date === making.start &&
      plan.courses.length === making.courseIds.length &&
      plan.courses.every((course) => making.courseIds.includes(course.course_id)),
  )?.plan_id;

let running: Promise<MakeOutcome> | null = null;
const listeners = new Set<() => void>();
function run(next: typeof running) {
  running = next;
  listeners.forEach((listener) => listener());
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
/** The request is on its way. */
export const useSendingPlan = () => useSyncExternalStore(subscribe, () => !!running);
const forget = () => run(null);

export function makePlan(userId: string, draft: PlanDraft, today: string): Promise<MakeOutcome> {
  if (running) return running;
  subscribeSessionEnded(forget); // the same listener is kept once
  const mine = send(userId, draft, today).finally(() => {
    if (running === mine) run(null);
  });
  run(mine);
  return mine;
}

async function send(userId: string, draft: PlanDraft, today: string): Promise<MakeOutcome> {
  let plans: PlanSummary[];
  try {
    plans = await listPlans();
  } catch {
    return { problem: 'notSent' };
  }
  const earlier = readMaking(userId);
  const late = earlier && !earlier.jobId && madeBy(earlier, plans);
  if (late) {
    writeMaking(userId, null);
    writeDraft(userId, null);
    return { planId: late };
  }
  // Asked for in another tab, a moment ago.
  if (holdsBack(earlier)) return { making: earlier };

  const request = requestOf(draft, today);
  const making: MakingPlan = {
    at: Date.now(),
    lectures: lecturesIn(draft),
    start: request.start_date,
    courseIds: draft.courses.map((course) => course.id),
    before: plans.map((plan) => plan.plan_id),
  };
  writeMaking(userId, making);
  const accepted = (jobId: string) => {
    const known = { ...making, jobId };
    writeMaking(userId, known);
    return { making: known };
  };
  try {
    const { job_id } = await generatePlan(request);
    return job_id ? accepted(job_id) : { making };
  } catch (error) {
    if (!isApiError(error)) throw error;
    const { status, message, body } = error;
    const { job_id, lecture_id } = (body ?? {}) as { job_id?: string; lecture_id?: string };
    // Not in the queue yet, but the job is there: the service's recovery command sends it on.
    if (job_id) return accepted(job_id);
    // A 5xx of the gateway, or no answer at all: it may have arrived. This one says itself that nothing was made.
    const refused = (status >= 400 && status < 500) || message === 'Unable to prepare study plan job';
    if (!refused) return { making };
    writeMaking(userId, earlier);
    return status === 409 && lecture_id ? { notReady: lecture_id } : { problem: 'refused' };
  }
}
