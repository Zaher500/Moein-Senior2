import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse } from 'msw/http';
import { beforeEach, describe, expect, it } from 'vitest';
import i18n from '../../i18n';
import { makeToken } from '../../test/fixtures';
import { quizHandlers } from '../../test/msw/quizzes';
import { server } from '../../test/msw/server';
import { mixedQuiz, quizId, sampleQuiz, type QuizServer, type ServerQuiz } from '../../test/quizServer';
import { renderApp } from '../../test/renderApp';
import { queryKeys } from '../../shared/api/queryClient';
import { setPreferences } from '../../theme/preferences';
import { getSession } from '../auth/session';
import type { Quiz } from './api';
import { DONT_KNOW } from './choices';
import { readUnsaved, saveChoices, storeUnsaved, wasSubmitted } from './deviceStorage';
import './LogoutWithUnsaved'; // loaded before the tests' clock starts (renderApp.tsx)
import './forms'; // loaded before the tests' clock starts
import './quizzesChunk';

const t = i18n.t.bind(i18n);
const quiz = sampleQuiz('en');
let db: QuizServer;
let before: ((call: string) => Promise<Response | void> | Response | void) | undefined;

function install(quizzes: ServerQuiz[] = [quiz]) {
  const mock = quizHandlers(quizzes, (call) => before?.(call));
  db = mock.quiz;
  server.use(mock.handler);
}
beforeEach(() => {
  setPreferences({ lang: 'en' });
  window.scrollTo = () => {}; // jsdom has none
  before = undefined;
  install();
});

const button = (name: string) => screen.getByRole('button', { name });
const position = (number: number, total = 5) => screen.findByText(t('quiz.take.position', { number, total }), { selector: 'p' });
const choose = (user: ReturnType<typeof userEvent.setup>, name: string) => user.click(screen.getByRole('radio', { name }));

async function open(path = `/quizzes/${quiz.quiz_id}`) {
  const app = await renderApp(path, { token: makeToken() });
  return { user: userEvent.setup(), path: () => app.router.state.location.pathname, router: app.router, queryClient: app.queryClient };
}
async function begin() {
  const app = await open();
  await app.user.click(await screen.findByRole('button', { name: /quiz$/ }));
  await screen.findByRole('radiogroup');
  return app;
}
const resultUrl = (attempt: string) => `/quizzes/${quiz.quiz_id}/results/${attempt}`;
const dontKnow = () => t('quiz.answers.dontKnow');

describe('the start screen', () => {
  it('says what is coming and starts nothing by itself', async () => {
    await open();
    expect(await screen.findByRole('heading', { level: 2, name: quiz.title })).toBeInTheDocument();
    expect(screen.getByText(/5 questions · Multiple choice, and true or false/)).toBeInTheDocument();
    expect(screen.getByText(t('quiz.start.saved'))).toBeInTheDocument();
    expect(button(t('quiz.start.start'))).toBeInTheDocument();
    expect(db.state.attempts).toHaveLength(0);
  });

  it('continues at the first question without an answer', async () => {
    db.attempt(quiz, ['right', DONT_KNOW]);
    const { user } = await open();
    expect(await screen.findByText(t('quiz.start.progress', { answered: 2, total: 5 }))).toBeInTheDocument();
    await user.click(button(t('quiz.start.continue')));
    await position(3);
    await user.click(button(t('quiz.take.previous')));
    expect(screen.getByRole('radio', { name: dontKnow() })).toBeChecked();
    expect(db.state.attempts).toHaveLength(1);
  });

  it('was submitted on another device after this page opened: shows that result, starts nothing', async () => {
    const id = db.attempt(quiz, ['right', 'right', 'right', 'right', 'right']);
    const { user, path } = await open();
    await screen.findByRole('button', { name: t('quiz.start.continue') });
    db.handle('POST', `/api/quiz/${quiz.quiz_id}/submit/`);
    await user.click(button(t('quiz.start.continue')));
    expect(await screen.findByText(t('quiz.result.elsewhere'))).toBeInTheDocument();
    expect(path()).toBe(resultUrl(id));
    expect(db.state.attempts).toHaveLength(1);
  });

  it('fewer questions than asked for: the real number, and why. Not when it has as many', async () => {
    install([{ ...quiz, num_questions: 10 }]);
    await open();
    expect(await screen.findByText(/5 questions/)).toBeInTheDocument();
    expect(screen.getByText(t('quiz.start.fewer', { asked: 10 }))).toBeInTheDocument();
  });

  it.each([
    // status, source, questions asked for, minutes ago, what it says
    ['PENDING', 'EXISTING', 10, 9, 'long'],
    ['PENDING', 'EXISTING', 10, 11, 'late'],
    ['PROCESSING', 'EXISTING', 10, 2, 'writing'],
    ['PROCESSING', 'EXISTING', 10, 600, 'long'],
    ['PENDING', 'EXAM', 20, 29, 'queued'],
    ['PENDING', 'EXAM', 20, 99, 'long'],
    ['PENDING', 'EXAM', 20, 101, 'late'],
    ['PENDING', 'EXAM', 5, 51, 'late'],
    ['PROCESSING', 'EXAM', 20, 600, 'long'],
  ] as const)('%s, %s with %i questions, after %i minutes: %s', async (status, source, num_questions, minutes, stage) => {
    install([{ ...quiz, status, source, num_questions, questions: [], created_at: new Date(Date.now() - minutes * 60_000).toISOString() }]);
    await open();
    expect(await screen.findByText(t(`quiz.preparing.${stage}`))).toBeInTheDocument();
    expect(screen.queryAllByRole('button', { name: t('quiz.preparing.again') })).toHaveLength(stage === 'late' ? 1 : 0);
  });

  it('an exam made in this tab: its number of lectures is known', async () => {
    install([{ ...quiz, status: 'PENDING', source: 'EXAM', num_questions: 20, questions: [], created_at: new Date(Date.now() - 21 * 60_000).toISOString() }]);
    saveChoices('user-1', quiz.quiz_id, { kind: 'exam', courseId: quiz.course_id, lectureIds: ['a', 'b'], count: 20, mode: 'mixed', title: quiz.title });
    await open();
    expect(await screen.findByText(t('quiz.preparing.late'))).toBeInTheDocument();
  });

  it.each([
    ['not found', () => install([]), 'quiz.notFound.title'],
    ['being prepared', () => install([{ ...quiz, status: 'PROCESSING', questions: [] }]), 'quiz.preparing.title'],
    ['failed', () => install([{ ...quiz, status: 'FAILED', questions: [] }]), 'quiz.failed.title'],
    ['ready without questions', () => install([{ ...quiz, questions: [] }]), 'quiz.failed.title'],
  ] as const)('%s', async (_, arrange, title) => {
    arrange();
    await open();
    expect(await screen.findByRole('heading', { level: 2, name: t(title) })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /quiz/i })).not.toBeInTheDocument();
  });

  it('an address that is no quiz asks the server nothing', async () => {
    await open('/quizzes/nonsense');
    expect(await screen.findByRole('heading', { name: t('quiz.notFound.title') })).toBeInTheDocument();
  });

  it("never shows the server's own error text", async () => {
    before = (call) => (call.startsWith('GET') ? HttpResponse.json({ success: false, message: 'IntegrityError: secret_table', data: null }, { status: 500 }) : undefined);
    const { user } = await open();
    expect(await screen.findByText(t('quiz.loadError'))).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('secret_table');
    before = undefined;
    await user.click(button(t('common.retry')));
    expect(await screen.findByRole('button', { name: t('quiz.start.start') })).toBeInTheDocument();
  });
});

describe('answering', () => {
  it('is a real radio group, saves each choice and stays on the question', async () => {
    const { user } = await begin();
    const group = screen.getByRole('radiogroup', { name: /What is the first goal/ });
    expect(within(group).getAllByRole('radio')).toHaveLength(5);
    expect(screen.getByRole('heading', { level: 3, name: /What is the first goal/ })).toHaveFocus();
    await choose(user, quiz.questions[0].options[1]);
    await position(1);
    await waitFor(() => expect(db.state.saved).toEqual([[quiz.questions[0].question_id, quiz.questions[0].options[1]]]));
    await user.keyboard('{ArrowUp}');
    await waitFor(() => expect(db.state.saved.at(-1)?.[1]).toBe(quiz.questions[0].options[0]));
  });

  it('saves "I don\'t know" as the same English text in Arabic', async () => {
    setPreferences({ lang: 'ar' });
    const { user } = await open();
    await user.click(await screen.findByRole('button', { name: t('quiz.start.start') }));
    await user.click(await screen.findByRole('radio', { name: 'لا أعرف' }));
    await waitFor(() => expect(db.state.saved).toEqual([[quiz.questions[0].question_id, "I don't know"]]));
  });

  it('true or false is drawn by the app and sent in English', async () => {
    const { user } = await begin();
    await user.click(button(t('quiz.take.next')));
    await choose(user, t('quiz.answers.false'));
    await waitFor(() => expect(db.state.saved.at(-1)?.[1]).toBe('False'));
  });

  it('moves with the buttons and the list; focus goes to the question', async () => {
    const { user } = await begin();
    expect(button(t('quiz.take.previous'))).toBeDisabled();
    await user.click(button(t('quiz.take.next')));
    await position(2);
    expect(screen.getByRole('heading', { level: 3, name: /Response time/ })).toHaveFocus();
    await choose(user, dontKnow());
    const name = (number: number, state: 'answered' | 'dontKnow' | 'unanswered') => t('quiz.list.item', { number, state: t(`quiz.list.${state}`) });
    expect(button(name(2, 'dontKnow'))).toHaveAttribute('aria-current', 'step');
    await user.click(button(name(4, 'unanswered')));
    await position(4);
    await user.click(button(name(1, 'unanswered')));
    expect(screen.getByRole('heading', { level: 3, name: /first goal/ })).toHaveFocus();
  });

  it('odd options: blank and repeated ones are gone, a real "I don\'t know" is not added twice', async () => {
    const mixed = mixedQuiz(1);
    install([mixed]);
    const { user } = await begin();
    const go = (number: number) => user.click(button(t('quiz.list.item', { number, state: t('quiz.list.unanswered') })));
    await go(4);
    expect(screen.getAllByRole('radio')).toHaveLength(4); // "0 1 2" twice, and "I don't know"
    await go(5);
    expect(screen.getAllByRole('radio')).toHaveLength(4); // one blank
    await go(6);
    expect(screen.getAllByRole('radio')).toHaveLength(4);
    expect(screen.getAllByRole('radio', { name: "I don't know" })).toHaveLength(1);
  });
});

/** Answers every question from here to the end. */
async function answerAll(user: ReturnType<typeof userEvent.setup>, answers: string[]) {
  for (const [i, answer] of answers.entries()) {
    await choose(user, answer);
    if (i < answers.length - 1) await user.click(button(t('quiz.take.next')));
  }
}
const RIGHT = [quiz.questions[0].correct_answer, 'True', quiz.questions[2].correct_answer, 'False', quiz.questions[4].correct_answer];
const submitButton = () => screen.getByRole('button', { name: t('quiz.take.submit') });
const confirm = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(submitButton());
  await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t('quiz.submit.confirm') }));
};

describe('submitting', () => {
  it('with questions left: submits nothing, says how many and goes through them', async () => {
    const { user } = await begin();
    await choose(user, RIGHT[0]);
    await user.click(button(t('quiz.list.item', { number: 3, state: t('quiz.list.unanswered') })));
    await choose(user, RIGHT[2]);
    await user.click(submitButton());
    expect(screen.getByText(t('quiz.left', { count: 3 }))).toBeInTheDocument();
    await position(2);
    await choose(user, 'True');
    await user.click(button(t('quiz.take.nextOpen')));
    await position(4);
    await choose(user, 'False');
    await user.click(button(t('quiz.take.nextOpen')));
    expect(screen.getByText(t('quiz.left', { count: 1 }))).toBeInTheDocument();
    await choose(user, RIGHT[4]);
    expect(db.state.submits).toHaveLength(0);
    await confirm(user);
    expect(await screen.findByRole('heading', { name: new RegExp(t('quiz.result.all')) })).toBeInTheDocument();
  });

  it('asks once, sends no answers, and shows the result', async () => {
    const { user, path } = await begin();
    await answerAll(user, [RIGHT[0], 'False', RIGHT[2], 'False', dontKnow()]);
    await user.click(submitButton());
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(t('quiz.submit.body'));
    expect(button(t('common.cancel'))).toHaveFocus();
    expect(db.state.submits).toHaveLength(0);
    await user.click(button(t('quiz.submit.confirm')));
    expect(await screen.findByText(t('quiz.result.correct', { score: 3, total: 5 }))).toBeInTheDocument();
    expect(path()).toBe(resultUrl(db.state.attempts[0].attempt_id));
    expect(db.state.submits).toEqual([{ attempt_id: db.state.attempts[0].attempt_id }]);
  });

  it('waits for the answers on their way; if they cannot be saved, says so and submits nothing', async () => {
    const { user } = await begin();
    await answerAll(user, RIGHT.slice(0, 4));
    await user.click(button(t('quiz.take.next')));
    before = (call) => (call.startsWith('PUT') ? HttpResponse.error() : undefined);
    await choose(user, RIGHT[4]);
    await user.click(submitButton());
    expect(await screen.findByRole('alertdialog', { name: t('quiz.submit.unsavedTitle') })).toBeInTheDocument();
    expect(db.state.submits).toHaveLength(0);
    before = undefined;
    await user.click(button(t('common.retry')));
    await user.click(await screen.findByRole('button', { name: t('quiz.submit.confirm') }));
    expect(await screen.findByText(t('quiz.result.correct', { score: 5, total: 5 }))).toBeInTheDocument();
  });

  it('its answer is lost: it is sent again by itself, and the whole result is shown', async () => {
    const { user, path } = await begin();
    await answerAll(user, RIGHT);
    const attempt = db.state.attempts[0].attempt_id;
    before = (call) => {
      if (!call.endsWith('/submit/')) return;
      before = undefined;
      db.handle('POST', call.slice(5), { attempt_id: attempt });
      return HttpResponse.error();
    };
    await confirm(user);
    expect(await screen.findByText(t('quiz.result.review'), {}, { timeout: 3000 })).toBeInTheDocument();
    expect(path()).toBe(resultUrl(attempt));
    expect(screen.getByText(quiz.questions[0].explanation)).toBeInTheDocument();
    expect(db.state.attempts).toHaveLength(1);
    expect(db.state.submits).toEqual([{ attempt_id: attempt }, { attempt_id: attempt }]);
  });

  it('nothing arrives, several times: says so, and trying again works', async () => {
    const { user } = await begin();
    await answerAll(user, RIGHT);
    let sent = 0;
    before = (call) => {
      if (!call.endsWith('/submit/')) return;
      sent += 1;
      return HttpResponse.error();
    };
    await confirm(user);
    expect(await screen.findByText(t('quiz.submit.failed'), {}, { timeout: 8000 })).toBeInTheDocument();
    expect(sent).toBe(3);
    before = undefined;
    await user.click(button(t('common.retry')));
    expect(await screen.findByText(t('quiz.result.correct', { score: 5, total: 5 }))).toBeInTheDocument();
  }, 15_000);

  describe('found closed on coming back', () => {
    const comeBack = () => act(() => void document.dispatchEvent(new Event('visibilitychange')));
    /** Submits; the answers are lost, `arrived` or not. */
    const submitAndLose = async (user: ReturnType<typeof userEvent.setup>, arrived: boolean) => {
      const attempt = db.state.attempts[0].attempt_id;
      let sent = 0;
      before = (call) => {
        if (!call.endsWith('/submit/')) return;
        if (arrived && !sent) db.handle('POST', call.slice(5), { attempt_id: attempt });
        sent += 1;
        return HttpResponse.error();
      };
      await confirm(user);
      await screen.findByText(t('quiz.submit.failed'), {}, { timeout: 8000 });
      before = undefined;
      return attempt;
    };

    it.each(['the message is still there', 'the message was closed'])('submitted here, only the answer was lost (%s): the plain result', async (which) => {
      const { user, path } = await begin();
      await answerAll(user, RIGHT);
      const attempt = await submitAndLose(user, true);
      if (which.endsWith('closed')) await user.click(button(t('common.cancel')));
      comeBack();
      expect(await screen.findByText(t('quiz.result.correct', { score: 5, total: 5 }))).toBeInTheDocument();
      expect(path()).toBe(resultUrl(attempt));
      expect(screen.queryByText(t('quiz.result.elsewhere'))).not.toBeInTheDocument();
    }, 15_000);

    it('submitted in another tab or on another device: says so', async () => {
      const { user } = await begin();
      await answerAll(user, RIGHT);
      await waitFor(() => expect(db.state.saved).toHaveLength(5));
      db.handle('POST', `/api/quiz/${quiz.quiz_id}/submit/`);
      comeBack();
      expect(await screen.findByText(t('quiz.result.elsewhere'))).toBeInTheDocument();
    });

    it('refused here, then submitted elsewhere: says so', async () => {
      const { user } = await begin();
      await answerAll(user, RIGHT);
      before = (call) => (call.endsWith('/submit/') ? HttpResponse.json({}, { status: 400 }) : undefined);
      await confirm(user);
      await screen.findByText(t('quiz.submit.failed'));
      before = undefined;
      db.handle('POST', `/api/quiz/${quiz.quiz_id}/submit/`);
      comeBack();
      expect(await screen.findByText(t('quiz.result.elsewhere'))).toBeInTheDocument();
    });

    it('submitted here, the answer was lost, and the quiz is deleted: says so', async () => {
      const { user } = await begin();
      await answerAll(user, RIGHT);
      await submitAndLose(user, true);
      db.handle('DELETE', `/api/quiz/${quiz.quiz_id}/`);
      comeBack();
      expect(await screen.findByRole('heading', { name: t('quiz.gone.title') })).toBeInTheDocument();
    }, 15_000);

    it('reloaded after that, with an answer that was changed and never sent: the plain result', async () => {
      const id = db.attempt(quiz, ['right', 'right', 'right', 'right', 'right'], true);
      storeUnsaved('user-1', id, quiz.quiz_id, quiz.questions[1].question_id, 'False');
      sessionStorage.setItem('moein.quiz.submitted.user-1', JSON.stringify([id]));
      expect(wasSubmitted('user-1', id)).toBe(true);
      const { path } = await open();
      expect(await screen.findByText('100%')).toBeInTheDocument();
      expect(path()).toBe(resultUrl(id));
      expect(screen.queryByText(t('quiz.result.elsewhere'))).not.toBeInTheDocument();
    });
  });

  it('deleted on another device while it is open here: says so', async () => {
    const { user } = await begin();
    await answerAll(user, RIGHT);
    await waitFor(() => expect(db.state.saved).toHaveLength(5));
    db.handle('DELETE', `/api/quiz/${quiz.quiz_id}/`);
    await confirm(user);
    expect(await screen.findByRole('heading', { name: t('quiz.gone.title') })).toBeInTheDocument();
  });

  it('submitted elsewhere while open here: the next answer finds out', async () => {
    const { user } = await begin();
    await choose(user, RIGHT[0]);
    await waitFor(() => expect(db.state.saved).toHaveLength(1));
    db.handle('POST', `/api/quiz/${quiz.quiz_id}/submit/`);
    await user.click(button(t('quiz.take.next')));
    await choose(user, 'True');
    expect(await screen.findByText(t('quiz.result.elsewhere'))).toBeInTheDocument();
    expect(await screen.findByText('20%')).toBeInTheDocument();
    expect(db.state.attempts).toHaveLength(1);
  });
});

/** Every way to leave questions of a 5-question quiz without an answer. */
const GAPS = Array.from({ length: 31 }, (_, n) => [0, 1, 2, 3, 4].filter((i) => (n + 1) & (1 << i)));

describe('sent back to the questions left, and going on without an answer', () => {
  const main = () => screen.getAllByRole('button').find((other) => [t('quiz.take.next'), t('quiz.take.nextOpen')].includes(other.textContent ?? '')) ?? submitButton();
  const expectQuestion = async (number: number, total = 5) => {
    await position(number, total);
    expect(document.activeElement?.tagName, `the focus is on question ${number}`).toBe('H3');
  };
  const left = (count: number) => screen.queryByText(t('quiz.left', { count }));

  it.each(GAPS.map((gaps) => [gaps.map((i) => i + 1).join(', '), gaps] as const))('left: %s', async (_, gaps) => {
    db.attempt(quiz, [0, 1, 2, 3, 4].map((i) => (gaps.includes(i) ? null : 'right')));
    const { user } = await begin();
    await position(gaps[0] + 1);
    // From each of them, in the list or as it comes.
    await user.click(submitButton());
    for (let i = 0; i < gaps.length; i++) {
      await expectQuestion(gaps[i] + 1);
      expect(left(gaps.length)).toBeInTheDocument();
      await user.click(main());
    }
    if (gaps.length > 1) await expectQuestion(gaps[0] + 1);
    else if (gaps[0] < 4) await expectQuestion(gaps[0] + 2);
    else {
      await expectQuestion(5);
      expect(left(1)).toBeInTheDocument();
      expect(main()).toHaveTextContent(t('quiz.take.submit'));
    }
    expect(db.state.submits).toHaveLength(0);
  });

  it('a quiz of one question', async () => {
    const one = { ...quiz, questions: quiz.questions.slice(0, 1) };
    install([one]);
    const { user } = await begin();
    expect(button(t('quiz.take.previous'))).toBeDisabled();
    for (let i = 0; i < 3; i++) {
      await user.click(main());
      await expectQuestion(1, 1);
      expect(left(1)).toBeInTheDocument();
    }
    await choose(user, RIGHT[0]);
    await confirm(user);
    expect(await screen.findByText(t('quiz.result.correct', { score: 1, total: 1 }))).toBeInTheDocument();
  });

  it('"Previous" on the first question does nothing', async () => {
    const { user } = await begin();
    const previous = button(t('quiz.take.previous'));
    await user.click(previous);
    previous.removeAttribute('disabled'); // pressed all the same
    fireEvent.click(previous);
    await position(1);
  });

  it('the quiz has fewer questions than before: the last one is shown', async () => {
    const { user, queryClient } = await begin();
    await user.click(button(t('quiz.list.item', { number: 5, state: t('quiz.list.unanswered') })));
    await position(5);
    act(() => void queryClient.setQueryData<Quiz>(queryKeys.quizzes.detail(quiz.quiz_id), (now) => ({ ...now!, questions: now!.questions.slice(0, 3) })));
    await position(3, 3);
  });
});

describe('leaving', () => {
  it('asks only while an answer is not saved', async () => {
    const { user, path } = await begin();
    before = (call) => (call.startsWith('PUT') ? HttpResponse.error() : undefined);
    await choose(user, RIGHT[0]);
    expect((await screen.findAllByText(t('quiz.save.waiting'))).length).toBeGreaterThan(0);
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    await user.click(screen.getByRole('link', { name: t('nav.home') }));
    await user.click(await screen.findByRole('button', { name: t('quiz.leave.stay') }));
    expect(path()).toBe(`/quizzes/${quiz.quiz_id}`);
    before = undefined;
    window.dispatchEvent(new Event('online'));
    await waitFor(() => expect(db.state.saved).toHaveLength(1));
    await waitFor(() => expect(screen.getAllByText(t('quiz.save.saved'), { exact: true }).length).toBeGreaterThan(0));
    await user.click(screen.getByRole('link', { name: t('nav.home') }));
    await waitFor(() => expect(path()).toBe('/'));
  });

  it('coming back with answers that were never sent: they are sent and shown', async () => {
    const id = db.attempt(quiz, ['right']);
    storeUnsaved('user-1', id, quiz.quiz_id, quiz.questions[1].question_id, 'False');
    const { user } = await open();
    await waitFor(() => expect(db.state.saved).toEqual([[quiz.questions[1].question_id, 'False']]));
    await user.click(await screen.findByRole('button', { name: t('quiz.start.continue') }));
    await position(3);
  });

  it('coming back to an attempt that was submitted elsewhere: its result, not a new attempt', async () => {
    const id = db.attempt(quiz, ['right'], true);
    storeUnsaved('user-1', id, quiz.quiz_id, quiz.questions[1].question_id, 'False');
    const { path } = await open();
    expect(await screen.findByText(t('quiz.result.elsewhere'))).toBeInTheDocument();
    expect(path()).toBe(resultUrl(id));
    expect(db.state.attempts).toHaveLength(1);
  });
});

describe('logging out', () => {
  const logOut = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: t('auth.logout') }));

  it('sends unsaved answers first, without a question', async () => {
    const id = db.attempt(quiz, []);
    const { user } = await open('/settings');
    await screen.findAllByRole('button', { name: t('auth.logout') });
    storeUnsaved('user-1', id, quiz.quiz_id, quiz.questions[0].question_id, 'x');
    await user.click(screen.getAllByRole('button', { name: t('auth.logout') })[0]);
    await waitFor(() => expect(getSession()).toBeNull());
    expect(db.state.saved).toHaveLength(1);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('warns when they cannot be sent; staying keeps them, logging out anyway removes them', async () => {
    const { user } = await begin();
    const id = db.state.attempts[0].attempt_id;
    before = () => HttpResponse.error();
    await choose(user, RIGHT[0]);
    await logOut(user);
    expect(await screen.findByText(t('quiz.logout.text'))).toBeInTheDocument();
    await user.click(button(t('common.cancel')));
    expect(getSession()).not.toBeNull();
    expect(readUnsaved('user-1', id)).toEqual({ [quiz.questions[0].question_id]: RIGHT[0] });
    await logOut(user);
    await user.click(await screen.findByRole('button', { name: t('quiz.logout.anyway') }));
    expect(getSession()).toBeNull();
    expect(readUnsaved('user-1', id)).toEqual({});
  });
});

describe('the result', () => {
  async function finished(answers: string[]) {
    const app = await begin();
    await answerAll(app.user, answers);
    await confirm(app.user);
    await screen.findByText(t('quiz.result.review'));
    return app;
  }

  it('reviews every question, with "I don\'t know" as its own state, and filters them', async () => {
    const { user } = await finished([RIGHT[0], 'False', dontKnow(), 'False', RIGHT[4]]);
    const headings = () => screen.getAllByRole('heading', { level: 4 }).map((heading) => heading.textContent);
    expect(headings()).toEqual([1, 2, 3, 4, 5].map((number) => t('quiz.result.question', { number })));
    expect(screen.getByText(quiz.questions[1].explanation)).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: t('quiz.result.filterWrong', { count: 1 }) }));
    expect(headings()).toEqual([t('quiz.result.question', { number: 2 })]);
    expect(screen.getByText(t('quiz.result.yourAnswer'))).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: t('quiz.result.filterDontKnow', { count: 1 }) }));
    expect(headings()).toEqual([t('quiz.result.question', { number: 3 })]);
    expect(screen.queryByText(t('quiz.result.yourAnswer'))).not.toBeInTheDocument();
    expect(screen.getByText(RIGHT[2])).toBeInTheDocument();
  });

  it('has no filter when everything is right', async () => {
    await finished(RIGHT);
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('"Take it again" opens a new attempt with the same questions', async () => {
    const { user, path } = await finished(RIGHT);
    expect(screen.getByText(t('quiz.result.againHint'))).toBeInTheDocument();
    await user.click(button(t('quiz.result.again')));
    await position(1);
    expect(path()).toBe(`/quizzes/${quiz.quiz_id}`);
    expect(screen.getAllByRole('radio').every((radio) => !(radio as HTMLInputElement).checked)).toBe(true);
    expect(db.state.attempts).toHaveLength(2);
  });

  it('opened on another device: the whole result, and a question without an answer says so', async () => {
    const id = db.attempt(quiz, ['right', 'right', 'wrong', null, 'right'], true);
    const { user } = await open(resultUrl(id));
    expect(await screen.findByText('60%')).toBeInTheDocument();
    expect(screen.getByText(quiz.questions[3].explanation)).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: t('quiz.backToLecture') })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: t('quiz.result.filterUnanswered', { count: 1 }) }));
    expect(screen.getByText(t('quiz.result.unanswered'))).toBeInTheDocument();
    expect(screen.queryByText(t('quiz.result.yourAnswer'))).not.toBeInTheDocument();
  });

  it('of an attempt that is not submitted: leads to the quiz', async () => {
    const id = db.attempt(quiz, ['right']);
    const { path } = await open(resultUrl(id));
    expect(await screen.findByRole('button', { name: t('quiz.start.continue') })).toBeInTheDocument();
    expect(path()).toBe(`/quizzes/${quiz.quiz_id}`);
  });

  it('unknown', async () => {
    await open(resultUrl(quizId(9)));
    expect(await screen.findByRole('heading', { name: t('quiz.resultNotFound.title') })).toBeInTheDocument();
  });
});
