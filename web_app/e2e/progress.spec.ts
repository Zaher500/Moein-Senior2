import { expect, test, type Page } from '@playwright/test';
import { fillProgress, mockQuizzes, progressTexts, quizTexts, resultUrl } from './quizSupport';
import { fulfillJson, locales, makeToken, mockApi, mockCourses, mockLectures, prepare, sampleCourses, sampleLectures, sampleSummary, type Lang } from './support';

// What the finished quizzes say: three numbers, what to review, the scores over time, and by lecture.

async function setup(page: Page, lang: Lang, theme: 'light' | 'dark' = 'light') {
  const api = await mockApi(page);
  await prepare(page, { lang, theme, token: makeToken('sara') });
  const courses = mockCourses(api, sampleCourses(lang));
  const course = courses.courses[0];
  const lectures = sampleLectures(lang, course.course_id).map((l, i) => ({ ...l, summary_status: 'READY' as const, summary: sampleSummary(lang), file: { ext: i === 2 ? ('doc' as const) : ('docx' as const), body: Buffer.from('x') } }));
  mockLectures(api, courses, lectures);
  const control = mockQuizzes(api, []);
  const done = fillProgress(control, lang, lectures[0]);
  return { api, control, state: control.quiz.state, done, course, lectures, t: progressTexts[lang], q: quizTexts[lang], m: locales[lang] };
}
type Setup = Awaited<ReturnType<typeof setup>>;
const section = (page: Page, title: string) => page.getByRole('region', { name: title });
const numbers = (page: Page, s: Setup) => section(page, s.t.numbers.title).locator('dd:first-of-type');
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

for (const lang of ['ar', 'en'] as const) {
  for (const [width, height] of [[1530, 650], [375, 667], [320, 568]]) {
    test(`${lang}, ${width}px: in order, inside the screen, nothing moves when a part arrives`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const s = await setup(page, lang);
      await page.addInitScript(() => {
        const list: number[] = [];
        Object.assign(window, { shifts: list });
        new PerformanceObserver((entries) => entries.getEntries().forEach((entry) => list.push((entry as unknown as { value: number }).value))).observe({ type: 'layout-shift', buffered: true });
      });
      await page.goto('/progress');
      await expect(page.locator('[data-point]')).toHaveCount(6);
      await expect(section(page, s.t.topics.title).getByRole('listitem')).toHaveCount(2);
      await expect(section(page, s.t.lectures.title).getByRole('listitem')).toHaveCount(2);
      await expect(page.locator('main h2')).toHaveText([s.t.topics.title, s.t.scores.title, s.t.lectures.title]);
      await expect(numbers(page, s)).toHaveText(['63%', '6', '80%']);
      expect(await fits(page)).toBe(true);
      const bars = await section(page, s.t.lectures.title).locator('[role=progressbar]').evaluateAll((all) => all.map((bar) => bar.getBoundingClientRect().height));
      expect(bars).toEqual([6, 6]);
      // Nothing is cut off or on its neighbour in the row of three.
      const boxes = await numbers(page, s).evaluateAll((all) => all.map((node) => ({ over: node.scrollWidth > node.clientWidth + 1 })));
      expect(boxes.map((box) => box.over)).toEqual([false, false, false]);
      const shift = await page.evaluate(() => (window as unknown as { shifts: number[] }).shifts.reduce((sum, value) => sum + value, 0));
      expect(shift).toBeLessThan(0.05);
      // Time goes the way the language is read.
      const at = await page.locator('[data-point]').evaluateAll((all) => all.map((node) => node.getBoundingClientRect().left));
      expect(at[0] < at[5]).toBe(lang === 'en');
      // The drawn line goes through the points.
      const ends = await page.locator('polyline').evaluate((node) => {
        const [box, first] = [(node as SVGPolylineElement).getBoundingClientRect(), document.querySelector('[data-point]')!.getBoundingClientRect()];
        return { left: box.left, right: box.right, first: first.left + first.width / 2 };
      });
      expect(Math.abs((lang === 'ar' ? ends.right : ends.left) - ends.first)).toBeLessThan(3);
      expect(s.api.unhandled).toEqual([]);
    });
  }
}

test.describe('with a finger', () => {
  test.use({ hasTouch: true, viewport: { width: 375, height: 667 } });
  for (const lang of ['ar', 'en'] as const) {
    test(`${lang}: touching a point shows its quiz and its score, and opens its result; nothing moves`, async ({ page }) => {
      const s = await setup(page, lang, lang === 'ar' ? 'dark' : 'light');
      await page.goto('/progress');
      const scores = section(page, s.t.scores.title);
      const point = page.locator('[data-point]').nth(4);
      await point.scrollIntoViewIfNeeded();
      const height = await scores.evaluate((node) => node.clientHeight);
      const box = (await point.boundingBox())!;
      // A little beside it: a finger is not exact.
      await page.touchscreen.tap(box.x + box.width / 2 + 9, box.y + 40);
      await expect(scores.locator('p').filter({ hasText: s.done[4].quiz.title })).toBeVisible();
      await expect(scores.getByRole('slider')).toHaveValue('4');
      expect(await scores.evaluate((node) => node.clientHeight)).toBe(height);
      await scores.getByRole('link').tap();
      await expect(page).toHaveURL(resultUrl(s.done[4].quiz, s.done[4].attempt));
      await page.getByRole('link', { name: s.q.result.progress }).tap();
      await expect(page).toHaveURL('/progress');
    });
  }

  test('ar: an older service: "quiz me on it" asks for the lecture, fills in the topic, and keeps the choices when it is closed', async ({ page }) => {
    const s = await setup(page, 'ar');
    s.state.topicLectures = false;
    await page.goto('/progress');
    const topic = s.done[0].quiz.questions[1].topic!;
    const test = page.getByRole('button', { name: s.t.topics.testLabel.replace('{{topic}}', topic) });
    await test.tap();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText(s.q.new.topicFrom)).toBeVisible();
    // A quiz from a file is among the results, so the lecture is not certain: any that a quiz can be made from.
    await expect(dialog.getByRole('listitem')).toHaveCount(4);
    await dialog.getByRole('button', { name: s.lectures[1].lecture_name }).tap();
    await expect(dialog.getByText(topic, { exact: true })).toBeVisible();
    await expect(dialog.getByText(s.q.create.whole, { exact: true })).toHaveCount(0);
    await dialog.getByText('20', { exact: true }).tap();
    await page.goBack(); // Back closes it
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL('/progress');
    await test.tap();
    await expect(dialog.getByText(s.lectures[1].lecture_name)).toBeVisible();
    await expect(dialog.getByRole('radio', { name: '20' })).toBeChecked();
    await dialog.getByRole('button', { name: s.q.create.submit }).tap();
    await expect(page).toHaveURL(/\/quizzes\/[0-9a-f-]+$/);
    expect(s.state.created).toEqual([['scope', expect.objectContaining({ lecture_id: s.lectures[1].lecture_id, scope: topic, num_questions: 20 })]]);
  });
});

for (const lang of ['ar', 'en'] as const) {
  for (const width of [1440, 375]) {
    test(`${lang}, ${width}px: a topic from one lecture names it and asks nothing; from several the most wrong is chosen and can be changed`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      const s = await setup(page, lang);
      const [one, two] = s.lectures;
      const topic = s.done[0].quiz.questions[1].topic!;
      let lectures = [{ lecture_id: two.lecture_id, total_questions: 3, incorrect_answers: 2 }];
      await page.route('**/api/quiz/review-topics/', async (route) => {
        const topics = [{ topic, scope_type: 'course', scope_id: s.course.course_id, incorrect_answers: 3, unanswered_questions: 0, evaluated_questions: 6, priority: 'MEDIUM', lectures }];
        await fulfillJson(route, 200, { success: true, message: 'ok', data: { topic_performance: topics } });
      });
      await page.goto('/progress');
      const row = section(page, s.t.topics.title).getByRole('listitem');
      const test = row.getByRole('button', { name: s.t.topics.testLabel.replace('{{topic}}', topic) });
      await expect(row.getByText(`${two.lecture_name} · ${s.course.course_name}`)).toBeVisible();
      await test.click();
      const dialog = page.getByRole('dialog');
      const change = dialog.getByRole('button', { name: s.q.create.otherLectureLabel });
      await expect(dialog.getByText(topic, { exact: true })).toBeVisible();
      await expect(dialog.getByText(two.lecture_name)).toBeVisible();
      await expect(dialog.getByRole('radio')).toHaveCount(7); // how many, and which kind
      await expect(change).toHaveCount(0);
      await page.keyboard.press('Escape');
      lectures = [...lectures, { lecture_id: one.lecture_id, total_questions: 3, incorrect_answers: 1 }];
      await page.reload();
      await expect(row.getByText(s.course.course_name, { exact: true })).toBeVisible();
      await test.click();
      await expect(dialog.getByText(two.lecture_name)).toBeVisible();
      expect((await change.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await change.click();
      await expect(dialog.getByRole('listitem')).toHaveText([two.lecture_name, one.lecture_name]);
      await dialog.getByRole('button', { name: one.lecture_name }).click();
      await expect(change).toBeFocused();
      await dialog.getByRole('button', { name: s.q.create.submit }).click();
      await expect(page).toHaveURL(/\/quizzes\/[0-9a-f-]+$/);
      expect(s.state.created).toEqual([['scope', expect.objectContaining({ lecture_id: one.lecture_id, scope: topic })]]);
    });
  }
}

test('en: one part does not load, the others do; Retry brings it back', async ({ page }) => {
  const s = await setup(page, 'en');
  let down = true;
  await page.route('**/api/quiz/review-topics/', (route) => (down ? fulfillJson(route, 400, {}) : route.fallback()));
  await page.goto('/progress');
  const topics = section(page, s.t.topics.title);
  await expect(topics.getByText(s.t.topics.loadError)).toBeVisible();
  await expect(numbers(page, s)).toHaveText(['63%', '6', '80%']);
  await expect(page.locator('[data-point]')).toHaveCount(6);
  down = false;
  // The buttons need the courses: they come with the rows, not after them.
  await page.route('**/api/courses/*/lectures/', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.fallback();
  });
  await topics.getByRole('button', { name: s.m.common.retry }).click();
  await topics.getByRole('listitem').first().waitFor();
  expect(await topics.getByRole('button').count()).toBe(2);
  await expect(topics.getByRole('listitem')).toHaveCount(2);
});

test('en: after a quiz is deleted, its scores are gone here too', async ({ page }) => {
  const s = await setup(page, 'en');
  await page.goto('/progress');
  await expect(numbers(page, s)).toHaveText(['63%', '6', '80%']);
  await page.getByRole('link', { name: s.m.nav.quizzes, exact: true }).click();
  const last = s.done[5].quiz;
  await page.getByRole('listitem').filter({ has: page.locator(`[data-quiz-link="${last.quiz_id}"]`) }).getByRole('button', { name: s.m.common.optionsFor.replace('{{name}}', last.title) }).click();
  await page.getByRole('menuitem', { name: s.m.common.delete }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: s.m.common.delete }).click();
  await page.locator('[data-toast]').getByRole('button', { name: s.m.common.dismiss }).click(); // now, without the ten seconds
  await expect(page.locator('[data-toast]')).toContainText(s.q.delete.done.replace('{{name}}', last.title));
  await page.getByRole('link', { name: s.m.nav.progress, exact: true }).click();
  await expect(numbers(page, s)).toHaveText(['60%', '5', '80%']);
});
