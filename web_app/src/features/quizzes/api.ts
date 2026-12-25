import { request } from '../../shared/api/client';

// Quiz service (docs/Moein-Frontend-API-Reference.md §8). Every answer is {success, message, data}.

export type QuizStatus = 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED';

export interface QuizQuestion {
  question_id: string;
  question_type: 'MCQ' | 'TRUE_FALSE';
  question_text: string;
  /** Empty for TRUE_FALSE. Can hold blank and repeated texts (choices.ts). */
  options: string[];
  order: number;
}

export interface Quiz {
  quiz_id: string;
  /** Null for an exam or a quiz from a file. */
  lecture_id: string | null;
  course_id: string | null;
  title: string;
  status: QuizStatus;
  questions: QuizQuestion[];
}

export interface AttemptData {
  attempt_id: string;
  quiz_id: string;
  answers: Array<{ question_id: string; selected_answer: string }>;
}

export interface InProgressAttempt {
  attempt_id: string;
  quiz_id: string;
  answered_questions: number;
  total_questions: number;
}

export interface SubmitData {
  attempt_id: string;
  score: number;
  total: number;
  percentage: number;
  results: Array<{
    question_id: string;
    question_text: string;
    selected_answer: string;
    correct_answer: string;
    is_correct: boolean;
    explanation: string | null;
  }>;
}

export interface ScoreEntry {
  attempt_id: string;
  quiz_id: string;
  title: string;
  submitted_at: string;
  percentage: number;
}

const data = async <T>(call: Promise<{ data: T }>) => (await call).data;

/** Grading waits for a second database, up to the gateway's 60 s: its answer should arrive first. */
const SUBMIT_TIMEOUT_MS = 75_000;

export const getQuiz = (quizId: string, signal?: AbortSignal) => data(request<{ data: Quiz }>(`/api/quiz/${quizId}/`, { signal }));

export const listInProgress = (signal?: AbortSignal) => data(request<{ data: InProgressAttempt[] }>('/api/quiz/attempts/in-progress/', { signal }));

/** Starts an attempt, or returns the open one with its saved answers. Never call it to "check": it can create one. */
export const startAttempt = (quizId: string) => data(request<{ data: AttemptData }>(`/api/quiz/${quizId}/attempts/start/`, { method: 'POST', json: {} }));

export const saveAnswer = (attemptId: string, questionId: string, answer: string) =>
  request(`/api/quiz/attempts/${attemptId}/answer/`, { method: 'PUT', json: { question_id: questionId, selected_answer: answer } });

/** Always without answers: the server grades what it has saved, so sending it twice is harmless (the second is a 400). */
export const submitQuiz = (quizId: string) => data(request<{ data: SubmitData }>(`/api/quiz/${quizId}/submit/`, { method: 'POST', json: {}, timeoutMs: SUBMIT_TIMEOUT_MS }));

export const listScores = async (signal?: AbortSignal) =>
  (await data(request<{ data: { score_trend: ScoreEntry[] } }>('/api/quiz/progress/', { signal }))).score_trend;
