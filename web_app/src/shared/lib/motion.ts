// Motion constants for animations started from JavaScript (Web Animations API). They mirror the
// CSS tokens in theme/tokens.css (--motion-*) and styles/index.css (--ease-*). CSS animations
// follow the OS "reduce motion" setting by themselves; JS ones must call prefersReducedMotion().

export const MOTION_STATE_MS = 120;
export const MOTION_ENTER_MS = 220;
export const MOTION_EXIT_MS = 150;
/** Page changes: a little shorter than a surface, so moving around never feels slow. */
export const MOTION_PAGE_MS = 200;
export const EASE_ENTER = 'cubic-bezier(0.2, 0, 0, 1)';
export const EASE_EXIT = 'cubic-bezier(0.3, 0, 1, 1)';

/** How far a new page travels while it fades in (option A). Option B is only for the dev preview. */
const PAGE_SHIFT_PX = { a: 8, b: 16 } as const;
export type PageShiftOption = keyof typeof PAGE_SHIFT_PX;
export const PAGE_SHIFT_STORAGE_KEY = 'moein:dev:page-shift';

export function pageShiftPx(): number {
  if (import.meta.env.DEV && localStorage.getItem(PAGE_SHIFT_STORAGE_KEY) === 'b') return PAGE_SHIFT_PX.b;
  return PAGE_SHIFT_PX.a;
}

export function pageShiftOptionPx(option: PageShiftOption): number {
  return PAGE_SHIFT_PX[option];
}

export function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Web Animations can run here (not in jsdom) and the user did not ask for less motion. */
export function canAnimate(element: Element | null | undefined): element is HTMLElement {
  return !!element && typeof (element as HTMLElement).animate === 'function' && !prefersReducedMotion();
}

/** Inline-axis sign: +1 in LTR, -1 in RTL (so "towards the end" works in both). */
export function inlineSign(element: Element): 1 | -1 {
  return getComputedStyle(element).direction === 'rtl' ? -1 : 1;
}

/**
 * Just before the page stops scrolling: the width its scrollbar takes, kept as padding so nothing moves
 * (index.css). Here and not in a file of its own: the build made that a chunk, one more round trip.
 */
export function keepScrollbarGap() {
  // Already stopped (another dialog, or one that is still fading): its scrollbar is gone, the kept width counts.
  if (document.querySelector('dialog:modal, [data-scrim]')) return;
  const root = document.documentElement;
  // Not clientWidth, a whole number: at a Windows scale of 125% the scrollbar is 10.4 px wide.
  root.style.setProperty('--scrollbar-gap', `${Math.max(0, window.innerWidth - (root.getBoundingClientRect().width || root.clientWidth))}px`);
}
