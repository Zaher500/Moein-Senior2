import type { QueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../shared/api/queryClient';
import { createDeleteQueue } from '../../shared/undo/deleteQueue';
import { subscribeSessionEnded } from '../auth/session';
import { deletePlan, type PlanSummary } from './api';

export interface PendingPlanDelete {
  planId: string;
  /** Its courses, as the student sees them. */
  name: string;
}

/** Deletes of plans, with undo (shared/undo/deleteQueue.ts). */
export const planDeletes = createDeleteQueue<PendingPlanDelete>({
  keyOf: (plan) => plan.planId,
  send: (plan) => deletePlan(plan.planId),
  onSessionEnded: subscribeSessionEnded,
});

/** The server has deleted it: its page and its row go too. At once, so the row does not come back for a moment. */
export function forgetPlan(queryClient: QueryClient, planId: string) {
  queryClient.removeQueries({ queryKey: queryKeys.plans.detail(planId) });
  queryClient.setQueryData<PlanSummary[]>(queryKeys.plans.list(), (plans) => plans?.filter((plan) => plan.plan_id !== planId));
  void queryClient.invalidateQueries({ queryKey: queryKeys.plans.list() });
}
