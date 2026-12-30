import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse } from 'msw/http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { takePlace } from '../../shared/lib/usePlace';
import { makeToken } from '../../test/fixtures';
import { planHandlers } from '../../test/msw/plans';
import { server } from '../../test/msw/server';
import { makePlan, planId, type PlanSketch, type ServerPlan } from '../../test/planServer';
import { renderApp } from '../../test/renderApp';
import { setPreferences } from '../../theme/preferences';
import { addDays, dayOf } from './planDates';
import './plansChunk';

const t = i18n.t.bind(i18n);
const today = dayOf(new Date());
const PAGE = `/study-plans/${planId(1)}`;
const REPLAN = `POST /api/study-plans/${planId(1)}/replan/`;
const plan = (sketch: Omit<PlanSketch, 'today'>) => makePlan({ today, ...sketch });
/** Two tasks are left from the past days, one is for today. */
const late = (more: Partial<PlanSketch> = {}) =>
  plan({ start: -4, courses: [['Networks', 6]], tasks: [{ day: -2, topic: 'Left', minutes: 60 }, { day: -1, topic: 'Missed', minutes: 60, status: 'missed' }, { day: -1, topic: 'Finished', status: 'completed' }, { day: 0, topic: 'Now', minutes: 60 }], ...more });

beforeEach(() => {
  setPreferences({ lang: 'en' });
  takePlace('default');
});
afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

async function open(path: string, plans: ServerPlan[], before?: Parameters<typeof planHandlers>[1]) {
  const mock = planHandlers(plans, before);
  server.use(...mock.handlers);
  const app = await renderApp(path, { token: makeToken() });
  const user = userEvent.setup();
  await screen.findByRole('heading', { name: /^Today/ });
  const sent = () => mock.calls.filter((call) => call === REPLAN).length;
  return { ...app, ...mock, user, sent };
}
const offer = () => screen.queryByRole('region', { name: t('studyPlans.replan.action') });
const isOffered = () => !!offer() && !offer()!.parentElement!.classList.contains('invisible');
const isOpen = (node: HTMLElement) => !node.closest('.invisible');
const dialog = () => within(screen.getByRole('dialog'));
const ask = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(within(offer()!).getByRole('button', { name: t('studyPlans.replan.offer') }));
  return dialog();
};
const confirm = (user: ReturnType<typeof userEvent.setup>, label = t('studyPlans.replan.confirm')) => user.click(dialog().getByRole('button', { name: label }));
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 4000 });
const lost = () => HttpResponse.error();
const menu = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(within(screen.getByRole('main')).getAllByRole('button', { name: /^Options for .*Networks/ })[0]);
  return screen.getAllByRole('menuitem').map((item) => item.textContent);
};

describe('when it is offered', () => {
  it.each([PAGE, '/study-plans'])('tasks are left and the exam is ahead: on %s, until "Not now"; and tomorrow again', async (path) => {
    const app = await open(path, [late()]);
    expect(isOffered()).toBe(true);
    expect(offer()).toHaveTextContent('2 tasks are left from the past days.');
    await app.user.click(within(offer()!).getByRole('button', { name: t('studyPlans.replan.notNow') }));
    expect(isOffered()).toBe(false);
    expect(document.activeElement).toHaveAttribute('data-today');
    expect(await menu(app.user)).toContain(t('studyPlans.replan.action')); // still there for whoever looks for it
    expect(app.sent()).toBe(0);
    app.unmount();
    // Opened again on the same day: still hidden. "Not now" of yesterday does not count.
    const again = await open(path, [late()]);
    expect(isOffered()).toBe(false);
    const key = Object.keys(localStorage).find((name) => name.includes('later'))!;
    localStorage.setItem(key, localStorage.getItem(key)!.replace(today, addDays(today, -1)));
    again.unmount();
    await open(path, [late()]);
    expect(isOffered()).toBe(true);
  });

  it.each([
    ['everything before today is done', late({ tasks: [{ day: -1, topic: 'Finished', status: 'completed' }, { day: 0 }] }), true],
    ['the exam is today', late({ courses: [['Networks', 0]] }), false],
    ['the exam is over', late({ courses: [['Networks', -1]] }), false],
    ['everything is done', late({ tasks: [{ day: -1, status: 'completed' }, { day: 2, status: 'completed' }] }), false],
    // The tasks that are left belong to the exam that is over: moving would not help them.
    ['only the other exam is ahead', late({ courses: [['Networks', -1], ['Databases', 8]], tasks: [{ day: -2 }, { day: 3, course: 1 }] }), true],
  ])('not offered: %s', async (_, sketch, inMenu) => {
    const { user } = await open(PAGE, [sketch]);
    expect(isOffered()).toBe(false);
    expect((await menu(user)).includes(t('studyPlans.replan.action'))).toBe(inMenu);
  });

  it('tasks of an exam that is over stay in the past days, and that is said', async () => {
    const { user } = await open(PAGE, [late({ courses: [['Networks', 6], ['Databases', -1]], tasks: [{ day: -2 }, { day: -2, course: 1 }, { day: -3, course: 1 }] })]);
    const line = t('studyPlans.replan.tooLate', { count: 2 });
    expect((await ask(user)).getByText(line)).toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: t('common.cancel') }));
    await user.click(screen.getByRole('button', { name: /^Past days/ }));
    expect(screen.getByText(line)).toBeInTheDocument();
  });
});

describe('from the past days', () => {
  const pastHeader = () => screen.getByRole('button', { name: /^Past days/ });
  const inHeader = () => within(pastHeader().closest('section')!).queryByRole('button', { name: t('studyPlans.replan.offer') });
  const taskMenu = async (user: ReturnType<typeof userEvent.setup>, topic: string) => {
    await user.click(screen.getByRole('button', { name: new RegExp(`^Options for ${topic}`) }));
    return screen.queryByRole('menuitem', { name: t('studyPlans.replan.offer') });
  };

  it('the header, and the menu of each task that can be moved, open the same dialog for all of them; also after "Not now"', async () => {
    const { user } = await open(PAGE, [late()]);
    await user.click(screen.getByRole('button', { name: t('studyPlans.replan.notNow') }));
    await user.click(inHeader()!);
    expect(dialog().getByText('3 tasks are left before your coming exams.')).toBeInTheDocument();
    expect(dialog().getByText(t('studyPlans.replan.moves'))).toHaveTextContent('not only what you missed');
    await user.click(dialog().getByRole('button', { name: t('common.cancel') }));
    await user.click(pastHeader());
    for (const topic of ['Left', 'Missed']) {
      await user.click((await taskMenu(user, topic))!);
      expect(dialog().getByText('3 tasks are left before your coming exams.')).toBeInTheDocument();
      await user.click(dialog().getByRole('button', { name: t('common.cancel') }));
    }
    for (const topic of ['Finished', 'Now']) {
      expect(await taskMenu(user, topic)).toBeNull();
      await user.keyboard('{Escape}');
    }
  });

  it('not for a task whose exam is over, though others can be moved; and not in the header when none can', async () => {
    const two: Partial<PlanSketch> = { courses: [['Networks', 6], ['Databases', -1]], tasks: [{ day: -2, topic: 'Ahead' }, { day: -2, course: 1, topic: 'Over' }] };
    const app = await open(PAGE, [late(two)]);
    await app.user.click(pastHeader());
    expect(await taskMenu(app.user, 'Over')).toBeNull();
    await app.user.keyboard('{Escape}');
    expect(await taskMenu(app.user, 'Ahead')).not.toBeNull();
    app.unmount();
    await open(PAGE, [late({ ...two, tasks: [{ day: 2 }, { day: -2, course: 1 }] })]);
    expect(inHeader()).toBeNull();
  });
});

describe('rearranging', () => {
  it("today's date and the daily time are sent; the new days and the message come only with the answer", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const { user, state, sent } = await open(PAGE, [late()], (call) => (call === REPLAN ? held : undefined));
    const box = await ask(user);
    expect(box.getByText('3 tasks are left before your coming exams.')).toBeInTheDocument();
    expect(box.getByRole('radio', { name: '2 h' })).toBeChecked(); // the plan's own
    await user.click(box.getByRole('radio', { name: '1 h' }));
    await confirm(user);
    await waitFor(() => expect(sent()).toBe(1));
    expect(box.getByRole('button', { name: t('common.cancel') })).toBeDisabled();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByText(t('studyPlans.replan.done'))).toBeNull();
    release();
    await closed();
    expect(await screen.findByText(t('studyPlans.replan.done'))).toBeInTheDocument();
    expect(state.replans).toEqual([{ replan_date: today, daily_study_minutes: 60 }]);
    expect(isOffered()).toBe(false);
    expect(document.activeElement).toHaveAttribute('data-today');
    const now = within(document.querySelector<HTMLElement>('[data-today]')!.closest('section')!);
    expect(now.getAllByRole('listitem')).toHaveLength(1); // one hour today, as asked for
    // Opened again, the dialog has the new time.
    await menu(user);
    await user.click(screen.getByRole('menuitem', { name: t('studyPlans.replan.action') }));
    expect(dialog().getByRole('radio', { name: '1 h' })).toBeChecked();
  });

  it('a plan that has not begun: from its first day', async () => {
    const { user, state } = await open(PAGE, [late({ start: 3, courses: [['Networks', 9]], tasks: [{ day: 3 }, { day: 5 }] })]);
    await menu(user);
    await user.click(screen.getByRole('menuitem', { name: t('studyPlans.replan.action') }));
    await confirm(user);
    await closed();
    expect(state.replans).toEqual([{ replan_date: addDays(today, 3), daily_study_minutes: 120 }]);
  });

  it('a daily time that is not possible is not sent', async () => {
    const { user, sent } = await open(PAGE, [late()]);
    const box = await ask(user);
    await user.click(box.getByRole('radio', { name: t('studyPlans.daily.own') }));
    await user.clear(box.getByLabelText(t('studyPlans.daily.hours')));
    await confirm(user);
    expect(box.getByLabelText(t('studyPlans.daily.hours'))).toHaveAttribute('aria-invalid', 'true');
    expect(sent()).toBe(0);
  });

  it('too little time: how much for which exam, the smallest time that is enough, and with it it works', async () => {
    // 60 minutes done today; 300 are left until the exam in two days.
    const { user, state } = await open(PAGE, [late({ courses: [['Networks', 2]], tasks: [{ day: 0, minutes: 60, status: 'completed' }, { day: -1, minutes: 300 }] })]);
    const box = await ask(user);
    await confirm(user);
    const alert = await box.findByRole('alert');
    expect(alert).toHaveTextContent('2 h every day is not enough.');
    expect(alert).toHaveTextContent('Networks');
    expect(alert).toHaveTextContent('2 h short'); // 300 - (120 - 60) - 120
    const fits = box.getByText(/every day is enough for all your exams/);
    // Another time that is not enough has its own numbers.
    await user.click(box.getByRole('radio', { name: '1 h' }));
    expect(alert).toHaveTextContent('1 h every day is not enough.');
    expect(alert).toHaveTextContent('4 h short'); // 300 - 0 - 60
    await user.click(box.getByRole('button', { name: 'Choose 3 h' })); // (180 - 60) + 180
    expect(box.getByRole('radio', { name: '3 h' })).toBeChecked();
    expect(isOpen(alert)).toBe(false);
    expect(isOpen(fits)).toBe(true);
    expect(fits).toHaveTextContent('3 h every day is enough for all your exams.');
    expect(box.getByRole('button', { name: t('studyPlans.replan.confirm') })).toHaveFocus();
    await user.click(box.getByRole('radio', { name: '1 h' }));
    expect([isOpen(alert), isOpen(fits)]).toEqual([true, false]);
    await user.click(box.getByRole('radio', { name: '4 h' }));
    expect(fits).toHaveTextContent('4 h every day is enough for all your exams.');
    await user.click(box.getByRole('radio', { name: '3 h' }));
    await confirm(user);
    await closed();
    expect(state.replans.map((one) => one.daily_study_minutes)).toEqual([120, 180]);
  });

  it.each([
    ['more than 6 hours: said first', 800, /which is a lot for one day/, true],
    ['no day is long enough: not offered', 3000, /No daily time is enough/, false],
  ])('%s', async (_, minutes, text, offered) => {
    const { user } = await open(PAGE, [late({ courses: [['Networks', 2]], tasks: [{ day: -1, minutes }] })]);
    const box = await ask(user);
    await confirm(user);
    expect(await box.findByRole('alert')).toHaveTextContent(text);
    expect(!!box.queryByRole('button', { name: /^Choose/ })).toBe(offered);
    // Pressing "Rearrange" again would not help: a new plan does.
    expect(!!box.queryByRole('button', { name: t('studyPlans.replan.confirm') })).toBe(offered);
    if (offered) return expect(box.queryByRole('link')).toBeNull();
    expect(box.getByRole('link', { name: t('studyPlans.new') })).toHaveFocus();
    await user.click(box.getByRole('link'));
    expect(await screen.findByRole('heading', { name: 'What will you study?' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('what is missing until the first exam is not counted again for the later ones', async () => {
    const short = async (second: number) => {
      const app = await open(PAGE, [late({ courses: [['Networks', 2], ['Databases', 3], ['Security', 4]], tasks: [{ day: -1, minutes: 560 }, { day: -1, course: 1, minutes: 120 }, { day: -1, course: 2, minutes: second }] })]);
      const box = await ask(app.user);
      await confirm(app.user);
      const lines = within(await box.findByRole('alert')).getAllByRole('listitem').map((item) => item.textContent!.replace(/[\u2068\u2069]/g, ''));
      app.unmount();
      return lines;
    };
    // 560 of 240 minutes; the two later exams bring as much as their days hold.
    expect(await short(120)).toEqual(['Until the Networks exam5 h 20 min short']);
    expect(await short(180)).toEqual(['Until the Networks exam5 h 20 min short', 'Until the Security exam6 h 20 min short']);
  });

  it('typing the suggested time by hand does not take the field away', async () => {
    const { user } = await open(PAGE, [late({ courses: [['Networks', 2]], tasks: [{ day: -1, minutes: 125 }, { day: -1, topic: 'Second', minutes: 125 }] })]);
    const box = await ask(user);
    await confirm(user);
    expect(await box.findByRole('button', { name: 'Choose 2 h 5 min' })).toBeInTheDocument();
    await user.click(box.getByRole('radio', { name: t('studyPlans.daily.own') }));
    const field = box.getByLabelText(t('studyPlans.daily.minutes'));
    await user.clear(field);
    await user.type(field, '5');
    expect(field).toHaveFocus();
    await user.type(field, '0');
    expect(field).toHaveValue('50');
  });

  it('changed by someone else meanwhile: loaded again, and the student presses again', async () => {
    let refused = false;
    const app = await open(PAGE, [late()], (call) => {
      if (call !== REPLAN || refused) return;
      refused = true;
      app.state.plans[0].schedule[0].tasks[0].completion_status = 'completed'; // on another device
      return HttpResponse.json({ error: 'Study plan was modified. Please retry.' }, { status: 409 });
    });
    const box = await ask(app.user);
    await confirm(app.user);
    expect(await box.findByText(t('studyPlans.replan.changed'))).toBeInTheDocument();
    expect(box.getByText('2 tasks are left before your coming exams.')).toBeInTheDocument();
    expect(app.sent()).toBe(1); // not by itself
    await confirm(app.user);
    await closed();
    expect(app.state.replans).toHaveLength(1);
  });

  it('only the answer was lost: the plan shows that it worked', async () => {
    const app = await open(PAGE, [late()], (call) => {
      if (call !== REPLAN) return;
      app.handle('POST', REPLAN.slice(5), { replan_date: today, daily_study_minutes: 120 });
      return lost();
    });
    await ask(app.user);
    await confirm(app.user);
    await closed();
    expect(await screen.findByText(t('studyPlans.replan.done'))).toBeInTheDocument();
    expect(app.sent()).toBe(1);
  });

  it('it never arrived: says that nothing has changed', async () => {
    const { user, sent } = await open(PAGE, [late()], (call) => (call === REPLAN ? lost() : undefined));
    const box = await ask(user);
    await confirm(user);
    expect(await box.findByText(t('studyPlans.replan.failed'), {}, { timeout: 4000 })).toBeInTheDocument();
    expect(sent()).toBe(1);
  });

  it('no connection at all: it does not say that it failed; "Check now" looks first, and does not do it twice', async () => {
    let offline = false;
    const app = await open(PAGE, [late()], (call) => {
      if (call === REPLAN && !offline) {
        offline = true;
        app.handle('POST', REPLAN.slice(5), { replan_date: today, daily_study_minutes: 120 });
      }
      return offline ? lost() : undefined;
    });
    const box = await ask(app.user);
    await confirm(app.user);
    expect(await box.findByText(t('studyPlans.replan.unsure'), {}, { timeout: 4000 })).toBeInTheDocument();
    app.calls.length = 0;
    server.use(...planHandlers(app.state.plans).handlers); // the connection is back
    await confirm(app.user, t('studyPlans.replan.check'));
    await closed();
    expect(await screen.findByText(t('studyPlans.replan.done'))).toBeInTheDocument();
    expect(app.state.replans).toHaveLength(1);
  });

  it('an error nobody expected: the dialog says that it did not work, and can be used again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let broken = true;
    // Not a list: our code fails on it.
    const { user } = await open(PAGE, [late()], (call) => (broken && call === REPLAN ? HttpResponse.json({ deadline_checks: { odd: true } }, { status: 409 }) : undefined));
    const box = await ask(user);
    await confirm(user);
    expect(await box.findByText(t('studyPlans.replan.failed'))).toBeInTheDocument();
    broken = false;
    await confirm(user);
    await closed();
    expect(await screen.findByText(t('studyPlans.replan.done'))).toBeInTheDocument();
  });

  it('deleted on another device, from the list: a short message, and the plan goes', async () => {
    const app = await open('/study-plans', [late()], (call) => {
      if (call === REPLAN) app.state.plans.length = 0;
    });
    await ask(app.user);
    await confirm(app.user);
    expect(await screen.findByText(t('studyPlans.lost.gone'))).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: t('studyPlans.empty.title') })).toBeInTheDocument();
  });

  it('deleted on another device: the page says so', async () => {
    const app = await open(PAGE, [late()], (call) => {
      if (call === REPLAN) app.state.plans.length = 0;
    });
    await ask(app.user);
    await confirm(app.user);
    expect(await screen.findByRole('heading', { name: t('studyPlans.notFound.title') })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a mark that is being saved comes first; and one that could not be saved stops it', async () => {
    let answer: (reply?: Response) => void = () => {};
    let hold = true;
    const app = await open(PAGE, [late()], (call) => (call.startsWith('PATCH') && hold ? new Promise<Response | void>((resolve) => (answer = resolve)) : undefined));
    await app.user.click(await screen.findByRole('button', { name: /^Done: Now/ }));
    const box = await ask(app.user);
    await confirm(app.user);
    await waitFor(() => expect(app.calls.some((call) => call.startsWith('PATCH'))).toBe(true));
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(app.sent()).toBe(0);
    answer(HttpResponse.json({}, { status: 400 }));
    expect(await box.findByText(t('studyPlans.replan.marks'))).toBeInTheDocument();
    expect(app.sent()).toBe(0);
    await app.user.click(box.getByRole('button', { name: t('common.cancel') }));
    await app.user.click(await screen.findByRole('button', { name: /^Done: Now/ }));
    await ask(app.user);
    await confirm(app.user);
    hold = false;
    answer();
    await closed();
    const kept = app.state.plans[0].schedule.flatMap((day) => day.tasks).find((task) => task.topic === 'Now')!;
    expect(kept.completion_status).toBe('completed'); // done, so it was not moved
  });
});
