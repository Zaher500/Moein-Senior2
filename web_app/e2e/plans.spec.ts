import { expect, test, type Page } from '@playwright/test';
import { makePlan, planId, samplePlan, shiftDay } from '../src/test/planServer';
import { localToday, planTexts, setupPlans } from './planSupport';
import { expectTruncatedTextFits, lecturePageLectures, mockCourses, mockLectures, sampleCourses } from './support';

// Study plans: the list with the current plan, the page of a plan, and marking tasks.

const PLAN = `/study-plans/${planId(3)}`;
const samples = (lang: 'ar' | 'en', today = localToday()) => [samplePlan(lang, today, 3), ...[2, 1].map((n) => makePlan({ n, today, start: -40 * n, courses: [[lang === 'ar' ? 'شبكات الحاسب' : 'Computer Networks', -30]], tasks: [{ day: -35, status: n === 1 ? 'completed' : 'pending' }] }))];
const circles = (page: Page) => page.locator('[data-task] > button');
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

/** Facts whose dot can be seen though they start a line, and dots written as text (they could end one). */
const dotsAtLineEnds = (page: Page) =>
  page.evaluate(() => {
    const rtl = document.documentElement.dir === 'rtl';
    const start = (node: Element) => (rtl ? -node.getBoundingClientRect().right : node.getBoundingClientRect().left);
    const seen = [...document.querySelectorAll('main [data-fact]')].filter((fact) => {
      const [before, clip] = [fact.previousElementSibling, fact.parentElement!.parentElement!];
      const first = !before || before.getBoundingClientRect().bottom <= fact.getBoundingClientRect().top + 1;
      return first && (start(fact) > start(clip) - 15 || getComputedStyle(clip).overflowX !== 'clip');
    });
    return [...seen.map((fact) => fact.textContent), ...(document.querySelector('main')!.innerText.match(/.*·.*/g) ?? [])];
  });

for (const lang of ['ar', 'en'] as const) {
  for (const [width, height] of [[1440, 900], [375, 812], [320, 568]]) {
    test(`${lang}, ${width}px: both pages stay inside the screen, and nothing moves while they load`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const { api, t } = await setupPlans(page, lang, samples(lang));
      await page.addInitScript(() => {
        const shifts: string[] = [];
        Object.assign(window, { shifts });
        type Shift = { value: number; sources: Array<{ node: Element | null; previousRect: DOMRect; currentRect: DOMRect }> };
        const say = ({ value, sources }: Shift) => `${value.toFixed(3)} ${sources.map(({ node, previousRect: a, currentRect: b }) => `${node?.textContent?.slice(0, 30)} ${a.y}+${a.height} > ${b.y}+${b.height}`).join('; ')}`;
        new PerformanceObserver((list) => shifts.push(...(list.getEntries() as unknown as Shift[]).filter(({ value }) => value > 0.01).map(say))).observe({ type: 'layout-shift', buffered: true });
      });
      for (const path of ['/study-plans', PLAN]) {
        await page.goto(path);
        await expect(circles(page).first()).toBeVisible();
        if (path === PLAN) await page.getByRole('button', { name: t.past.title }).click();
        else await expect(page.locator('[data-plan-link]')).toHaveCount(3);
        expect(await fits(page)).toBe(true);
        await expectTruncatedTextFits(page, 0);
        // Text beside the circle never runs under it or under the menu, whichever way it is read.
        const crossed = await page.locator('[data-task]').evaluateAll((rows) =>
          rows.filter((row) => {
            const [button, text, menu] = [...row.children].map((child) => child.getBoundingClientRect());
            const overlap = (a: DOMRect, b: DOMRect) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1;
            return overlap(button, text) || overlap(text, menu) || row.scrollWidth > row.clientWidth;
          }).length,
        );
        expect(crossed).toBe(0);
        const small = await circles(page).evaluateAll((all) => all.filter((node) => Math.min(node.clientWidth, node.clientHeight) < 44).length);
        expect(small).toBe(0);
        expect(await dotsAtLineEnds(page)).toEqual([]);
        if (path === '/study-plans') expect(await page.evaluate(() => (window as unknown as { shifts: string[] }).shifts)).toEqual([]);
      }
      expect(api.unhandled).toEqual([]);
    });
  }

  test(`${lang}, 375 x 812: the first task to do is on the first screen; one line above opens the progress and the exams`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const { t } = await setupPlans(page, lang, samples(lang));
    await page.goto(PLAN);
    const open = page.locator('[data-task]', { has: page.locator('> button[aria-pressed=false]') }).first();
    await expect(open).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    const overview = page.getByRole('region', { name: t.progress.title });
    expect((await overview.boundingBox())!.height).toBeLessThan(64);
    await expect(overview.locator('[data-course]').first()).toBeHidden();
    await expect(overview.getByRole('button')).toContainText('25%');
    await overview.getByRole('button').click();
    await expect(overview.locator('[data-course]')).toHaveCount(2);
    await expect(overview.locator('[data-course]').first()).toBeVisible();
    await expect(overview.getByRole('button')).toHaveAttribute('aria-expanded', 'true');
    await overview.getByRole('button').click();
    await expect(overview.locator('[data-course]').first()).toBeHidden();
  });

  test(`${lang}, desktop: the days, and beside them the progress and the exams, which stay in view`, async ({ page }) => {
    const { t } = await setupPlans(page, lang, samples(lang));
    await page.goto(PLAN);
    const overview = page.getByRole('region', { name: t.progress.title });
    await expect(overview.getByRole('button')).toHaveCount(0);
    await expect(overview.locator('[data-course]').first()).toBeVisible();
    const [side, main] = [(await overview.boundingBox())!, (await page.locator('section', { has: page.getByRole('heading', { name: t.today.title, exact: true }) }).boundingBox())!];
    expect(side.y).toBe(main.y);
    expect(lang === 'ar' ? main.x - (side.x + side.width) : side.x - (main.x + main.width)).toBe(24);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(overview.locator('[data-course]').last()).toBeInViewport({ ratio: 1 });
  });

  test(`${lang}, phone: a lecture opens from its task, and Back returns to the same place`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const { api, t } = await setupPlans(page, lang, samples(lang));
    const courses = mockCourses(api, sampleCourses(lang));
    mockLectures(api, courses, lecturePageLectures(lang, sampleCourses(lang)[0].course_id, Buffer.alloc(0)));
    for (const path of [PLAN, '/study-plans']) {
      await page.goto(path);
      if (path === PLAN) await page.getByRole('button', { name: t.past.title }).click();
      const link = page.locator('[data-task] a').last();
      await link.scrollIntoViewIfNeeded();
      await page.evaluate(() => window.scrollBy(0, 40));
      // A finger's 44 px, and none of it over the circle.
      const area = await link.evaluate((node) => {
        const [box, after] = [node.getBoundingClientRect(), getComputedStyle(node, '::after')];
        const circle = node.closest('li')!.querySelector('button')!.getBoundingClientRect();
        return { height: parseFloat(after.height), apart: box.right <= circle.left || box.left >= circle.right };
      });
      expect(area.height).toBeGreaterThanOrEqual(44);
      expect(area.apart).toBe(true);
      const before = await page.evaluate(() => Math.round(window.scrollY));
      expect(before).toBeGreaterThan(0);
      await link.click();
      await expect(page).toHaveURL(/\/courses\/.*\/lectures\//);
      await expect(page.locator('main h2').first()).toBeVisible();
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      await page.goBack();
      await expect(link).toBeVisible();
      if (path === PLAN) await expect(page.getByRole('button', { name: t.past.title })).toHaveAttribute('aria-expanded', 'true');
      expect(await page.evaluate(() => Math.round(window.scrollY))).toBe(before);
    }
    // Opened from the menu it starts at the top, as ever.
    await page.goto(PLAN);
    await page.evaluate(() => window.scrollTo(0, 300));
    await page.getByRole('link', { name: t.back }).click();
    await expect(page.getByRole('link', { name: t.open })).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });

  test(`${lang}: a topic in the other language keeps its own direction, on the side of the page`, async ({ page }) => {
    await setupPlans(page, lang, samples(lang));
    await page.goto(PLAN);
    const other = page.locator('[data-task] p[dir]', { hasText: lang === 'ar' ? 'Functional and' : 'أنواع المتطلبات' }).first();
    await expect(other).toBeVisible();
    const look = await other.evaluate((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const [text, box] = [range.getBoundingClientRect(), node.getBoundingClientRect()];
      return { direction: getComputedStyle(node).direction, start: text.left - box.left, end: box.right - text.right };
    });
    expect(look.direction).toBe(lang === 'ar' ? 'ltr' : 'rtl');
    expect(lang === 'ar' ? look.end : look.start).toBeLessThan(2);
  });
}

test('done, undone, and quick taps on several tasks: nothing in the list moves', async ({ page }) => {
  const { control, t } = await setupPlans(page, 'en', samples('en'));
  control.saveMs = 400;
  await page.goto(PLAN);
  const places = () => page.locator('[data-task], [data-day], main h2').evaluateAll((all) => all.map((node) => Math.round(node.getBoundingClientRect().top)));
  await expect(circles(page).nth(2)).toBeVisible();
  await page.evaluate(() => document.fonts.ready); // its headings are half a pixel higher than the fallback's
  const before = await places();
  for (const i of [1, 2]) await circles(page).nth(i).click();
  for (const i of [1, 2]) {
    await expect(circles(page).nth(i)).toHaveAttribute('aria-busy', 'true');
    await expect(circles(page).nth(i)).toHaveAttribute('aria-pressed', 'false');
  }
  expect(await places()).toEqual(before);
  for (const i of [1, 2]) await expect(circles(page).nth(i)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(t.today.count.replace('{{done}}', '3').replace('{{total}}', '3'))).toBeVisible();
  expect(await places()).toEqual(before);
  await circles(page).nth(1).click();
  await expect(circles(page).nth(1)).toHaveAttribute('aria-pressed', 'false');
  expect(control.server.state.marks.map(([, status]) => status)).toEqual(['completed', 'completed', 'pending']);
});

test('the confirmed mark never shows the old state for a moment', async ({ page }) => {
  const { control } = await setupPlans(page, 'en', samples('en'));
  control.saveMs = 300;
  await page.goto(PLAN);
  await expect(circles(page).nth(1)).toBeVisible();
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    const button = document.querySelectorAll('[data-task] > button')[1];
    const look = () => {
      const now = button.getAttribute('aria-busy') ? 'saving' : button.getAttribute('aria-pressed') === 'true' ? 'done' : 'open';
      if (seen.at(-1) !== now) seen.push(now);
    };
    look();
    new MutationObserver(look).observe(button, { attributes: true, childList: true, subtree: true });
  });
  await circles(page).nth(1).click();
  await expect(circles(page).nth(1)).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual(['open', 'saving', 'done']);
});

test('phone: while the progress opens, the card is as high as what it shows', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 375, height: 812 });
  const { t } = await setupPlans(page, 'ar', samples('ar'));
  await page.goto(PLAN);
  const overview = page.getByRole('region', { name: t.progress.title });
  await expect(overview).toBeVisible();
  const half = await overview.evaluate(async (card) => {
    card.querySelector('button')!.click();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    for (const animation of card.getAnimations({ subtree: true })) {
      animation.pause();
      animation.currentTime = 80;
    }
    const clip = card.querySelector('[data-course]')!.closest('.overflow-hidden')!;
    return { height: clip.clientHeight, whole: clip.scrollHeight, empty: card.getBoundingClientRect().bottom - clip.getBoundingClientRect().bottom };
  });
  expect(half.height).toBeGreaterThan(20);
  expect(half.height).toBeLessThan(half.whole - 20);
  expect(half.empty).toBeLessThan(2);
});

test('the mark grows from the ring: no frame is empty, from the tap to the check', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const { control } = await setupPlans(page, 'en', samples('en'));
  control.saveMs = 300;
  await page.goto(PLAN);
  await expect(circles(page).nth(1)).toBeVisible();
  await page.evaluate(() => {
    const empty: string[] = [];
    Object.assign(window, { empty });
    const button = document.querySelectorAll('[data-task] > button')[1];
    const look = () => {
      const ring = [...button.querySelectorAll('span')].some((node) => {
        const style = getComputedStyle(node);
        return parseFloat(style.borderTopWidth) === 2 && Number(style.opacity) === 1 && node.offsetWidth === 24 && style.scale === 'none';
      });
      if (!ring) empty.push(button.innerHTML);
      requestAnimationFrame(look);
    };
    look();
  });
  await circles(page).nth(1).click();
  await expect(circles(page).nth(1).locator('.check-grow')).toHaveCount(1);
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (window as unknown as { empty: string[] }).empty)).toEqual([]);
});

test('an undo that fails: the mark is back as it was, without the little jump of a new one', async ({ page }) => {
  const { control } = await setupPlans(page, 'en', samples('en'));
  control.failSaves = true;
  await page.goto(PLAN);
  await circles(page).first().click();
  await expect(page.locator('[data-toast]')).toBeVisible();
  await expect(circles(page).first()).toHaveAttribute('aria-pressed', 'true');
  await expect(circles(page).first().locator('.check-grow')).toHaveCount(0);
  control.failSaves = false;
  await circles(page).nth(1).click();
  await expect(circles(page).nth(1).locator('.check-grow')).toHaveCount(1);
});

test('phone: choosing "missed" does not scroll the page, and no fact is broken over two lines', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await setupPlans(page, 'ar', samples('ar'));
  await page.goto(PLAN);
  await page.locator('[data-task] [aria-haspopup]').nth(1).click();
  await expect(page.getByRole('menu')).toBeVisible();
  const scrolled = () => page.evaluate(() => Math.round(window.scrollY));
  const before = await scrolled();
  // Not Playwright's click: it may scroll by itself.
  await page.getByRole('menuitem').evaluate((node) => (node as HTMLElement).click());
  await expect(page.locator('[data-task]').nth(1)).toContainText(planTexts.ar.task.missed);
  expect(await scrolled()).toBe(before);
  const broken = await page.locator('[data-task] [data-fact]').evaluateAll((all) => all.filter((node) => (node as HTMLElement).offsetHeight > 26).map((node) => node.textContent));
  expect(broken).toEqual([]);
});

test('without a connection: the task goes back, a message says so, and it is saved when tried again', async ({ page, context }) => {
  const { control, t } = await setupPlans(page, 'ar', samples('ar'));
  await page.goto(PLAN);
  await expect(circles(page).nth(1)).toBeVisible();
  await page.route('**/api/study-plans/**', (route) => route.abort('internetdisconnected'));
  await context.setOffline(true);
  await circles(page).nth(1).click();
  await expect(page.locator('[data-toast]')).toContainText(t.task.notSaved_one);
  await expect(circles(page).nth(1)).toHaveAttribute('aria-pressed', 'false');
  await context.setOffline(false);
  await page.unroute('**/api/study-plans/**');
  await page.locator('[data-toast]').getByRole('button').first().click();
  await expect(circles(page).nth(1)).toHaveAttribute('aria-pressed', 'true');
  expect(control.server.state.marks).toHaveLength(1);
});

test('the progress bar glides to its new place; with less motion it is there at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await setupPlans(page, 'en', samples('en'));
  await page.goto(PLAN);
  const bar = page.locator('main [role=progressbar] > div').last();
  await expect(bar).toBeVisible();
  const seconds = () => bar.evaluate((node) => parseFloat(getComputedStyle(node).transitionDuration));
  expect(await seconds()).toBeCloseTo(0.44);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await seconds()).toBeLessThan(0.001);
});

test('keyboard: Space marks a task and the focus stays on it', async ({ page }) => {
  await setupPlans(page, 'en', samples('en'));
  await page.goto('/study-plans');
  await circles(page).nth(1).focus();
  await page.keyboard.press('Space');
  await expect(circles(page).nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(circles(page).nth(1)).toBeFocused();
});

for (const [timezoneId, now, today] of [
  ['Pacific/Kiritimati', '2026-12-29T10:30:00Z', '2026-12-30'],
  ['America/Los_Angeles', '2026-12-30T02:30:00Z', '2026-12-29'],
] as const) {
  test.describe(timezoneId, () => {
    test.use({ timezoneId });
    test('today is the day of the device, and every date is the one in the plan', async ({ page }) => {
      await page.clock.setFixedTime(new Date(now));
      const { t } = await setupPlans(page, 'en', [makePlan({ n: 3, today, courses: [['Databases', 4]], tasks: [{ day: -1, topic: 'Before' }, { day: 0, topic: 'Now' }, { day: 1, topic: 'After' }] })]);
      await page.goto(PLAN);
      const section = page.locator('section', { has: page.getByRole('heading', { name: t.today.title, exact: true }) });
      await expect(section).toContainText('Now');
      await expect(section).toContainText(`${Number(today.slice(-2))} December`);
      await expect(page.locator(`[data-day="${shiftDay(today, 1)}"]`)).toContainText(/Tomorrow.*After/);
      await expect(page.locator('[data-course]')).toContainText('in 4 days');
    });
  });
}
