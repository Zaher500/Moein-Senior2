import { isApiError } from '../api/errors';
import { glideRows } from './rowMotion';

// Deletes with undo. What is deleted is hidden at once and the DELETE is sent only when its undo
// window ends (the toast's countdown runs out, or the toast is closed or pushed out). The toast's
// countdown is the only timer (useUndoDelete.ts).
//
//   waiting  hidden, undo still possible
//   queued   window over, DELETE not sent yet (one DELETE at a time)
//   sending  DELETE in flight
//
// A queue lives at module level, so leaving the page does not cancel anything. Closing or
// reloading the page drops it (nothing is sent, everything is simply still there). Ending the
// session cancels everything that is not in flight yet.

/** "Deleting…" can be read at least this long, however fast the server is. */
export const DELETING_AT_LEAST_MS = 700;

export interface DeleteCallbacks<T> {
  /** 2xx or 404 (already gone). Runs before the item stops being hidden, so update the caches here. */
  onDone: (item: T) => void;
  /** 503, other errors, network or timeout. The item is shown again just before this, not sooner than DELETING_AT_LEAST_MS. */
  onFailed: (item: T, error: unknown) => void;
}

interface DeleteQueueOptions<T> {
  /** The item's id; what the page looks up in getSnapshot(). */
  keyOf: (item: T) => string;
  /** Sends the DELETE. */
  send: (item: T) => Promise<unknown>;
  /** Calls the listener when the session ends; returns the unsubscribe function. */
  onSessionEnded: (listener: () => void) => () => void;
  /** Pending items that go together with `item` (a course's lectures): dropped when it is sent. */
  includes?: (item: T, other: T) => boolean;
}

interface Entry<T> {
  item: T;
  state: 'waiting' | 'queued' | 'sending';
  callbacks?: DeleteCallbacks<T>;
  /** When its undo window ended. */
  since: number;
  /** Closes its toast when the delete is cancelled by code (session end, or it went with another one). */
  closeToast?: () => void;
}

export interface DeleteQueue<T> {
  subscribe: (listener: () => void) => () => void;
  /** Items hidden right now, by key. */
  getSnapshot: () => ReadonlyMap<string, T>;
  keyOf: (item: T) => string;
  hide: (item: T, closeToast?: () => void) => void;
  isUndoable: (key: string) => boolean;
  undo: (key: string) => void;
  send: (key: string, callbacks: DeleteCallbacks<T>) => void;
  cancelAll: () => void;
}

/** Every queue, for code that must not load the one it asks about (its page's code comes with it). */
const queues = new Set<Pick<DeleteQueue<unknown>, 'getSnapshot'>>();
const watchers = new Set<() => void>();
export const watchDeletes = (watcher: () => void) => {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
};
/** The ids of everything hidden right now, whatever it is, as one text. */
export const hiddenIds = () => [...queues].flatMap((queue) => [...queue.getSnapshot().keys()]).join();

export function createDeleteQueue<T>({ keyOf, send, onSessionEnded, includes }: DeleteQueueOptions<T>): DeleteQueue<T> {
  const entries = new Map<string, Entry<T>>();
  const listeners = new Set<() => void>();
  let snapshot: ReadonlyMap<string, T> = new Map();
  let running = false;
  // Bumped when the session ends: a DELETE still in flight then belongs to the old session.
  let generation = 0;
  // Listening for the session end only while something is pending.
  let stopListening: (() => void) | null = null;

  const cancelAll = () => {
    generation += 1;
    const all = [...entries.values()];
    if (all.length === 0) return;
    entries.clear();
    emit();
    for (const entry of all) entry.closeToast?.();
  };

  function emit() {
    const old = snapshot;
    snapshot = new Map([...entries].map(([key, entry]) => [key, entry.item]));
    if (entries.size > 0 && !stopListening) stopListening = onSessionEnded(cancelAll);
    if (entries.size === 0 && stopListening) {
      stopListening();
      stopListening = null;
    }
    // What was hidden or shown: its row leaves or comes back, and the others move.
    glideRows([...new Set([...old.keys(), ...snapshot.keys()])].filter((key) => old.has(key) !== snapshot.has(key)), () => listeners.forEach((listener) => listener()));
    watchers.forEach((watcher) => watcher());
  }

  const findQueued = () => [...entries.values()].find((entry) => entry.state === 'queued');

  async function pump() {
    if (running) return;
    running = true;
    try {
      for (let next = findQueued(); next; next = findQueued()) {
        const entry = next;
        const { item } = entry;
        entry.state = 'sending';
        const startedIn = generation;
        let error: unknown = null;
        try {
          await send(item);
        } catch (caught) {
          // 404: already gone (e.g. deleted in another tab): that is the goal.
          if (!(isApiError(caught) && caught.status === 404)) error = caught;
        }
        const early = entry.since + DELETING_AT_LEAST_MS - Date.now();
        if (error && early > 0) await new Promise((resolve) => setTimeout(resolve, early));
        if (startedIn !== generation) continue;
        if (error) {
          entries.delete(keyOf(item));
          emit();
          entry.callbacks?.onFailed(item, error);
        } else {
          entry.callbacks?.onDone(item);
          entries.delete(keyOf(item));
          emit();
        }
      }
    } finally {
      running = false;
    }
  }

  queues.add({ getSnapshot: () => snapshot });
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    keyOf,

    /** Hides the item; the undo window starts. `closeToast` closes its toast if code cancels it. */
    hide(item, closeToast) {
      const key = keyOf(item);
      if (entries.has(key)) return;
      entries.set(key, { item, state: 'waiting', since: 0, closeToast });
      emit();
    },

    /** Undo is still possible: the toast is open and nothing was sent. */
    isUndoable: (key) => entries.get(key)?.state === 'waiting',

    /**
     * Undo: shows the item again and closes its toast (when undone elsewhere, e.g. on the lecture
     * page). Only while waiting; once the toast closed it is too late.
     */
    undo(key) {
      const entry = entries.get(key);
      if (entry?.state !== 'waiting') return;
      entries.delete(key);
      emit();
      entry.closeToast?.();
    },

    /** The undo window ended: send the DELETE (after the ones before it). */
    send(key, callbacks) {
      const entry = entries.get(key);
      if (entry?.state !== 'waiting') return;
      entry.state = 'queued';
      entry.since = Date.now();
      entry.callbacks = callbacks;
      const dropped = includes ? [...entries.values()].filter((e) => e.state !== 'sending' && includes(entry.item, e.item)) : [];
      for (const other of dropped) entries.delete(keyOf(other.item));
      emit(); // no longer undoable
      for (const other of dropped) other.closeToast?.();
      void pump();
    },

    /** Session ended: cancel everything; a DELETE in flight finishes but its result is ignored. */
    cancelAll,
  };
}
