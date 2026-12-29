import { expect, test, type Page } from '@playwright/test';
import { shiftDay } from '../src/test/planServer';
import { askAgain, createFromReview, localToday, newPlanTexts, pickDate, planTexts, setupNewPlan } from './planSupport';

// Nothing jumps on the way to a new plan. Each of these was seen in a slow recording.

const t = newPlanTexts.en;
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
/** After the browser has put back the place it had kept, which it does a moment later. */
const settled = (page: Page) => page.evaluate(() => new Promise((resolve) => setTimeout(() => resolve(window.scrollY), 300)));

test('Back to the step before opens it at its top; back from another page, where it was', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 560 });
  const { study } = await setupNewPlan(page, 'en');
  await page.goto('/study-plans/new');
  await page.locator('[data-course] h3 button').first().click();
  await page.getByRole('checkbox', { name: study.lectures[0].lecture_name }).check();
  await press(page, t.next);
  await pickDate(page, page.getByLabel(t.time.exam), shiftDay(localToday(), 12));
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(80);
  await press(page, t.next);
  await expect(page.getByRole('heading', { name: t.review.title })).toBeVisible();
  await press(page, t.back);
  await expect(page.getByRole('heading', { name: t.time.title })).toBeInViewport({ ratio: 1 });
  expect(await settled(page)).toBe(0);
  await press(page, t.back);
  await expect(page.getByRole('heading', { name: t.lectures.title })).toBeInViewport({ ratio: 1 });
  expect(await settled(page)).toBe(0);
  // To the empty course and back: the student goes on where they were.
  await page.locator('[data-course] h3 button').last().click();
  const link = page.locator('[data-course]').last().getByRole('link');
  await link.evaluate((node) => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const place = async () => Math.round((await link.boundingBox())!.y);
  const before = await settled(page);
  const at = await place();
  expect(before).toBeGreaterThan(80);
  await link.click();
  await expect(page).toHaveURL(/\/courses\//);
  await page.goBack();
  await expect(link).toBeVisible();
  const after = await settled(page);
  expect([after, await place()]).toEqual([before, at]);
});

test('from the last step to the plan, "All plans" stays in its place; and "you can leave" goes when the plan opens', async ({ page }) => {
  const { control } = await setupNewPlan(page, 'en');
  const link = page.getByRole('main').getByRole('link', { name: planTexts.en.back });
  const middle = async () => {
    const box = (await link.boundingBox())!;
    return box.y + box.height / 2;
  };
  await page.goto('/study-plans/new');
  await expect(page.locator('[data-course]').first()).toBeVisible();
  await page.waitForTimeout(400); // the page has come in
  const first = await middle();
  await createFromReview(page, 'en');
  await expect(page.getByText(t.waiting.leave)).toBeVisible();
  await page.waitForTimeout(400);
  expect(Math.abs((await middle()) - first)).toBeLessThan(1);
  control.server.finish();
  await askAgain(page);
  await expect(page.getByRole('heading', { name: t.waiting.titleReady })).toBeVisible();
  await expect(page.getByText(t.waiting.leave)).toBeHidden({ timeout: 500 });
  await expect(page.locator('[data-task]').first()).toBeVisible();
  await page.waitForTimeout(400);
  expect(Math.abs((await middle()) - first)).toBeLessThan(1);
});
