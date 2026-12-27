import { isApiError } from '../../shared/api/errors';
import { subscribeSessionEnded } from '../auth/session';
import { deleteQuiz, getQuizStatus, listMine, postQuiz, type MyQuiz, type QuizChoices } from './api';
import { forgetWaiting, rememberWaiting, saveChoices } from './deviceStorage';
import { refusalOf, type ProblemKey } from './problems';
import { createUploadProgress, type UploadProgress } from '../../shared/lib/uploadProgress';

// Creating a quiz costs money and is never safe to repeat, so one press sends one request:
// - One creation at a time for a lecture (or a course, or a file). Pressing again, also from a window
//   that was closed and opened again, joins the one that is running.
// - Without an answer, the student's quizzes are looked at: is there one like it that is newer than all
//   from before? The next try looks again first: a quiz that was made after all is opened, not made twice.

export type CreateProblem =
  /** The server said no: nothing is being made. */
  | ProblemKey
  /** It is certain that nothing was sent. */
  | 'notSent'
  /** The connection was lost, and there is no new quiz. */
  | 'notReceived'
  /** Nobody can say yet. The next try looks first. */
  | 'unknown'
  /** The old quiz could not be removed, so no new one was made. */
  | 'notReplaced'
  /** The student stopped sending the file. */
  | 'cancelled';

type Kept = 'READY' | 'PROCESSING';
export type CreateOutcome =
  /** `kept`: the old quiz is ready or being written meanwhile, so it stays. `late`: made by an earlier try. */
  { quizId: string; kept?: Kept; late?: true } | { problem: CreateProblem };

/** The service can take a little longer than the connection that asked it. */
const LOOK_AFTER_MS = [0, 2_000, 4_000, 8_000];

const running = new Map<string, Promise<CreateOutcome>>();
/** The request that got no answer: what it asked for, and when the newest quiz from before it was made. */
const lost = new Map<string, { since: number; choices: QuizChoices }>();
/** The last file a quiz was made from, for "try again" (never stored). */
let lastFile: { quizId: string; file: File } | null = null;

/** What a creation is about; there is one at a time for each. */
export const targetOf = ({ kind, courseId, lectureIds }: Pick<QuizChoices, 'kind' | 'courseId' | 'lectureIds'>) => (kind === 'file' ? 'file' : kind === 'exam' ? courseId! : lectureIds[0]);
export const runningCreation = (target: string) => running.get(target);
export const fileOf = (quizId: string) => (lastFile?.quizId === quizId ? lastFile.file : undefined);

// ---- The file on its way ------------------------------------------------------------------------

let progress: UploadProgress | null = null;
let sending: AbortController | null = null;
const listeners = new Set<() => void>();
const askBeforeClosing = (event: BeforeUnloadEvent) => event.preventDefault();
function setProgress(next: UploadProgress | null) {
  progress = next;
  listeners.forEach((listener) => listener());
}
export const fileProgress = {
  get: () => progress,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  /** Only while it is being sent: later the server may make the quiz anyway. */
  cancel() {
    if (!progress?.sent) sending?.abort();
  },
};
/** Another student may be next: nothing of this one is left. */
const forgetAll = () => {
  sending?.abort();
  lastFile = null;
  lost.clear();
  running.clear();
};

// -------------------------------------------------------------------------------------------------

/** `replaces`: a quiz that failed, or waits very long for its turn. It is checked once more, and deleted before the new one is made. */
export function createQuiz(userId: string, choices: QuizChoices, { replaces, file }: { replaces?: string; file?: File } = {}): Promise<CreateOutcome> {
  subscribeSessionEnded(forgetAll); // the same listener is kept once
  const target = targetOf(choices);
  const already = running.get(target);
  if (already) return already;
  const run = create(userId, target, choices, replaces, file)
    .then(async (outcome) => {
      const made = 'quizId' in outcome && !outcome.kept;
      if (made) {
        // Found on a later try: it was made with the choices of then.
        const asked = (outcome.late && lost.get(target)?.choices) || choices;
        lost.delete(target);
        saveChoices(userId, outcome.quizId, asked);
        if (file && !outcome.late) lastFile = { quizId: outcome.quizId, file };
        rememberWaiting(userId, { id: outcome.quizId, kind: asked.kind, at: Date.now() });
      }
      // Everything is kept already: this is only for the student to see how it ended.
      if (file) {
        window.removeEventListener('beforeunload', askBeforeClosing);
        await (made ? progress?.finish() : progress?.settled());
        setProgress(null);
      }
      return outcome;
    })
    .finally(() => {
      if (running.get(target) === run) running.delete(target);
    });
  running.set(target, run);
  return run;
}

export const SOURCES = { lecture: 'EXISTING', topic: 'SCOPE', exam: 'EXAM', file: 'FILE' } as const;
const madeAt = (quiz: MyQuiz) => Date.parse(quiz.created_at);
const newest = async () => (await listMine(1, 50)).quizzes;

/** The quiz that request made, if it arrived. */
async function arrived({ since, choices }: { since: number; choices: QuizChoices }): Promise<string | undefined> {
  const lecture = choices.kind === 'exam' ? null : (choices.lectureIds[0] ?? null);
  return (await newest()).find(
    (quiz) => madeAt(quiz) > since && quiz.source === SOURCES[choices.kind] && quiz.lecture_id === lecture && quiz.course_id === choices.courseId && quiz.title === choices.title && quiz.num_questions === choices.count,
  )?.quiz_id;
}

async function create(userId: string, target: string, choices: QuizChoices, replaces: string | undefined, file: File | undefined): Promise<CreateOutcome> {
  if (replaces) {
    const old = await remove(userId, replaces);
    if (old === 'error') return { problem: 'notReplaced' };
    if (old !== 'gone') return { quizId: replaces, kept: old };
  }
  const way = file && track();
  let since: number;
  try {
    const before = lost.get(target);
    const late = before && (await arrived(before));
    if (late) return { quizId: late, late: true };
    since = Math.max(0, ...(await newest()).map(madeAt));
  } catch {
    return { problem: 'notSent' };
  }
  try {
    return { quizId: (await postQuiz(choices, file, way)).quiz_id };
  } catch (error) {
    if (!isApiError(error)) throw error;
    const refusal = refusalOf(error);
    if (refusal) return { problem: refusal };
    if (file && !progress?.sent) return { problem: error.code === 'aborted' ? 'cancelled' : 'notSent' };
    const request = { since, choices };
    lost.set(target, request);
    let seen = false;
    for (const wait of LOOK_AFTER_MS) {
      await new Promise((resolve) => setTimeout(resolve, wait));
      try {
        const found = await arrived(request);
        if (found) return { quizId: found };
        seen = true;
      } catch {
        // Still no connection: no reason to keep the student waiting.
        if (!seen && wait) break;
        seen = false;
      }
    }
    return { problem: seen && error.code === 'network' ? 'notReceived' : 'unknown' };
  }
}

/** Follows the sending of a file, and lets it be stopped. */
function track() {
  sending = new AbortController();
  const next = createUploadProgress();
  setProgress(next);
  window.addEventListener('beforeunload', askBeforeClosing);
  return { signal: sending.signal, onProgress: next.onProgress, onBodySent: next.onBodySent };
}

const isGone = (error: unknown) => isApiError(error) && error.status === 404;

/** Never one that is being written: it is paid for, and the server ends it by itself if it gets stuck. */
async function remove(userId: string, quizId: string): Promise<'gone' | Kept | 'error'> {
  try {
    const { status } = await getQuizStatus(quizId);
    if (status === 'READY' || status === 'PROCESSING') return status;
    await deleteQuiz(quizId);
  } catch (error) {
    if (!isGone(error)) return 'error';
  }
  forgetWaiting(userId, quizId);
  return 'gone';
}
