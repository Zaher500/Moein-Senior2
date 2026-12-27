import { expect, test } from '@playwright/test';
import { fromMenu, locales, makeLecturePdf, makeToken, mockApi, mockCourses, mockLectures, prepare, sampleSummary } from './support';

// One student journey through the courses feature, gateway mocked (support.ts): create a course,
// upload a lecture, Processing → Ready, open it, read the summary, rename it, delete with undo,
// then delete for real.

const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => String(values[key]));

for (const lang of ['ar', 'en'] as const) {
  test(`journey (${lang}): course → upload → Ready → summary → rename → delete with undo → delete`, async ({ page, browser }) => {
    test.setTimeout(90_000); // two 10 s undo windows
    const t = locales[lang];
    const pdf = await makeLecturePdf(browser);
    const api = await mockApi(page);
    const courses = mockCourses(api, []);
    const lectures = mockLectures(api, courses, []);
    await prepare(page, { lang, theme: 'light', token: makeToken('sara') });
    const courseName = lang === 'ar' ? 'هندسة المتطلبات' : 'Requirements engineering';
    const fileName = lang === 'ar' ? 'المحاضرة 1 - مقدمة.pdf' : 'Week 1 - Intro.pdf';
    const lectureName = fileName.replace(/\.pdf$/, '');
    const renamed = lang === 'ar' ? 'مقدمة في المتطلبات' : 'Introduction to requirements';

    // 1. Create a course from the empty state.
    await page.goto('/courses');
    await page.getByRole('button', { name: t.courses.empty.action }).click();
    const create = page.getByRole('dialog', { name: t.courses.form.createTitle });
    await create.getByLabel(t.courses.form.name).fill(courseName);
    await create.getByLabel(t.courses.form.teacher).fill(lang === 'ar' ? 'د. سارة' : 'Dr. Sara');
    await create.getByRole('button', { name: t.courses.form.createSubmit }).click();
    await expect(create).toBeHidden();
    expect(courses.courses.map((c) => c.course_name)).toEqual([courseName]);

    // 2. Open it and upload a lecture.
    await page.getByRole('link', { name: courseName, exact: true }).click();
    await expect(page.getByRole('heading', { level: 2, name: courseName })).toBeVisible();
    await page.getByRole('button', { name: t.lectures.upload.action }).click();
    const upload = page.getByRole('dialog', { name: t.lectures.upload.title });
    await upload.getByLabel(t.lectures.upload.file).setInputFiles({ name: fileName, mimeType: 'application/pdf', buffer: pdf });
    await expect(upload.getByLabel(t.lectures.upload.name)).toHaveValue(lectureName);
    await upload.getByRole('button', { name: t.lectures.upload.submit, exact: true }).click();
    await expect(upload).toBeHidden();
    const row = page.getByRole('listitem').filter({ has: page.getByRole('link', { name: lectureName, exact: true }) });
    await expect(row.getByText(t.lectures.status.processing)).toBeVisible();

    // 3. The backend finishes: the stored file and summary appear, the next check says READY.
    const stored = lectures.lectures[0];
    Object.assign(stored, { file: { ext: 'pdf', body: pdf }, summary: sampleSummary(lang) });
    lectures.nextStatus.set(stored.lecture_id, ['READY']);
    await expect(row.getByText(t.lectures.status.ready)).toBeVisible({ timeout: 10_000 });

    // 4. Open the lecture: the PDF thumbnail and the summary.
    await row.getByRole('link', { name: lectureName, exact: true }).click();
    await expect(page.getByRole('heading', { level: 2, name: lectureName })).toBeVisible();
    await expect(page.getByRole('heading', { level: 4, name: lang === 'ar' ? 'نظرة عامة' : 'Overview' })).toBeVisible();
    // The PDF viewer (its library and worker, 1.5 MB) loads only now: over 4 s on a busy machine.
    await expect(page.getByRole('img', { name: fill(t.lecture.file.thumbnail, { name: lectureName }) })).toBeVisible({ timeout: 15_000 });

    // 5. Rename it on the lecture page.
    await fromMenu(page, lang, lectureName, t.lectures.rename.action);
    const rename = page.getByRole('dialog', { name: t.lectures.rename.title });
    await rename.getByLabel(t.lectures.rename.name).fill(renamed);
    await rename.getByRole('button', { name: t.lectures.rename.submit }).click();
    await expect(rename).toBeHidden();
    await expect(page.getByRole('heading', { level: 2, name: renamed })).toBeVisible();
    expect(stored.lecture_name).toBe(renamed);

    // 6. Delete from the lecture page: back on the course page, Undo brings it back, nothing is sent.
    await fromMenu(page, lang, renamed, t.courses.card.delete);
    await page.getByRole('alertdialog').getByRole('button', { name: t.common.delete }).click();
    await expect(page.getByRole('heading', { level: 2, name: courseName })).toBeVisible();
    await expect(page.getByRole('link', { name: renamed, exact: true })).toBeHidden();
    await page.getByRole('button', { name: t.lectures.delete.undo }).click();
    await expect(page.getByRole('link', { name: renamed, exact: true })).toBeVisible();
    await page.waitForTimeout(11_000); // past the 10 s undo window
    expect(lectures.deletes).toEqual([]);

    // 7. Delete for real: the DELETE goes out when the toast closes, and stays deleted after reload.
    await fromMenu(page, lang, renamed, t.courses.card.delete);
    await page.getByRole('alertdialog').getByRole('button', { name: t.common.delete }).click();
    await page.mouse.move(0, 0); // not over the toast (hover pauses it)
    await expect(page.getByRole('button', { name: t.lectures.delete.undo })).toBeHidden({ timeout: 12_000 });
    await expect.poll(() => lectures.deletes).toEqual([stored.lecture_id]);
    await page.reload();
    await expect(page.getByRole('heading', { level: 2, name: courseName })).toBeVisible();
    await expect(page.getByRole('link', { name: renamed, exact: true })).toBeHidden();
    expect(api.unhandled).toEqual([]);
  });
}
