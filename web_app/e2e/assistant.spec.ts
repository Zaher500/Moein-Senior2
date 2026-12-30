import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import ar from '../src/features/assistant/locales/ar.json' with { type: 'json' };
import en from '../src/features/assistant/locales/en.json' with { type: 'json' };
import { conversationId, expectTruncatedTextFits, fulfillJson, locales, makeToken, mockApi, mockAssistant, prepare, sampleAnswer, sampleConversations, type Lang, type Theme } from './support';

// The config asks for reduced motion everywhere; scrolling and page motion are tested for real here.
test.use({ reducedMotion: 'no-preference' });

const texts = { ar: ar.assistant, en: en.assistant };
const PHONE = { width: 375, height: 812 };
const urlOf = (n: number) => `/assistant/${conversationId(n)}`;

async function setup(page: Page, lang: Lang, theme: Theme = 'light') {
  const api = await mockApi(page);
  await prepare(page, { lang, theme, token: makeToken('sara') });
  const state = mockAssistant(api, sampleConversations(lang));
  return { api, state, t: texts[lang] };
}
const toEnd = (page: Page) => page.evaluate(() => Math.round(document.documentElement.scrollHeight - scrollY - innerHeight));
const box = (page: Page, lang: Lang) => page.getByRole('textbox', { name: texts[lang].composer.label });
const ask = async (page: Page, lang: Lang, text: string) => {
  await box(page, lang).fill(text);
  await page.getByRole('button', { name: texts[lang].composer.send, exact: true }).click();
};

for (const lang of ['ar', 'en'] as const) {
  test(`${lang}: ask, wait, read, delete, undo`, async ({ page }) => {
    const { api, state, t } = await setup(page, lang);
    state.delayMs = 700;
    state.reply = () => sampleAnswer(lang);
    await page.goto('/assistant');
    await page.getByRole('button', { name: t.welcome.explain }).click();
    await expect(box(page, lang)).toBeFocused();
    await page.keyboard.type('SQL');
    await page.keyboard.press('Enter');
    await expect(page.getByText(t.waiting.title).first()).toBeVisible();
    await expect(page.getByRole('region', { name: locales[lang].lecture.summary.table })).toBeVisible();
    const url = page.url();
    expect(new URL(url).pathname).toMatch(/^\/assistant\/[0-9a-f-]{36}$/);
    expect(state.sent).toEqual([`${t.welcome.explainText}SQL`]);

    await page.reload();
    await expect(page.getByRole('region', { name: locales[lang].lecture.summary.table })).toBeVisible();
    await page.getByRole('button', { name: t.delete.label.replace('{{name}}', `${t.welcome.explainText}SQL`) }).first().click();
    await page.getByRole('alertdialog').getByRole('button', { name: locales[lang].common.delete, exact: true }).click();
    await expect(page).toHaveURL(/\/assistant$/);
    await page.getByRole('button', { name: locales[lang].lectures.delete.undo }).click();
    await expect(page).toHaveURL(url);
    expect(state.deletes).toEqual([]);
    expect(api.unhandled).toEqual([]);
  });
}

test('an Arabic answer with English terms, a nested list, a table and code reads right to left', async ({ page }) => {
  const { t } = await setup(page, 'ar');
  await page.goto(urlOf(1));
  const answer = page.locator('[data-answer]');
  await expect(answer.getByRole('region')).toBeVisible();
  const read = await answer.evaluate((root) => {
    const style = (selector: string) => getComputedStyle(root.querySelector(selector)!);
    const inner = root.querySelector('ul ul')!.getBoundingClientRect();
    const outer = root.querySelector('ul')!.getBoundingClientRect();
    return {
      list: style('ul').direction,
      nested: style('ul ul').direction,
      padding: parseFloat(style('ul').paddingRight) > 0 && parseFloat(style('ul').paddingLeft) === 0,
      nestedGoesInFromTheRight: inner.right < outer.right,
      table: style('[role=region]').direction,
      code: style('pre').direction,
      // Every cell, the English ones too, keeps to its header's side (measured on the text itself).
      cells: [...root.querySelectorAll('tr')].flatMap((row) =>
        [...row.children].map((cell) => {
          const range = document.createRange();
          range.selectNodeContents(cell);
          return Math.round(cell.getBoundingClientRect().right - range.getBoundingClientRect().right);
        }),
      ),
      cellText: getComputedStyle([...root.querySelectorAll('td')].find((td) => td.textContent === 'Hash')!).direction,
      // One line of code is one line high (an empty last line used to be drawn).
      codeLines: Math.round(root.querySelector('pre code')!.getBoundingClientRect().height / parseFloat(style('pre code').lineHeight)),
    };
  });
  expect(read).toEqual({ list: 'rtl', nested: 'rtl', padding: true, nestedGoesInFromTheRight: true, table: 'rtl', code: 'ltr', cells: Array(9).fill(16), cellText: 'ltr', codeLines: 1 });
  await expect(page.getByRole('heading', { level: 2, name: 'ما هو الفهرس ومتى أستخدمه؟' })).toBeAttached();
  await expectTruncatedTextFits(page, 6);
  // An English title in the Arabic list loses its end, on the list's side.
  await expect(page.getByRole('complementary', { name: t.conversations }).getByText(/^Normalization/)).toHaveCSS('direction', 'ltr');
});

test('a conversation opens at its latest message, also before the Markdown code has loaded', async ({ page }) => {
  await setup(page, 'en');
  await page.setViewportSize({ width: 1440, height: 500 });
  await page.route('**/assets/Markdown-*.js', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    await route.continue();
  });
  await page.goto(urlOf(1));
  await expect(page.locator('[data-answer]')).toBeVisible();
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(50);
  expect(await toEnd(page)).toBeLessThanOrEqual(1);
});

for (const slowCode of [false, true]) {
  test(`the question stays on screen when the first answer arrives${slowCode ? ', also while the Markdown code loads' : ''}`, async ({ page }) => {
    const { state } = await setup(page, 'en');
    state.delayMs = 400;
    if (slowCode) {
      await page.route('**/assets/Markdown-*.js', async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        await route.continue();
      });
    }
    await page.goto('/assistant');
    if (!slowCode) await page.waitForLoadState('networkidle');
    await box(page, 'en').fill('Still here?');
    await page.keyboard.press('Enter');
    const question = page.getByRole('list', { name: en.assistant.thread.label }).getByText('Still here?', { exact: true });
    await expect(question).toBeVisible();
    // Every change of the page: is the question still shown?
    await page.evaluate(() => {
      const w = window as unknown as { gone: number };
      w.gone = 0;
      new MutationObserver(() => {
        const shown = [...document.querySelectorAll('ol p')].some((p) => p.textContent === 'Still here?' && p.getClientRects().length > 0);
        if (!shown) w.gone += 1;
      }).observe(document.querySelector('main')!, { childList: true, subtree: true, attributes: true });
    });
    await expect(page.getByText('Answer to: Still here?')).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { gone: number }).gone)).toBe(0);
  });
}

test('an answer never moves a student who scrolled up; "New answer" goes to it', async ({ page }) => {
  const { state } = await setup(page, 'en');
  await page.setViewportSize({ width: 1440, height: 500 });
  state.delayMs = 1200;
  await page.goto(urlOf(1));
  await expect(page.locator('[data-answer]')).toBeVisible();
  await ask(page, 'en', 'Next?');
  await expect(page.getByText(en.assistant.waiting.title).first()).toBeVisible();
  await expect.poll(() => toEnd(page)).toBeLessThanOrEqual(1);
  await page.waitForTimeout(300); // the smooth scroll is over
  await page.mouse.move(900, 200);
  await page.mouse.wheel(0, -2000);
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  await expect(page.getByText('Answer to: Next?')).toBeAttached();
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.getByRole('button', { name: en.assistant.jump.newAnswer }).click();
  await expect(page.getByText('Answer to: Next?')).toBeInViewport();
  await expect(page.getByRole('button', { name: en.assistant.jump.newAnswer })).toBeHidden();
});

test('a long answer is shown from its question on', async ({ page }) => {
  const { state } = await setup(page, 'en');
  await page.setViewportSize(PHONE);
  state.delayMs = 300;
  state.reply = () => sampleAnswer('en');
  await page.goto(urlOf(2));
  await ask(page, 'en', 'Tell me about indexes');
  await expect(page.locator('[data-answer]').nth(1)).toBeVisible();
  await page.waitForTimeout(800);
  await expect(page.getByText('Tell me about indexes')).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: en.assistant.jump.latest })).toBeVisible();
});

test('an answer that arrives before the conversation is drawn is also shown from its question on', async ({ page }) => {
  const { state } = await setup(page, 'en');
  await page.setViewportSize(PHONE);
  state.delayMs = 100;
  state.reply = () => sampleAnswer('en');
  await page.route('**/assets/Markdown-*.js', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  await page.goto(urlOf(2));
  await ask(page, 'en', 'An early one');
  await expect(page.locator('[data-answer]').nth(1)).toBeVisible();
  await page.waitForTimeout(1200);
  await expect(page.getByText('An early one')).toBeInViewport({ ratio: 1 });
});

for (const [name, viewport] of [['desktop', { width: 1440, height: 500 }], ['phone', PHONE]] as const) {
  test(`${name}: the title shows only once the first question has scrolled away, without moving anything`, async ({ page }) => {
    await setup(page, 'en');
    await page.setViewportSize({ width: viewport.width, height: 500 });
    await page.goto(urlOf(1));
    await expect(page.locator('[data-answer]')).toBeVisible();
    const title = page.getByRole('heading', { level: 2, name: 'What is an index and when do I use one?' });
    // How visible the title is, whatever makes it so; and whether the bar has its line.
    const look = () =>
      title.evaluate((node) => {
        let opacity = 1;
        for (let n: Element | null = node; n; n = n.parentElement) opacity *= Number(getComputedStyle(n).opacity);
        const bar = node.closest('.assistant-bar')!;
        const header = document.querySelector('header')!.getBoundingClientRect();
        const box = bar.getBoundingClientRect();
        // Nothing of the thread between the header and the bar.
        const gap = document.elementFromPoint(box.left + box.width / 2, header.bottom + 1);
        return { opacity, line: getComputedStyle(bar).borderBottomColor !== 'rgba(0, 0, 0, 0)', covered: !!gap && bar.contains(gap), height: document.documentElement.scrollHeight };
      });
    const down = await look();
    await expect.poll(async () => (await look()).opacity).toBe(1); // opened at its end
    expect(await look()).toMatchObject({ line: true, covered: true });
    await page.evaluate(() => scrollTo(0, 0));
    await expect.poll(async () => (await look()).opacity).toBe(0);
    expect((await look()).height).toBe(down.height);
    if (name === 'phone') await expect.poll(async () => (await look()).line).toBe(false);
    await expect(title).toBeAttached(); // screen readers have it at all times
  });
}

test('nothing shows under or beside the message box', async ({ page }) => {
  await setup(page, 'ar');
  await page.setViewportSize({ width: 1440, height: 500 });
  await page.goto(urlOf(1));
  await expect(page.locator('[data-answer]')).toBeVisible();
  await page.evaluate(() => scrollTo(0, 60));
  const uncovered = await page.evaluate(() => {
    const composer = document.querySelector('.composer')!;
    const thread = document.querySelector('.assistant-thread')!.getBoundingClientRect();
    const form = composer.querySelector('form')!.getBoundingClientRect();
    const found: string[] = [];
    for (let x = thread.left - 8; x <= thread.right + 8; x += 8) {
      for (let y = form.top + 2; y < innerHeight; y += 6) {
        const hit = document.elementFromPoint(x, y);
        if (hit?.closest('.assistant-thread')) found.push(`${x},${y}`);
      }
    }
    return { found, side: composer.getBoundingClientRect().right - thread.right, end: innerHeight - composer.getBoundingClientRect().bottom };
  });
  expect(uncovered.found).toEqual([]);
  expect(uncovered.side).toBeGreaterThanOrEqual(8);
  expect(uncovered.end).toBeLessThanOrEqual(0);
});

for (const viewport of [{ width: 1440, height: 900 }, PHONE]) {
  test(`${viewport.width}px: an arriving answer takes the waiting line’s place: the mark stays, no blank frame`, async ({ page }) => {
    const { state } = await setup(page, 'en');
    await page.setViewportSize(viewport);
    state.delayMs = 700;
    await page.goto(urlOf(2));
    await expect(page.locator('[data-answer]')).toBeVisible();
    // Every frame: where the last mark is, its opacity, and how readable the text beside it is.
    await page.evaluate(() => {
      const w = window as unknown as { frames: Array<{ x: number; y: number; mark: number; text: number }>; framesDone: boolean };
      w.frames = [];
      const opacity = (node: Element) => {
        let value = 1;
        for (let n: Element | null = node; n; n = n.parentElement) value *= Number(getComputedStyle(n).opacity);
        return value;
      };
      const look = () => {
        const row = document.querySelector('ol[aria-label] > li:last-child')!;
        const mark = row.querySelector('span.bg-primary');
        const text = row.querySelector('[role=status] span, [data-answer] p, p');
        if (document.querySelectorAll('[data-question]').length === 2 && document.querySelector('.assistant-thread')) {
          const box = mark?.getBoundingClientRect();
          w.frames.push({ x: Math.round(box?.left ?? -1), y: Math.round((box?.top ?? -1) + scrollY), mark: mark ? opacity(mark) : 0, text: text?.textContent ? opacity(text) : 0 });
        }
        if (!w.framesDone) requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await ask(page, 'en', 'Hello');
    await expect(page.getByText('Answer to: Hello')).toBeVisible();
    await page.waitForTimeout(600);
    const frames = await page.evaluate(() => {
      const w = window as unknown as { frames: Array<{ x: number; y: number; mark: number; text: number }>; framesDone: boolean };
      w.framesDone = true;
      return w.frames;
    });
    const settled = frames.findIndex((f) => f.mark === 1); // the waiting line has come in
    const after = frames.slice(settled);
    expect(after.length).toBeGreaterThan(20);
    expect(Math.min(...after.map((f) => f.mark))).toBe(1);
    expect(Math.min(...after.map((f) => f.text))).toBeGreaterThanOrEqual(0.39);
    expect(new Set(after.map((f) => `${f.x},${f.y}`)).size).toBe(1);
  });
}

test('a refusal with a time: countdown, Send off until it ends', async ({ page }) => {
  const { api } = await setup(page, 'en');
  await page.clock.install();
  api.on('POST /api/chat/sessions/:id/messages/send/', (route) => fulfillJson(route, 503, { error: 'x', code: 'llm_busy', retry_after_seconds: 30 }));
  await page.goto(urlOf(2));
  await ask(page, 'en', 'Busy?');
  const notice = page.getByRole('alert');
  const send = page.getByRole('button', { name: en.assistant.composer.send, exact: true });
  await expect(notice).toContainText(en.assistant.refused.busyFor.replace('{{time}}', '0:30'));
  await expect(send).toHaveAttribute('aria-disabled', 'true');
  await page.clock.runFor(10_000);
  await expect(notice.locator('[aria-hidden]').last()).toHaveText(/0:(20|19|18)/);
  await page.clock.runFor(21_000);
  await expect(notice).toBeHidden();
  await expect(send).toHaveAttribute('aria-disabled', 'false');
  await expect(box(page, 'en')).toHaveValue('Busy?');
});

test('the waiting line stays above the composer when it grows', async ({ page }) => {
  const { state } = await setup(page, 'en');
  await page.setViewportSize(PHONE);
  await page.clock.install();
  state.delayMs = 5000;
  await page.goto(urlOf(1));
  await expect(page.locator('[data-answer]')).toBeVisible();
  await ask(page, 'en', 'Slow one');
  await expect(page.getByText(en.assistant.waiting.title).last()).toBeVisible();
  await page.waitForTimeout(500);
  await box(page, 'en').fill('Next');
  await page.clock.fastForward(12_000);
  const detail = page.getByText(en.assistant.waiting.long);
  await expect(detail).toBeVisible();
  await page.waitForTimeout(200);
  const [line, form] = [(await detail.boundingBox())!, (await page.locator('form').boundingBox())!];
  expect(line.y + line.height).toBeLessThanOrEqual(form.y);
});

test('between conversations: no page motion, focus on the title', async ({ page }) => {
  await setup(page, 'en');
  await page.goto(urlOf(1));
  await expect(page.locator('[data-answer]')).toBeVisible();
  await page.evaluate(() => {
    const w = window as unknown as { pageMotion: number };
    w.pageMotion = 0;
    const main = document.querySelector('main')!;
    const animate = main.animate.bind(main);
    main.animate = (...args) => {
      w.pageMotion += 1;
      return animate(...args);
    };
  });
  const motion = () => page.evaluate(() => (window as unknown as { pageMotion: number }).pageMotion);
  await page.locator(`[data-conversation-link="${conversationId(2)}"]`).click();
  await expect(page.getByRole('heading', { level: 2, name: 'TCP or UDP' })).toBeFocused();
  expect(await motion()).toBe(0);
  await page.getByRole('link', { name: locales.en.nav.courses }).click(); // a real page change still moves
  await expect(page.getByRole('heading', { level: 1, name: locales.en.nav.courses })).toBeFocused();
  expect(await motion()).toBe(1);
});

// ---- Motion between conversations: read from the page itself, frame by frame ----------------------

const row = (page: Page, n: number) => page.locator(`[data-conversation-link="${conversationId(n)}"]:visible`);

/** Calls `read` (a function's source) in every frame until `stop()`, which returns what it read. */
async function everyFrame<T>(page: Page, read: () => T) {
  await page.evaluate((source) => {
    const w = window as unknown as { film: unknown[] | null };
    const film: unknown[] = (w.film = []);
    const look = new Function(`return (${source})()`) as () => unknown;
    const frame = () => {
      if (w.film !== film) return;
      film.push(look());
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }, read.toString());
  return () =>
    page.evaluate(() => {
      const w = window as unknown as { film: unknown[] | null };
      const film = w.film;
      w.film = null;
      return film;
    }) as Promise<T[]>;
}

const slowReads = (page: Page, ms: number) =>
  page.route(/\/api\/chat\/sessions\/[0-9a-f-]{36}\/$/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    await route.fallback();
  });

test('the selected background glides, and a second click takes it from where it is', { tag: '@speed' }, async ({ page }) => {
  await setup(page, 'en');
  await page.goto(urlOf(1));
  await expect(page.locator('.assistant-thread [data-answer]')).toBeVisible();
  const top = (n: number) => row(page, n).evaluate((node) => Math.round(node.closest('li')!.getBoundingClientRect().top));
  const [first, last] = [await top(1), await top(5)];
  const stop = await everyFrame(page, () => Math.round(document.querySelector('[data-selected]')!.getBoundingClientRect().top));
  await row(page, 5).click();
  await page.waitForTimeout(60);
  await page.evaluate((id) => document.querySelector<HTMLElement>(`[data-conversation-link="${id}"]`)!.click(), conversationId(1));
  await page.waitForTimeout(500);
  const tops = await stop();
  expect(tops.at(-1)).toBe(first);
  expect(tops.some((y) => y > first + 10 && y < last - 10)).toBe(true);
  // Never further in one frame than a glide goes: a jump would be the whole way at once.
  const steps = tops.slice(1).map((y, i) => Math.abs(y - tops[i]));
  expect(Math.max(...steps)).toBeLessThan((last - first) * 0.75);
});

test('switching: the old messages leave as a copy, the message box never goes, no skeleton for a short wait', async ({ page }) => {
  await setup(page, 'en');
  await slowReads(page, 150);
  await page.goto(urlOf(1));
  await expect(page.locator('.assistant-thread [data-answer]')).toBeVisible();
  const stop = await everyFrame(page, () => ({
    form: Math.round(document.querySelector('[data-composer] form')?.getBoundingClientRect().top ?? -1),
    skeleton: !!document.querySelector('.assistant-thread .animate-pulse'),
    copies: document.querySelectorAll('.leaving').length,
    // Something to look at: the old messages (dimmed) or the new ones.
    shown: [...document.querySelectorAll('.leaving, .assistant-thread [data-piece]')].some((node) => Number(getComputedStyle(node).opacity) > 0.05),
  }));
  await page.evaluate((id) => document.querySelector<HTMLElement>(`[data-conversation-link="${id}"]`)!.click(), conversationId(2));
  await expect(page.locator('.assistant-thread').getByText('This is a short answer from your lectures.')).toBeVisible();
  await page.waitForTimeout(500);
  const frames = await stop();
  expect(new Set(frames.map((f) => f.form)).size).toBe(1);
  expect(frames[0].form).toBeGreaterThan(0);
  // On a busy machine the read itself can take longer than the 400 ms after which the skeleton is right.
  const read = await page.evaluate(() => performance.getEntriesByType('resource').filter((r) => r.name.includes('/api/chat/sessions/')).at(-1)!.duration);
  if (read < 350) expect(frames.some((f) => f.skeleton)).toBe(false);
  expect(frames.some((f) => f.copies > 0)).toBe(true);
  expect(frames.at(-1)!.copies).toBe(0);
  expect(frames.filter((f) => !f.shown).length).toBeLessThanOrEqual(2);
});

test('a really slow load shows the skeleton, and never as a flash', async ({ page }) => {
  await setup(page, 'en');
  await page.goto(urlOf(1));
  await expect(page.locator('.assistant-thread [data-answer]')).toBeVisible();
  await slowReads(page, 480); // ready just after the skeleton came
  const stop = await everyFrame(page, () => ({ t: performance.now(), skeleton: !!document.querySelector('.assistant-thread .animate-pulse') }));
  await page.evaluate((id) => document.querySelector<HTMLElement>(`[data-conversation-link="${id}"]`)!.click(), conversationId(2));
  await expect(page.locator('.assistant-thread').getByText('This is a short answer from your lectures.')).toBeVisible();
  const shown = (await stop()).filter((f) => f.skeleton);
  expect(shown.length).toBeGreaterThan(0);
  expect(shown.at(-1)!.t - shown[0].t).toBeGreaterThan(300);
});

test('resting on a conversation loads it, so the click does not', async ({ page }) => {
  await setup(page, 'en');
  const reads: string[] = [];
  page.on('request', (request) => request.url().endsWith(`${conversationId(2)}/`) && reads.push(request.url()));
  await page.goto(urlOf(1));
  await expect(page.locator('.assistant-thread [data-answer]')).toBeVisible();
  await row(page, 2).hover();
  await expect.poll(() => reads.length).toBe(1);
  await row(page, 2).click();
  await expect(page.locator('.assistant-thread').getByText('This is a short answer from your lectures.')).toBeVisible();
  expect(reads).toHaveLength(1);
});

test('the first question moves from the box to its place, as one piece', async ({ page }) => {
  const { state, t } = await setup(page, 'en');
  state.delayMs = 3000; // its answer, which takes the row's place, comes after the count
  await page.goto('/assistant');
  await expect(page.getByRole('button', { name: t.welcome.compare })).toBeVisible();
  const stop = await everyFrame(page, () => {
    const w = window as unknown as { bubbles: Set<Element>; boxes: Set<Element> };
    w.bubbles ??= new Set();
    w.boxes ??= new Set();
    const bubble = document.querySelector('.assistant-thread [data-question]');
    const form = document.querySelector('[data-composer] form');
    if (bubble) w.bubbles.add(bubble);
    if (form) w.boxes.add(form);
    return { bubble: bubble && Math.round(bubble.getBoundingClientRect().top), form: form && Math.round(form.getBoundingClientRect().top), welcome: !!document.querySelector('.assistant-thread h2') };
  });
  await ask(page, 'en', 'One piece?');
  await expect(page).toHaveURL(/assistant\/[0-9a-f-]{36}$/);
  await page.waitForTimeout(500);
  const elements = await page.evaluate(() => {
    const w = window as unknown as { bubbles: Set<Element>; boxes: Set<Element> };
    return [w.bubbles.size, w.boxes.size];
  });
  const frames = await stop();
  expect(elements).toEqual([1, 1]); // neither was drawn again when the conversation got its URL
  expect(new Set(frames.map((f) => f.form)).size).toBe(1);
  const flight = frames.filter((f) => f.bubble !== null);
  expect(flight.some((f) => f.welcome)).toBe(false);
  const tops = flight.map((f) => f.bubble!);
  expect(tops[0]).toBeGreaterThan(tops.at(-1)! + 200);
  expect(tops.every((y, i) => i === 0 || y <= tops[i - 1])).toBe(true);
});

test('coming back to a conversation started here opens it at its end, with its title focused', async ({ page }) => {
  const { state } = await setup(page, 'en');
  await page.setViewportSize({ width: 1440, height: 500 });
  state.reply = () => sampleAnswer('en');
  await page.goto('/assistant');
  await ask(page, 'en', 'Started here');
  await expect(page.locator('.assistant-thread [data-answer]')).toBeVisible();
  const url = page.url();
  await row(page, 2).click();
  await expect(page.getByRole('heading', { level: 2, name: 'TCP or UDP' })).toBeFocused();
  await page.locator('aside').getByRole('link', { name: 'Started here' }).click();
  await expect(page).toHaveURL(url);
  await expect(page.getByRole('heading', { level: 2, name: 'Started here' })).toBeFocused();
  await expect.poll(() => toEnd(page)).toBeLessThanOrEqual(1);
});

test('back from a conversation that had not loaded yet: this one opens at its end again', async ({ page }) => {
  const { state } = await setup(page, 'en');
  await page.setViewportSize({ width: 1440, height: 500 });
  state.reply = () => sampleAnswer('en');
  await page.goto('/assistant');
  await ask(page, 'en', 'Started here');
  await expect(page.locator('.assistant-thread [data-answer]')).toBeVisible();
  await expect.poll(() => toEnd(page)).toBeGreaterThan(100); // the answer is shown from its question on
  await page.route(`**/api/chat/sessions/${conversationId(2)}/`, () => {}); // never answers
  await row(page, 2).click();
  await expect(page.getByRole('heading', { level: 2, name: 'TCP or UDP' })).toBeFocused();
  await page.locator('aside').getByRole('link', { name: 'Started here' }).click();
  await expect(page.locator('.assistant-thread [data-answer]')).toBeVisible();
  await expect.poll(() => toEnd(page)).toBeLessThanOrEqual(1);
});

for (const lang of ['ar', 'en'] as const) {
  test(`${lang}: a deleted row closes its place, Undo opens it again, and rows keep their width`, async ({ page }) => {
    const { t } = await setup(page, lang);
    await page.setViewportSize({ width: 1440, height: 520 }); // five rows: the scrollbar comes and goes
    await page.goto('/assistant');
    await expect(row(page, 4)).toBeVisible();
    const place = (n: number) => row(page, n).evaluate((node) => { const { top, width } = node.closest('li')!.getBoundingClientRect(); return { top: Math.round(top), width: Math.round(width) }; });
    const [second, third] = [await place(2), await place(3)];
    // As wide as the button above them, with the list's scrollbar and without it.
    const button = await page.locator('aside').getByRole('link', { name: t.newConversation }).last().evaluate((node) => Math.round(node.getBoundingClientRect().width));
    expect(second.width).toBe(button);
    const watched = await everyFrame(page, () => Math.round(document.querySelector('[data-conversation-link$="3"]')!.closest('li')!.getBoundingClientRect().top));
    await row(page, 2).hover();
    await row(page, 2).locator('xpath=..').getByRole('button', { name: t.delete.label.split(' ')[0] }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: locales[lang].common.delete, exact: true }).click();
    await expect(row(page, 2)).toHaveCount(0);
    await page.waitForTimeout(400);
    const closed = await watched();
    const end = closed.at(-1)!;
    expect(end).toBeLessThan(third.top);
    expect(closed.some((y) => y < third.top - 3 && y > end + 3)).toBe(true); // it slid, it did not jump
    await page.getByRole('button', { name: locales[lang].lectures.delete.undo }).click();
    await expect(row(page, 2)).toBeVisible();
    await page.waitForTimeout(400);
    expect(await place(2)).toEqual(second);
    expect(await place(3)).toEqual(third);
  });

  test(`${lang}: the delete button is a small box, clear of its row on every side`, async ({ page }) => {
    await setup(page, lang);
    for (const viewport of [{ width: 1440, height: 900 }, PHONE]) {
      await page.setViewportSize(viewport);
      await page.goto(urlOf(1));
      if (viewport === PHONE) await page.getByRole('button', { name: texts[lang].conversations }).click();
      for (const n of [1, 2]) {
        await row(page, n).locator('xpath=..').getByRole('button').hover();
        const gaps = await row(page, n).evaluate((node) => {
          const li = node.closest('li')!.getBoundingClientRect();
          const box = node.parentElement!.querySelector('button')!.getBoundingClientRect();
          return [box.top - li.top, li.bottom - box.bottom, Math.min(box.left - li.left, li.right - box.right)];
        });
        expect(Math.min(...gaps)).toBeGreaterThanOrEqual(6);
      }
    }
  });
}

test('phone panel: it shows the choice, closes, and the conversation has the focus', async ({ page }) => {
  await setup(page, 'en');
  await page.setViewportSize(PHONE);
  // With the conversations there: opened before them, the focus is on the panel's X.
  await Promise.all([page.waitForResponse('**/api/chat/sessions/'), page.goto(urlOf(1))]);
  await expect(page.locator('.assistant-thread [data-answer]')).toBeVisible();
  await page.getByRole('button', { name: en.assistant.conversations }).click();
  const panel = page.getByRole('dialog', { name: en.assistant.conversations });
  await expect(row(page, 1)).toBeFocused(); // the list opens where the student is
  const stop = await everyFrame(page, () => document.querySelector('dialog [data-selected]')?.closest('li')?.querySelector('a')?.dataset.conversationLink ?? '');
  await row(page, 2).click();
  await expect(panel).toBeHidden();
  await expect(page.getByRole('heading', { level: 2, name: 'TCP or UDP' })).toBeFocused();
  expect(await stop()).toContain(conversationId(2));
});

test('a mixed name keeps its order in the question before a delete', async ({ page }) => {
  await setup(page, 'en');
  await page.goto(urlOf(3));
  await row(page, 3).hover();
  await row(page, 3).locator('xpath=..').getByRole('button').click();
  await expect(page.getByRole('alertdialog').getByRole('heading')).toContainText(/\u2068.+\u2069/);
});

test('reduced motion: switching is instant, with no copies', async ({ page }) => {
  await setup(page, 'en');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(urlOf(1));
  await expect(page.locator('.assistant-thread [data-answer]')).toBeVisible();
  const stop = await everyFrame(page, () => document.querySelectorAll('.leaving').length + document.getAnimations().filter((a) => a.playState === 'running' && Number(a.effect?.getComputedTiming().endTime) > 1).length);
  await row(page, 5).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Requirements engineering lecture' })).toBeFocused();
  await page.waitForTimeout(200);
  expect(Math.max(...(await stop()))).toBe(0);
});

test('a lost question: "Send again" appears only after a minute', async ({ page }) => {
  const { api } = await setup(page, 'en');
  await page.clock.install();
  let sends = 0;
  api.on('POST /api/chat/sessions/:id/messages/send/', (route) => {
    sends += 1;
    return route.abort();
  });
  await page.goto(urlOf(2));
  await ask(page, 'en', 'Lost?');
  await expect(page.getByText(en.assistant.waiting.checking)).toBeVisible();
  const again = page.getByRole('button', { name: en.assistant.problem.sendAgain });
  await page.clock.fastForward(50_000);
  await page.waitForTimeout(300);
  await expect(again).toBeHidden();
  await page.clock.fastForward(12_000);
  await expect(again).toBeVisible();
  expect(sends).toBe(1);
});

test('a reload while waiting finds the answer', async ({ page }) => {
  const { api, state } = await setup(page, 'en');
  api.on('POST /api/chat/sessions/:id/messages/send/', (_route, body) => {
    // Saved, but the reply never comes.
    state.conversations[1].messages.push({ message_id: 'q', role: 'user', content: String(body.content), created_at: new Date().toISOString() });
  });
  await page.goto(urlOf(2));
  await ask(page, 'en', 'Reload me');
  await expect(page.getByText(en.assistant.waiting.title).first()).toBeVisible();
  await page.reload();
  await expect(page.getByText(en.assistant.waiting.title).last()).toBeVisible();
  await expect(page.getByText('Reload me')).toHaveCount(1);
  state.conversations[1].messages.push({ message_id: 'a', role: 'assistant', content: 'Found it', created_at: new Date().toISOString() });
  await expect(page.getByText('Found it')).toBeVisible({ timeout: 8000 });
});

for (const width of [375, 320]) {
  test(`${width}px: nothing scrolls sideways, and toasts sit above the composer`, async ({ page }) => {
    const { t } = await setup(page, 'ar');
    await page.setViewportSize({ width, height: 700 });
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await page.goto('/assistant');
    await expect(page.getByRole('button', { name: t.welcome.compare })).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);
    await page.goto(urlOf(1));
    await expect(page.locator('[data-answer]')).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);
    await page.getByRole('button', { name: t.conversations }).click();
    const dialog = page.getByRole('dialog', { name: t.conversations });
    await dialog.getByRole('button', { name: /^حذف/ }).first().click();
    await page.getByRole('alertdialog').getByRole('button', { name: locales.ar.common.delete, exact: true }).click();
    const toast = page.locator('[data-toast]');
    await expect(toast).toBeVisible();
    await page.waitForTimeout(400);
    const [toastBox, form] = [(await toast.boundingBox())!, (await page.locator('form').boundingBox())!];
    expect(toastBox.y + toastBox.height).toBeLessThanOrEqual(form.y);
    // The page has made room: the last starter is above the toast, not behind it.
    const starter = (await page.getByRole('button', { name: t.welcome.quiz }).boundingBox())!;
    expect(starter.y + starter.height).toBeLessThanOrEqual(toastBox.y);
  });
}

for (const lang of ['ar', 'en'] as const) {
  for (const width of [375, 320]) {
    test(`${lang} ${width}px: the three dots stay beside the last word, also with the elapsed time`, async ({ page }) => {
      const { api, t } = await setup(page, lang);
      await page.setViewportSize({ width, height: 700 });
      api.on('POST /api/chat/sessions/:id/messages/send/', () => new Promise(() => {}));
      await page.clock.install();
      await page.goto('/assistant');
      const sent = page.waitForRequest('**/messages/send/');
      await ask(page, lang, 'SQL');
      const dots = page.locator('.waiting-dots');
      const besideLastWord = () =>
        dots.evaluate((node) => {
          const range = document.createRange();
          range.selectNodeContents(node.parentElement!.firstChild!);
          const word = range.getBoundingClientRect();
          const own = node.getBoundingClientRect();
          return own.width > 0 && own.top >= word.top && own.bottom <= word.bottom;
        });
      await expect(dots).toBeVisible();
      expect(await besideLastWord()).toBe(true);
      await sent; // the time counts from here, not from creating the conversation
      await page.clock.runFor(12_000);
      await expect(page.getByTestId('elapsed')).toBeVisible();
      await expect(page.getByText(t.waiting.long)).toBeVisible();
      expect(await besideLastWord()).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }
}

test('reduced motion: the waiting state is still', async ({ page }) => {
  const { state } = await setup(page, 'en');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  state.delayMs = 1500;
  await page.goto(urlOf(2));
  await ask(page, 'en', 'Calm');
  await expect(page.getByText(en.assistant.waiting.title).last()).toBeVisible();
  await page.waitForTimeout(500); // past the dots' own delays
  const moving = () => document.getAnimations().filter((a) => a.playState === 'running').map((a) => (a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? a.id);
  expect(await page.evaluate(moving)).toEqual([]);
});

for (const lang of ['ar', 'en'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    test(`axe: ${lang} ${theme}, empty, open, waiting, lost and refused`, async ({ page }) => {
      const { api, state, t } = await setup(page, lang, theme);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const check = async (state: string) => {
        const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
        expect(violations.map((v) => `${v.id}: ${v.nodes[0].target.join()}`), state).toEqual([]);
      };
      await page.goto('/assistant');
      await expect(page.getByRole('button', { name: t.welcome.compare })).toBeVisible();
      await check('empty');
      await page.goto(urlOf(1));
      await expect(page.locator('[data-answer]')).toBeVisible();
      await check('open');
      state.delayMs = 4000;
      await ask(page, lang, 'x');
      await expect(page.getByText(t.waiting.title).last()).toBeVisible();
      await box(page, lang).fill('y');
      await check('waiting');
      api.on('POST /api/chat/sessions/:id/messages/send/', (route) => fulfillJson(route, 503, { error: 'x', code: 'llm_busy' }));
      await page.goto(urlOf(2));
      await ask(page, lang, 'x');
      await expect(page.getByText(t.refused.busy)).toBeVisible();
      await box(page, lang).fill('z'.repeat(2001));
      await check('refused');
      await page.setViewportSize(PHONE);
      await page.getByRole('button', { name: t.conversations }).click();
      await expect(page.getByRole('dialog', { name: t.conversations })).toBeVisible();
      await check('phone list');
    });
  }
}
