import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { canAnimate, EASE_ENTER, inlineSign, MOTION_PAGE_MS, pageShiftPx } from './motion';

// Page motion has one rule: it plays only after a navigation inside the app, never on the first
// load (a deep link, a reload). The first paint and LCP stay as fast as without motion, and
// Lighthouse measures exactly that first load. Both the page slide (usePageEnter) and the content
// fade (useContentEnter) read the flag below.

let navigatedInApp = false;

interface TrackedRouter {
  state: { location: { key: string } };
  subscribe(listener: (state: { location: { key: string } }) => void): () => void;
}

/**
 * Marks the first in-app navigation of this router (its location gets a new key). Call it right
 * after creating the router: its listener then runs before React renders the new page, so the page
 * already knows on its first render. A new router starts a new "first load".
 */
export function trackInAppNavigation(router: TrackedRouter): () => void {
  navigatedInApp = false;
  let key = router.state.location.key;
  return router.subscribe((state) => {
    if (state.location.key === key) return;
    key = state.location.key;
    navigatedInApp = true;
  });
}

/** True once the user has moved to another page inside the app. */
export function afterInAppNavigation(): boolean {
  return navigatedInApp;
}

const depth = (pathname: string) => pathname.split('/').filter(Boolean).length;

/**
 * Fades the new page in after a client-side navigation. Only opacity and transform; nothing waits
 * for it, so the page is usable at once.
 */
export function usePageEnter(ref: RefObject<HTMLElement | null>, pathname: string) {
  const previous = useRef(pathname);
  useLayoutEffect(() => {
    const from = previous.current;
    if (from === pathname) return; // first render (and React's StrictMode re-run)
    previous.current = pathname;
    if (afterInAppNavigation()) playPageEnter(ref.current, depth(pathname) - depth(from));
  }, [pathname, ref]);
}

/**
 * The class for content that replaces a skeleton: `content-enter` (a short fade) when the data was
 * not there yet when the page opened, and only after an in-app navigation. Decided once, when the
 * page mounts, so a refetch never fades it again.
 */
export function useContentEnter(hasData: boolean): 'content-enter' | undefined {
  const [fade] = useState(() => !hasData && afterInAppNavigation());
  return fade ? 'content-enter' : undefined;
}

/**
 * `depthChange` > 0: a deeper page, coming from the inline end; < 0: going back, coming from the
 * inline start (both mirrored in RTL); 0: a page at the same level, rising a little.
 */
export function playPageEnter(element: HTMLElement | null, depthChange: number, shiftPx = pageShiftPx()) {
  if (!canAnimate(element)) return;
  const start =
    depthChange === 0
      ? `translateY(${shiftPx}px)`
      : `translateX(${(depthChange > 0 ? shiftPx : -shiftPx) * inlineSign(element)}px)`;
  element.animate([{ opacity: 0, transform: start }, { opacity: 1, transform: 'none' }], {
    duration: MOTION_PAGE_MS,
    easing: EASE_ENTER,
  });
}

const LONGEST_WAIT_MS = 5000;

/** Calls `run` once the page has its fonts, has been painted and asks for nothing more (`busy`), at an idle moment. Returns the cancel. */
export function whenSettled(busy: () => boolean, run: () => void, longestMs = LONGEST_WAIT_MS): () => void {
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const until = Date.now() + longestMs;
  const look = () => {
    if (cancelled) return;
    if (busy() && Date.now() < until) timer = setTimeout(look, 200);
    else if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(() => !cancelled && run(), { timeout: 2000 });
    else run();
  };
  // Two frames: then what is there has been drawn once.
  void (document as { fonts?: FontFaceSet }).fonts?.ready.then(() => requestAnimationFrame(() => requestAnimationFrame(look)));
  if (!(document as { fonts?: FontFaceSet }).fonts) timer = setTimeout(look, 0);
  return () => {
    cancelled = true;
    clearTimeout(timer);
  };
}
