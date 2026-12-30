import { expect, test, type Page } from '@playwright/test';
import { makePlan, planId, samplePlan } from '../src/test/planServer';
import { localToday, setupPlans, type PlanControl } from './planSupport';
import { locales, type Lang } from './support';

// Deleting a study plan, from the list and from its page: asks first, ten seconds to undo, "deleted" only after the server.

const LANGS = ['ar', 'en'] as const;
const CURRENT = planId(9);
const FIRST = planId(8);
const named = (text: string, name: string) => text.replace('{{name}}', name);
const row = (page: Page, id: string) => page.locator(`[data-plan-link="${id}"]`);
const toast = (page: Page) => page.locator('[data-toast]');
const dialog = (page: Page) => page.getByRole('alertdialog');
const deletes = (calls: readonly string[]) => calls.filter((call) => call.startsWith('DELETE'));
const left = (control: PlanControl) => control.server.state.plans.map((plan) => plan.plan_id);
const nameOf = (lang: Lang) => (lang === 'ar' ? 'شبكات الحاسب' : 'Computer Networks');

/** The current plan and five that are over, each with its own exam. */
async function setup(page: Page, lang: Lang) {
  const today = localToday();
  const old = [8, 7, 6, 5, 4].map((n) => makePlan({ n, today, start: -40 * (9 - n), courses: [[n === 8 ? nameOf(lang) : `Course ${n}`, -30 * (9 - n)]], tasks: [{ day: -35 * (9 - n) }] }));
  const s = await setupPlans(page, lang, [samplePlan(lang, today, 9), ...old]);
  await page.goto('/study-plans');
  await expect(row(page, FIRST)).toBeVisible();
  return { ...s, m: locales[lang], name: nameOf(lang) };
}
type Setup = Awaited<ReturnType<typeof setup>>;

async function ask(page: Page, s: Setup, name = s.name) {
  // The name in a label has invisible marks around it (its own direction).
  await page.getByRole('button', { name: new RegExp(named(s.m.common.optionsFor, `.*${name}.*`)) }).click();
  await page.getByRole('menuitem', { name: s.t.delete.action }).click();
  await expect(dialog(page)).toContainText(s.t.delete.body);
}
const confirm = (page: Page, s: Setup) => dialog(page).getByRole('button', { name: s.m.common.delete }).click();
/** The rest of the ten seconds is skipped. */
const skip = (page: Page, s: Setup) => toast(page).getByRole('button', { name: s.m.common.dismiss }).click();

for (const lang of LANGS) {
  for (const [width, height] of [[1440, 900], [375, 812], [320, 568]] as const) {
    test(`${lang} ${width}px: from the list, after ten seconds, and only then "deleted"`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const s = await setup(page, lang);
      let answer = () => {};
      s.control.instead = (call) => (call.startsWith('DELETE') ? new Promise<void>((resolve) => (answer = resolve)) : undefined);
      await ask(page, s);
      const outside = await dialog(page).evaluate((node) => {
        const box = node.getBoundingClientRect();
        return box.left < -0.5 || box.right > window.innerWidth + 0.5 || node.scrollWidth > node.clientWidth;
      });
      expect(outside).toBe(false);
      expect(deletes(s.api.calls)).toEqual([]);
      await confirm(page, s);
      await expect(row(page, FIRST)).toHaveCount(0);
      await expect(toast(page)).toContainText(s.name);
      await page.waitForTimeout(3000);
      expect(deletes(s.api.calls)).toEqual([]);
      await expect.poll(() => deletes(s.api.calls).length, { timeout: 12_000 }).toBe(1);
      const done = s.t.delete.done.split('{{name}}').filter((part) => part.trim());
      for (const part of done) await expect(toast(page)).not.toContainText(part.trim());
      answer();
      for (const part of done) await expect(toast(page)).toContainText(part.trim());
      await expect(row(page, FIRST)).toHaveCount(0);
      expect(left(s.control)).not.toContain(FIRST);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      expect(s.api.unhandled).toEqual([]);
    });
  }

  test(`${lang}: from its page to the list, and Undo brings it back with the focus`, async ({ page }) => {
    const s = await setup(page, lang);
    await row(page, FIRST).click();
    await expect(page).toHaveURL(new RegExp(FIRST));
    await ask(page, s);
    await confirm(page, s);
    await expect(page).toHaveURL(/\/study-plans$/);
    await expect(row(page, CURRENT).first()).toBeVisible();
    await expect(row(page, FIRST)).toHaveCount(0);
    await toast(page).getByRole('button', { name: s.m.lectures.delete.undo }).click();
    await expect(row(page, FIRST)).toBeFocused();
    expect(deletes(s.api.calls)).toEqual([]);
    expect(left(s.control)).toContain(FIRST);
  });
}

test('the server cannot: the plan is back, a message says so, and trying again works', async ({ page }) => {
  const s = await setup(page, 'ar');
  s.control.instead = (call) => (call.startsWith('DELETE') ? { status: 503, body: { error: 'x' } } : undefined);
  await ask(page, s);
  await confirm(page, s);
  await skip(page, s);
  await expect(toast(page)).toContainText(s.t.delete.failed.split('{{name}}')[0].trim());
  await expect(row(page, FIRST)).toBeVisible();
  s.control.instead = undefined;
  await toast(page).getByRole('button', { name: s.m.common.retry }).click();
  await expect(toast(page)).toContainText(s.t.delete.done.split('{{name}}')[0].trim());
  await expect(row(page, FIRST)).toHaveCount(0);
});

test('deleted on another device already: counts as deleted, not as an error', async ({ page }) => {
  const s = await setup(page, 'en');
  await ask(page, s);
  await confirm(page, s);
  s.control.server.state.plans = s.control.server.state.plans.filter((plan) => plan.plan_id !== FIRST);
  await skip(page, s);
  await expect(toast(page)).toContainText('was deleted');
  await expect(row(page, FIRST)).toHaveCount(0);
});

test('its page while it is being deleted offers Undo; then it says that the plan is gone', async ({ page }) => {
  const s = await setup(page, 'en');
  await row(page, FIRST).click();
  await expect(page.getByRole('main').getByRole('link', { name: s.t.back })).toBeVisible();
  await ask(page, s);
  await confirm(page, s);
  await expect(page).toHaveURL(/\/study-plans$/);
  await page.goBack();
  await expect(page.getByRole('main').getByRole('button', { name: s.m.lectures.delete.undo })).toBeVisible();
  await skip(page, s);
  await expect(page.getByRole('main').getByRole('heading', { name: s.t.notFound.title })).toBeVisible();
});

test('the current plan goes: the next one takes its place, without a page that is half empty', async ({ page }) => {
  const s = await setup(page, 'en');
  await ask(page, s, 'Databases.*Software');
  await confirm(page, s);
  await expect(page.locator('[data-task]')).toHaveCount(0);
  await expect(page.getByText(s.t.noCurrent)).toBeVisible();
  await toast(page).getByRole('button', { name: s.m.lectures.delete.undo }).click();
  await expect(page.locator('[data-task]').first()).toBeVisible();
});

test('keyboard: the menu, the question and Delete; the focus never gets lost', async ({ page }) => {
  const s = await setup(page, 'en');
  await page.getByRole('button', { name: new RegExp(`.*${s.name}.*`) }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: s.t.delete.action })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: new RegExp(`.*${s.name}.*`) })).toBeFocused();
  await ask(page, s);
  await confirm(page, s);
  await expect(row(page, FIRST)).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
});

test.describe('on a phone', () => {
  test.use({ hasTouch: true, viewport: { width: 375, height: 667 } });

  test('the question is a sheet: pulled down or a tap outside closes it, deletes nothing, and the page stays where it was', async ({ page }) => {
    const s = await setup(page, 'ar');
    await row(page, planId(6)).evaluate((node) => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const before = await page.evaluate(() => window.scrollY);
    expect(before).toBeGreaterThan(200);
    const sheet = page.locator('dialog');
    const open = async () => {
      await page.getByRole('button', { name: /Course 6/ }).tap();
      await page.getByRole('menuitem', { name: s.t.delete.action }).tap();
      await expect(sheet).toBeVisible();
      await sheet.evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)));
      const box = (await sheet.boundingBox())!;
      expect(Math.round(box.y + box.height)).toBe(667);
      expect(await page.evaluate(() => window.scrollY)).toBe(before);
      return { x: box.x + box.width / 2, y: box.y + 30 };
    };
    const at = await open();
    const touch = await page.context().newCDPSession(page);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
    for (let i = 1; i <= 12; i++) {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: at.x, y: at.y + i * 16 }] });
      await page.waitForTimeout(16);
    }
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(sheet).toHaveCount(0);
    await open();
    await page.touchscreen.tap(187, 20);
    await expect(sheet).toHaveCount(0);
    expect(await page.evaluate(() => window.scrollY)).toBe(before);
    await expect(row(page, planId(6))).toBeVisible();
    await expect(toast(page)).toHaveCount(0);
    expect(deletes(s.api.calls)).toEqual([]);
  });
});
