import { expect, test } from '@playwright/test';
import { openWithBell as open } from './notificationSupport';

// The bell's movements, with real scrollbars.
test.use({ reducedMotion: 'no-preference', launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

test('phone: the number fades out inside the bell, with its digits and under the dark layer', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 720 });
  const { bell, badge, lines } = await open(page, { fill: (all) => all.add('summaryReady', { count: 3 }) });
  await expect(badge).toHaveAttribute('data-count', '3');
  await bell.click();
  await page.waitForTimeout(400);
  // Every copy of the red circle put into the page from now on.
  await page.evaluate(() => {
    const seen: { count: string | null; inBell: boolean }[] = ((window as unknown as { seen: unknown }).seen = []);
    new MutationObserver((records) => {
      for (const node of records.flatMap((record) => [...record.addedNodes])) if (node instanceof HTMLElement && node.classList.contains('bg-error')) seen.push({ count: node.getAttribute('data-count'), inBell: !!node.closest('header button') });
    }).observe(document.body, { childList: true, subtree: true });
  });
  await lines.first().click();
  await expect(page).toHaveURL(/\/courses$/);
  await expect(bell.locator('[data-count]')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { seen: unknown }).seen)).toEqual([{ count: '3', inBell: true }]);
});

test('closing the panel while it is still opening shows no scrollbar', async ({ page }) => {
  const { bell, lines } = await open(page, { fill: (all) => (all.add('summaryReady'), all.add('summaryFailed')) });
  await bell.click();
  await expect(lines).toHaveCount(2);
  const scrolls = await page.evaluate(async () => {
    const button = document.querySelector<HTMLElement>('header button[aria-expanded="true"]')!;
    button.click();
    await new Promise((done) => setTimeout(done, 300));
    button.click();
    await new Promise((done) => setTimeout(done, 20));
    // Its first moment: a little smaller than it will be.
    const panel = document.querySelector<HTMLElement>('header .menu-panel')!;
    for (const animation of panel.getAnimations()) {
      animation.pause();
      animation.currentTime = 1;
    }
    button.click();
    await new Promise((done) => requestAnimationFrame(done));
    const copy = document.querySelector<HTMLElement>('body > .menu-panel')!;
    return { bar: copy.offsetWidth - copy.clientWidth - 2, overflow: copy.scrollHeight > copy.clientHeight };
  });
  expect(scrolls.overflow).toBe(true); // the case is the one meant
  expect(scrolls.bar).toBe(0);
});
