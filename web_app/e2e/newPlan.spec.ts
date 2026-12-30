import { expect, test, type Page } from '@playwright/test';
import { jobId, planId, shiftDay } from '../src/test/planServer';
import { askAgain, createFromReview, keep, KEPT, localToday, newPlanTexts, olderBy, pickDate, planTexts, readyDraft, setupNewPlan, written, type PlanControl } from './planSupport';
import { expectTruncatedTextFits, fulfillJson, locales } from './support';

// A new study plan: the three steps, waiting for it, and everything that can go wrong.

const SCREENS = [[1440, 900], [375, 812], [320, 568]] as const;
const LANGS = ['ar', 'en'] as const;
const today = localToday();
const sent = (control: PlanControl) => control.server.state.jobs.length;
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
/** In the text of a locale file: `{{name}}` stands for anything. */
const like = (text: string) => new RegExp(text.split(/\{\{\w+\}\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*'));

/** Nothing is wider than the screen, cut off, too small for a finger, or hidden behind the bar with "Next". */
async function expectGoodLayout(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  await expectTruncatedTextFits(page, 0);
  const flaws = await page.evaluate(() => {
    const main = document.querySelector('main')!;
    const found: string[] = [];
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth) found.push('wider than the screen');
    for (const node of main.querySelectorAll<HTMLElement>('a, button, label, input:not(.sr-only):not([type=checkbox])')) {
      const box = node.getBoundingClientRect();
      if (!box.width || !node.checkVisibility({ visibilityProperty: true })) continue;
      if (node.matches('label') && !node.querySelector('input')) continue; // the name above a field
      if (Math.min(box.width, box.height) < 43.5) found.push(`small: ${node.textContent} ${box.width}x${box.height}`);
      if (node.scrollWidth > node.clientWidth + 1 && !node.matches('input')) found.push(`text runs out: ${node.textContent}`);
    }
    const bar = document.querySelector('[data-step-bar]');
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
    if (bar) {
      const [top, bottom] = [bar.getBoundingClientRect().top, bar.getBoundingClientRect().bottom];
      const last = [...bar.previousElementSibling!.children].at(-1)!.getBoundingClientRect().bottom;
      if (last > top + 1) found.push(`behind the bar: ${last} > ${top}`);
      if (Math.abs(bottom - document.documentElement.clientHeight) > 1) found.push(`the bar is not at the lower edge: ${bottom}`);
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
    if (bar && Math.abs(bar.getBoundingClientRect().bottom - document.documentElement.clientHeight) > 1) found.push('the bar is not in sight at the top');
    return found;
  });
  expect(flaws).toEqual([]);
}

for (const lang of LANGS) {
  const t = newPlanTexts[lang];
  for (const [width, height] of SCREENS) {
    const at = `${lang} ${width}px`;

    test(`${at}: from the empty page to the plan`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const { api, control, study, plansT } = await setupNewPlan(page, lang);
      await page.goto('/study-plans');
      await page.getByRole('link', { name: plansT.empty.first }).click();
      await expect(page.getByRole('heading', { name: t.lectures.title })).toBeVisible();
      await expect(page.getByText(like(t.lectures.limits))).toBeVisible();
      await expectGoodLayout(page);
      for (const course of [0, 2, 3]) await page.locator(`[data-course="${study.courses[course].course_id}"] h3 button`).click();
      await expect(page.getByText(t.lectures.empty)).toBeVisible();
      await expect(page.getByText(t.lectures.reading)).toHaveCount(2);
      await expect(page.getByText(t.lectures.failed)).toBeVisible();
      await expect(page.getByRole('link', { name: t.lectures.toCourse })).toHaveCount(2); // of the failed lecture, and of the empty course
      for (const l of [0, 2]) await page.getByRole('checkbox', { name: study.lectures[l].lecture_name }).check();
      await expectGoodLayout(page);
      await press(page, t.next);
      await expect(page.getByRole('heading', { name: t.time.title })).toBeVisible();
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      await press(page, t.next); // the exam is missing
      await expect(page.getByText(t.time.examProblems.missing)).toBeVisible();
      await expect(page.getByRole('alert')).toContainText(like(t.missing.exam));
      await expect(page.getByRole('alert')).toContainText(study.courses[0].course_name);
      await expect(page.getByLabel(t.time.exam)).toBeFocused();
      await expect(page.getByLabel(t.time.exam)).toBeInViewport({ ratio: 1 });
      await expectGoodLayout(page);
      await pickDate(page, page.getByLabel(t.time.exam), shiftDay(today, 12));
      await page.getByText(planTexts[lang].daily.own).click();
      await expectGoodLayout(page);
      await press(page, t.next);
      await expect(page.getByRole('heading', { name: t.review.title })).toBeVisible();
      await expectGoodLayout(page);
      await press(page, t.create);
      await expect(page.getByRole('heading', { name: t.waiting.title })).toBeVisible();
      await expectGoodLayout(page);
      control.server.state.jobs[0].status = 'processing';
      await askAgain(page);
      await expect(page.getByText(t.waiting.started)).toBeVisible();
      await expectGoodLayout(page);
      control.server.finish();
      await askAgain(page);
      await expect(page).toHaveURL(new RegExp(`/study-plans/${planId(100)}$`));
      await expect(page.locator('[data-task]')).toHaveCount(2);
      expect(sent(control)).toBe(1);
      expect(api.calls.filter((call) => call.startsWith('POST'))).toHaveLength(1);
      expect(api.unhandled).toEqual([]);
      // Back leads to where the student came from, not through the steps again.
      await page.goBack();
      await expect(page).toHaveURL(/\/study-plans$/);
    });

    test(`${at}: two lectures are not ready, one after the other: each goes with one press`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const { control, study } = await setupNewPlan(page, lang);
      control.server.state.notReady.push(study.lectures[0].lecture_id, study.lectures[5].lecture_id);
      await keep(page, KEPT.draft, readyDraft(lang));
      await page.goto('/study-plans/new?step=3');
      await press(page, t.create);
      const refused = page.locator('[data-step-bar]');
      await expect(refused).toContainText(t.notReady.text);
      await expect(refused.getByText(study.lectures[0].lecture_name, { exact: true })).toBeVisible();
      await expectGoodLayout(page);
      await press(page, t.notReady.without);
      await expect(refused.getByText(study.lectures[5].lecture_name, { exact: true })).toBeVisible();
      await expectGoodLayout(page);
      await press(page, t.notReady.without);
      await expect(page).toHaveURL(new RegExp(`/jobs/${jobId(1)}$`));
      expect(control.server.state.jobs[0].request.courses.map((course) => course.lecture_ids)).toEqual([[study.lectures[2].lecture_id]]);
    });

    test(`${at}: refused, not sent, and no answer`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const { api, control } = await setupNewPlan(page, lang);
      const posts = () => api.calls.filter((call) => call.startsWith('POST')).length;
      await keep(page, KEPT.draft, readyDraft(lang));
      control.instead = (call) => (call.startsWith('POST') ? { status: 400, body: { error: 'no' } } : undefined);
      await page.goto('/study-plans/new?step=3');
      await press(page, t.create);
      await expect(page.getByText(t.problems.refused)).toBeVisible();
      await expectGoodLayout(page);
      control.instead = () => 'lost';
      await press(page, t.create);
      await expect(page.getByText(t.problems.notSent)).toBeVisible();
      expect(posts()).toBe(1);
      control.instead = (call) => (call.startsWith('POST') ? 'lost' : undefined);
      await press(page, t.create);
      await expect(page.getByRole('heading', { name: t.waiting.titleLost })).toBeVisible();
      await expectGoodLayout(page);
      await olderBy(page, 7);
      await expect(page.getByText(t.waiting.lostLong)).toBeVisible();
      await expect(page.getByRole('button', { name: t.waiting.again })).toBeVisible();
      await expectGoodLayout(page);
      expect(posts()).toBe(2); // one for each press
    });

    test(`${at}: late, then half an hour, then again`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const { control } = await setupNewPlan(page, lang);
      await createFromReview(page, lang);
      await olderBy(page, 7);
      await expect(page.getByText(t.waiting.late)).toBeVisible();
      await expect(page.getByRole('button', { name: t.waiting.again })).toHaveCount(0);
      await expectGoodLayout(page);
      await olderBy(page, 24);
      await expect(page.getByText(t.waiting.stuck)).toBeVisible();
      await expectGoodLayout(page);
      await press(page, t.waiting.again);
      await expect(page).toHaveURL(new RegExp(`/jobs/${jobId(2)}$`));
      expect(sent(control)).toBe(2);
    });

    test(`${at}: it could not be made, and it is asked for again`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const { control } = await setupNewPlan(page, lang);
      await createFromReview(page, lang);
      Object.assign(control.server.state.jobs[0], { status: 'failed', error: 'generation_failed' });
      await askAgain(page);
      await expect(page.getByRole('heading', { name: t.failed.title })).toBeVisible();
      await expectGoodLayout(page);
      await press(page, locales[lang].common.retry);
      await expect(page).toHaveURL(new RegExp(`/jobs/${jobId(2)}$`));
      expect(control.server.state.jobs[1].request).toEqual(control.server.state.jobs[0].request);
    });

    test(`${at}: not enough time, and each way out keeps the choices`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const { control } = await setupNewPlan(page, lang);
      await createFromReview(page, lang);
      const check = (days: number, required: number, missing: number) => ({ exam_date: shiftDay(today, days), required_minutes: required, available_minutes: required - missing, missing_minutes: missing });
      Object.assign(control.server.state.jobs[0], { status: 'insufficient_time', deadline_checks: [check(7, 1270, 430), check(12, 1500, 60)] });
      await askAgain(page);
      await expect(page.getByRole('heading', { name: t.noTime.title })).toBeVisible();
      await expectGoodLayout(page);
      const ways = page.getByRole('region', { name: t.noTime.ways }).getByRole('button');
      await expect(ways.first()).toContainText(t.noTime.dailyBody);
      await ways.nth(1).click();
      await expect(page.getByRole('heading', { name: t.lectures.title })).toBeVisible();
      await expect(page.getByText(like(t.lectures.count))).toContainText('3');
      await page.goBack();
      await ways.nth(2).click();
      await expect(page.getByLabel(t.time.exam).first()).toContainText(written(lang, shiftDay(today, 12)));
      await page.goBack();
      await ways.first().click(); // 1270 / 7 = 181.4
      await expect(page.getByLabel(planTexts[lang].daily.minutes, { exact: true })).toHaveValue('5');
      await expect(page.getByLabel(planTexts[lang].daily.hours, { exact: true })).toHaveValue('3');
      await expectGoodLayout(page);
      // A long day: fewer lectures come first. No day is long enough: only those.
      for (const [required, first, count] of [[7 * 400, t.noTime.fewer, 3], [7 * 1441, t.noTime.fewer, 2]] as const) {
        Object.assign(control.server.state.jobs[0], { deadline_checks: [check(7, required, 60)] });
        await page.goto(`/study-plans/jobs/${jobId(1)}`);
        await expect(ways).toHaveCount(count);
        await expect(ways.first()).toContainText(first);
        await expectGoodLayout(page);
      }
    });

    test(`${at}: the plan was deleted already; and a plan nobody knows`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const { control } = await setupNewPlan(page, lang);
      await createFromReview(page, lang);
      control.server.finish();
      control.server.state.plans.length = 0;
      await askAgain(page);
      await expect(page.getByRole('heading', { name: t.job.deleted })).toBeVisible();
      await expectGoodLayout(page);
      await page.goto(`/study-plans/jobs/${jobId(9)}`);
      await expect(page.getByRole('heading', { name: t.job.missing })).toBeVisible();
      await expectGoodLayout(page);
    });
  }

  test(`${lang}: the choices survive a refresh, Back, and closing the browser; logging out removes them`, async ({ page, context }) => {
    const { study } = await setupNewPlan(page, lang);
    await page.goto('/study-plans/new');
    await page.locator('[data-course] h3 button').nth(1).click();
    await page.getByRole('checkbox', { name: study.lectures[5].lecture_name }).check();
    await press(page, t.next);
    await pickDate(page, page.getByLabel(t.time.exam), shiftDay(today, 9));
    await page.reload();
    await expect(page.getByLabel(t.time.exam)).toContainText(written(lang, shiftDay(today, 9)));
    await page.goBack();
    const course = page.locator('[data-course] h3 button').nth(1);
    await expect(course).toContainText(like(t.lectures.chosen));
    await course.click(); // folded after a refresh, and the choice is in it
    await expect(page.getByRole('checkbox', { name: study.lectures[5].lecture_name })).toBeChecked();
    await page.goForward();
    await expect(page.getByLabel(t.time.exam)).toContainText(written(lang, shiftDay(today, 9)));
    await page.close();
    const again = await context.newPage();
    await setupNewPlan(again, lang);
    await again.goto('/study-plans/new');
    await expect(again.getByText(t.kept.title)).toBeVisible();
    await expect(again.getByText(like(t.lectures.count))).toContainText('1');
    await again.goto('/settings');
    await again.getByRole('navigation').getByRole('button', { name: locales[lang].auth.logout }).click();
    await expect(again).toHaveURL(/\/login/);
    expect(await again.evaluate((key) => localStorage.getItem(key), KEPT.draft)).toBeNull();
  });
}

test('left and forgotten: a toast on another page says that it is ready, and opens the plan', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const { control, t, plansT } = await setupNewPlan(page, 'ar');
  await createFromReview(page, 'ar');
  await page.getByRole('link', { name: plansT.back }).click();
  await expect(page.getByRole('link', { name: plansT.making.title })).toBeVisible();
  await page.goto('/courses');
  control.server.finish();
  await askAgain(page);
  const toast = page.locator('[data-toast]', { hasText: t.watch.ready });
  await expect(toast).toBeVisible();
  await toast.getByRole('button', { name: t.watch.open }).click();
  await expect(page).toHaveURL(new RegExp(planId(100)));
});

test('logged out while it is made, logged in again: it is still followed', async ({ page }) => {
  const { control, t } = await setupNewPlan(page, 'en');
  await createFromReview(page, 'en');
  await page.goto('/settings');
  await page.getByRole('navigation').getByRole('button', { name: locales.en.auth.logout }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.getByLabel(locales.en.auth.login.username).fill('sara');
  await page.getByLabel(locales.en.auth.login.password, { exact: true }).fill('secret1');
  await page.getByRole('main').getByRole('button', { name: locales.en.auth.login.submit }).click();
  await expect(page).not.toHaveURL(/\/login/);
  control.server.finish();
  await askAgain(page);
  await expect(page.locator('[data-toast]', { hasText: t.watch.ready })).toBeVisible();
});

test('with the keyboard only, from the first lecture to "Create the plan"', async ({ page }) => {
  const { control, t } = await setupNewPlan(page, 'en');
  await page.goto('/study-plans/new');
  await page.locator('[data-course] h3 button').nth(1).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('checkbox').first()).toBeVisible();
  await page.keyboard.press('Tab'); // "Select all"
  await page.keyboard.press('Tab');
  await expect(page.getByRole('checkbox').first()).toBeFocused();
  await page.keyboard.press('Space');
  await page.getByRole('button', { name: t.next }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: t.time.title })).toBeFocused();
  await page.getByRole('radio', { name: '2 h' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: '3 h' })).toBeChecked();
  await pickDate(page, page.getByLabel(t.time.exam), shiftDay(today, 5));
  await page.getByRole('button', { name: t.next }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: t.review.title })).toBeFocused();
  await page.getByRole('button', { name: t.create }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: t.waiting.title })).toBeVisible();
  expect(control.server.state.jobs[0].request.daily_study_minutes).toBe(180);
});

test('two quick taps never go two steps, and never create a plan without its review', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const { control, study, t } = await setupNewPlan(page, 'en');
  /** On the main button: the next step has its own in the same place. */
  const twice = async (name: string) => {
    const box = (await page.getByRole('button', { name, exact: true }).boundingBox())!;
    for (const pause of [90, 700]) {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForTimeout(pause);
    }
  };
  await page.goto('/study-plans/new');
  await page.locator('[data-course] h3 button').first().click();
  for (const l of [0, 1]) await page.getByRole('checkbox', { name: study.lectures[l].lecture_name }).check();
  await twice(t.next);
  await expect(page.getByRole('heading', { name: t.time.title })).toBeVisible();
  await expect(page.getByText(t.time.examProblems.missing)).toHaveCount(0); // nothing red before anything was tried
  await pickDate(page, page.getByLabel(t.time.exam), shiftDay(today, 12));
  await twice(t.next);
  await expect(page.getByRole('button', { name: t.create })).toBeEnabled();
  expect(sent(control)).toBe(0);
  await twice(t.back);
  await expect(page.getByRole('heading', { name: t.time.title })).toBeVisible();

  // The answer turns "Create" into "Continue without it": a tap at that moment was meant for the old button.
  await press(page, t.next);
  control.server.state.notReady.push(study.lectures[0].lecture_id);
  const box = (await page.getByRole('button', { name: t.create }).boundingBox())!;
  await press(page, t.create);
  await page.getByText(t.notReady.text).waitFor();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(700);
  expect(sent(control)).toBe(0);
  await press(page, t.notReady.without);
  await expect(page).toHaveURL(/\/jobs\//);
  expect(sent(control)).toBe(1);
});

for (const lang of LANGS) {
  for (const [width, height] of SCREENS) {
    test(`${lang} ${width}px: why a lecture cannot be chosen is not cut off, and stands close to its lecture`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const { study, t } = await setupNewPlan(page, lang);
      await page.goto('/study-plans/new');
      const course = page.locator(`[data-course="${study.courses[0].course_id}"]`);
      await course.locator('h3 button').click();
      await page.evaluate(() => document.fonts.ready);
      for (const why of [t.lectures.failed, t.lectures.reading]) {
        const space = await course.getByText(why, { exact: true }).evaluate((text) => {
          const paragraph = text.closest('p')!;
          let clip = paragraph.parentElement!;
          while (getComputedStyle(clip).overflowY === 'visible') clip = clip.parentElement!;
          const box = clip.getBoundingClientRect();
          const link = paragraph.querySelector('a')?.getBoundingClientRect() ?? box;
          return {
            top: paragraph.getBoundingClientRect().top - box.top,
            bottom: box.bottom - paragraph.getBoundingClientRect().bottom,
            link: Math.min(link.top - box.top, box.bottom - link.bottom),
            toName: text.getBoundingClientRect().top - paragraph.closest('li')!.querySelector('bdi')!.getBoundingClientRect().bottom,
          };
        });
        for (const side of ['top', 'bottom', 'link'] as const) expect(space[side], `${why} ${side}`).toBeGreaterThanOrEqual(-0.5);
        expect(space.toName).toBeLessThan(12);
        expect(space.toName).toBeGreaterThanOrEqual(0);
      }
    });
  }
}

test.describe('with motion', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('the reason under a lecture comes and goes smoothly, and leaves no trace @speed', async ({ page }) => {
    const { api, study, t } = await setupNewPlan(page, 'ar');
    const lectures = study.lectures.slice(0, 3).map((lecture) => ({ ...lecture, summary_status: 'READY' }));
    api.on('GET /api/courses/:id/lectures/', (route) => fulfillJson(route, 200, { lectures }));
    api.on('GET /api/lectures/:lid/', (route) => fulfillJson(route, 200, lectures[1]));
    await page.goto('/study-plans/new');
    const course = page.locator(`[data-course="${study.courses[0].course_id}"]`);
    await course.locator('h3 button').click();
    await expect(course.getByRole('checkbox')).toHaveCount(3);
    await page.waitForTimeout(500);
    /** Where the third lecture is below the second one, in each frame until it has moved and come to rest. */
    const watch = () =>
      course.evaluate(async (node) => {
        const [second, third] = [...node.querySelectorAll('fieldset li')].slice(1);
        const place = () => third.getBoundingClientRect().top - second.querySelector('label')!.getBoundingClientRect().bottom;
        const seen = [place()];
        for (let still = 0, moved = false; !moved || still < 30; ) {
          await new Promise(requestAnimationFrame);
          seen.push(place());
          const step = Math.abs(seen.at(-1)! - seen.at(-2)!);
          moved ||= step > 0;
          still = step ? 0 : still + 1;
        }
        return seen;
      });
    const expectSmooth = (seen: number[]) => {
      const steps = seen.slice(1).map((at, i) => (at - seen[i]) * Math.sign(seen.at(-1)! - seen[0]));
      expect(Math.min(...steps), 'never back').toBeGreaterThanOrEqual(-0.5);
      expect(Math.max(...steps), 'no jump').toBeLessThan(15);
    };
    // The connection comes back later: the list is asked again, and the lecture is being read once more.
    lectures[1].summary_status = 'PROCESSING';
    let seen = watch();
    await page.clock.setFixedTime(Date.now() + 60_000);
    await page.evaluate(() => ['offline', 'online'].forEach((name) => window.dispatchEvent(new Event(name))));
    const opening = await seen;
    await expect(course.getByText(t.lectures.reading)).toBeVisible();
    expect(opening[0]).toBe(0);
    expect(opening.at(-1)).toBeGreaterThan(20);
    expectSmooth(opening);
    lectures[1].summary_status = 'READY';
    seen = watch();
    const closing = await seen;
    await expect(course.getByRole('checkbox').nth(1)).toBeEnabled();
    expect(closing.at(-1)).toBe(0);
    expectSmooth(closing);
  });

  test('above the lectures there is only room for what is there, and a note that comes does not make them jump @speed', async ({ page }) => {
    const { study } = await setupNewPlan(page, 'en');
    // Twenty lectures, as many as a plan can have, in the first course, and a single one in the second.
    const [many, one] = study.courses;
    const sample = study.lectures[0];
    const names = Array.from({ length: 21 }, (_, i) => ({ ...sample, lecture_id: sample.lecture_id.replace(/.{3}$/, String(500 + i)), lecture_name: `Lecture ${i + 1}`, course_id: (i < 20 ? many : one).course_id }));
    await page.route('**/api/courses/*/lectures/', (route) => {
      const id = new URL(route.request().url()).pathname.split('/')[3];
      return route.fulfill({ json: { lectures: names.filter((lecture) => lecture.course_id === id) } });
    });
    await page.goto('/study-plans/new');
    const course = (id: string) => page.locator(`[data-course="${id}"]`);
    await course(one.course_id).locator('h3 button').click();
    await course(many.course_id).locator('h3 button').click();
    const above = () => course(one.course_id).evaluate((node) => node.querySelector('fieldset li')!.getBoundingClientRect().top - node.querySelector('fieldset')!.getBoundingClientRect().top);
    await expect(course(many.course_id).getByRole('checkbox')).toHaveCount(20);
    await page.waitForTimeout(500);
    expect(await above()).toBeLessThan(12);
    const all = course(many.course_id).getByRole('button', { name: newPlanTexts.en.lectures.all, exact: true });
    const steps = await all.evaluate(async (button, id) => {
      const [box, first] = ['fieldset', 'fieldset li'].map((part) => document.querySelector(`[data-course="${id}"] ${part}`)!);
      const seen: number[] = [];
      (button as HTMLButtonElement).click();
      for (const start = performance.now(); performance.now() - start < 700; ) {
        await new Promise(requestAnimationFrame);
        seen.push(first.getBoundingClientRect().top - box.getBoundingClientRect().top);
      }
      return seen;
    }, one.course_id);
    await expect(course(one.course_id).getByText(like(newPlanTexts.en.lectures.full))).toBeVisible();
    expect(steps.at(-1)! - steps[0]).toBeGreaterThan(30);
    expect(Math.max(...steps.slice(1).map((at, i) => at - steps[i]))).toBeLessThan(25);
    expect(steps.every((at, i) => i === 0 || at >= steps[i - 1] - 0.5), 'never back').toBe(true);
  });
});
