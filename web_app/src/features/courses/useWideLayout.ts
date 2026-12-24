import { useSyncExternalStore } from 'react';

/** The lecture page's two-column layout: the same width as the `wide` CSS variant (index.css). */
export const WIDE_QUERY = '(min-width: 75rem)';

function subscribe(onChange: () => void) {
  if (typeof window.matchMedia !== 'function') return () => {};
  const media = window.matchMedia(WIDE_QUERY);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}
const isWide = () => typeof window.matchMedia === 'function' && window.matchMedia(WIDE_QUERY).matches;

/** True from 1200 px: the file card is in the side column (bigger thumbnail, actions below). */
export function useWideLayout(): boolean {
  return useSyncExternalStore(subscribe, isWide);
}
