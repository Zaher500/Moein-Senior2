import { expect, test, type Page } from '@playwright/test';
import { makePlan, planId, shiftDay, type PlanSketch } from '../src/test/planServer';
import { localToday, setupPlans } from './planSupport';
import { type Lang } from './support';

// Rearranging a plan when tasks are left from the days before. One of the service's rules decides everything here: it
// moves each unfinished task of the exams ahead (replanSchedule in planServer.ts is that rule).

const today = localToday();
const PAGE = `/study-plans/${planId(5)}`;
const REPLAN = `POST /api/study-plans/${planId(5)}/replan/`;
const NAMES = { ar: ['شبكات الحاسب', 'قواعد البيانات', 'مقدمة في أمن المعلومات'], en: ['Computer Networks', 'Databases', 'Introduction to information security'] };
const SIZES = [[1440, 900], [375, 812], [320, 568]] as const;

type Sketch = Omit<PlanSketch, 'today' | 'courses'> & { exams: number[] };
/** Three tasks are left from the past days (one of them missed), two are for today, two for later. */
const LATE: Sketch = {
  start: -4,
  exams: [6, 9],
  tasks: [{ day: -3, status: 'completed' }, { day: -2, minutes: 60 }, { day: -2, course: 1, minutes: 60, status: 'missed' }, { day: -1, minutes: 60 }, { day: 0, status: 'completed', minutes: 30 }, { day: 0, minutes: 60 }, { day: 2, course: 1, minutes: 60 }, { day: 4, course: 1, review: true, minutes: 60 }],
};

async function open(page: Page, lang: Lang, { exams, ...sketch }: Sketch = LATE, path = PAGE) {
  const s = await setupPlans(page, lang, [makePlan({ n: 5, today, courses: exams.map((exam, i) => [NAMES[lang][i], exam]), ...sketch })]);
  await page.goto(path);
  await expect(page.locator('[data-today]')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const r = s.t.replan;
  const box = page.getByRole('dialog');
  const offer = page.getByRole('region', { name: r.action }).getByRole('button', { name: r.offer, exact: true });
  return {
    ...s,
    r,
    box,
    offer,
    ask: async () => {
      await offer.click();
      await expect(box.getByText(r.stays)).toBeVisible();
    },
    confirm: () => box.getByRole('button', { name: r.confirm, exact: true }).click(),
    sent: () => s.api.calls.filter((call) => call === REPLAN).length,
  };
}
type Setup = Awaited<ReturnType<typeof open>>;
const toast = (page: Page) => page.locator('[data-toast]');

/** Nothing runs out of the dialog or the page, and its buttons can be reached. */
async function expectGood(page: Page, s: Setup) {
  const flaws = await s.box.evaluate((node) => {
    const found: string[] = [];
    const box = node.getBoundingClientRect();
    const root = document.documentElement;
    if (box.left < -0.5 || box.right > root.clientWidth + 0.5 || box.top < -0.5 || box.bottom > innerHeight + 0.5) found.push('outside of the window');
    if (root.scrollWidth > root.clientWidth) found.push('the page is wider than the screen');
    for (const part of node.querySelectorAll<HTMLElement>('*')) {
      if (part.closest('.sr-only')) continue;
      const { left, right, width, height } = part.getBoundingClientRect();
      if (width && (left < box.left - 0.5 || right > box.right + 0.5)) found.push(`runs out: ${part.textContent}`);
      if (part.matches('button:not(header *)') && height < 39.5) found.push(`small: ${part.textContent}`);
    }
    return found;
  });
  expect(flaws).toEqual([]);
  // The main button is always in sight, without scrolling, and nothing lies over it.
  const main = s.box.locator('.dialog-actions > :last-child');
  await expect(main).toBeInViewport({ ratio: 0.98 }); // half a pixel
  expect(await main.evaluate((node) => { const { x, y, width, height } = node.getBoundingClientRect(); return node.contains(document.elementFromPoint(x + width / 2, y + height / 2)); })).toBe(true);
}
async function expectDone(page: Page, s: Setup) {
  await expect(s.box).toHaveCount(0);
  await expect(toast(page)).toContainText(s.r.done);
  await expect(s.offer).toBeHidden();
  await expect(page.locator('[data-today]')).toBeInViewport({ ratio: 1 });
  await expect(page.locator('[data-today]')).toBeFocused();
  // At least the first of today's tasks is whole on the screen, and not under the message.
  const task = page.locator('[data-task]').first();
  await expect(task).toBeInViewport({ ratio: 1 });
}

for (const lang of ['ar', 'en'] as const) {
  for (const [width, height] of SIZES) {
    test.describe(`${lang} ${width}px`, () => {
      test.use({ viewport: { width, height } });

      for (const [name, path] of [['the page of the plan', PAGE], ['the current plan in the list', '/study-plans']]) {
        test(`${name}: offered, asked, and said only with the answer`, async ({ page }) => {
          const s = await open(page, lang, LATE, path);
          await expect(page.locator(width === 320 ? '[data-today]' : '[data-task]').first()).toBeInViewport({ ratio: 1 }); // the line leaves room for today
          await s.ask();
          await expectGood(page, s);
          let answer = () => {};
          s.control.instead = (call) => (call === REPLAN ? new Promise<void>((resolve) => (answer = resolve)) : undefined);
          await s.confirm();
          await expect.poll(s.sent).toBe(1);
          await page.waitForTimeout(300);
          await expect(toast(page)).toHaveCount(0);
          await page.keyboard.press('Escape');
          await expect(s.box).toBeVisible();
          answer();
          await expectDone(page, s);
          expect(s.sent()).toBe(1);
          expect(s.control.server.state.replans).toEqual([{ replan_date: today, daily_study_minutes: 120 }]);
          expect(s.api.unhandled).toEqual([]);
        });
      }

      test('"Not now": gone for today, also after opening again; still in the menu', async ({ page }) => {
        const s = await open(page, lang);
        await page.getByRole('button', { name: s.r.notNow }).click();
        await expect(s.offer).toBeHidden();
        await page.reload();
        await expect(page.locator('[data-today]')).toBeVisible();
        await expect(s.offer).toBeHidden();
        await page.locator('main [aria-haspopup]').first().click();
        await page.getByRole('menuitem', { name: s.r.action }).click();
        await s.confirm();
        await expectDone(page, s);
      });

      for (const [name, minutes, offered] of [['the shortest daily time that is enough', 600, true], ['more than six hours', 900, true], ['no time is enough', 3000, false]] as const) {
        test(`too little time: ${name}`, async ({ page }) => {
          const s = await open(page, lang, { start: -4, exams: [2, 3], tasks: [{ day: -2, minutes }, { day: -1, course: 1, minutes: 60 }, { day: 0, status: 'completed', minutes: 60 }] });
          await s.ask();
          await s.confirm();
          await expect(s.box.getByRole('alert')).toBeVisible();
          await expect(s.box.getByRole('alert')).toContainText(NAMES[lang][0]);
          await expectGood(page, s);
          const take = s.box.getByRole('button', { name: new RegExp(`^${s.r.take.split('{{')[0]}`) });
          if (!offered) {
            await expect(s.box.getByText(s.r.never)).toBeVisible();
            await expect(take).toHaveCount(0);
            // Not "Rearrange" again: a new plan.
            await expect(s.box.getByRole('button', { name: s.r.confirm, exact: true })).toHaveCount(0);
            await s.box.getByRole('link', { name: s.t.new }).click();
            await expect(page).toHaveURL(/\/study-plans\/new/);
            return expect(s.box).toHaveCount(0);
          }
          await expect(s.box.getByText(s.r.enoughLong.split('{{time}}')[1])).toHaveCount(minutes === 900 ? 1 : 0);
          // An hour a day: its own numbers. A time that is enough: said calmly, and the warning is gone.
          const shortest = await s.box.getByRole('alert').textContent();
          await s.box.locator('label').first().click();
          await expect(s.box.getByRole('alert')).not.toHaveText(shortest!);
          await take.click();
          await expect(s.box.getByRole('alert')).toHaveCount(0);
          await expect(s.box.getByRole('status')).toContainText((minutes === 900 ? s.r.fitsLong : s.r.fits).split('{{time}}')[1]);
          await expect(s.box.getByRole('button', { name: s.r.confirm, exact: true })).toBeFocused();
          await expectGood(page, s);
          await s.confirm();
          await expectDone(page, s);
          const [, second] = s.control.server.state.replans;
          expect(second.daily_study_minutes).toBe({ 600: 330, 900: 480 }[minutes as 600 | 900]); // two days, an hour of today is used
        });
      }

      test('changed on another device: the latest plan, and the student presses again', async ({ page }) => {
        const s = await open(page, lang);
        await s.ask();
        s.control.instead = (call) => {
          if (call !== REPLAN || s.sent() > 1) return;
          s.control.server.state.plans[0].schedule[1].tasks[0].completion_status = 'completed';
          return { status: 409, body: { error: 'Study plan was modified. Please retry.' } };
        };
        await s.confirm();
        await expect(s.box.getByText(s.r.changed)).toBeVisible();
        await expectGood(page, s);
        expect(s.sent()).toBe(1);
        await s.confirm();
        await expectDone(page, s);
      });

      test('the answer is lost: rearranged after all; not rearranged; not known until the connection is back', async ({ page }) => {
        const s = await open(page, lang);
        await s.ask();
        const arrives = () => void s.control.server.handle('POST', REPLAN.slice(5), { replan_date: today, daily_study_minutes: 120 });
        s.control.instead = (call) => (call === REPLAN ? 'lost' : undefined);
        await s.confirm();
        await expect(s.box.getByText(s.r.failed)).toBeVisible();
        await expectGood(page, s);
        s.control.instead = () => 'lost';
        await s.confirm();
        await expect(s.box.getByText(s.r.unsure)).toBeVisible();
        await expectGood(page, s);
        arrives(); // it was only slow
        s.control.instead = undefined;
        const before = s.sent();
        await s.box.getByRole('button', { name: s.r.check }).click();
        await expectDone(page, s);
        expect(s.sent()).toBe(before); // looked up, not sent again
        expect(s.control.server.state.replans).toHaveLength(1);
      });

      test('marks come first: one is waited for, and one that is not saved stops it', async ({ page }) => {
        const s = await open(page, lang);
        s.control.saveMs = 1200;
        s.control.failSaves = true;
        const task = page.locator('[data-task]:has(button[aria-pressed="false"]) > button').first();
        await task.click();
        await s.ask();
        await s.confirm();
        await page.waitForTimeout(300);
        expect(s.sent()).toBe(0);
        await expect(s.box.getByText(s.r.marks)).toBeVisible();
        await expectGood(page, s);
        expect(s.sent()).toBe(0);
      });

      test('from a task of the past days and from their header, also after "Not now": the same dialog, for all tasks', async ({ page }) => {
        const s = await open(page, lang);
        await page.getByRole('button', { name: s.r.notNow }).click();
        await expect(s.offer).toBeHidden();
        const past = page.locator('section', { has: page.getByRole('button', { name: s.t.past.title }) }).last();
        const header = past.getByRole('button', { name: s.r.offer, exact: true });
        expect((await header.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
        await header.click();
        await expect(s.box.getByText(s.r.moves)).toBeVisible();
        await expect(past.locator('[data-task]')).toHaveCount(0); // pressing it does not open the days
        await expectGood(page, s);
        await page.keyboard.press('Escape');
        await expect(header).toBeFocused();
        await past.getByRole('button', { name: s.t.past.title }).click();
        const tasks = past.locator('[data-task]');
        await expect(tasks).toHaveCount(4);
        await tasks.filter({ has: page.locator('[aria-pressed="false"]') }).first().locator('[aria-haspopup]').click();
        await page.getByRole('menuitem', { name: s.r.offer }).click();
        await expect(s.box.getByText(s.r.moves)).toBeVisible();
        await s.confirm();
        await expectDone(page, s);
        await expect(header).toHaveCount(0);
      });

      test('an exam that is over: its tasks stay in the past days, and nothing is offered for them', async ({ page }) => {
        const s = await open(page, lang, { start: -9, exams: [-1, 5], tasks: [{ day: -4 }, { day: -3 }, { day: 0, course: 1 }] });
        await expect(s.offer).toBeHidden();
        await page.getByRole('button', { name: s.t.past.title }).click();
        await expect(page.getByText(s.r.tooLate_two)).toBeVisible();
        await expect(page.getByText(s.r.tooLate_two)).toHaveCount(1);
      });
    });
  }

  test(`${lang}: nothing is offered when everything is done or no exam is ahead`, async ({ page }) => {
    const s = await open(page, lang, { start: -9, exams: [-1], tasks: [{ day: -4 }, { day: 0 }] });
    await expect(s.offer).toBeHidden();
    await page.locator('main [aria-haspopup]').first().click();
    await expect(page.getByRole('menuitem').first()).toBeVisible();
    await expect(page.getByRole('menuitem', { name: s.r.action })).toHaveCount(0);
    s.control.server.state.plans[0] = makePlan({ n: 5, today, start: -9, courses: [[NAMES[lang][0], 5]], tasks: [{ day: -4, status: 'completed' }, { day: 2, status: 'completed' }] });
    await page.reload();
    await expect(page.locator('main [aria-haspopup]').first()).toBeVisible();
    await page.locator('main [aria-haspopup]').first().click();
    await expect(page.getByRole('menuitem').first()).toBeVisible();
    await expect(page.getByRole('menuitem', { name: s.r.action })).toHaveCount(0);
  });

  test(`${lang}: a plan that has not begun, from its first day; and closed by dragging down or a tap outside`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const s = await open(page, lang, { start: 2, exams: [9], tasks: [{ day: 2 }, { day: 4 }] });
    const ask = async () => {
      await page.locator('main [aria-haspopup]').first().click();
      await page.getByRole('menuitem', { name: s.r.action }).click();
      await expect(s.box).toBeVisible();
    };
    await ask();
    await page.mouse.click(180, 20);
    await expect(s.box).toHaveCount(0);
    await ask();
    await s.confirm();
    await expect(s.box).toHaveCount(0);
    expect(s.control.server.state.replans).toEqual([{ replan_date: shiftDay(today, 2), daily_study_minutes: 120 }]);
  });
}

test.describe('with motion', () => {
  test.use({ reducedMotion: 'no-preference', viewport: { width: 375, height: 812 } });
  test('the dialog grows gently when there is too little time, and keeps its height while it is sent again', async ({ page }) => {
    const s = await open(page, 'en', { start: -4, exams: [2, 3], tasks: [{ day: -2, minutes: 600 }, { day: 0 }] });
    await s.ask();
    await page.waitForTimeout(500);
    await s.box.evaluate((node) => {
      const tops: number[] = ((window as unknown as { tops: number[] }).tops = []);
      const look = () => {
        if (tops.push(node.getBoundingClientRect().top) < 400) requestAnimationFrame(look);
      };
      look();
    });
    const between = () =>
      page.evaluate(() => {
        const { tops } = window as unknown as { tops: number[] };
        const [first, last] = [tops[0], tops.at(-1)!];
        return { grown: Math.round(first - last), steps: new Set(tops.filter((top) => top < first - 20 && top > last + 1).map(Math.round)).size };
      });
    await s.confirm();
    await expect(s.box.getByRole('alert')).toBeVisible();
    await page.waitForTimeout(500);
    const { grown, steps } = await between();
    expect(grown).toBeGreaterThan(100);
    expect(steps).toBeGreaterThan(2);
    // The suggestion is taken: the fields of an own time unfold while the warning folds. Nothing appears at once.
    await s.box.evaluate((node) => {
      const field = node.querySelector('input[inputmode]')!.closest('.overflow-hidden')!;
      const seen: number[] = ((window as unknown as { heights: number[] }).heights = []);
      const look = () => {
        if (seen.push(field.getBoundingClientRect().height) < 200) requestAnimationFrame(look);
      };
      look();
    });
    await s.box.getByRole('alert').getByRole('button').click();
    await expect(s.box.getByRole('status')).toBeVisible();
    await page.waitForTimeout(400);
    const heights = await page.evaluate(() => (window as unknown as { heights: number[] }).heights);
    expect(new Set(heights.filter((one) => one > 1 && one < heights.at(-1)! - 1).map(Math.round)).size).toBeGreaterThan(2);
    await s.box.locator('label').first().click();
    await page.waitForTimeout(400);
    const { height } = (await s.box.boundingBox())!;
    let answer = () => {};
    s.control.instead = (call) => (call === REPLAN ? new Promise<void>((resolve) => (answer = resolve)) : undefined);
    await s.confirm();
    await expect.poll(s.sent).toBe(2);
    expect((await s.box.boundingBox())!.height).toBe(height);
    answer();
  });
});

test('only with the keyboard: the line, the dialog, the time, and on to the tasks of today', async ({ page }) => {
  const s = await open(page, 'en');
  await s.offer.focus();
  await page.keyboard.press('Enter');
  await expect(s.box).toBeVisible();
  await s.box.getByRole('radio', { checked: true }).focus();
  await page.keyboard.press('ArrowRight');
  await s.box.getByRole('button', { name: s.r.confirm, exact: true }).focus();
  await page.keyboard.press('Enter');
  await expectDone(page, s);
  expect(s.control.server.state.replans[0].daily_study_minutes).toBe(180);
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => !!document.activeElement?.closest('[data-task], section'))).toBe(true);
});
