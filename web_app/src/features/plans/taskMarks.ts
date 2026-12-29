import type { QueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { queryKeys } from '../../shared/api/queryClient';
import { getSession } from '../auth/session';
import { getPlan, setTaskStatus, type Plan, type PlanSummary, type TaskStatus } from './api';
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

const running = new Map<string, Promise<boolean>>();
/** When every mark that is on its way has an answer. False when one of them could not be saved. */
export const marksSaved = async () => (await Promise.all(running.values())).every(Boolean);

/** Saves the choice. False when it could not be saved. */
export async function markTask(client: QueryClient, planId: string, taskId: string, status: TaskStatus): Promise<boolean> {
  const before = wanted.has(taskId);
  want(taskId, status);
  if (before) return true; // the loop that is running sends it next, and answers for it
  const saving = save(client, planId, taskId);
  running.set(taskId, saving);
  try {
    return await saving;
  } finally {
    running.delete(taskId);
  }
}

async function save(client: QueryClient, planId: string, taskId: string): Promise<boolean> {
  const user = currentUser();
  let confirmed: TaskStatus | undefined;
  let sent: TaskStatus;
  do {
    sent = wanted.get(taskId)!;
    const startedAt = Date.now();
    try {
      await setTaskStatus(planId, taskId, sent);
      confirmed = sent;
    } catch {
      // Perhaps it was saved and only the answer was lost: the plan knows.
      confirmed = (await statusNow(planId, taskId)) ?? confirmed;
    }
    await wait(MIN_SAVING_MS - (Date.now() - startedAt));
  } while (wanted.get(taskId) !== sent && currentUser() === user);

  if (confirmed && currentUser() === user) {
    await writeStatus(client, planId, taskId, confirmed);
    await wait(0); // the page hears about it in the next task; until then the sign stays
  }
  want(taskId, null);
  return confirmed === sent || currentUser() !== user;
}

async function statusNow(planId: string, taskId: string): Promise<TaskStatus | undefined> {
  const plan = await getPlan(planId).catch(() => null);
  return plan ? tasksOf(plan).find((task) => task.task_id === taskId)?.completion_status : undefined;
}

/** Into the loaded plan and the list, with the progress that follows from it. */
async function writeStatus(client: QueryClient, planId: string, taskId: string, status: TaskStatus) {
  await changePlan(client, planId, (old) => withStatus(old, taskId, status));
}

/** Changes the loaded plan, and its progress in the list. */
export async function changePlan(client: QueryClient, planId: string, change: (old: Plan) => Plan) {
  const [plan, list] = [queryKeys.plans.detail(planId), queryKeys.plans.list()];
  // An answer that is on its way may be older than this. (One that is awaited for the first time must still come.)
  await Promise.all([plan, list].map((queryKey) => client.getQueryData(queryKey) && client.cancelQueries({ queryKey, exact: true })));
  const changed = client.setQueryData<Plan>(plan, (old) => old && change(old));
  if (!changed) return;
  client.setQueryData<PlanSummary[]>(list, (old) => old?.map((row) => (row.plan_id === planId ? { ...row, progress: changed.progress } : row)));
}

export function withStatus(plan: Plan, taskId: string, status: TaskStatus): Plan {
  const schedule = plan.schedule.map((day) => ({
    ...day,
    tasks: day.tasks.map((task) => (task.task_id === taskId ? { ...task, completion_status: status } : task)),
  }));
  return { ...plan, schedule, progress: progressOf(schedule.flatMap((day) => day.tasks)) };
}
