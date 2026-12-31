import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import googleAr from '../src/features/auth/locales/google.ar.json' with { type: 'json' };
import googleEn from '../src/features/auth/locales/google.en.json' with { type: 'json' };
import { field, mockAccount, settingsTexts } from './accountSupport';
import { fakeGoogleScript, googleCredential, locales, makeToken, mockApi, prepare, STUDENT, type Lang, type Theme } from './support';

// "Confirm with Google" in Settings, on the development server (playwright.config.ts) with a stand-in for Google's
// script. Its button gives the credential in window.credential; without one, its window was closed again.
const texts = { ar: googleAr.auth.google.confirm, en: googleEn.auth.google.confirm } as const;
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

async function open(page: Page, { lang = 'en', theme = 'light' }: { lang?: Lang; theme?: Theme } = {}) {
  const api = await mockApi(page);
  const account = mockAccount(api);
  account.google = 'google-1';
  await page.context().route('https://accounts.google.com/**', (route) => route.fulfill({ contentType: 'text/javascript', body: fakeGoogleScript(googleCredential('google-1')) }));
  await prepare(page, { lang, theme, token: makeToken(STUDENT.username) });
  await page.goto('/login'); // the session is there already
  await page.evaluate((userId) => localStorage.setItem('moein.google', JSON.stringify({ userId, sub: 'google-1' })), `id-${STUDENT.username}`);
  await page.goto('/settings');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  api.calls.length = 0;
  const s = settingsTexts[lang];
  return {
    api,
    account,
    s,
    c: texts[lang],
    dialog: page.locator('dialog'),
    google: page.locator('dialog').getByRole('button', { name: /Google/ }),
    button: (name: string) => page.locator('dialog').getByRole('button', { name, exact: true }),
    choose: (sub: string | null) => page.evaluate((value) => void ((window as unknown as { credential: string | null }).credential = value), sub && googleCredential(sub)),
  };
}
/** Without the bell, which asks by itself. */
const sent = (api: { calls: string[] }) => api.calls.filter((call) => !call.includes('/notifications/'));
const openRow = (page: Page, name: 'email' | 'password') => page.locator(`#settings-row-${name}-button`).click();
const openDelete = (page: Page, s: (typeof settingsTexts)[Lang]) => page.getByRole('button', { name: s.delete.open, exact: true }).click();

for (const lang of ['ar', 'en'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    for (const width of [1440, 320]) {
      test(`axe, width, and nothing moves: ${lang} ${theme} ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        const { s, c, dialog, google, button, choose } = await open(page, { lang, theme });
        const check = async (state: string) => {
          const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
          expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`), state).toEqual([]);
          expect(await dialog.evaluate((node) => node.scrollWidth - node.clientWidth), state).toBeLessThanOrEqual(0);
        };
        await openRow(page, 'password');
        await google.waitFor();
        await check('the password dialog');
        const before = await field(page, 'password-password').boundingBox();
        await choose('google-2');
        await google.click();
        await expect(page.getByRole('alert')).toHaveText(c.other);
        await check('another account');
        await choose('google-1');
        await google.click();
        await expect(page.getByText(c.done)).toBeVisible();
        const after = await field(page, 'password-password').boundingBox();
        if (width === 1440) expect(after).toEqual(before); // one line: as tall as the button
        await check('confirmed');
        await page.keyboard.press('Escape');

        await openRow(page, 'email');
        await google.waitFor();
        await field(page, 'email').fill('new@example.com');
        await button(s.save).click();
        await expect(page.getByRole('alert')).toHaveText(c.first);
        await expect(field(page, 'current')).toBeFocused();
        await check('the email dialog, not confirmed');
        await page.keyboard.press('Escape');

        await openDelete(page, s);
        await google.waitFor();
        await check('the delete dialog');
      });
    }
  }
}

test('email, password, delete: confirm, then press the button; a reload keeps the Google session', async ({ page }) => {
  const { api, account, s, c, google, button, choose } = await open(page);
  await page.reload();
  api.calls.length = 0;
  await openRow(page, 'email');
  await google.waitFor(); // the script sets the first credential
  await choose(null);
  await google.click(); // the window is closed
  await choose('google-2');
  await google.click();
  await expect(page.getByRole('alert')).toHaveText(c.other);
  expect(sent(api)).toEqual([]);
  await field(page, 'email').fill('new@example.com');
  await choose('google-1');
  await google.click();
  await expect(page.getByText(c.done)).toBeVisible();
  expect(account.edits).toEqual([]);
  await button(s.save).click();
  await expect(page.locator('dialog')).toHaveCount(0);
  expect(account.edits).toEqual([{ email: 'new@example.com' }]);

  await openRow(page, 'password');
  await expect(google).toBeVisible(); // the one before was for that dialog
  await google.click();
  await expect(page.getByText(c.done)).toBeVisible();
  await field(page, 'password-password').fill('secret2');
  await field(page, 'password-confirm').fill('secret2');
  await page.keyboard.press('Enter');
  await expect(page.getByText(s.password.saved)).toBeVisible();
  expect(account.password).toBe('secret2');

  await openDelete(page, s);
  await google.click();
  await expect(page.getByText(c.done)).toBeVisible();
  expect(account.deleted).toBe(false);
  await button(s.delete.confirm).click();
  await expect(page.getByText(locales.en.auth.login.deleted)).toBeVisible();
  expect(account.created).toEqual([]);
  expect(api.unhandled).toEqual([]);
  expect(await page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter((key) => key.startsWith('moein.')))).toEqual(['moein.prefs']);
});

test('the confirmation expires after 5 minutes', async ({ page }) => {
  await page.clock.install();
  const { account, s, c, google, button } = await open(page);
  await openDelete(page, s);
  await google.click();
  await expect(page.getByText(c.done)).toBeVisible();
  await page.clock.fastForward('05:01');
  await expect(page.getByRole('alert')).toHaveText(c.expired);
  await button(s.delete.confirm).click();
  await expect(page.getByRole('alert')).toHaveText(c.expired);
  expect(account.deleted).toBe(false);
});

test('another tab logs in with the password, then logs out: this one follows', async ({ page, context }) => {
  const { s, google } = await open(page);
  const other = await context.newPage();
  await mockAccount(await mockApi(other));
  await other.goto('/login');
  await openDelete(page, s);
  await expect(google).toBeVisible();
  await other.evaluate((token) => {
    localStorage.removeItem('moein.google');
    localStorage.setItem('moein.session', token);
  }, `${makeToken(STUDENT.username)}2`);
  await expect(field(page, 'delete-current')).toHaveAttribute('type', 'password');
  await expect(google).toHaveCount(0);
  await other.evaluate(() => localStorage.removeItem('moein.session'));
  await expect(page).toHaveURL(/\/login/);
});

test("Google's script does not load: a short message, trying again brings the button, and nothing goes on without it", async ({ page }) => {
  const { api, s, c, google, button } = await open(page);
  let blocked = true;
  await page.route('https://accounts.google.com/**', (route) => (blocked ? route.abort() : route.fallback()));
  await openDelete(page, s);
  await expect(page.getByText(googleEn.auth.google.notLoaded)).toBeVisible();
  await button(s.delete.confirm).click();
  await expect(page.getByRole('alert')).toHaveText(c.first);
  expect(sent(api)).toEqual([]);
  blocked = false;
  await button(locales.en.common.retry).click();
  await expect(google).toBeVisible();
});
