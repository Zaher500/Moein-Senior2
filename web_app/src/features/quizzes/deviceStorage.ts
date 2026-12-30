// What the quiz pages keep in this browser, per student (localStorage). A small module of its own:
// logout and the shell read it on every page, without the quiz pages' code.
//   moein.quiz.unsaved.<student>.<attempt>  answers the server has not confirmed yet
//   moein.quiz.waiting.<student>            the quizzes to say "ready" about (QuizWatch): only id, kind and time. Stays after logout
//   moein.quiz.choices.<student>            what they were made from, for "Create it again" (sessionStorage: this tab only)
//   moein.quiz.submitted.<student>          the attempts whose submit was sent from this tab (sessionStorage)

import type { QuizChoices } from './api';

const UNSAVED = 'moein.quiz.unsaved.';
const WAITING = 'moein.quiz.waiting.';
const CHOICES = 'moein.quiz.choices.';
const SUBMITTED = 'moein.quiz.submitted.';

export interface UnsavedAnswers {
  quizId: string;
  /** question id → the answer as it is sent */
  answers: Record<string, string>;
}

function read<T>(key: string, storage: () => Storage = () => localStorage): T | null {
  try {
    return JSON.parse(storage().getItem(key) ?? 'null') as T | null;
  } catch {
    return null; // storage blocked, or not ours
  }
}

/** False when the browser refused (storage full or blocked). */
function write(key: string, value: unknown, storage: () => Storage = () => localStorage): boolean {
  try {
    if (value === null) storage().removeItem(key);
    else storage().setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function keysOf(prefix: string): string[] {
  try {
    return Object.keys(localStorage).filter((key) => key.startsWith(prefix));
  } catch {
    return [];
  }
}

const unsavedKey = (userId: string, attemptId: string) => `${UNSAVED}${userId}.${attemptId}`;

export const readUnsaved = (userId: string, attemptId: string) => read<UnsavedAnswers>(unsavedKey(userId, attemptId))?.answers ?? {};

/** One answer at a time, on top of what is stored now: another tab may have the same attempt open. */
export function storeUnsaved(userId: string, attemptId: string, quizId: string, questionId: string, answer: string) {
  write(unsavedKey(userId, attemptId), { quizId, answers: { ...readUnsaved(userId, attemptId), [questionId]: answer } });
}

/** The server has `answer`. A newer choice for the same question stays. */
export function forgetUnsaved(userId: string, attemptId: string, questionId: string, answer: string) {
  const stored = read<UnsavedAnswers>(unsavedKey(userId, attemptId));
  if (stored?.answers[questionId] !== answer) return;
  delete stored.answers[questionId];
  write(unsavedKey(userId, attemptId), Object.keys(stored.answers).length ? stored : null);
}

export const forgetAttempt = (userId: string, attemptId: string) => write(unsavedKey(userId, attemptId), null);

/** Every attempt of this student with answers that were not sent. */
export function unsavedAttempts(userId: string): Array<UnsavedAnswers & { attemptId: string }> {
  const prefix = unsavedKey(userId, '');
  return keysOf(prefix).flatMap((key) => {
    const stored = read<UnsavedAnswers>(key);
    return stored?.answers ? [{ ...stored, attemptId: key.slice(prefix.length) }] : [];
  });
}

/** Before the server could show a result again, it was kept here (until December 2026). Can go once no browser has any left. */
export function removeOldResults() {
  for (const key of keysOf('moein.quiz.results.')) write(key, null);
}

export interface WaitingQuiz {
  id: string;
  kind: QuizChoices['kind'];
  /** When it was asked for. */
  at: number;
}
const MAX_WAITING = 20;
const waitingListeners = new Set<() => void>();

export const readWaiting = (userId: string) => read<WaitingQuiz[]>(WAITING + userId) ?? [];
function writeWaiting(userId: string, quizzes: WaitingQuiz[]) {
  write(WAITING + userId, quizzes.length ? quizzes.slice(-MAX_WAITING) : null);
  waitingListeners.forEach((listener) => listener());
}
export const rememberWaiting = (userId: string, quiz: WaitingQuiz) => writeWaiting(userId, [...readWaiting(userId).filter((other) => other.id !== quiz.id), quiz]);
export function forgetWaiting(userId: string, quizId: string) {
  const quizzes = readWaiting(userId);
  if (quizzes.some((quiz) => quiz.id === quizId)) writeWaiting(userId, quizzes.filter((quiz) => quiz.id !== quizId));
}
/** Also hears of changes in other tabs. */
export function subscribeWaiting(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(WAITING)) listener();
  };
  waitingListeners.add(listener);
  window.addEventListener('storage', onStorage);
  return () => {
    waitingListeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

const MAX_CHOICES = 10;
const session = () => sessionStorage;
const allChoices = (userId: string) => read<Array<[quizId: string, QuizChoices]>>(CHOICES + userId, session) ?? [];
export const readChoices = (userId: string, quizId: string) => allChoices(userId).find(([id]) => id === quizId)?.[1];
export const saveChoices = (userId: string, quizId: string, choices: QuizChoices) => write(CHOICES + userId, [...allChoices(userId), [quizId, choices]].slice(-MAX_CHOICES), session);

// A submit whose answer was lost may have arrived. Found closed later, the attempt was then not submitted "elsewhere".
const submitted = (userId: string) => read<string[]>(SUBMITTED + userId, session) ?? [];
export const wasSubmitted = (userId: string, attemptId: string) => submitted(userId).includes(attemptId);
export function rememberSubmit(userId: string, attemptId: string, sent: boolean) {
  const others = submitted(userId).filter((id) => id !== attemptId);
  write(SUBMITTED + userId, sent ? [...others, attemptId].slice(-MAX_CHOICES) : others, session);
}

/** At logout: nothing of this student's quizzes stays on the device, except which ones are being prepared (`waiting`: these too). */
export function clearQuizStorage(userId: string, { waiting = false } = {}) {
  if (waiting) writeWaiting(userId, []);
  for (const key of keysOf(unsavedKey(userId, ''))) write(key, null);
  write(CHOICES + userId, null, session);
  write(SUBMITTED + userId, null, session);
}
