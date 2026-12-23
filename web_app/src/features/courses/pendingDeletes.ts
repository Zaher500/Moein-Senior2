import { subscribeSessionEnded } from '../auth/session';
import { isApiError } from '../../shared/api/errors';
import { deleteLecture } from './api';

// Lecture deletes with undo. A deleted lecture is hidden at once and the DELETE is sent only when
// its undo window ends (the toast's countdown runs out, or the toast is closed or pushed out).
// The toast's countdown is the only timer (useLectureDelete.ts).
//
//   waiting  hidden, undo still possible
//   queued   window over, DELETE not sent yet (one DELETE at a time)
//   sending  DELETE in flight
//
// The store lives at module level, so leaving the course page does not cancel anything. Closing
// or reloading the page drops it (nothing is sent, the lecture is simply still there). Ending the
// session cancels everything that is not in flight yet.

export interface PendingDelete {
  courseId: string;
  lectureId: string;
  lectureName: string;
}

export interface DeleteCallbacks {
  /** 200 or 404 (already gone). Runs before the lecture stops being hidden, so update the caches here. */
  onDone: (item: PendingDelete) => void;
  /** 503, other errors, network or timeout. The lecture shows again after this. */
  onFailed: (item: PendingDelete, error: unknown) => void;
}

type State = 'waiting' | 'queued' | 'sending';

interface Entry extends PendingDelete {
  state: State;
  callbacks?: DeleteCallbacks;
  /** Closes its toast when the delete is cancelled by code (session end, course delete). */
  closeToast?: () => void;
}

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
let snapshot: ReadonlyMap<string, PendingDelete> = new Map();
let running = false;
// Bumped when the session ends: a DELETE still in flight then belongs to the old session.
let generation = 0;
// Listening for the session end only while something is pending.
let stopListening: (() => void) | null = null;

function emit() {
  snapshot = new Map(entries);
  if (entries.size > 0 && !stopListening) stopListening = subscribeSessionEnded(() => pendingDeletes.cancelAll());
  if (entries.size === 0 && stopListening) {
    stopListening();
    stopListening = null;
  }
  listeners.forEach((listener) => listener());
}

async function pump() {
  if (running) return;
  running = true;
  try {
    for (let next = findQueued(); next; next = findQueued()) {
      const entry = next;
      entry.state = 'sending';
      const startedIn = generation;
      let error: unknown = null;
      try {
        await deleteLecture(entry.courseId, entry.lectureId);
      } catch (caught) {
        // 404: already gone (e.g. deleted in another tab): that is the goal.
        if (!(isApiError(caught) && caught.status === 404)) error = caught;
      }
      if (startedIn !== generation) continue;
      if (error) {
        entries.delete(entry.lectureId);
        emit();
        entry.callbacks?.onFailed(entry, error);
      } else {
        entry.callbacks?.onDone(entry);
        entries.delete(entry.lectureId);
        emit();
      }
    }
  } finally {
    running = false;
  }
}

function findQueued(): Entry | undefined {
  for (const entry of entries.values()) if (entry.state === 'queued') return entry;
  return undefined;
}

export const pendingDeletes = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  /** Lectures hidden right now, by lecture id. */
  getSnapshot: () => snapshot,

  /** Hides the lecture; the undo window starts. `closeToast` closes its toast if code cancels it. */
  hide(item: PendingDelete, closeToast?: () => void) {
    if (entries.has(item.lectureId)) return;
    entries.set(item.lectureId, { ...item, state: 'waiting', closeToast });
    emit();
  },

  /** Undo is still possible: the toast is open and nothing was sent. */
  isUndoable: (lectureId: string) => entries.get(lectureId)?.state === 'waiting',

  /**
   * Undo: shows the lecture again and closes its toast (when undone elsewhere, e.g. on the lecture
   * page). Only while waiting; once the toast closed it is too late.
   */
  undo(lectureId: string) {
    const entry = entries.get(lectureId);
    if (entry?.state !== 'waiting') return;
    entries.delete(lectureId);
    emit();
    entry.closeToast?.();
  },

  /** The undo window ended: send the DELETE (after the ones before it). */
  send(lectureId: string, callbacks: DeleteCallbacks) {
    const entry = entries.get(lectureId);
    if (entry?.state !== 'waiting') return;
    entry.state = 'queued';
    entry.callbacks = callbacks;
    emit(); // no longer undoable
    void pump();
  },

  /** Before a course is deleted: its lectures go with it, so their own deletes are not sent. */
  cancelCourse(courseId: string) {
    const cancelled = [...entries.values()].filter((e) => e.courseId === courseId && e.state !== 'sending');
    if (cancelled.length === 0) return;
    for (const entry of cancelled) entries.delete(entry.lectureId);
    emit();
    for (const entry of cancelled) entry.closeToast?.();
  },

  /** Session ended: cancel everything; a DELETE in flight finishes but its result is ignored. */
  cancelAll() {
    generation += 1;
    const all = [...entries.values()];
    if (all.length === 0) return;
    entries.clear();
    emit();
    for (const entry of all) entry.closeToast?.();
  },
};

/** Hidden lectures of one course, for counts. */
export function countHidden(hidden: ReadonlyMap<string, PendingDelete>, courseId: string): number {
  let count = 0;
  for (const item of hidden.values()) if (item.courseId === courseId) count += 1;
  return count;
}
