import { expect, test, type Page } from '@playwright/test';
import {
  fromMenu,
  RAG_DOWN_503,
  fulfillJson,
  lecturePageLectures,
  lectureUrl,
  locales,
  makeLecturePdf,
  makeToken,
  mockApi,
  mockCourses,
  mockLectures,
  prepare,
  sampleCourses,
  sampleLectures,
  sampleSummary,
  type Lang,
  type MockApi,
  type Theme,
} from './support';

// Review screenshots, not a test: skipped unless SCREENSHOTS=1.
//   SCREENSHOTS=1 npx playwright test e2e/screenshots.spec.ts
// Files: test-results/screenshots/courses/<viewport>-<lang>-<theme>-<state>.png (git-ignored).
// States named "course-…" are the course page (Checkpoint B), "lecture-…" the lecture page (C).

test.skip(!process.env.SCREENSHOTS, 'set SCREENSHOTS=1 to capture review screenshots');

const VIEWPORTS = { desktop: { width: 1440, height: 900 }, mobile: { width: 375, height: 812 }, narrow: { width: 320, height: 720 } } as const;
const DEFAULT_VIEWPORTS: Array<keyof typeof VIEWPORTS> = ['desktop', 'mobile'];
const COMBOS: Array<{ lang: Lang; theme: Theme }> = [
  { lang: 'ar', theme: 'light' },
  { lang: 'en', theme: 'dark' },
];

interface State {
  name: string;
  /** Runs before the page loads (init scripts). */
  before?: (page: Page) => Promise<void>;
  /** Default /courses. */
  path?: string;
  /** Default: desktop and mobile. */
  viewports?: Array<keyof typeof VIEWPORTS>;
  /** Capture the whole page (default: true unless the name has "dialog"). */
  fullPage?: boolean;
  mock: (api: MockApi, lang: Lang) => void;
  ready: (page: Page, lang: Lang) => Promise<void>;
}

const COURSE = `/courses/${sampleCourses('en')[0].course_id}`;
const EMPTY_COURSE = `/courses/${sampleCourses('en')[3].course_id}`;
const coursePage = (api: MockApi, lang: Lang) => {
  const courses = mockCourses(api, sampleCourses(lang));
  return mockLectures(api, courses, sampleLectures(lang, courses.courses[0].course_id));
};
const pdf = { name: 'Week 6 - Testing.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 screenshot') };
/**
 * Chromium fires no XHR upload events for requests Playwright intercepts (the body never reaches a
 * network). Dispatch what a real network would: progress up to `percent`, then "load" if `sent`.
 */
async function simulateUploadEvents(page: Page, percent: number, sent: boolean) {
  await page.addInitScript(
    ({ percent, sent }) => {
      const send = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.send = function patchedSend(this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null) {
        send.call(this, body);
        const total = 2_400_000;
        this.upload.dispatchEvent(new ProgressEvent('progress', { lengthComputable: true, loaded: (total * percent) / 100, total }));
        if (sent) this.upload.dispatchEvent(new ProgressEvent('load', { lengthComputable: true, loaded: total, total }));
      };
    },
    { percent, sent },
  );
}

async function chooseFile(page: Page, lang: Lang) {
  await page.getByRole('button', { name: locales[lang].lectures.upload.action }).click();
  await page.getByLabel(locales[lang].lectures.upload.file).setInputFiles(pdf);
  await page.getByRole('button', { name: locales[lang].lectures.upload.submit, exact: true }).click();
}

const STATES: State[] = [
  {
    name: 'list',
    mock: (api, lang) => mockCourses(api, sampleCourses(lang)),
    ready: async (page, lang) => {
      await expect(page.getByRole('link', { name: sampleCourses(lang)[0].course_name, exact: true })).toBeVisible();
    },
  },
  {
    name: 'empty',
    mock: (api) => mockCourses(api, []),
    ready: async (page, lang) => {
      await expect(page.getByRole('heading', { level: 2, name: locales[lang].courses.empty.title })).toBeVisible();
    },
  },
  {
    name: 'error',
    mock: (api) => api.on('GET /api/courses/', (route) => fulfillJson(route, 503, { error: 'Cannot connect to service' })),
    ready: async (page, lang) => {
      // The query retries twice (1 s, 2 s) before showing the error.
      await expect(page.getByRole('alert')).toContainText(locales[lang].courses.loadError, { timeout: 10_000 });
    },
  },
  {
    name: 'create-dialog',
    mock: (api, lang) => mockCourses(api, sampleCourses(lang)),
    ready: async (page, lang) => {
      await page.getByRole('button', { name: locales[lang].courses.add, exact: true }).click();
      await page.getByLabel(locales[lang].courses.form.name).fill(lang === 'ar' ? 'أمن المعلومات' : 'Information security');
      await expect(page.getByRole('dialog')).toBeVisible();
    },
  },
  {
    name: 'course-delete-failed-503',
    mock: (api, lang) => {
      mockCourses(api, sampleCourses(lang));
      api.on('DELETE /api/courses/:id/delete/', (route) => fulfillJson(route, 503, RAG_DOWN_503));
    },
    ready: async (page, lang) => {
      const name = sampleCourses(lang)[0].course_name;
      await fromMenu(page, lang, name, locales[lang].courses.card.delete);
      await page.getByRole('alertdialog').getByRole('button', { name: locales[lang].common.delete }).click();
      // The undo toast; its X sends the DELETE now, which fails: the card is back, with Retry.
      await page.getByRole('button', { name: locales[lang].common.dismiss }).click();
      await expect(page.getByText(locales[lang].courses.delete.failed.replace('{{name}}', name))).toBeVisible();
    },
  },
];

STATES.push(
  {
    name: 'course-mixed',
    path: COURSE,
    viewports: ['desktop', 'mobile', 'narrow'],
    mock: coursePage,
    ready: async (page, lang) => {
      await expect(page.getByText(locales[lang].lectures.status.stuck)).toBeVisible();
    },
  },
  {
    name: 'course-empty',
    path: EMPTY_COURSE,
    viewports: ['desktop'],
    mock: coursePage,
    ready: async (page, lang) => {
      await expect(page.getByText(locales[lang].lectures.empty.title)).toBeVisible();
    },
  },
  {
    name: 'course-upload-dialog-in-progress',
    path: COURSE,
    viewports: ['desktop'],
    before: (page) => simulateUploadEvents(page, 62, false),
    mock: (api, lang) => {
      coursePage(api, lang);
      api.on('POST /api/courses/:id/lectures/upload/', () => new Promise(() => {})); // never answers
    },
    ready: async (page, lang) => {
      await chooseFile(page, lang);
      await expect(page.getByRole('progressbar')).toBeVisible();
    },
  },
  {
    name: 'course-upload-dialog-unknown-outcome',
    path: COURSE,
    viewports: ['desktop'],
    before: (page) => simulateUploadEvents(page, 100, true),
    mock: (api, lang) => {
      coursePage(api, lang);
      api.on('POST /api/courses/:id/lectures/upload/', (route) => route.fulfill({ status: 500, contentType: 'text/html', body: '<h1>Server Error (500)</h1>' }));
    },
    ready: async (page, lang) => {
      await chooseFile(page, lang);
      await expect(page.getByText(locales[lang].lectures.upload.unknown.split('{{')[0])).toBeVisible();
    },
  },
  {
    name: 'course-undo-toast',
    path: COURSE,
    viewports: ['desktop'],
    fullPage: false,
    mock: coursePage,
    ready: async (page, lang) => {
      const name = sampleLectures(lang, '')[1].lecture_name;
      await fromMenu(page, lang, name, locales[lang].courses.card.delete);
      await page.getByRole('alertdialog').getByRole('button', { name: locales[lang].common.delete }).click();
      await page.getByRole('button', { name: locales[lang].lectures.delete.undo }).hover(); // keeps the toast open
    },
  },
  {
    name: 'course-delete-undo-toast',
    path: COURSE,
    fullPage: false,
    mock: coursePage,
    ready: async (page, lang) => {
      const t = locales[lang];
      const name = sampleCourses(lang)[0].course_name;
      await page.getByRole('button', { name: t.courses.card.deleteLabel.replace('{{name}}', name) }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: t.common.delete }).click();
      await expect(page).toHaveURL(/\/courses$/);
      await page.getByRole('button', { name: t.lectures.delete.undo }).hover(); // keeps the toast open
    },
  },
);

// Lecture page states (a real PDF, printed by the browser once per worker).
let lecturePdf: Buffer = Buffer.alloc(0);
test.beforeAll(async ({ browser }) => {
  lecturePdf = await makeLecturePdf(browser);
});
const [PDF_LECTURE, DOCX_LECTURE, FAILED_LECTURE, PROCESSING_LECTURE] = lecturePageLectures('en', sampleCourses('en')[0].course_id, Buffer.alloc(0));
const lecturePage = (api: MockApi, lang: Lang) => {
  const courses = mockCourses(api, sampleCourses(lang));
  mockLectures(api, courses, lecturePageLectures(lang, courses.courses[0].course_id, lecturePdf));
};
const thumbnailDrawn = async (page: Page, lang: Lang) => {
  await expect(page.getByRole('button', { name: locales[lang].lecture.file.open })).toBeVisible();
  await expect(page.getByRole('region', { name: locales[lang].lecture.summary.table })).toBeVisible();
  await page.waitForLoadState('networkidle');
};
STATES.push(
  { name: 'lecture-pdf-ready', path: lectureUrl(PDF_LECTURE), mock: lecturePage, ready: thumbnailDrawn },
  ...(
    [
      ['lecture-pdf-viewer-page1', 1, false],
      ['lecture-pdf-viewer-page2', 2, false],
      ['lecture-pdf-viewer-fit-width', 1, true],
    ] as const
  ).map(([name, pageNumber, fitWidth]): State => ({
    name,
    path: lectureUrl(PDF_LECTURE),
    viewports: ['desktop'],
    mock: lecturePage,
    ready: async (page, lang) => {
      const t = locales[lang].lecture.viewer;
      await thumbnailDrawn(page, lang);
      await page.getByRole('button', { name: locales[lang].lecture.file.open }).click();
      if (pageNumber === 2) await page.getByRole('button', { name: t.next }).click();
      if (fitWidth) await page.getByRole('button', { name: t.fitWidth }).click();
      await expect(page.getByText(t.page.replace('{{page}}', String(pageNumber)).replace('{{total}}', '2'))).toBeVisible();
      await page.waitForTimeout(300); // let pdf.js finish drawing the page
    },
  })),
  {
    name: 'lecture-docx',
    path: lectureUrl(DOCX_LECTURE),
    viewports: ['desktop'],
    mock: lecturePage,
    ready: async (page, lang) => {
      await expect(page.getByRole('region', { name: locales[lang].lecture.summary.table })).toBeVisible();
    },
  },
  {
    name: 'lecture-processing',
    path: lectureUrl(PROCESSING_LECTURE),
    viewports: ['desktop'],
    mock: lecturePage,
    ready: async (page, lang) => {
      await expect(page.getByText(locales[lang].lecture.progress.preparing)).toBeVisible();
      await expect(page.getByRole('button', { name: locales[lang].lecture.file.open })).toBeVisible();
    },
  },
  {
    // Uploaded 3 hours ago and a check still says PROCESSING: "Taking longer" in the preparing step.
    name: 'lecture-taking-longer',
    path: lectureUrl(PROCESSING_LECTURE),
    mock: (api, lang) => {
      const courses = mockCourses(api, sampleCourses(lang));
      const lectures = lecturePageLectures(lang, courses.courses[0].course_id, lecturePdf);
      lectures[3].created_at = new Date(Date.now() - 3 * 3_600_000).toISOString();
      mockLectures(api, courses, lectures);
    },
    ready: async (page, lang) => {
      await expect(page.getByText(locales[lang].lecture.progress.preparing)).toBeVisible();
      await expect(page.getByText(locales[lang].lectures.status.stuck).last()).toBeVisible();
    },
  },
  {
    // The summary became ready while the page was open: every step done, the summary below.
    name: 'lecture-ready-reveal',
    path: lectureUrl(PROCESSING_LECTURE),
    mock: (api, lang) => {
      const courses = mockCourses(api, sampleCourses(lang));
      const lectures = lecturePageLectures(lang, courses.courses[0].course_id, lecturePdf);
      lectures[3].summary = sampleSummary(lang);
      const state = mockLectures(api, courses, lectures);
      state.nextStatus.set(lectures[3].lecture_id, ['READY']);
    },
    ready: async (page, lang) => {
      await expect(page.getByRole('region', { name: locales[lang].lecture.summary.table })).toBeVisible({ timeout: 10_000 });
      await expect(page.getByText(locales[lang].lecture.progress.ready)).toBeVisible();
      await page.waitForTimeout(600); // the reveal's end
    },
  },
  {
    name: 'lecture-failed',
    path: lectureUrl(FAILED_LECTURE),
    viewports: ['desktop'],
    mock: lecturePage,
    ready: async (page, lang) => {
      await expect(page.getByRole('heading', { level: 4, name: locales[lang].lecture.failed.title })).toBeVisible();
      await expect(page.getByRole('button', { name: locales[lang].lecture.file.open })).toBeVisible();
    },
  },
);

for (const [viewportName, viewport] of Object.entries(VIEWPORTS)) {
  for (const { lang, theme } of COMBOS) {
    for (const state of STATES.filter((s) => (s.viewports ?? DEFAULT_VIEWPORTS).includes(viewportName as keyof typeof VIEWPORTS))) {
      test(`${viewportName} ${lang} ${theme}: ${state.name}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        const api = await mockApi(page);
        state.mock(api, lang);
        await prepare(page, { lang, theme, token: makeToken('sara') });
        await state.before?.(page);
        await page.goto(state.path ?? '/courses');
        await state.ready(page, lang);
        await page.screenshot({
          path: `test-results/screenshots/courses/${viewportName}-${lang}-${theme}-${state.name}.png`,
          fullPage: state.fullPage ?? !state.name.includes('dialog'),
        });
        expect(api.unhandled).toEqual([]);
      });
    }
  }
}
