import { expect, test, type Page } from '@playwright/test';
import { ADMIN, OTP, STUDENT, locales, makeToken, mockApi, prepare, type MockApi } from './support';

const ar = locales.ar;
const h1 = (page: Page) => page.getByRole('heading', { level: 1 });

let api: MockApi;
test.beforeEach(async ({ page }) => {
  api = await mockApi(page);
});
test.afterEach(() => {
  expect(api.unhandled, 'API calls without a mock').toEqual([]);
});

test('login → shell → Settings: theme and language persist across a reload with no flash', async ({ page }) => {
  await prepare(page, { lang: 'ar', theme: 'light' });
  await page.goto('/login');
  await page.getByLabel(ar.auth.login.username).fill(STUDENT.username);
  await page.getByLabel(ar.auth.login.password, { exact: true }).fill(STUDENT.password);
  await page.getByRole('button', { name: ar.auth.login.submit }).click();

  await expect(h1(page)).toHaveText(ar.nav.home);
  await expect(page).toHaveTitle(`${ar.nav.home} | ${ar.app.name}`);
  await page.getByRole('navigation', { name: ar.nav.label }).getByRole('link', { name: ar.nav.settings }).click();
  await expect(h1(page)).toHaveText(ar.nav.settings);

  await page.getByText(ar.appearance.themeDark, { exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByText('English', { exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(h1(page)).toHaveText(locales.en.nav.settings);

  // Record every value <html> takes during the reload: the inline boot script must set the
  // saved theme before the app renders, so "light" never appears (no flash).
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __themes: string[] }).__themes = seen;
    // <html> does not exist yet when init scripts run: watch the whole document.
    new MutationObserver((records) => {
      for (const r of records) if (r.target === document.documentElement) seen.push(document.documentElement.dataset.theme ?? '');
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-theme'] });
  });
  await page.reload();
  await expect(h1(page)).toHaveText(locales.en.nav.settings);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  const themes = await page.evaluate(() => (window as unknown as { __themes: string[] }).__themes);
  expect(themes.length).toBeGreaterThan(0);
  expect(new Set(themes)).toEqual(new Set(['dark']));
  await expect(page.getByRole('radio', { name: locales.en.appearance.themeDark })).toBeChecked();
});

test('sign up → OTP → home', async ({ page }) => {
  let signupBody: Record<string, unknown> = {};
  api.on('POST /api/signup/', (route, body) => {
    signupBody = body;
    return route.fulfill({ json: { message: 'OTP sent successfully', email: body.email } });
  });
  await prepare(page);
  await page.goto('/signup');
  await page.locator('#signup-username').fill('newstudent');
  await page.locator('#signup-email').fill('new@example.com');
  await page.locator('#signup-password').fill(STUDENT.password);
  await page.locator('#signup-confirm').fill(STUDENT.password);
  await page.getByRole('button', { name: ar.auth.signup.submit }).click();

  await expect(page.getByRole('heading', { name: ar.auth.verify.title })).toBeVisible();
  expect(signupBody).toMatchObject({ username: 'newstudent', phone: '' });
  await page.locator('#otp-0').click();
  await page.keyboard.type(OTP);

  await expect(h1(page)).toHaveText(ar.nav.home);
  await expect(page.getByRole('heading', { level: 2 })).toContainText('newstudent');
  expect(api.calls).toEqual(['POST /api/signup/', 'POST /api/verify-otp/', 'POST /api/login/']);
});

test('a 401 on an authenticated request: one logout, one toast, back to login', async ({ page }) => {
  await prepare(page, { token: makeToken(STUDENT.username) });
  await page.goto('/');
  await expect(h1(page)).toHaveText(ar.nav.home);

  // The token is revoked server-side; the next authenticated request gets 401s.
  api.on('GET /api/me/', (route) => route.fulfill({ status: 401, json: { error: 'Token invalid or revoked' } }));
  await page.reload();

  await expect(page.getByRole('heading', { name: ar.auth.login.title })).toBeVisible();
  await expect(page.getByText(ar.auth.sessionExpired)).toHaveCount(1);
  expect(await page.evaluate(() => localStorage.getItem('moein.session'))).toBeNull();
});

test.describe('Arabic font preload', () => {
  const cases = [
    { name: 'first visit, nothing saved (defaults to Arabic): preloads the two Arabic fonts', saved: null, preload: true },
    { name: 'saved Arabic: preloads the two Arabic fonts and uses them', saved: 'ar', preload: true },
    { name: 'saved English: preloads nothing', saved: 'en', preload: false },
  ] as const;
  for (const { name, saved, preload } of cases) {
    test(name, async ({ page }) => {
      const warnings: string[] = [];
      page.on('console', (message) => {
        if (/preload/i.test(message.text())) warnings.push(message.text());
      });
      const fonts: string[] = [];
      page.on('requestfinished', (request) => {
        if (request.resourceType() === 'font') fonts.push(new URL(request.url()).pathname);
      });
      if (saved) await prepare(page, { lang: saved });
      await page.goto('/login');
      await expect(h1(page)).toBeVisible();
      if (!saved) {
        // A real first visit: no preferences were stored before the page loaded.
        await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
      }

      const preloads = await page.locator('link[rel="preload"][as="font"]').evaluateAll((links) =>
        links.map((link) => new URL((link as HTMLLinkElement).href).pathname),
      );
      if (!preload) {
        expect(preloads).toEqual([]);
        return;
      }
      expect(preloads).toHaveLength(2);
      expect(preloads[0]).toMatch(/^\/assets\/readex-pro-arabic-wght-normal-.+\.woff2$/);
      expect(preloads[1]).toMatch(/^\/assets\/ibm-plex-sans-arabic-arabic-400-normal-.+\.woff2$/);
      // Each preloaded file is fetched once (the stylesheet reuses it) and Chrome reports no unused preload.
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(3_500); // Chrome's "preloaded but not used" warning fires ~3 s after load
      for (const href of preloads) expect(fonts.filter((font) => font === href)).toHaveLength(1);
      expect(warnings).toEqual([]);
    });
  }
});

test.describe('at 768 px', () => {
  test.use({ viewport: { width: 768, height: 1024 } });

  test('the navigation drawer works with the keyboard', async ({ page }) => {
    await prepare(page, { token: makeToken(STUDENT.username) });
    await page.goto('/');
    await expect(h1(page)).toHaveText(ar.nav.home);
    const toggle = page.getByRole('button', { name: ar.shell.openMenu });
    const dialog = page.getByRole('dialog', { name: ar.nav.label });

    await page.keyboard.press('Tab'); // skip link
    await expect(page.getByRole('link', { name: ar.shell.skipToContent })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(toggle).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('link', { name: ar.nav.home })).toBeFocused();
    expect(await page.locator('main').evaluate((el) => el.closest('[inert]') !== null)).toBe(true);

    // Focus stays inside: Shift+Tab past the first control wraps to the last, Tab wraps back.
    await page.keyboard.press('Shift+Tab');
    await expect(dialog.getByRole('button', { name: ar.shell.closeMenu })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(dialog.getByRole('button', { name: ar.auth.logout })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: ar.shell.closeMenu })).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(toggle).toBeFocused();

    // Choosing a page closes the drawer and focuses the new page title.
    await page.keyboard.press('Enter');
    await dialog.getByRole('link', { name: ar.nav.assistant }).focus();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeHidden();
    await expect(h1(page)).toHaveText(ar.nav.assistant);
    await expect(h1(page)).toBeFocused();
  });
});

test('an admin lands on the admin placeholder', async ({ page }) => {
  await prepare(page);
  await page.goto('/login');
  await page.getByLabel(ar.auth.login.username).fill(ADMIN.username);
  await page.getByLabel(ar.auth.login.password, { exact: true }).fill(ADMIN.password);
  await page.getByRole('button', { name: ar.auth.login.submit }).click();
  await expect(page.getByRole('heading', { level: 1, name: ar.admin.title })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/admin');
});

test.describe('at 375 px', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  for (const path of ['/login', '/signup', '/', '/courses', '/settings', '/nowhere']) {
    test(`no horizontal scroll on ${path}`, async ({ page }) => {
      await prepare(page, { token: ['/login', '/signup'].includes(path) ? undefined : makeToken('a_rather_long_student_username') });
      await page.goto(path);
      await expect(h1(page)).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }
});
