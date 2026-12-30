import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import ar from '../src/features/assistant/locales/ar.json' with { type: 'json' };
import en from '../src/features/assistant/locales/en.json' with { type: 'json' };
import { conversationId, locales, makeToken, mockApi, mockAssistant, prepare, sampleAnswer, sampleCitedAnswer, sampleConversations, sampleSources, type Lang, type Theme } from './support';

// The assistant on small and unusual screens, with a finger, with the keyboard only, for a screen
// reader.

test.use({ reducedMotion: 'no-preference' });

const texts = { ar: ar.assistant, en: en.assistant };
const urlOf = (n: number) => `/assistant/${conversationId(n)}`;
const file = (name: string) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\n%test') });
const BAD = { ...file('notes.docx'), buffer: Buffer.from('text') };

async function setup(page: Page, lang: Lang, theme: Theme = 'light') {
  const api = await mockApi(page);
  await prepare(page, { lang, theme, token: makeToken('sara') });
  const conversations = sampleConversations(lang);
  const state = mockAssistant(api, conversations);
  return { api, state, t: texts[lang] };
}
const box = (page: Page) => page.locator('[data-composer] textarea');
const add = (page: Page, ...files: ReturnType<typeof file>[]) => page.getByTestId('file-picker').setInputFiles(files);
const rect = async (at: Locator) => (await at.boundingBox())!;
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const SCREENS = [
  ['320 px', 320, 568],
  ['375 px', 375, 667],
  ['keyboard open', 375, 400],
  ['landscape', 812, 375],
  ['1440 px at 200% zoom', 720, 450],
] as const;

for (const width of [375, 900, 1440]) {
  test(`${width}px: the greeting fits a window of 600 to 800 px without scrolling`, async ({ page }) => {
    await setup(page, 'ar');
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/assistant');
    await expect(page.locator('[data-room] ul')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    for (let height = 800; height >= 600; height -= 25) {
      await page.setViewportSize({ width, height });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight - innerHeight), { message: `${height}px` }).toBeLessThanOrEqual(0);
    }
    // Nothing had to go for it.
    await expect(page.locator('[data-room]')).toHaveAttribute('data-room', 'all');
  });
}

for (const [name, width, height] of SCREENS) {
  for (const lang of ['ar', 'en'] as const) {
    test(`${lang}, ${name}: the empty page starts at its greeting, and files with a warning never cut it`, async ({ page }) => {
      const { t } = await setup(page, lang);
      await page.setViewportSize({ width, height });
      await page.goto('/assistant');
      const greeting = page.locator('[data-room] h2');
      await expect(greeting).toBeVisible();
      expect(await page.evaluate(() => scrollY)).toBe(0);
      await expect(page.getByRole('button', { name: t.jump.latest })).toHaveCount(0);
      expect(await page.locator('h1').evaluate((h1) => h1.scrollWidth - h1.clientWidth)).toBeLessThanOrEqual(0);
      await add(page, file('a.pdf'), file('b.pdf'), BAD);
      await expect(page.locator('[data-composer] [role=alert]')).toBeVisible();
      await page.waitForTimeout(400);
      const composer = await rect(page.locator('[data-composer]'));
      const bar = await rect(page.locator('.assistant-bar'));
      for (const part of [greeting, page.locator('[data-room] p').first()]) {
        if ((await page.locator('[data-room]').getAttribute('data-room')) === 'none') break; // all of it has made room
        const at = await rect(part);
        expect(at.y).toBeGreaterThanOrEqual(bar.y + bar.height);
        expect(at.y + at.height).toBeLessThanOrEqual(composer.y + 16);
      }
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      // Everything is back when the files are gone.
      for (let i = 0; i < 2; i += 1) await page.locator('[data-composer] li button').first().click();
      await expect(page.locator('[data-room]')).toHaveAttribute('data-room', 'all');
      await expect(page.getByRole('button', { name: t.welcome.quiz })).toBeVisible();
    });
  }
  test(`${name}: long words, links, code and tables stay inside the page`, async ({ page }) => {
    const { state } = await setup(page, 'ar');
    const word = 'x'.repeat(150);
    const link = `https://example.com/${'very-long-path/'.repeat(10)}`;
    state.conversations[1].messages[0].content = `${word} ${link}`;
    state.conversations[1].messages[1].content = `انظر ${link} و ${word}\n\n\`${word}\`\n\n\`\`\`sql\nSELECT ${'student_name, '.repeat(20)}\n\`\`\`\n\n|${' أ |'.repeat(9)}\n|${'---|'.repeat(9)}\n|${` ${word.slice(0, 20)} |`.repeat(9)}`;
    await page.setViewportSize({ width, height });
    await page.goto(urlOf(2));
    await expect(page.locator('table')).toBeAttached();
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    const table = page.locator('[role=region]:has(table)');
    expect(await table.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
    await expect(table).toHaveAttribute('tabindex', '0');
    // Everything can be read above the message box.
    const last = page.locator('[data-answer] button').last();
    expect((await rect(last)).y + (await rect(last)).height).toBeLessThanOrEqual((await rect(page.locator('[data-composer] form'))).y);
  });
}

test('Safari’s keyboard covers the page: the message box and the toasts are above it, and a zoom is no keyboard', async ({ page }) => {
  const { state, t } = await setup(page, 'ar');
  await page.setViewportSize({ width: 375, height: 700 });
  state.delayMs = 700;
  await page.goto(urlOf(1));
  await expect(page.locator('[data-answer]')).toBeVisible();
  const view = (height: number, scale = 1) =>
    page.evaluate(
      ([h, s]) => {
        for (const [key, value] of Object.entries({ height: h, scale: s, offsetTop: 0 })) Object.defineProperty(visualViewport, key, { value, configurable: true });
        visualViewport!.dispatchEvent(new Event('resize'));
      },
      [height, scale],
    );
  await view(400);
  const form = page.locator('[data-composer] form');
  await expect.poll(async () => (await rect(form)).y + (await rect(form)).height).toBeLessThanOrEqual(400);
  // An answer in another conversation: its toast.
  await box(page).fill('سؤال');
  await page.locator('[data-composer] [type=submit]').click();
  await page.getByRole('button', { name: t.conversations }).click();
  await page.getByRole('dialog').getByRole('link', { name: t.newConversation, exact: true }).click();
  await expect(page.getByText(t.toast.answered)).toBeVisible();
  await page.waitForTimeout(400);
  const toast = await rect(page.locator('[data-toast]'));
  expect(toast.y + toast.height).toBeLessThanOrEqual((await rect(form)).y);
  await view(400, 2);
  await expect.poll(async () => (await rect(form)).y).toBeGreaterThan(500);
});

test('a notch and the home bar: nothing important is under them', async ({ page }) => {
  await setup(page, 'en');
  const cdp = await page.context().newCDPSession(page);
  await page.setViewportSize({ width: 812, height: 375 });
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { left: 47, right: 47, bottom: 21 } });
  await page.goto(urlOf(1));
  await expect(page.locator('[data-answer]')).toBeVisible();
  const form = await rect(page.locator('[data-composer] form'));
  expect(form.x).toBeGreaterThanOrEqual(47);
  expect(form.x + form.width).toBeLessThanOrEqual(812 - 47);
  expect(form.y + form.height).toBeLessThanOrEqual(375 - 21);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
});

test.describe('with a finger', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 700 } });

  test('Enter makes a new line, and the button sends', async ({ page }) => {
    const { state } = await setup(page, 'ar');
    await page.goto(urlOf(2));
    await box(page).fill('سطر');
    await box(page).press('Enter');
    await expect(box(page)).toHaveValue('سطر\n');
    expect(state.sent).toEqual([]);
    await page.locator('[data-composer] [type=submit]').tap();
    await expect.poll(() => state.sent).toEqual(['سطر']);
  });

  test('everything can be pressed on at least 44 px (a number in the text: as much as its line allows)', async ({ page }) => {
    const { state, t } = await setup(page, 'ar');
    Object.assign(state.conversations[0].messages[1], { content: sampleCitedAnswer('ar'), sources: sampleSources('ar') });
    const small = () =>
      page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('header :is(a,button), .assistant-page :is(a,button), dialog :is(a,button), .toast-region :is(a,button)')].flatMap((node) => {
          const own = node.getBoundingClientRect();
          if (own.width === 0 || getComputedStyle(node).visibility === 'hidden') return [];
          const sizes = [own, ...['::before', '::after'].map((p) => getComputedStyle(node, p)).filter((s) => s.position === 'absolute' && s.content !== 'none').map((s) => ({ width: parseFloat(s.width), height: parseFloat(s.height) }))];
          const [width, height] = [Math.max(...sizes.map((s) => s.width)), Math.max(...sizes.map((s) => s.height))];
          const least = node.matches('.source-chip') ? [28, 44] : [44, 44];
          return width < least[0] - 0.5 || height < least[1] - 0.5 ? [`${node.getAttribute('aria-label') ?? node.textContent} ${Math.round(width)}×${Math.round(height)}`] : [];
        }),
      );
    await page.goto('/assistant');
    await expect(page.getByRole('button', { name: t.welcome.quiz })).toBeVisible();
    await add(page, file('a.pdf'), BAD);
    await expect(page.locator('[data-composer] [role=alert]')).toBeVisible();
    expect(await small(), 'files and a notice').toEqual([]);
    await page.goto(urlOf(1));
    await expect(page.locator('.source-chip').first()).toBeVisible();
    expect(await small(), 'sources').toEqual([]);
    state.onLook = (f) => void Object.assign(f, { status: 'failed', processing_step: 'encrypted' });
    await add(page, file('a.pdf'));
    await box(page).fill('سؤال');
    await page.locator('[data-composer] [type=submit]').tap();
    await expect(page.getByRole('button', { name: t.files.without })).toBeVisible({ timeout: 10_000 });
    expect(await small(), 'a failed file').toEqual([]);
    await page.getByRole('button', { name: t.conversations }).tap();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(await small(), 'conversations').toEqual([]);
    await page.getByRole('dialog').getByRole('button', { name: /^حذف/ }).nth(1).tap();
    expect(await small(), 'delete').toEqual([]);
    await page.getByRole('alertdialog').getByRole('button', { name: locales.ar.common.delete, exact: true }).tap();
    await expect(page.locator('[data-toast]')).toBeVisible();
    expect(await small(), 'toast').toEqual([]);
  });
});

for (const lang of ['ar', 'en'] as const) {
  test(`${lang}: the whole way with the keyboard only`, async ({ page }) => {
    const { state, t } = await setup(page, lang);
    state.delayMs = 300;
    state.sources = () => sampleSources(lang);
    state.reply = () => sampleCitedAnswer(lang);
    await page.goto('/assistant');
    await expect(page.getByRole('button', { name: t.welcome.quiz })).toBeVisible();
    /** Tab until the focus is on `at`; every stop on the way can be seen. */
    const tabTo = async (at: Locator, key = 'Tab') => {
      for (let i = 0; i < 60; i += 1) {
        if (await at.evaluate((node) => node === document.activeElement).catch(() => false)) return;
        await page.keyboard.press(key);
        const seen = await page.evaluate(() => {
          const node = document.activeElement!;
          if (node === document.body) return true;
          const r = node.getBoundingClientRect();
          const style = getComputedStyle(node);
          return (style.outlineStyle !== 'none' || node.matches('textarea')) && r.width > 0 && r.bottom > 0 && r.top < innerHeight;
        });
        expect(seen, await page.evaluate(() => document.activeElement!.outerHTML.slice(0, 120))).toBe(true);
      }
      throw new Error('never reached with Tab');
    };
    // A starter, the rest of the question, and Enter.
    await tabTo(page.getByRole('button', { name: t.welcome.compare }));
    await page.keyboard.press('Enter');
    await expect(box(page)).toBeFocused();
    await page.keyboard.type('SQL');
    await page.keyboard.press('Enter');
    await expect(page.locator('.source-chip').first()).toBeVisible({ timeout: 10_000 });
    await expect(box(page)).toBeFocused();
    // Back to the first source, its card, the way out.
    await tabTo(page.locator('button.source-chip').first(), 'Shift+Tab');
    await page.keyboard.press('Enter');
    const card = page.getByRole('dialog', { name: t.sources.card });
    await expect(card).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(card.getByRole('link')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('button.source-chip').first()).toBeFocused();
    // Another conversation: its title has the focus. Then delete and undo.
    await tabTo(page.locator(`[data-conversation-link="${conversationId(2)}"]`), 'Shift+Tab');
    await page.keyboard.press('Enter');
    await expect(page.locator('.assistant-bar h2')).toBeFocused();
    await tabTo(page.locator(`li:has([data-conversation-link="${conversationId(3)}"]) button`), 'Shift+Tab');
    await page.keyboard.press('Enter');
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toBeVisible();
    await tabTo(confirm.getByRole('button', { name: locales[lang].common.delete, exact: true }));
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-toast]')).toBeVisible();
    await tabTo(page.locator('[data-toast] button').first());
    await page.keyboard.press('Enter');
    await expect(page.locator(`[data-conversation-link="${conversationId(3)}"]`)).toBeFocused();
    expect(state.deletes).toEqual([]);
  });
}

test('the focus is never lost when the button that had it goes away', async ({ page }) => {
  const { state, t } = await setup(page, 'en');
  state.onLook = (f) => void Object.assign(f, { status: 'failed', processing_step: 'encrypted' });
  state.delayMs = 500;
  await page.goto(urlOf(2));
  await expect(page.locator('[data-answer]')).toBeVisible(); // Enter sends nothing while the conversation loads
  await add(page, file('a.pdf'));
  await box(page).fill('Question');
  await page.keyboard.press('Enter');
  const without = page.getByRole('button', { name: t.files.without });
  await expect(without).toBeVisible({ timeout: 10_000 });
  await without.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.waiting-enter')).toBeVisible();
  expect(await page.evaluate(() => document.activeElement!.tagName)).toBe('LI');
  await expect(page.getByText('Answer to: Question')).toBeVisible();
  await expect(box(page)).toBeFocused();
});

test('what a screen reader hears: each thing once', async ({ page }) => {
  const { state, t } = await setup(page, 'en');
  state.delayMs = 1200;
  await page.goto(urlOf(2));
  await expect(page.locator('[data-answer]')).toBeVisible();
  // Everything that changes inside a live region, as text.
  await page.evaluate(() => {
    const w = window as unknown as { heard: string[] };
    w.heard = [];
    const live = '[aria-live=polite], [aria-live=assertive], [role=status], [role=alert]';
    new MutationObserver((changes) => {
      const said = new Set<string>();
      for (const change of changes) {
        const at = change.target instanceof Element ? change.target : change.target.parentElement;
        const region = at?.closest(live);
        if (region) said.add(region.textContent!.trim());
        for (const node of change.addedNodes) if (node instanceof Element) for (const inner of [node, ...node.querySelectorAll('*')]) if (inner.matches(live) && !inner.closest('[aria-hidden=true]')) said.add(inner.textContent!.trim());
      }
      for (const text of said) if (text) w.heard.push(text);
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  const heard = async () => page.evaluate(() => (window as unknown as { heard: string[] }).heard.splice(0));
  await add(page, file('a.pdf'));
  await expect(page.locator('[data-composer] li')).toHaveCount(1);
  const added = await heard();
  expect(added.filter((text) => text.startsWith('Added:'))).toHaveLength(1);
  await page.locator('[data-composer] li button').click();
  expect((await heard()).filter((text) => text.startsWith('Removed:'))).toHaveLength(1);
  await box(page).pressSequentially('A question');
  expect(await heard()).toEqual([]); // typing is silent
  await page.keyboard.press('Enter');
  await expect(page.getByText('Answer to: A question')).toBeVisible();
  await page.waitForTimeout(300);
  expect(await heard()).toEqual([t.waiting.title, t.thread.arrived]);
  // A failure is not "the answer has arrived".
  state.reply = () => "Sorry, I couldn't generate a response right now. Please try again.";
  await box(page).fill('Another');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-answer]').last().getByText(t.problem.failed)).toBeVisible();
  await page.waitForTimeout(300);
  expect(await heard()).toEqual([t.waiting.title, t.problem.failed]);
});

test('opening a long conversation: the old messages never come back while they leave, and the title does not blink', async ({ page }) => {
  const { state } = await setup(page, 'ar');
  await page.setViewportSize({ width: 1440, height: 900 });
  state.conversations[1].messages = Array.from({ length: 200 }, (_, i) => ({
    message_id: `50000000-0000-4000-8000-0000000${String(10_000 + i)}`,
    role: i % 2 ? ('assistant' as const) : ('user' as const),
    content: i % 2 ? sampleAnswer('ar') : `سؤال ${i / 2 + 1}`,
    created_at: new Date().toISOString(),
  }));
  await page.route(`**/api/chat/sessions/${conversationId(2)}/`, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 60));
    await route.fallback();
  });
  await page.goto(urlOf(3));
  await expect(page.locator('[data-answer]').first()).toBeVisible();
  await page.evaluate(() => {
    const w = window as unknown as { hidden: number; fadesFrom: number[] };
    Object.assign(w, { hidden: 0, fadesFrom: [] });
    // The bar with the title: how often it was told to go once it was there.
    const bar = document.querySelector('.assistant-bar')!;
    const goes = (name: string | null) => !!name?.includes('wide:opacity-0');
    new MutationObserver((all) => all.forEach((m, i) => {
      const next = i + 1 < all.length ? all[i + 1].oldValue : bar.className;
      if (!goes(m.oldValue) && goes(next)) w.hidden += 1;
    })).observe(bar, { attributes: true, attributeFilter: ['class'], attributeOldValue: true });
    // A busy page while the old messages are dimmed, as with a slow phone; then: where does their last fade begin?
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      if (this.classList.contains('leaving')) {
        const [from, to] = (frames as Keyframe[]).map((frame) => Number(frame.opacity));
        if (to === 0) w.fadesFrom.push(from);
        else requestAnimationFrame(() => { for (const end = performance.now() + 400; performance.now() < end; ); });
      }
      return animate.call(this, frames, options);
    };
  });
  await page.locator(`[data-conversation-link="${conversationId(2)}"]`).click();
  await expect(page.locator('[data-answer]')).toHaveCount(100, { timeout: 20_000 });
  const { hidden, fadesFrom } = await page.evaluate(() => {
    const w = window as unknown as { hidden: number; fadesFrom: number[] };
    return { hidden: w.hidden, fadesFrom: w.fadesFrom };
  });
  expect(fadesFrom).toHaveLength(1);
  expect.soft(fadesFrom[0]).toBeLessThan(0.4);
  expect.soft(hidden).toBe(0);
});

test('the greeting never slides through starters that can still be read', async ({ page }) => {
  await setup(page, 'ar');
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/assistant');
  await expect(page.locator('[data-room] h2')).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Animation.enable');
  await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.1 });
  /** The most the greeting's last line lies over the first starter, in px, while that is at least 40% visible. */
  const overlap = () =>
    page.evaluate(async () => {
      let most = 0;
      const [line, starters] = [document.querySelector('[data-room] p')!, document.querySelector('[data-room] ul')!];
      for (const end = performance.now() + 3000; performance.now() < end; ) {
        if (Number(getComputedStyle(starters).opacity) >= 0.4) most = Math.max(most, line.getBoundingClientRect().bottom - starters.getBoundingClientRect().top);
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      return most;
    });
  const [going] = await Promise.all([overlap(), add(page, file('a.pdf'), file('b.pdf'))]);
  await expect(page.locator('[data-room]')).not.toHaveAttribute('data-room', 'all');
  expect(going).toBeLessThan(8);
  await page.locator('[data-composer] li button').first().click();
  const [coming] = await Promise.all([overlap(), page.locator('[data-composer] li button').last().click()]);
  await expect(page.locator('[data-room]')).toHaveAttribute('data-room', 'all');
  expect(coming).toBeLessThan(8);
});

test('loading: the greeting does not wait for the code that draws answers', async ({ page }) => {
  await setup(page, 'ar');
  // Both by the clock of the page: beside other tests, Playwright may see the greeting only much later.
  await page.addInitScript(() => {
    const look = () => void (document.querySelector('[data-room] h2') ? performance.mark('greeting') : requestAnimationFrame(look));
    look();
  });
  await page.goto('/assistant');
  await expect(page.locator('[data-room] h2')).toBeVisible();
  const asked = () => page.evaluate(() => performance.getEntriesByType('resource').filter(({ name }) => /\/Markdown-/.test(name)).map(({ startTime }) => startTime - performance.getEntriesByName('greeting')[0].startTime));
  await expect.poll(async () => (await asked()).length, { timeout: 5000 }).toBe(1); // it still comes before a first answer can
  expect((await asked())[0]).toBeGreaterThan(500);
});

/** Opens a conversation whose code comes a moment after its messages: the ms from the code to the answers. */
const openWithLateCode = async (page: Page) => {
  await setup(page, 'ar');
  let letIn = () => {};
  const held = new Promise<void>((resolve) => (letIn = resolve));
  await page.route('**/api/me/', async (route) => {
    await held;
    await route.fallback();
  });
  let release = () => {};
  const code = new Promise<void>((resolve) => (release = resolve));
  const asked = page.waitForRequest(/\/Markdown-/);
  await page.route(/\/Markdown-/, async (route) => {
    await code;
    await route.continue();
  });
  // It arrives a moment after the messages.
  page.on('response', (response) => {
    if (response.url().endsWith(`/api/chat/sessions/${conversationId(1)}/`)) setTimeout(release, 100);
  });
  await page.addInitScript(() => {
    const seen = window as unknown as { shownAt?: number };
    new MutationObserver(() => {
      const answer = document.querySelector<HTMLElement>('[data-answer]');
      if (!seen.shownAt && answer?.checkVisibility()) seen.shownAt = performance.now();
    }).observe(document, { childList: true, subtree: true, attributes: true });
  });
  await page.goto(urlOf(1), { waitUntil: 'commit' });
  await asked; // while the session is still being checked
  letIn();
  await expect(page.locator('[data-answer]').first()).toBeVisible();
  return page.evaluate(() => {
    const code = performance.getEntriesByType('resource').find((entry) => /\/Markdown-/.test(entry.name)) as PerformanceResourceTiming;
    return (window as unknown as { shownAt: number }).shownAt - code.responseEnd;
  });
};

test('loading: a conversation asks for the code that draws answers at once, and shows them as soon as it is there', async ({ context }) => {
  // The quickest of three: a busy machine only adds to it, but React's wait would be in every one.
  const late: number[] = [];
  while (late.length < 3 && !late.some((ms) => ms < 180)) {
    const page = await context.newPage();
    late.push(await openWithLateCode(page));
    await page.close();
  }
  expect(Math.min(...late)).toBeLessThan(180); // behind a Suspense fallback React would keep them back for 300 ms
});

for (const [lang, theme, width] of [['ar', 'light', 375], ['ar', 'dark', 1440], ['en', 'light', 1440], ['en', 'dark', 320]] as const) {
  test(`axe: ${lang} ${theme} ${width}px, the states the other specs do not open`, async ({ page }) => {
    const { api, state, t } = await setup(page, lang, theme);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height: 700 });
    const clean = async (name: string) => {
      await page.waitForTimeout(250);
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
      expect(violations.map((v) => `${v.id}: ${v.nodes[0].html}`), name).toEqual([]);
    };
    await page.goto('/assistant');
    await add(page, file('a.pdf'), BAD);
    await expect(page.locator('[data-composer] [role=alert]')).toBeVisible();
    await clean('files and a notice on the empty page');
    await page.evaluate(() => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(['x'], 'x.pdf'));
      document.querySelector('main')!.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer }));
    });
    await expect(page.getByText(t.files.drop)).toBeVisible();
    await clean('files over the page');
    state.warnings = ['course_search_unavailable', 'answer_truncated'];
    state.delayMs = 1500;
    await page.goto(urlOf(2));
    await box(page).fill('Q');
    await page.locator('[data-composer] [type=submit]').click();
    await expect(page.locator('.waiting-enter')).toBeVisible();
    await clean('waiting');
    await expect(page.locator('[data-answer]').getByText(t.problem.searchPart)).toBeVisible();
    await clean('an answer with its notes');
    state.uploadMs = 1500;
    state.onLook = () => {};
    await add(page, file('slow.pdf'));
    await box(page).fill('Q');
    await page.locator('[data-composer] [type=submit]').click();
    await expect(page.getByText(t.waiting.uploading, { exact: false }).first()).toBeVisible();
    await clean('uploading');
    if (width < 1200) {
      await page.getByRole('button', { name: t.conversations }).click();
      await clean('the conversations panel');
      await page.keyboard.press('Escape');
    }
    await page.goto(`/assistant/${conversationId(4321)}`);
    await expect(page.getByText(t.notFound.title)).toBeVisible();
    await clean('not found');
    api.on('GET /api/chat/sessions/', (route) => route.fulfill({ status: 500, body: '' }));
    api.on('GET /api/chat/sessions/:id/', (route) => route.fulfill({ status: 500, body: '' }));
    await page.goto(urlOf(3));
    await expect(page.getByText(t.thread.loadError)).toBeVisible({ timeout: 15_000 });
    await clean('could not be loaded');
  });
}
