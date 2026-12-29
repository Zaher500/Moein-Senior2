import { useMemo, useSyncExternalStore } from 'react';
import { makingText, parseMaking, subscribeMaking, type MakingPlan } from './deviceStorage';

// The plan that is being made: what the list, the steps and the waiting page know of it.

/** The plan that is being made, as this browser knows it. */
export function useMaking(userId: string): MakingPlan | null {
  const text = useSyncExternalStore(subscribeMaking, () => makingText(userId));
  return useMemo(() => parseMaking(text), [text]);
}

const MINUTE = 60_000;
/** The model reads the lectures one after the other. After this it takes longer than usual. */
export const lateAfter = (lectures: number) => (3 + lectures) * MINUTE;
export const STUCK_AFTER = 30 * MINUTE;
/** Then it can be asked for again: after half an hour, or sooner when it is not even certain that the request arrived. */
export const againAfter = (making: Pick<MakingPlan, 'jobId' | 'lectures'>) => (making.jobId ? STUCK_AFTER : lateAfter(making.lectures));
/** While it is being made there is no second one. */
export const holdsBack = (making: MakingPlan | null): making is MakingPlan => !!making && !making.over && Date.now() - making.at < againAfter(making);

/** In the address of the waiting page, for a request whose answer never came: it has no id. */
export const LAST = 'last';
export const waitingPath = (making: MakingPlan) => `/study-plans/jobs/${making.jobId ?? LAST}`;
