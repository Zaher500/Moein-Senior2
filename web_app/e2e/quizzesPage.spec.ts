import { expect, test, type Page } from '@playwright/test';
import { quizId, type ServerQuiz } from '../src/test/quizServer';
import { mockQuizzes, quizTexts, quizUrl, sampleQuiz } from './quizSupport';
import { lectureUrl, locales, makeToken, mockApi, mockCourses, mockLectures, prepare, sampleCourses, sampleLectures, sampleSummary, type Lang } from './support';

// All of the student's quizzes, a new one from here (also from a file), and deleting with Undo.

const named = (text: string, name: string) => text.replace('{{name}}', name);
const pdf = { name: 'ملاحظات الأسبوع.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF') };

async function setup(page: Page, lang: Lang, count = 0) {
  const api = await mockApi(page);
  await prepare(page, { lang, theme: 'light', token: makeToken('sara') });
  const courses = mockCourses(api, sampleCourses(lang));
  const course = courses.courses[0];
  const lectures = sampleLectures(lang, course.course_id).map((l, i) => ({ ...l, summary_status: 'READY' as const, summary: sampleSummary(lang), file: { ext: i === 2 ? ('doc' as const) : ('docx' as const), body: Buffer.from('x') } }));
  mockLectures(api, courses, lectures);
  const quizzes = Array.from({ length: count }, (_, i): ServerQuiz => ({
    ...sampleQuiz(lang, i + 1),
    title: `${lectures[i % 2].lecture_name} ${i + 1}`,
    lecture_id: lectures[i % 2].lecture_id,
    course_id: course.course_id,
    created_at: new Date(Date.UTC(2026, 11, 1, 8, i)).toISOString(),
  }));
  const control = mockQuizzes(api, quizzes);
  return { api, control, state: control.quiz.state, server: control.quiz, quizzes, course, others: courses.courses.slice(1), lectures, t: quizTexts[lang], m: locales[lang] };
}
type Setup = Awaited<ReturnType<typeof setup>>;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const link = (page: Page, quiz: ServerQuiz) => page.locator(`[data-quiz-link="${quiz.quiz_id}"]`);
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
const toast = (page: Page) => page.locator('[data-toast]');

async function remove(page: Page, s: Setup, name: string) {
  await button(page, named(s.m.common.optionsFor, name)).click();
  await page.getByRole('menuitem', { name: s.m.common.delete }).click();
  await expect(page.getByRole('alertdialog')).toContainText(s.t.delete.body);
  await page.getByRole('alertdialog').getByRole('button', { name: s.m.common.delete }).click();
}

for (const lang of ['ar', 'en'] as const) {
  for (const viewport of [{ width: 1530, height: 650 }, { width: 375, height: 667 }, { width: 320, height: 568 }]) {
    test(`${lang}, ${viewport.width}px: by state, what waits first; nothing moves when the names arrive`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const s = await setup(page, lang, 55);
      s.server.attempt(s.quizzes[0], ['right', 'right']); // the oldest: not on the first page of the list
      s.server.attempt(s.quizzes[53], ['right', 'right', 'right', 'right', 'wrong'], true);
      let answer = () => {};
      await page.route('**/api/lectures/names/**', async (route) => {
        await new Promise<void>((resolve) => (answer = resolve));
        await route.fallback();
      });
      await page.goto('/quizzes');
      const now = page.getByRole('region', { name: s.t.page.sections.now });
      await expect(now.getByRole('listitem')).toHaveCount(1);
      await expect(now.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40');
      expect(await now.getByRole('progressbar').evaluate((bar) => bar.getBoundingClientRect().height)).toBe(6);
      const tops = () => page.locator('[data-quiz-link]').evaluateAll((links) => links.map((node) => Math.round(node.getBoundingClientRect().top)));
      const before = await tops();
      expect(before).toHaveLength(7); // one that waits, five to begin, one finished
      answer();
      await expect(page.getByText(s.course.course_name).first()).toBeVisible();
      expect(await tops()).toEqual(before);
      expect(await fits(page)).toBe(true);
      await button(page, s.m.quizzesOf.all.replace('{{count}}', '53')).click();
      await expect(page.locator('[data-quiz-link]')).toHaveCount(55); // each once
      // A finished one opens its last result, and the way back leads here.
      await link(page, s.quizzes[53]).click();
      await expect(page.getByText(s.t.result.review)).toBeVisible();
      await page.getByRole('link', { name: s.t.backToQuizzes }).click();
      await expect(page).toHaveURL(/\/quizzes$/);
      expect(s.api.unhandled).toEqual([]);
    });
  }
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 1530, height: 650 }, { width: 375, height: 667 }, { width: 320, height: 640 }])
test(`"New quiz": its steps keep the window where it is; keyboard only, from a lecture to a quiz (${viewport.width}x${viewport.height})`, async ({ page }) => {
  await page.setViewportSize(viewport);
  const s = await setup(page, 'en');
  await page.goto('/quizzes');
  await button(page, s.t.page.first).focus();
  await page.keyboard.press('Enter');
  const box = () => page.getByRole('dialog').evaluate(async (node) => {
    await Promise.all(node.getAnimations().map((animation) => animation.finished)); // it has risen into place
    return [Math.round(node.getBoundingClientRect().top), Math.round(node.getBoundingClientRect().height)];
  });
  await expect(page.getByRole('dialog').getByRole('button', { name: new RegExp(`^${s.t.new.lectureSource}`) })).toBeFocused();
  const first = await box();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog').getByRole('button', { name: new RegExp(s.course.course_name) })).toBeFocused();
  expect(await box()).toEqual(first);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog').getByRole('button', { name: new RegExp(s.lectures[2].lecture_name) })).toBeDisabled();
  expect(await box()).toEqual(first);
  await page.getByRole('dialog').getByRole('button', { name: new RegExp(s.lectures[1].lecture_name) }).focus();
  await page.keyboard.press('Enter');
  await expect(button(page, s.t.create.submit)).toBeVisible();
  const [top] = await box();
  expect(Math.abs(top - first[0])).toBeLessThanOrEqual(2);
  await button(page, s.t.create.submit).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(quizId(501)));
  expect(s.state.created).toEqual([['existing', expect.objectContaining({ lecture_id: s.lectures[1].lecture_id })]]);
});

test('from a file: sent once, with its progress in the place of the button; closed and opened again it goes on', async ({ page }) => {
  const s = await setup(page, 'ar');
  s.control.createDelayMs = 2500;
  await page.goto('/quizzes');
  const toFile = async () => {
    await button(page, s.t.page.first).click();
    await page.getByRole('button', { name: new RegExp(`^${s.t.new.fileSource}`) }).click();
  };
  await toFile();
  await page.locator('input[type=file]').setInputFiles(pdf);
  const send = button(page, s.t.create.submit);
  const height = (await send.boundingBox())!.height;
  await send.click();
  // The browser tells a mocked gateway's upload only at the end, so "checking" is in create.test.ts.
  const bar = page.getByRole('dialog').getByRole('progressbar', { name: s.t.create.sendingLabel });
  await expect(bar).toBeVisible();
  expect((await bar.locator('..').locator('..').boundingBox())!.height).toBeCloseTo(height, 0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await button(page, s.t.page.first).click(); // it opens where it was closed
  await expect(bar).toBeVisible();
  await expect(page).toHaveURL(new RegExp(quizId(501)), { timeout: 8000 });
  expect(s.state.created).toEqual([['file', expect.objectContaining({ title: 'ملاحظات الأسبوع' })]]);
  await expect(page.getByText(s.t.preparing.queued)).toBeVisible();
});

for (const lang of ['ar', 'en'] as const) {
  for (const width of [1440, 375]) {
    test(`${lang}, ${width}px: from a PowerPoint file`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      const s = await setup(page, lang);
      await page.goto('/quizzes');
      await button(page, s.t.page.first).click();
      await page.getByRole('button', { name: new RegExp(`^${s.t.new.fileSource}.*PowerPoint`) }).click();
      const input = page.locator('input[type=file]');
      await input.setInputFiles({ ...pdf, name: 'old.ppt' });
      await expect(page.getByText(s.m.errors.oldSlides)).toBeVisible();
      await input.setInputFiles({ ...pdf, name: 'slides.pptx' });
      await expect(page.getByText(s.m.errors.oldSlides)).toHaveCount(0);
      await button(page, s.t.create.submit).click();
      await expect(page).toHaveURL(new RegExp(quizId(501)));
      expect(s.state.created).toEqual([['file', expect.objectContaining({ title: 'slides' })]]);
    });
  }
}

test('a file refused by the check: our own words, and another file can be chosen at once', async ({ page }) => {
  const s = await setup(page, 'ar');
  s.control.refuseFile = 'SUSPICIOUS_FILE';
  await page.goto('/quizzes');
  await button(page, s.t.page.first).click();
  await page.getByRole('button', { name: new RegExp(`^${s.t.new.fileSource}`) }).click();
  await page.locator('input[type=file]').setInputFiles(pdf);
  await button(page, s.t.create.submit).click();
  await expect(page.getByText(s.t.problems.unsafe)).toContainText(s.t.create.anotherFile);
  await expect(page.getByText(pdf.name)).toHaveCount(0); // it is not sent again
  await expect(page.getByText(s.m.lectures.upload.drop)).toBeVisible();
  await expect(page.getByText(/engines|SUSPICIOUS/)).toHaveCount(0);
  s.control.refuseFile = null;
  await page.locator('input[type=file]').setInputFiles({ ...pdf, name: 'أخرى.docx' });
  await expect(page.getByText(s.t.problems.unsafe)).toHaveCount(0);
  await button(page, s.t.create.submit).click();
  await expect(page).toHaveURL(new RegExp(quizId(501)));
});

test('made again from the same file, and the file is refused: it is not offered a second time', async ({ page }) => {
  const s = await setup(page, 'en');
  await page.goto('/quizzes');
  await button(page, s.t.page.first).click();
  await page.getByRole('button', { name: new RegExp(`^${s.t.new.fileSource}`) }).click();
  await page.locator('input[type=file]').setInputFiles(pdf);
  await button(page, s.t.create.submit).click();
  await expect(page).toHaveURL(new RegExp(quizId(501)));
  s.control.quiz.finish(quizId(501), null);
  s.control.refuseFile = 'MALICIOUS_FILE';
  await button(page, s.m.common.retry).click();
  await expect(page.getByText(s.t.problems.unsafe)).toBeVisible();
  await expect(button(page, s.m.common.retry)).toHaveCount(0);
  await button(page, s.t.failed.changeFile).click();
  await expect(page.getByRole('dialog', { name: s.t.new.fileTitle })).toBeVisible();
  await expect(page.getByText(pdf.name)).toHaveCount(0);
});

test('a file without text: its page says why, and "choose another file" opens that form, once', async ({ page }) => {
  const s = await setup(page, 'en', 1);
  Object.assign(s.state.quizzes[0], { status: 'FAILED', source: 'FILE', lecture_id: null, course_id: null, error_code: 'no_text_found', questions: [] });
  await page.goto(quizUrl(s.quizzes[0]));
  await expect(page.getByText(s.t.problems.noText)).toBeVisible();
  await expect(button(page, s.m.common.retry)).toHaveCount(0);
  await button(page, s.t.failed.changeFile).click();
  await expect(page.getByRole('dialog', { name: s.t.new.fileTitle })).toBeVisible();
  await page.locator('input[type=file]').setInputFiles(pdf);
  await button(page, s.t.create.submit).click();
  await expect(page).toHaveURL(new RegExp(quizId(501)));
  expect(s.state.deleted).toEqual([s.quizzes[0].quiz_id]); // in the place of the failed one
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('deleting: nothing is sent for ten seconds, "deleted" only after a slow server says so, and the row stays away', async ({ page }) => {
  const s = await setup(page, 'ar', 3);
  s.control.deleteDelayMs = 1500;
  await page.goto('/quizzes');
  const [first] = s.quizzes;
  await remove(page, s, first.title);
  await expect(link(page, first)).toHaveCount(0);
  await page.waitForTimeout(3000);
  expect(s.api.calls.filter((call) => call.startsWith('DELETE'))).toEqual([]);
  await expect.poll(() => s.api.calls.filter((call) => call.startsWith('DELETE')).length, { timeout: 12_000 }).toBe(1);
  await expect(toast(page)).toContainText(named(s.t.delete.pending, first.title));
  await expect(toast(page)).toContainText(named(s.t.delete.done, first.title));
  await expect(link(page, first)).toHaveCount(0);
  expect(s.state.deleted).toEqual([first.quiz_id]);
});

test('deleting further down the page does not move it: the focus goes to the next quiz', async ({ page }) => {
  const s = await setup(page, 'ar', 18);
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/quizzes');
  await page.getByRole('button', { name: s.m.quizzesOf.all.replace('{{count}}', '18') }).click();
  const link = (nth: number) => page.locator('[data-quiz-link]').nth(nth);
  const [gone, next] = [await link(6).getAttribute('data-quiz-link'), await link(7).getAttribute('data-quiz-link')];
  await link(6).scrollIntoViewIfNeeded();
  await page.locator('li', { has: page.locator(`[data-quiz-link="${gone}"]`) }).getByRole('button').click();
  await page.getByRole('menuitem', { name: s.m.common.delete }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  let before = -1;
  await expect(async () => {
    const last = before;
    before = await page.evaluate(() => scrollY);
    expect(before).toBe(last); // the scroll to the row is over
  }).toPass({ intervals: [100] });
  expect(before).toBeGreaterThan(300);
  await page.getByRole('alertdialog').getByRole('button', { name: s.m.common.delete }).click();
  await expect(page.locator(`[data-quiz-link="${next}"]`)).toBeFocused();
  await expect(page.locator(`[data-quiz-link="${gone}"]`)).toHaveCount(0);
  expect(await page.evaluate(() => scrollY)).toBe(before);
});

test('Undo brings it back with the focus; closing the page in the ten seconds keeps it', async ({ page }) => {
  const s = await setup(page, 'en', 3);
  await page.goto('/quizzes');
  const [first] = s.quizzes;
  await remove(page, s, first.title);
  await button(page, s.m.lectures.delete.undo).click();
  await expect(link(page, first)).toBeFocused();
  await remove(page, s, first.title);
  await expect(link(page, first)).toHaveCount(0);
  await page.reload();
  await expect(link(page, first)).toBeVisible();
  expect(s.state.deleted).toEqual([]);
});

test('it cannot be deleted: the quiz is back, and trying again works', async ({ page }) => {
  const s = await setup(page, 'ar', 2);
  s.control.refuseDelete = true;
  await page.goto('/quizzes');
  const [first] = s.quizzes;
  await remove(page, s, first.title);
  s.control.deleteDelayMs = 800;
  await button(page, s.m.common.dismiss).click(); // the rest of the ten seconds is skipped, and the toast stays
  await expect(toast(page).locator('[class*=spin]').first()).toBeVisible();
  await expect(toast(page)).toContainText(named(s.t.delete.pending, first.title));
  await expect(button(page, s.m.common.dismiss)).toBeHidden();
  await expect(toast(page)).toContainText(named(s.t.delete.failed, first.title));
  await expect(link(page, first)).toBeVisible();
  s.control.refuseDelete = false;
  await toast(page).getByRole('button', { name: s.m.common.retry }).click();
  await expect(toast(page)).toContainText(named(s.t.delete.done, first.title));
  await expect(link(page, first)).toHaveCount(0);
});

test("on a lecture's page: the same delete, and the same quiz is gone from the quizzes page", async ({ page }) => {
  const s = await setup(page, 'en', 1);
  await page.goto(lectureUrl(s.lectures[0]));
  const section = page.getByRole('region', { name: s.m.quizzesOf.title });
  await expect(section.getByRole('link')).toHaveCount(1);
  await section.getByRole('button').click();
  await page.getByRole('menuitem', { name: s.m.common.delete }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: s.m.common.delete }).click();
  await expect(section).toHaveCount(0);
  await page.getByRole('link', { name: s.m.nav.quizzes }).first().click();
  await expect(page.getByText(s.t.page.empty)).toBeVisible();
  await button(page, s.m.lectures.delete.undo).click();
  await expect(link(page, s.quizzes[0])).toBeVisible();
});

test('deleted on another device while its questions are open here: says so, with a way on', async ({ page }) => {
  const s = await setup(page, 'ar', 1);
  await page.goto('/quizzes');
  await link(page, s.quizzes[0]).click();
  await button(page, s.t.start.start).click();
  await page.getByRole('radiogroup').waitFor();
  s.server.handle('DELETE', `/api/quiz/${s.quizzes[0].quiz_id}/`);
  await page.locator('.quiz-choice').first().click();
  await expect(page.getByRole('heading', { name: s.t.gone.title })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('link', { name: s.t.backToQuizzes }).click();
  await expect(page.getByText(s.t.page.empty)).toBeVisible();
});

test('Back from a result returns to the same place in the list', async ({ page }) => {
  const s = await setup(page, 'ar', 18);
  s.server.attempt(s.quizzes[3], ['right', 'right'], true);
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/quizzes');
  await link(page, s.quizzes[3]).scrollIntoViewIfNeeded();
  const place = async () => Math.round((await link(page, s.quizzes[3]).boundingBox())!.y);
  let before = -1;
  await expect(async () => {
    const last = before;
    before = await place();
    expect(before).toBe(last); // the scroll is over
  }).toPass({ intervals: [100] });
  await page.waitForTimeout(600); // the browser notes the place of the scroll a moment later
  await link(page, s.quizzes[3]).click();
  await expect(page.getByText(s.t.result.review)).toBeVisible();
  await page.goBack();
  await expect.poll(place).toBe(before);
});

test('a quiz that becomes ready glides to its new section, is there once, and keeps the focus', async ({ page }) => {
  const s = await setup(page, 'ar', 4);
  Object.assign(s.state.quizzes[3], { status: 'PENDING', created_at: new Date().toISOString() });
  await page.goto('/quizzes');
  const section = (name: string) => page.getByRole('region', { name });
  await expect(section(s.t.page.sections.now).locator('[data-quiz-link]')).toHaveCount(1);
  await link(page, s.quizzes[3]).focus();
  await page.evaluate((id) => {
    const seen = ((window as unknown as { seen: number[] }).seen = []) as number[];
    const look = () => {
      const all = document.querySelectorAll(`[data-quiz-row="${id}"]`);
      seen.push(all.length === 1 ? Math.round(all[0].getBoundingClientRect().top) : -1);
      requestAnimationFrame(look);
    };
    look();
  }, s.quizzes[3].quiz_id);
  s.server.finish(s.quizzes[3].quiz_id, sampleQuiz('ar', 4));
  await expect(section(s.t.page.sections.new).locator('[data-quiz-link]').first()).toHaveAttribute('data-quiz-link', s.quizzes[3].quiz_id, { timeout: 15_000 });
  await expect(link(page, s.quizzes[3])).toBeFocused();
  await page.waitForTimeout(500);
  const tops = await page.evaluate(() => (window as unknown as { seen: number[] }).seen);
  expect(tops).not.toContain(-1); // once in every frame
  const steps = tops.slice(1).map((top, i) => Math.abs(top - tops[i]));
  expect(Math.max(...steps)).toBeLessThan(60); // no jump
  await expect(section(s.t.page.sections.now)).toHaveCount(0);
});

for (const lang of ['ar', 'en'] as const) {
  for (const viewport of [{ width: 1530, height: 650 }, { width: 375, height: 667 }, { width: 320, height: 568 }]) {
    test(`${lang}, ${viewport.width}px: a course and a word; they stay after a quiz, its way back and a refresh`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const s = await setup(page, lang, 12);
      s.state.quizzes.slice(6, 9).forEach((quiz) => (quiz.course_id = s.others[0].course_id));
      Object.assign(s.state.quizzes[11], { source: 'FILE', course_id: null, lecture_id: null, title: 'Notes' });
      await page.goto('/quizzes');
      const rows = page.locator('[data-quiz-link]');
      await expect(rows).toHaveCount(5);
      expect((await rows.first().boundingBox())!.y).toBeLessThan(viewport.height - 80); // the first quiz is on the screen
      const name = s.others[0].course_name;
      if (viewport.width < 640) {
        await page.getByRole('button', { name: new RegExp(`^${s.t.filter.course}`) }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
        await page.getByRole('dialog').getByRole('button', { name, exact: true }).click();
      } else await page.getByRole('combobox', { name: s.t.filter.course }).selectOption(name);
      await expect(rows).toHaveCount(3);
      await page.getByRole('textbox', { name: s.t.filter.search }).fill(s.quizzes[7].title.toUpperCase());
      await expect(rows).toHaveCount(1);
      expect(await fits(page)).toBe(true);
      const address = page.url();
      expect(address).toContain(`course=${s.others[0].course_id}`);
      await rows.first().click();
      await page.getByRole('link', { name: s.t.backToQuizzes }).click();
      await expect(rows).toHaveCount(1);
      expect(page.url()).toBe(address);
      await rows.first().click();
      await expect(page).toHaveURL(new RegExp(quizId(8)));
      await page.goBack();
      await expect(rows).toHaveCount(1);
      await page.reload();
      await expect(rows).toHaveCount(1);
      await page.getByRole('textbox', { name: s.t.filter.search }).fill('zzz');
      // Both parts of the filter go in the same frame: the quizzes of the course are never shown alone in between.
      await page.evaluate(() => {
        const seen: number[] = [];
        const frame = () => {
          seen.push(document.querySelectorAll('[data-quiz-link]').length);
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
        Object.assign(window, { seen });
      });
      await button(page, s.t.filter.clear).click();
      await expect(rows).toHaveCount(5);
      expect(new Set(await page.evaluate(() => (window as unknown as { seen: number[] }).seen))).toEqual(new Set([0, 5]));
      await expect(page).toHaveURL(/\/quizzes$/);
    });
  }
}

test('the last quiz is deleted: the focus goes to the one before it', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const s = await setup(page, 'en', 3);
  await page.goto('/quizzes');
  const links = page.locator('main [data-quiz-link]');
  await expect(links).toHaveCount(3);
  const before = await links.nth(1).getAttribute('data-quiz-link');
  await page.locator('main li').last().getByRole('button').click();
  await page.getByRole('menuitem', { name: s.m.common.delete }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: s.m.common.delete }).click();
  await expect(page.locator(`main [data-quiz-link="${before}"]`)).toBeFocused();
});

for (const width of [1280, 320]) {
  test(`${width}px: the whole row opens the quiz, the menu does not; one stop for the keyboard and the menu`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    const s = await setup(page, 'ar', 3);
    await page.goto('/quizzes');
    const row = page.locator('main li').first();
    await expect(row.getByRole('link')).toHaveCount(1);
    const url = (await row.getByRole('link').getAttribute('href'))!;
    await row.getByRole('button').click();
    await expect(page.getByRole('menu')).toBeVisible();
    await expect(page).toHaveURL('/quizzes');
    await page.keyboard.press('Escape');
    await row.getByRole('link').focus();
    await page.keyboard.press('Tab');
    await expect(row.getByRole('button')).toBeFocused();
    // Its lower corner, away from every word and button.
    const box = (await row.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height - 4);
    await expect(page).toHaveURL(url);
    await page.goBack();
    await row.getByText(s.t.page.start, { exact: true }).click(); // the button itself
    await expect(page).toHaveURL(url);
  });
}
