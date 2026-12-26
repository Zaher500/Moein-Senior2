import { request, uploadWithProgress, type UploadOptions } from '../../shared/api/client';
import type { CourseLecturesResponse, CourseSummary } from '../courses/api';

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
  /** Why it FAILED, for problems.ts. The service's own words (`error`) are never shown. */
  error_code: string | null;
}

/** One quiz in GET mine/. It has no questions, and `num_questions` is how many were asked for, not how many there are. */
export interface MyQuiz extends Omit<Quiz, 'questions'> {
  in_progress_attempt: { attempt_id: string; answered_questions: number; total_questions: number; updated_at: string } | null;
  last_result: { attempt_id: string; total: number; percentage: number; submitted_at: string } | null;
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

/** A submitted attempt: the answer to the submit, and to GET result/ later. */
export interface ResultData {
  attempt_id: string;
  quiz_id: string;
  title: string;
  score: number;
  total: number;
  percentage: number;
  submitted_at: string;
  results: Array<
    QuizQuestion & {
      /** Null: this question was never answered. */
      selected_answer: string | null;
      correct_answer: string;
      is_correct: boolean;
      explanation: string | null;
    }
  >;
}

export type QuizMode = 'mixed' | 'mcq' | 'true_false';

/** What a quiz is made from. */
export interface QuizChoices {
  /** The whole lecture, one topic in it, several lectures of a course, or a file of the student's. */
  kind: 'lecture' | 'topic' | 'exam' | 'file';
  /** Null for a file. */
  courseId: string | null;
  /** One; several for an exam, none for a file. */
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
/** After the last byte of a file: the gateway's virus check (up to 65 s to send it on, 60 s for the verdict), then up to 60 s for the service. */
const FILE_ANSWER_TIMEOUT_MS = 200_000;

export const getQuiz = (quizId: string, signal?: AbortSignal) => data(request<{ data: Quiz }>(`/api/quiz/${quizId}/`, { signal }));

type Created = { data: { quiz_id: string; status: QuizStatus } };

/** Costs money, and the server cannot tell a repeat from a new one: called only by createQuiz (create.ts). */
export function postQuiz({ kind, courseId, lectureIds, topic, count, mode, title }: QuizChoices, file?: File, upload?: UploadOptions) {
  if (file) {
    const form = new FormData();
    for (const [name, value] of Object.entries({ title, num_questions: String(count), question_mode: mode })) form.append(name, value);
    form.append('file', file);
    return data(uploadWithProgress<Created>('/api/quiz/generate/file/', form, { ...upload, responseTimeoutMs: FILE_ANSWER_TIMEOUT_MS }));
  }
  const common = { course_id: courseId, num_questions: count, question_mode: mode, title };
  const [path, json] =
    kind === 'exam'
      ? ['exam', { ...common, selection_mode: 'selected', lecture_ids: lectureIds }]
      : [kind === 'topic' ? 'scope' : 'existing', { ...common, lecture_id: lectureIds[0], ...(kind === 'topic' && { scope: topic }) }];
  return data(request<Created>(`/api/quiz/generate/${path as string}/`, { method: 'POST', json, timeoutMs: CREATE_TIMEOUT_MS }));
}

export const getQuizStatus = (quizId: string) => data(request<{ data: { quiz_id: string; status: QuizStatus } }>(`/api/quiz/${quizId}/status/`));

export const deleteQuiz = (quizId: string) => request(`/api/quiz/${quizId}/`, { method: 'DELETE', timeoutMs: DELETE_TIMEOUT_MS });

/** The student's quizzes of every status, newest first, at most 50 at a time. */
export const listMine = (page: number, pageSize: number, signal?: AbortSignal) =>
  data(request<{ data: { count: number; page: number; page_size: number; quizzes: MyQuiz[] } }>('/api/quiz/mine/', { query: { page: String(page), page_size: String(pageSize) }, signal }));

export const listInProgress = (signal?: AbortSignal) => data(request<{ data: InProgressAttempt[] }>('/api/quiz/attempts/in-progress/', { signal }));

/** Starts an attempt, or returns the open one with its saved answers. Never call it to "check": it can create one. */
export const startAttempt = (quizId: string) => data(request<{ data: AttemptData }>(`/api/quiz/${quizId}/attempts/start/`, { method: 'POST', json: {} }));

export const saveAnswer = (attemptId: string, questionId: string, answer: string) =>
  request(`/api/quiz/attempts/${attemptId}/answer/`, { method: 'PUT', json: { question_id: questionId, selected_answer: answer } });

/** Safe to repeat: with its id, an attempt that is submitted already answers with the result it has. */
export const submitQuiz = (quizId: string, attemptId: string) =>
  data(request<{ data: ResultData }>(`/api/quiz/${quizId}/submit/`, { method: 'POST', json: { attempt_id: attemptId }, timeoutMs: SUBMIT_TIMEOUT_MS }));

/** 409 while the attempt is not submitted. */
export const getAttemptResult = (attemptId: string, signal?: AbortSignal) => data(request<{ data: ResultData }>(`/api/quiz/attempts/${attemptId}/result/`, { signal }));

// ---- The Course service: what a quiz can be made from, and names. The answers are kept under the same keys
// as on the course pages, which ask through their own file: this one must not load it.

export const listCourses = (signal?: AbortSignal) => request<{ count: number; courses: CourseSummary[] }>('/api/courses/', { signal });
export const listCourseLectures = (courseId: string, signal?: AbortSignal) => request<CourseLecturesResponse>(`/api/courses/${courseId}/lectures/`, { signal });

export interface LectureName {
  lecture_id: string;
  lecture_name: string;
  course_id: string;
  course_name: string;
}
/** At most 50. A lecture that was deleted is left out. */
export const listLectureNames = (ids: string[], signal?: AbortSignal) => request<{ lectures: LectureName[] }>('/api/lectures/names/', { query: { ids: ids.join() }, signal });
