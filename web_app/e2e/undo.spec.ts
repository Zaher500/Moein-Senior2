import { expect, test, type Page } from '@playwright/test';
import { locales, makeToken, mockApi, mockCourses, mockLectures, prepare, sampleCourses, sampleLectures } from './support';

// The undo countdown (10 s) in a real browser: it pauses only for a mouse that really moves over the
// toast or keyboard focus inside it, always resumes from the time left, and the bar shows exactly
// the time left. Regression for "the bar stops by itself" (stage 1 trial).
const en = locales.en;
test.use({ reducedMotion: 'no-preference' });

async function deleteSecondLecture(page: Page, how: 'click' | 'tap' = 'click') {
  const api = await mockApi(page);
  const courses = mockCourses(api, sampleCourses('en'));
  const course = courses.courses[0];
  const state = mockLectures(api, courses, sampleLectures('en', course.course_id).slice(0, 3));
  await prepare(page, { lang: 'en', theme: 'light', token: makeToken('sara') });
  await page.goto(`/courses/${course.course_id}`);
  const target = sampleLectures('en', course.course_id)[1];
  const menu = page.getByRole('button', { name: en.common.optionsFor.replace('{{name}}', target.lecture_name) });
  const item = page.getByRole('menuitem', { name: en.courses.card.delete });
  const confirm = page.getByRole('alertdialog').getByRole('button', { name: en.common.delete });
  for (const step of [menu, item, confirm]) await (how === 'tap' ? step.tap() : step.click());
  const toast = page.locator('[data-toast]').filter({ hasText: target.lecture_name });
  await expect(toast).toBeVisible();
  return { state, toast, target, confirmedAt: Date.now() };
}

/** The bar's width as a share of the toast (its scaleX), read from the browser. */
const barShare = (page: Page) =>
  page.getByTestId('toast-countdown').evaluate((bar) => {
    const transform = getComputedStyle(bar).transform;
    return transform === 'none' ? 1 : new DOMMatrixReadOnly(transform).a;
  });

test('a resting pointer, enter events without movement, and focus from a click do not pause it', async ({ page }) => {
  const { state, toast, target } = await deleteSecondLecture(page);
  // The pointer is already where the toast is, and has not moved: Chrome then sends boundary events
  // (after a layout change or a scroll) with no movement.
  await toast.evaluate((node) => {
    const at = node.getBoundingClientRect();
    const init = { bubbles: true, clientX: at.x + 40, clientY: at.y + 20 };
    node.dispatchEvent(new PointerEvent('pointerover', { ...init, pointerType: 'mouse' }));
    node.dispatchEvent(new PointerEvent('pointerenter', { ...init, pointerType: 'mouse' }));
    node.dispatchEvent(new MouseEvent('mouseover', init));
    node.dispatchEvent(new PointerEvent('pointermove', { ...init, pointerType: 'mouse', movementX: 0, movementY: 0 }));
    node.dispatchEvent(new MouseEvent('mousemove', init));
  });
  // Focus put inside the toast by code after a click (not keyboard focus).
  await page.mouse.click(5, 300);
  await toast.getByRole('button', { name: en.lectures.delete.undo }).evaluate((b: HTMLElement) => b.focus());
  await expect(toast).not.toHaveAttribute('data-paused');
  await expect.poll(() => state.deletes, { timeout: 12_000 }).toEqual([target.lecture_id]);
});

test('a tap on the toast does not pause it (touch has no hover)', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true, reducedMotion: 'no-preference' });
  const page = await context.newPage();
  const { state, toast, target } = await deleteSecondLecture(page, 'tap');
  await toast.locator('p').tap();
  await expect(toast).not.toHaveAttribute('data-paused');
  await expect.poll(() => state.deletes, { timeout: 12_000 }).toEqual([target.lecture_id]);
  await context.close();
});

test('a mouse moving over it pauses it; leaving resumes from the time left, and the bar shows that time', async ({ page }) => {
  const { state, toast, target, confirmedAt } = await deleteSecondLecture(page);
  await page.waitForTimeout(3_000 - (Date.now() - confirmedAt));
  const box = (await toast.boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + box.height / 2, { steps: 4 });
  await expect(toast).toHaveAttribute('data-paused');
  const shareAtPause = await barShare(page);
  expect(shareAtPause).toBeGreaterThan(0.6);
  expect(shareAtPause).toBeLessThan(0.75);
  await page.waitForTimeout(3_000);
  expect(await barShare(page)).toBeCloseTo(shareAtPause, 2); // held while paused
  expect(state.deletes).toEqual([]);

  await page.mouse.move(5, 300, { steps: 4 });
  const resumedAt = Date.now();
  await expect(toast).not.toHaveAttribute('data-paused');
  await page.waitForTimeout(3_000);
  // The bar keeps telling the truth: share left = time left / 10 s.
  const elapsed = (Date.now() - resumedAt) / 10_000;
  expect(Math.abs((await barShare(page)) - (shareAtPause - elapsed))).toBeLessThan(0.05);
  expect(state.deletes).toEqual([]);
  // It ends after the time that was left, not after a fresh 10 s.
  await expect.poll(() => state.deletes, { timeout: shareAtPause * 10_000 + 2_000 }).toEqual([target.lecture_id]);
  expect(Date.now() - resumedAt).toBeLessThan(shareAtPause * 10_000 + 1_500);
});

test('keyboard focus inside pauses it, and leaving with Tab resumes it', async ({ page }) => {
  const { state, toast, target } = await deleteSecondLecture(page);
  await page.mouse.move(5, 300);
  const undo = toast.getByRole('button', { name: en.lectures.delete.undo });
  // Reach Undo with the keyboard: Shift+Tab from the toast's close button region.
  await page.keyboard.press('Tab');
  await undo.focus(); // keyboard modality is set by the Tab above, so this is :focus-visible
  await expect(toast).toHaveAttribute('data-paused');
  await page.waitForTimeout(2_000);
  expect(state.deletes).toEqual([]);
  await page.keyboard.press('Tab'); // to the close button: still inside
  await expect(toast).toHaveAttribute('data-paused');
  await page.keyboard.press('Tab'); // out of the toast
  await expect(toast).not.toHaveAttribute('data-paused');
  await expect.poll(() => state.deletes, { timeout: 12_000 }).toEqual([target.lecture_id]);
});

/** Every frame: where the row after the deleted one is, and what the toast says and how high it is. */
async function watchFrames(page: Page) {
  await page.evaluate(() => {
    const frames: Array<{ at: number; top: number | null; text: string; height: number; busy: boolean }> = [];
    Object.assign(window, { frames });
    const follow = () => {
      const row = document.querySelectorAll('[data-lecture-link]');
      const toast = document.querySelector<HTMLElement>('[data-toast]');
      const last = row[row.length - 1]?.closest('li');
      frames.push({ at: performance.now(), top: last ? last.getBoundingClientRect().top : null, text: toast?.querySelector('p')?.textContent ?? '', height: toast?.offsetHeight ?? 0, busy: !!toast?.querySelector('.animate-spin') });
      requestAnimationFrame(follow);
    };
    follow();
  });
  return () => page.evaluate(() => (window as unknown as { frames: Array<{ at: number; top: number | null; text: string; height: number; busy: boolean }> }).frames);
}

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`${reducedMotion}: X sends it now: "deleting…" can be read, then the same toast says "deleted", at the same height`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    const { toast, target } = await deleteSecondLecture(page);
    const node = await toast.elementHandle();
    const frames = await watchFrames(page);
    await toast.getByRole('button', { name: en.common.dismiss }).click();
    await expect(page.locator('[data-toast]')).toContainText(en.lectures.delete.done.replace('{{name}}', target.lecture_name));
    expect(await page.locator('[data-toast]').evaluate((now, before) => now === before, node)).toBe(true);
    const seen = await frames();
    const busy = seen.filter((frame) => frame.busy);
    expect(busy.at(-1)!.at - busy[0].at).toBeGreaterThan(600);
    expect(busy.at(-1)!.at - busy[0].at).toBeLessThan(1500);
    expect(new Set(seen.map((frame) => frame.height)).size).toBe(1);
  });
}

test('the deleted row fades out in its place, and the row below glides up; Undo makes room for it again', async ({ page }) => {
  const api = await mockApi(page);
  const courses = mockCourses(api, sampleCourses('en'));
  const course = courses.courses[0];
  mockLectures(api, courses, sampleLectures('en', course.course_id).slice(0, 3));
  await prepare(page, { lang: 'en', theme: 'light', token: makeToken('sara') });
  await page.goto(`/courses/${course.course_id}`);
  const target = sampleLectures('en', course.course_id)[1];
  await page.getByRole('button', { name: en.common.optionsFor.replace('{{name}}', target.lecture_name) }).click();
  await page.getByRole('menuitem', { name: en.courses.card.delete }).click();
  await page.waitForTimeout(400);
  const frames = await watchFrames(page);
  const tops = async (from: number) => (await frames()).slice(from).map((frame) => Math.round(frame.top!));
  /** It goes from one place to the other in small steps and never back. */
  const glides = (all: number[]) => {
    const steps = all.slice(1).map((top, i) => top - all[i]).filter(Boolean);
    const way = all.at(-1)! - all[0];
    expect(Math.abs(way)).toBeGreaterThan(40);
    expect(steps.length).toBeGreaterThan(4);
    expect(steps.every((step) => Math.sign(step) === Math.sign(way))).toBe(true);
  };
  await page.getByRole('alertdialog').getByRole('button', { name: en.common.delete }).click();
  await page.waitForTimeout(600);
  glides(await tops(0));
  const count = (await frames()).length;
  await page.locator('[data-toast]').getByRole('button', { name: en.lectures.delete.undo }).click();
  await page.waitForTimeout(600);
  glides(await tops(count));
});
