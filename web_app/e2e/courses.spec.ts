import { expect, test, type Page } from '@playwright/test';
import { locales, makeToken, mockApi, mockCourses, mockLectures, prepare, sampleCourses, sampleLectures, type MockLecture } from './support';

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
  await page.getByRole('button', { name: fill(en.lectures.renameLabel, first) }).click();
  const dialog = page.getByRole('dialog', { name: en.lectures.rename.title });
  await dialog.getByLabel(en.lectures.rename.name).fill('Requirements engineering');
  await dialog.getByRole('button', { name: en.lectures.rename.submit }).click();
  await expect(page.getByRole('link', { name: 'Requirements engineering' })).toBeVisible();
  await expect(dialog).toBeHidden();
  expect(state.lectures[0].lecture_name).toBe('Requirements engineering');
});

test('delete + undo: the lecture comes back and nothing is deleted', async ({ page }) => {
  const { state } = await openCourse(page, (id) => sampleLectures('en', id).slice(0, 2));
  const name = sampleLectures('en', '')[1].lecture_name;
  await page.getByRole('button', { name: fill(en.lectures.deleteLabel, name) }).click();
  await expect(page.getByRole('link', { name })).toBeHidden();
  await page.getByRole('button', { name: en.lectures.delete.undo }).click();
  await expect(page.getByRole('link', { name })).toBeVisible();
  await page.waitForTimeout(7_000); // past the undo window
  expect(state.deletes).toEqual([]);
});

test('delete + expiry: the DELETE is sent when the toast closes', async ({ page }) => {
  const { state } = await openCourse(page, (id) => sampleLectures('en', id).slice(0, 2));
  const target = sampleLectures('en', '')[1];
  await page.getByRole('button', { name: fill(en.lectures.deleteLabel, target.lecture_name) }).click();
  await page.mouse.move(0, 0); // not over the toast (hover pauses it)
  await expect(page.getByRole('button', { name: en.lectures.delete.undo })).toBeVisible();
  expect(state.deletes).toEqual([]);
  await expect(page.getByRole('button', { name: en.lectures.delete.undo })).toBeHidden({ timeout: 8_000 });
  await expect.poll(() => state.deletes).toEqual([target.lecture_id]);
  await page.reload();
  await expect(page.getByRole('link', { name: sampleLectures('en', '')[0].lecture_name })).toBeVisible();
  await expect(page.getByRole('link', { name: target.lecture_name })).toBeHidden();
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
