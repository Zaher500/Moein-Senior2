import { expect, test, type Page } from '@playwright/test';
import {
  RAG_DOWN_503,
  fulfillJson,
  locales,
  makeToken,
  mockApi,
  mockCourses,
  mockLectures,
  prepare,
  sampleCourses,
  sampleLectures,
  type Lang,
  type MockApi,
  type Theme,
} from './support';

// Review screenshots, not a test: skipped unless SCREENSHOTS=1.
//   SCREENSHOTS=1 npx playwright test e2e/screenshots.spec.ts
// Files: test-results/screenshots/courses/<viewport>-<lang>-<theme>-<state>.png (git-ignored).
// States named "course-…" are the course page (Checkpoint B).

test.skip(!process.env.SCREENSHOTS, 'set SCREENSHOTS=1 to capture review screenshots');

const VIEWPORTS = { desktop: { width: 1440, height: 900 }, mobile: { width: 375, height: 812 } } as const;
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
  /** Default: every viewport. */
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
    name: 'delete-dialog-503',
    mock: (api, lang) => {
      mockCourses(api, sampleCourses(lang));
      api.on('DELETE /api/courses/:id/delete/', (route) => fulfillJson(route, 503, RAG_DOWN_503));
    },
    ready: async (page, lang) => {
      await page.getByRole('button', { name: locales[lang].courses.card.delete }).first().click();
      await page.getByRole('button', { name: locales[lang].courses.delete.confirm }).click();
      await expect(page.getByRole('alertdialog').getByRole('alert')).toContainText(locales[lang].errors.deleteSearchUnavailable);
    },
  },
];

STATES.push(
  {
    name: 'course-mixed',
    path: COURSE,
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
      await page.getByRole('button', { name: locales[lang].lectures.deleteLabel.replace('{{name}}', name) }).click();
      await page.getByRole('button', { name: locales[lang].lectures.delete.undo }).hover(); // keeps the toast open
    },
  },
);

for (const [viewportName, viewport] of Object.entries(VIEWPORTS)) {
  for (const { lang, theme } of COMBOS) {
    for (const state of STATES.filter((s) => !s.viewports || s.viewports.includes(viewportName as keyof typeof VIEWPORTS))) {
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
