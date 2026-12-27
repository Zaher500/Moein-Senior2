import { beforeEach, describe, expect, it } from 'vitest';
import { createQueryClient } from '../../shared/api/queryClient';
import { makeToken } from '../../test/fixtures';
import { quizHandlers } from '../../test/msw/quizzes';
import { server } from '../../test/msw/server';
import { quizId, sampleQuiz, type QuizServer, type ServerQuiz } from '../../test/quizServer';
import { loadSession, SESSION_KEY } from '../auth/session';
import { readWaiting, rememberWaiting } from './deviceStorage';
import { loadAllRows } from './quizLists';
import { checkDelay, viewQuiz, watchQuizzes, type QuizNews } from './watchQuizzes';

const USER = 'user-1';
const at = (n: number, over: Partial<ServerQuiz> = {}): ServerQuiz => ({ ...sampleQuiz('en', n), created_at: `2026-12-${10 + n}T08:00:00Z`, ...over });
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

describe('the rows', () => {
  it('newest first, each with its state', async () => {
    const quizzes = [at(1), at(2), at(3), at(4, { status: 'PENDING' }), at(5, { status: 'FAILED' })];
    install(quizzes);
    db.attempt(quizzes[0], ['right', 'right', 'right', 'right', 'wrong'], true);
    db.attempt(quizzes[1], ['right']);
    db.attempt(quizzes[2], []); // opened and left without an answer: still new for the student
    const rows = await loadAllRows();
    expect(rows.map((row) => [row.quizId, row.state.kind])).toEqual([
      [quizId(5), 'failed'],
      [quizId(4), 'preparing'],
      [quizId(3), 'new'],
      [quizId(2), 'open'],
      [quizId(1), 'done'],
    ]);
    expect(rows.at(-1)?.state).toMatchObject({ percentage: 80 });
    expect(rows.at(-1)?.questions).toBe(5);
    expect(rows[2].questions).toBe(5); // it is known from the open attempt
  });

  it('taken again: the open attempt is what counts', async () => {
    const quiz = at(1);
    install([quiz]);
    db.attempt(quiz, ['right', 'right', 'right', 'right', 'right'], true);
    db.attempt(quiz, ['right']);
    expect((await loadAllRows())[0].state).toEqual({ kind: 'open', answered: 1, total: 5 });
  });

  it('more than one page: all of them, each once', async () => {
    install(Array.from({ length: 60 }, (_, i) => ({ ...sampleQuiz('en', i + 1), created_at: new Date(1_760_000_000_000 + i).toISOString() })));
    const rows = await loadAllRows();
    expect(new Set(rows.map((row) => row.quizId)).size).toBe(60);
    expect(rows).toHaveLength(60);
  });
});

describe('the watch', () => {
  it('asks less and less often, and stops after two hours', () => {
    expect([0, 5, 119, 121].map((minutes) => checkDelay(minutes * 60_000))).toEqual([8_000, 20_000, 60_000, null]);
  });

  it('tells once, not about the quiz that is open, and forgets one that was deleted', async () => {
    install([at(1), at(2), at(3, { status: 'FAILED' })]);
    for (const n of [1, 2, 3, 9]) waiting(quizId(n));
    const close = viewQuiz(quizId(2));
    const news: QuizNews[] = [];
    const watch = watchQuizzes(USER, createQueryClient(), (one) => news.push(one));
    await expect.poll(() => readWaiting(USER).map((quiz) => quiz.id)).toEqual([quizId(2)]);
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
