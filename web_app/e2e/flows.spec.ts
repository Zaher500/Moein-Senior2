import { expect, test, type Page } from '@playwright/test';
import reset from '../src/features/auth/locales/reset.ar.json' with { type: 'json' };
import { ADMIN, OTP, STUDENT, locales, makeToken, mockApi, prepare, type MockApi } from './support';
import authAr from '../src/features/auth/locales/ar.json' with { type: 'json' };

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
  await expect(page.getByRole('heading', { level: 2 }).first()).toContainText('newstudent');
  expect(api.calls.filter((call) => call.startsWith('POST'))).toEqual(['POST /api/signup/', 'POST /api/verify-otp/', 'POST /api/login/']);
});

test('forgot password: a code, a new password, back to login', async ({ page }) => {
  const { link, done, request, choose } = reset.passwordReset;
  let sent: Record<string, unknown> = {};
  api.on('POST /api/reset-password/', (route, body) => {
    sent = body;
    return route.fulfill({ json: { message: 'Password reset successfully' } });
  });
  await prepare(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/login');
  await page.getByRole('link', { name: link }).click();
  await expect(h1(page)).toHaveText(request.title);
  await page.locator('#forgot-email').fill(STUDENT.email);
  await page.getByRole('button', { name: request.submit }).click();

  await expect(h1(page)).toHaveText(choose.title);
  await expect(page).toHaveTitle(`${choose.title} | ${ar.app.name}`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.locator('#reset-code-0').click();
  await page.keyboard.type(OTP);
  // A full code only moves on to the password.
  await expect(page.locator('#reset-password')).toBeFocused();
  await page.keyboard.type('a new password');
  await page.locator('#reset-confirm').fill('a new password');
  await page.getByRole('button', { name: choose.submit }).click();

  await expect(page.getByText(done)).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
  expect(sent).toEqual({ email: STUDENT.email, otp: OTP, new_password: 'a new password', confirm_password: 'a new password' });
  expect(api.calls).toEqual(['POST /api/forgot-password/', 'POST /api/reset-password/']);
  expect(await page.evaluate(() => sessionStorage.getItem('moein.passwordReset'))).toBeNull();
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

test('Arabic OTP: boxes run left to right; typing, arrows, Backspace and paste follow that order', async ({ page }) => {
  // The response waits until the boxes have been read, so the page can't move on first.
  let submitted: unknown;
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  api.on('POST /api/verify-otp/', async (route, body) => {
    submitted = body.otp;
    await released;
    return route.fulfill({ status: 201, json: { message: 'Account created successfully', user: { user_id: 'id-new', username: 'sara', email: body.email } } });
  });
  await prepare(page, { lang: 'ar', pendingEmail: 'sara@example.com' });
  await page.goto('/verify-email');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('group', { name: authAr.auth.verify.codeGroup })).toHaveAttribute('dir', 'ltr');

  const box = (i: number) => page.locator(`#otp-${i}`);
  // First digit in the leftmost box, on screen.
  const lefts: number[] = [];
  for (let i = 0; i < 6; i += 1) lefts.push((await box(i).boundingBox())!.x);
  expect(lefts).toEqual([...lefts].sort((a, b) => a - b));
  expect(new Set(lefts).size).toBe(6);

  await box(0).click();
  await page.keyboard.type('48');
  await expect(box(0)).toHaveValue('4');
  await expect(box(1)).toHaveValue('8');
  await expect(box(2)).toBeFocused();
  await page.keyboard.press('ArrowLeft'); // visually left = previous box
  await expect(box(1)).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(box(2)).toBeFocused();
  await page.keyboard.press('Backspace'); // empty box: clears and moves to the box on its left
  await expect(box(1)).toHaveValue('');
  await expect(box(1)).toBeFocused();

  // Pasting a full code into any box fills from the leftmost box, then submits.
  await box(3).evaluate((input, code) => {
    const data = new DataTransfer();
    data.setData('text/plain', code);
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, OTP);
  await expect.poll(() => submitted).toBe(OTP);
  const byPosition = await Promise.all(lefts.map(async (x, i) => ({ x, value: await box(i).inputValue() })));
  expect(byPosition.sort((p, q) => p.x - q.x).map((b) => b.value).join('')).toBe(OTP);
  release();
});

test.describe('shell layout at 1440 px', () => {
  for (const lang of ['ar', 'en'] as const) {
    test(`${lang}: page content starts under the header title; Log out uses the normal item spacing`, async ({ page }) => {
      const t = locales[lang];
      await prepare(page, { lang, token: makeToken(STUDENT.username) });
      // Start edge: right in Arabic, left in English.
      const start = (box: { x: number; width: number }) => (lang === 'ar' ? box.x + box.width : box.x);
      for (const path of ['/', '/settings']) {
        await page.goto(path);
        const title = (await h1(page).boundingBox())!;
        const content = (await page.locator('#main-content > *').first().boundingBox())!;
        expect(Math.abs(start(content) - start(title)), `${path}: content start vs title start`).toBeLessThanOrEqual(1);
      }
      const nav = page.getByRole('navigation', { name: t.nav.label });
      const item = async (name: string, role: 'link' | 'button') => (await nav.getByRole(role, { name, exact: true }).boundingBox())!;
      const home = await item(t.nav.home, 'link');
      const courses = await item(t.nav.courses, 'link');
      const settings = await item(t.nav.settings, 'link');
      const logout = await item(t.auth.logout, 'button');
      const navGap = courses.y - (home.y + home.height);
      expect(logout.y - (settings.y + settings.height)).toBeCloseTo(navGap, 0);
    });
  }
});

test.describe('back-to-home arrow', () => {
  for (const lang of ['ar', 'en'] as const) {
    test(`${lang}: sits at the start of the link and points toward the start`, async ({ page }) => {
      const check = async (link: ReturnType<Page['getByRole']>) => {
        const { linkBox, iconBox, scale } = await link.evaluate((a) => {
          const svg = a.querySelector('svg')!;
          return { linkBox: a.getBoundingClientRect().toJSON(), iconBox: svg.getBoundingClientRect().toJSON(), scale: getComputedStyle(svg).scale };
        });
        if (lang === 'ar') {
          expect(linkBox.right - iconBox.right).toBeLessThan(iconBox.left - linkBox.left); // nearer the right (start) edge
          expect(scale).toBe('-1 1'); // arrow_back mirrored: points right, toward the start
        } else {
          expect(iconBox.left - linkBox.left).toBeLessThan(linkBox.right - iconBox.right); // nearer the left (start) edge
          expect(scale).toBe('none'); // points left, toward the start
        }
      };
      await prepare(page, { lang, token: makeToken(STUDENT.username) });
      await page.goto('/no-such-page');
      await check(page.getByRole('link', { name: locales[lang].notFound.backHome }));
    });
  }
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

test.describe('Page code preload', () => {
  for (const path of ['/', '/courses', '/assistant', '/quizzes', '/progress', '/study-plans', '/study-plans/new', '/transcription', '/settings']) {
    test(`${path}: its code is asked for before the entry file runs, all of it, and only once`, async ({ page }) => {
      await page.route(/\/api\/(?!me\/)/, (route) => route.fulfill({ status: 503, json: {} })); // the data does not matter here
      await prepare(page, { token: makeToken(STUDENT.username) });
      // Without the entry file, only the script in index.html has run.
      const entry = /\/assets\/index-.*\.js$/;
      await page.route(entry, (route) => route.abort());
      await page.goto(path);
      const preloads = await page.locator('link[rel="modulepreload"]').evaluateAll((links) => links.map((link) => new URL((link as HTMLLinkElement).href).pathname));
      await page.unroute(entry);

      const requests: string[] = [];
      page.on('request', (request) => requests.push(new URL(request.url()).pathname));
      await page.reload();
      await expect(h1(page)).toBeVisible();
      // Not the entry file, and not what comes after the page: the assistant's animations and the bell.
      const code = requests.filter((request) => /^\/assets\/(?!index-|later-|notificationsChunk-).*\.js$/.test(request));
      expect(code.length).toBeGreaterThan(0);
      expect(preloads.sort()).toEqual(code.sort());
      expect(requests.filter((request) => request === '/api/me/')).toHaveLength(1);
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

test('an admin lands on the students of the admin panel', async ({ page }) => {
  await prepare(page);
  await page.goto('/login');
  await page.getByLabel(ar.auth.login.username).fill(ADMIN.username);
  await page.getByLabel(ar.auth.login.password, { exact: true }).fill(ADMIN.password);
  await page.getByRole('button', { name: ar.auth.login.submit }).click();
  await expect(page.getByRole('heading', { level: 1, name: ar.admin.students })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/admin/students');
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
