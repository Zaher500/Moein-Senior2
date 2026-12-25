import { useEffectEvent, useLayoutEffect, useRef, type RefObject } from 'react';
import { animateGhostOut, createExitGhost } from '../../shared/lib/exitGhost';
import { canAnimate, EASE_ENTER, MOTION_ENTER_MS, MOTION_PAGE_MS, MOTION_STATE_MS } from '../../shared/lib/motion';
import { afterInAppNavigation } from '../../shared/lib/usePageEnter';

// Moving between conversations. What was open leaves as a still copy (the real one is gone at once,
// so a click never waits), and the new messages come in, one slightly after another. While the new
// ones are still loading the copy stays, dimmed, instead of an empty page.

/** Loading longer than this shows the skeleton; until then the old messages stay, dimmed. */
export const SKELETON_AFTER_MS = 400;
/** The dimmed copy never outlives the wait for the skeleton. */
const HOLD_MS = SKELETON_AFTER_MS + 200;
const DIMMED = 0.35;
const RISE_PX = 8;
/** The old messages are mostly gone when the new ones show: neither two texts at once nor an empty page. */
const AFTER_MS = 30;
const STEP_MS = 20;
const STEPS = 3;

/** What moves on its own: a message, a part of the welcome screen. */
const piecesOf = (stage: HTMLElement) =>
  (stage.matches('[data-piece]') ? [stage] : Array.from(stage.querySelectorAll<HTMLElement>('[data-piece]')))
    .map((node) => ({ node, rect: node.getBoundingClientRect() }))
    .filter(({ rect }) => rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight);

/** Down to here the title bar covered the messages; their copy must not show there either. */
let coveredTo = 0;
export const setCoveredTo = (px: number) => void (coveredTo = px);

/** A still copy of what is on screen, under the header and the composer (they are above z-index 1). */
function copyOf(stage: HTMLElement): HTMLElement | null {
  if (!canAnimate(stage)) return null;
  const copy = document.createElement('div');
  copy.className = 'leaving';
  copy.setAttribute('aria-hidden', 'true');
  copy.inert = true;
  copy.style.clipPath = `inset(${coveredTo}px 0 0 0)`;
  for (const { node, rect } of piecesOf(stage)) {
    const piece = document.createElement('div');
    for (const child of node.childNodes) piece.append(child.cloneNode(true));
    for (const child of piece.querySelectorAll('*')) for (const name of ['id', 'data-question', 'data-answer', 'aria-live', 'role']) child.removeAttribute(name);
    piece.className = node.className;
    Object.assign(piece.style, {
      position: 'absolute',
      top: `${rect.top}px`,
      left: `${rect.left}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      margin: '0',
      // Still coming in when it has to leave: it goes from where it is.
      opacity: getComputedStyle(node).opacity,
    });
    copy.append(piece);
  }
  return copy.childNodes.length > 0 ? copy : null;
}

/** The dimmed copy that waits for the next messages, if any. */
let release: (() => void) | null = null;
/** Counts what has come in, to know if something already took the place of what leaves. */
let arrivals = 0;

function leave(copy: HTMLElement, replaced: boolean) {
  document.body.append(copy);
  const to = (from: number, opacity: number) => copy.animate([{ opacity: from }, { opacity }], { duration: MOTION_STATE_MS, easing: EASE_ENTER, fill: 'forwards' });
  let dimmedAt = 0;
  /** From the clock, not from getComputedStyle: while the page is busy with the new messages that still says 1, and the copy would flash. */
  const shown = () => (dimmedAt === 0 ? 1 : DIMMED + (1 - DIMMED) * Math.max(0, 1 - (performance.now() - dimmedAt) / MOTION_STATE_MS) ** 3);
  let going = false;
  const go = () => {
    if (going) return;
    going = true;
    if (release === go) release = null;
    const remove = () => copy.remove();
    to(shown(), 0).finished.then(remove, remove);
    window.setTimeout(remove, MOTION_STATE_MS + 500); // a background tab may never finish it
  };
  if (replaced) return go();
  release?.();
  release = go;
  dimmedAt = performance.now();
  to(1, DIMMED);
  window.setTimeout(go, HOLD_MS);
}

function arrive(stage: HTMLElement, animate: boolean) {
  arrivals += 1;
  release?.();
  if (!animate || !afterInAppNavigation() || !canAnimate(stage)) return;
  piecesOf(stage).forEach(({ node }, i) => {
    node.animate([{ opacity: 0, transform: `translateY(${RISE_PX}px)` }, { opacity: 1, transform: 'none' }], {
      duration: MOTION_PAGE_MS,
      delay: AFTER_MS + STEP_MS * Math.min(i, STEPS),
      easing: EASE_ENTER,
      fill: 'backwards',
    });
  });
}

/**
 * For the element that holds the messages, the welcome screen or a notice. Mounting it is coming in,
 * unmounting it is leaving. Call it after the effect that scrolls: only what is in view moves.
 */
export function useStageMotion(ref: RefObject<HTMLElement | null>, enter: boolean) {
  const onArrive = useEffectEvent((stage: HTMLElement) => arrive(stage, enter));
  useLayoutEffect(() => {
    const stage = ref.current;
    if (!stage) return;
    const page = stage.closest('.assistant-page');
    onArrive(stage);
    return () => {
      const copy = copyOf(stage);
      const before = arrivals;
      queueMicrotask(() => {
        // Not when the whole page went, nor for StrictMode's extra run in development.
        if (copy && !stage.isConnected && page?.isConnected) leave(copy, arrivals !== before);
      });
    };
  }, [ref]);
}

/** The title in the bar: the old one fades out, the new one in. `shown`: it can be seen now. */
export function useTitleMotion(ref: RefObject<HTMLElement | null>, shown: boolean, enter: boolean) {
  const onEnter = useEffectEvent((node: HTMLElement) => {
    if (enter && canAnimate(node)) node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION_PAGE_MS, delay: MOTION_STATE_MS / 2, easing: EASE_ENTER, fill: 'backwards' });
  });
  const wasShown = useRef(shown);
  useLayoutEffect(() => {
    wasShown.current = shown;
  }, [shown]);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const page = node.closest('.assistant-page');
    onEnter(node);
    return () => {
      const rect = wasShown.current ? node.getBoundingClientRect() : null;
      queueMicrotask(() => {
        if (node.isConnected || !page?.isConnected) return;
        const copy = createExitGhost(node, rect);
        // Gone as quickly as the messages under it.
        if (copy) animateGhostOut(copy, copy, [{ opacity: 1 }, { opacity: 0.2, offset: 0.5 }, { opacity: 0 }], MOTION_STATE_MS);
      });
    };
  }, [ref]);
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

/** A question that was sent moves from the message box to its place in the conversation. */
export function flyFromComposer(node: HTMLElement | null) {
  const box = document.querySelector('[data-composer] form');
  if (!canAnimate(node) || !box) return;
  const from = Math.max(RISE_PX, box.getBoundingClientRect().top - node.getBoundingClientRect().top);
  node.animate([{ opacity: 0.3, transform: `translateY(${from}px)` }, { opacity: 1, offset: 0.4 }, { opacity: 1, transform: 'none' }], {
    duration: MOTION_ENTER_MS + (from > 100 ? 60 : 0),
    easing: EASE_ENTER,
  });
}
