import { HttpResponse } from 'msw/http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeToken } from '../../test/fixtures';
import { quizHandlers } from '../../test/msw/quizzes';
import { server } from '../../test/msw/server';
import { sampleQuiz, type QuizServer } from '../../test/quizServer';
import { signIn, signOut } from '../auth/session';
import { startAttempt } from './api';
import { attemptStore, sendUnsavedAnswers } from './attemptStore';
import { readUnsaved, storeUnsaved } from './deviceStorage';

const quiz = sampleQuiz('en');
const [q1, q2] = quiz.questions.map((question) => question.question_id);
const [a, b, c] = quiz.questions[0].options;
let db: QuizServer;
let before: ((call: string) => Promise<Response | void> | Response | void) | undefined;

beforeEach(() => {
  before = undefined;
  const mock = quizHandlers([quiz], (call) => before?.(call));
  db = mock.quiz;
  server.use(mock.handler);
  signIn(makeToken());
});
afterEach(() => vi.useRealTimers());

async function open() {
  const attempt = await startAttempt(quiz.quiz_id);
  attemptStore.open(attempt);
  return attempt.attempt_id;
}
const settled = (id: string) => vi.waitFor(() => expect(attemptStore.get(id)?.save).toBe('saved'));
const offline = (call: string) => (call.startsWith('PUT') ? HttpResponse.error() : undefined);

describe('saving', () => {
  it('sends one request at a time, and the latest choice last', async () => {
    const id = await open();
    let running = 0;
    let most = 0;
    before = async (call) => {
      if (!call.startsWith('PUT')) return;
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 30));
      running -= 1;
    };
    attemptStore.choose(id, q1, a);
    await new Promise((resolve) => setTimeout(resolve, 10));
    attemptStore.choose(id, q1, b);
    attemptStore.choose(id, q2, 'True');
    attemptStore.choose(id, q1, c);
    expect(attemptStore.get(id)?.save).toBe('saving');
    await settled(id);
    expect(most).toBe(1);
    expect(db.state.saved.filter(([question]) => question === q1).map(([, answer]) => answer)).toEqual([a, c]); // b was replaced in time
    expect(attemptStore.get(id)).toMatchObject({ answers: { [q1]: c, [q2]: 'True' }, unsaved: {} });
    expect(readUnsaved('user-1', id)).toEqual({});
  });

  it('keeps an answer on the device while the server cannot be reached, says so, and sends it by itself later', async () => {
    const id = await open();
    before = offline;
    attemptStore.choose(id, q1, a);
    await vi.waitFor(() => expect(attemptStore.get(id)?.save).toBe('waiting'));
    expect(readUnsaved('user-1', id)).toEqual({ [q1]: a });
    expect(await attemptStore.flush(id)).toBe(false);
    before = undefined;
    window.dispatchEvent(new Event('online'));
    await settled(id);
    expect(db.state.saved).toEqual([[q1, a]]);
    expect(readUnsaved('user-1', id)).toEqual({});
  });

  it('closes the attempt when it was submitted elsewhere, and forgets what cannot be sent', async () => {
    const id = await open();
    db.state.attempts[0].status = 'SUBMITTED';
    attemptStore.choose(id, q1, a);
    await vi.waitFor(() => expect(attemptStore.get(id)?.closed).toBe(true));
    expect(readUnsaved('user-1', id)).toEqual({});
    expect(db.state.attempts).toHaveLength(1);
  });

  it('a refusal while the attempt is still open is tried again, not taken for "submitted"', async () => {
    const id = await open();
    before = (call) => (call.startsWith('PUT') ? HttpResponse.json({ success: false, message: 'x' }, { status: 400 }) : undefined);
    attemptStore.choose(id, q1, a);
    await vi.waitFor(() => expect(attemptStore.get(id)?.save).toBe('waiting'));
    expect(attemptStore.get(id)?.closed).toBe(false);
  });

  it('a saved answer that the start did not know yet is not lost from view', async () => {
    const attempt = await startAttempt(quiz.quiz_id);
    attemptStore.open(attempt, { [q1]: b });
    expect(attemptStore.get(attempt.attempt_id)?.answers).toEqual({ [q1]: b });
  });
});

describe('answers left by an earlier visit', () => {
  it('are sent when their attempt is still open', async () => {
    const attempt = await startAttempt(quiz.quiz_id);
    storeUnsaved('user-1', attempt.attempt_id, quiz.quiz_id, q1, a);
    expect(await sendUnsavedAnswers()).toBe(true);
    expect(db.state.saved).toEqual([[q1, a]]);
    expect(readUnsaved('user-1', attempt.attempt_id)).toEqual({});
  });
  it('are forgotten when it was submitted, and never start a new attempt', async () => {
    const old = db.attempt(quiz, ['right'], true);
    storeUnsaved('user-1', old, quiz.quiz_id, q1, a);
    expect(await sendUnsavedAnswers()).toBe(true);
    expect(db.state.saved).toEqual([]);
    expect(db.state.attempts).toHaveLength(1);
    expect(readUnsaved('user-1', old)).toEqual({});
  });
  it('stay when the server cannot be reached', async () => {
    const attempt = await startAttempt(quiz.quiz_id);
    storeUnsaved('user-1', attempt.attempt_id, quiz.quiz_id, q1, a);
    before = () => HttpResponse.error();
    expect(await sendUnsavedAnswers()).toBe(false);
    expect(readUnsaved('user-1', attempt.attempt_id)).toEqual({ [q1]: a });
  });
});

it('the session ends: this tab forgets the attempt, the device keeps the answer for the same student only', async () => {
  const id = await open();
  before = offline;
  attemptStore.choose(id, q1, a);
  await vi.waitFor(() => expect(attemptStore.get(id)?.save).toBe('waiting'));
  signOut('expired');
  expect(attemptStore.get(id)).toBeUndefined();
  expect(readUnsaved('user-1', id)).toEqual({ [q1]: a });
  signIn(makeToken({ userId: 'user-2' }));
  before = undefined;
  expect(await sendUnsavedAnswers()).toBe(true);
  expect(db.state.saved).toEqual([]);
});

it('a save from before the session ended does not go on with the attempt when it is opened again', async () => {
  const id = await open();
  const held: Array<() => void> = [];
  before = async (call) => {
    if (call.startsWith('PUT')) await new Promise<void>((resolve) => held.push(resolve));
  };
  attemptStore.choose(id, q1, a);
  await vi.waitFor(() => expect(held).toHaveLength(1));
  signOut('expired');
  signIn(makeToken());
  await open(); // sends what the device kept
  await vi.waitFor(() => expect(held).toHaveLength(2));
  attemptStore.choose(id, q2, 'True');
  held[0]();
  await vi.waitFor(() => expect(db.state.saved).toHaveLength(1));
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(held).toHaveLength(2); // still one request at a time
  held[1]();
  await vi.waitFor(() => expect(held).toHaveLength(3));
  held[2]();
  await settled(id);
  expect(db.state.saved.at(-1)).toEqual([q2, 'True']);
});
