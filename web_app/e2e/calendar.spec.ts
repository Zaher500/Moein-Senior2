import { expect, test, type Locator, type Page } from '@playwright/test';
import { addDays, addMonths, formatDay, monthOf } from '../src/shared/lib/days';
import { keep, KEPT, localToday, newPlanTexts, readyDraft, setupNewPlan, written } from './planSupport';
import { locales, type Lang } from './support';

// The calendar of the date fields, on "When will you study?".

test.use({ reducedMotion: 'no-preference' });
const today = localToday();
const start = addDays(today, 3);
const TIME = '/study-plans/new?step=2';
const calendarOf = (page: Page) => page.getByRole('dialog');
const day = (page: Page, date: string) => calendarOf(page).locator(`:not([inert] *)[data-day="${date}"]`);
const title = (page: Page) => calendarOf(page).locator('[aria-live]');
const turn = (page: Page, lang: Lang, to: 'nextMonth' | 'previousMonth' | 'nextYear') => calendarOf(page).getByRole('button', { name: locales[lang].common.calendar[to], exact: true });
const name = (lang: Lang, date: string) => formatDay(date, lang, 'month');

/** The plan starts in three days; the first exam is chosen, the second is not. */
async function openTime(page: Page, lang: Lang, change: object = {}) {
  const { t } = await setupNewPlan(page, lang);
  const draft = readyDraft(lang);
  await keep(page, KEPT.draft, { ...draft, start, courses: draft.courses.map((course, i) => (i ? { ...course, exam: '' } : course)), ...change });
  await page.goto(TIME);
  await expect(page.getByRole('heading', { name: t.time.title })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return { t, startField: page.getByLabel(t.time.start), exam: (i: number) => page.getByLabel(t.time.exam).nth(i) };
}
const settled = (page: Page) => page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== 'running'));

/** Whole in the window, nothing cut off, and big enough for a finger. */
async function expectGoodCalendar(page: Page) {
  await settled(page);
  const flaws = await calendarOf(page).evaluate((node) => {
    // Nothing of the page lies over it.
    const over = (x: number, y: number) => !node.contains(document.elementFromPoint(x, y));
    const found: string[] = [];
    const box = node.getBoundingClientRect();
    const root = document.documentElement;
    if (box.left < 0 || box.right > root.clientWidth + 1 || box.top < 0 || box.bottom > window.innerHeight + 1) found.push(`outside: ${JSON.stringify(box)}`);
    if (node.scrollHeight > node.clientHeight + 1) found.push(`it scrolls: ${node.scrollHeight} > ${node.clientHeight}`);
    if (root.scrollWidth > root.clientWidth) found.push('the page is wider than the screen');
    if (over(box.left + 20, box.top + 20) || over(box.right - 20, box.bottom - 20)) found.push('something lies over it');
    const small = innerWidth < 640 ? 43.5 : 39.5;
    for (const button of node.querySelectorAll<HTMLElement>('button')) {
      if (button.closest('[inert]') || button.closest('header')) continue;
      const { width, height } = button.getBoundingClientRect();
      if (width < small || height < 39.5) found.push(`small: ${button.textContent} ${width}x${height}`);
      if (button.scrollWidth > button.clientWidth + 1) found.push(`text runs out: ${button.textContent}`);
    }
    return found;
  });
  expect(flaws).toEqual([]);
}

/** Where the months are drawn at the start of the slide: positive is on the right. */
async function slideStart(page: Page, press: Locator) {
  const client = await page.context().newCDPSession(page);
  await client.send('Animation.enable');
  await client.send('Animation.setPlaybackRate', { playbackRate: 0.1 }); // still there when it is looked at
  await press.click();
  return calendarOf(page).evaluate((node) => {
    const slide = node.getAnimations({ subtree: true }).find((animation) => JSON.stringify((animation.effect as KeyframeEffect).getKeyframes()).includes('translateX'));
    return slide ? new DOMMatrix(String((slide.effect as KeyframeEffect).getKeyframes()[0].transform)).m41 : 0;
  });
}

async function touch(page: Page) {
  const client = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) => client.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  return async (from: [number, number], to: [number, number], hold = 0) => {
    await send('touchStart', ...from);
    for (let i = 1; i <= 10; i++) {
      await send('touchMove', from[0] + ((to[0] - from[0]) * i) / 10, from[1] + ((to[1] - from[1]) * i) / 10);
      await page.waitForTimeout(16);
    }
    if (hold) await page.waitForTimeout(hold);
    await send('touchEnd');
  };
}

for (const lang of ['ar', 'en'] as const) {
  for (const [width, height] of [[1440, 900], [375, 812], [320, 568]] as const) {
    const at = `${lang} ${width}px`;

    test(`${at}: choosing the start and an exam`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const { startField, exam } = await openTime(page, lang);
      await expect(startField).toContainText(written(lang, start));
      await startField.click();
      await expect(title(page)).toHaveText(name(lang, start));
      await expect(day(page, start)).toBeFocused();
      await expectGoodCalendar(page);
      await calendarOf(page).press('Escape');
      await expect(startField).toBeFocused();

      // No date yet: the month of the start. The days up to the start are not allowed, and it says why.
      await exam(1).click();
      await expect(title(page)).toHaveText(name(lang, addDays(start, 1)));
      const note = calendarOf(page).locator('p').last();
      await expect(note).toContainText(formatDay(start, lang, 'short'));
      if (monthOf(start) === monthOf(addDays(start, 1))) await expect(day(page, start)).toHaveAttribute('aria-disabled', 'true');
      await expectGoodCalendar(page);
      const chosen = addDays(start, 9);
      while (!(await day(page, chosen).count())) await turn(page, lang, 'nextMonth').click();
      await day(page, chosen).click();
      await expect(calendarOf(page)).toHaveCount(0);
      await expect(exam(1)).toContainText(written(lang, chosen));
      await expect(exam(1)).toBeFocused();
    });

    test(`${at}: as high in every month; the days of other months are dimmed and do nothing`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const { exam } = await openTime(page, lang);
      await exam(1).click();
      await settled(page);
      const box = (await calendarOf(page).boundingBox())!;
      let month = `${monthOf(addDays(start, 1))}-01`;
      const seen = new Set<number>();
      // Until there was a month of four, five and six weeks (2026 to 2027 has all of them).
      for (let i = 0; i < 14; i++) {
        month = addMonths(month, 1);
        await turn(page, lang, 'nextMonth').click();
        await expect(title(page)).toHaveText(name(lang, month));
        seen.add(await calendarOf(page).evaluate((node) => [...node.querySelectorAll('tr')].filter((row) => !row.closest('[inert]') && row.querySelector('[data-day]')).length));
        expect(await calendarOf(page).boundingBox()).toEqual(box);
      }
      expect([...seen].sort()).toEqual(expect.arrayContaining([5, 6]));
      const dimmed = calendarOf(page).locator(':not([inert] *) > td > span').last();
      const at = (await dimmed.boundingBox())!;
      await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
      await expect(calendarOf(page)).toBeVisible();
      await expect(title(page)).toHaveText(name(lang, month));
    });
  }

  test(`${lang}: "next" is where reading goes on, and the month comes from there`, async ({ page }) => {
    const { exam } = await openTime(page, lang);
    await exam(1).click();
    const [next, previous] = [turn(page, lang, 'nextMonth'), turn(page, lang, 'previousMonth')];
    const side = lang === 'ar' ? -1 : 1;
    expect(Math.sign((await next.boundingBox())!.x - (await previous.boundingBox())!.x)).toBe(side);
    expect(Math.sign(await slideStart(page, next))).toBe(side);
    await page.waitForTimeout(2400); // ten times as slow
    expect(Math.sign(await slideStart(page, previous))).toBe(-side);
    // Sunday is the first day of the week, on the side where reading begins.
    const heads = calendarOf(page).locator('th:not([inert] *)');
    await expect(heads.first()).toHaveAttribute('abbr', lang === 'ar' ? 'الأحد' : 'Sunday');
    expect(Math.sign((await heads.last().boundingBox())!.x - (await heads.first().boundingBox())!.x)).toBe(side);
  });

  test(`${lang}: with a finger: sideways to other months, down or outside to close`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    const { exam } = await openTime(page, lang);
    const drag = await touch(page);
    await exam(1).tap();
    await settled(page);
    const first = addDays(start, 1);
    const box = (await calendarOf(page).locator('table:not([inert] *)').boundingBox())!;
    const y = box.y + box.height / 2;
    const [left, right] = [box.x + 60, box.x + box.width - 60];
    const [ahead, back]: [[number, number], [number, number]][] = lang === 'ar' ? [[[left, y], [right, y]], [[right, y], [left, y]]] : [[[right, y], [left, y]], [[left, y], [right, y]]];
    await drag(...back); // there is nothing before the first month
    await expect(title(page)).toHaveText(name(lang, first));
    await drag(...ahead);
    await expect(title(page)).toHaveText(name(lang, addMonths(first, 1)));
    await drag(...ahead);
    await expect(title(page)).toHaveText(name(lang, addMonths(first, 2)));
    await drag(...back);
    await expect(title(page)).toHaveText(name(lang, addMonths(first, 1)));
    // A little and held: it goes back to its place, and no day is chosen.
    await drag([ahead[0][0], y], [ahead[0][0] + Math.sign(ahead[1][0] - ahead[0][0]) * 50, y], 250);
    await expect(title(page)).toHaveText(name(lang, addMonths(first, 1)));
    await expect(calendarOf(page)).toBeVisible();
    await settled(page);
    await drag([box.x + box.width / 2, y], [box.x + box.width / 2, y + 260]);
    await expect(calendarOf(page)).toHaveCount(0);
    await exam(1).tap();
    await settled(page);
    await page.touchscreen.tap(180, 60);
    await expect(calendarOf(page)).toHaveCount(0);
    await expect(exam(1)).toContainText(locales[lang].common.calendar.none);
    await context.close();
  });
}

test('an exam in a year and a half: five presses', async ({ page }) => {
  const { exam } = await openTime(page, 'en');
  await exam(1).click(); // 1
  await title(page).click(); // 2
  const far = addMonths(addDays(start, 1), 18);
  const years = Number(far.slice(0, 4)) - Number(start.slice(0, 4));
  for (let i = 0; i < years; i++) await turn(page, 'en', 'nextYear').click(); // 3, 4
  await calendarOf(page).getByRole('button', { name: name('en', far) }).click();
  await expect(title(page)).toHaveText(name('en', far));
  await expectGoodCalendar(page);
});

test('the popover is whole in the window, wherever its field is, and the page does not move', async ({ page }) => {
  for (const height of [900, 700, 560, 500]) {
    await page.setViewportSize({ width: 1024, height });
    const { exam, startField } = await openTime(page, 'en');
    for (const field of [startField, exam(0), exam(1)]) {
      await field.evaluate((node) => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
      const before = await page.evaluate(() => [scrollY, document.documentElement.scrollHeight]);
      await field.click();
      await expectGoodCalendar(page);
      expect(await page.evaluate(() => [scrollY, document.documentElement.scrollHeight])).toEqual(before);
      await page.keyboard.press('Escape');
      await expect(calendarOf(page)).toHaveCount(0);
    }
  }
});

test('with less motion the months do not slide', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { exam } = await openTime(page, 'en');
  await exam(1).click();
  expect(await slideStart(page, turn(page, 'en', 'nextMonth'))).toBe(0);
  await expect(title(page)).toHaveText(name('en', addMonths(addDays(start, 1), 1)));
});

test('the start moves behind an exam: said at that exam, and its calendar opens where one can be chosen', async ({ page }) => {
  const { t, startField, exam } = await openTime(page, 'en', { courses: readyDraft('en').courses });
  await startField.click();
  const late = addDays(today, 8);
  while (!(await day(page, late).count())) await turn(page, 'en', 'nextMonth').click();
  await day(page, late).click();
  await page.getByRole('button', { name: newPlanTexts.en.next, exact: true }).click();
  await expect(page.getByText(t.time.examProblems.early)).toHaveCount(1);
  await expect(exam(1)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(day(page, addDays(late, 1))).toBeFocused();
});
