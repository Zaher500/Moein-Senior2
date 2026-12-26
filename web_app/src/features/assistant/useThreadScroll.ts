import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { measureToasts, resetToastSpace } from '../../shared/ui/Toast';
import { prefersReducedMotion } from '../../shared/lib/motion';
import type { glideWithBox } from './boxMotion';
import { loadLater } from './loadLater';
import { NEW } from './sendStore';
import { setCoveredTo } from './stageMotion';
import { MAKE_ROOM } from './useWelcomeRoom';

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
  const composerHeight = useRef(0);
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
      // Not when the browser scrolled because the composer has just become smaller: that is part of its glide.
      if (!composer.current || composer.current.offsetHeight >= composerHeight.current) lastScroll.current = window.scrollY;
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
  }, [measureBar, composer]);

  // The composer's height, for the toasts and the end of the thread; and when it grows while the
  // end is on screen, the page follows, so the last line is never behind it.
  useLayoutEffect(() => {
    const node = composer.current;
    if (!node || typeof ResizeObserver !== 'function') return;
    const setHeight = () => {
      composerHeight.current = node.offsetHeight;
      page().style.setProperty('--composer-height', `${node.offsetHeight}px`);
    };
    setHeight();
    measureToasts();
    const form = node.querySelector('form')!;
    // How it moves then is not needed for the first screen (later.ts).
    let glide: ReturnType<typeof glideWithBox> | undefined;
    let gone = false;
    void loadLater().then(
      (later) => {
        if (!gone) glide = later.glideWithBox(node, form);
      },
      () => {}, // without it everything is at its new place at once
    );
    const observer = new ResizeObserver(() => {
      // First: where the greeting is afterwards is where it glides to. The browser calls the two observers in the
      // order they were made, which depends on what loaded first.
      node.dispatchEvent(new Event(MAKE_ROOM));
      const grown = node.offsetHeight - composerHeight.current;
      setHeight();
      const from = lastScroll.current;
      // Not on the empty page: there the greeting makes room (useWelcomeRoom.ts).
      if (grown > 0 && nearEnd.current && !document.querySelector('[data-room]')) window.scrollBy({ top: grown, behavior: 'instant' });
      glide?.move(from, isWaiting());
      lastScroll.current = window.scrollY;
    });
    observer.observe(node);
    observer.observe(form); // it can grow by just what goes above it
    return () => {
      gone = true;
      glide?.stop();
      observer.disconnect();
    };
  }, [composer, ready]);

  // Opening a conversation: at its latest message, before the first paint. The answers' code can load
  // later than an answer to a question asked meanwhile: that one is shown from its question on.
  const open = useCallback(
    (conversation: string) => {
      // Counted by opening, not by name: back from a conversation that had not loaded yet, this one
      // is opened again.
      if (shownStage.current === stage) return;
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
