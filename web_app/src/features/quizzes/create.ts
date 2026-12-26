import { isApiError } from '../../shared/api/errors';
import { deleteQuiz, getQuizStatus, listLectureQuizzes, postQuiz, type QuizChoices } from './api';
import { forgetWaiting, rememberWaiting, saveChoices } from './deviceStorage';

// Creating a quiz costs money and is never safe to repeat, so one press sends one request:
// - One creation at a time for a lecture (or a course). Pressing again, also from a window that was
//   closed and opened again, joins the one that is running.
// - Without an answer, the lecture's quizzes are compared with those from before. The next try looks
//   again first: a quiz that was made after all is opened, not made twice.
// - A quiz from several lectures is in no list, so nobody can look: the student is told exactly that.

export type CreateProblem =
  /** The server said no, or it is certain that nothing was sent. */
  | 'failed'
  /** The connection was lost, and the lecture has no new quiz. */
  | 'notReceived'
  /** Nobody can say. */
  | 'unknown'
  /** The old quiz could not be removed, so no new one was made. */
  | 'notReplaced';

export type CreateOutcome =
  /** `ready`: the old quiz became ready meanwhile, so it stays. `late`: made by an earlier try. */
  { quizId: string; ready?: true; late?: true } | { problem: CreateProblem };

/** The service can take a little longer than the connection that asked it. */
const LOOK_AFTER_MS = [0, 2_000, 4_000];

const running = new Map<string, Promise<CreateOutcome>>();
/** Lecture → the request that got no answer, and its quizzes from before it. */
const lost = new Map<string, { before: Set<string>; choices: QuizChoices }>();

export const targetOf = ({ kind, courseId, lectureIds }: Pick<QuizChoices, 'kind' | 'courseId' | 'lectureIds'>) => (kind === 'exam' ? courseId : lectureIds[0]);
export const runningCreation = (target: string) => running.get(target);

/** `replaces`: a quiz that is late or failed. It is checked once more, and deleted before the new one is made. */
export function createQuiz(userId: string, choices: QuizChoices, replaces?: string): Promise<CreateOutcome> {
  const target = targetOf(choices);
  const already = running.get(target);
  if (already) return already;
  const run = create(userId, choices, replaces)
    .then((outcome) => {
      if ('quizId' in outcome && !outcome.ready) {
        // Found on a later try: it was made with the choices of then.
        const made = (outcome.late && lost.get(target)?.choices) || choices;
        lost.delete(target);
        saveChoices(userId, outcome.quizId, made);
        rememberWaiting(userId, { id: outcome.quizId, kind: made.kind, at: Date.now() });
      }
      return outcome;
    })
    .finally(() => running.delete(target));
  running.set(target, run);
  return run;
}

async function create(userId: string, choices: QuizChoices, replaces: string | undefined): Promise<CreateOutcome> {
  if (replaces) {
    const old = await remove(userId, replaces);
    if (old === 'ready') return { quizId: replaces, ready: true };
    if (old === 'error') return { problem: 'notReplaced' };
  }
  const lectureId = choices.kind === 'exam' ? null : choices.lectureIds[0];
  let before: Set<string> | undefined;
  /** The newest quiz that was not there before. */
  const arrived = async (lecture: string) => (await listLectureQuizzes(lecture)).filter((quiz) => !before?.has(quiz.quiz_id)).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0]?.quiz_id;

  if (lectureId) {
    try {
      before = lost.get(lectureId)?.before;
      const late = before && (await arrived(lectureId));
      if (late) return { quizId: late, late: true };
      before ??= new Set((await listLectureQuizzes(lectureId)).map((quiz) => quiz.quiz_id));
    } catch {
      return { problem: 'failed' }; // nothing was sent
    }
  }
  try {
    return { quizId: (await postQuiz(choices)).quiz_id };
  } catch (error) {
    if (!isApiError(error)) throw error;
    // An answer of the Quiz service itself. The gateway's own "no answer in time" is a 500 too, without `success`.
    const refused = error.status > 0 && (error.status < 500 || (error.body as { success?: unknown } | undefined)?.success === false);
    if (refused) return { problem: 'failed' };
    if (!lectureId || !before) return { problem: 'unknown' };
    lost.set(lectureId, { before, choices });
    let seen = false;
    for (const wait of LOOK_AFTER_MS) {
      await new Promise((resolve) => setTimeout(resolve, wait));
      try {
        const found = await arrived(lectureId);
        if (found) return { quizId: found };
        seen = true;
      } catch {
        seen = false;
      }
    }
    return { problem: seen && error.code === 'network' ? 'notReceived' : 'unknown' };
  }
}

const isGone = (error: unknown) => isApiError(error) && error.status === 404;

async function remove(userId: string, quizId: string): Promise<'gone' | 'ready' | 'error'> {
  try {
    if ((await getQuizStatus(quizId)).status === 'READY') return 'ready';
    await deleteQuiz(quizId);
  } catch (error) {
    if (!isGone(error)) return 'error';
  }
  forgetWaiting(userId, quizId);
  return 'gone';
}
