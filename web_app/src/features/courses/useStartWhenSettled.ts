import { useEffect, useEffectEvent, type RefObject } from 'react';

/** How close to the viewport the element must come before `start` runs. */
export const NEAR_VIEWPORT = '300px';
/** The longest wait for an idle moment once the element is near the viewport. */
export const IDLE_TIMEOUT_MS = 2_000;

/**
 * Calls `start` once, after these, in this order:
 *   1. the element is within NEAR_VIEWPORT of the viewport (IntersectionObserver; assumed true
 *      where it does not exist),
 *   2. the page's web fonts have loaded (document.fonts.ready): text waiting for its font is not
 *      on screen yet, so the page has not really painted before that,
 *   3. the page has painted (two animation frames later),
 *   4. the browser is idle (requestIdleCallback, at most IDLE_TIMEOUT_MS; a 0 ms timer where it
 *      does not exist).
 * Optional work (the PDF thumbnail) then starts after the page's own content, not alongside it.
 * Nothing runs while `enabled` is false, and a pending start is cancelled when it turns false.
 */
export function useStartWhenSettled(ref: RefObject<HTMLElement | null>, enabled: boolean, start: () => void) {
  const run = useEffectEvent(start);

  useEffect(() => {
    const element = ref.current;
    if (!enabled || !element) return;
    let cancelled = false;
    let frame = 0;
    let idle: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let observer: IntersectionObserver | undefined;

    const fire = () => {
      if (!cancelled) run();
    };
    const afterFonts = () => {
      const fonts = (document as { fonts?: FontFaceSet }).fonts;
      if (fonts?.ready) void fonts.ready.then(() => !cancelled && afterPaintWhenIdle());
      else afterPaintWhenIdle();
    };
    const afterPaintWhenIdle = () => {
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          if (typeof window.requestIdleCallback === 'function') idle = window.requestIdleCallback(fire, { timeout: IDLE_TIMEOUT_MS });
          else timer = setTimeout(fire, 0);
        });
      });
    };

    if (typeof IntersectionObserver === 'function') {
      observer = new IntersectionObserver(
        (entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) return;
          observer?.disconnect();
          afterFonts();
        },
        { rootMargin: NEAR_VIEWPORT },
      );
      observer.observe(element);
    } else {
      afterFonts();
    }

    return () => {
      cancelled = true;
      observer?.disconnect();
      cancelAnimationFrame(frame);
      if (idle !== undefined) window.cancelIdleCallback(idle);
      clearTimeout(timer);
    };
  }, [ref, enabled]);
}
