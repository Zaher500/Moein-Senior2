import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse } from 'msw/http';
import { beforeEach, describe, expect, it } from 'vitest';
import i18n from '../../i18n';
import { makeToken } from '../../test/fixtures';
import { quizHandlers } from '../../test/msw/quizzes';
import { server } from '../../test/msw/server';
import { mixedQuiz, quizId, sampleQuiz, type QuizServer, type ServerQuiz } from '../../test/quizServer';
import { renderApp } from '../../test/renderApp';
import { setPreferences } from '../../theme/preferences';
import { getSession, signOut } from '../auth/session';
import { DONT_KNOW } from './choices';
import { readUnsaved, readResults, storeUnsaved } from './deviceStorage';
import './LogoutWithUnsaved'; // loaded before the tests' clock starts (renderApp.tsx)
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
  return { user: userEvent.setup(), path: () => app.router.state.location.pathname, router: app.router };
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
    expect(db.state.submits).toEqual([{}]);
    expect(readResults('user-1')).toHaveLength(1);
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

  const lose = (arrives: boolean) => (call: string) => {
    if (!call.endsWith('/submit/')) return;
    if (arrives) db.handle('POST', call.slice(5));
    return HttpResponse.error();
  };

  it('its answer is lost but it arrived: shows the score, and says the explanations are not available', async () => {
    const { user, path } = await begin();
    await answerAll(user, RIGHT);
    before = lose(true);
    await confirm(user);
    expect(await screen.findByText(t('quiz.result.lost'))).toBeInTheDocument();
    expect(path()).toBe(resultUrl(db.state.attempts[0].attempt_id));
    expect(await screen.findByText('100%')).toBeInTheDocument();
    expect(screen.queryByText(t('quiz.result.review'))).not.toBeInTheDocument();
    expect(db.state.attempts).toHaveLength(1);
    expect(db.state.submits).toHaveLength(1);
  });

  it('its answer is lost and it did not arrive: says so, and submitting again works', async () => {
    const { user } = await begin();
    await answerAll(user, RIGHT);
    before = lose(false);
    await confirm(user);
    expect(await screen.findByText(t('quiz.submit.notReceived'))).toBeInTheDocument();
    before = undefined;
    await user.click(button(t('common.retry')));
    expect(await screen.findByText(t('quiz.result.correct', { score: 5, total: 5 }))).toBeInTheDocument();
  });

  it('nobody can say if it arrived: says exactly that; trying again finds out, without a second attempt', async () => {
    const { user } = await begin();
    await answerAll(user, RIGHT);
    let first = true;
    before = (call) => {
      if (call.endsWith('/submit/') && first) {
        first = false;
        db.handle('POST', call.slice(5));
        return HttpResponse.error();
      }
      return call.includes('in-progress') && db.state.submits.length < 2 ? HttpResponse.error() : undefined;
    };
    await confirm(user);
    expect(await screen.findByText(t('quiz.submit.unknown'))).toBeInTheDocument();
    await user.click(button(t('common.retry')));
    expect(await screen.findByText(t('quiz.result.lost'))).toBeInTheDocument();
    expect(db.state.attempts).toHaveLength(1);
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

  it('removes the kept results; an expired session keeps them', async () => {
    const { user } = await begin();
    await answerAll(user, RIGHT);
    await confirm(user);
    await screen.findByText(t('quiz.result.review'));
    signOut('expired');
    expect(readResults('user-1')).toHaveLength(1);
  });
  it('removes the kept results', async () => {
    const { user } = await begin();
    await answerAll(user, RIGHT);
    await confirm(user);
    await screen.findByText(t('quiz.result.review'));
    await logOut(user);
    await waitFor(() => expect(getSession()).toBeNull());
    expect(readResults('user-1')).toBeNull();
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

  it('opened elsewhere: the score, the date and why there is nothing more', async () => {
    const id = db.attempt(quiz, ['right', 'right', 'right', 'right', 'wrong'], true);
    await open(resultUrl(id));
    expect(await screen.findByText('80%')).toBeInTheDocument();
    expect(screen.getByText(t('quiz.result.scoreOnly'))).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: t('quiz.backToLecture') })).toBeInTheDocument();
  });

  it('unknown', async () => {
    await open(resultUrl(quizId(9)));
    expect(await screen.findByRole('heading', { name: t('quiz.resultNotFound.title') })).toBeInTheDocument();
  });
});
