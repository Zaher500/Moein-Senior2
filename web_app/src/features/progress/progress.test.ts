import { describe, expect, it } from 'vitest';
import type { ProgressData, TopicStats } from './api';
import { lectureRows, MAX_POINTS, pointsOf, sourceOf, startOf, weakTopics } from './progress';

const topic = (over: Partial<TopicStats> = {}): TopicStats => ({ topic: 'Joins', scope_type: 'course', scope_id: 'c1', incorrect_answers: 2, unanswered_questions: 0, evaluated_questions: 4, priority: 'MEDIUM', ...over });
const progress = (lectures: Array<[id: string, attempts: number, average: number]>, total = lectures.reduce((sum, [, attempts]) => sum + attempts, 0)): ProgressData => ({
  overview: { total_attempts: total, unique_quizzes_completed: total, average_score: 0, best_score: 0, latest_score: 0, total_questions: 0, correct_answers: 0, accuracy: 0 },
  score_trend: Array.from({ length: total }, (_, i) => ({ attempt_id: `a${i}`, quiz_id: 'q', title: '', submitted_at: '', percentage: i })),
  lecture_performance: lectures.map(([lecture_id, attempts, average_score]) => ({ lecture_id, attempts, average_score })),
  difficulty_progression: [],
});
const names = (...lectures: Array<[id: string, course: string]>) => new Map(lectures.map(([id, course_id]) => [id, { lecture_name: id.toUpperCase(), course_id }]));

it('the line shows the latest scores, oldest first', () => {
  const points = pointsOf(progress([['l1', 30, 0]]));
  expect(points).toHaveLength(MAX_POINTS);
  expect(points.at(-1)!.percentage).toBe(29);
});

it('worth reviewing: enough answers and more than one wrong; "no answer" counts as wrong', () => {
  const weak = [topic({ priority: 'HIGH' }), topic({ incorrect_answers: 1, unanswered_questions: 1 })];
  expect(weakTopics([...weak, topic({ incorrect_answers: 1, evaluated_questions: 3 }), topic({ priority: 'LOW' }), topic({ priority: 'INSUFFICIENT_DATA' })])).toEqual(weak);
});

it('lectures: lowest first; the deleted ones are one row at the end, weighted by their attempts', () => {
  const rows = lectureRows(progress([['l1', 1, 90], ['gone1', 1, 40], ['l2', 2, 50], ['gone2', 3, 80]]).lecture_performance, names(['l1', 'c1'], ['l2', 'c1']));
  expect(rows.map(({ name, attempts, average, deleted }) => [name, attempts, average, deleted])).toEqual([['L2', 2, 50, 0], ['L1', 1, 90, 0], [null, 4, 70, 2]]);
});

describe('"Quiz me on it"', () => {
  const courses = new Map([['c1', [{ id: 'l1', name: 'L1', usable: true }, { id: 'l2', name: 'L2', usable: true }, { id: 'old', name: 'Old', usable: false }]]]);
  const known = { names: names(['l1', 'c1'], ['l2', 'c1'], ['old', 'c1'], ['other', 'c2']), courses };
  it('all quizzes of the course are from one lecture: that one', () => {
    expect(startOf(topic(), { ...known, progress: progress([['l1', 2, 50], ['other', 1, 50]]) })).toEqual({ topic: 'Joins', courseId: 'c1', lectureId: 'l1', among: ['l1'] });
  });
  it('from several lectures, or perhaps from a deleted one: the student chooses', () => {
    expect(startOf(topic(), { ...known, progress: progress([['l1', 2, 50], ['l2', 1, 50]]) })).toEqual({ topic: 'Joins', courseId: 'c1', among: ['l1', 'l2'] });
    expect(startOf(topic(), { ...known, progress: progress([['l1', 2, 50], ['gone', 1, 50]]) })).toEqual({ topic: 'Joins', courseId: 'c1', among: ['l1'] });
  });
  it('an exam was taken, or the results could not be loaded: any lecture of the course', () => {
    expect(startOf(topic(), { ...known, progress: progress([['l1', 2, 50]], 3) })).toEqual({ topic: 'Joins', courseId: 'c1', among: ['l1', 'l2'] });
    expect(startOf(topic(), { ...known, progress: undefined })?.among).toEqual(['l1', 'l2']);
  });
  it('the service says which lectures the topic is from: those that still work, the most wrong first, which is chosen', () => {
    const from = (...lectures: Array<[id: string, wrong: number]>) => topic({ lectures: lectures.map(([lecture_id, incorrect_answers]) => ({ lecture_id, incorrect_answers, total_questions: 5 })) });
    const results = { ...known, progress: progress([['l1', 2, 50]], 9) };
    expect(startOf(from(['l1', 1], ['l2', 4]), results)).toEqual({ topic: 'Joins', courseId: 'c1', lectureId: 'l2', among: ['l2', 'l1'] });
    expect(startOf(from(['l1', 1], ['old', 4], ['gone', 3]), results)).toEqual({ topic: 'Joins', courseId: 'c1', lectureId: 'l1', among: ['l1'] });
    // The name is shown when one is left.
    expect(sourceOf(from(['l1', 1], ['gone', 3]), results)).toEqual({ courseId: 'c1', ids: ['l1'], certain: true });
    // None is left: as if it said nothing.
    for (const none of [from(['gone', 3]), from(['old', 3]), from(['gone', 1], ['old', 3])]) expect(startOf(none, results)).toEqual({ topic: 'Joins', courseId: 'c1', among: ['l1', 'l2'] });
    expect(startOf(from(['old', 3]), { ...known, progress: progress([['old', 2, 50]]) })).toBeNull();
    expect(startOf(from(), results)?.among).toEqual(['l1', 'l2']); // said nothing: as before
  });
  it('a quiz that knows only its lecture: that one', () => {
    expect(startOf(topic({ scope_type: 'lecture', scope_id: 'l2' }), { ...known, progress: undefined })).toEqual({ topic: 'Joins', courseId: 'c1', lectureId: 'l2', among: ['l2'] });
  });
  it('no action: from a file, a deleted course or lecture, a file type quizzes cannot be made from', () => {
    const results = { ...known, progress: progress([['old', 2, 50]]) };
    expect(startOf(topic(), results)).toBeNull();
    // Where it is from is still said.
    expect(sourceOf(topic(), results)).toEqual({ courseId: 'c1', ids: ['old'], certain: true });
    expect(startOf(topic({ scope_id: 'gone' }), results)).toBeNull();
    expect(startOf(topic({ scope_type: 'lecture', scope_id: 'gone' }), results)).toBeNull();
    expect(startOf(topic({ scope_type: 'quiz', scope_id: 'q' }), results)).toBeNull();
  });
});
