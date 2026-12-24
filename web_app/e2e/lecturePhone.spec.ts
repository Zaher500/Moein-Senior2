import { expect, test, type Page } from '@playwright/test';
import { locales, makeLecturePdf, makeToken, mockApi, mockCourses, mockLectures, prepare, sampleCourses, sampleSummary } from './support';

// The lecture page on phones, with real scrollbars: headless Chromium hides them, which gives
// 15 px more room than a browser and hid this bug.
// Stage 2B review: the 120 px thumbnail squeezed the file card's actions ("Download original" on
// two or three lines at 320 px) and the card pushed the summary down. The phone box is 80 px wide.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => String(values[key]));

/** Pixels of the canvas that are not (nearly) white: > 0 means pdf.js drew something. */
const inkedPixels = (page: Page, name: string) =>
  page.getByRole('img', { name, exact: true }).evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] < 200 || data[i + 1] < 200 || data[i + 2] < 200) count += 1;
    return count;
  });

for (const lang of ['ar', 'en'] as const) {
  test(`${lang} 320px: the file card stays short above the summary, its actions on one line each, inside the card`, async ({ page, browser }) => {
    const pdf = await makeLecturePdf(browser);
    await page.setViewportSize({ width: 320, height: 640 });
    const t = locales[lang];
    const name = lang === 'ar' ? 'مقدمة في هندسة المتطلبات' : 'Introduction to requirements';
    const api = await mockApi(page);
    const courses = mockCourses(api, sampleCourses(lang));
    const course = courses.courses[0];
    const lectureId = '30000000-0000-4000-8000-000000000001';
    mockLectures(api, courses, [
      { lecture_id: lectureId, course_id: course.course_id, lecture_name: name, summary_status: 'READY', created_at: new Date(Date.UTC(2026, 10, 1, 9)).toISOString(), file: { ext: 'pdf', body: pdf }, summary: sampleSummary(lang) },
    ]);
    await prepare(page, { lang, theme: 'light', token: makeToken('sara') });
    await page.goto(`/courses/${course.course_id}/lectures/${lectureId}`);
    await expect.poll(() => inkedPixels(page, fill(t.lecture.file.thumbnail, { name }))).toBeGreaterThan(500);
    const card = (await page.locator('section[aria-labelledby="lecture-file-title"]').boundingBox())!;
    const download = (await page.getByRole('button', { name: t.lecture.file.download }).boundingBox())!;
    const thumbnail = (await page.getByRole('img', { name: fill(t.lecture.file.thumbnail, { name }) }).boundingBox())!;
    expect(download.height).toBeLessThan(40);
    expect(thumbnail.width).toBeLessThanOrEqual(80);
    expect(card.height).toBeLessThan(220);
    expect(download.x).toBeGreaterThanOrEqual(card.x);
    expect(download.x + download.width).toBeLessThanOrEqual(card.x + card.width);
  });
}

// Review (320 px, English): the large title broke inside words ("Introductio / n to / requirement / s")
// beside the ⋯ button. On phones the title is a size smaller, so its words stay whole.
for (const lang of ['ar', 'en'] as const) {
  test(`${lang} 320px: the lecture title wraps between words, never inside one`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    const name = lang === 'ar' ? 'مقدمة في هندسة المتطلبات' : 'Introduction to requirements';
    const api = await mockApi(page);
    const courses = mockCourses(api, sampleCourses(lang));
    const course = courses.courses[0];
    const lectureId = '30000000-0000-4000-8000-000000000001';
    mockLectures(api, courses, [
      { lecture_id: lectureId, course_id: course.course_id, lecture_name: name, summary_status: 'READY', created_at: new Date(Date.UTC(2026, 10, 1, 9)).toISOString(), file: null, summary: sampleSummary(lang) },
    ]);
    await prepare(page, { lang, theme: 'light', token: makeToken('sara') });
    await page.goto(`/courses/${course.course_id}/lectures/${lectureId}`);
    const title = page.locator('#lecture-title');
    await expect(title).toHaveText(name);
    await page.evaluate(() => document.fonts.ready);
    // Each word on one line: a range over the word gives one line box.
    const split = await title.evaluate((h) => {
      const text = h.firstChild as Text;
      const out: string[] = [];
      let start = 0;
      for (const word of text.data.split(' ')) {
        const range = document.createRange();
        range.setStart(text, start);
        range.setEnd(text, start + word.length);
        const tops = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
        if (tops.size > 1) out.push(word);
        start += word.length + 1;
      }
      return out;
    });
    expect(split, 'words broken across lines').toEqual([]);
  });
}
