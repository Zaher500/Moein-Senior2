import { request } from '../../shared/api/client';

// Quiz service, analytics (docs/Moein-Frontend-API-Reference.md §8). Only submitted attempts count, every repeat of
// a quiz too; "I don't know" and questions without an answer count as wrong.

export interface ScorePoint {
  attempt_id: string;
  quiz_id: string;
  title: string;
  submitted_at: string;
  percentage: number;
}

export interface LecturePerformance {
  lecture_id: string;
  attempts: number;
  average_score: number;
}

export interface ProgressData {
  overview: {
    total_attempts: number;
    unique_quizzes_completed: number;
    /** Over every attempt. */
    average_score: number;
    best_score: number;
    latest_score: number;
    total_questions: number;
    correct_answers: number;
    accuracy: number;
  };
  /** Oldest first, all of them. */
  score_trend: ScorePoint[];
  /** Exams and quizzes from a file are not in it. */
  lecture_performance: LecturePerformance[];
  difficulty_progression: Array<{ difficulty: number }>;
}

export interface TopicStats {
  topic: string;
  /** Where the topic was asked. A quiz that knows its course counts for the course, also when it is from one lecture. */
  scope_type: 'course' | 'lecture' | 'quiz';
  scope_id: string;
  incorrect_answers: number;
  unanswered_questions: number;
  evaluated_questions: number;
  /** The lectures its questions are from, most wrong first (no answer counts as wrong). Empty: from a file. An older service does not send it. */
  lectures?: Array<{ lecture_id: string; total_questions: number; incorrect_answers: number }>;
  /** HIGH from 60% wrong, MEDIUM from 30%; INSUFFICIENT_DATA under three answers. */
  priority: 'HIGH' | 'MEDIUM' | 'LOW' | 'INSUFFICIENT_DATA';
}

const data = async <T>(call: Promise<{ data: T }>) => (await call).data;

export const getProgress = (signal?: AbortSignal) => data(request<{ data: ProgressData }>('/api/quiz/progress/', { signal }));
/** Weakest first. */
export const getReviewTopics = (signal?: AbortSignal) => data(request<{ data: { topic_performance: TopicStats[] } }>('/api/quiz/review-topics/', { signal }));
