import { isApiError } from '../../shared/api/errors';
import { getSession, subscribeSession } from '../auth/session';
import { listInProgress, saveAnswer, type AttemptData } from './api';
import { forgetAttempt, forgetUnsaved, readUnsaved, storeUnsaved, unsavedAttempts } from './deviceStorage';

// The answers of the attempts open in this tab, and their saving.
// - Every choice is written to the device first and removed once the server has it, so a reload, a
//   lost connection or an expired session loses nothing.
// - One request at a time per attempt (also across tabs, with a browser lock), always with the
//   latest choice: the server keeps whichever arrives last.
// - A failed save is tried again by itself, but only while the attempt is still open.

export type SaveState = 'saved' | 'saving' | 'waiting';

export interface AttemptState {
  attemptId: string;
  quizId: string;
  /** What the student has chosen: confirmed or not. */
  answers: Readonly<Record<string, string>>;
  /** Not confirmed by the server yet. */
  unsaved: Readonly<Record<string, string>>;
  save: SaveState;
  /** Submitted (or gone) while it was open here: nothing can be saved any more. */
  closed: boolean;
}

/** Shown for at least this long, so a quick save does not flicker. */
const MIN_SAVING_MS = 400;
const RETRY_MS = [3_000, 6_000, 12_000, 30_000];

const attempts = new Map<string, AttemptState>();
const failures = new Map<string, number>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
/** Attempts whose saving loop is running. */
const running = new Map<string, Promise<boolean>>();
const listeners = new Set<() => void>();
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The student everything here belongs to. */
let owner: string | null = null;
/** Changes when everything is forgotten: a save from before must not go on with an attempt opened after. */
let epoch = 0;
const currentUser = () => getSession()?.claims.userId ?? null;

function patch(attemptId: string, changes: Partial<AttemptState>) {
  const state = attempts.get(attemptId);
  if (!state) return;
  attempts.set(attemptId, { ...state, ...changes });
  for (const listener of listeners) listener();
}

function without(answers: Readonly<Record<string, string>>, questionId: string) {
  const rest = { ...answers };
  delete rest[questionId];
  return rest;
}

// ---- Other tabs: the same attempt shows the same choice -----------------------------------------

type Message = { userId: string; attemptId: string; closed?: true; questionId?: string; answer?: string };
let channel: BroadcastChannel | null = null;

function tell(message: Omit<Message, 'userId'>) {
  if (owner) channel?.postMessage({ ...message, userId: owner } satisfies Message);
}

function onMessage({ data: message }: MessageEvent<Message>) {
  const state = message.userId === owner ? attempts.get(message.attemptId) : undefined;
  if (!state) return;
  if (message.closed) return close(state.attemptId);
  const { questionId, answer } = message;
  if (!questionId || answer === undefined) return;
  patch(state.attemptId, {
    answers: { ...state.answers, [questionId]: answer },
    // The other tab sends it. An older choice waiting here must not arrive after it.
    unsaved: questionId in state.unsaved ? { ...state.unsaved, [questionId]: answer } : state.unsaved,
  });
}

// ---- Saving ----------------------------------------------------------------------------------------

/** One request at a time across tabs; browsers without locks have it per tab. */
const exclusive = <T>(attemptId: string, run: () => Promise<T>): Promise<T> =>
  typeof navigator !== 'undefined' && navigator.locks ? (navigator.locks.request(`moein.quiz.${attemptId}`, run) as Promise<T>) : run();

function close(attemptId: string) {
  clearTimeout(timers.get(attemptId));
  if (owner) forgetAttempt(owner, attemptId);
  patch(attemptId, { closed: true, unsaved: {}, save: 'saved' });
}

/** Is it still open? Null when the server cannot say now. */
export async function isAttemptOpen(attemptId: string): Promise<boolean | null> {
  try {
    return (await listInProgress()).some((attempt) => attempt.attempt_id === attemptId);
  } catch {
    return null;
  }
}

/** True when everything there was is saved; false when it stopped (it tries again by itself if that can help). */
async function saveLoop(attemptId: string): Promise<boolean> {
  const user = owner;
  const began = epoch;
  const mine = () => (owner === user && epoch === began ? attempts.get(attemptId) : undefined);
  const startedAt = Date.now();
  // While it is trying again, it still says "not saved yet".
  if (mine()?.save === 'saved') patch(attemptId, { save: 'saving' });
  for (;;) {
    const questionId = Object.keys(mine()?.unsaved ?? {})[0];
    if (!questionId) break;
    try {
      await exclusive(attemptId, async () => {
        // Read inside the lock: the choice may have changed while waiting for it.
        const answer = mine()?.unsaved[questionId];
        if (answer === undefined || !user) return;
        await saveAnswer(attemptId, questionId, answer);
        forgetUnsaved(user, attemptId, questionId, answer);
        const now = mine();
        if (now?.unsaved[questionId] === answer) patch(attemptId, { unsaved: without(now.unsaved, questionId) });
      });
      failures.delete(attemptId);
    } catch (error) {
      if (!mine() || (isApiError(error) && error.status === 401)) return false; // the session is over; the device keeps them
      // Refused, not lost on the way: probably submitted in another tab or on another device.
      const refused = isApiError(error) && error.status >= 400 && error.status < 500 && error.status !== 429;
      if (refused && (await isAttemptOpen(attemptId)) === false) {
        close(attemptId);
        return false;
      }
      if (!mine()) return false;
      const count = failures.get(attemptId) ?? 0;
      failures.set(attemptId, count + 1);
      patch(attemptId, { save: 'waiting' });
      clearTimeout(timers.get(attemptId));
      timers.set(attemptId, setTimeout(() => void save(attemptId), RETRY_MS[Math.min(count, RETRY_MS.length - 1)]));
      return false;
    }
  }
  await wait(MIN_SAVING_MS - (Date.now() - startedAt));
  const state = mine();
  if (state && Object.keys(state.unsaved).length === 0) patch(attemptId, { save: 'saved' });
  return true;
}

/** Sends what is not saved yet. Resolves when there is nothing left to send, or it did not work now. */
async function save(attemptId: string): Promise<void> {
  const state = attempts.get(attemptId);
  if (!state || state.closed || Object.keys(state.unsaved).length === 0) return;
  clearTimeout(timers.get(attemptId));
  let run = running.get(attemptId);
  if (!run) {
    const own = saveLoop(attemptId).finally(() => {
      if (running.get(attemptId) === own) running.delete(attemptId);
    });
    run = own;
    running.set(attemptId, run);
  }
  // Again for a choice made in the very last moment of the loop.
  if (await run) await save(attemptId);
}

function retryAll() {
  if (document.visibilityState === 'hidden') return;
  for (const attemptId of attempts.keys()) void save(attemptId);
}

let connected = false;
/** Listens for the connection, the other tabs and the session, from the first attempt on. */
function connect() {
  const user = currentUser();
  if (owner !== user) {
    forgetAll();
    owner = user;
  }
  if (connected) return;
  connected = true;
  window.addEventListener('online', retryAll);
  document.addEventListener('visibilitychange', retryAll);
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel('moein.quiz');
    channel.onmessage = onMessage;
  }
  // Another student, or nobody: this tab forgets everything. What was not sent stays on the device.
  subscribeSession(() => {
    if (currentUser() !== owner) connect();
  });
}

function forgetAll() {
  epoch += 1;
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
  failures.clear();
  running.clear();
  attempts.clear();
  for (const listener of listeners) listener();
}

export const attemptStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  get: (attemptId: string): AttemptState | undefined => attempts.get(attemptId),

  /**
   * Opens what POST start answered. `unsavedBefore`: the choices that were not saved when it was
   * asked; one saved meanwhile may be missing from its answer.
   */
  open(attempt: AttemptData, unsavedBefore: Readonly<Record<string, string>> = {}) {
    connect();
    if (!owner) return;
    const attemptId = attempt.attempt_id;
    const unsaved = readUnsaved(owner, attemptId);
    const saved = Object.fromEntries(attempt.answers.map((answer) => [answer.question_id, answer.selected_answer]));
    attempts.set(attemptId, {
      attemptId,
      quizId: attempt.quiz_id,
      answers: { ...saved, ...unsavedBefore, ...unsaved },
      unsaved,
      save: attempts.get(attemptId)?.save ?? 'saved',
      closed: false,
    });
    for (const listener of listeners) listener();
    void save(attemptId);
  },

  choose(attemptId: string, questionId: string, answer: string) {
    const state = attempts.get(attemptId);
    if (!state || state.closed || !owner || state.answers[questionId] === answer) return;
    storeUnsaved(owner, attemptId, state.quizId, questionId, answer);
    // A new choice goes to the end of the line, so an earlier one is never overtaken for long.
    patch(attemptId, {
      answers: { ...state.answers, [questionId]: answer },
      unsaved: { ...without(state.unsaved, questionId), [questionId]: answer },
    });
    tell({ attemptId, questionId, answer });
    void save(attemptId);
  },

  /** Sends now what is waiting. True when everything is saved. */
  async flush(attemptId: string): Promise<boolean> {
    await save(attemptId);
    const state = attempts.get(attemptId);
    return !!state && !state.closed && Object.keys(state.unsaved).length === 0;
  },

  /** Submitted, here or elsewhere. */
  close(attemptId: string) {
    close(attemptId);
    tell({ attemptId, closed: true });
  },

  reset() {
    forgetAll();
    owner = null;
    listeners.clear();
    connected = false;
    channel?.close();
    channel = null;
    window.removeEventListener('online', retryAll);
    document.removeEventListener('visibilitychange', retryAll);
  },
};

/**
 * Answers left on the device by an earlier visit: sent if their attempt is still open, forgotten if
 * not. True when nothing is left to send.
 */
export async function sendUnsavedAnswers(): Promise<boolean> {
  connect();
  const user = owner;
  if (!user) return true;
  const stored = unsavedAttempts(user);
  if (!stored.length) return true;
  // Without the list each is tried anyway: a closed attempt refuses it, and the saving goes on by itself.
  const open = await listInProgress().then(
    (list) => new Set(list.map((attempt) => attempt.attempt_id)),
    () => null,
  );
  if (owner !== user) return false;
  const sent = await Promise.all(
    stored.map(async ({ attemptId, quizId, answers }) => {
      if (open && !open.has(attemptId)) {
        close(attemptId);
        forgetAttempt(user, attemptId);
        return true;
      }
      if (!attempts.has(attemptId)) attempts.set(attemptId, { attemptId, quizId, answers, unsaved: answers, save: 'saved', closed: false });
      return attemptStore.flush(attemptId);
    }),
  );
  return sent.every(Boolean);
}
