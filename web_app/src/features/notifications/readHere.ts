import { markAsRead } from './api';

// What was marked as read here counts as read at once and for the whole visit, whatever a list says that was asked
// for before the service knew it. Only a request that failed takes it back.

const AT_ONCE = 3;

let ids: ReadonlySet<string> = new Set();
let waiting: string[] = [];
let running = 0;
/** Bumped by reset(): what was sent before it says nothing any more. */
let generation = 0;
const listeners = new Set<() => void>();

function set(next: ReadonlySet<string>) {
  ids = next;
  listeners.forEach((listener) => listener());
}

function send() {
  while (running < AT_ONCE && waiting.length) {
    const id = waiting.shift()!;
    const started = generation;
    running += 1;
    markAsRead(id)
      .catch(() => started === generation && set(new Set([...ids].filter((other) => other !== id))))
      .finally(() => {
        if (started !== generation) return;
        running -= 1;
        send();
      });
  }
}

export const readHere = {
  mark(marked: readonly string[]) {
    const added = marked.filter((id) => !ids.has(id));
    if (!added.length) return;
    set(new Set([...ids, ...added]));
    waiting.push(...added);
    send();
  },
  get: () => ids,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  /** The session ended (useNotifications), and between tests. */
  reset() {
    generation += 1;
    waiting = [];
    running = 0;
    set(new Set());
  },
};
