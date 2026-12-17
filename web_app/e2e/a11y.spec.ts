import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ADMIN, locales, makeToken, mockApi, prepare, type Lang, type Theme } from './support';

// WCAG 2.2 A/AA plus axe best practices; the goal is zero violations on every page.
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

interface PageCase {
  name: string;
  path: string;
  session?: 'student' | 'admin';
  pendingSignup?: boolean;
  viewport?: { width: number; height: number };
  /** Open something before scanning. */
  setup?: (page: Page, lang: Lang) => Promise<void>;
}

const CASES: PageCase[] = [
  { name: 'login', path: '/login' },
  { name: 'sign up', path: '/signup' },
  { name: 'verify email', path: '/verify-email', pendingSignup: true },
  { name: 'home', path: '/', session: 'student' },
  { name: 'coming soon', path: '/courses', session: 'student' },
  { name: 'settings', path: '/settings', session: 'student' },
  { name: 'admin', path: '/admin', session: 'admin' },
  { name: '404', path: '/no-such-page' },
  {
    name: 'account menu open',
    path: '/',
    session: 'student',
    setup: async (page, lang) => {
      await page.getByRole('button', { name: locales[lang].shell.accountMenu }).click();
      await expect(page.getByRole('link', { name: locales[lang].nav.settings }).last()).toBeVisible();
    },
  },
  {
    name: 'drawer open (768 px)',
    path: '/',
    session: 'student',
    viewport: { width: 768, height: 1024 },
    setup: async (page, lang) => {
      await page.getByRole('button', { name: locales[lang].shell.openMenu }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
    },
  },
  {
    name: 'error page (a page chunk failed to load)',
    path: '/no-such-page',
    setup: async () => {},
  },
];

for (const lang of ['ar', 'en'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    for (const c of CASES) {
      test(`axe: ${c.name} — ${lang} ${theme}`, async ({ page }) => {
        await scan(page, c, lang, theme);
      });
    }
  }
}

async function scan(page: Page, c: PageCase, lang: Lang, theme: Theme) {
  const api = await mockApi(page);
  if (c.viewport) await page.setViewportSize(c.viewport);
  const token = c.session === 'admin' ? makeToken(ADMIN.username, 'ADMIN') : c.session ? makeToken('sara') : undefined;
  await prepare(page, { lang, theme, token, pendingEmail: c.pendingSignup ? 'sara@example.com' : undefined });
  if (c.name.startsWith('error page')) {
    // Simulate a deploy that removed an old chunk: the lazy 404 page cannot load.
    await page.route('**/assets/NotFoundPage-*.js', (route) => route.abort());
  }
  await page.goto(c.path);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  if (c.name.startsWith('error page')) {
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(locales[lang].errorPage.title);
  }
  await c.setup?.(page, lang);
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  await expect(page.locator('html')).toHaveAttribute('lang', lang);

  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const summary = results.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
  expect(summary).toEqual([]);
  expect(api.unhandled).toEqual([]);
}
