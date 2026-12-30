import { expect, test, type Page } from '@playwright/test';
import { quizId } from '../src/test/quizServer';
import { begin, mockQuizzes, quizTexts, quizUrl, sampleQuiz } from './quizSupport';
import { lectureUrl, locales, makeToken, mockApi, mockCourses, mockLectures, prepare, sampleCourses, sampleLectures, sampleSummary, type Lang } from './support';

// Windows on phones are sheets: pulled down, a tap outside, Back and X close them, what was chosen is kept,
// and nothing that runs is stopped. The touches are real touch events (DevTools), not mouse events.

const PHONE = { width: 375, height: 667 };
test.use({ hasTouch: true, viewport: PHONE });

async function setup(page: Page, lang: Lang, theme: 'light' | 'dark' = 'light') {
  const api = await mockApi(page);
  await prepare(page, { lang, theme, token: makeToken('sara') });
  const courses = mockCourses(api, sampleCourses(lang));
  const course = courses.courses[0];
  const lectures = sampleLectures(lang, course.course_id).map((l) => ({ ...l, summary_status: 'READY' as const, summary: sampleSummary(lang), file: { ext: 'docx' as const, body: Buffer.from('x') } }));
  mockLectures(api, courses, lectures);
  const control = mockQuizzes(api, [{ ...sampleQuiz(lang, 1), lecture_id: lectures[0].lecture_id, course_id: course.course_id }]);
  return { api, control, quiz: control.quiz.state.quizzes[0], course, lectures, t: quizTexts[lang], m: locales[lang] };
}

/**
 * One finger, from a point, by so many pixels down, then let go. `pace`: ms between moves. `flick`: the touches
 * carry times 10 ms apart, so a busy machine cannot turn a quick finger into a slow one.
 */
async function drag(page: Page, from: { x: number; y: number }, down: number, { pace = 16, steps = 12, letGo = true, flick = false } = {}) {
  const client = await page.context().newCDPSession(page);
  let at = Date.now() / 1000;
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) => client.send('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x: from.x, y }], ...(flick && { timestamp: (at += 0.01) }) });
  await touch('touchStart', from.y);
  for (let i = 1; i <= steps; i++) {
    await touch('touchMove', from.y + (down * i) / steps);
    await page.waitForTimeout(pace);
  }
  if (letGo) await touch('touchEnd');
  return () => touch('touchEnd');
}
const sheet = (page: Page) => page.locator('dialog');
const topOf = (page: Page) => sheet(page).evaluate((node) => Math.round(node.getBoundingClientRect().top));
/** It has risen into place. */
async function risen(page: Page) {
  await expect(sheet(page)).toBeVisible();
  await sheet(page).evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)));
  const box = (await sheet(page).boundingBox())!;
  expect(Math.round(box.y + box.height)).toBe(PHONE.height); // at the bottom of the screen
  return { x: box.x + box.width / 2, y: box.y + 30 };
}

for (const lang of ['ar', 'en'] as const) {
  test(`${lang}: the course form follows the finger, goes back from a short pull, and every way to close keeps what was typed`, async ({ page }) => {
    const s = await setup(page, lang, lang === 'ar' ? 'dark' : 'light');
    await page.goto('/courses');
    const open = () => page.getByRole('button', { name: s.m.courses.add, exact: true }).first().tap();
    await open();
    const name = page.getByLabel(s.m.courses.form.name);
    await name.fill('Compilers');
    let at = await risen(page);
    const top = await topOf(page);

    // Held 60 px down: it is there. Let go slowly: back.
    const letGo = await drag(page, at, 60, { letGo: false });
    expect(await topOf(page)).toBeGreaterThan(top + 30);
    await page.waitForTimeout(150);
    await letGo();
    await expect.poll(() => topOf(page)).toBe(top);

    const ways: Array<() => Promise<unknown>> = [
      () => drag(page, at, 200),
      () => drag(page, at, 90, { pace: 0, steps: 3, flick: true }), // a flick
      () => page.touchscreen.tap(PHONE.width / 2, 20),
      () => page.goBack(),
      () => page.keyboard.press('Escape'),
      () => sheet(page).getByRole('button', { name: s.m.common.close }).tap(),
    ];
    for (const [i, close] of ways.entries()) {
      await close();
      await expect(sheet(page), `way ${i + 1}`).toHaveCount(0);
      await expect(page).toHaveURL(/\/courses$/);
      await open();
      await expect(name).toHaveValue('Compilers');
      at = await risen(page);
    }
    // "Cancel" means it: nothing is kept.
    await sheet(page).getByRole('button', { name: s.m.common.cancel }).tap();
    await open();
    await expect(name).toHaveValue('');
    expect(s.api.unhandled).toEqual([]);
  });
}

test('Back closes the sheet and the page stays where it was; the next Back leaves the page', async ({ page }) => {
  const s = await setup(page, 'ar');
  await page.goto('/courses');
  await page.getByRole('link', { name: s.course.course_name }).first().click();
  await expect(page.locator('#lectures-title')).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 120));
  await page.waitForTimeout(600); // the browser notes the place
  const place = await page.evaluate(() => scrollY);
  await page.getByRole('button', { name: s.m.lectures.upload.action }).last().tap();
  await risen(page);
  await page.goBack();
  await expect(sheet(page)).toHaveCount(0);
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(new RegExp(`/courses/${s.course.course_id}$`));
  expect(await page.evaluate(() => scrollY)).toBe(place);
  await page.goBack();
  await expect(page).toHaveURL(/\/courses$/);
});

test('pulling down inside scrolled content scrolls it back first, and only then closes', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 480 });
  const s = await setup(page, 'en');
  await page.goto(lectureUrl(s.lectures[0]));
  await page.getByRole('button', { name: s.m.lecture.quiz.action }).tap();
  await expect(sheet(page)).toBeVisible();
  await sheet(page).evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)));
  await sheet(page).evaluate((node) => node.scrollTo(0, 60));
  const scrolled = () => sheet(page).evaluate((node) => node.scrollTop);
  expect(await scrolled()).toBeGreaterThan(30);
  const top = await topOf(page);
  const box = (await sheet(page).boundingBox())!;
  await drag(page, { x: 180, y: box.y + 120 }, 200, { pace: 25 });
  await expect.poll(scrolled).toBe(0);
  expect(await topOf(page)).toBe(top);
  await expect(sheet(page)).toBeVisible();
  await page.waitForTimeout(300);
  await drag(page, { x: 180, y: box.y + 120 }, 200);
  await expect(sheet(page)).toHaveCount(0);
});

test('a confirmation that is pulled down, tapped away or left with Back means "no"', async ({ page }) => {
  const s = await setup(page, 'ar');
  await page.goto('/quizzes');
  for (const close of [async () => drag(page, await risen(page), 220), () => page.touchscreen.tap(180, 20), () => page.goBack()]) {
    await page.getByRole('button', { name: s.m.common.optionsFor.replace('{{name}}', s.quiz.title) }).tap();
    await page.getByRole('menuitem', { name: s.m.common.delete }).tap();
    await risen(page);
    await close();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect(page.locator('[data-toast]')).toHaveCount(0);
    await expect(page.locator('[data-quiz-link]')).toHaveCount(1);
  }
  await expect(page).toHaveURL(/\/quizzes$/);
});

test('while it saves the sheet only gives a little; Back and a tap outside do nothing, and it is sent once', async ({ page }) => {
  const s = await setup(page, 'en');
  let posts = 0;
  let answer = () => {};
  await page.route('**/api/courses/**', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    posts += 1;
    await new Promise<void>((resolve) => (answer = resolve));
    await route.fallback();
  });
  await page.goto('/courses');
  await page.getByRole('button', { name: s.m.courses.add, exact: true }).first().tap();
  await page.getByLabel(s.m.courses.form.name).fill('Compilers');
  await page.getByRole('button', { name: s.m.courses.form.createSubmit }).tap();
  const at = await risen(page);
  const top = await topOf(page);
  const letGo = await drag(page, at, 240, { letGo: false });
  expect((await topOf(page)) - top).toBeLessThanOrEqual(24);
  await letGo();
  await page.touchscreen.tap(180, 20);
  await page.goBack();
  await expect.poll(() => topOf(page)).toBe(top);
  await expect(page).toHaveURL(/\/courses$/);
  answer();
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByText('Compilers').first()).toBeVisible();
  expect(posts).toBe(1);
});

test('pulled down while the quiz is being created: it goes on, is sent once, and the choices were kept', async ({ page }) => {
  const s = await setup(page, 'ar');
  s.control.createDelayMs = 4000; // still on its way when the sheet is pulled down, also on a busy machine
  await page.goto(lectureUrl(s.lectures[0]));
  const open = () => page.getByRole('button', { name: s.m.lecture.quiz.action }).tap();
  await open();
  await sheet(page).getByText('20', { exact: true }).tap();
  await drag(page, await risen(page), 220);
  await expect(sheet(page)).toHaveCount(0);
  await open();
  await expect(sheet(page).getByRole('radio', { name: '20' })).toBeChecked();
  await sheet(page).getByRole('button', { name: s.t.create.submit }).tap();
  await drag(page, await risen(page), 220);
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.locator('[data-toast]')).toContainText(s.t.create.started, { timeout: 10_000 });
  expect(s.control.quiz.state.created).toEqual([['existing', expect.objectContaining({ num_questions: 20 })]]);
});

test('the list of questions closes with Back, and the question stays', async ({ page }) => {
  const s = await setup(page, 'ar');
  await page.goto(quizUrl(s.quiz));
  await begin(page, 'ar');
  await page.getByRole('button', { name: new RegExp(s.t.list.title) }).tap();
  await risen(page);
  await page.goBack();
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByRole('radiogroup')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(quizId(1)));
});

test('with a mouse in a narrow window: pulled down by its title', async ({ page }) => {
  const s = await setup(page, 'en');
  await page.goto('/courses');
  await page.getByRole('button', { name: s.m.courses.add, exact: true }).first().click();
  const at = await risen(page);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x, at.y + 220, { steps: 10 });
  await page.mouse.up();
  await expect(sheet(page)).toHaveCount(0);
});

test.describe('on a desktop', () => {
  test.use({ hasTouch: false, viewport: { width: 1440, height: 900 } });
  test('a click outside closes and keeps what was typed; a text selected out of the window does not close it', async ({ page }) => {
    const s = await setup(page, 'en');
    await page.goto('/courses');
    const open = () => page.getByRole('button', { name: s.m.courses.add, exact: true }).first().click();
    await open();
    const name = page.getByLabel(s.m.courses.form.name);
    await name.fill('Compilers');
    const box = (await name.boundingBox())!;
    await page.mouse.move(box.x + 60, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(100, box.y + 10, { steps: 4 });
    await page.mouse.up();
    await expect(sheet(page)).toBeVisible();
    await page.mouse.click(100, 500);
    await expect(sheet(page)).toHaveCount(0);
    await open();
    await expect(name).toHaveValue('Compilers');
    await page.goBack();
    await expect(sheet(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/courses$/);
  });
});
