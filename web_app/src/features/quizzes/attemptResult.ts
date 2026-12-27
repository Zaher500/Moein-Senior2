import type { ResultData } from './api';
import { fullText, isDontKnow } from './choices';

export interface ReviewItem {
  id: string;
  type: 'MCQ' | 'TRUE_FALSE';
  text: string;
  /** Null: it was never answered (possible in an old attempt; this app asks for an answer to every question). */
  selected: string | null;
  correct: string;
  outcome: 'right' | 'wrong' | 'dontKnow' | 'unanswered';
  explanation: string;
}

export interface AttemptResult {
  attemptId: string;
  quizId: string;
  title: string;
  submittedAt: string;
  percentage: number;
  score: number;
  total: number;
  items: ReviewItem[];
}

/** What the server says about a submitted attempt, as the result page shows it. */
export function resultOf(data: ResultData): AttemptResult {
  const items = [...data.results]
    .sort((a, b) => a.order - b.order)
    .map((row): ReviewItem => {
      const selected = row.selected_answer?.trim() ? row.selected_answer : null;
      return {
        id: row.question_id,
        type: row.question_type,
        text: row.question_text,
        selected: selected && fullText(row, selected),
        correct: fullText(row, row.correct_answer),
        outcome: row.is_correct ? 'right' : selected === null ? 'unanswered' : isDontKnow(row, selected) ? 'dontKnow' : 'wrong',
        explanation: row.explanation?.trim() ?? '',
      };
    });
  return { attemptId: data.attempt_id, quizId: data.quiz_id, title: data.title, submittedAt: data.submitted_at, percentage: data.percentage, score: data.score, total: data.total, items };
}

/** One calm sentence: what the student knows, and what is left. "Little is left" only when that is true. */
export function sentenceOf(percentage: number) {
  if (percentage >= 100) return 'quiz.result.all';
  if (percentage >= 90) return 'quiz.result.high';
  if (percentage >= 75) return 'quiz.result.good';
  return percentage >= 40 ? 'quiz.result.middle' : 'quiz.result.low';
}
