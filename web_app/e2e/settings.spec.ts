import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { field, mockAccount, settingsTexts } from './accountSupport';
import { locales, makeToken, mockApi, prepare, STUDENT, type Lang, type Theme } from './support';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

async function open(page: Page, { lang = 'en', theme = 'light', path = '/settings', username = STUDENT.username }: { lang?: Lang; theme?: Theme; path?: string; username?: string } = {}) {
  const api = await mockApi(page);
  const account = mockAccount(api);
  account.user.username = username;
  if (username !== STUDENT.username) account.user.email = `${username}.with.more.names@students.a-long-university-name.example.com`;
  await prepare(page, { lang, theme, token: makeToken(STUDENT.username) });
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const s = settingsTexts[lang];
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const openDelete = async (password: string = STUDENT.password) => {
    await button(s.delete.open).click();
    await field(page, 'delete-current').fill(password);
  };
  return { api, account, s, button, openDelete, confirmDelete: () => button(s.delete.confirm).click() };
}
const openRow = (page: Page, name: 'username' | 'email' | 'phone' | 'password') => page.locator(`#settings-row-${name}-button`).click();
const session = (page: Page) => page.evaluate(() => localStorage.getItem('moein.session'));

for (const lang of ['ar', 'en'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    for (const width of [1440, 375, 320]) {
      test(`axe and width: ${lang} ${theme} ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        const { s, button, account, openDelete, confirmDelete } = await open(page, { lang, theme, username: 'a_rather_long_student_username_of_somebody' });
        const check = async (state: string) => {
          const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
          expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`), state).toEqual([]);
          expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), state).toBeLessThanOrEqual(0);
        };
        await check('as it opens');
        // Two lines in one button once cut off Arabic letters.
        const heights = await page.locator('fieldset label, main button').evaluateAll((all) => all.map((node) => Math.round(node.getBoundingClientRect().height)));
        expect(Math.max(...heights), `one line each: ${heights.join()}`).toBeLessThan(46);
        // Long values stay beside their buttons, which are all at the same edge.
        const edges = await page.locator('main [id^=settings-row] + * , main [id$=-button]').evaluateAll((all) => all.filter((node) => node.id.endsWith('-button')).map((node) => Math.round(document.dir === 'rtl' ? node.getBoundingClientRect().left : node.getBoundingClientRect().right)));
        expect(new Set(edges).size, edges.join()).toBe(1);

        await openRow(page, 'username');
        await field(page, 'username').fill('');
        await button(s.save).click();
        await expect(field(page, 'username')).toBeFocused();
        await check('the username dialog with an error');
        await page.keyboard.press('Escape');
        await openRow(page, 'email');
        await field(page, 'email').fill('new@');
        await button(s.save).click();
        await check('the email dialog with two errors');
        await page.keyboard.press('Escape');
        await openRow(page, 'phone');
        await check('the phone dialog');
        await page.keyboard.press('Escape');
        await openRow(page, 'password');
        await field(page, 'password-password').fill('123');
        await page.keyboard.press('Enter');
        await expect(field(page, 'password-current')).toBeFocused();
        await check('the password dialog with errors');
        await page.keyboard.press('Escape');

        await openDelete('');
        await check('the delete dialog');
        account.trouble['POST /api/login/'] = 'down';
        await field(page, 'delete-current').fill(STUDENT.password);
        await confirmDelete();
        await expect(page.getByRole('alertdialog').getByRole('alert')).toBeVisible();
        await check('the delete dialog with an error');

        account.trouble = { 'DELETE /api/delete/': 'lost' };
        await page.route('**/api/me/', (route) => (account.deleted ? route.abort() : route.fallback()));
        await confirmDelete();
        await expect(page.getByText(s.delete.unknown)).toBeVisible();
        await check('not known whether it was deleted');
      });
    }
  }
}

test('a wrong current password keeps the session, and the right one changes it', async ({ page }) => {
  const { account, s, button } = await open(page);
  const before = await session(page);
  await openRow(page, 'password');
  await field(page, 'password-current').fill('wrong-one');
  await field(page, 'password-password').fill('secret2');
  await field(page, 'password-confirm').fill('secret2');
  await page.keyboard.press('Enter');
  await expect(page.getByText(s.wrongPassword)).toBeVisible();
  await expect(field(page, 'password-current')).toBeFocused();
  await expect(page).toHaveURL(/\/settings$/);

  await field(page, 'password-current').fill(STUDENT.password);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText(s.password.saved)).toBeVisible();
  await expect(button(`${s.change} ${locales.en.auth.signup.password}`)).toBeFocused();
  expect(account.password).toBe('secret2');
  expect(await session(page)).toBe(before);
});

test('a new name shows in the row, the header and the assistant at once; the token still has the old one', async ({ page }) => {
  const { account, s, button } = await open(page);
  await openRow(page, 'username');
  await expect(field(page, 'username')).toBeFocused();
  await expect(button(s.save)).toBeDisabled();
  await field(page, 'username').fill('sara_new');
  await button(s.save).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('main').getByText('sara_new')).toBeVisible();
  await expect(page.locator('[data-toast]')).toHaveCount(1);
  expect(account.edits).toEqual([{ username: 'sara_new' }]);
  await expect(page.getByRole('button', { name: `sara_new ${locales.en.shell.accountMenu}` })).toBeVisible();
  await page.getByRole('link', { name: locales.en.nav.assistant }).first().click();
  await expect(page.getByRole('heading', { level: 2, name: /sara_new/ })).toBeVisible();
});

test('a new email is saved with the password', async ({ page }) => {
  const { account, s } = await open(page);
  await openRow(page, 'email');
  await expect(page.getByText(s.emailHint)).toBeVisible();
  await field(page, 'email').fill('new@example.com');
  await field(page, 'current').fill(STUDENT.password);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('main').getByText('new@example.com')).toBeVisible();
  expect(account.edits).toEqual([{ email: 'new@example.com' }]);
});

test('the message of an earlier save is not there beside the error of the next one', async ({ page }) => {
  const { account, s, button } = await open(page);
  await openRow(page, 'username');
  await field(page, 'username').fill('sara_new');
  await button(s.save).click();
  await expect(page.locator('[data-toast]')).toHaveCount(1);
  account.taken = ['omar'];
  await openRow(page, 'username');
  await field(page, 'username').fill('omar');
  await button(s.save).click();
  await expect(page.getByText(locales.en.errors.usernameTaken)).toBeVisible();
  await expect(page.locator('[data-toast]')).toHaveCount(0);
});

for (const [place, width] of [['sidebar', 1440], ['drawer', 375], ['account menu', 375]] as const) {
  test(`log out, which Settings does not have, is in the ${place}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    await open(page);
    const { shell, auth, nav } = locales.en;
    await expect(page.locator('main').getByText(auth.logout)).toHaveCount(0);
    if (place === 'drawer') await page.getByRole('button', { name: shell.openMenu }).click();
    if (place === 'account menu') await page.getByRole('button', { name: new RegExp(shell.accountMenu) }).click();
    const area = place === 'sidebar' ? page.getByRole('navigation', { name: nav.label }) : place === 'drawer' ? page.getByRole('dialog') : page.locator('header');
    await area.getByRole('button', { name: auth.logout }).click();
    await expect(page).toHaveURL(/\/login$/);
    expect(await session(page)).toBeNull();
  });
}

test.describe('delete account', () => {
  test('ends at the login page with a message; nothing of the student stays, also with answers that were not sent', async ({ page }) => {
    const { openDelete, confirmDelete } = await open(page);
    await page.evaluate(() => {
      localStorage.setItem('moein.quiz.unsaved.id-sara.a1', '{"quizId":"q","answers":{"1":"a"}}');
      localStorage.setItem('moein.plan.later.id-sara', '{}');
      sessionStorage.setItem('moein.quiz.choices.id-sara', '[]');
    });
    await openDelete();
    await confirmDelete();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByText(locales.en.auth.login.deleted)).toBeVisible();
    await expect(page.getByText(locales.en.auth.login.subtitle)).toHaveCount(0); // no "welcome back"
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter((key) => key.startsWith('moein.')))).toEqual(['moein.prefs']);
  });

  test('the answer is lost, and the account is gone: not "you have been logged out"', async ({ page }) => {
    const { account, openDelete, confirmDelete } = await open(page);
    account.trouble['DELETE /api/delete/'] = 'lost';
    await openDelete();
    await confirmDelete();
    await expect(page.getByText(locales.en.auth.login.deleted)).toBeVisible();
    await expect(page.getByText(locales.en.auth.sessionExpired)).toHaveCount(0);
  });

  test('the answer is lost, and the account is still there', async ({ page }) => {
    await page.clock.install();
    const { account, s, openDelete, confirmDelete } = await open(page);
    account.trouble['DELETE /api/delete/'] = 'offline';
    await openDelete();
    await confirmDelete();
    await expect(page.getByText(s.delete.deleting)).toBeVisible();
    await expect(page.getByText(s.delete.text)).toBeVisible(); // nothing else changes
    for (let i = 0; i < 8; i++) {
      await page.clock.runFor(3000);
      await page.waitForTimeout(50);
    }
    await expect(page.getByRole('alertdialog').getByRole('alert')).toHaveText(s.delete.kept);
    expect(await session(page)).not.toBeNull();
  });

  test('the answer is lost, and we cannot ask either: "Try again"', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const { account, s, button, openDelete, confirmDelete } = await open(page);
    account.trouble['DELETE /api/delete/'] = 'lost';
    let offline = true;
    await page.route('**/api/me/', (route) => (account.deleted && offline ? route.abort() : route.fallback()));
    await openDelete();
    // The password field folds away: the dialog once jumped to its new size.
    await page.locator('dialog').evaluate((dialog) => dialog.addEventListener('transitionrun', (event) => (event as TransitionEvent).propertyName === 'height' && (dialog.dataset.folds = 'yes')));
    await confirmDelete();
    await expect(page.getByText(s.delete.unknown)).toBeVisible();
    await expect(page.locator('dialog')).toHaveAttribute('data-folds', 'yes');
    await expect(button(s.delete.again)).toBeFocused();
    offline = false;
    await button(s.delete.again).click();
    await expect(page.getByText(locales.en.auth.login.deleted)).toBeVisible();
  });
});
