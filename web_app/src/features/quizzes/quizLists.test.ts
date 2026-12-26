import { HttpResponse } from 'msw/http';
import { beforeEach, describe, expect, it } from 'vitest';
import { createQueryClient } from '../../shared/api/queryClient';
import { makeToken } from '../../test/fixtures';
import { quizHandlers } from '../../test/msw/quizzes';
import { server } from '../../test/msw/server';
import { quizId, sampleQuiz, type QuizServer, type ServerQuiz } from '../../test/quizServer';
import { loadSession, SESSION_KEY } from '../auth/session';
import { readWaiting, rememberWaiting } from './deviceStorage';
import { loadCourseQuizzes, loadLectureQuizzes } from './quizLists';
import { checkDelay, settleReady, viewQuiz, watchQuizzes, type QuizNews } from './watchQuizzes';

const USER = 'user-1';
const at = (n: number, over: Partial<ServerQuiz> = {}): ServerQuiz => ({ ...sampleQuiz('en', n), created_at: `2026-12-${10 + n}T08:00:00Z`, ...over });
const exam = { lecture_id: null, source: 'EXAM' as const };
let db: QuizServer;
let before: ((call: string) => Response | void) | undefined;
function install(quizzes: ServerQuiz[]) {
  const mock = quizHandlers(quizzes, (call) => before?.(call));
  db = mock.quiz;
  server.use(mock.handler);
}
const waiting = (id: string, kind: 'lecture' | 'exam' = 'lecture') => rememberWaiting(USER, { id, kind, at: Date.now() });
beforeEach(() => {
  localStorage.setItem(SESSION_KEY, makeToken());
  loadSession();
  before = undefined;
});

describe('the lists', () => {
  const lecture = sampleQuiz('en').lecture_id!;
  const course = sampleQuiz('en').course_id!;

  it('a lecture: newest first, each with its state; a failed one only for who waits for it', async () => {
    const quizzes = [at(1), at(2), at(3), at(4, { status: 'PENDING' }), at(5, { status: 'FAILED' }), at(6, { status: 'FAILED' }), at(7, exam)];
    install(quizzes);
    db.attempt(quizzes[0], ['right', 'right', 'right', 'right', 'wrong'], true);
    db.attempt(quizzes[1], ['right']);
    db.attempt(quizzes[2], []); // started quietly: still new for the student
    waiting(quizId(6));
    const rows = await loadLectureQuizzes(USER, lecture);
    expect(rows.map((row) => [row.quizId, row.state.kind])).toEqual([
      [quizId(6), 'failed'],
      [quizId(4), 'preparing'],
      [quizId(3), 'new'],
      [quizId(2), 'open'],
      [quizId(1), 'done'],
    ]);
    expect(rows.at(-1)?.state).toMatchObject({ percentage: 80 });
  });

  it('their scores cannot be read: the quizzes are still there', async () => {
    install([at(1)]);
    before = (call) => (call.includes('/progress/') ? HttpResponse.error() : undefined);
    expect((await loadLectureQuizzes(USER, lecture))[0].state.kind).toBe('unknown');
  });

  it('a course: those being prepared here and those not finished, not the finished ones or other courses', async () => {
    const quizzes = [at(1, exam), at(2, exam), at(3, { ...exam, status: 'PROCESSING' }), at(4), at(5, { ...exam, course_id: 'other' })];
    install(quizzes);
    db.attempt(quizzes[0], ['right', 'right'], true);
    for (const i of [1, 3, 4]) db.attempt(quizzes[i], ['right']);
    waiting(quizId(3), 'exam');
    expect((await loadCourseQuizzes(USER, course)).map((row) => [row.quizId, row.state.kind]).sort()).toEqual([
      [quizId(2), 'open'],
      [quizId(3), 'preparing'],
    ]);
  });
});

describe('the quiet start of a quiz that became ready', () => {
  it('only one this browser waited for, once, and never one that was taken', async () => {
    const quizzes = [at(1), at(2), at(3)];
    install(quizzes);
    expect(await settleReady(USER, quizId(1))).toBe(false);
    waiting(quizId(2));
    expect(await Promise.all([settleReady(USER, quizId(2)), settleReady(USER, quizId(2))])).toContain(true);
    db.attempt(quizzes[2], ['right'], true);
    waiting(quizId(3));
    await settleReady(USER, quizId(3));
    expect(db.state.attempts.map((attempt) => [attempt.quiz_id, attempt.status])).toEqual([
      [quizId(2), 'IN_PROGRESS'],
      [quizId(3), 'SUBMITTED'],
    ]);
    expect(readWaiting(USER)).toEqual([]);
  });
});

describe('the watch', () => {
  it('asks less and less often, and stops after an hour', () => {
    expect([0, 5, 30, 61].map((minutes) => checkDelay(minutes * 60_000))).toEqual([8_000, 20_000, 60_000, null]);
  });

  it('tells once, not about the quiz that is open, and forgets one that was deleted', async () => {
    install([at(1), at(2), at(3, { status: 'FAILED' })]);
    for (const n of [1, 2, 3, 9]) waiting(quizId(n));
    const close = viewQuiz(quizId(2));
    const news: QuizNews[] = [];
    const watch = watchQuizzes(USER, createQueryClient(), (one) => news.push(one));
    await expect.poll(() => readWaiting(USER).map((quiz) => quiz.id)).toEqual([quizId(2), quizId(3)]);
    document.dispatchEvent(new Event('visibilitychange'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    watch.stop();
    close();
    expect(news.map((one) => [one.quizId, one.status])).toEqual([
      [quizId(1), 'READY'],
      [quizId(3), 'FAILED'],
    ]);
  });
});
