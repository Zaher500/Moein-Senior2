import { listScores, type Quiz, type SubmitData } from './api';
import { fullText, isDontKnow } from './choices';
import { readResults, writeResults } from './deviceStorage';

// Reading a finished attempt, in this one place. The server sends the full result only once, in the
// answer to the submit, so it is kept in this browser; anywhere else only the score can be read.
// When GET /api/quiz/attempts/<id>/result/ exists, it goes into readAttemptResult between the two.

/** How many results this browser keeps for each student. */
const KEEP = 20;

export interface ReviewItem {
  id: string;
  type: 'MCQ' | 'TRUE_FALSE';
  text: string;
  selected: string;
  correct: string;
  isCorrect: boolean;
  dontKnow: boolean;
  explanation: string;
}

export interface AttemptResult {
  attemptId: string;
  quizId: string;
  title: string;
  submittedAt: string;
  percentage: number;
  /** Only when the whole result is known (submitted in this browser). */
  details?: { score: number; total: number; lectureId: string | null; courseId: string | null; items: ReviewItem[] };
}

/** The answer to the submit, in the quiz's own order. */
export function resultOf(quiz: Quiz, submitted: SubmitData, submittedAt = new Date().toISOString()): AttemptResult {
  const questions = new Map(quiz.questions.map((question) => [question.question_id, question]));
  const orderOf = (id: string) => questions.get(id)?.order ?? Number.MAX_SAFE_INTEGER;
  const items = submitted.results
    .map((row): ReviewItem => {
      const question = questions.get(row.question_id);
      return {
        id: row.question_id,
        type: question?.question_type ?? 'MCQ',
        text: row.question_text,
        selected: fullText(question, row.selected_answer),
        correct: fullText(question, row.correct_answer),
        isCorrect: row.is_correct,
        dontKnow: !row.is_correct && !!question && isDontKnow(question, row.selected_answer),
        explanation: row.explanation?.trim() ?? '',
      };
    })
    .sort((a, b) => orderOf(a.id) - orderOf(b.id));
  return {
    attemptId: submitted.attempt_id,
    quizId: quiz.quiz_id,
    title: quiz.title,
    submittedAt,
    percentage: submitted.percentage,
    details: { score: submitted.score, total: submitted.total, lectureId: quiz.lecture_id, courseId: quiz.course_id, items },
  };
}

const stored = (userId: string) => (readResults(userId) ?? []) as AttemptResult[];

export function keepResult(userId: string, result: AttemptResult) {
  let results = [result, ...stored(userId).filter((other) => other.attemptId !== result.attemptId)].slice(0, KEEP);
  // Storage full: the oldest go first.
  while (!writeResults(userId, results) && results.length > 1) results = results.slice(0, -1);
}

export const readKeptResult = (userId: string, attemptId: string) => stored(userId).find((result) => result.attemptId === attemptId);

/** Null: there is no such finished attempt. */
export async function readAttemptResult(userId: string, quizId: string, attemptId: string, signal?: AbortSignal): Promise<AttemptResult | null> {
  const kept = readKeptResult(userId, attemptId);
  if (kept) return kept;
  const entry = (await listScores(signal)).find((score) => score.attempt_id === attemptId && score.quiz_id === quizId);
  return entry ? { attemptId, quizId, title: entry.title, submittedAt: entry.submitted_at, percentage: entry.percentage } : null;
}
