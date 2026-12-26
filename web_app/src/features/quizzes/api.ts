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
  source: 'EXISTING' | 'SCOPE' | 'EXAM' | 'FILE';
  num_questions: number;
  created_at: string;
  /** Why it FAILED, in the service's own words: never shown. */
  error: string | null;
}

export interface AttemptData {
  attempt_id: string;
  quiz_id: string;
  answers: Array<{ question_id: string; selected_answer: string }>;
}

export interface InProgressAttempt {
  attempt_id: string;
  quiz_id: string;
  title: string;
  lecture_id: string | null;
  course_id: string | null;
  answered_questions: number;
  total_questions: number;
  started_at: string;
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

export type QuizMode = 'mixed' | 'mcq' | 'true_false';

/** What a quiz is made from. */
export interface QuizChoices {
  /** The whole lecture, one topic in it, or several lectures of a course. */
  kind: 'lecture' | 'topic' | 'exam';
  courseId: string;
  /** One, except for an exam. */
  lectureIds: string[];
  topic?: string;
  count: number;
  mode: QuizMode;
  title: string;
}

const data = async <T>(call: Promise<{ data: T }>) => (await call).data;

/** Grading waits for a second database, up to the gateway's 60 s: its answer should arrive first. */
const SUBMIT_TIMEOUT_MS = 75_000;
/** The service reads the lecture's file before it answers: the same. */
const CREATE_TIMEOUT_MS = 75_000;
/** It also deletes from a second database, which can take half a minute. */
const DELETE_TIMEOUT_MS = 45_000;

export const getQuiz = (quizId: string, signal?: AbortSignal) => data(request<{ data: Quiz }>(`/api/quiz/${quizId}/`, { signal }));

/** Costs money, and the server cannot tell a repeat from a new one: called only by createQuiz (create.ts). */
export function postQuiz({ kind, courseId, lectureIds, topic, count, mode, title }: QuizChoices) {
  const common = { course_id: courseId, num_questions: count, question_mode: mode, title };
  const [path, json] =
    kind === 'exam'
      ? ['exam', { ...common, selection_mode: 'selected', lecture_ids: lectureIds }]
      : [kind === 'topic' ? 'scope' : 'existing', { ...common, lecture_id: lectureIds[0], ...(kind === 'topic' && { scope: topic }) }];
  return data(request<{ data: { quiz_id: string; status: QuizStatus } }>(`/api/quiz/generate/${path as string}/`, { method: 'POST', json, timeoutMs: CREATE_TIMEOUT_MS }));
}

export const getQuizStatus = (quizId: string) => data(request<{ data: { quiz_id: string; status: QuizStatus } }>(`/api/quiz/${quizId}/status/`));

export const deleteQuiz = (quizId: string) => request(`/api/quiz/${quizId}/`, { method: 'DELETE', timeoutMs: DELETE_TIMEOUT_MS });

/** Every quiz of one lecture, with its questions. */
export const listLectureQuizzes = (lectureId: string, signal?: AbortSignal) => data(request<{ data: Quiz[] }>(`/api/quiz/lecture/${lectureId}/`, { signal }));

export const listInProgress = (signal?: AbortSignal) => data(request<{ data: InProgressAttempt[] }>('/api/quiz/attempts/in-progress/', { signal }));

/** Starts an attempt, or returns the open one with its saved answers. Never call it to "check": it can create one. */
export const startAttempt = (quizId: string) => data(request<{ data: AttemptData }>(`/api/quiz/${quizId}/attempts/start/`, { method: 'POST', json: {} }));

export const saveAnswer = (attemptId: string, questionId: string, answer: string) =>
  request(`/api/quiz/attempts/${attemptId}/answer/`, { method: 'PUT', json: { question_id: questionId, selected_answer: answer } });

/** Always without answers: the server grades what it has saved, so sending it twice is harmless (the second is a 400). */
export const submitQuiz = (quizId: string) => data(request<{ data: SubmitData }>(`/api/quiz/${quizId}/submit/`, { method: 'POST', json: {}, timeoutMs: SUBMIT_TIMEOUT_MS }));

export const listScores = async (signal?: AbortSignal) =>
  (await data(request<{ data: { score_trend: ScoreEntry[] } }>('/api/quiz/progress/', { signal }))).score_trend;
