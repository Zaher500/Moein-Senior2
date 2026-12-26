import { useLayoutEffect, type RefObject } from 'react';
import { canAnimate, EASE_ENTER, MOTION_ENTER_MS } from '../../shared/lib/motion';

/** Sent to the composer when its size changed: the greeting makes room now, not when its own observer is called. */
export const MAKE_ROOM = 'moein:make-room';

const heightOf = (node: Element | null) => (node instanceof HTMLElement ? node.offsetHeight : 0);

/**
 * Files or a notice above the message box take room from the greeting on a small screen. Then the
 * starters go, if that is not enough the mark too, and at last all of it, so nothing is ever shown cut
 * (data-room, index.css).
 * Without files everything stays, and a very small screen scrolls.
 */
export function useWelcomeRoom(root: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const node = root.current;
    const page = node?.closest<HTMLElement>('.assistant-page');
    const composer = page?.querySelector('[data-composer]');
    if (!node || !page || !composer || typeof ResizeObserver !== 'function') return;
    const [greeting, starters] = [...node.children] as HTMLElement[];
    const parts = [...greeting.children, starters] as HTMLElement[];
    const fit = () => {
      const crowded = !!composer.querySelector('[data-file], [role=alert]');
      const room = parseFloat(getComputedStyle(page).minHeight) - heightOf(page.querySelector('.assistant-bar')) - heightOf(composer) - 32;
      const gap = parseFloat(getComputedStyle(node).rowGap) + starters.offsetHeight;
      const mark = parseFloat(getComputedStyle(greeting).rowGap) + heightOf(parts[0]);
      const now = node.dataset.room ?? 'all';
      const full = node.offsetHeight + (now === 'all' ? 0 : gap) + (now === 'least' || now === 'none' ? mark : 0);
      const next = !crowded || full <= room ? 'all' : full - gap <= room ? 'less' : full - gap - mark <= room ? 'least' : 'none';
      if (next === now) return;
      const before = parts.map((part) => part.offsetTop);
      node.setAttribute('data-room', next);
      // The whole greeting is moved by useThreadScroll; here only what moved inside it.
      parts.forEach((part, i) => {
        const moved = before[i] - part.offsetTop;
        if (moved && canAnimate(part)) part.animate([{ transform: `translateY(${moved}px)` }, { transform: 'none' }], { duration: MOTION_ENTER_MS, easing: EASE_ENTER });
      });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(composer);
    observer.observe(page);
    composer.addEventListener(MAKE_ROOM, fit);
    return () => {
      observer.disconnect();
      composer.removeEventListener(MAKE_ROOM, fit);
    };
  }, [root]);
}
