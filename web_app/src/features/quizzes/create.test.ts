import { HttpResponse } from 'msw/http';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeToken } from '../../test/fixtures';
import { quizHandlers } from '../../test/msw/quizzes';
import { server } from '../../test/msw/server';
import { quizId, sampleQuiz, type QuizServer, type ServerQuiz } from '../../test/quizServer';
import { loadSession, SESSION_KEY } from '../auth/session';
import type { QuizChoices } from './api';
import { createQuiz as create } from './create';
import { clearQuizStorage, readChoices, readWaiting, rememberWaiting } from './deviceStorage';

const USER = 'user-1';
const like = sampleQuiz('en');
// Another lecture in each test: what an unanswered request left behind belongs to its lecture.
let nth = 0;
let choices: QuizChoices;
let db: QuizServer;
let before: ((call: string) => Promise<Response | void> | Response | void) | undefined;

function install(quizzes: ServerQuiz[] = []) {
  const mock = quizHandlers(quizzes, (call) => before?.(call));
  db = mock.quiz;
  server.use(mock.handler);
}
/** Without the real wait between two looks. */
async function createQuiz(...args: Parameters<typeof create>) {
  let done = false;
  const outcome = create(...args).finally(() => (done = true));
  while (!done) await vi.advanceTimersByTimeAsync(200);
  return outcome;
}
const created = () => db.state.created.length;
/** The request arrives, its answer does not. */
const loseAnswer = () => {
  before = (call) => {
    if (!call.includes('/generate/')) return;
    before = undefined;
    db.handle('POST', '/api/quiz/generate/existing/', { lecture_id: choices.lectureIds[0], course_id: choices.courseId, num_questions: 10, title: 'T' });
    return HttpResponse.error();
  };
};

beforeEach(() => {
  localStorage.setItem(SESSION_KEY, makeToken());
  loadSession();
  before = undefined;
  choices = { kind: 'lecture', courseId: like.course_id!, lectureIds: [`30000000-0000-4000-8000-0000000009${String(++nth).padStart(2, '0')}`], count: 10, mode: 'mixed', title: 'T' };
  install();
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

describe('creating a quiz', () => {
  it('sends what was chosen, and remembers only id, kind and time for later', async () => {
    const outcome = await createQuiz(USER, { ...choices, kind: 'topic', topic: 'Joins', mode: 'mcq' });
    expect(outcome).toEqual({ quizId: quizId(501) });
    expect(db.state.created).toEqual([['scope', { course_id: choices.courseId, lecture_id: choices.lectureIds[0], scope: 'Joins', num_questions: 10, question_mode: 'mcq', title: 'T' }]]);
    expect(readWaiting(USER)).toEqual([{ id: quizId(501), kind: 'topic', at: expect.any(Number) as number }]);
    expect(readChoices(USER, quizId(501))?.topic).toBe('Joins');
    clearQuizStorage(USER); // logging out
    expect(readWaiting(USER)).toHaveLength(1);
    expect(readChoices(USER, quizId(501))).toBeUndefined();
  });

  it('several lectures: always the chosen ones, never "the whole course"', async () => {
    await createQuiz(USER, { ...choices, kind: 'exam', lectureIds: ['a', 'b'] });
    expect(db.state.created[0]).toEqual(['exam', { course_id: choices.courseId, selection_mode: 'selected', lecture_ids: ['a', 'b'], num_questions: 10, question_mode: 'mixed', title: 'T' }]);
  });

  it('asked twice while the first is running: one quiz, and both get it', async () => {
    const [a, b] = await Promise.all([createQuiz(USER, choices), createQuiz(USER, choices)]);
    expect(a).toEqual(b);
    expect(created()).toBe(1);
  });

  it('the answer is lost but the quiz was made: that one is opened', async () => {
    loseAnswer();
    expect(await createQuiz(USER, choices)).toEqual({ quizId: quizId(501) });
    expect(created()).toBe(1);
  });

  it('the answer is lost and there is no new quiz: says so; the next try makes one', async () => {
    before = (call) => (call.includes('/generate/') ? HttpResponse.error() : undefined);
    expect(await createQuiz(USER, choices)).toEqual({ problem: 'notReceived' });
    before = undefined;
    expect(await createQuiz(USER, choices)).toEqual({ quizId: quizId(501) });
    expect(created()).toBe(1);
  });

  it('made after we stopped looking: the next try finds it and makes no second one', async () => {
    before = (call) => (call.includes('/generate/') ? HttpResponse.error() : undefined);
    await createQuiz(USER, choices);
    before = undefined;
    db.handle('POST', '/api/quiz/generate/existing/', { lecture_id: choices.lectureIds[0], course_id: choices.courseId, num_questions: 10, title: 'T' });
    expect(await createQuiz(USER, { ...choices, count: 20 })).toEqual({ quizId: quizId(501), late: true });
    expect(created()).toBe(1);
    expect(readChoices(USER, quizId(501))?.count).toBe(10); // the choices it was made with
  });

  it('several lectures, the answer is lost: nobody can say, and nothing is sent again by itself', async () => {
    let sent = 0;
    before = (call) => {
      if (!call.includes('/generate/')) return;
      sent += 1;
      return HttpResponse.error();
    };
    expect(await createQuiz(USER, { ...choices, kind: 'exam', courseId: `course-${nth}` })).toEqual({ problem: 'unknown' });
    expect(sent).toBe(1);
  });

  it("the gateway's own 500 is no answer of the service: it looks; the service's refusal is final", async () => {
    before = (call) => (call.includes('/generate/') ? HttpResponse.json({ error: 'timeout' }, { status: 500 }) : undefined);
    expect(await createQuiz(USER, choices)).toEqual({ problem: 'unknown' });
    before = (call) => (call.includes('/generate/') ? HttpResponse.json({ success: false, message: 'File extraction failed', data: null }, { status: 500 }) : undefined);
    expect(await createQuiz(USER, choices)).toEqual({ problem: 'failed' });
  });

  it("the lecture's quizzes cannot be read first: nothing is sent", async () => {
    before = (call) => (call.includes('/lecture/') ? HttpResponse.error() : undefined);
    expect(await createQuiz(USER, choices)).toEqual({ problem: 'failed' });
    expect(created()).toBe(0);
  });
});

describe('in the place of an old one', () => {
  const old = (status: ServerQuiz['status']) => {
    install([{ ...like, status, lecture_id: choices.lectureIds[0] }]);
    rememberWaiting(USER, { id: like.quiz_id, kind: 'lecture', at: 1 });
  };

  it('still not ready: the old one goes first, then one new one', async () => {
    old('PENDING');
    const calls: string[] = [];
    before = (call) => void calls.push(call.replace(/[0-9a-f-]{36}/, ':id'));
    expect(await createQuiz(USER, choices, like.quiz_id)).toEqual({ quizId: quizId(501) });
    expect(calls).toEqual(['GET /api/quiz/:id/status/', 'DELETE /api/quiz/:id/', 'GET /api/quiz/lecture/:id/', 'POST /api/quiz/generate/existing/']);
    expect(db.state.quizzes.map((quiz) => quiz.quiz_id)).toEqual([quizId(501)]);
    expect(readWaiting(USER).map((quiz) => quiz.id)).toEqual([quizId(501)]);
  });

  it('ready meanwhile: it stays, and nothing is made', async () => {
    old('READY');
    expect(await createQuiz(USER, choices, like.quiz_id)).toEqual({ quizId: like.quiz_id, ready: true });
    expect([created(), db.state.deleted.length]).toEqual([0, 0]);
  });

  it('cannot be removed: nothing is made. Removed already: goes on', async () => {
    old('FAILED');
    before = (call) => (call.startsWith('DELETE') ? HttpResponse.error() : undefined);
    expect(await createQuiz(USER, choices, like.quiz_id)).toEqual({ problem: 'notReplaced' });
    expect(created()).toBe(0);
    before = undefined;
    db.handle('DELETE', `/api/quiz/${like.quiz_id}/`);
    expect(await createQuiz(USER, choices, like.quiz_id)).toEqual({ quizId: quizId(501) });
  });
});
