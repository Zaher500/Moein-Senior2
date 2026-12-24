import { subscribeSessionEnded } from '../auth/session';
import { isApiError } from '../../shared/api/errors';
import { deleteCourse, deleteLecture } from './api';

// Deletes with undo, of a lecture or of a whole course. What is deleted is hidden at once and the
// DELETE is sent only when its undo window ends (the toast's countdown runs out, or the toast is
// closed or pushed out). The toast's countdown is the only timer (useUndoableDelete.ts).
//
//   waiting  hidden, undo still possible
//   queued   window over, DELETE not sent yet (one DELETE at a time)
//   sending  DELETE in flight
//
// The store lives at module level, so leaving the page does not cancel anything. Closing or
// reloading the page drops it (nothing is sent, everything is simply still there). Ending the
// session cancels everything that is not in flight yet.
//
// A course's own lecture deletes keep their undo while the course waits. When the course's DELETE
// is sent they are cancelled (their lectures go with the course); undoing the course first leaves
// them as they were.

export interface PendingDelete {
  courseId: string;
  /** The lecture; none when the whole course is deleted. */
  lectureId?: string;
  /** The lecture's name, or the course's. */
  name: string;
}

/** The key of a pending delete: the lecture's id, or the course's (ids are UUIDs, so they never clash). */
export const deleteKey = (item: PendingDelete) => item.lectureId ?? item.courseId;

export interface DeleteCallbacks {
  /** 200 or 404 (already gone). Runs before the item stops being hidden, so update the caches here. */
  onDone: (item: PendingDelete) => void;
  /** 503, other errors, network or timeout. The item shows again after this. */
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
        await (entry.lectureId ? deleteLecture(entry.courseId, entry.lectureId) : deleteCourse(entry.courseId));
      } catch (caught) {
        // 404: already gone (e.g. deleted in another tab): that is the goal.
        if (!(isApiError(caught) && caught.status === 404)) error = caught;
      }
      if (startedIn !== generation) continue;
      if (error) {
        entries.delete(deleteKey(entry));
        emit();
        entry.callbacks?.onFailed(entry, error);
      } else {
        entry.callbacks?.onDone(entry);
        entries.delete(deleteKey(entry));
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

  /** Lectures and courses hidden right now, by lecture id or course id (deleteKey). */
  getSnapshot: () => snapshot,

  /** Hides the item; the undo window starts. `closeToast` closes its toast if code cancels it. */
  hide(item: PendingDelete, closeToast?: () => void) {
    const key = deleteKey(item);
    if (entries.has(key)) return;
    entries.set(key, { ...item, state: 'waiting', closeToast });
    emit();
  },

  /** Undo is still possible: the toast is open and nothing was sent. */
  isUndoable: (key: string) => entries.get(key)?.state === 'waiting',

  /**
   * Undo: shows the item again and closes its toast (when undone elsewhere, e.g. on the lecture
   * page). Only while waiting; once the toast closed it is too late.
   */
  undo(key: string) {
    const entry = entries.get(key);
    if (entry?.state !== 'waiting') return;
    entries.delete(key);
    emit();
    entry.closeToast?.();
  },

  /** The undo window ended: send the DELETE (after the ones before it). */
  send(key: string, callbacks: DeleteCallbacks) {
    const entry = entries.get(key);
    if (entry?.state !== 'waiting') return;
    entry.state = 'queued';
    entry.callbacks = callbacks;
    // A course: its lectures go with it, so their own deletes (not sent yet) are dropped.
    const dropped = entry.lectureId
      ? []
      : [...entries.values()].filter((e) => e.lectureId && e.courseId === entry.courseId && e.state !== 'sending');
    for (const lecture of dropped) entries.delete(deleteKey(lecture));
    emit(); // no longer undoable
    for (const lecture of dropped) lecture.closeToast?.();
    void pump();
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
  for (const item of hidden.values()) if (item.lectureId && item.courseId === courseId) count += 1;
  return count;
}
