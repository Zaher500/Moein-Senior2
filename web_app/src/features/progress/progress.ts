import type { TopicStart } from '../quizzes/CreateQuizForm';
import type { LecturePerformance, ProgressData, TopicStats } from './api';

/** More would not be readable on a small phone. */
export const MAX_POINTS = 20;
export const pointsOf = ({ score_trend }: ProgressData) => score_trend.slice(-MAX_POINTS);

export const wrongOf = (topic: TopicStats) => topic.incorrect_answers + topic.unanswered_questions;
/**
 * Topics with enough answers, and enough of them wrong. The server's order: the weakest first. One mistake in three
 * answers is MEDIUM there; one mistake is not a weakness, so it takes two.
 */
export const weakTopics = (topics: readonly TopicStats[]) => topics.filter((topic) => (topic.priority === 'HIGH' || topic.priority === 'MEDIUM') && wrongOf(topic) > 1);

export interface LectureRow {
  id: string;
  /** Null: the lecture was deleted. */
  name: string | null;
  attempts: number;
  average: number;
  /** How many deleted lectures this row stands for. */
  deleted: number;
}
/** Lowest first; what is left of deleted lectures is one row, at the end. */
export function lectureRows(lectures: readonly LecturePerformance[], names: ReadonlyMap<string, { lecture_name: string }>): LectureRow[] {
  const rows = lectures
    .flatMap(({ lecture_id: id, attempts, average_score: average }): LectureRow[] => {
      const name = names.get(id)?.lecture_name;
      return name === undefined ? [] : [{ id, name, attempts, average, deleted: 0 }];
    })
    .sort((a, b) => a.average - b.average);
  const gone = lectures.filter((lecture) => !names.has(lecture.lecture_id));
  if (gone.length) {
    const attempts = gone.reduce((sum, lecture) => sum + lecture.attempts, 0);
    rows.push({ id: 'deleted', name: null, attempts, average: gone.reduce((sum, lecture) => sum + lecture.average_score * lecture.attempts, 0) / attempts, deleted: gone.length });
  }
  return rows;
}

interface Known {
  progress: ProgressData | undefined;
  names: ReadonlyMap<string, { course_id: string }>;
  /** The lectures of each course: can a quiz be made from it? Only courses that still exist and could be loaded. */
  courses: ReadonlyMap<string, ReadonlyArray<{ id: string; name: string; usable: boolean }>>;
}
/**
 * The lectures a topic can be from. `certain`: the service says which (`lectures`, most wrong first), or all quizzes
 * of the course are from the same one. Those that were deleted are left out. Null: from a file, or from a course that
 * is not known (any more).
 */
export function sourceOf({ scope_type, scope_id, lectures: from }: TopicStats, { progress, names, courses }: Known) {
  const courseId = scope_type === 'course' ? scope_id : scope_type === 'lecture' ? names.get(scope_id)?.course_id : undefined;
  const lectures = courseId && courses.get(courseId);
  if (!lectures) return null;
  if (scope_type === 'lecture') return { courseId, ids: [scope_id], certain: true };
  const said = [...(from ?? [])].sort((a, b) => b.incorrect_answers - a.incorrect_answers).flatMap(({ lecture_id: id }) => (lectures.some((lecture) => lecture.id === id) ? id : []));
  if (said.length) return { courseId, ids: said, certain: true };
  const all = lectures.map((lecture) => lecture.id);
  const done = progress?.lecture_performance ?? [];
  // Attempts of exams (or files) are in no lecture: the topic can then be from any lecture.
  if (!progress || done.reduce((sum, lecture) => sum + lecture.attempts, 0) < progress.overview.total_attempts) return { courseId, ids: all, certain: false };
  const ids = all.filter((id) => done.some((lecture) => lecture.lecture_id === id));
  return { courseId, ids, certain: ids.length === 1 && done.every((lecture) => names.has(lecture.lecture_id)) };
}

/** What "quiz me on it" opens the form with; null when no quiz can be made. */
export function startOf(topic: TopicStats, known: Known): TopicStart | null {
  const source = sourceOf(topic, known);
  if (!source) return null;
  const { courseId, ids, certain } = source;
  const among = ids.filter((id) => known.courses.get(courseId)!.some((lecture) => lecture.id === id && lecture.usable));
  // None of those the service names can be used: any other the topic could be from.
  if (!among.length) return topic.lectures?.length ? startOf({ ...topic, lectures: undefined }, known) : null;
  return { topic: topic.topic, courseId, among, ...(certain && { lectureId: among[0] }) };
}
