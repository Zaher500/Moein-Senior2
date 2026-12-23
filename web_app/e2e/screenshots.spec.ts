import { expect, test, type Page } from '@playwright/test';
import { RAG_DOWN_503, fulfillJson, locales, makeToken, mockApi, mockCourses, prepare, sampleCourses, type Lang, type MockApi, type Theme } from './support';

// Review screenshots, not a test: skipped unless SCREENSHOTS=1.
//   SCREENSHOTS=1 npx playwright test e2e/screenshots.spec.ts
// Files: test-results/screenshots/courses/<viewport>-<lang>-<theme>-<state>.png (git-ignored).

test.skip(!process.env.SCREENSHOTS, 'set SCREENSHOTS=1 to capture review screenshots');

const VIEWPORTS = { desktop: { width: 1440, height: 900 }, mobile: { width: 375, height: 812 } } as const;
const COMBOS: Array<{ lang: Lang; theme: Theme }> = [
  { lang: 'ar', theme: 'light' },
  { lang: 'en', theme: 'dark' },
];

interface State {
  name: string;
  mock: (api: MockApi, lang: Lang) => void;
  ready: (page: Page, lang: Lang) => Promise<void>;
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

for (const [viewportName, viewport] of Object.entries(VIEWPORTS)) {
  for (const { lang, theme } of COMBOS) {
    for (const state of STATES) {
      test(`${viewportName} ${lang} ${theme}: ${state.name}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        const api = await mockApi(page);
        state.mock(api, lang);
        await prepare(page, { lang, theme, token: makeToken('sara') });
        await page.goto('/courses');
        await state.ready(page, lang);
        await page.screenshot({
          path: `test-results/screenshots/courses/${viewportName}-${lang}-${theme}-${state.name}.png`,
          fullPage: !state.name.includes('dialog'),
        });
        expect(api.unhandled).toEqual([]);
      });
    }
  }
}
