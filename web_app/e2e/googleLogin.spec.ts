import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import authAr from '../src/features/auth/locales/ar.json' with { type: 'json' };
import authEn from '../src/features/auth/locales/en.json' with { type: 'json' };
import { makeToken, mockApi, prepare, type Lang } from './support';

// Google login on the development server (playwright.config.ts): it has a fake client ID, and StrictMode.
// Google's script is a small stand-in whose button gives a credential at once.
const FAKE_GOOGLE = `
  let callback;
  window.google = { accounts: { id: {
    initialize(options) { callback = options.callback; },
    renderButton(parent, options) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = options.locale === 'ar' ? 'المتابعة باستخدام Google' : 'Continue with Google';
      button.style.cssText = 'height:40px;border:1px solid #747775;border-radius:4px;background:#fff;color:#1f1f1f;width:' + options.width + 'px';
      button.onclick = () => callback({ credential: 'e2e-credential' });
      parent.append(button);
    },
  } } };`;

for (const path of ['/login', '/signup']) {
  test(`${path}: the Google button fits, moves nothing and logs in`, async ({ page }) => {
    const api = await mockApi(page);
    let arrive = () => {};
    await page.route('https://accounts.google.com/**', async (route) => {
      await new Promise<void>((resolve) => (arrive = resolve));
      await route.fulfill({ contentType: 'text/javascript', body: FAKE_GOOGLE });
    });
    const cases: Array<[Lang, number]> = [['ar', 320], ['en', 320], ['ar', 1440], ['en', 1440]];
    await prepare(page, { lang: 'ar' });
    for (const [lang, width] of cases) {
      const name = `${lang} ${width}`;
      await page.setViewportSize({ width, height: 800 });
      await page.goto(path);
      await page.evaluate((value) => localStorage.setItem('moein.prefs', JSON.stringify({ lang: value, theme: 'light' })), lang);
      arrive();
      await page.goto(path);
      const other = page.locator(`a[href="${path === '/login' ? '/signup' : '/login'}"]`);
      await expect(page.getByText((lang === 'ar' ? authAr : authEn).auth.google.or, { exact: true })).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const before = await other.boundingBox();
      arrive();
      const button = page.getByRole('button', { name: /Google/ });
      await expect(button, name).toHaveCount(1);
      await expect(button, name).toBeVisible();
      expect(await other.boundingBox(), `${name}: nothing moved`).toEqual(before);
      const box = (await button.boundingBox())!;
      const submit = (await page.locator('button[type=submit]').boundingBox())!;
      expect(box.x, name).toBeGreaterThanOrEqual(submit.x - 1);
      expect(box.x + box.width, name).toBeLessThanOrEqual(submit.x + submit.width + 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), name).toBe(0);
      expect((await new AxeBuilder({ page }).analyze()).violations, name).toEqual([]);
    }

    let sent: unknown;
    api.on('POST /api/google-login/', (route, body) => {
      sent = body;
      const user = { user_id: 'id-sara', username: 'sara', email: 'sara@gmail.com', phone: '', role: 'STUDENT', must_change_password: false };
      return route.fulfill({ json: { message: 'Login successful', token: makeToken('sara'), user, student: { student_id: 's-id-sara' } } });
    });
    await page.getByRole('button', { name: /Google/ }).click();
    await expect(page).toHaveURL(/\/$/);
    expect(sent).toEqual({ id_token: 'e2e-credential' });
    expect(api.unhandled).toEqual([]);
  });
}
