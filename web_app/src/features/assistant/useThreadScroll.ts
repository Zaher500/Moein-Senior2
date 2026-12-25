import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { measureToasts, resetToastSpace } from '../../shared/ui/Toast';
import { canAnimate, EASE_ENTER, MOTION_ENTER_MS, prefersReducedMotion } from '../../shared/lib/motion';
import { NEW } from './sendStore';
import { setCoveredTo } from './stageMotion';

/** Closer to the end than this counts as "reading the latest message". */
const NEAR_END_PX = 160;
/** Room kept above a message that is scrolled to. */
const GAP_PX = 16;

const page = () => document.documentElement;
const toEnd = () => page().scrollHeight - window.scrollY - window.innerHeight;
const scrollTo = (top: number, smooth: boolean) =>
  window.scrollTo({ top, behavior: smooth && !prefersReducedMotion() ? 'smooth' : 'instant' });

/** Where the bar sticks, and its own height. */
function barPlace(bar: RefObject<HTMLElement | null>) {
  const node = bar.current;
  if (!node) return { top: 0, height: 0, takesNoRoom: false };
  const { top, marginBottom } = getComputedStyle(node);
  return { top: parseFloat(top) || 0, height: node.offsetHeight, takesNoRoom: parseFloat(marginBottom) < 0 };
}

/** Shows an answer from its question on when both are taller than the screen, else to its end. */
function topOf(answerId: string, bar: RefObject<HTMLElement | null>) {
  const answer = document.querySelector(`[data-answer="${answerId}"]`);
  const question = answer?.previousElementSibling ?? answer;
  const end = page().scrollHeight - window.innerHeight;
  if (!question) return end;
  const place = barPlace(bar);
  return Math.min(end, window.scrollY + question.getBoundingClientRect().top - place.top - place.height - GAP_PX);
}

interface ThreadScroll {
  /** The composer is on the page. */
  ready: boolean;
  /** Counts the conversations opened; one that was just created here keeps its number. */
  stage: number;
  /** This conversation was just created here: its first question is already on screen. */
  continued: boolean;
  /** Changes when the student sends a question. */
  sent: number | undefined;
  /** An answer is being prepared: its line grows (the time, "still working") and stays in view. */
  waiting: boolean;
  /** The answer that just arrived, if any. */
  arrivedId: string | undefined;
  /** The composer: the page keeps its place when it grows, and toasts sit above it. */
  composer: RefObject<HTMLElement | null>;
  /** The bar stuck at the top: messages are scrolled to just under it. */
  bar: RefObject<HTMLElement | null>;
}

/**
 * The scrolling of a conversation (the page itself scrolls). It moves only when the student opens a
 * conversation, sends, or asks for the latest message. An answer that arrives while they read the
 * end is shown from its question on; if they scrolled up, nothing moves and "New answer" shows.
 */
export function useThreadScroll({ ready, stage, continued, sent, waiting, arrivedId, composer, bar }: ThreadScroll) {
  const [away, setAway] = useState(false);
  const nearEnd = useRef(true);
  const lastScroll = useRef(0);
  const opened = useRef<string | null>(null);
  const [stuck, setStuck] = useState(false);
  // Whether the first question has gone, and in which conversation that was measured. Until the new
  // messages have been measured the title stays: it must not go and come back.
  const shownStage = useRef(-1);
  const [question, setQuestion] = useState({ stage: -1, gone: false });
  const questionGone = question.stage !== stage || question.gone;
  // An answer that arrived while the student was reading further up.
  const [arrival, setArrival] = useState({ id: arrivedId, missed: false });
  if (arrival.id !== arrivedId) setArrival({ id: arrivedId, missed: !!arrivedId && away });

  /** The bar: is anything under it, and has the first question (which is also the title) gone? */
  const measureBar = useCallback(() => {
    const node = bar.current;
    if (!node) return;
    const { top, height, takesNoRoom } = barPlace(bar);
    // Wide screens: the bar takes no room (a negative margin) and is see-through until the title
    // shows, so the question is gone only when it is behind the header.
    const edge = takesNoRoom ? top : top + height;
    const question = document.querySelector('.assistant-thread [data-question]');
    setStuck(window.scrollY > 0 && node.getBoundingClientRect().top <= top + 0.5);
    const gone = !!question && question.getBoundingClientRect().bottom <= edge;
    const of = shownStage.current;
    setQuestion((old) => (old.stage === of && old.gone === gone ? old : { stage: of, gone }));
    setCoveredTo(gone || !takesNoRoom ? node.getBoundingClientRect().bottom : 0);
  }, [bar]);

  const isWaiting = useEffectEvent(() => waiting);
  const onGrowth = useEffectEvent(() => {
    if (waiting && nearEnd.current) scrollTo(page().scrollHeight, false);
    setAway(toEnd() >= NEAR_END_PX);
    measureBar();
  });

  useEffect(() => {
    const measure = () => {
      const distance = toEnd();
      lastScroll.current = window.scrollY;
      nearEnd.current = distance < NEAR_END_PX;
      setAway(distance >= NEAR_END_PX);
      measureBar();
    };
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => onGrowth()) : null;
    observer?.observe(document.body);
    window.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
    };
  }, [measureBar]);

  // The composer's height, for the toasts and the end of the thread; and when it grows while the
  // end is on screen, the page follows, so the last line is never behind it.
  useLayoutEffect(() => {
    const node = composer.current;
    if (!node || typeof ResizeObserver !== 'function') return;
    let height = node.offsetHeight;
    page().style.setProperty('--composer-height', `${height}px`);
    measureToasts();
    // offsetTop: the place itself, also while something is still moving there.
    const places = () => {
      const thread = document.querySelector<HTMLElement>('.assistant-thread > *');
      const form = node.querySelector('form')!;
      return [
        { el: thread, y: (thread?.offsetTop ?? 0) - window.scrollY, scroll: window.scrollY },
        { el: form, y: form.offsetTop - node.offsetHeight, scroll: 0 }, // from the end of the window, where the composer stays
      ];
    };
    let before = places();
    const observer = new ResizeObserver(() => {
      const grown = node.offsetHeight - height;
      height = node.offsetHeight;
      page().style.setProperty('--composer-height', `${height}px`);
      const from = lastScroll.current;
      // Not on the empty page: there the greeting makes room (useWelcomeRoom.ts).
      if (grown > 0 && nearEnd.current && !document.querySelector('[data-room]')) window.scrollBy({ top: grown, behavior: 'instant' });
      const now = places();
      now.forEach(({ el, y }, i) => {
        const was = before[i];
        // The messages: also by what the page has scrolled since. Not while a question is on its way up (stageMotion.ts).
        const moved = was.y - y - (i === 0 ? from - was.scroll : 0);
        // Added to a glide that has just begun (backToComposer).
        if (el === was.el && Math.abs(moved) > 1 && !isWaiting() && canAnimate(el)) el.animate([{ transform: `translateY(${moved}px)` }, { transform: 'none' }], { duration: MOTION_ENTER_MS, easing: EASE_ENTER, composite: 'add' }).onfinish = () => window.dispatchEvent(new Event('scroll'));
      });
      before = now;
      lastScroll.current = window.scrollY;
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [composer, ready]);

  // Opening a conversation: at its latest message, before the first paint. The answers' code can load
  // later than an answer to a question asked meanwhile: that one is shown from its question on.
  const open = useCallback(
    (conversation: string) => {
      if (opened.current === conversation) return;
      opened.current = conversation;
      shownStage.current = stage;
      if (continued) return;
      scrollTo(conversation === NEW ? 0 : page().scrollHeight, false);
      if (arrivedId) scrollTo(topOf(arrivedId, bar), false);
      nearEnd.current = true;
      measureBar();
    },
    [stage, continued, arrivedId, bar, measureBar],
  );

  // Sending: the question and the waiting line come into view.
  const previousSent = useRef(sent);
  useEffect(() => {
    if (sent === previousSent.current) return;
    const isNew = sent !== undefined && sent > (previousSent.current ?? 0);
    previousSent.current = sent;
    if (!isNew) return;
    resetToastSpace();
    nearEnd.current = true;
    scrollTo(page().scrollHeight, true);
  }, [sent]);

  // No answer: what happened and its buttons take the waiting line's place, and are taller than it.
  const wasWaiting = useRef(waiting);
  useEffect(() => {
    const stopped = wasWaiting.current && !waiting && sent !== undefined;
    wasWaiting.current = waiting;
    if (stopped && nearEnd.current) scrollTo(page().scrollHeight, true);
  }, [waiting, sent]);

  // An answer that arrives while the end is being read.
  useEffect(() => {
    if (!arrivedId || !nearEnd.current || !document.querySelector(`[data-answer="${arrivedId}"]`)) return;
    scrollTo(topOf(arrivedId, bar), true);
  }, [arrivedId, bar]);

  const jump = useCallback(() => scrollTo(page().scrollHeight, true), []);
  return { away, missed: arrival.missed, stuck, questionGone, open, jump };
}
