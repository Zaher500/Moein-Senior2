import { animateGhostOut } from '../../shared/lib/exitGhost';
import { canAnimate, EASE_ENTER, MOTION_ENTER_MS, MOTION_STATE_MS } from '../../shared/lib/motion';
import { copyOf, RISE_PX } from './stageMotion';

/** From `by` px away to its place, added to a glide that has just begun (backToComposer). */
function glide(el: HTMLElement | null, by: number, pseudoElement?: string): Animation | undefined {
  if (Math.abs(by) <= 1 || !canAnimate(el)) return undefined;
  const frames = pseudoElement ? [{ top: `${by}px` }, { top: '0px' }] : [{ transform: `translateY(${by}px)` }, { transform: 'none' }];
  return el.animate(frames, { duration: MOTION_ENTER_MS, easing: EASE_ENTER, composite: 'add', pseudoElement });
}

/**
 * The message box grows and shrinks at its upper edge: its lower edge and its buttons stay, and its
 * text, the files and notes above it and the messages move in step with that edge. Call `move` when
 * the size of the composer or of the box has changed, before the next paint.
 */
export function glideWithBox(composer: HTMLElement, form: HTMLElement) {
  // offsetTop: the place itself, also while something is still moving there.
  const places = () => {
    const thread = document.querySelector<HTMLElement>('.assistant-thread > *');
    // What is above the box, from the end of the window, where the composer stays.
    const above = ([...composer.children] as HTMLElement[]).filter((el) => el !== form && el.offsetParent).map((el) => [el, el.offsetTop - composer.offsetHeight] as const);
    return { thread, top: thread?.offsetTop ?? 0, above: new Map(above), height: composer.offsetHeight, box: form.offsetHeight };
  };
  let before = places();
  // Another conversation, or its messages have just come: their place is new.
  const observer = new MutationObserver(() => (before = places()));
  const threads = document.querySelector('.assistant-thread');
  if (threads) observer.observe(threads, { childList: true });
  /** `from`: where the page was scrolled to. `waiting`: a question is on its way up (stageMotion.ts), so what is above the box stays out of it. */
  const move = (from: number, waiting: boolean) => {
    const was = before;
    const now = (before = places());
    glide(composer, now.height - was.height, '::before');
    glide(form, now.box - was.box, '::before');
    glide(form.querySelector('textarea'), now.box - was.box);
    if (waiting) return;
    for (const [el, y] of now.above) glide(el, (was.above.get(el) ?? y) - y);
    // The messages: also by what the page has scrolled since.
    const moving = now.thread === was.thread && glide(now.thread, was.top - now.top + window.scrollY - from);
    if (moving) moving.onfinish = () => window.dispatchEvent(new Event('scroll'));
  };
  return { move, stop: () => observer.disconnect() };
}

/**
 * A question that was not asked goes back to the message box: a copy of it moves there, what was said
 * about it fades, and the messages glide when the shorter page scrolls. Call it before the row goes.
 */
export function backToComposer(row: HTMLElement) {
  const list = row.parentElement;
  const [question, outcome] = [copyOf(row), row.nextElementSibling instanceof HTMLElement ? copyOf(row.nextElementSibling) : null];
  const top = list?.getBoundingClientRect().top ?? 0;
  const from = row.getBoundingClientRect().top;
  queueMicrotask(() => {
    // Not when the whole conversation went: then its messages leave together.
    if (row.isConnected || !list?.isConnected) return;
    const box = document.querySelector('[data-composer] form');
    if (!box) return;
    const distance = Math.max(RISE_PX, box.getBoundingClientRect().top - from);
    const timing = { duration: MOTION_ENTER_MS + (distance > 100 ? 60 : 0), easing: EASE_ENTER };
    const go = (copy: HTMLElement | null, frames: Keyframe[], ms: number) => {
      if (!copy) return;
      document.body.append(copy);
      animateGhostOut(copy, copy, frames, ms);
    };
    go(outcome, [{ opacity: 1 }, { opacity: 0 }], MOTION_STATE_MS);
    // In step with the messages that glide after it: never over them.
    question?.firstElementChild?.animate([{ transform: 'none' }, { transform: `translateY(${distance}px)` }], { ...timing, fill: 'forwards' });
    go(question, [{ opacity: 1 }, { opacity: 0.8, offset: 0.4 }, { opacity: 0 }], timing.duration);
    const moved = top - list.getBoundingClientRect().top;
    // The bar shows the title only while the first question is out of sight: it looks again at the end.
    if (Math.abs(moved) > 1 && canAnimate(list)) list.animate([{ transform: `translateY(${moved}px)` }, { transform: 'none' }], timing).onfinish = () => window.dispatchEvent(new Event('scroll'));
  });
}
