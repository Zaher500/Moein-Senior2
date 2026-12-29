import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { isApiError } from '../../shared/api/errors';
import { queryKeys } from '../../shared/api/queryClient';
import { listPlans } from './api';
import { readMaking, writeDraft, writeMaking, type MakingPlan } from './deviceStorage';
import { madeBy } from './makePlan';
import { LAST, STUCK_AFTER } from './making';
import { getJob, type DeadlineCheck } from './newPlanApi';

export type JobState =
  /** `sure`: the server has it. Any status we don't know is still waiting. */
  | { kind: 'waiting'; sure: boolean; started: boolean }
  | { kind: 'ready'; planId: string }
  | { kind: 'noTime'; checks: DeadlineCheck[] }
  | { kind: 'failed' };

const SECOND = 1000;
/** How often it is asked for: often at first. Not while the page is hidden; when it is looked at again, at once. */
export const askEvery = (age: number) => (age < 180 * SECOND ? 5 * SECOND : age < STUCK_AFTER ? 15 * SECOND : 60 * SECOND);

/** Follows one plan being made: by its id, or, when the answer was lost, by the plan that appears in the list. */
export function usePlanJob(jobId: string | undefined, making: MakingPlan | null) {
  const lost = !jobId && !!making;
  return useQuery({
    queryKey: queryKeys.plans.job(jobId ?? `${LAST} ${making?.at}`),
    queryFn: async ({ signal }): Promise<JobState> => {
      if (!jobId) {
        const planId = madeBy(making!, await listPlans(signal));
        return planId ? { kind: 'ready', planId } : { kind: 'waiting', sure: false, started: false };
      }
      const job = await getJob(jobId, signal);
      if (job.status === 'completed' && job.plan_id) return { kind: 'ready', planId: job.plan_id };
      if (job.status === 'insufficient_time' || (job.status === 'failed' && job.error === 'insufficient_time')) return { kind: 'noTime', checks: job.deadline_checks ?? [] };
      if (job.status === 'failed') return { kind: 'failed' };
      return { kind: 'waiting', sure: true, started: job.status === 'processing' || job.status === 'retry_pending' };
    },
    enabled: !!jobId || lost,
    networkMode: 'always',
    staleTime: 0,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
    refetchInterval: ({ state }) => {
      const over = state.data ? state.data.kind !== 'waiting' : isApiError(state.error) && state.error.status === 404;
      return over ? false : askEvery(Date.now() - (making?.at ?? Date.now()));
    },
  });
}

/** It has ended. Only for the plan this browser waits for: an old address of a job changes nothing. */
export function settle(queryClient: QueryClient, userId: string, jobId: string | undefined, state: JobState) {
  const making = readMaking(userId);
  if (!making || making.jobId !== jobId) return;
  if (state.kind === 'ready') {
    writeMaking(userId, null);
    writeDraft(userId, null);
    void queryClient.invalidateQueries({ queryKey: queryKeys.plans.list() });
  } else if (state.kind !== 'waiting' && !making.over) writeMaking(userId, { ...making, over: true });
}

export const useSettle = (userId: string) => {
  const queryClient = useQueryClient();
  return (jobId: string | undefined, state: JobState) => settle(queryClient, userId, jobId, state);
};
