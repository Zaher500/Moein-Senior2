import { useSyncExternalStore } from 'react';

const QUERY = '(width < 40rem)';
const media = () => (typeof window.matchMedia === 'function' ? window.matchMedia(QUERY) : null);

function subscribe(onChange: () => void) {
  const query = media();
  query?.addEventListener('change', onChange);
  return () => query?.removeEventListener('change', onChange);
}

/** Phones: the buttons between questions are in a bar at the bottom of the window. */
export const usePhone = () => useSyncExternalStore(subscribe, () => media()?.matches ?? false);
