import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import ar from '../src/features/assistant/locales/ar.json' with { type: 'json' };
import en from '../src/features/assistant/locales/en.json' with { type: 'json' };
import { CRASH_DEBUG, GATEWAY_TIMEOUT } from '../src/test/chatErrors';
import { conversationId, makeToken, mockApi, mockAssistant, prepare, sampleConversations, sampleFileAnswer, sampleFileSources, type Lang, type Theme } from './support';

// What the live check of 25 December 2026 found: a failure that took minutes to show, a warning that
// looked like text, references to files that looked like the answer, numbers alone on a line.

test.use({ reducedMotion: 'no-preference' });

const texts = { ar: ar.assistant, en: en.assistant };
const PHONE = { width: 375, height: 812 };
const urlOf = (n: number) => `/assistant/${conversationId(n)}`;

async function setup(page: Page, lang: Lang, { theme = 'light' as Theme, files = false } = {}) {
  const api = await mockApi(page);
  await prepare(page, { lang, theme, token: makeToken('sara') });
  const conversations = sampleConversations(lang);
  if (files) Object.assign(conversations[0].messages[1], { content: sampleFileAnswer(lang), sources: sampleFileSources(lang) });
  return { api, state: mockAssistant(api, conversations), t: texts[lang] };
}
const box = (page: Page) => page.locator('[data-composer] textarea');
const send = async (page: Page, text: string) => {
  await box(page).fill(text);
  await page.locator('[data-composer] [type=submit]').click();
};
/** The question is saved, then the send ends like this. */
const failWith = ({ api, state }: Awaited<ReturnType<typeof setup>>, response: typeof CRASH_DEBUG) =>
  api.on('POST /api/chat/sessions/:id/messages/send/', async (route, body) => {
    const content = String(body.content);
    state.sent.push(content);
    state.conversations[1].messages.push({ message_id: 'failed', role: 'user', content, created_at: new Date().toISOString() });
    await route.fulfill(response);
  });

for (const lang of ['ar', 'en'] as const) {
  test(`${lang}: the server fails: it shows within seconds, with one way on, and the question is there once`, async ({ page }) => {
    const mock = await setup(page, lang);
    failWith(mock, CRASH_DEBUG);
    await page.goto(urlOf(2));
    await send(page, 'Will it fail?');
    const problem = page.getByText(mock.t.problem.failed);
    await expect(problem).toBeVisible({ timeout: 3000 });
    await expect(page.getByText('Will it fail?')).toHaveCount(1);
    await expect(page.getByRole('button', { name: mock.t.problem.checkAgain })).toHaveCount(0);
    await page.reload();
    await expect(problem).toBeVisible({ timeout: 3000 });
    await page.getByRole('button', { name: mock.t.problem.askAgain }).click();
    await expect(box(page)).toHaveValue('Will it fail?');
    expect(mock.state.sent).toEqual(['Will it fail?']);
  });
}

test('the gateway gives up waiting: no failure yet, and the late answer is found', async ({ page }) => {
  const mock = await setup(page, 'en');
  failWith(mock, GATEWAY_TIMEOUT);
  await page.goto(urlOf(2));
  await send(page, 'Slow one');
  await page.waitForTimeout(6000); // longer than one read of the history
  await expect(page.locator('.waiting-enter')).toBeVisible();
  await expect(page.getByRole('button', { name: mock.t.problem.askAgain })).toHaveCount(0);
  mock.state.conversations[1].messages.push({ message_id: 'late', role: 'assistant', content: 'Here at last', created_at: new Date().toISOString() });
  await expect(page.getByText('Here at last')).toBeVisible({ timeout: 8000 });
  expect(mock.state.sent).toEqual(['Slow one']);
});

for (const [lang, first] of [['ar', false], ['en', true]] as const) {
  test(`${lang}: the search did not finish: an amber box above the answer, also after a reload`, async ({ page, context }) => {
    const { state, t } = await setup(page, lang);
    state.warnings = ['course_search_unavailable'];
    await page.goto(first ? '/assistant' : urlOf(2));
    await send(page, 'Why?');
    const notice = page.locator('[data-answer] .bg-warning-container');
    const check = async () => {
      await expect(notice).toHaveCount(1);
      await expect(notice).toContainText(first ? t.problem.searchNone : t.problem.searchPart);
      const [warning, answer] = [(await notice.boundingBox())!, (await page.getByText('Answer to: Why?').boundingBox())!];
      expect(warning.y + warning.height).toBeLessThan(answer.y);
    };
    await check();
    // The same colours as the box for a refused file.
    await page.getByTestId('file-picker').setInputFiles({ name: 'x.docx', mimeType: 'text/plain', buffer: Buffer.from('text') });
    const colours = (selector: string) => page.locator(selector).evaluate((n) => ['backgroundColor', 'borderTopColor', 'color'].map((k) => getComputedStyle(n)[k as 'color']));
    expect(await colours('[data-answer] .bg-warning-container')).toEqual(await colours('[data-composer] [role=alert]'));
    await page.reload();
    await check();
    await notice.getByRole('button', { name: t.problem.askAgain }).click();
    await expect(box(page)).toHaveValue('Why?');
    // The backend does not save the warning: a new tab cannot know (docs, §5).
    if (first) return;
    const other = await context.newPage();
    const api = await mockApi(other);
    mockAssistant(api, state.conversations);
    await prepare(other, { lang, theme: 'light', token: makeToken('sara') });
    await other.goto(urlOf(2));
    await expect(other.getByText('Answer to: Why?')).toBeVisible();
    await expect(other.locator('.bg-warning-container')).toHaveCount(0);
  });
}

for (const lang of ['ar', 'en'] as const) {
  test(`${lang}: phones: "New conversation" is a full button at the top of the panel, and the bar has the title`, async ({ page }) => {
    const { t } = await setup(page, lang);
    await page.setViewportSize({ width: 375, height: 560 });
    await page.goto(urlOf(1));
    const bar = page.locator('.assistant-bar');
    await expect(bar.locator('a, button')).toHaveCount(1);
    // The title goes to the end of the bar.
    const [title, whole] = [(await bar.locator('h2').boundingBox())!, (await bar.boundingBox())!];
    const free = lang === 'ar' ? title.x - whole.x : whole.x + whole.width - title.x - title.width;
    expect(free).toBeLessThanOrEqual(17);
    await bar.getByRole('button', { name: t.conversations }).click();
    const panel = page.getByRole('dialog', { name: t.conversations });
    const button = panel.getByRole('link', { name: t.newConversation, exact: true });
    await page.waitForTimeout(500); // it has slid in
    const [own, sheet, list] = [(await button.boundingBox())!, (await panel.boundingBox())!, (await panel.locator('section').first().boundingBox())!];
    expect(own.width).toBeGreaterThan(sheet.width - 60);
    expect(own.height).toBeGreaterThanOrEqual(40);
    expect(own.y + own.height).toBeLessThan(list.y);
    await button.click();
    await expect(panel).toBeHidden();
    await expect(page).toHaveURL(/\/assistant$/);
    await expect(page.getByRole('heading', { level: 2, name: /sara/ })).toBeVisible();
    // The empty page: the bar has the same two things in the same places.
    await expect(bar.getByText(t.newConversation)).toBeVisible();
    // Pressed again on the empty page: the panel only closes.
    await bar.getByRole('button', { name: t.conversations }).click();
    await button.click();
    await expect(panel).toBeHidden();
  });

  test(`${lang}: at every width a number stays with its word and its full stop, and a file is one line with its page`, async ({ page }) => {
    const { state } = await setup(page, lang, { files: true });
    const long = lang === 'ar' ? 'ملخص طويل جداً لمحاضرات هندسة المتطلبات والتحليل النسخة الأخيرة.pdf' : 'A very long summary of the requirements engineering lectures final version.pdf';
    state.conversations[0].messages[1].content += lang === 'ar' ? `\n\nوكذلك (${long}، الصفحات 12، 14) [1][2]. ثم **نص عريض** [5].` : `\n\nAnd also (${long}, pages 12, 14) [1][2]. Then **bold text** [5].`;
    state.conversations[0].messages[1].sources!.push({ type: 'attachment', attachment_id: 'long', original_name: long });
    await page.goto(urlOf(1));
    await expect(page.locator('.file-ref')).toHaveCount(5);
    await page.evaluate(() => document.fonts.ready);
    const problems: string[] = [];
    let wraps = 0;
    for (let width = 320; width <= 760; width += 8) {
      await page.setViewportSize({ width, height: 800 });
      const found = await page.evaluate(() => {
        const out: string[] = [];
        const root = document.querySelector('[data-answer]')!;
        const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const letters: Array<{ node: Text; at: number }> = [];
        for (let n = texts.nextNode() as Text | null; n; n = texts.nextNode() as Text | null) {
          if (n.parentElement!.closest('.file-ref, .source-chip, section')) continue;
          for (let at = 0; at < n.length; at += 1) letters.push({ node: n, at });
        }
        const middle = ({ node, at }: { node: Text; at: number }) => {
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + 1);
          const r = range.getBoundingClientRect();
          return r.top + r.height / 2;
        };
        const sameLine = (box: DOMRect, y: number) => y > box.top - 6 && y < box.bottom + 6;
        for (const mark of root.querySelectorAll<HTMLElement>('p button.source-chip, li button.source-chip, .file-ref')) {
          if (mark.closest('section')) continue;
          const box = mark.getBoundingClientRect();
          const after = letters.findIndex(({ node }) => mark.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING);
          const next = letters[after];
          if (next && /[.,،]/.test(next.node.data[next.at]) && mark.parentElement!.contains(next.node) && !sameLine(box, middle(next))) out.push(`${mark.textContent}: its full stop is on another line`);
          if (mark.matches('.source-chip')) {
            let before = (after < 0 ? letters.length : after) - 1;
            while (before > 0 && /\s/.test(letters[before].node.data[letters[before].at])) before -= 1;
            // After a file or another number, it stays with that.
            const beside = mark.previousElementSibling?.matches('.file-ref, .source-chip') ? mark.previousElementSibling.getBoundingClientRect() : null;
            if (!sameLine(box, beside ? beside.top + beside.height / 2 : middle(letters[before]))) out.push(`${mark.textContent}: alone on a new line`);
          } else {
            const pages = mark.querySelector<HTMLElement>('.shrink-0:not(svg)');
            if (mark.getClientRects().length !== 1 || box.height > 26) out.push(`${mark.textContent}: more than one line`);
            const inside = pages?.getBoundingClientRect();
            if (inside && (inside.left < box.left || inside.right > box.right || pages!.scrollWidth > pages!.clientWidth + 1)) out.push(`${mark.textContent}: its page is cut`);
          }
        }
        if (document.documentElement.scrollWidth > document.documentElement.clientWidth) out.push('the page scrolls sideways');
        const names = [...root.querySelectorAll('.file-ref .truncate-text')];
        return { out, cut: names.some((n) => n.scrollWidth > n.clientWidth) };
      });
      problems.push(...found.out.map((text) => `${width}px ${text}`));
      wraps += Number(found.cut);
    }
    expect(problems).toEqual([]);
    expect(wraps).toBeGreaterThan(0); // the long name was really cut
  });
}

for (const [lang, theme, size] of [['ar', 'light', PHONE], ['ar', 'dark', null], ['en', 'light', null], ['en', 'dark', PHONE]] as const) {
  test(`axe: ${lang} ${theme}, files and lectures in an answer, the notice, the failure and the panel`, async ({ page }) => {
    const mock = await setup(page, lang, { theme, files: true });
    if (size) await page.setViewportSize(size);
    const clean = async (name: string) => {
      await page.waitForTimeout(400);
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
      expect(violations.map((v) => `${v.id}: ${v.nodes[0].html}`), name).toEqual([]);
    };
    mock.state.warnings = ['course_search_unavailable'];
    await page.goto(urlOf(1));
    await expect(page.locator('.file-ref').first()).toBeVisible();
    await send(page, 'Q');
    await expect(page.locator('.bg-warning-container')).toBeVisible();
    await clean('answers');
    await page.goto(urlOf(2));
    failWith(mock, CRASH_DEBUG);
    await send(page, 'Q');
    await expect(page.getByText(mock.t.problem.failed)).toBeVisible();
    await clean('failure');
    if (!size) return;
    await page.getByRole('button', { name: mock.t.conversations }).click();
    await clean('panel');
  });
}
