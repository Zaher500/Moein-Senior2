// What the quiz pages keep in this browser, per student (localStorage). A small module of its own:
// logout and the shell read it on every page, without the quiz pages' code.
//   moein.quiz.unsaved.<student>.<attempt>  answers the server has not confirmed yet
//   moein.quiz.results.<student>            the last results, with their explanations (attemptResult.ts)

const UNSAVED = 'moein.quiz.unsaved.';
const RESULTS = 'moein.quiz.results.';

export interface UnsavedAnswers {
  quizId: string;
  /** question id → the answer as it is sent */
  answers: Record<string, string>;
}

function read<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null;
  } catch {
    return null; // storage blocked, or not ours
  }
}

/** False when the browser refused (storage full or blocked). */
function write(key: string, value: unknown): boolean {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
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

export const readResults = (userId: string) => read<unknown[]>(RESULTS + userId);
export const writeResults = (userId: string, results: unknown[]) => write(RESULTS + userId, results);

/** At logout: nothing of this student's quizzes stays on the device. */
export function clearQuizStorage(userId: string) {
  for (const key of [...keysOf(unsavedKey(userId, '')), RESULTS + userId]) write(key, null);
}
