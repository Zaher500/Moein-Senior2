import type { QueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { queryKeys } from '../../shared/api/queryClient';
import { getSession } from '../auth/session';
import { isGone, getPlan, setTaskStatus, type Plan, type PlanSummary, type TaskStatus } from './api';
import { progressOf, tasksOf } from './planProgress';

// Saving "done", "not done" and "missed".
// - A task that is being saved shows a sign at once. Its mark changes only after the server has confirmed it.
// - One request at a time for each task, always with the latest choice. Different tasks do not wait for each other.

/** The latest choice for each task that is being saved. */
const wanted = new Map<string, TaskStatus>();
const listeners = new Set<() => void>();

function want(taskId: string, status: TaskStatus | null) {
  if (status) wanted.set(taskId, status);
  else wanted.delete(taskId);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** What the task is being changed to; undefined when nothing is being saved. */
export const useSaving = (taskId: string) => useSyncExternalStore(subscribe, () => wanted.get(taskId));

/** The sign is shown for at least this long: a quick answer must not make it flash. */
const MIN_SAVING_MS = 250;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export const currentUser = () => getSession()?.claims.userId;

/**
 * failed: it could not be saved, and may be tried again. gone: the plan was deleted. changed: the task is not in the plan
 * any more (rearranged in another tab), and the plan was loaded again.
 */
export type MarkOutcome = 'saved' | 'failed' | 'gone' | 'changed';

const running = new Map<string, Promise<MarkOutcome>>();
/** When every mark that is on its way has an answer. False when one of them could not be saved. */
export const marksSaved = async () => (await Promise.all(running.values())).every((outcome) => outcome === 'saved');

/** Saves the choice. */
export async function markTask(client: QueryClient, planId: string, taskId: string, status: TaskStatus): Promise<MarkOutcome> {
  const before = wanted.has(taskId);
  want(taskId, status);
  if (before) return 'saved'; // the loop that is running sends it next, and answers for it
  const saving = save(client, planId, taskId);
  running.set(taskId, saving);
  try {
    return await saving;
  } finally {
    running.delete(taskId);
  }
}

async function save(client: QueryClient, planId: string, taskId: string): Promise<MarkOutcome> {
  const user = currentUser();
  let known: Known;
  let sent: TaskStatus;
  /** There is nothing to save it in any more. */
  let lost: boolean;
  try {
    do {
      sent = wanted.get(taskId)!;
      const startedAt = Date.now();
      try {
        await setTaskStatus(planId, taskId, sent);
        known = sent;
      } catch {
        // Perhaps it was saved and only the answer was lost, or there is nothing to save it in any more: the plan knows.
        known = (await lookUp(planId, taskId)) ?? known;
      }
      lost = known === 'gone' || typeof known === 'object';
      await wait(MIN_SAVING_MS - (Date.now() - startedAt));
    } while (wanted.get(taskId) !== sent && currentUser() === user && !lost);

    if (currentUser() !== user) return 'saved'; // nobody is here to hear about it
    if (!known) return 'failed';
    const now = known;
    if (now === 'gone') await forgetGonePlan(client, planId);
    else await changePlan(client, planId, (old) => (typeof now === 'object' ? now : withStatus(old, taskId, now)));
    await wait(0); // the page hears about it in the next task; until then the sign stays
    if (now === 'gone') return now;
    return typeof now === 'object' ? 'changed' : now === sent ? 'saved' : 'failed';
  } finally {
    want(taskId, null);
  }
}

/** What the service says about a task: how it is marked, that its plan is gone, or the plan without it. Undefined: no answer. */
type Known = TaskStatus | 'gone' | Plan | undefined;

async function lookUp(planId: string, taskId: string): Promise<Known> {
  try {
    const plan = await getPlan(planId);
    return tasksOf(plan).find((task) => task.task_id === taskId)?.completion_status ?? plan;
  } catch (error) {
    return isGone(error) ? 'gone' : undefined;
  }
}

/** The service does not know the plan any more. Its row goes at once; its page asks again and says so. */
export async function forgetGonePlan(client: QueryClient, planId: string) {
  client.setQueryData<PlanSummary[]>(queryKeys.plans.list(), (old) => old?.filter((row) => row.plan_id !== planId));
  await reloadPlan(client, planId);
}

/** Asks the service again for the plan and the list. */
export const reloadPlan = (client: QueryClient, planId: string) =>
  Promise.all([queryKeys.plans.detail(planId), queryKeys.plans.list()].map((queryKey) => client.invalidateQueries({ queryKey, exact: true })));

/** Changes the loaded plan, and its progress in the list. */
export async function changePlan(client: QueryClient, planId: string, change: (old: Plan) => Plan) {
  const [plan, list] = [queryKeys.plans.detail(planId), queryKeys.plans.list()];
  // An answer that is on its way may be older than this. (One that is awaited for the first time must still come.)
  await Promise.all([plan, list].map((queryKey) => client.getQueryData(queryKey) && client.cancelQueries({ queryKey, exact: true })));
  const changed = client.setQueryData<Plan>(plan, (old) => old && change(old));
  if (!changed) return;
  client.setQueryData<PlanSummary[]>(list, (old) => old?.map((row) => (row.plan_id === planId ? { ...row, progress: changed.progress } : row)));
}

/** The plan with this mark, and the progress that follows from it. */
function withStatus(plan: Plan, taskId: string, status: TaskStatus): Plan {
  const schedule = plan.schedule.map((day) => ({
    ...day,
    tasks: day.tasks.map((task) => (task.task_id === taskId ? { ...task, completion_status: status } : task)),
  }));
  return { ...plan, schedule, progress: progressOf(schedule.flatMap((day) => day.tasks)) };
}
