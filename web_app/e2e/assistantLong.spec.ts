import { expect, test } from '@playwright/test';
import { conversationId, makeToken, mockApi, mockAssistant, prepare, sampleAnswer, sampleConversations } from './support';

// How fast a very long conversation is. No trace here: it copies the whole page at every step, and
// that would be measured too.

test.use({ reducedMotion: 'no-preference', trace: 'off' });

test('200 messages: the latest are there at once, the older come without moving the page, and typing stays quick', { tag: '@speed' }, async ({ page }) => {
  test.slow(); // typing is measured on a CPU slowed four times
  const api = await mockApi(page);
  await prepare(page, { lang: 'ar', theme: 'light', token: makeToken('sara') });
  const state = mockAssistant(api, sampleConversations('ar'));
  state.conversations[1].messages = Array.from({ length: 200 }, (_, i) => ({
    message_id: `50000000-0000-4000-8000-0000000${String(10_000 + i)}`,
    role: i % 2 ? ('assistant' as const) : ('user' as const),
    content: i % 2 ? sampleAnswer('ar') : `سؤال ${i / 2 + 1}`,
    created_at: new Date().toISOString(),
  }));
  await page.goto(`/assistant/${conversationId(1)}`);
  await expect(page.locator('[data-answer]')).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  // The time one letter takes: the quickest of thirteen, as other programs only ever add to it.
  const typing = async () => {
    await page.locator('[data-composer] textarea').focus();
    return page.evaluate(async () => {
      const times: number[] = [];
      for (const letter of 'اشرح لي الفرق') {
        const start = performance.now();
        document.execCommand('insertText', false, letter);
        await new Promise((resolve) => setTimeout(resolve, 0)); // React's work is done
        times.push(performance.now() - start);
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      return Math.min(...times);
    });
  };
  // Three rounds: right after the messages came, the browser is still painting them.
  const steady = async () => {
    const rounds: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      rounds.push(await typing());
      await page.waitForTimeout(300);
    }
    return Math.min(...rounds);
  };
  // Every frame: how many answers there are, and where the last one is.
  await page.evaluate(() => {
    const w = window as unknown as { seen: number[][] };
    w.seen = [];
    const look = () => {
      const answers = document.querySelectorAll('[data-answer]');
      if (answers.length > 1) w.seen.push([answers.length, Math.round(answers[answers.length - 1].getBoundingClientRect().bottom)]);
      if (answers.length < 100) requestAnimationFrame(look);
      else requestAnimationFrame(() => w.seen.push([100, Math.round(answers[99].getBoundingClientRect().bottom)]));
    };
    look();
  });
  await page.locator(`[data-conversation-link="${conversationId(2)}"]`).click();
  await expect(page.locator('[data-answer]')).toHaveCount(100, { timeout: 20_000 });
  await page.waitForTimeout(500);
  const seen = await page.evaluate(() => (window as unknown as { seen: number[][] }).seen);
  expect(seen[0][0]).toBe(10);
  const settled = seen.filter(([count], i) => count === 100 || i > 20).map(([, bottom]) => bottom);
  expect(Math.max(...settled) - Math.min(...settled)).toBeLessThanOrEqual(1);
  // Only now: beside the other tests, a page slowed all the way once took over 20 s to draw the older messages.
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  // Beside a short conversation on the same machine: a limit in milliseconds would depend on how busy it is.
  const long = await steady();
  await page.locator(`[data-conversation-link="${conversationId(3)}"]`).click();
  await expect(page.locator('[data-answer]')).not.toHaveCount(100);
  await page.waitForTimeout(500);
  const short = await steady();
  expect(long).toBeLessThan(short * 2.5 + 40);
});
