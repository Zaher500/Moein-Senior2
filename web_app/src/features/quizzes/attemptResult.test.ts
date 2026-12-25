import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeToken } from '../../test/fixtures';
import { quizHandlers } from '../../test/msw/quizzes';
import { server } from '../../test/msw/server';
import { mixedQuiz, sampleQuiz, type QuizServer, type ServerQuiz } from '../../test/quizServer';
import { signIn } from '../auth/session';
import type { Quiz, SubmitData } from './api';
import { keepResult, readAttemptResult, readKeptResult, resultOf, type AttemptResult } from './attemptResult';
import { DONT_KNOW } from './choices';

let db: QuizServer;
const quiz = sampleQuiz('en');
beforeEach(() => {
  const mock = quizHandlers([quiz]);
  db = mock.quiz;
  server.use(mock.handler);
  signIn(makeToken());
});

const submitted = (of: ServerQuiz, answers: string[]) => {
  const mock = quizHandlers([of]).quiz;
  mock.attempt(of, answers);
  return (mock.handle('POST', `/api/quiz/${of.quiz_id}/submit/`)!.body as { data: SubmitData }).data;
};
const plain = (n: number): AttemptResult => ({ attemptId: `a${n}`, quizId: quiz.quiz_id, title: 'T', submittedAt: '2026-12-25T09:00:00Z', percentage: n });

describe('resultOf', () => {
  it("is in the quiz's order, whatever order the server answers in", () => {
    const data = submitted(quiz, ['right', 'wrong', DONT_KNOW, 'right', 'right']);
    const result = resultOf(quiz as Quiz, { ...data, results: [...data.results].reverse() });
    expect(result.details?.items.map((item) => item.id)).toEqual(quiz.questions.map((question) => question.question_id));
    expect(result.details?.items.map((item) => [item.isCorrect, item.dontKnow])).toEqual([[true, false], [false, false], [false, true], [true, false], [true, false]]);
    expect(result).toMatchObject({ percentage: 60, details: { score: 3, total: 5 } });
  });
  it('"I don\'t know" as a real option is an ordinary answer', () => {
    const mixed = mixedQuiz();
    const data = submitted(mixed, Array(7).fill('right'));
    expect(resultOf(mixed as Quiz, data).details?.items[5]).toMatchObject({ isCorrect: true, dontKnow: false });
  });
});

it('an answer the server could only keep the start of is shown whole', () => {
  const mixed = mixedQuiz();
  const [long] = mixed.questions[0].options;
  expect(long.length).toBeGreaterThan(255);
  const item = resultOf(mixed as Quiz, submitted(mixed, Array(7).fill('right'))).details?.items[0];
  expect(item).toMatchObject({ isCorrect: true, selected: long, correct: long });
});

describe('kept results', () => {
  it('the last 20, per student', () => {
    for (let n = 1; n <= 22; n += 1) keepResult('user-1', plain(n));
    expect(readKeptResult('user-1', 'a22')).toBeDefined();
    expect(readKeptResult('user-1', 'a3')).toBeDefined();
    expect(readKeptResult('user-1', 'a2')).toBeUndefined();
    expect(readKeptResult('user-2', 'a22')).toBeUndefined();
  });
  it('a full storage drops the oldest instead of failing', () => {
    for (let n = 1; n <= 5; n += 1) keepResult('user-1', plain(n));
    const real = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (value.length > 400) throw new DOMException('full', 'QuotaExceededError');
      real.call(this, key, value);
    });
    keepResult('user-1', plain(6));
    spy.mockRestore();
    expect(readKeptResult('user-1', 'a6')).toBeDefined();
    expect(readKeptResult('user-1', 'a1')).toBeUndefined();
  });
});

it('elsewhere only the score is known; an unknown attempt is nothing', async () => {
  const id = db.attempt(quiz, ['right', 'wrong', 'right', 'right', 'right'], true);
  expect(await readAttemptResult('user-1', quiz.quiz_id, id)).toMatchObject({ percentage: 80, title: quiz.title });
  expect((await readAttemptResult('user-1', quiz.quiz_id, id))?.details).toBeUndefined();
  expect(await readAttemptResult('user-1', quiz.quiz_id, 'other')).toBeNull();
});
