import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse } from 'msw/http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { queryKeys } from '../../shared/api/queryClient';
import { makeToken } from '../../test/fixtures';
import { planHandlers } from '../../test/msw/plans';
import { server } from '../../test/msw/server';
import { makePlan, planId, samplePlan, type PlanSketch, type ServerPlan } from '../../test/planServer';
import { renderApp } from '../../test/renderApp';
import { setPreferences } from '../../theme/preferences';
import type { PlanSummary } from './api';
import { takePlace } from '../../shared/lib/usePlace';
import { addDays, dayOf, formatDay } from './planDates';
import './plansChunk';

const t = i18n.t.bind(i18n);
const today = dayOf(new Date());
const written = (days: number) => formatDay(addDays(today, days), 'en', 'weekday');
const plan = (sketch: Omit<PlanSketch, 'today'>) => makePlan({ today, ...sketch });
const simple = (n: number, name: string, exam = 5, status: 'pending' | 'completed' = 'pending') => plan({ n, courses: [[name, exam]], tasks: [{ day: 0, topic: `${name} task`, status }, { day: 1, topic: `${name} later`, status }] });

beforeEach(() => {
  setPreferences({ lang: 'en' });
  takePlace('default'); // the first page of every test has this key
});

async function open(path: string, plans: ServerPlan[], before?: Parameters<typeof planHandlers>[1], deleted?: number[]) {
  const mock = planHandlers(plans, before, deleted);
  server.use(...mock.handlers);
  const app = await renderApp(path, { token: makeToken() });
  return { ...app, ...mock, user: userEvent.setup() };
}
const circle = (topic: string) => screen.findByRole('button', { name: new RegExp(`^Done: ${topic}`) });
const todays = async () => within((await screen.findByRole('heading', { name: /^Today/ })).closest('section')!);
const overview = () => within(screen.getByRole('region', { name: t('studyPlans.progress.title') }));
const failed = () => HttpResponse.json({}, { status: 400 });
/** Holds a request back until it is let go. */
function gate() {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  return { held, release };
}

describe('the list of plans', () => {
  it('no plans: says so, and one button to make the first', async () => {
    await open('/study-plans', []);
    expect(await screen.findByRole('heading', { name: t('studyPlans.empty.title') })).toBeInTheDocument();
    const links = within(screen.getByRole('main')).getAllByRole('link');
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([[t('studyPlans.empty.first'), '/study-plans/new']]);
  });

  it("the current plan with today's tasks, then the others", async () => {
    await open('/study-plans', [simple(3, 'Finished', 5, 'completed'), simple(2, 'Running'), simple(1, 'Older')]);
    const current = await screen.findByRole('region', { name: t('studyPlans.current') });
    expect(within(current).getByText('Running task')).toBeInTheDocument();
    expect(within(current).queryByText('Running later')).toBeNull();
    expect(within(current).getByRole('link', { name: t('studyPlans.open') })).toHaveAttribute('href', `/study-plans/${planId(2)}`);
    const others = within(screen.getByRole('region', { name: t('studyPlans.others') }));
    expect(others.getAllByRole('link').map((link) => link.textContent)).toEqual(['\u2068Finished\u2069', '\u2068Older\u2069']);
  });

  it('none is running: says so calmly, and still lists them', async () => {
    await open('/study-plans', [simple(2, 'Finished', 5, 'completed'), simple(1, 'Over', -1)]);
    expect(await screen.findByRole('heading', { name: t('studyPlans.noCurrent') })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /Finished|Over/ })).toHaveLength(2);
  });

  it('only the current plan is loaded with its days, whatever its place in the list; the others come from the list', async () => {
    const { calls } = await open('/study-plans', [...[9, 8, 7, 6, 5, 4, 3].map((n) => simple(n, `Done ${n}`, 5, 'completed')), simple(2, 'Running'), simple(1, 'Older')]);
    expect(await screen.findByText('Running task')).toBeInTheDocument();
    expect(calls).toEqual(['GET /api/study-plans/', `GET /api/study-plans/${planId(2)}/`]);
    const row = screen.getByRole('link', { name: /Older/ }).closest('li')!;
    expect(row).toHaveTextContent('0 of 2 tasks');
    expect(screen.getAllByRole('listitem').filter((item) => item.hasAttribute('data-plan'))).toHaveLength(8);
  });

  it('the days of the current plan could not be loaded: what the list knows is there, and they can be tried again', async () => {
    let broken = true;
    const { user } = await open('/study-plans', [simple(2, 'Running'), simple(1, 'Older')], (call) => (broken && call.endsWith(`${planId(2)}/`) ? failed() : undefined));
    expect(await screen.findByText(t('studyPlans.planError'))).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: t('studyPlans.current') })).getByText('0 of 2 tasks')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Older/ })).toBeInTheDocument();
    broken = false;
    await user.click(screen.getByRole('button', { name: t('common.retry') }));
    expect(await screen.findByText('Running task')).toBeInTheDocument();
  });

  it('a course without a name is still called something', async () => {
    const [running, old] = [simple(2, 'Running'), simple(1, 'Older')];
    old.courses[0].course_name = null as never;
    await open('/study-plans', [running, old]);
    expect(await screen.findByRole('link', { name: /a course/ })).toHaveAttribute('href', `/study-plans/${planId(1)}`);
  });

  it('the list could not be loaded: a message, and again', async () => {
    let broken = true;
    const { user } = await open('/study-plans', [simple(1, 'Running')], () => (broken ? failed() : undefined));
    expect(await screen.findByText(t('studyPlans.loadError'))).toBeInTheDocument();
    broken = false;
    await user.click(screen.getByRole('button', { name: t('common.retry') }));
    expect(await screen.findByText('Running task')).toBeInTheDocument();
  });

  it('the last task of the current plan is done: the plan stays where it is', async () => {
    const { user } = await open('/study-plans', [plan({ n: 2, courses: [['Now', 5]], tasks: [{ day: 0, topic: 'Last' }] }), simple(1, 'Older')]);
    await user.click(await circle('Last'));
    await waitFor(async () => expect(await circle('Last')).toHaveAttribute('aria-pressed', 'true'));
    expect(screen.getByRole('region', { name: t('studyPlans.current') })).toHaveTextContent(t('studyPlans.progress.done'));
  });
});

describe('marking a task', () => {
  const two = (n = 1) => plan({ n, courses: [['A', 5]], tasks: [{ day: 0, topic: 'One' }, { day: 0, topic: 'Two' }] });
  const page = `/study-plans/${planId(1)}`;

  it('a sign at once, the mark and the progress only after the server has confirmed', async () => {
    const { held, release } = gate();
    const { user, state, queryClient } = await open(page, [two()], (call) => (call.startsWith('PATCH') ? held : undefined));
    const one = await circle('One');
    await user.click(one);
    expect(one).toHaveAttribute('aria-busy', 'true');
    expect(one).toHaveAttribute('aria-pressed', 'false');
    expect(overview().getAllByText('0 of 2 tasks')).toHaveLength(2); // the plan, and its only course
    expect((await todays()).getByText('0 of 2 done')).toBeInTheDocument();
    release();
    await waitFor(() => expect(one).toHaveAttribute('aria-pressed', 'true'));
    expect(one).not.toHaveAttribute('aria-busy');
    expect(overview().getAllByText('1 of 2 tasks')).toHaveLength(2);
    expect((await todays()).getByText('1 of 2 done')).toBeInTheDocument();
    expect(state.marks).toEqual([[expect.any(String), 'completed']]);
    expect(queryClient.getQueryData(queryKeys.plans.detail(planId(1)))).toMatchObject({ progress: { completed_tasks: 1 } });
    await user.click(one);
    await waitFor(() => expect(one).toHaveAttribute('aria-pressed', 'false'));
  });

  it('the list says the same as the plan', async () => {
    const { user, queryClient, router } = await open('/study-plans', [two()]);
    await user.click(await screen.findByRole('link', { name: t('studyPlans.open') }));
    await screen.findByRole('heading', { name: t('studyPlans.today.title') }); // the other page, not the list any more
    await user.click(await circle('One'));
    await waitFor(async () => expect(await circle('One')).toHaveAttribute('aria-pressed', 'true'));
    expect(queryClient.getQueryData<PlanSummary[]>(queryKeys.plans.list())![0].progress.completed_tasks).toBe(1);
    await act(() => router.navigate('/study-plans'));
    expect(await screen.findByText('1 of 2 tasks')).toBeInTheDocument();
  });

  it('not saved: as it was, one short message for all, and "Try again" saves them', async () => {
    let broken = true;
    const { user, state } = await open(page, [two()], (call) => (broken && call.startsWith('PATCH') ? failed() : undefined));
    const [one, two_] = [await circle('One'), await circle('Two')];
    await user.click(one);
    expect(await screen.findByText(t('studyPlans.task.notSaved', { count: 1 }))).toBeInTheDocument();
    expect(one).toHaveAttribute('aria-pressed', 'false');
    expect(one).not.toHaveAttribute('aria-busy');
    await user.click(two_);
    expect(await screen.findByText(t('studyPlans.task.notSaved', { count: 2 }))).toBeInTheDocument();
    expect(document.querySelectorAll('[data-toast]')).toHaveLength(1);
    broken = false;
    await user.click(screen.getByRole('button', { name: t('common.retry') }));
    await waitFor(() => expect([one, two_].map((button) => button.getAttribute('aria-pressed'))).toEqual(['true', 'true']));
    expect(state.marks).toHaveLength(2);
    expect(document.querySelectorAll('[data-toast]')).toHaveLength(0);
  });

  it('the task that was not saved is saved after all: its message goes', async () => {
    let broken = true;
    const { user } = await open(page, [two()], (call) => (broken && call.startsWith('PATCH') ? failed() : undefined));
    await user.click(await circle('One'));
    await screen.findByText(t('studyPlans.task.notSaved', { count: 1 }));
    broken = false;
    await user.click(await circle('One'));
    await waitFor(() => expect(document.querySelectorAll('[data-toast]')).toHaveLength(0));
  });

  it('the plan was deleted in another tab: its page says so, without a message to try again', async () => {
    const { user, state } = await open(page, [two()]);
    const one = await circle('One');
    state.plans.length = 0;
    await user.click(one);
    expect(await screen.findByRole('heading', { name: t('studyPlans.notFound.title') })).toBeInTheDocument();
    expect(within(screen.getByRole('main')).queryByRole('button')).toBeNull(); // no menu of a plan that is gone
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(document.querySelectorAll('[data-toast]')).toHaveLength(0);
  });

  it('the same on the list: the plan goes, and one short message says why, also for two tasks', async () => {
    const { user, state } = await open('/study-plans', [simple(1, 'Older', 9), two(2)]);
    const circles = [await circle('One'), await circle('Two')];
    state.plans = state.plans.filter((plan) => plan.plan_id !== planId(2));
    for (const each of circles) await user.click(each);
    expect(await screen.findByText(t('studyPlans.lost.gone'))).toBeInTheDocument();
    expect(await screen.findByText('Older task')).toBeInTheDocument();
    expect(screen.queryByText('One')).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(document.querySelectorAll('[data-toast]')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: t('common.retry') })).toBeNull();
  });

  it('a task could not be saved, and then the plan is gone: it is not offered again', async () => {
    let broken = true;
    const { user, state } = await open('/study-plans', [two()], (call) => (broken && call.startsWith('PATCH') ? failed() : undefined));
    await user.click(await circle('One'));
    await screen.findByText(t('studyPlans.task.notSaved', { count: 1 }));
    broken = false;
    state.plans.length = 0;
    await user.click(await circle('Two'));
    expect(await screen.findByText(t('studyPlans.lost.gone'))).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(t('studyPlans.task.notSaved', { count: 1 }))).toBeNull());
  });

  it('the plan was rearranged in another tab, without this task: the new plan is shown, and that it changed', async () => {
    const { user, state } = await open(page, [two()]);
    const one = await circle('One');
    const [task] = state.plans[0].schedule[0].tasks;
    Object.assign(task, { task_id: planId(77), topic: 'New one' });
    await user.click(one);
    expect(await screen.findByText(t('studyPlans.lost.changed'))).toBeInTheDocument();
    expect(await circle('New one')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('button', { name: /^Done: One/ })).toBeNull();
    expect(screen.queryByRole('button', { name: t('common.retry') })).toBeNull();
  });

  it('no connection at all: could not be saved, with "Try again", and the plan stays', async () => {
    let lost = false;
    const { user } = await open(page, [two()], () => (lost ? HttpResponse.error() : undefined));
    const one = await circle('One');
    lost = true;
    await user.click(one);
    expect(await screen.findByText(t('studyPlans.task.notSaved', { count: 1 }))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('common.retry') })).toBeInTheDocument();
    expect(one).toHaveAttribute('aria-pressed', 'false');
    expect(one).not.toHaveAttribute('aria-busy');
  });

  it('only the answer was lost: the plan is asked, and the task is done without a word', async () => {
    const { user, state } = await open(page, [two()], (call) => {
      if (!call.startsWith('PATCH')) return;
      state.plans[0].schedule[0].tasks[0].completion_status = 'completed';
      return HttpResponse.error();
    });
    await user.click(await circle('One'));
    await waitFor(async () => expect(await circle('One')).toHaveAttribute('aria-pressed', 'true'));
    expect(document.querySelectorAll('[data-toast]')).toHaveLength(0);
  });

  it('tapped again and again: one request at a time, and the latest choice wins', async () => {
    let [now, most] = [0, 0];
    const { held, release } = gate();
    const { user, state } = await open(page, [two()], async (call) => {
      if (!call.startsWith('PATCH')) return;
      most = Math.max(most, ++now);
      await held;
      now--;
    });
    const one = await circle('One');
    for (let i = 0; i < 4; i++) await user.click(one); // done, not, done, not
    release();
    await waitFor(() => expect(one).not.toHaveAttribute('aria-busy'));
    expect(one).toHaveAttribute('aria-pressed', 'false');
    expect(state.marks.map(([, status]) => status)).toEqual(['completed', 'pending']);
    expect(most).toBe(1);
  });

  it('several tasks: none waits for another', async () => {
    const waiting: string[] = [];
    const { held, release } = gate();
    const { user } = await open(page, [two()], async (call) => {
      if (!call.startsWith('PATCH')) return;
      waiting.push(call);
      await held;
    });
    await user.click(await circle('One'));
    await user.click(await circle('Two'));
    await waitFor(() => expect(waiting).toHaveLength(2));
    release();
    expect(await screen.findByText('2 of 2 done')).toBeInTheDocument();
  });

  it('an older answer that comes late does not undo a mark', async () => {
    const { held, release } = gate();
    let hold = false;
    const { user, queryClient, state } = await open(page, [two()], async (call) => {
      if (hold && call === `GET ${`/api${page}/`}`) {
        const before = structuredClone(state.plans[0]);
        hold = false;
        await held;
        return HttpResponse.json({ ...before, generation_parameters: { courses: before.courses }, progress: {} });
      }
    });
    const one = await circle('One');
    hold = true;
    void queryClient.refetchQueries({ queryKey: queryKeys.plans.detail(planId(1)) });
    await waitFor(() => expect(hold).toBe(false));
    await user.click(one);
    await waitFor(() => expect(one).toHaveAttribute('aria-pressed', 'true'));
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(one).toHaveAttribute('aria-pressed', 'true');
  });

  it('"missed" is in the menu, and can be taken back', async () => {
    const { user, state } = await open(page, [two()]);
    const options = await screen.findByRole('button', { name: /^Options for One/ });
    await user.click(options);
    await user.click(screen.getByRole('menuitem', { name: t('studyPlans.task.markMissed') }));
    expect(await screen.findByText(t('studyPlans.task.missed'))).toBeInTheDocument();
    await user.click(options);
    await user.click(screen.getByRole('menuitem', { name: t('studyPlans.task.unmarkMissed') }));
    await waitFor(() => expect(screen.queryByText(t('studyPlans.task.missed'))).toBeNull());
    await waitFor(async () => expect(await circle('One')).not.toHaveAttribute('aria-busy'));
    expect(state.marks.map(([, status]) => status)).toEqual(['missed', 'pending']);
  });
});

describe('a task', () => {
  const page = `/study-plans/${planId(1)}`;

  it.each(['/study-plans', page])('%s: one part of a split task counts today, not in the progress until all its parts are done', async (path) => {
    const { user } = await open(path, [plan({ courses: [['A', 5]], tasks: [{ day: 0, topic: 'Long', split: 'a' }, { day: 0, topic: 'Short' }, { day: 1, topic: 'Long', split: 'a' }] })]);
    const part = await screen.findByRole('button', { name: /^Done: Long.*Part 1 of 2/ });
    expect((await todays()).getByText('0 of 2 done')).toBeInTheDocument();
    await user.click(part);
    expect(await (await todays()).findByText('1 of 2 done')).toBeInTheDocument();
    expect((await todays()).getByText('1 h 30 min')).toBeInTheDocument(); // the time of the day stays
    expect(screen.getAllByText('0 of 2 tasks').length).toBeGreaterThan(0);
  });

  it('the lecture is a link of its own; a deleted one and a review have none', async () => {
    await open(page, [samplePlan('en', today)], undefined, [11]);
    const [link] = await screen.findAllByRole('link', { name: 'Introduction to requirements engineering' });
    expect(link).toHaveAttribute('href', '/courses/10000000-0000-4000-8000-000000000001/lectures/30000000-0000-4000-8000-000000000001');
    expect(link.closest('button')).toBeNull();
    expect(screen.getByText(t('studyPlans.task.deleted')).closest('a')).toBeNull();
    expect(within(screen.getAllByText(t('studyPlans.task.review'))[0].closest('li')!).queryByRole('link')).toBeNull();
  });

  it('"missed" is only for today and the days before; one that is marked already can be changed back', async () => {
    const { user, state } = await open(page, [plan({ courses: [['A', 5]], tasks: [{ day: -1, topic: 'Before' }, { day: 0, topic: 'Now' }, { day: 1, topic: 'Later' }, { day: 2, topic: 'Early miss', status: 'missed' }] })]);
    await user.click(await screen.findByRole('button', { name: /Past days/ }));
    expect([...document.querySelectorAll('[data-task] [aria-haspopup]')].map((button) => button.getAttribute('aria-label'))).toEqual(['Now', 'Early miss', 'Before'].map((name) => expect.stringContaining(name)));
    expect(screen.getByText(t('studyPlans.task.missed'))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Options for Early miss/ }));
    await user.click(screen.getByRole('menuitem', { name: t('studyPlans.task.unmarkMissed') }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Options for Early miss/ })).toBeNull());
    expect(await circle('Early miss')).toHaveFocus();
    expect(state.marks.map(([, status]) => status)).toEqual(['pending']);
  });
});

describe('the page of a plan', () => {
  const page = `/study-plans/${planId(1)}`;
  afterEach(() => vi.useRealTimers());

  it('today, the coming days, and the past ones folded', async () => {
    const { user } = await open(page, [samplePlan('en', today)], undefined, [11]);
    await screen.findByRole('heading', { name: t('studyPlans.today.title') });
    const main = within(screen.getByRole('main'));
    expect(main.getAllByRole('heading').map((heading) => heading.textContent)).toEqual([
      expect.stringMatching(/^Your progress.*25%.*Databases.*exam.*in 5 days$/), // the line on phones
      t('studyPlans.progress.title'),
      t('studyPlans.exams.title'),
      t('studyPlans.today.title'),
      t('studyPlans.coming.title'),
      t('studyPlans.coming.tomorrow', { date: written(1) }),
      ...[4, 5, 7, 8, 9].map(written),
      expect.stringContaining(t('studyPlans.past.title')),
    ]);
    // Days left, days without tasks, the day of an exam, parts, pages.
    expect(main.getAllByText('in 5 days')).toHaveLength(2);
    expect([...document.querySelectorAll('[data-course]')].map((row) => row.textContent)).toEqual([expect.stringMatching(/^Databases0 of 3 tasks.0%.*in 5 days$/), expect.stringMatching(/^Software Engineering2 of 5 tasks.40%.*in 9 days$/)]);
    expect(main.getByText(t('studyPlans.coming.gap', { from: written(2), to: written(3) }))).toBeInTheDocument();
    expect(main.getByText(t('studyPlans.coming.gapDay', { date: written(6) }))).toBeInTheDocument();
    expect(main.getByText('\u2068Databases\u2069 exam', { selector: 'section[data-day] *' }).closest('section')).toHaveAttribute('data-day', addDays(today, 5));
    const facts = [...main.getByText(/Part 1 of 2/).closest('li')!.querySelectorAll('[data-fact]')].map((fact) => fact.textContent);
    expect(facts).toEqual(['Software Engineering', '30 min', 'Pages \u20665–7\u2069, \u206612\u2069', 'Part 1 of 2']);
    expect(main.getByText(/Part 2 of 2/)).toBeInTheDocument();
    expect(main.getByText(t('studyPlans.progress.parts'))).toBeInTheDocument();
    // A lecture that was deleted, and a review: never the server's own "Review Databases".
    expect(main.getByText(t('studyPlans.task.deleted'))).toBeInTheDocument();
    expect(main.getAllByText(t('studyPlans.task.review'))).toHaveLength(2);
    expect(main.queryByText(/^Review/)).toBeNull();
    // The past.
    expect(main.queryByText(t('studyPlans.task.missed'))).toBeNull();
    const past = main.getByRole('button', { name: /Past days/ });
    expect(past).toHaveTextContent(t('studyPlans.past.left', { count: 1 }));
    await user.click(past);
    expect(main.getByText(t('studyPlans.task.missed'))).toBeInTheDocument();
    expect(past).toHaveAttribute('aria-expanded', 'true');
  });

  it('the note about tasks in parts is only there when a task has parts', async () => {
    await open(page, [simple(1, 'Whole')]);
    await screen.findByText('Whole task');
    expect(screen.queryByText(t('studyPlans.progress.parts'))).toBeNull();
  });

  it('a day without tasks says when the next ones are; an exam today is said', async () => {
    await open(page, [plan({ courses: [['A', 0], ['B', 6]], tasks: [{ day: 3, course: 1 }] })]);
    expect(await screen.findByText(new RegExp(t('studyPlans.today.next', { date: written(3) })))).toHaveTextContent(t('studyPlans.today.none'));
    expect(screen.getByText('\u2068A\u2069 exam', { selector: 'p > span' })).toBeInTheDocument();
    expect(overview().getAllByText('today')).toHaveLength(2);
  });

  it('a plan that is over: no tasks ahead, its exams are over', async () => {
    await open(page, [plan({ start: -5, courses: [['A', -1]], tasks: [{ day: -3, status: 'completed' }] })]);
    expect(await screen.findByText(new RegExp(t('studyPlans.today.noMore')))).toBeInTheDocument();
    expect(overview().getAllByText(t('studyPlans.progress.over'))).toHaveLength(2);
    expect(screen.getByRole('button', { name: /Past days/ })).toHaveTextContent('All their tasks are done');
  });

  it('many days: seven, the rest on "Show all"', async () => {
    const { user } = await open(page, [plan({ courses: [['A', 30]], tasks: Array.from({ length: 12 }, (_, i) => ({ day: i + 1 })) })]);
    await user.click(await screen.findByRole('button', { name: t('studyPlans.all', { total: 13 }) }));
    expect(document.querySelectorAll('[data-day]')).toHaveLength(13);
  });

  it.each([['an id that is not one', '/study-plans/abc'], ['a plan that is not there', `/study-plans/${planId(5)}`]])('%s: not found, with the way back', async (_, path) => {
    await open(path, [simple(1, 'A')]);
    expect(await screen.findByRole('heading', { name: t('studyPlans.notFound.title') })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: t('studyPlans.back') })).toHaveAttribute('href', '/study-plans');
  });

  it('names of lectures that could not be loaded do not hold the plan back', async () => {
    await open(page, [samplePlan('en', today)], (call) => (call === 'GET names' ? failed() : undefined));
    expect(await screen.findByText('Goals of requirements engineering and stakeholders')).toBeInTheDocument();
    expect(screen.queryByText(t('studyPlans.task.deleted'))).toBeNull();
  });

  it('at midnight the next day is today', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: new Date(2026, 11, 31, 23, 59, 45) });
    await open(page, [makePlan({ today: '2026-12-31', courses: [['A', 5]], tasks: [{ day: 0, topic: 'Old year' }, { day: 1, topic: 'New year' }] })]);
    const section = async () => (await screen.findByRole('heading', { name: t('studyPlans.today.title') })).closest('section')!;
    expect(within(await section()).getByText('Old year')).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(20_000));
    expect(within(await section()).getByText('New year')).toBeInTheDocument();
    expect(within(await section()).queryByText('Old year')).toBeNull();
  });
});

describe('deleting a plan', () => {
  const [first, second] = [planId(2), planId(1)];
  const listed = () => [...document.querySelectorAll<HTMLElement>('[data-plan]')].map((node) => node.dataset.plan);
  const start = async (user: ReturnType<typeof userEvent.setup>, name: RegExp) => {
    await user.click(await screen.findByRole('button', { name }));
    await user.click(screen.getByRole('menuitem', { name: t('studyPlans.delete.action') }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: t('common.delete') }));
  };
  const deletes = (calls: string[]) => calls.filter((call) => call.startsWith('DELETE'));
  const seconds = (count: number) => act(() => vi.advanceTimersByTimeAsync(count * 1000));
  async function openTimed(...args: Parameters<typeof open>) {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    return { ...(await open(...args)), user: userEvent.setup({ advanceTimers: vi.advanceTimersByTime }) };
  }
  afterEach(() => vi.useRealTimers());

  it('asks first, and "Cancel" changes nothing', async () => {
    const { user, calls } = await open('/study-plans', [simple(2, 'Running'), simple(1, 'Older')]);
    await user.click(await screen.findByRole('button', { name: /^Options for.*Older/ }));
    await user.click(screen.getByRole('menuitem', { name: t('studyPlans.delete.action') }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent(t('studyPlans.delete.body'));
    await user.click(screen.getByRole('button', { name: t('common.cancel') }));
    expect(listed()).toEqual([first, second]);
    expect(deletes(calls)).toEqual([]);
  });

  it('from the list: hidden at once, sent after 10 s, "deleted" only after the server confirms', async () => {
    const answer = gate();
    const { user, calls } = await openTimed('/study-plans', [simple(2, 'Running'), simple(1, 'Older')], (call) => (call.startsWith('DELETE') ? answer.held : undefined));
    await start(user, /^Options for.*Older/);
    expect(listed()).toEqual([first]);
    expect(deletes(calls)).toEqual([]);
    await seconds(11);
    expect(deletes(calls)).toEqual([`DELETE /api/study-plans/${second}/delete/`]);
    expect(screen.queryByText(/was deleted/)).toBeNull();
    answer.release();
    expect(await screen.findByText(/Older.* was deleted/)).toBeInTheDocument();
    expect(listed()).toEqual([first]);
  });

  it('undo: nothing is sent, and the plan is back', async () => {
    const { user, calls } = await openTimed('/study-plans', [simple(2, 'Running'), simple(1, 'Older')]);
    await start(user, /^Options for .?Running\W?$/);
    await waitFor(() => expect(listed()).toEqual([second])); // the older one is the current one now
    await user.click(screen.getByRole('button', { name: t('lectures.delete.undo') }));
    await waitFor(() => expect(listed()).toEqual([first, second]));
    await seconds(12);
    expect(deletes(calls)).toEqual([]);
  });

  it('from its own page: back to the list, without it', async () => {
    const { user, router } = await openTimed(`/study-plans/${first}`, [simple(2, 'Running'), simple(1, 'Older')]);
    await start(user, /^Options for.*Running\u2069$/);
    await waitFor(() => expect(router.state.location.pathname).toBe('/study-plans'));
    await waitFor(() => expect(listed()).toEqual([second]));
    // Its address shows only that it is being deleted.
    await act(() => router.navigate(`/study-plans/${first}`));
    expect(await screen.findAllByText(/^Deleting the plan for/)).not.toHaveLength(0);
    expect(screen.queryByText('Running task')).toBeNull();
    await seconds(12);
    expect(await screen.findByRole('heading', { name: t('studyPlans.notFound.title') })).toBeInTheDocument();
  });

  it('deleted already on another device: that is deleted', async () => {
    const { user, state } = await openTimed('/study-plans', [simple(2, 'Running'), simple(1, 'Older')]);
    await start(user, /^Options for.*Older/);
    state.plans.splice(1, 1);
    await seconds(11);
    expect(await screen.findByText(/Older.* was deleted/)).toBeInTheDocument();
  });

  it('the server cannot now: says so, and the plan is back', async () => {
    const { user } = await openTimed('/study-plans', [simple(2, 'Running'), simple(1, 'Older')], (call) => (call.startsWith('DELETE') ? HttpResponse.json({ error: 'Study plan storage is unavailable' }, { status: 503 }) : undefined));
    await start(user, /^Options for.*Older/);
    await seconds(11);
    expect(await screen.findByText(/couldn't delete the plan for.*Older/)).toBeInTheDocument();
    expect(listed()).toEqual([first, second]);
    expect(screen.queryByText(/was deleted/)).toBeNull();
  });

  it('the last plan: the empty page', async () => {
    const { user } = await openTimed('/study-plans', [simple(1, 'Only')]);
    await start(user, /^Options for .?Only\W?$/);
    expect(await screen.findByRole('heading', { name: t('studyPlans.empty.title') })).toBeInTheDocument();
  });
});
