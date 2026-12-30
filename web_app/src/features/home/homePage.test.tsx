import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw/http';
import { beforeEach, describe, expect, it } from 'vitest';
import i18n from '../../i18n';
import { makeToken } from '../../test/fixtures';
import { makeCourse, seedCourses } from '../../test/msw/courses';
import { planHandlers } from '../../test/msw/plans';
import { quizHandlers } from '../../test/msw/quizzes';
import { server } from '../../test/msw/server';
import { makePlan, planId, type PlanSketch, type ServerPlan } from '../../test/planServer';
import { sampleQuiz, type QuizServer, type ServerQuiz } from '../../test/quizServer';
import { renderApp } from '../../test/renderApp';
import { setPreferences } from '../../theme/preferences';
import { dayOf } from '../plans/planDates';

const t = i18n.t.bind(i18n);
const today = dayOf(new Date());
const plan = (n: number, topic: string, { start = -1, exam = 5, day = 0 } = {}, over: Partial<PlanSketch> = {}) => makePlan({ today, n, start, courses: [['Databases', exam]], tasks: [{ day, topic }], ...over });
const quiz = (n: number, title: string, over: Partial<ServerQuiz> = {}): ServerQuiz => ({ ...sampleQuiz('en', n), title, created_at: new Date(Date.UTC(2026, 11, n)).toISOString(), ...over });
/** A part of the page, once it has loaded. */
const part = (name: string) =>
  waitFor(() => {
    const found = document.querySelector<HTMLElement>(`[data-home="${name}"]:not(:has([aria-busy]))`);
    if (!found) throw new Error(`${name} is not there yet`);
    return within(found);
  });
const failed = () => HttpResponse.json({}, { status: 400 });

beforeEach(() => {
  setPreferences({ lang: 'en' });
  seedCourses([1, 2, 3, 4, 5].map((n) => makeCourse({ course_name: `Course ${n}` })));
});

async function open({ plans = [], quizzes = [], begun, before }: { plans?: ServerPlan[]; quizzes?: ServerQuiz[]; begun?: (quiz: QuizServer) => void; before?: (call: string) => Response | void } = {}) {
  const planMock = planHandlers(plans, before);
  const quizMock = quizHandlers(quizzes, before);
  begun?.(quizMock.quiz);
  server.use(...planMock.handlers, quizMock.handler);
  await renderApp('/', { token: makeToken() });
  return { ...planMock, user: userEvent.setup() };
}

it('a normal day: the greeting, the assistant, the tasks, the quizzes to go on with first, four courses and the progress', async () => {
  const [begunQuiz, doneQuiz] = [quiz(1, 'Begun'), quiz(2, 'Done')];
  await open({
    plans: [plan(1, 'Indexes')],
    quizzes: [quiz(5, 'New 5'), quiz(4, 'New 4'), quiz(3, 'New 3'), doneQuiz, begunQuiz, quiz(6, 'Prepared', { status: 'PENDING' })],
    begun: (service) => {
      service.attempt(begunQuiz, ['right'], false);
      service.attempt(doneQuiz, ['right', 'right', 'right', 'right', 'wrong'], true);
    },
  });
  expect(await screen.findByRole('heading', { name: 'Hello sara' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: t('home.ask') })).toHaveAttribute('href', '/assistant');
  expect((await part('tasks')).getByText('Indexes')).toBeInTheDocument();
  const quizzes = await part('quizzes');
  await waitFor(() => expect(quizzes.getAllByRole('listitem').map((item) => item.querySelector('bdi')!.textContent)).toEqual(['Begun', 'New 5', 'New 4']));
  const courses = await part('courses');
  expect(courses.getAllByRole('listitem').map((item) => item.querySelector('bdi')!.textContent)).toEqual(['Course 5', 'Course 4', 'Course 3', 'Course 2']);
  expect(courses.getByRole('link', { name: t('home.allCourses') })).toHaveAttribute('href', '/courses');
  expect(await screen.findByRole('link', { name: 'Your average is 80% in 1 quiz' })).toHaveAttribute('href', '/progress');
  expect(screen.queryByText(t('home.first.title'))).toBeNull();
});

describe('a new student', () => {
  it('one card, which adds the first course; then the normal page', async () => {
    seedCourses([]);
    const { user } = await open();
    await user.click(await screen.findByRole('button', { name: t('home.first.title') }));
    expect(document.querySelectorAll('[data-home]')).toHaveLength(1);
    await user.type(await screen.findByLabelText(new RegExp(`^${t('courses.form.name')}`)), 'Physics');
    await user.click(screen.getByRole('button', { name: t('courses.form.createSubmit') }));
    expect((await part('courses')).getByText('Physics')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('home.first.title') })).toBeNull();
  });

  it('never after an error: the courses say so, and the rest is there', async () => {
    server.use(http.get('*/api/courses/', failed));
    await open();
    expect(await screen.findByText(t('home.coursesError'))).toBeInTheDocument();
    expect((await part('tasks')).getByRole('link', { name: t('home.makePlan') })).toBeInTheDocument();
    expect(screen.queryByText(t('home.first.title'))).toBeNull();
  });
});

describe("today's tasks", () => {
  it('no plan: the way to make one', async () => {
    await open();
    const tasks = await part('tasks');
    expect(tasks.getByText(t('home.noPlan'))).toBeInTheDocument();
    expect(tasks.getByRole('link', { name: t('home.makePlan') })).toHaveAttribute('href', '/study-plans/new');
    expect((await part('quizzes')).getByText(t('home.noQuizzes'))).toBeInTheDocument();
  });

  it('nothing today: one sentence', async () => {
    await open({ plans: [plan(1, 'Indexes', { day: 1 })] });
    const tasks = await part('tasks');
    expect(tasks.getByText(/^No tasks today\./)).toBeInTheDocument();
    expect(tasks.queryByText('Indexes')).toBeNull();
  });

  it('several plans: the newest that has started and still has an exam ahead', async () => {
    await open({ plans: [plan(1, 'Older'), plan(2, 'Right'), plan(3, 'Over', { start: -9, exam: -1 }), plan(4, 'Not yet', { start: 1, day: 2 })] });
    expect((await part('tasks')).getByText('Right')).toBeInTheDocument();
    for (const other of ['Older', 'Over', 'Not yet']) expect(screen.queryByText(other)).toBeNull();
  });

  it('the exam has passed: as without a plan. Today it still counts', async () => {
    await open({ plans: [plan(1, 'Over', { start: -9, exam: -1 })] });
    expect((await part('tasks')).getByText(t('home.noPlan'))).toBeInTheDocument();
  });

  it('an exam today still counts', async () => {
    await open({ plans: [plan(1, 'Last look', { exam: 0 })] });
    expect((await part('tasks')).getByText('Last look')).toBeInTheDocument();
  });

  it('a plan that starts later: when, and the way to it', async () => {
    await open({ plans: [plan(1, 'Later', { start: 2, day: 2 })] });
    const tasks = await part('tasks');
    expect(tasks.getByText(/^Your plan starts on/)).toBeInTheDocument();
    expect(tasks.getByRole('link', { name: t('home.openPlan') })).toHaveAttribute('href', `/study-plans/${planId(1)}`);
  });

  it('a task is marked here', async () => {
    const { user, state } = await open({ plans: [plan(1, 'Indexes')] });
    await part('tasks');
    await user.click(screen.getByRole('button', { name: /^Done: Indexes/ }));
    await waitFor(() => expect(state.marks).toEqual([[expect.any(String), 'completed']]));
    expect(await screen.findByRole('button', { name: /^Done: Indexes/, pressed: true })).toBeInTheDocument();
    expect(screen.getByText(t('studyPlans.today.count', { done: 1, total: 1 }))).toBeInTheDocument();
  });

  it('a mark that fails: taken back, with a message', async () => {
    const { user } = await open({ plans: [plan(1, 'Indexes')], before: (call) => (call.startsWith('PATCH') ? failed() : undefined) });
    await part('tasks');
    await user.click(screen.getByRole('button', { name: /^Done: Indexes/ }));
    expect(await screen.findByText(t('studyPlans.task.notSaved', { count: 1 }))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Done: Indexes/, pressed: false })).toBeInTheDocument();
  });
});

it.each([
  ['the plans', '/api/study-plans/', 'home.tasksError'],
  ['the quizzes', '/api/quiz/mine/', 'home.quizzesError'],
  ['the progress', '/api/quiz/progress/', 'home.progressError'],
] as const)('%s cannot be loaded: only that part says so, and tries again', async (_, path, message) => {
  let down = true;
  const { user } = await open({ plans: [plan(1, 'Indexes')], quizzes: [quiz(1, 'Fresh')], before: (call) => (down && call === `GET ${path}` ? failed() : undefined) });
  expect(await screen.findByText(t(message))).toBeInTheDocument();
  if (!path.includes('study-plans')) expect(await screen.findByText('Indexes')).toBeInTheDocument();
  if (!path.includes('mine')) expect(await screen.findByText('Fresh')).toBeInTheDocument();
  expect((await part('courses')).getByText('Course 5')).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: t('common.retry') })).toHaveLength(1);
  down = false;
  await user.click(screen.getByRole('button', { name: t('common.retry') }));
  await waitFor(() => expect(screen.queryByText(t(message))).toBeNull());
});
