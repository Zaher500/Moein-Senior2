import { expect, test, type Page } from '@playwright/test';
import { homeTexts as texts, mockHome } from './homeSupport';
import { locales, makeToken, mockApi, prepare, type Lang, type MockApi, type Theme } from './support';

const circles = (page: Page) => page.locator('[data-task] > button');

async function open(page: Page, lang: Lang, theme: Theme = 'light', mock: (api: MockApi) => void = (api) => void mockHome(api, lang)) {
  const api = await mockApi(page);
  mock(api);
  await prepare(page, { lang, theme, token: makeToken('sara') });
  await page.goto('/');
  return { api, t: texts[lang] };
}
const tops = (page: Page) => page.evaluate(() => [...document.querySelectorAll('[data-home]')].map((part) => [part.getAttribute('data-home'), Math.round(part.getBoundingClientRect().x), Math.round(part.getBoundingClientRect().y)] as const));

for (const lang of ['ar', 'en'] as const) {
  test(`${lang}: wide: tasks and quizzes beside courses and progress; phones: one under the other, nothing wider than the page`, async ({ page }) => {
    const { t } = await open(page, lang);
    await expect(circles(page)).toHaveCount(3);
    await expect(page.locator('[data-home=progress]')).toBeVisible();
    await expect(page.locator('[data-home=quizzes] li')).toHaveCount(3);
    await expect(page.locator('[data-home=courses] li')).toHaveCount(4);
    await expect(page.getByRole('link', { name: t.ask })).toBeVisible();
    const wide = Object.fromEntries((await tops(page)).map(([name, x, y]) => [name, { x, y }]));
    expect(wide.tasks.y).toBe(wide.courses.y);
    expect(wide.tasks.x > wide.courses.x).toBe(lang === 'ar');
    expect(wide.quizzes.x > wide.progress.x).toBe(lang === 'ar');
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 720 });
      const parts = [...(await tops(page))].sort((a, b) => a[2] - b[2]).map(([name]) => name);
      expect(parts).toEqual(['tasks', 'quizzes', 'courses', 'progress']);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    }
  });
}

test('a task is marked on the home page, and is marked on the page of the plans too', async ({ page }) => {
  await open(page, 'en');
  await circles(page).nth(1).click();
  await expect(circles(page).nth(1)).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('link', { name: locales.en.nav.studyPlans }).click();
  await expect(circles(page).nth(1)).toHaveAttribute('aria-pressed', 'true');
});

test('one service is down: only its part says so', async ({ page }) => {
  const { t } = await open(page, 'en', 'light', (api) => (mockHome(api, 'en').quizzes.down = true));
  await expect(page.getByText(t.quizzesError)).toBeVisible();
  await expect(circles(page)).toHaveCount(3);
  await expect(page.locator('[data-home=courses] li')).toHaveCount(4);
  await expect(page.getByText(t.tasksError)).toHaveCount(0);
});

test('the study plans never answer: the quizzes and the progress come all the same', async ({ page }) => {
  await open(page, 'en', 'light', (api) => {
    mockHome(api, 'en');
    api.on('GET /api/study-plans/', () => new Promise(() => {}));
  });
  await expect(page.locator('[data-home=courses] li')).toHaveCount(4);
  await expect(page.locator('[data-home=quizzes] li')).toHaveCount(3, { timeout: 3000 });
  await expect(page.locator('[data-home=progress]')).toBeVisible();
});

test('a new student sees one card, and never the empty parts before it', async ({ page }) => {
  const api = await mockApi(page);
  api.on('GET /api/courses/', async (route) => {
    await page.waitForTimeout(600);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ count: 0, courses: [] }) });
  });
  await prepare(page, { lang: 'en', token: makeToken('sara') });
  await page.goto('/');
  await page.locator('[data-home=quizzes]').waitFor();
  await page.waitForTimeout(300);
  await expect(page.getByText(texts.en.noPlan)).toHaveCount(0);
  await expect(page.getByText(texts.en.noQuizzes)).toHaveCount(0);
  await expect(page.getByRole('button', { name: texts.en.first.title })).toBeVisible();
  await expect(page.locator('[data-home]')).toHaveCount(1);
  await page.getByRole('button', { name: texts.en.first.title }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});
