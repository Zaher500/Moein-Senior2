import { useCallback, useSyncExternalStore } from 'react';

/**
 * The time, rounded down to `stepMs`, re-read every step while `active`. Reading the clock (instead
 * of counting ticks) keeps it right after the laptop sleeps or the tab is throttled.
 */
export function useNow(stepMs: number, active = true): number {
  const subscribe = useCallback(
    (onTick: () => void) => {
      if (!active) return () => {};
      const id = setInterval(onTick, stepMs);
      return () => clearInterval(id);
    },
    [stepMs, active],
  );
  return useSyncExternalStore(subscribe, () => Math.floor(Date.now() / stepMs) * stepMs);
}
