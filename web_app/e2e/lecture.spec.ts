import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import {
  locales,
  makeLecturePdf,
  makeToken,
  mockApi,
  mockCourses,
  mockLectures,
  prepare,
  sampleCourses,
  sampleSummary,
  type Lang,
  type MockLecture,
} from './support';

// The lecture page in a real browser: real pdf.js and its worker on a real Arabic PDF, the summary
// Markdown, downloads, and which chunks load where. The gateway is mocked (support.ts).

const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => String(values[key]));

const LAZY_CHUNKS = { markdown: /\/assets\/Markdown-[^/]+\.js$/, pdfjs: /\/assets\/pdfDocument-[^/]+\.js$/, worker: /\/assets\/pdf\.worker\.min-[^/]+\.mjs$/ };

async function setup(page: Page, lang: Lang, lectures: (courseId: string) => MockLecture[]) {
  const api = await mockApi(page);
  const courses = mockCourses(api, sampleCourses(lang));
  const course = courses.courses[0];
  const state = mockLectures(api, courses, lectures(course.course_id));
  await prepare(page, { lang, theme: 'light', token: makeToken('sara') });
  const requested: string[] = [];
  page.on('request', (request) => requested.push(new URL(request.url()).pathname));
  const loaded = (chunk: keyof typeof LAZY_CHUNKS) => requested.some((path) => LAZY_CHUNKS[chunk].test(path));
  return { api, state, course, requested, loaded };
}

const lecture = (courseId: string, n: number, overrides: Partial<MockLecture>): MockLecture => ({
  lecture_id: `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  course_id: courseId,
  lecture_name: `Lecture ${n}`,
  summary_status: 'READY',
  created_at: new Date(Date.UTC(2026, 10, n, 9)).toISOString(),
  ...overrides,
});
const urlOf = (l: MockLecture) => `/courses/${l.course_id}/lectures/${l.lecture_id}`;

/** Pixels of the canvas that are not (nearly) white: > 0 means pdf.js drew something. */
const inkedPixels = (page: Page, name: string) =>
  page.getByRole('img', { name, exact: true }).evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] < 200 || data[i + 1] < 200 || data[i + 2] < 200) count += 1;
    return count;
  });

test('PDF: real pdf.js renders the Arabic thumbnail, the viewer pages, and "Download original" keeps the file', async ({ page, browser }) => {
  const ar = locales.ar;
  const pdf = await makeLecturePdf(browser);
  const name = 'مقدمة في هندسة المتطلبات';
  const { api, loaded, course } = await setup(page, 'ar', (courseId) => [lecture(courseId, 1, { lecture_name: name, file: { ext: 'pdf', body: pdf }, summary: sampleSummary('ar') })]);
  await page.goto(urlOf(lecture(course.course_id, 1, {})));

  await expect(page.getByRole('heading', { level: 2, name })).toBeVisible();
  const thumbnail = fill(ar.lecture.file.thumbnail, { name });
  await expect(page.getByRole('img', { name: thumbnail })).toBeVisible();
  await expect.poll(() => inkedPixels(page, thumbnail)).toBeGreaterThan(500);
  expect(loaded('pdfjs') && loaded('worker')).toBe(true);

  await page.getByRole('button', { name: ar.lecture.file.open }).click();
  const viewer = page.getByRole('region', { name: fill(ar.lecture.viewer.label, { name }) });
  await expect(viewer).toBeFocused();
  await expect(viewer.getByText(fill(ar.lecture.viewer.page, { page: 1, total: 2 }))).toBeVisible();
  const page1 = fill(ar.lecture.viewer.pageImage, { page: 1, total: 2, name });
  await expect.poll(() => inkedPixels(page, page1)).toBeGreaterThan(500);
  const fit = () =>
    viewer.evaluate((el) => {
      const canvas = el.querySelector('canvas')!;
      return { frame: canvas.parentElement!.clientWidth, width: canvas.getBoundingClientRect().width, height: canvas.getBoundingClientRect().height, window: window.innerHeight };
    });
  // Desktop default, "Fit page": the whole page fits in 85% of the window height, narrower than the viewer.
  await expect.poll(async () => { const f = await fit(); return Math.abs(f.height - Math.floor(f.window * 0.85)) <= 1 && f.width < f.frame; }).toBe(true);
  // "Fit width": the page is as wide as the viewer (and taller than the window allows).
  await viewer.getByRole('button', { name: ar.lecture.viewer.fitWidth }).click();
  await expect.poll(async () => { const f = await fit(); return Math.abs(f.frame - f.width) <= 1; }).toBe(true);
  await viewer.getByRole('button', { name: ar.lecture.viewer.fitPage }).click();
  await expect.poll(async () => { const f = await fit(); return f.width < f.frame; }).toBe(true);

  await viewer.getByRole('button', { name: ar.lecture.viewer.next }).click();
  await expect(viewer.getByText(fill(ar.lecture.viewer.page, { page: 2, total: 2 }))).toBeVisible();
  const page2 = fill(ar.lecture.viewer.pageImage, { page: 2, total: 2, name });
  await expect.poll(() => inkedPixels(page, page2)).toBeGreaterThan(500);
  // Keyboard, in reading direction (RTL: the right arrow goes back).
  await viewer.focus();
  await page.keyboard.press('ArrowRight');
  await expect(viewer.getByText(fill(ar.lecture.viewer.page, { page: 1, total: 2 }))).toBeVisible();
  await page.keyboard.press('End');
  await expect(viewer.getByText(fill(ar.lecture.viewer.page, { page: 2, total: 2 }))).toBeVisible();

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: ar.lecture.file.download }).click()]);
  expect(download.suggestedFilename()).toBe(`${name}.pdf`);
  expect(readFileSync(await download.path()).equals(pdf)).toBe(true);
  expect(api.unhandled).toEqual([]);
});

test('a damaged PDF falls back to the icon with a message; download still works', async ({ page }) => {
  const en = locales.en;
  const { course } = await setup(page, 'en', (courseId) => [
    lecture(courseId, 1, { lecture_name: 'Broken scan', file: { ext: 'pdf', body: Buffer.from('%PDF-1.7\nthis is not really a pdf\n%%EOF') } }),
  ]);
  await page.goto(urlOf(lecture(course.course_id, 1, {})));
  await expect(page.getByText(en.lecture.file.unreadable)).toBeVisible();
  await expect(page.getByRole('button', { name: en.lecture.file.open })).toHaveCount(0);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: en.lecture.file.download }).click()]);
  expect(download.suggestedFilename()).toBe('Broken scan.pdf');
});

for (const lang of ['ar', 'en'] as const) {
  test(`summary (${lang}): table scrolls inside the page, each block has its own direction, exports are named after the lecture`, async ({ page }) => {
    const t = locales[lang];
    const name = lang === 'ar' ? 'المتطلبات: الجزء الأول' : 'Requirements: part 1';
    const { course, loaded } = await setup(page, lang, (courseId) => [
      lecture(courseId, 1, { lecture_name: name, file: { ext: 'docx', body: Buffer.from('PK fake docx') }, summary: sampleSummary(lang) }),
    ]);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(urlOf(lecture(course.course_id, 1, {})));

    await expect(page.getByRole('heading', { level: 4, name: lang === 'ar' ? 'نظرة عامة' : 'Overview' })).toBeVisible();
    const table = page.getByRole('region', { name: t.lecture.summary.table });
    await expect(table.getByRole('cell', { name: lang === 'ar' ? 'وظيفية' : 'Functional', exact: true })).toBeVisible();
    // The table scrolls inside its own box; the page itself does not scroll sideways.
    expect(await table.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    const direction = (text: string) => page.getByText(text, { exact: false }).first().evaluate((el) => getComputedStyle(el).direction);
    const [own, other] = lang === 'ar' ? ['تتناول هذه المحاضرة', 'Requirements engineering defines'] : ['This lecture covers', 'تحدد هندسة المتطلبات'];
    expect(await direction(own)).toBe(lang === 'ar' ? 'rtl' : 'ltr');
    expect(await direction(other)).toBe(lang === 'ar' ? 'ltr' : 'rtl');
    expect(await page.locator('code').first().evaluate((el) => getComputedStyle(el).direction)).toBe('ltr');
    const link = page.getByRole('link', { name: lang === 'ar' ? /دليل IEEE 830/ : /IEEE 830 guide/ });
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');

    const safe = name.replace(':', '');
    for (const [label, ext] of [
      [t.lecture.summary.export.pdf, 'pdf'],
      [t.lecture.summary.export.word, 'docx'],
    ] as const) {
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: label }).click()]);
      expect(download.suggestedFilename()).toBe(`${fill(t.lecture.summary.export.fileName, { name: safe })}.${ext}`);
    }
    expect(loaded('markdown')).toBe(true);
    expect(loaded('pdfjs') || loaded('worker')).toBe(false);
  });
}

// Lists and quotes in every mix: Arabic, English, nested both ways, ordered, task list, a quote
// holding a list. Each block's expected direction is in its first word.
const LIST_SUMMARY = [
  '## قوائم',
  '',
  '- عربي: بند أول',
  '- عربي: بند ثانٍ',
  '  - English nested item',
  '  - second nested',
  '',
  '1. English ordered',
  '2. عربي في قائمة إنجليزية',
  '   1. عربي متداخل',
  '',
  '- [x] عربي: مهمة منجزة',
  '- [ ] عربي: مهمة باقية',
  '',
  '> عربي: اقتباس',
  '>',
  '> - English inside a quote',
  '',
  '> English quote',
].join('\n');

for (const lang of ['ar', 'en'] as const) {
  test(`summary (${lang}): lists and quotes put their bullets, padding and border on their own start side`, async ({ page }) => {
    const { course } = await setup(page, lang, (courseId) => [
      lecture(courseId, 1, { file: { ext: 'docx', body: Buffer.from('PK fake docx') }, summary: LIST_SUMMARY }),
    ]);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(urlOf(lecture(course.course_id, 1, {})));
    const summary = page.locator('section[aria-labelledby="lecture-summary-title"]');
    await expect(summary.getByRole('heading', { level: 4, name: 'قوائم' })).toBeVisible();

    const blocks = await summary.locator('ul, ol, blockquote').evaluateAll((elements) =>
      elements.map((el) => {
        const style = getComputedStyle(el);
        const first = (el.textContent ?? '').trim().split(/\s/)[0];
        const items = [...el.children].filter((child) => child.tagName === 'LI').map((li) => getComputedStyle(li).direction);
        return {
          tag: el.tagName,
          first,
          direction: style.direction,
          padLeft: parseFloat(style.paddingLeft),
          padRight: parseFloat(style.paddingRight),
          borderLeft: parseFloat(style.borderLeftWidth),
          borderRight: parseFloat(style.borderRightWidth),
          items,
          task: el.querySelector(':scope > li > input[type=checkbox]') !== null,
        };
      }),
    );
    expect(blocks.map((b) => `${b.tag}:${b.first}`)).toEqual([
      'UL:عربي:', 'UL:English', 'OL:English', 'OL:عربي', 'UL:عربي:', 'BLOCKQUOTE:عربي:', 'UL:English', 'BLOCKQUOTE:English',
    ]);
    for (const b of blocks) {
      const rtl = /[\u0600-\u06FF]/.test(b.first);
      expect(b.direction, `${b.tag} "${b.first}"`).toBe(rtl ? 'rtl' : 'ltr');
      // The bullet sits in the start padding of its own item's direction: every item follows its list.
      for (const item of b.items) expect(item, `${b.tag} "${b.first}" item`).toBe(b.direction);
      const [start, end] = rtl ? [b.padRight, b.padLeft] : [b.padLeft, b.padRight];
      if (b.tag === 'BLOCKQUOTE') {
        const [startBorder, endBorder] = rtl ? [b.borderRight, b.borderLeft] : [b.borderLeft, b.borderRight];
        expect([startBorder > 0, endBorder, start > 0, end], `${b.tag} "${b.first}"`).toEqual([true, 0, true, 0]);
      } else if (b.task) {
        expect([start, end], `task list "${b.first}"`).toEqual([0, 0]);
      } else {
        expect([start > 0, end], `${b.tag} "${b.first}"`).toEqual([true, 0]);
      }
    }
    // The checkboxes of the task list stay inside the summary card, on the list's start side.
    const card = (await summary.boundingBox())!;
    for (const box of await summary.getByRole('checkbox').all()) {
      const rect = (await box.boundingBox())!;
      expect(rect.x).toBeGreaterThanOrEqual(card.x);
      expect(rect.x + rect.width).toBeLessThanOrEqual(card.x + card.width);
    }
    await expect(summary.getByRole('checkbox')).toHaveCount(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

test('DOCX and PPTX: icon only, the file is not fetched and pdf.js is never loaded; download keeps the extension', async ({ page }) => {
  const en = locales.en;
  const { course, requested, loaded } = await setup(page, 'en', (courseId) => [
    lecture(courseId, 1, { lecture_name: 'Design patterns', file: { ext: 'docx', body: Buffer.from('PK docx bytes') } }),
    lecture(courseId, 2, { lecture_name: 'Slides week 2', file: { ext: 'pptx', body: Buffer.from('PK pptx bytes') }, summary_status: 'PROCESSING', created_at: new Date().toISOString() }),
  ]);
  await page.goto(urlOf(lecture(course.course_id, 1, {})));
  await expect(page.getByText(en.lecture.file.type.docx)).toBeVisible();
  await expect(page.getByText(en.lecture.file.noPreview)).toBeVisible();
  expect(requested.some((p) => p.startsWith('/api/media/'))).toBe(false);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: en.lecture.file.download }).click()]);
  expect(download.suggestedFilename()).toBe('Design patterns.docx');

  await page.goto(urlOf(lecture(course.course_id, 2, {})));
  await expect(page.getByText(en.lecture.file.type.pptx)).toBeVisible();
  await expect(page.getByText(en.lecture.progress.preparing)).toBeVisible();
  expect(loaded('pdfjs') || loaded('worker')).toBe(false);
});

test('markdown and pdf.js load only on the lecture page that needs them; pdf.js assets are served locally', async ({ page }) => {
  const { course, requested, loaded } = await setup(page, 'en', (courseId) => [
    lecture(courseId, 1, { lecture_name: 'Processing PDF', summary_status: 'PROCESSING', created_at: new Date().toISOString() }),
  ]);
  for (const path of ['/', '/courses', `/courses/${course.course_id}`, '/settings']) {
    await page.goto(path);
    await expect(page.getByRole('main')).toBeVisible();
    await page.waitForLoadState('networkidle');
  }
  expect(loaded('markdown') || loaded('pdfjs') || loaded('worker')).toBe(false);
  expect(requested.some((p) => p.startsWith('/pdfjs/'))).toBe(false);

  // A PDF lecture that is still processing: pdf.js for the thumbnail, but no summary, so no markdown.
  await page.goto(urlOf(lecture(course.course_id, 1, {})));
  await expect(page.getByText(locales.en.lecture.progress.preparing)).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(loaded('pdfjs')).toBe(true);
  expect(loaded('markdown')).toBe(false);

  for (const asset of ['/pdfjs/cmaps/Adobe-Japan1-UCS2.bcmap', '/pdfjs/standard_fonts/LiberationSans-Regular.ttf', '/pdfjs/wasm/openjpeg.wasm', '/pdfjs/iccs/CGATS001Compat-v2-micro.icc']) {
    const response = await page.request.get(asset);
    expect(response.status(), asset).toBe(200);
    expect(response.headers()['content-type'] ?? '', asset).not.toContain('text/html');
  }
});

/** The canvas's pixels (RGBA), as plain numbers. */
const canvasPixels = (page: Page, name: string) =>
  page.getByRole('img', { name, exact: true }).evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    return { width: canvas.width, height: canvas.height, data: Array.from(data) };
  });

test('pdf.js draws the same pixels in Arabic and English (the page direction must not reach the canvas)', async ({ browser }) => {
  test.slow(); // copies every pixel out of the browser: over 30 s on a busy machine
  const pdf = await makeLecturePdf(browser);
  const shots: Record<Lang, { thumb: Awaited<ReturnType<typeof canvasPixels>>; page2: Awaited<ReturnType<typeof canvasPixels>> }> = {} as never;
  for (const lang of ['ar', 'en'] as const) {
    const t = locales[lang];
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const name = 'Lecture';
    const { course } = await setup(page, lang, (courseId) => [lecture(courseId, 1, { lecture_name: name, file: { ext: 'pdf', body: pdf } })]);
    await page.goto(urlOf(lecture(course.course_id, 1, {})));
    const thumbName = fill(t.lecture.file.thumbnail, { name });
    await expect.poll(() => inkedPixels(page, thumbName)).toBeGreaterThan(500);
    const thumb = await canvasPixels(page, thumbName);
    await page.getByRole('button', { name: t.lecture.file.open }).click();
    await page.getByRole('button', { name: t.lecture.viewer.next }).click();
    const page2Name = fill(t.lecture.viewer.pageImage, { page: 2, total: 2, name });
    await expect.poll(() => inkedPixels(page, page2Name)).toBeGreaterThan(500);
    await page.waitForTimeout(300);
    shots[lang] = { thumb, page2: await canvasPixels(page, page2Name) };
    await context.close();
  }
  for (const key of ['thumb', 'page2'] as const) {
    const [a, b] = [shots.ar[key], shots.en[key]];
    expect([a.width, a.height], key).toEqual([b.width, b.height]);
    let differing = 0;
    for (let i = 0; i < a.data.length; i += 4) {
      if (Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]) > 30) differing += 1;
    }
    expect(differing, `${key}: pixels that differ between AR and EN`).toBe(0);
  }
});

// The thumbnail is optional work: it must not compete with the lecture's own content.
test('the PDF and pdf.js are requested only after the title has painted, the summary has rendered and the LCP', async ({ page, browser }) => {
  const pdf = await makeLecturePdf(browser);
  const name = 'مقدمة في هندسة المتطلبات';
  // When the title is inserted, wait two frames: then that frame has been painted. Also record when
  // the summary's first heading appears, and the browser's own LCP timestamp.
  await page.addInitScript(() => {
    const w = window as unknown as { __titlePainted?: number; __summaryRendered?: number; __lcp?: number };
    new MutationObserver(() => {
      if (w.__titlePainted === undefined && document.getElementById('lecture-title')) {
        w.__titlePainted = -1;
        requestAnimationFrame(() => requestAnimationFrame(() => (w.__titlePainted = performance.now())));
      }
      if (w.__summaryRendered === undefined && document.querySelector('section[aria-labelledby="lecture-summary-title"] h4')) w.__summaryRendered = performance.now();
    }).observe(document, { childList: true, subtree: true });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) w.__lcp = entry.startTime;
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  });
  const { course } = await setup(page, 'ar', (courseId) => [lecture(courseId, 1, { lecture_name: name, file: { ext: 'pdf', body: pdf }, summary: sampleSummary('ar') })]);
  await page.goto(urlOf(lecture(course.course_id, 1, {})));
  await expect.poll(() => inkedPixels(page, fill(locales.ar.lecture.file.thumbnail, { name }))).toBeGreaterThan(500);
  // Browser timestamps (resource timing), not the test's: a round trip would be slower than a frame.
  const timing = await page.evaluate(() => {
    const started = (pattern: RegExp) => performance.getEntriesByType('resource').find((entry) => pattern.test(entry.name))?.startTime ?? null;
    const w = window as unknown as { __titlePainted?: number; __summaryRendered?: number; __lcp?: number };
    return {
      summaryRendered: w.__summaryRendered ?? null,
      lcp: w.__lcp ?? null,
      titlePainted: w.__titlePainted ?? null,
      pdf: started(/\/api\/media\//),
      pdfjs: started(/\/assets\/pdfDocument-[^/]+\.js$/),
    };
  });
  expect(timing.titlePainted).toBeGreaterThan(0);
  expect(timing.summaryRendered).not.toBeNull();
  expect(timing.lcp).not.toBeNull();
  for (const label of ['pdf', 'pdfjs'] as const) {
    expect(timing[label], `${label} was requested`).not.toBeNull();
    expect(timing[label]!, `${label} requested before the title was painted`).toBeGreaterThanOrEqual(timing.titlePainted!);
    expect(timing[label]!, `${label} requested before the summary rendered`).toBeGreaterThanOrEqual(timing.summaryRendered!);
    expect(timing[label]!, `${label} requested before the LCP`).toBeGreaterThanOrEqual(timing.lcp!);
  }
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 375, height: 812 }]) {
  test(`the thumbnail appears without a layout shift (${viewport.width} px)`, async ({ page, browser }) => {
    const pdf = await makeLecturePdf(browser);
    const name = 'مقدمة في هندسة المتطلبات';
    await page.setViewportSize(viewport);
    await page.addInitScript(() => {
      // Shifts whose source is inside the file card (the summary's own font swap is not this test's).
      const w = window as unknown as { __shifts: Array<{ value: number; nodes: string[] }> };
      w.__shifts = [];
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as Array<PerformanceEntry & { value: number; sources?: Array<{ node?: Node | null }> }>) {
          const inCard = (entry.sources ?? []).map((s) => s.node).filter((node): node is Node => !!node)
            .filter((node) => (node instanceof Element ? node : node.parentElement)?.closest('section[aria-labelledby="lecture-file-title"]'));
          if (inCard.length) w.__shifts.push({ value: entry.value, nodes: inCard.map((node) => node.nodeName) });
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });
    const { course } = await setup(page, 'ar', (courseId) => [lecture(courseId, 1, { lecture_name: name, file: { ext: 'pdf', body: pdf }, summary: sampleSummary('ar') })]);
    // The file comes only once the page and its fonts are there: a late font moves all the text by itself.
    let release = () => {};
    const settled = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/api/media/**', async (route) => {
      await settled;
      await route.fallback();
    });
    await page.goto(urlOf(lecture(course.course_id, 1, {})));
    await expect(page.locator('section[aria-labelledby="lecture-summary-title"] h4').first()).toBeVisible();
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 100)));
      (window as unknown as { __shifts: unknown[] }).__shifts = [];
    });
    release();
    await expect.poll(() => inkedPixels(page, fill(locales.ar.lecture.file.thumbnail, { name }))).toBeGreaterThan(500);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const shifts = await page.evaluate(() => (window as unknown as { __shifts: Array<{ value: number; nodes: string[] }> }).__shifts);
    expect(shifts).toEqual([]);
  });
}

test('"Open" before the page has settled starts the PDF at once', async ({ page, browser }) => {
  const en = locales.en;
  const pdf = await makeLecturePdf(browser);
  // The browser is never idle: the automatic thumbnail never starts.
  await page.addInitScript(() => {
    window.requestIdleCallback = () => 0;
  });
  const { course } = await setup(page, 'en', (courseId) => [lecture(courseId, 1, { lecture_name: 'Joins', file: { ext: 'pdf', body: pdf } })]);
  const media: string[] = [];
  page.on('request', (request) => request.url().includes('/api/media/') && media.push(request.url()));
  await page.goto(urlOf(lecture(course.course_id, 1, {})));
  await expect(page.getByRole('heading', { level: 2, name: 'Joins' })).toBeVisible();
  await page.waitForTimeout(500);
  expect(media).toEqual([]);
  await page.getByRole('button', { name: en.lecture.file.open }).click();
  const page1 = fill(en.lecture.viewer.pageImage, { page: 1, total: 2, name: 'Joins' });
  await expect.poll(() => inkedPixels(page, page1)).toBeGreaterThan(500);
  expect(media).toHaveLength(1);
});

// Stage 2B review: the export buttons used to appear in the title row at that moment, pushing the
// steps down (6 px on desktop; on phones they wrap under the title: 40–80 px).
for (const [lang, viewport] of [['en', { width: 320, height: 640 }], ['ar', { width: 375, height: 812 }], ['en', { width: 1440, height: 900 }]] as const) {
  test(`${lang} ${viewport.width}px: a summary that turns ready on screen does not move the steps above it`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const t = locales[lang];
    const { course, state } = await setup(page, lang, (courseId) => [
      lecture(courseId, 1, { summary_status: 'PROCESSING', created_at: new Date().toISOString(), summary: sampleSummary(lang), file: { ext: 'docx', body: Buffer.from('PK docx') } }),
    ]);
    state.nextStatus.set(lecture(course.course_id, 1, {}).lecture_id, ['PROCESSING', 'READY']);
    await page.goto(urlOf(lecture(course.course_id, 1, {})));
    const steps = page.getByRole('list', { name: t.lecture.progress.label });
    await expect(steps).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const before = await steps.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
    await expect(page.getByRole('region', { name: t.lecture.summary.table })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: t.lecture.summary.export.pdf })).toBeVisible();
    const after = await steps.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
    expect(after).toBeCloseTo(before, 0);
  });
}
