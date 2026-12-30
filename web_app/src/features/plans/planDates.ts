import { useSyncExternalStore } from 'react';
import { dayOf } from '../../shared/lib/days';

export { addDays, dayOf, daysBetween, formatDay } from '../../shared/lib/days';

function onClock(check: () => void) {
  const timer = setInterval(check, 10_000);
  // Timers sleep in a hidden tab.
  document.addEventListener('visibilitychange', check);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', check);
  };
}

/** Today on this device. The page is drawn again when the day changes, not at every check. */
export const useToday = () => useSyncExternalStore(onClock, () => dayOf(new Date()));
