import { writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { locales, makeToken, mockApi, mockCourses, mockLectures, prepare, sampleCourses, type Lang, type MockLecture } from './support';

// Stage 2A in a real browser: the "⋯" menus, room for toasts, the phone bar and file drops.
// Real scrollbars (as a student sees them): the layout checks depend on the page width.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

const fill = (template: string, name: string) => template.replace('{{name}}', name);

/** `count` ready lectures ("Lecture 1" has id …0001), enough for the page to scroll. */
function manyLectures(lang: Lang, courseId: string, count = 12): MockLecture[] {
  const word = lang === 'ar' ? 'المحاضرة' : 'Lecture';
  return Array.from({ length: count }, (_, i) => ({
    lecture_id: `30000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
    course_id: courseId,
    lecture_name: `${word} ${i + 1}`,
    summary_status: 'READY' as const,
    created_at: new Date(Date.UTC(2026, 10, 1 + i, 9)).toISOString(),
  }));
}

async function openCourse(page: Page, lang: Lang, width: number, height: number) {
  await page.setViewportSize({ width, height });
  const api = await mockApi(page);
  const courses = mockCourses(api, sampleCourses(lang));
  const course = courses.courses[0];
  const state = mockLectures(api, courses, manyLectures(lang, course.course_id));
  await prepare(page, { lang, theme: 'light', token: makeToken('sara') });
  await page.goto(`/courses/${course.course_id}`);
  await expect(page.getByRole('heading', { level: 2, name: course.course_name })).toBeVisible();
  return { api, state, course, t: locales[lang] };
}

const rectOf = (page: Page, selector: string) =>
  page.locator(selector).evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect));

for (const [width, height] of [
  [1440, 900],
  [375, 740],
] as const) {
  test(`${width}px: a toast never covers the last row's actions; at the end of the page the end stays in sight`, async ({ page }) => {
    const { t } = await openCourse(page, 'en', width, height);
    const last = page.getByRole('listitem').filter({ hasText: 'Lecture 12' });
    // No toast on screen: no room is kept for one (the empty toast region used to count 8 px + 1 rem).
    expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--toast-space') || '0px')).toBe('0px');
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    if (width < 640) {
      // No toast yet: the bottom bar alone does not cover the last row at the end of the page.
      const [bar] = await rectOf(page, '[data-bottom-bar]');
      const row = (await last.boundingBox())!;
      expect(row.y + row.height).toBeLessThanOrEqual(bar.top);
    }
    // Rename the last lecture: a success toast appears while the page is at its end.
    await page.getByRole('button', { name: fill(t.common.optionsFor, 'Lecture 12'), exact: true }).click();
    await page.getByRole('menuitem', { name: t.lectures.rename.action }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(t.lectures.rename.name).fill('Lecture 12b');
    await dialog.getByRole('button', { name: t.lectures.rename.submit }).click();
    await expect(page.locator('[data-toast]')).toBeVisible();
    await expect(last).toContainText('Lecture 12b');

    await expect
      .poll(() => page.evaluate(() => Math.round(document.documentElement.scrollHeight - window.scrollY - window.innerHeight)))
      .toBeLessThanOrEqual(1);
    const actions = (await last.locator('.ms-auto').boundingBox())!;
    const [toast] = await rectOf(page, '[data-toast]');
    expect(actions.y + actions.height).toBeLessThanOrEqual(toast.top);

    if (width < 640) {
      // Phones: the bar is at the bottom of the screen, the toast above it, the last row above both.
      const [bar] = await rectOf(page, '[data-bottom-bar]');
      expect(bar.bottom).toBeCloseTo(height, 0);
      expect(toast.bottom).toBeLessThanOrEqual(bar.top);
      const row = (await last.boundingBox())!;
      expect(row.y + row.height).toBeLessThanOrEqual(toast.top);
    }
  });
}

test('1440px: an open menu covers the next row, its "⋯" included', async ({ page }) => {
  const { t } = await openCourse(page, 'en', 1440, 900);
  const below = page.getByRole('button', { name: fill(t.common.optionsFor, 'Lecture 3'), exact: true });
  await page.getByRole('button', { name: fill(t.common.optionsFor, 'Lecture 2'), exact: true }).click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  // The next row's "⋯" lies under the open menu: the menu is what is drawn (and clicked) there.
  const box = (await below.boundingBox())!;
  const panel = (await menu.boundingBox())!;
  expect(box.y).toBeLessThan(panel.y + panel.height);
  const hit = await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('[role="menu"]'), [box.x + box.width / 2, box.y + 4]);
  expect(hit).toBe(true);
});

test('375px: one toast at a time; a running undo that gives way sends its delete (nothing is lost)', async ({ page }) => {
  const { t } = await openCourse(page, 'en', 375, 740);
  const deletes: string[] = [];
  page.on('request', (r) => {
    const id = r.method() === 'DELETE' ? r.url().match(/lectures\/([^/]+)\/delete\/$/)?.[1] : undefined;
    if (id) deletes.push(id);
  });
  for (const name of ['Lecture 1', 'Lecture 2']) {
    await page.getByRole('button', { name: fill(t.common.optionsFor, name), exact: true }).click();
    await page.getByRole('menuitem', { name: t.courses.card.delete }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: t.common.delete }).click();
    await expect(page.locator('[data-toast]').filter({ hasText: name })).toBeVisible();
  }
  await expect(page.locator('[data-toast]')).toHaveCount(1);
  await expect.poll(() => deletes).toEqual(['30000000-0000-4000-8000-000000000001']);
});

test('ar 320px: the undo toast puts its actions under the text, which gets the whole width', async ({ page }) => {
  const { t } = await openCourse(page, 'ar', 320, 640);
  await page.getByRole('button', { name: fill(t.common.optionsFor, 'المحاضرة 1'), exact: true }).click();
  await page.getByRole('menuitem', { name: t.courses.card.delete }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: t.common.delete }).click();
  const toast = page.locator('[data-toast]');
  const text = (await toast.locator('p').boundingBox())!;
  const undo = (await toast.getByRole('button', { name: t.lectures.delete.undo }).boundingBox())!;
  const close = (await toast.getByRole('button', { name: t.common.dismiss }).boundingBox())!;
  const box = (await toast.boundingBox())!;
  expect(undo.y).toBeGreaterThanOrEqual(text.y + text.height);
  // The text has the row to itself, next to the icon and ×: more than half the toast.
  expect(text.width).toBeGreaterThan(box.width / 2);
  expect(close.y).toBeLessThan(undo.y);
  // RTL: Undo starts under the text's start (right), inside the toast.
  expect(Math.abs(undo.x + undo.width - (text.x + text.width))).toBeLessThanOrEqual(1);
  expect(undo.x).toBeGreaterThanOrEqual(box.x);
});

test('en 320px: a banner puts its action under the text (the course "being deleted" state, opened by Back)', async ({ page }) => {
  const { t, course } = await openCourse(page, 'en', 320, 640);
  await page.getByRole('button', { name: fill(t.courses.card.deleteLabel, course.course_name) }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: t.common.delete }).click();
  await expect(page).toHaveURL(/\/courses$/);
  await page.goBack();
  const banner = page.getByRole('status').filter({ hasText: fill(t.course.deleting, course.course_name) });
  const text = (await banner.getByText(fill(t.course.deleting, course.course_name)).boundingBox())!;
  const undo = (await banner.getByRole('button', { name: t.lectures.delete.undo }).boundingBox())!;
  expect(undo.y).toBeGreaterThanOrEqual(text.y + text.height);
  // LTR: Undo lines up with the start of the text.
  expect(Math.abs(undo.x - text.x)).toBeLessThanOrEqual(1);
});

test('375px: the phone bar keeps its place when a dialog locks the page (its scrollbar goes away)', async ({ page }) => {
  const { t } = await openCourse(page, 'en', 375, 740);
  const bar = page.locator('[data-bottom-bar]');
  const before = (await bar.boundingBox())!;
  await bar.getByRole('button', { name: t.lectures.upload.action }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  // The page's scrollbar went away (the lock is on) …
  expect(await page.evaluate(() => innerWidth - document.documentElement.clientWidth)).toBe(0);
  // … and the bar did not grow into its place.
  expect(await bar.boundingBox()).toEqual(before);
});

test('ar 320px: a menu opens towards the inside and stays on screen; near the bottom it opens upwards, above the phone bar', async ({ page }) => {
  const { t } = await openCourse(page, 'ar', 320, 640);
  const firstName = 'المحاضرة 1';
  const button = page.getByRole('button', { name: fill(t.common.optionsFor, firstName), exact: true });
  // Room below the button (near the top of the screen).
  await button.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 120));
  await button.click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  const box = (await menu.boundingBox())!;
  const wrapper = (await button.locator('..').boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
  // RTL: the button is at the row's left end; the menu lines up with it and opens to the right.
  expect(Math.abs(box.x - wrapper.x)).toBeLessThan(1);
  expect(box.y).toBeGreaterThanOrEqual(wrapper.y + wrapper.height);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(button).toBeFocused();

  // A row just above the bottom bar: its menu opens upwards instead of under the bar.
  const [bar] = await rectOf(page, '[data-bottom-bar]');
  const target = page.getByRole('button', { name: fill(t.common.optionsFor, 'المحاضرة 8'), exact: true });
  await target.evaluate((el, barTop) => {
    const r = el.getBoundingClientRect();
    window.scrollBy(0, r.bottom - (barTop - 8));
  }, bar.top);
  await target.click();
  const up = (await menu.boundingBox())!;
  const targetBox = (await target.boundingBox())!;
  expect(up.y + up.height).toBeLessThanOrEqual(targetBox.y + 0.5);
  expect(up.y + up.height).toBeLessThanOrEqual(bar.top);
});

test('a file dropped outside a drop zone does not leave the app; on the course page it opens the dialog with the file', async ({ page }, testInfo) => {
  const { t, course } = await openCourse(page, 'en', 1440, 900);
  // A real drag from the desktop (DevTools input events): the browser's own drop handling runs,
  // so a drop nobody refuses really opens the file in the tab.
  const file = testInfo.outputPath('Week 9.pdf');
  writeFileSync(file, '%PDF-1.7');
  const cdp = await page.context().newCDPSession(page);
  const drag = async (type: 'dragEnter' | 'dragOver' | 'drop' | 'dragCancel', x = 700, y = 500) =>
    cdp.send('Input.dispatchDragEvent', { type, x, y, data: { items: [], files: [file], dragOperationsMask: 1 } });

  // My courses accepts no files: the drop is refused and the page stays.
  await page.goto('/courses');
  await expect(page.getByRole('link', { name: course.course_name, exact: true })).toBeVisible();
  await drag('dragEnter');
  await drag('dragOver');
  await drag('drop');
  await page.waitForTimeout(500);
  expect(new URL(page.url()).pathname).toBe('/courses');

  // The course page accepts it anywhere: a hint while dragging, then the dialog with the file.
  await page.goBack();
  await expect(page.getByRole('heading', { level: 2, name: course.course_name })).toBeVisible();
  await drag('dragEnter');
  await drag('dragOver');
  await expect(page.getByText(t.lectures.upload.dropHere)).toBeVisible();
  await drag('drop');
  const dialog = page.getByRole('dialog', { name: t.lectures.upload.title });
  await expect(dialog.getByLabel(t.lectures.upload.name)).toHaveValue('Week 9');
  await expect(dialog.getByText('Week 9.pdf')).toBeVisible();
  await expect(page.getByText(t.lectures.upload.dropHere)).toBeHidden();

  // In the dialog, the zone shows that it takes the file.
  const zone = dialog.locator('label').filter({ has: page.locator('input[type=file]') });
  const zoneBox = (await zone.boundingBox())!;
  const [zx, zy] = [zoneBox.x + zoneBox.width / 2, zoneBox.y + zoneBox.height / 2];
  await drag('dragEnter', zx, zy);
  await drag('dragOver', zx, zy);
  await expect(zone).toHaveClass(/bg-primary-container/);
  await drag('dragCancel');
});

test('1440px: the whole card opens the course; hover outlines it and keyboard focus rings the whole card', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const api = await mockApi(page);
  const courses = mockCourses(api, sampleCourses('en'));
  mockLectures(api, courses, []);
  await prepare(page, { lang: 'en', theme: 'light', token: makeToken('sara') });
  await page.goto('/courses');
  const course = courses.courses[0];
  const link = page.getByRole('link', { name: course.course_name, exact: true });
  const card = page.locator('article').filter({ has: link });
  const primary = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--moein-primary').trim());
  const toRgb = (color: string) => page.evaluate((c) => {
    const el = document.createElement('i');
    el.style.color = c;
    document.body.append(el);
    const rgb = getComputedStyle(el).color;
    el.remove();
    return rgb;
  }, color);

  // Hover anywhere on the card (here: its lecture list), not only on the name.
  // (The point is over the lecture list: the stretched link covers the whole card.)
  const listPoint = { position: { x: 40, y: 140 } };
  await card.hover(listPoint);
  await expect.poll(() => card.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe(await toRgb(primary));

  // Keyboard: the ring goes around the card (the stretched link's ::after), not around the name.
  await page.getByRole('button', { name: locales.en.courses.add }).first().focus();
  await page.keyboard.press('Tab');
  await expect(link).toBeFocused();
  const ring = await link.evaluate((a) => {
    const after = getComputedStyle(a, '::after');
    return { own: getComputedStyle(a).outlineStyle, style: after.outlineStyle, width: after.outlineWidth, position: after.position, inset: after.inset };
  });
  expect(ring).toEqual({ own: 'none', style: 'solid', width: '2px', position: 'absolute', inset: '0px' });

  // A click on the lecture list (not the name) opens the course.
  await card.click(listPoint);
  await expect(page).toHaveURL(new RegExp(`/courses/${course.course_id}$`));
});
