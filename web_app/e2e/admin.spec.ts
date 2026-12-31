import { expect, test } from '@playwright/test';
import { courseId, studentId, TEMPORARY } from '../src/test/adminServer';
import { adminTexts, logTexts, mockAdmin, openAdmin } from './adminSupport';
import { locales, makeLecturePdf, makeToken, mockApi, prepare } from './support';

const { ar } = locales;
const COURSE = `/admin/students/${studentId(1)}/courses/${courseId(1)}`;

test('a student who opens /admin goes home, and never downloads the panel', async ({ page }) => {
  const api = await mockApi(page);
  mockAdmin(api);
  api.on('GET /api/me/', (route) => route.fulfill({ json: { user: { user_id: 'id-sara', username: 'sara', email: 'sara@example.com', phone: '', role: 'STUDENT', must_change_password: false }, student: { student_id: 's' } } }));
  const files: string[] = [];
  page.on('request', (request) => files.push(request.url()));
  await prepare(page, { token: makeToken('sara') });
  for (const path of ['/admin', '/admin/students', '/admin/admins', '/admin/password']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: ar.nav.home })).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/');
  }
  await page.waitForLoadState('networkidle');
  expect(files.filter((url) => /admin.*\.js|api\/admin/i.test(url))).toEqual([]);
});

test('an admin who is not the main one never downloads or asks for the admins', async ({ page }) => {
  const files: string[] = [];
  page.on('request', (request) => files.push(request.url()));
  const { api } = await openAdmin(page, '/admin/admins', { me: { role: 'ADMIN', permissions: ['VIEW_STUDENTS'] } });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(ar.admin.students);
  await expect(page.getByRole('listitem').first()).toBeVisible();
  expect(files.filter((url) => /mainAdminChunk|admin\/list/.test(url))).toEqual([]);
  expect(api.unhandled).toEqual([]);
});

test('first login: log in, change the password, log in again', async ({ page }) => {
  const api = await mockApi(page);
  const service = mockAdmin(api, { role: 'ADMIN', must_change_password: true, permissions: ['VIEW_STUDENTS'] });
  await prepare(page);
  await page.goto('/login');
  const logIn = async (password: string) => {
    await page.locator('#login-username').fill(service.me.username);
    await page.locator('#login-password').fill(password);
    await page.getByRole('button', { name: ar.auth.login.submit }).click();
  };
  await logIn('old-Secret-9');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(ar.admin.password);
  await page.goto('/admin/students');
  await expect(page).toHaveURL(/\/admin\/password$/);
  for (const [name, value] of [['current', 'old-Secret-9'], ['password', 'green-Lamp-42'], ['confirm', 'green-Lamp-42']]) await page.locator(`#first-password-${name}`).fill(value);
  await page.keyboard.press('Enter');
  await expect(page.getByText(ar.auth.login.passwordChanged)).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
  await logIn('green-Lamp-42');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(ar.admin.students);
});

test('the temporary password stays through Escape (twice), Back and a press outside, and is gone after closing', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const { t } = await openAdmin(page, '/admin/students');
  await page.getByRole('link', { name: ar.admin.admins }).click();
  await page.getByRole('button', { name: t.admins.add }).click();
  await page.locator('#new-admin-username').fill('ندى');
  await page.locator('#new-admin-email').fill('nada@example.com');
  await page.getByRole('dialog').getByRole('button', { name: t.admins.add }).click();
  const password = page.getByText(TEMPORARY);
  await expect(password).toBeVisible();
  await page.getByRole('button', { name: t.temporary.copy }).click();
  await expect(page.getByRole('button', { name: t.temporary.copied })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(TEMPORARY);
  for (const close of [() => page.keyboard.press('Escape'), () => page.goBack().catch(() => null), () => page.mouse.click(5, 5)]) {
    await close();
    await expect(page.getByText(t.temporary.sure)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(password).toBeInViewport();
    await expect(page.getByRole('heading', { level: 1, includeHidden: true })).toHaveText(ar.admin.admins);
    await page.getByRole('button', { name: t.temporary.back }).click();
  }
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: t.temporary.close }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByRole('listitem').filter({ hasText: 'ندى' })).toBeVisible();
  expect(await page.content()).not.toContain(TEMPORARY);
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, history.state]))).not.toContain(TEMPORARY);
});

test('/admin leads to the first page without a focus ring around its title', async ({ page }) => {
  // Playwright's own calls count as a press; only a real one may.
  await page.addInitScript(() => {
    const activation = { hasBeenActive: false, isActive: false };
    Object.defineProperty(navigator, 'userActivation', { value: activation });
    addEventListener('pointerdown', () => (activation.hasBeenActive = true), true);
  });
  await openAdmin(page, '/admin');
  await expect(page).toHaveURL(/\/admin\/students$/);
  await expect(page.getByRole('listitem').first()).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).not.toBeFocused();
  await page.getByRole('link', { name: ar.admin.admins }).click();
  await expect(page.getByRole('heading', { level: 1, name: ar.admin.admins })).toBeFocused();
});

test('students: the search and the page are in the address, and Back returns to them', async ({ page }) => {
  const { service, t } = await openAdmin(page, '/admin/students');
  await page.getByRole('textbox', { name: t.students.search }).pressSequentially('student', { delay: 40 });
  await expect(page).toHaveURL(/q=student$/);
  await page.getByRole('button', { name: t.next }).click();
  await expect(page.getByText(t.page.replace('{{page}}', '2').replace('{{pages}}', '3'))).toBeVisible();
  await page.locator('main li a').first().click();
  await expect(page.getByRole('heading', { level: 2 })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/q=student&page=2$/);
  await expect(page.getByRole('textbox', { name: t.students.search })).toHaveValue('student');
  expect(service.calls.filter((call) => call.startsWith('GET /api/admin/students/?')).map((call) => call.split('?')[1]).slice(0, 3)).toEqual(['page=1', 'page=1&search=student', 'page=2&search=student']);
});

test('on a phone: the menu is a drawer, and no page is wider than the screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const { service } = await openAdmin(page, '/admin', { me: { username: 'a_rather_long_admin_username' } });
  for (const name of [ar.admin.admins, ar.admin.account, ar.admin.students]) {
    await page.getByRole('button', { name: ar.shell.openMenu }).click();
    await page.getByRole('dialog').getByRole('link', { name }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
    await page.waitForLoadState('networkidle');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  }
  expect(service.refusals).toEqual([]);
});

for (const lang of ['ar', 'en'] as const) {
  test(`a refusal is said once, stays after a reload and in another tab, and ends with a new login, ${lang}`, async ({ page, context }) => {
    const { service } = await openAdmin(page, '/admin/students', { lang, me: { role: 'ADMIN' } });
    const texts = adminTexts[lang];
    const students = (where = page) => where.getByRole('link', { name: locales[lang].admin.students });
    await expect(page.getByText(texts.denied)).toBeVisible();
    await expect(students()).toHaveCount(0);
    await page.context().setOffline(true);
    await page.context().setOffline(false);
    await page.reload();
    await expect(page.getByText(texts.denied)).toBeVisible();
    await expect(students()).toHaveCount(0);
    const other = await context.newPage();
    mockAdmin(await mockApi(other), { role: 'ADMIN' });
    await other.goto('/admin');
    await expect(other.getByRole('heading', { level: 1 })).toHaveText(locales[lang].admin.account); // the menu is empty
    await expect(students(other)).toHaveCount(0);
    await other.close();
    expect(service.refusals).toHaveLength(1);

    service.me.permissions = ['VIEW_STUDENTS'];
    await page.getByRole('button', { name: locales[lang].auth.logout }).click();
    await page.locator('#login-username').fill(service.me.username);
    await page.locator('#login-password').fill('old-Secret-9');
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-active]').first()).toBeVisible();
    await expect(students()).toBeVisible();
    expect(service.refusals).toHaveLength(1);
  });
}

test('logs: the tab, its choices and its page are in the address, and Back returns to them', async ({ page }) => {
  const { service } = await openAdmin(page, '/admin/logs');
  const logs = logTexts.ar;
  const rows = page.locator('main li');
  await expect(rows).toHaveCount(20);
  await page.getByRole('tab', { name: logs.tabs.actions }).focus();
  await page.keyboard.press('ArrowLeft'); // right to left: the next one
  await expect(page.getByRole('tab', { name: logs.tabs.uploads })).toBeFocused();
  await expect(page).toHaveURL(/logs\?tab=uploads$/);
  await page.getByLabel(logs.result).selectOption('FAILED');
  await expect(page).toHaveURL(/tab=uploads&status=FAILED$/);
  await page.getByRole('button', { name: adminTexts.ar.next }).click();
  await expect(page).toHaveURL(/tab=uploads&status=FAILED&page=2$/);
  await page.getByRole('link', { name: 'لينا محمود' }).first().click();
  await expect(page.getByRole('heading', { level: 2, name: 'لينا محمود' })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/tab=uploads&status=FAILED&page=2$/);
  await expect(page.getByLabel(logs.result)).toHaveValue('FAILED');
  // Each student once, also after coming back.
  const asked = service.calls.filter((call) => call.startsWith('GET /api/admin/students/c'));
  expect(asked.filter((call) => call.includes(studentId(7)))).toHaveLength(1);
  await page.reload();
  await expect(page.getByText(adminTexts.ar.page.replace('{{page}}', '2').replace('{{pages}}', '2'))).toBeVisible();
});

for (const lang of ['ar', 'en'] as const) {
  test(`logs and courses fit on a phone of 320 px, ${lang}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await openAdmin(page, '/admin/logs', { lang });
    for (const [path, entries] of [['/admin/logs', 20], ['/admin/logs?tab=uploads', 20], ['/admin/logs?tab=codes', 50], [`/admin/students/${studentId(1)}`, 2], [COURSE, 4]] as const) {
      await page.goto(path);
      await expect(page.locator('main li')).toHaveCount(entries);
      await page.waitForLoadState('networkidle');
      if (path === '/admin/logs') await page.getByRole('main').getByRole('button', { name: logTexts[lang].details }).first().click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), path).toBeLessThanOrEqual(0);
    }
  });
}

test('from a student to a lecture: open the PDF, download it, upload one, delete it', async ({ page, browser }) => {
  const pdf = await makeLecturePdf(browser);
  const { service, api, t } = await openAdmin(page, `/admin/students/${studentId(1)}`, { pdf });
  await page.getByRole('link', { name: 'أمن المعلومات' }).click();
  await expect(page).toHaveURL(new RegExp(`${COURSE}$`));
  const rows = page.getByRole('main').getByRole('listitem');
  await expect(rows).toHaveCount(4);
  const first = 'المحاضرة الأولى - مقدمة في التشفير';
  const open = page.getByRole('button', { name: ar.lectures.openLabel.replace('{{name}}', first) });
  await open.click();
  await expect(page.locator('main canvas').first()).toBeVisible();
  await page.getByRole('button', { name: ar.lecture.viewer.close }).click();
  await expect(open).toBeFocused();

  const menu = (name: string, item: string) =>
    page.getByRole('button', { name: ar.common.optionsFor.replace('{{name}}', name), exact: true }).click().then(() => page.getByRole('menuitem', { name: item }).click());
  const [saved] = await Promise.all([page.waitForEvent('download'), menu(first, ar.lecture.file.download)]);
  expect(saved.suggestedFilename()).toBe(`${first}.pdf`);

  await page.getByRole('button', { name: ar.lectures.upload.action }).click();
  await page.locator('dialog input[type=file]').setInputFiles({ name: 'week 9.pdf', mimeType: 'application/pdf', buffer: pdf });
  await page.getByRole('dialog').getByRole('button', { name: ar.lectures.upload.submit }).click();
  await expect(rows).toHaveCount(5);
  await open.click();
  await expect(page.locator('main canvas').first()).toBeVisible();
  await menu('week 9', ar.courses.card.delete);
  await expect(page.getByRole('alertdialog')).toContainText(t.courses.deleteLecture);
  await page.getByRole('alertdialog').getByRole('button', { name: ar.common.delete }).click();
  await expect(rows).toHaveCount(4);
  await expect(page.getByText(ar.lectures.delete.done.replace('{{name}}', 'week 9'))).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  // The list is under the open file: the page stays where it was.
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
  expect(service.calls.filter((call) => call.startsWith('DELETE'))).toHaveLength(1);
  expect(api.unhandled).toEqual([]);
});
