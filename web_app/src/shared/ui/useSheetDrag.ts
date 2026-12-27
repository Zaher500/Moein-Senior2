import { useEffect, useEffectEvent, type RefObject } from 'react';
import { canAnimate, EASE_ENTER, MOTION_ENTER_MS } from '../lib/motion';

/** Pulled down this far, or a third of a small sheet, it closes; a quick flick needs less. */
const FAR_PX = 140;
const FLICK_PX = 24;
const FLICK_PX_PER_MS = 0.5;

/** Is something under the finger scrolled down? Then pulling down scrolls it back first. */
function isScrolled(from: EventTarget | null, sheet: HTMLElement) {
  for (let node = from as Element | null; node; node = node.parentElement) {
    if (node.scrollTop > 0) return true;
    if (node === sheet) return false;
  }
  return false;
}

function on<E extends Event>(target: EventTarget, type: string, listener: (event: E) => void, options?: AddEventListenerOptions) {
  target.addEventListener(type, listener as EventListener, options);
  return () => target.removeEventListener(type, listener as EventListener);
}

/** A sheet follows the finger down, and closes or goes back. While it is `busy` it only gives a little. */
export function useSheetDrag(ref: RefObject<HTMLElement | null>, enabled: boolean, busy: boolean, onClose: () => void) {
  const isBusy = useEffectEvent(() => busy);
  const close = useEffectEvent(onClose);
  useEffect(() => {
    const sheet = ref.current;
    if (!enabled || !sheet) return;
    /** Null: this touch is not ours (it scrolls, goes up or sideways, or has two fingers). */
    let from: { x: number; y: number } | null = null;
    let dragging = false;
    let pulled = 0;
    let before = { pulled: 0, at: 0 };
    let speed = 0;

    const goBack = () => {
      sheet.style.transform = '';
      if (pulled && canAnimate(sheet)) sheet.animate([{ transform: `translateY(${pulled}px)` }, { transform: 'none' }], { duration: MOTION_ENTER_MS, easing: EASE_ENTER });
      pulled = 0;
    };
    const begin = (x: number, y: number, ours: boolean) => {
      if (dragging) goBack();
      dragging = false;
      from = ours ? { x, y } : null;
    };
    const move = (event: Event, x: number, y: number) => {
      if (!from) return;
      if (!dragging) {
        const down = y - from.y;
        if (down <= Math.abs(x - from.x)) return void (from = null);
        dragging = true;
        // The browser waits for a few pixels before it tells: the sheet starts from here, without a jump.
        from.y = y;
        before = { pulled: 0, at: event.timeStamp };
        speed = 0;
      }
      event.preventDefault();
      const way = Math.max(0, y - from.y);
      pulled = isBusy() ? Math.min(way / 8, 24) : way;
      if (event.timeStamp > before.at) speed = (pulled - before.pulled) / (event.timeStamp - before.at);
      before = { pulled, at: event.timeStamp };
      sheet.style.transform = `translateY(${pulled}px)`;
    };
    const end = (event: Event) => {
      from = null;
      if (!dragging) return;
      dragging = false;
      // Held still before letting go: no flick.
      const flick = speed > FLICK_PX_PER_MS && event.timeStamp - before.at < 80;
      const far = pulled > Math.min(FAR_PX, sheet.offsetHeight / 3) || (flick && pulled > FLICK_PX);
      if (event.type !== 'touchcancel' && far && !isBusy()) {
        close(); // it leaves from where it is
        requestAnimationFrame(() => sheet.isConnected && goBack());
      } else goBack();
    };

    const onStart = (event: TouchEvent) => {
      const [{ clientX, clientY }] = event.touches;
      begin(clientX, clientY, event.touches.length === 1 && !isScrolled(event.target, sheet));
    };
    const onMove = (event: TouchEvent) => move(event, event.touches[0].clientX, event.touches[0].clientY);
    // A mouse on a narrow window: only by the title, everywhere else it selects text.
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as Element;
      if (event.button || !target.closest('header') || target.closest('button')) return;
      event.preventDefault();
      begin(event.clientX, event.clientY, true);
    };
    const onMouseMove = (event: MouseEvent) => move(event, event.clientX, event.clientY);
    const offs = [
      on(sheet, 'touchstart', onStart, { passive: true }),
      on(sheet, 'touchmove', onMove, { passive: false }),
      on(sheet, 'touchend', end),
      on(sheet, 'touchcancel', end),
      on(sheet, 'mousedown', onMouseDown),
      on(window, 'mousemove', onMouseMove),
      on(window, 'mouseup', end),
    ];
    return () => offs.forEach((off) => off());
  }, [ref, enabled]);
}
