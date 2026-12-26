import { getQuiz, listInProgress, listLectureQuizzes, listScores, type InProgressAttempt, type Quiz, type ScoreEntry } from './api';
import { readWaiting } from './deviceStorage';

// The quizzes shown on a lecture page and on a course page. A small module: those pages ask for the list
// themselves, and load the quiz pages' code only when there is something to show.

export type QuizRowState =
  | { kind: 'preparing' | 'failed' | 'new' | 'unknown' }
  | { kind: 'open'; answered: number; total: number }
  | { kind: 'done'; percentage: number; attemptId: string };

export interface QuizRow {
  quizId: string;
  title: string;
  /** Null while it is being prepared. */
  questions: number | null;
  /** About one topic of the lecture. */
  topic: boolean;
  createdAt: string | null;
  state: QuizRowState;
}

export const hasPreparing = (rows: QuizRow[] | undefined) => !!rows?.some((row) => row.state.kind === 'preparing');

const newestFirst = (a: QuizRow, b: QuizRow) => Date.parse(b.createdAt ?? '') - Date.parse(a.createdAt ?? '');

function stateOf(quiz: Quiz, open: InProgressAttempt[] | null, scores: ScoreEntry[] | null): QuizRowState {
  if (quiz.status === 'FAILED') return { kind: 'failed' };
  if (quiz.status !== 'READY') return { kind: 'preparing' };
  const attempt = open?.find((other) => other.quiz_id === quiz.quiz_id);
  if (attempt?.answered_questions) return { kind: 'open', answered: attempt.answered_questions, total: attempt.total_questions };
  const last = scores?.filter((score) => score.quiz_id === quiz.quiz_id).sort((a, b) => Date.parse(b.submitted_at) - Date.parse(a.submitted_at))[0];
  if (last) return { kind: 'done', percentage: last.percentage, attemptId: last.attempt_id };
  return { kind: open && scores ? 'new' : 'unknown' };
}

const rowOf = (quiz: Quiz, state: QuizRowState): QuizRow => ({
  quizId: quiz.quiz_id,
  title: quiz.title,
  questions: quiz.status === 'READY' ? quiz.questions.length : null,
  topic: quiz.source === 'SCOPE',
  createdAt: quiz.created_at,
  state,
});

/** A failed quiz is shown only to the browser that is still waiting for it, and until it is opened. */
export async function loadLectureQuizzes(userId: string, lectureId: string, signal?: AbortSignal): Promise<QuizRow[]> {
  const waiting = new Set(readWaiting(userId).map((quiz) => quiz.id));
  const quizzes = (await listLectureQuizzes(lectureId, signal)).filter((quiz) => (quiz.status === 'FAILED' ? waiting.has(quiz.quiz_id) : quiz.status !== 'READY' || quiz.questions.length));
  if (!quizzes.length) return [];
  const nothing = () => null; // the quizzes are worth showing without their state
  const [open, scores] = await Promise.all([listInProgress(signal).catch(nothing), listScores(signal).catch(nothing)]);
  return quizzes.map((quiz) => rowOf(quiz, stateOf(quiz, open, scores))).sort(newestFirst);
}

/**
 * The quizzes from several lectures of a course. The server has no list of them: these are the ones that
 * were started and not submitted, and the ones this browser is waiting for.
 */
export async function loadCourseQuizzes(userId: string, courseId: string, signal?: AbortSignal): Promise<QuizRow[]> {
  const waiting = readWaiting(userId).filter((quiz) => quiz.kind === 'exam');
  const [open, ...waited] = await Promise.all([listInProgress(signal), ...waiting.map((quiz) => getQuiz(quiz.id, signal).catch(() => null))]);
  const started = open
    .filter((attempt) => attempt.course_id === courseId && !attempt.lecture_id)
    .map((attempt): QuizRow => ({
      quizId: attempt.quiz_id,
      title: attempt.title,
      questions: attempt.total_questions,
      topic: false,
      createdAt: attempt.started_at,
      state: attempt.answered_questions ? { kind: 'open', answered: attempt.answered_questions, total: attempt.total_questions } : { kind: 'new' },
    }));
  const own = waited
    .filter((quiz) => quiz !== null)
    .filter((quiz) => quiz.course_id === courseId && !started.some((row) => row.quizId === quiz.quiz_id))
    .map((quiz) => rowOf(quiz, stateOf(quiz, open, [])));
  return [...own, ...started].sort(newestFirst);
}
