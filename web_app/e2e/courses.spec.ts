import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  fromMenu,
  expectTruncatedTextFits,
  locales,
  makeToken,
  mockApi,
  mockCourses,
  mockLectures,
  prepare,
  sampleCourses,
  sampleLectures,
  type MockLecture,
} from './support';

// Course page flows in the browser, with the gateway mocked (support.ts). English, light theme.
const en = locales.en;
const fill = (template: string, name: string) => template.replace('{{name}}', name);

async function openCourse(page: Page, lectures: (courseId: string) => MockLecture[]) {
  const api = await mockApi(page);
  const courses = mockCourses(api, sampleCourses('en'));
  const course = courses.courses[0];
  const state = mockLectures(api, courses, lectures(course.course_id));
  await prepare(page, { lang: 'en', theme: 'light', token: makeToken('sara') });
  await page.goto(`/courses/${course.course_id}`);
  await expect(page.getByRole('heading', { level: 2, name: course.course_name })).toBeVisible();
  return { api, state, course };
}

const row = (page: Page, name: string) => page.getByRole('listitem').filter({ has: page.getByRole('link', { name, exact: true }) });

test('upload → Processing → Ready', async ({ page }) => {
  const { state, api } = await openCourse(page, () => []);
  await page.getByRole('button', { name: en.lectures.upload.action }).click();
  const dialog = page.getByRole('dialog', { name: en.lectures.upload.title });
  await dialog.getByLabel(en.lectures.upload.file).setInputFiles({ name: 'Week 1 - Intro.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 test') });
  await expect(dialog.getByLabel(en.lectures.upload.name)).toHaveValue('Week 1 - Intro');
  await dialog.getByRole('button', { name: en.lectures.upload.submit, exact: true }).click();

  await expect(dialog).toBeHidden();
  const uploaded = row(page, 'Week 1 - Intro');
  await expect(uploaded.getByText(en.lectures.status.processing)).toBeVisible();
  expect(state.lectures).toHaveLength(1);

  // The backend flips it to READY on a later check (young lectures are checked every 5 s).
  state.nextStatus.set(state.lectures[0].lecture_id, ['READY']);
  await expect(uploaded.getByText(en.lectures.status.ready)).toBeVisible({ timeout: 10_000 });
  expect(api.unhandled).toEqual([]);
});

test('rename a lecture', async ({ page }) => {
  const { state } = await openCourse(page, (id) => sampleLectures('en', id).slice(0, 2));
  const first = sampleLectures('en', '')[0].lecture_name;
  await fromMenu(page, 'en', first, en.lectures.rename.action);
  const dialog = page.getByRole('dialog', { name: en.lectures.rename.title });
  await dialog.getByLabel(en.lectures.rename.name).fill('Requirements engineering');
  await dialog.getByRole('button', { name: en.lectures.rename.submit }).click();
  await expect(page.getByRole('link', { name: 'Requirements engineering', exact: true })).toBeVisible();
  await expect(dialog).toBeHidden();
  expect(state.lectures[0].lecture_name).toBe('Requirements engineering');
});

test('delete + undo: the lecture comes back and nothing is deleted', async ({ page }) => {
  const { state } = await openCourse(page, (id) => sampleLectures('en', id).slice(0, 2));
  const name = sampleLectures('en', '')[1].lecture_name;
  await fromMenu(page, 'en', name, en.courses.card.delete);
  await page.getByRole('alertdialog').getByRole('button', { name: en.common.delete }).click();
  await expect(page.getByRole('link', { name, exact: true })).toBeHidden();
  await page.getByRole('button', { name: en.lectures.delete.undo }).click();
  await expect(page.getByRole('link', { name, exact: true })).toBeVisible();
  await page.waitForTimeout(11_000); // past the 10 s undo window
  expect(state.deletes).toEqual([]);
});

test('delete + expiry: the DELETE is sent when the toast closes', async ({ page }) => {
  const { state } = await openCourse(page, (id) => sampleLectures('en', id).slice(0, 2));
  const target = sampleLectures('en', '')[1];
  await fromMenu(page, 'en', target.lecture_name, en.courses.card.delete);
  await page.getByRole('alertdialog').getByRole('button', { name: en.common.delete }).click();
  await page.mouse.move(0, 0); // not over the toast (hover pauses it)
  await expect(page.getByRole('button', { name: en.lectures.delete.undo })).toBeVisible();
  expect(state.deletes).toEqual([]);
  await expect(page.getByRole('button', { name: en.lectures.delete.undo })).toBeHidden({ timeout: 12_000 });
  await expect.poll(() => state.deletes).toEqual([target.lecture_id]);
  await page.reload();
  await expect(page.getByRole('link', { name: sampleLectures('en', '')[0].lecture_name, exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: target.lecture_name, exact: true })).toBeHidden();
});

test('a lecture processing for hours shows Stuck after its check, and "Check again" re-checks it', async ({ page }) => {
  const { state } = await openCourse(page, (id) => sampleLectures('en', id));
  const stuck = sampleLectures('en', '')[3];
  const stuckRow = row(page, stuck.lecture_name);
  await expect(stuckRow.getByText(en.lectures.status.stuck)).toBeVisible();
  state.nextStatus.set(stuck.lecture_id, ['READY']);
  await stuckRow.getByRole('button', { name: fill(en.lectures.checkAgainLabel, stuck.lecture_name) }).click();
  await expect(stuckRow.getByText(en.lectures.status.ready)).toBeVisible();
});

test('a late lecture: "Upload again" next to "Check again" opens the replace dialog, which does not say it failed', async ({ page }) => {
  await openCourse(page, (id) => sampleLectures('en', id));
  const late = sampleLectures('en', '')[3];
  const lateRow = row(page, late.lecture_name);
  await expect(lateRow.getByText(en.lectures.hint.slow)).toBeVisible();
  await lateRow.getByRole('button', { name: fill(en.lectures.replace.label, late.lecture_name) }).click();
  const dialog = page.getByRole('dialog', { name: en.lectures.replace.action });
  await expect(dialog.getByText(en.lectures.replace.body)).toBeVisible();
  await expect(dialog.getByLabel(en.lectures.upload.name)).toHaveValue(late.lecture_name);
  await expect(dialog.getByText(/fail|couldn/i)).toHaveCount(0);
});

for (const lang of ['ar', 'en'] as const) {
  test(`rows at 320 px (${lang}): name, date, hint; then status and actions; nothing overflows or overlaps`, async ({ page }) => {
    const t = locales[lang];
    await page.setViewportSize({ width: 320, height: 720 });
    const api = await mockApi(page);
    const courses = mockCourses(api, sampleCourses(lang));
    const course = courses.courses[0];
    mockLectures(api, courses, sampleLectures(lang, course.course_id));
    await prepare(page, { lang, theme: 'light', token: makeToken('sara') });
    await page.goto(`/courses/${course.course_id}`);
    await expect(page.getByText(t.lectures.status.stuck)).toBeVisible();

    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const rows = page.getByRole('region', { name: t.lectures.title }).getByRole('listitem');
    await expect(rows).toHaveCount(5);
    for (const item of await rows.all()) {
      const layout = await item.evaluate((li) => {
        const box = li.getBoundingClientRect();
        const outside = [...li.querySelectorAll('*')].filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && (r.left < box.left - 0.5 || r.right > box.right + 0.5);
        });
        // Text first; status and actions below it, side by side when they fit, never overlapping.
        const blocks = [...li.children].map((el) => el.getBoundingClientRect());
        const [text, status, actions] = blocks;
        const below = status.top >= text.bottom - 0.5 && actions.top >= text.bottom - 0.5;
        const apart = actions.top >= status.bottom - 0.5 || actions.left >= status.right - 0.5 || actions.right <= status.left + 0.5;
        return { outside: outside.length, blocks: blocks.length, below, apart };
      });
      expect(layout).toEqual({ outside: 0, blocks: 3, below: true, apart: true });
    }
    // The hint lines.
    await expect(page.getByText(t.lectures.hint.failed)).toBeVisible();
    await expect(page.getByText(t.lectures.hint.slow)).toBeVisible();
    // Truncated text (app bar title, back link) clips at its padding box: that box must hold the
    // font's whole ascent and descent, or the dots under a final ي are cut off.
    await expectTruncatedTextFits(page, 2);
  });
}

// A name in the other script than the page (an English name in the Arabic UI, or the reverse)
// follows its own direction: its first letter stays visible and the "…" comes at its end.
async function clipping(page: Page, name: string, within: Page | Locator = page) {
  const el = within.locator('.truncate-text', { hasText: name }).first();
  await expect(el).toBeVisible();
  return el.evaluate((node) => {
    const text = node.firstChild!;
    const box = node.getBoundingClientRect();
    const charRect = (i: number) => {
      const range = document.createRange();
      range.setStart(text, i);
      range.setEnd(text, i + 1);
      return range.getBoundingClientRect();
    };
    const first = charRect(0);
    const last = charRect((text.textContent ?? '').length - 1);
    const style = getComputedStyle(node);
    const inside = (r: DOMRect) => r.left >= box.left - 0.5 && r.right <= box.right + 0.5;
    return { direction: style.direction, ellipsis: style.textOverflow, truncated: node.scrollWidth > node.clientWidth, firstVisible: inside(first), lastVisible: inside(last) };
  });
}

const LONG_EN = 'Microservices architecture and distributed systems design patterns';
const LONG_AR = 'مقدمة شاملة في معمارية الخدمات المصغرة وأنماط تصميم الأنظمة الموزعة';

test.describe('long names in the other script, at 375 px', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  for (const [lang, name, direction] of [['ar', LONG_EN, 'ltr'], ['en', LONG_AR, 'rtl']] as const) {
    test(`${lang} UI: a course card's lecture name keeps its first letter`, async ({ page }) => {
      const api = await mockApi(page);
      const courses = sampleCourses(lang);
      courses[0].lectures[0].lecture_name = name;
      mockCourses(api, courses);
      await prepare(page, { lang, theme: 'light', token: makeToken('sara') });
      await page.goto('/courses');
      expect(await clipping(page, name)).toEqual({ direction, ellipsis: 'ellipsis', truncated: true, firstVisible: true, lastVisible: false });
    });
  }

  test('ar UI: the back link on the lecture page keeps the English course name readable', async ({ page }) => {
    const api = await mockApi(page);
    const courses = mockCourses(api, sampleCourses('ar'));
    const course = courses.courses[0];
    course.course_name = LONG_EN;
    const [first] = sampleLectures('ar', course.course_id);
    mockLectures(api, courses, [first]);
    await prepare(page, { lang: 'ar', theme: 'light', token: makeToken('sara') });
    await page.goto(`/courses/${course.course_id}/lectures/${first.lecture_id}`);
    const back = page.getByRole('link', { name: fill(locales.ar.lecture.back, LONG_EN) });
    await expect(back).toBeVisible();
    await expect(back).toContainText(locales.ar.lecture.backTo);
    expect(await clipping(page, LONG_EN)).toEqual({ direction: 'ltr', ellipsis: 'ellipsis', truncated: true, firstVisible: true, lastVisible: false });
  });
});

test.describe('account menu: user text in the other script, at 1440 px', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('ar UI: a long English username and email are cut at their own end, in the bar and in the menu', async ({ page }) => {
    const username = 'a_rather_long_english_student_username_2026';
    const email = `${username}@example.com`;
    const api = await mockApi(page);
    mockCourses(api, sampleCourses('ar'));
    await prepare(page, { lang: 'ar', theme: 'light', token: makeToken(username) });
    await page.goto('/courses');
    const cut = { direction: 'ltr', ellipsis: 'ellipsis', truncated: true, firstVisible: true, lastVisible: false };
    const button = page.getByRole('button', { name: new RegExp(locales.ar.shell.accountMenu) });
    expect(await clipping(page, username, button)).toEqual(cut);
    await button.click();
    const menu = page.locator(`#${await button.getAttribute('aria-controls')}`);
    expect(await clipping(page, username, menu)).toEqual(cut);
    expect(await clipping(page, email, menu)).toEqual(cut);
  });

  test('ar UI: a short email (left to right) still lines up on the right, like the rest of the menu', async ({ page }) => {
    const api = await mockApi(page);
    mockCourses(api, sampleCourses('ar'));
    await prepare(page, { lang: 'ar', theme: 'light', token: makeToken('sara') });
    await page.goto('/courses');
    const button = page.getByRole('button', { name: new RegExp(locales.ar.shell.accountMenu) });
    await button.click();
    const email = page.locator(`#${await button.getAttribute('aria-controls')}`).locator('[dir="ltr"]', { hasText: 'sara@example.com' });
    const gap = await email.evaluate((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return Math.round(node.getBoundingClientRect().right - range.getBoundingClientRect().right);
    });
    expect(gap).toBe(0);
  });
});
