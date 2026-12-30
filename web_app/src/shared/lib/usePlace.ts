import { useLayoutEffect, useState } from 'react';
import { useLocation } from 'react-router';

// Back returns to the same place: how far the page was scrolled, and which of its parts were open.

interface Place {
  /** The router's key of one entry of the history. Only Back and Forward come to the same one again. */
  key: string;
  y: number;
  open: readonly string[];
}
let left: Place | null = null;

/** Once: true when the page puts itself where it was, so RootLayout must not scroll it to the top. */
export function takePlace(key: string): boolean {
  const known = left?.key === key;
  if (known) left = null;
  return known;
}

/** The open parts of a page. `ready`: what was loading is there, so the page is as long as it was. */
export function usePlace(ready: boolean) {
  const { key } = useLocation();
  const [back] = useState(() => (left?.key === key ? left : null));
  const [open, setOpen] = useState<readonly string[]>(back?.open ?? []);
  useLayoutEffect(() => {
    if (ready && back) window.scrollTo({ top: back.y, behavior: 'instant' });
  }, [ready, back]);
  // When the page goes, just before it is taken away.
  useLayoutEffect(() => () => void (left = { key, y: window.scrollY, open }), [key, open]);
  return {
    /** Back to it from another page. */
    returned: !!back,
    isOpen: (part: string) => open.includes(part),
    toggle: (part: string) => setOpen((now) => (now.includes(part) ? now.filter((other) => other !== part) : [...now, part])),
  };
}
export type PlaceParts = ReturnType<typeof usePlace>;
