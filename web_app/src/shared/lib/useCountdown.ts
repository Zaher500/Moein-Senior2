import { useSyncExternalStore } from 'react';

// A clock that ticks every 250 ms. Reading Date.now() on each tick (instead of counting ticks)
// keeps the countdown right after the laptop sleeps or the tab is throttled.

const TICK_MS = 250;

function subscribe(onTick: () => void): () => void {
  const id = setInterval(onTick, TICK_MS);
  return () => clearInterval(id);
}

// Rounded UP to the tick, so a fresh 30 s target shows "30", never "31".
function getNow(): number {
  return Math.ceil(Date.now() / TICK_MS) * TICK_MS;
}

/** Whole seconds left until `targetMs` (epoch ms); 0 when reached. */
export function useCountdown(targetMs: number): number {
  const now = useSyncExternalStore(subscribe, getNow);
  return Math.max(0, Math.ceil((targetMs - now) / 1000));
}
