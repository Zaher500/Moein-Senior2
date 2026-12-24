import { expect, test, type Page } from '@playwright/test';
import { locales, makeLecturePdf, makeToken, mockApi, mockCourses, mockLectures, prepare, sampleCourses, sampleSummary, type Lang, type MockLecture } from './support';

// The lecture page from 1200 px: two columns right under the header, the summary in the main one
// and the file card in a narrow sticky side column (inline end); "Open" shows the viewer full width
// above both. Real scrollbars (headless hides them, which changes the widths).
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

const LECTURE_ID = '30000000-0000-4000-8000-000000000001';
const longSummary = (lang: Lang) => Array.from({ length: 6 }, () => sampleSummary(lang)).join('\n\n');

async function openLecture(page: Page, lang: Lang, overrides: Partial<MockLecture> = {}, pdf?: Buffer, beforeGoto?: () => Promise<void>) {
  const api = await mockApi(page);
  const courses = mockCourses(api, sampleCourses(lang));
  const course = courses.courses[0];
  mockLectures(api, courses, [
    {
      lecture_id: LECTURE_ID,
      course_id: course.course_id,
      lecture_name: lang === 'ar' ? 'مقدمة في هندسة المتطلبات' : 'Introduction to requirements',
      summary_status: 'READY',
      created_at: new Date(Date.UTC(2026, 10, 1, 9)).toISOString(),
      file: pdf ? { ext: 'pdf', body: pdf } : { ext: 'docx', body: Buffer.from('PK docx') },
      summary: longSummary(lang),
      ...overrides,
    },
  ]);
  await prepare(page, { lang, theme: 'light', token: makeToken('sara') });
  await beforeGoto?.();
  await page.goto(`/courses/${course.course_id}/lectures/${LECTURE_ID}`);
}

const box = async (page: Page, selector: string) => (await page.locator(selector).boundingBox())!;
const FILE = 'section[aria-labelledby="lecture-file-title"]';
const SUMMARY = 'section[aria-labelledby="lecture-summary-title"]';
const HEADER = 'section[aria-labelledby="lecture-title"]';

for (const lang of ['ar', 'en'] as const) {
  for (const status of ['READY', 'PROCESSING', 'FAILED'] as const) {
    test(`${lang} 1440px ${status}: two columns right under the header, the file card narrow at the inline end`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openLecture(page, lang, { summary_status: status, created_at: status === 'PROCESSING' ? new Date().toISOString() : new Date(Date.UTC(2026, 10, 1, 9)).toISOString() });
      await expect(page.locator(SUMMARY)).toBeVisible();
      const [header, file, summary] = [await box(page, HEADER), await box(page, FILE), await box(page, SUMMARY)];
      expect(file.y).toBeCloseTo(summary.y, 0);
      expect(summary.y - (header.y + header.height)).toBeLessThanOrEqual(25);
      expect(file.width).toBeCloseTo(288, 0);
      if (lang === 'en') expect(summary.x + summary.width).toBeLessThanOrEqual(file.x - 23);
      else expect(file.x + file.width).toBeLessThanOrEqual(summary.x - 23);
    });
  }

  test(`${lang} 1440px: the file card stays in view while reading a long summary; "Open" shows the viewer full width and closing returns to the same place`, async ({ page, browser }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const t = locales[lang];
    await openLecture(page, lang, {}, await makeLecturePdf(browser));
    await expect(page.getByRole('region', { name: t.lecture.summary.table }).first()).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 1500));
    await page.waitForTimeout(200);
    const file = await box(page, FILE);
    const summary = await box(page, SUMMARY);
    expect(file.y).toBeGreaterThanOrEqual(80); // under the app's sticky header (69 px)
    expect(file.y).toBeLessThanOrEqual(100);
    expect(file.y + file.height).toBeLessThanOrEqual(900);
    if (lang === 'en') expect(summary.x + summary.width).toBeLessThanOrEqual(file.x);
    else expect(file.x + file.width).toBeLessThanOrEqual(summary.x);

    const open = page.getByRole('button', { name: t.lecture.file.open });
    await open.click();
    const viewer = page.getByRole('region', { name: t.lecture.viewer.label.replace('{{name}}', lang === 'ar' ? 'مقدمة في هندسة المتطلبات' : 'Introduction to requirements') });
    await expect(viewer).toBeFocused();
    await expect.poll(async () => (await viewer.boundingBox())!.y, { timeout: 3000 }).toBeLessThan(200);
    const viewerBox = (await viewer.boundingBox())!;
    expect(viewerBox.width).toBeGreaterThanOrEqual(summary.width + file.width); // across both columns
    await viewer.getByRole('button', { name: t.lecture.viewer.close }).click();
    await expect(open).toBeFocused();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeCloseTo(1500, -1);
  });
}

test('ar 1440px: no layout shift when the summary and the thumbnail arrive (0.000 as Lighthouse rounds it)', async ({ page, browser }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    const w = window as unknown as { __cls: number };
    w.__cls = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as Array<PerformanceEntry & { value: number; hadRecentInput: boolean }>) if (!entry.hadRecentInput) w.__cls += entry.value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
  // A slow API: the summary after 500 ms, the PDF (thumbnail) after 1 s, once the page has settled.
  const delay = (ms: number) => async (route: import('@playwright/test').Route) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    await route.fallback();
  };
  await openLecture(page, 'ar', {}, await makeLecturePdf(browser), async () => {
    await page.route('**/api/lectures/*/summary/', delay(500));
    await page.route('**/api/media/**', delay(1000));
  });
  await expect(page.getByRole('img', { name: locales.ar.lecture.file.thumbnail.replace('{{name}}', 'مقدمة في هندسة المتطلبات') })).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as unknown as { __cls: number }).__cls)).toBeLessThan(0.001);
});

for (const width of [1024, 768]) {
  test(`en ${width}px: one column, the compact file card above the summary`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openLecture(page, 'en');
    await expect(page.locator(SUMMARY)).toBeVisible();
    const [file, summary] = [await box(page, FILE), await box(page, SUMMARY)];
    expect(file.x).toBeCloseTo(summary.x, 0);
    expect(file.width).toBeCloseTo(summary.width, 0);
    expect(file.y + file.height).toBeLessThan(summary.y);
  });
}

// A PDF with no thumbnail (over 20 MB here): its icon sits in a framed page that fills the
// thumbnail's box, not alone in an empty 240 × 340 area. Found in the 1440 px review.
for (const width of [1440, 375]) {
  test(`en ${width}px: a PDF over 20 MB shows its icon in a framed page the size of the thumbnail box`, async ({ page, browser }) => {
    await page.setViewportSize({ width, height: 900 });
    const pdf = await makeLecturePdf(browser);
    await openLecture(page, 'en', { summary: '## Overview\n\nA short summary.' }, Buffer.concat([pdf, Buffer.alloc(21 * 1024 * 1024 - pdf.length)]));
    await expect(page.getByText(locales.en.lecture.file.tooLarge)).toBeVisible({ timeout: 15_000 });
    const frame = await page.locator(`${FILE} svg`).first().evaluate((icon) => {
      const parent = icon.closest('span')!.parentElement!;
      const box = parent.parentElement!.getBoundingClientRect();
      const own = parent.getBoundingClientRect();
      return { border: parseFloat(getComputedStyle(parent).borderTopWidth), height: own.height, width: own.width, boxHeight: box.height, boxWidth: box.width };
    });
    expect(frame.border).toBeGreaterThan(0);
    expect(frame.height).toBeCloseTo(frame.boxHeight, 0);
    expect(frame.width).toBeCloseTo(frame.boxWidth, 0);
  });
}

// Review: below 1200 px "Open" put the viewer above the file card (the wide layout's slot). The
// single column keeps the viewer inside the file card, under its actions.
for (const width of [1024, 375]) {
  test(`en ${width}px: "Open" shows the viewer inside the file card`, async ({ page, browser }) => {
    await page.setViewportSize({ width, height: 900 });
    await openLecture(page, 'en', {}, await makeLecturePdf(browser));
    await page.getByRole('button', { name: locales.en.lecture.file.open, exact: true }).click();
    const viewer = page.getByRole('region', { name: locales.en.lecture.viewer.label.replace('{{name}}', 'Introduction to requirements') });
    await expect(viewer).toBeFocused();
    expect(await viewer.evaluate((el, file) => !!el.closest(file), FILE)).toBe(true);
  });
}
