import type { QueryClient } from '@tanstack/react-query';
import { subscribeSessionEnded } from '../auth/session';
import { isApiError } from '../../shared/api/errors';
import { queryKeys } from '../../shared/api/queryClient';
import { getLecture, type CourseLecture, type LectureStatus } from './api';
import { LecturePoller } from './lecturePolling';
import { pendingDeletes } from './pendingDeletes';
import { setLectureStatus } from './queries';

// One status poller for the whole visit, shared by My courses, the course pages and the lecture
// pages (not one per page). A lecture the student saw PROCESSING stays watched after they leave
// its page, so a summary that becomes ready while they are on another courses page is noticed.
//
// - It runs while at least one courses page is open (attach); elsewhere in the app it pauses.
// - Pages report the lectures they show (sync): PROCESSING ones are watched, the others dropped.
// - A watched lecture that turns READY or FAILED updates the caches and tells the pages
//   (onSettled), so they can announce it.
// - READY is also offered as a toast (notify), batched when several finish together. Never for
//   the lecture whose page is open (that page reveals the summary instead), nor for one being
//   deleted, and only for changes seen during this visit (a lecture already READY is never watched).
// - The session ending forgets everything.

export interface WatchedLecture {
  courseId: string;
  lectureId: string;
  name: string;
}

interface Entry extends WatchedLecture {
  createdAt: number;
}

/** Summaries that become ready within this time of each other share one toast. */
export const READY_BATCH_MS = 1_500;

const watched = new Map<string, Entry>();
let client: QueryClient | null = null;
let attached = 0;
let version = 0;
let viewing: string | null = null;
let readyBatch: WatchedLecture[] = [];
let flushTimer: ReturnType<typeof setTimeout> | undefined;
let waitForUndo: (() => void) | null = null;
const listeners = new Set<() => void>();
const settledListeners = new Set<(lecture: WatchedLecture, status: LectureStatus) => void>();
const notifiers: Array<(ready: WatchedLecture[]) => void> = [];
let stopSessionListener: (() => void) | null = null;

const changed = () => {
  version += 1;
  listeners.forEach((listener) => listener());
};

/** Bumped by reset(): an answer to a check made before it is ignored (a check can take 30 s). */
let generation = 0;

const createPoller = () =>
  new LecturePoller({
    onChange: changed,
    check: async (lectureId) => {
      const started = generation;
      const entry = watched.get(lectureId);
      try {
        const lecture = await getLecture(lectureId);
        if (started !== generation) throw new Error('outdated check');
        const status = lecture.summary_status;
        if (status !== 'PROCESSING') {
          // The poller drops it itself; it is no longer watched either.
          watched.delete(lectureId);
          const item = { courseId: entry?.courseId ?? lecture.course_id, lectureId, name: lecture.lecture_name };
          if (client) setLectureStatus(client, item.courseId, lectureId, status);
          settledListeners.forEach((listener) => listener(item, status));
          if (status === 'READY') queueReady(item);
        }
        return status;
      } catch (error) {
        // Deleted elsewhere: refresh the list, which drops it.
        if (started === generation && isApiError(error) && error.status === 404) {
          watched.delete(lectureId);
          updatePoller();
          if (client && entry) void client.invalidateQueries({ queryKey: queryKeys.courses.lectures(entry.courseId) });
        }
        throw error;
      }
    },
  });

let poller = createPoller();
// Nothing runs until a page attaches.
poller.stop();

function updatePoller() {
  poller.setItems([...watched.values()].map((e) => ({ id: e.lectureId, createdAt: e.createdAt })));
}

const onVisibility = () => {
  if (!document.hidden) poller.resume();
};

function queueReady(item: WatchedLecture) {
  readyBatch.push(item);
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flushReady, READY_BATCH_MS);
}

const isPhone = () => window.matchMedia?.('(width < 40rem)').matches ?? false;
const undoRunning = () => [...pendingDeletes.getSnapshot().keys()].some((key) => pendingDeletes.isUndoable(key));

function flushReady() {
  const hidden = pendingDeletes.getSnapshot();
  const ready = readyBatch.filter((l) => l.lectureId !== viewing && !hidden.has(l.lectureId) && !hidden.has(l.courseId));
  readyBatch = [];
  if (ready.length === 0) return;
  // Phones show one toast at a time: a new one would push a running Undo out (and send its delete
  // early). Wait until no Undo is running.
  if (isPhone() && undoRunning()) {
    readyBatch = ready;
    waitForUndo ??= pendingDeletes.subscribe(() => {
      if (undoRunning()) return;
      waitForUndo?.();
      waitForUndo = null;
      flushReady();
    });
    return;
  }
  notifiers.at(-1)?.(ready);
}

function reset() {
  // A fresh poller: the old one may be waiting on a check (its answer is ignored, see generation).
  generation += 1;
  poller.stop();
  poller = createPoller();
  if (attached === 0) poller.stop();
  watched.clear();
  readyBatch = [];
  clearTimeout(flushTimer);
  waitForUndo?.();
  waitForUndo = null;
  viewing = null;
  updatePoller();
  changed();
}

export const lectureWatch = {
  /** A courses page is open: polling runs (until the last one closes). Returns the detach. */
  attach(queryClient: QueryClient): () => void {
    client = queryClient;
    attached += 1;
    if (attached === 1) {
      stopSessionListener = subscribeSessionEnded(reset);
      document.addEventListener('visibilitychange', onVisibility);
      poller.start();
    }
    return () => {
      attached -= 1;
      if (attached > 0) return;
      poller.stop();
      document.removeEventListener('visibilitychange', onVisibility);
      stopSessionListener?.();
      stopSessionListener = null;
    };
  },

  /**
   * What a page shows of one course. `whole`: the course's whole list (the course page), so its
   * lectures missing from it (deleted, or waiting for their delete) are dropped too.
   */
  sync(courseId: string, lectures: readonly CourseLecture[], whole: boolean) {
    const listed = new Set(lectures.map((l) => l.lecture_id));
    if (whole) for (const [id, entry] of watched) if (entry.courseId === courseId && !listed.has(id)) watched.delete(id);
    for (const l of lectures) {
      if (l.summary_status === 'PROCESSING') {
        watched.set(l.lecture_id, { courseId, lectureId: l.lecture_id, name: l.lecture_name, createdAt: Date.parse(l.created_at) });
      } else watched.delete(l.lecture_id);
    }
    updatePoller();
  },

  /** The lecture page open now: its own summary is revealed there, never offered as a toast. */
  view(lectureId: string): () => void {
    viewing = lectureId;
    return () => {
      if (viewing === lectureId) viewing = null;
    };
  },

  isStuck: (lecture: CourseLecture) => lecture.summary_status === 'PROCESSING' && poller.isStuck(lecture.lecture_id),
  checkFailed: (lecture: CourseLecture) => lecture.summary_status === 'PROCESSING' && poller.checkFailed(lecture.lecture_id),
  checkAgain: (lectureId: string) => poller.checkNow(lectureId),

  /** Stuck and check-failed states changed (for useSyncExternalStore). */
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  getVersion: () => version,

  /** A watched lecture turned READY or FAILED (after the caches were updated). */
  onSettled(listener: (lecture: WatchedLecture, status: LectureStatus) => void) {
    settledListeners.add(listener);
    return () => {
      settledListeners.delete(listener);
    };
  },

  /** Shows the "summary ready" toast; the page that registered last is the one on screen. */
  notify(notifier: (ready: WatchedLecture[]) => void) {
    notifiers.push(notifier);
    return () => {
      const index = notifiers.lastIndexOf(notifier);
      if (index >= 0) notifiers.splice(index, 1);
    };
  },

  /** Forgets everything (session end; tests). */
  reset,
};
