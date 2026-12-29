import { useQueries, useQuery } from '@tanstack/react-query';
import { queryKeys } from '../../shared/api/queryClient';
import { getPlan, lectureNames, listPlans, type Plan } from './api';
import { tasksOf } from './planProgress';

// Without a connection a request fails at once, so the page can say so; the default would wait without a word.
// When the connection is back, it is asked again.
const OFFLINE = { networkMode: 'always', refetchOnReconnect: true } as const;

/** It failed, also while it is tried again. */
export const failedOnce = (query: { failureCount: number; errorUpdateCount: number }) => query.failureCount > 0 || query.errorUpdateCount > 0;

export const usePlans = () => useQuery({ ...OFFLINE, queryKey: queryKeys.plans.list(), queryFn: ({ signal }) => listPlans(signal) });

const planQuery = (planId: string) => ({ ...OFFLINE, queryKey: queryKeys.plans.detail(planId), queryFn: ({ signal }: { signal: AbortSignal }) => getPlan(planId, signal) });

export const usePlan = (planId: string, enabled: boolean) => useQuery({ ...planQuery(planId), enabled });

/** One request for each plan, so one that fails leaves the others alone. In the order of the ids. */
export const usePlanDetails = (planIds: readonly string[]) => useQueries({ queries: planIds.map(planQuery) });

const NAMES_AT_ONCE = 50;

/** The names of a plan's lectures. Null: the lecture was deleted. Undefined: not known (yet). */
export function useLectureNames(plan: Plan | undefined) {
  const ids = [...new Set(plan ? tasksOf(plan).flatMap((task) => task.lecture_id ?? []) : [])].sort();
  const parts = Array.from({ length: Math.ceil(ids.length / NAMES_AT_ONCE) }, (_, i) => ids.slice(i * NAMES_AT_ONCE, (i + 1) * NAMES_AT_ONCE));
  return useQueries({
    queries: parts.map((part) => ({ ...OFFLINE, queryKey: queryKeys.plans.lectureNames(part), queryFn: ({ signal }: { signal: AbortSignal }) => lectureNames(part, signal) })),
    combine: (results) => {
      const names = new Map<string, string | null>();
      results.forEach(({ data }, i) => {
        if (!data) return;
        for (const id of parts[i]) names.set(id, null);
        for (const lecture of data) names.set(lecture.lecture_id, lecture.lecture_name);
      });
      return { names, settled: results.every((result) => result.data || failedOnce(result)) };
    },
  });
}
export type LectureNames = ReturnType<typeof useLectureNames>['names'];
