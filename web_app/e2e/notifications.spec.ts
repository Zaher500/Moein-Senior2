import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { LIST, MARK, mockNotifications, openWithBell as open } from './notificationSupport';
import { fulfillJson, locales, makeToken, mockApi, mockCourses, prepare, sampleCourses, STUDENT } from './support';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

const checks = (api: { calls: string[] }) => api.calls.filter((call) => call === LIST).length;

for (const lang of ['ar', 'en'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    for (const width of [1440, 375, 320]) {
      test(`axe and width: ${lang} ${theme} ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 720 });
        const { service, s, bell, badge, lines } = await open(page, {
          lang,
          theme,
          fill: (all) => (all.add('transcriptReady', { count: 2, read: true }), all.add('transcriptFailed'), all.add('summaryFailed', { count: 2 }), all.add('summaryReady', { count: 11 })),
        });
        const check = async (state: string) => {
          await page.waitForTimeout(50);
          const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
          expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`), state).toEqual([]);
          expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), state).toBeLessThanOrEqual(0);
        };
        await expect(badge).toHaveAttribute('data-count', '9+');
        await expect(bell).toHaveAccessibleName(lang === 'ar' ? 'الإشعارات، 14 غير مقروء' : 'Notifications, 14 unread');
        await check('closed');
        await bell.click();
        await expect(lines).toHaveCount(4);
        await expect(lines.first()).toContainText(lang === 'ar' ? '11 ملخصاً جاهزاً' : '11 lecture summaries are ready');
        await expect(page.locator('dialog')).toHaveCount(width < 640 ? 1 : 0); // a sheet on phones
        // The whole panel is on the screen, and each line is big enough for a finger.
        for (const line of await lines.all()) {
          const box = (await line.boundingBox())!;
          expect(box.height).toBeGreaterThanOrEqual(44);
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(width);
        }
        await check('open');
        await page.getByRole('button', { name: s.markAll }).click();
        await expect(badge).toHaveCount(0);
        await page.waitForTimeout(300);
        await check('all read');
        await page.keyboard.press('Escape');

        service.list = [];
        await bell.click();
        await expect(page.getByText(s.empty)).toBeVisible();
        await check('empty');
        await page.keyboard.press('Escape');
        service.down = true;
        await page.reload();
        await bell.click();
        await expect(page.getByText(s.error)).toBeVisible();
        await check('down');
        service.down = false;
        await page.getByRole('button', { name: s.retry }).click();
        await expect(page.getByText(s.empty)).toBeVisible();
      });
    }
  }
}

for (const width of [1440, 320]) {
  test(`${width}px: the header stands still when the bell arrives, and its code comes after the page`, async ({ page }) => {
    await page.setViewportSize({ width, height: 720 });
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const order: string[] = [];
    page.on('request', (request) => order.push(new URL(request.url()).pathname));
    await page.route('**/notificationsChunk-*.js', async (route) => (await held, route.continue()));
    const api = await mockApi(page);
    mockNotifications(api).add('summaryReady', { count: 12 });
    mockCourses(api, sampleCourses('ar'));
    await prepare(page, { lang: 'ar', token: makeToken(STUDENT.username) });
    await page.goto('/courses');
    await expect.poll(() => order.some((path) => path.includes('notificationsChunk'))).toBe(true);
    // After the page's own request, and nothing is asked before.
    expect(order.findIndex((path) => path.includes('notificationsChunk'))).toBeGreaterThan(order.indexOf('/api/courses/'));
    expect(checks(api)).toBe(0);
    const places = () => page.locator('header').evaluate((header) => [header, ...header.querySelectorAll('h1, svg, button:not([aria-label])')].map((node) => { const { x, y, width: w, height } = node.getBoundingClientRect(); return [x, y, w, height].map(Math.round).join(); }));
    const before = await places();
    release();
    await expect(page.locator('header [data-count="9+"]')).toBeVisible();
    expect(await places()).toEqual(before);
  });
}

test('a line marks all of its notifications and opens the page of its kind', async ({ page }) => {
  const { service, bell, lines, badge } = await open(page, { fill: (all) => (all.add('transcriptReady'), all.add('summaryReady', { count: 5 })) });
  await bell.click();
  await lines.first().click();
  await expect(page).toHaveURL(/\/courses$/);
  await expect(lines).toHaveCount(0);
  await expect(badge).toHaveAttribute('data-count', '1');
  await expect.poll(() => service.list.filter((one) => one.is_read).length).toBe(5);
  await bell.click();
  await lines.first().click();
  await expect(page).toHaveURL(/\/transcription$/);
  await expect(badge).toHaveCount(0);
  await expect(page.locator('[data-toast]')).toHaveCount(0);
});

test('phone: a line in the sheet opens its page, and Back only closes the sheet', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const { bell, lines } = await open(page, { path: '/courses', fill: (all) => all.add('transcriptReady') });
  await bell.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/\/courses$/);
  await bell.click();
  await lines.first().click();
  await expect(page).toHaveURL(/\/transcription$/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a mark that fails comes back as unread, without a message', async ({ page }) => {
  const { service, s, bell, badge } = await open(page, { fill: (all) => all.refuse.add(all.add('summaryReady', { count: 4 })[2]) });
  await bell.click();
  await page.getByRole('button', { name: s.markAll }).click();
  await expect(badge).toHaveAttribute('data-count', '1');
  await expect(page.locator('[data-toast]')).toHaveCount(0);
  expect(service.list.filter((one) => !one.is_read)).toHaveLength(1);
});

test('a check from before the marking that arrives late', async ({ page }) => {
  const { api, service, s, bell, badge } = await open(page, { fill: (all) => all.add('summaryReady', { count: 3 }) });
  await expect(badge).toHaveAttribute('data-count', '3');
  const old = structuredClone(service.list);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  api.on(LIST, async (route) => (await held, fulfillJson(route, 200, old)));
  await bell.click();
  await page.getByRole('button', { name: s.markAll }).click();
  await expect(badge).toHaveCount(0);
  const answered = page.waitForResponse('**/user-notifications/');
  release();
  await answered;
  await page.waitForTimeout(100);
  await expect(badge).toHaveCount(0);
});

test('asks every minute while the tab is visible, and never in a hidden one', async ({ page }) => {
  await page.clock.install();
  const { api, service, badge } = await open(page);
  const hide = (hidden: boolean) =>
    page.evaluate((value) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (value ? 'hidden' : 'visible') });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
    }, hidden);
  await expect.poll(() => checks(api)).toBe(1);
  service.add('summaryReady');
  await page.clock.runFor(61_000);
  await expect(badge).toHaveAttribute('data-count', '1');
  expect(checks(api)).toBe(2);
  await hide(true);
  await page.clock.runFor(600_000);
  expect(checks(api)).toBe(2);
  service.list = []; // started again meanwhile
  await hide(false);
  await expect(badge).toHaveCount(0);
  expect(checks(api)).toBe(3);
});

test('the bell and the account menu close each other; keys', async ({ page }) => {
  const { s, bell } = await open(page);
  const account = page.getByRole('button', { name: new RegExp(locales.en.shell.accountMenu) });
  const panel = page.getByRole('group', { name: s.title });
  await account.click();
  await bell.click();
  await expect(account).toHaveAttribute('aria-expanded', 'false');
  await expect(panel).toBeVisible();
  await account.click();
  await expect(panel).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(account).toBeFocused();
  await bell.press('Enter');
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(bell).toBeFocused();
});

test('at most three marks at a time', async ({ page }) => {
  const { api, service, s, bell } = await open(page, { fill: (all) => all.add('summaryReady', { count: 8 }) });
  let [now, most] = [0, 0];
  api.on(MARK, async (route, body) => {
    most = Math.max(most, ++now);
    await new Promise((resolve) => setTimeout(resolve, 60));
    now -= 1;
    return fulfillJson(route, 200, service.answer('POST', body).body);
  });
  await bell.click();
  await page.getByRole('button', { name: s.markAll }).click();
  await expect.poll(() => service.list.every((one) => one.is_read)).toBe(true);
  expect(most).toBe(3);
});

for (const lang of ['ar', 'en'] as const) {
  test(`${lang}: the bell leaves room for every page's whole title on small phones`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    const { service } = await open(page, { lang });
    service.add('summaryReady', { count: 12 });
    const cut: string[] = [];
    for (const path of ['/', '/courses', '/assistant', '/quizzes', '/progress', '/study-plans', '/study-plans/new', '/transcription', '/settings']) {
      await page.goto(path);
      const title = page.locator('header h1');
      await expect(title).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      for (const width of [320, 340, 361, 375]) {
        await page.setViewportSize({ width, height: 640 });
        const over = await title.evaluate((h1) => h1.scrollWidth - h1.clientWidth);
        // Too long for a small phone in English even without the bell.
        if (over > 0 && !(lang === 'en' && path === '/transcription')) cut.push(`${path} at ${width}: ${await title.textContent()} by ${over}`);
      }
    }
    expect(cut).toEqual([]);
  });
}
