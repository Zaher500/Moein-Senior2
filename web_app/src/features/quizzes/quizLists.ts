import { listMine, type InProgressAttempt, type MyQuiz, type Quiz } from './api';

// The student's quizzes as rows: on the quizzes page, a lecture page and a course page. A small module:
// the lecture and course pages ask for the list themselves, without the quiz pages' code.

export type QuizRowState =
  | { kind: 'preparing' | 'failed' | 'new' }
  | { kind: 'open'; answered: number; total: number }
  | { kind: 'done'; percentage: number; attemptId: string };

export interface QuizRow {
  quizId: string;
  title: string;
  /** Null when it is not known if the quiz is about the whole lecture. */
  source: Quiz['source'] | null;
  lectureId: string | null;
  courseId: string | null;
  /** Null when it is not certain: the list says how many were asked for, and a quiz can have fewer. */
  questions: number | null;
  createdAt: string | null;
  /** What decides its place in its section: when it was submitted, last answered, or made. */
  at: string;
  state: QuizRowState;
}

export const isPreparing = (row: QuizRow) => row.state.kind === 'preparing';

function stateOf({ status, in_progress_attempt: open, last_result: last }: MyQuiz): QuizRowState {
  if (status === 'FAILED') return { kind: 'failed' };
  if (status !== 'READY') return { kind: 'preparing' };
  // Opened and left without an answer: for the student nothing has begun.
  if (open?.answered_questions) return { kind: 'open', answered: open.answered_questions, total: open.total_questions };
  if (last) return { kind: 'done', percentage: last.percentage, attemptId: last.attempt_id };
  return { kind: 'new' };
}

export const rowOf = (quiz: MyQuiz): QuizRow => ({
  quizId: quiz.quiz_id,
  title: quiz.title,
  source: quiz.source,
  lectureId: quiz.lecture_id,
  courseId: quiz.course_id,
  // Only a quiz from several lectures always has exactly what was asked for.
  questions: quiz.in_progress_attempt?.total_questions ?? quiz.last_result?.total ?? (quiz.source === 'EXAM' && quiz.status === 'READY' ? quiz.num_questions : null),
  createdAt: quiz.created_at,
  at: (quiz.in_progress_attempt?.answered_questions ? quiz.in_progress_attempt.updated_at : quiz.last_result?.submitted_at) ?? quiz.created_at,
  state: stateOf(quiz),
});

/** A quiz that was begun long ago, and is on a page of the list that is not loaded yet. */
export const rowOfAttempt = (attempt: InProgressAttempt): QuizRow => ({
  quizId: attempt.quiz_id,
  title: attempt.title,
  source: attempt.lecture_id ? null : attempt.course_id ? 'EXAM' : 'FILE',
  lectureId: attempt.lecture_id,
  courseId: attempt.course_id,
  questions: attempt.total_questions,
  createdAt: null,
  at: attempt.started_at,
  state: { kind: 'open', answered: attempt.answered_questions, total: attempt.total_questions },
});

export const SECTIONS = ['now', 'new', 'done', 'failed'] as const;
export type Section = (typeof SECTIONS)[number];
const SECTION_OF: Record<QuizRowState['kind'], Section> = { open: 'now', preparing: 'now', new: 'new', done: 'done', failed: 'failed' };
export const sectionOf = (row: QuizRow) => SECTION_OF[row.state.kind];
/** By state, each with the latest first. What waits: those to go on with, then those being prepared. */
export function sectionsOf(rows: readonly QuizRow[]): Record<Section, QuizRow[]> {
  const sections: Record<Section, QuizRow[]> = { now: [], new: [], done: [], failed: [] };
  const later = [...rows].sort((a, b) => Number(isPreparing(a)) - Number(isPreparing(b)) || Date.parse(b.at) - Date.parse(a.at));
  for (const row of later) sections[sectionOf(row)].push(row);
  return sections;
}

/** The pages move when a quiz is made or deleted meanwhile, so one can come twice. */
export const withoutRepeats = (rows: QuizRow[]) => [...new Map(rows.map((row) => [row.quizId, row])).values()];

/** The most the server gives at once. */
export const PAGE = 50;
/** More than these are not loaded by themselves. */
export const MAX_PAGES = 10;
/** All of them, newest first (one request for up to 50). For the pages that show the quizzes of one lecture or course. */
export async function loadAllRows(signal?: AbortSignal): Promise<QuizRow[]> {
  const rows: QuizRow[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const { quizzes, count } = await listMine(page, PAGE, signal);
    rows.push(...quizzes.map(rowOf));
    if (page * PAGE >= count) break;
  }
  return withoutRepeats(rows);
}
