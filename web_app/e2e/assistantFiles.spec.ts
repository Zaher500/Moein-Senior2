import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { crc32, deflateSync } from 'node:zlib';
import ar from '../src/features/assistant/locales/ar.json' with { type: 'json' };
import en from '../src/features/assistant/locales/en.json' with { type: 'json' };
import { conversationId, locales, makeToken, mockApi, mockAssistant, prepare, sampleCitedAnswer, sampleConversations, sampleSources, type Lang, type Theme } from './support';

test.use({ reducedMotion: 'no-preference' });

const texts = { ar: ar.assistant, en: en.assistant };
const PHONE = { width: 375, height: 812 };
const urlOf = (n: number) => `/assistant/${conversationId(n)}`;

function png(size = 64): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3, 0x55)]);
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.concat(Array<Buffer>(size).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}
interface TestFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}
const PDF: TestFile = { name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\n%test') };
const PNG: TestFile = { name: 'photo.png', mimeType: 'image/png', buffer: png() };

async function setup(page: Page, lang: Lang, { theme = 'light' as Theme, cited = false } = {}) {
  const api = await mockApi(page);
  await prepare(page, { lang, theme, token: makeToken('sara') });
  const conversations = sampleConversations(lang);
  if (cited) Object.assign(conversations[0].messages[1], { content: sampleCitedAnswer(lang), sources: [{ type: 'attachment', attachment_id: 'a', original_name: 'notes.pdf' }, ...sampleSources(lang)] });
  const state = mockAssistant(api, conversations);
  return { api, state, t: texts[lang] };
}
const box = (page: Page) => page.locator('[data-composer] textarea');
const add = (page: Page, ...files: TestFile[]) => page.getByTestId('file-picker').setInputFiles(files);
const tray = (page: Page) => page.locator('[data-composer] li');
const send = async (page: Page, text: string) => {
  await box(page).fill(text);
  await page.locator('[data-composer] [type=submit]').click();
};
/** Puts a file on the page as the browser does: dropped or pasted. */
const give = (page: Page, how: 'dragover' | 'drop' | 'paste', file: TestFile = PNG) =>
  page.evaluate(
    ([kind, name, type, data]) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], name, { type }));
      const options = { bubbles: true, cancelable: true };
      document.querySelector('main')!.dispatchEvent(kind === 'paste' ? new ClipboardEvent(kind, { ...options, clipboardData: transfer }) : new DragEvent(kind, { ...options, dataTransfer: transfer }));
    },
    [how, file.name, file.mimeType, file.buffer.toString('base64')],
  );

for (const lang of ['ar', 'en'] as const) {
  test(`${lang}: add, paste and drop files, remove one, send, and reload`, async ({ page }) => {
    const { api, state, t } = await setup(page, lang);
    state.uploadMs = 300;
    await page.goto('/assistant');
    await add(page, PDF);
    await give(page, 'paste', { ...PNG, name: 'image.png' });
    await expect(tray(page).getByText(`${t.files.pasted}.png`)).toBeVisible();
    await expect(tray(page).locator('img')).toHaveJSProperty('naturalWidth', 96);
    await give(page, 'dragover');
    await expect(page.getByText(t.files.drop)).toBeVisible();
    // Its whole frame shows: nothing lies over its lower edge.
    const frame = (await page.locator('.drop-here > div').boundingBox())!;
    expect(await page.evaluate(([x, y]) => { const at = document.querySelector<HTMLElement>('.drop-here')!; at.style.pointerEvents = 'auto'; const top = document.elementFromPoint(x, y); at.style.pointerEvents = ''; return at.contains(top); }, [frame.x + frame.width / 2, frame.y + frame.height - 1])).toBe(true);
    await give(page, 'drop');
    await expect(page.getByText(t.files.drop)).toBeHidden();
    await expect(tray(page)).toHaveCount(3);
    await tray(page).nth(1).getByRole('button').click();
    await expect(tray(page)).toHaveCount(2);
    await send(page, 'Explain');
    const thread = page.getByRole('list', { name: t.thread.label });
    await expect(thread.getByText('notes.pdf')).toBeVisible();
    await expect(page.getByText('Answer to: Explain')).toBeVisible({ timeout: 10_000 });
    expect(state.uploads).toEqual(['notes.pdf', 'photo.png']);
    expect(state.sent).toEqual(['Explain']);
    await page.reload();
    await expect(page.getByText(`${t.sources.files}:`)).toBeVisible();
    await expect(thread.locator('img')).toBeVisible(); // the question still shows its files
    expect(api.unhandled).toEqual([]);
  });
}

for (const lang of ['ar', 'en'] as const) {
  test(`${lang}: a file whose name ends wrong is sent with the right ending; what is neither picture nor PDF is refused before it is sent`, async ({ page }) => {
    const { state } = await setup(page, lang);
    await page.goto('/assistant');
    await add(page, { ...PNG, name: 'لوح v1.2.jpg', mimeType: 'image/jpeg' }, { ...PNG, name: 'scan', mimeType: '' });
    await expect(tray(page)).toHaveCount(2);
    await expect(tray(page).getByText('لوح v1.2.png')).toBeVisible();
    await add(page, { ...PDF, name: 'محاضرة 3.txt', mimeType: 'text/plain' });
    await expect(tray(page).getByText('محاضرة 3.pdf')).toBeVisible();
    await add(page, { name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from('GIF89a, not a PNG') });
    await expect(page.getByText(/fake\.png/).first()).toBeVisible();
    await expect(tray(page)).toHaveCount(3);
    await send(page, 'Explain');
    await expect(page.getByText('Answer to: Explain')).toBeVisible({ timeout: 10_000 });
    expect(state.uploads).toEqual(['لوح v1.2.png', 'scan.png', 'محاضرة 3.pdf']);
  });
}

test('a lost connection: before the file has left it says so, after that it says we do not know', async ({ page }) => {
  const { state, t } = await setup(page, 'en');
  await page.goto(urlOf(1));
  state.onUpload = async (route) => (await route.abort(), true);
  await add(page, PDF);
  await send(page, 'Lost');
  await expect(page.getByText(/lost before “.?notes.pdf/)).toBeVisible();
  // Takes the whole file, then hangs up: only a real server can (an intercepted request never leaves the browser).
  const server = createServer((request) => request.resume().on('end', () => request.socket.destroy())).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  state.onUpload = async (route) => (await route.continue({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` }), true);
  await page.getByRole('button', { name: t.files.retry }).click();
  await expect(page.getByText(/we don’t know if “.?notes.pdf/)).toBeVisible();
  server.close();
  expect(state.uploads).toHaveLength(2);
  expect(state.sent).toEqual([]);
  await page.reload();
  await expect(box(page)).toHaveValue('Lost');
  await expect(page.getByText(/it may count twice toward your 3 files/)).toBeVisible();
  await expect(page.getByRole('button', { name: t.files.choose })).toBeVisible();
});

test('switching conversations during an upload: each keeps its own, and a toast tells', async ({ page }) => {
  const { state, t } = await setup(page, 'en');
  state.uploadMs = 1500;
  await page.goto(urlOf(1));
  await add(page, PDF);
  await send(page, 'Going on');
  await expect(page.getByText(t.waiting.uploading, { exact: false }).first()).toBeVisible();
  await page.locator(`a[href="${urlOf(2)}"]`).click();
  await expect(tray(page)).toHaveCount(0);
  await add(page, PNG);
  await expect(page.getByText(t.toast.answered)).toBeVisible({ timeout: 10_000 });
  await expect(tray(page)).toHaveCount(1);
  await page.getByRole('button', { name: t.toast.show }).click();
  await expect(page.getByText('Answer to: Going on')).toBeVisible();
});

test('logout during an upload: nothing is left, nothing is asked', async ({ page }) => {
  const { state } = await setup(page, 'en');
  state.uploadMs = 1500;
  await page.goto(urlOf(1));
  await add(page, PDF);
  await send(page, 'Private');
  await page.goto('/settings');
  await page.getByRole('button', { name: locales.en.auth.logout }).first().click();
  await expect(page).toHaveURL(/login/);
  expect(await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.includes('assistant')))).toEqual([]);
  expect(state.sent).toEqual([]);
});

for (const lang of ['ar', 'en'] as const) {
  test(`${lang}: chips, the card beside the chip, the list, and Copy without marks`, async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const { t } = await setup(page, lang, { cited: true });
    await page.goto(urlOf(1));
    const chips = page.locator('[data-answer] cite, [data-answer] p button.source-chip');
    await expect(chips).toHaveText(['1', '2', '3', '5']);
    await expect(page.locator('pre')).toHaveText('rows[1] = 20');
    await expect(page.locator('[data-answer] section li')).toHaveCount(3);
    await chips.first().click();
    const card = page.getByRole('dialog', { name: t.sources.card });
    await expect(card.getByRole('link', { name: t.sources.open })).toHaveAttribute('href', /\/courses\/.+\/lectures\/.+/);
    const [chip, place] = [(await chips.first().boundingBox())!, (await card.boundingBox())!];
    expect(Math.abs(place.y - (chip.y + chip.height) - 8) < 2 || Math.abs(chip.y - (place.y + place.height) - 8) < 2).toBe(true);
    // The same chip closes it, and it stays closed.
    await chips.first().click();
    await expect(card).toBeHidden();
    await page.waitForTimeout(300);
    await expect(card).toBeHidden();
    await chips.first().click();
    await page.waitForTimeout(400);
    // The copy that fades out must not play the card's entrance again (one blank frame).
    await page.evaluate(() => {
      const w = window as unknown as { copy?: string };
      new MutationObserver((changes) => (w.copy ??= getComputedStyle(changes[0].addedNodes[0] as Element).animationName)).observe(document.body, { childList: true });
    });
    await page.keyboard.press('Escape');
    await expect.poll(() => page.evaluate(() => (window as unknown as { copy?: string }).copy)).toBe('none');
    await expect(card).toBeHidden();
    await expect(chips.first()).toBeFocused();
    await chips.last().click();
    await expect(card.getByText(t.sources.deleted)).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: t.answer.copyLabel }).click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied.replace(/\r/g, '')).toBe(sampleCitedAnswer(lang).replace(/ \[(1|2, 3|5)\]/g, ''));
  });
}

test('phones: a source opens as a sheet', async ({ page }) => {
  const { t } = await setup(page, 'ar', { cited: true });
  await page.setViewportSize(PHONE);
  await page.goto(urlOf(1));
  await page.locator('[data-answer] section li button').first().click();
  const sheet = page.getByRole('dialog', { name: t.sources.card });
  await expect(sheet.getByRole('link', { name: t.sources.open })).toBeVisible();
  await expect.poll(async () => { const b = (await sheet.boundingBox())!; return [b.x, b.width, Math.round(b.y + b.height)]; }).toEqual([0, 375, 812]);
});

for (const width of [375, 320]) {
  test(`${width}px: three files and long names never make the page scroll sideways`, async ({ page }) => {
    const { state, t } = await setup(page, 'ar');
    await page.setViewportSize({ width, height: 700 });
    await page.goto(urlOf(1));
    const long = (n: number) => ({ ...PDF, name: `${n} ملخص طويل جداً لمحاضرة قواعد البيانات chapter_${n}_final_version.pdf` });
    await add(page, long(1), long(2), long(3), { ...PDF, name: 'x'.repeat(90) + '.docx', buffer: Buffer.from('text') });
    await expect(tray(page)).toHaveCount(3);
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(await sideways()).toBeLessThanOrEqual(0);
    state.onLook = (file) => void Object.assign(file, { status: 'failed', processing_step: 'encrypted' });
    await send(page, 'سؤال');
    await expect(page.getByRole('button', { name: t.files.without })).toBeVisible({ timeout: 10_000 });
    expect(await sideways()).toBeLessThanOrEqual(0);
    // The ways on are not behind the message box.
    await expect.poll(async () => (await page.locator('[data-composer]').boundingBox())!.y - ((b) => b.y + b.height)((await page.getByRole('button', { name: t.problem.edit }).boundingBox())!)).toBeGreaterThan(0);
  });
}

for (const lang of ['ar', 'en'] as const) {
  test(`${lang}: after a removal the next file slides over from its own place`, async ({ page }) => {
    await setup(page, lang);
    await page.goto('/assistant');
    await add(page, PDF, PNG, { ...PDF, name: 'x.docx', buffer: Buffer.from('text') });
    await expect(tray(page)).toHaveCount(2);
    await page.waitForTimeout(400);
    const was = (await tray(page).last().boundingBox())!.x;
    await page.evaluate(() => {
      const w = window as unknown as { xs: number[] };
      w.xs = [];
      const look = () => {
        const files = document.querySelectorAll('[data-composer] li');
        if (files.length === 1) w.xs.push(files[0].getBoundingClientRect().x);
        requestAnimationFrame(look);
      };
      look();
    });
    // Typing at once renders the page again while the file is still on its way.
    await page.evaluate(() => {
      document.querySelector<HTMLElement>('[data-composer] li button')!.click();
      requestAnimationFrame(() => document.execCommand('insertText', false, 'a'));
    });
    await expect(box(page)).toHaveValue('a');
    await page.waitForTimeout(500);
    const xs = await page.evaluate(() => (window as unknown as { xs: number[] }).xs);
    const end = xs.at(-1)!;
    expect(Math.abs(was - end)).toBeGreaterThan(100);
    expect(xs.some((x) => Math.abs(x - end) > 5)).toBe(true);
    // Never on the other side of its new place.
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(Math.min(was, end) - 1);
    expect(Math.max(...xs)).toBeLessThanOrEqual(Math.max(was, end) + 1);
  });
}

test('adding files on a phone: the greeting glides to its new place, and the box stays', async ({ page }) => {
  await setup(page, 'ar');
  await page.setViewportSize(PHONE);
  const motionCode = page.waitForResponse(/\/later-[^/]+\.js$/); // it comes after the page; without it nothing glides
  await page.goto('/assistant');
  await (await motionCode).finished();
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const w = window as unknown as { steps: number[][] };
    w.steps = [];
    const look = () => {
      w.steps.push(['.assistant-thread h2', '[data-composer] form'].map((s) => document.querySelector(s)!.getBoundingClientRect().top));
      requestAnimationFrame(look);
    };
    look();
  });
  await add(page, PDF, PNG);
  await expect(tray(page)).toHaveCount(2);
  await page.waitForTimeout(500);
  const steps = await page.evaluate(() => (window as unknown as { steps: number[][] }).steps);
  const tops = steps.map(([greeting]) => greeting);
  const total = Math.abs(tops.at(-1)! - tops[0]);
  expect(total).toBeGreaterThan(10);
  // It starts where it was (no jump), and never goes the wrong way.
  const between = tops.filter((y) => Math.abs(y - tops[0]) > 1 && Math.abs(y - tops.at(-1)!) > 1);
  expect(between.length).toBeGreaterThan(2);
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(total + 2);
  const box = steps.map(([, form]) => form);
  expect(Math.max(...box) - Math.min(...box)).toBeLessThan(0.6);
});

test('the message box grows with the files without covering the latest message', async ({ page }) => {
  await setup(page, 'en');
  await page.setViewportSize({ width: 1440, height: 600 });
  await page.goto(urlOf(1));
  const last = page.locator('[data-answer] button').last();
  await expect(last).toBeVisible();
  await add(page, PDF, PNG);
  await expect(tray(page)).toHaveCount(2);
  await expect.poll(async () => (await page.locator('[data-composer]').boundingBox())!.y - ((await last.boundingBox())!.y + 20)).toBeGreaterThan(0);
});

test('the daily limit: quiet, then clearer below 20%', async ({ page }) => {
  const { state } = await setup(page, 'en');
  const resets_at = new Date(Date.now() + 3_600_000).toISOString();
  await page.goto(urlOf(1));
  await expect(page.getByTestId('quota')).toHaveCount(0);
  state.quota = { limit: 100, used: 40, remaining: 60, resets_at };
  await send(page, 'One');
  await expect(page.getByTestId('quota')).toContainText('60%');
  await expect(page.getByTestId('quota').locator('svg')).toHaveCount(0);
  state.quota = { limit: 100, used: 88, remaining: 12, resets_at };
  await send(page, 'Two');
  await expect(page.getByTestId('quota')).toContainText('12%');
  await expect(page.getByTestId('quota').locator('svg')).toHaveCount(1);
});

test('the place to drop files: solid, and it fades out after the drop', async ({ page }) => {
  const { t } = await setup(page, 'ar');
  await page.goto('/assistant');
  await expect(box(page)).toBeVisible(); // it listens now
  await give(page, 'dragover');
  await expect(page.getByText(t.files.drop)).toBeVisible();
  await page.waitForTimeout(300);
  expect(await page.locator('.drop-here > div').evaluate((node) => getComputedStyle(node).backgroundColor)).toMatch(/^rgb\(/);
  await page.evaluate((text) => {
    const w = window as unknown as { seen: number[] };
    w.seen = [];
    const look = () => {
      const node = [...document.querySelectorAll('p')].find((p) => p.textContent === text);
      if (node) w.seen.push(Number(getComputedStyle(node.parentElement!).opacity));
      requestAnimationFrame(look);
    };
    document.addEventListener('drop', look, { once: true });
  }, t.files.drop);
  await give(page, 'drop');
  await expect(tray(page)).toHaveCount(1);
  await expect(page.getByText(t.files.drop)).toHaveCount(0);
  expect((await page.evaluate(() => (window as unknown as { seen: number[] }).seen)).filter((o) => o > 0.05 && o < 0.95).length).toBeGreaterThan(1);
});

for (const how of ['edit', 'refusal'] as const) {
  test(`phone, ${how}: a question that was not asked moves back to the message box, and the messages glide`, async ({ page }) => {
    const { state, t } = await setup(page, 'ar');
    let refuse = () => {};
    const watched = new Promise<void>((resolve) => (refuse = resolve)); // the refusal comes only once every frame is watched
    await page.setViewportSize(PHONE);
    await page.goto(urlOf(1));
    await expect(page.locator('[data-answer]')).toBeVisible();
    if (how === 'edit') {
      state.onLook = (file) => void Object.assign(file, file.original_name === 'notes.pdf' ? { status: 'failed', processing_step: 'encrypted' } : { status: 'ready' });
      await add(page, PNG, PDF);
      await send(page, 'سؤال');
      await expect(page.getByRole('button', { name: t.problem.edit })).toBeVisible({ timeout: 10_000 });
      await page.waitForTimeout(600);
    } else {
      await page.route('**/messages/send/', async (route) => {
        await watched;
        await route.fulfill({ status: 503, json: { error: 'x', code: 'llm_busy', retry_after_seconds: 20 } });
      });
      await send(page, 'سؤال');
      await page.waitForTimeout(600);
    }
    // Every frame: where the last message ends, and the copy of the question on its way.
    await page.evaluate(() => {
      const w = window as unknown as { ends: number[]; copies: number[]; overlaps?: boolean };
      w.ends = [];
      w.copies = [];
      const look = () => {
        w.ends.push(document.querySelector('[data-answer]')!.getBoundingClientRect().bottom);
        const copy = document.querySelector<HTMLElement>('.leaving .bg-primary-container.w-fit');
        if (copy) w.copies.push(copy.getBoundingClientRect().top);
        if (copy && copy.closest('[data-piece], .leaving > div')!.getBoundingClientRect().top < w.ends.at(-1)!) w.overlaps = true;
        requestAnimationFrame(look);
      };
      look();
    });
    if (how === 'edit') await page.getByRole('button', { name: t.problem.edit }).click();
    else refuse();
    await expect(box(page)).toHaveValue('سؤال', { timeout: 5000 });
    await page.waitForTimeout(600);
    const { ends, copies, overlaps } = await page.evaluate(() => { const w = window as unknown as { ends: number[]; copies: number[]; overlaps?: boolean }; return { ends: w.ends, copies: w.copies, overlaps: w.overlaps }; });
    expect(overlaps).toBeUndefined();
    expect(copies.length).toBeGreaterThan(4);
    expect(copies.at(-1)! - copies[0]).toBeGreaterThan(5);
    const total = Math.abs(ends.at(-1)! - ends[0]);
    if (total > 20) expect(Math.max(...ends.slice(1).map((y, i) => Math.abs(y - ends[i])))).toBeLessThan(total * 0.7);
    // The file that did not fail is beside the box again.
    if (how === 'edit') await expect(tray(page)).toContainText(['photo.png']);
    if (how === 'edit') await expect(tray(page)).toContainText([t.files.inside]);
    await expect(page.locator('.leaving')).toHaveCount(0);
  });
}

test('phone: after "Edit question" the title leaves the bar when the first question is in sight again', async ({ page }) => {
  const { state, t } = await setup(page, 'ar');
  await page.setViewportSize({ width: 375, height: 560 });
  await page.goto(urlOf(2));
  state.onLook = (file) => void Object.assign(file, { status: 'failed', processing_step: 'encrypted' });
  await add(page, PDF);
  await send(page, 'سؤال');
  await expect(page.getByRole('button', { name: t.problem.edit })).toBeVisible({ timeout: 10_000 });
  const title = page.locator('.assistant-bar h2');
  await expect(title).toHaveCSS('opacity', '1');
  await page.getByRole('button', { name: t.problem.edit }).click();
  await expect(title).toHaveCSS('opacity', '0');
});

for (const lang of ['ar', 'en'] as const) {
  test(`${lang}: source numbers in reading order, and no gap before the full stop after one`, async ({ page }) => {
    await setup(page, lang, { cited: true });
    await page.goto(urlOf(1));
    const numbers = page.locator('[data-answer] section li').first().locator('.source-chip');
    await expect(numbers).toHaveText(['1', '3']);
    const xs = await numbers.evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().x));
    expect(lang === 'ar' ? xs[0] > xs[1] : xs[0] < xs[1]).toBe(true);
    const gaps = await page.locator('[data-answer] p button.source-chip').evaluateAll((chips, rtl) =>
      chips.flatMap((chip) => {
        const next = chip.nextSibling;
        if (next?.nodeType !== Node.TEXT_NODE || !/^[.,،]/.test(next.textContent!)) return [];
        const range = document.createRange();
        range.setStart(next, 0);
        range.setEnd(next, 1);
        const [a, b] = [chip.getBoundingClientRect(), range.getBoundingClientRect()];
        return [rtl ? a.left - b.right : b.left - a.right];
      }), lang === 'ar');
    expect(gaps.length).toBeGreaterThan(1);
    for (const gap of gaps) expect(Math.abs(gap)).toBeLessThan(0.6);
  });
}

test('the waiting line goes from step to step without an empty moment', async ({ page }) => {
  const { state } = await setup(page, 'ar');
  state.uploadMs = 900;
  state.delayMs = 900;
  let looks = 0;
  state.onLook = (file) => void (++looks > 1 && (file.status = 'ready'));
  await page.goto(urlOf(2));
  await add(page, PDF);
  await page.evaluate(() => {
    const w = window as unknown as { steps: Array<[string, number]> };
    w.steps = [];
    const look = () => {
      const line = document.querySelector('.waiting-enter [role=status] > span');
      if (line && getComputedStyle(document.querySelector('.waiting-enter')!).opacity === '1') w.steps.push([line.textContent!, Number(getComputedStyle(line).opacity)]);
      requestAnimationFrame(look);
    };
    look();
  });
  await send(page, 'سؤال');
  await expect(page.getByText('Answer to: سؤال')).toBeVisible({ timeout: 15_000 });
  const steps = await page.evaluate(() => (window as unknown as { steps: Array<[string, number]> }).steps);
  expect(new Set(steps.map(([text]) => text)).size).toBe(3);
  expect(Math.min(...steps.map(([, opacity]) => opacity))).toBeGreaterThanOrEqual(0.39);
});

for (const [lang, theme] of [['ar', 'light'], ['ar', 'dark'], ['en', 'light'], ['en', 'dark']] as const) {
  test(`axe: ${lang} ${theme}, files, a refused file, sources, a card and a failed file`, async ({ page }) => {
    const { state, t } = await setup(page, lang, { theme, cited: true });
    state.quota = { limit: 100, used: 88, remaining: 12, resets_at: new Date(Date.now() + 3_600_000).toISOString() };
    const clean = async () => {
      await page.waitForTimeout(400);
      expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => `${v.id}: ${v.nodes[0].html}`)).toEqual([]);
    };
    await page.goto(urlOf(1));
    await page.locator('.source-chip').first().click();
    await clean();
    await page.keyboard.press('Escape');
    await add(page, PDF, PNG, { ...PDF, name: 'x.docx', buffer: Buffer.from('text') });
    await clean();
    await send(page, 'Go');
    await expect(page.getByTestId('quota')).toBeVisible({ timeout: 10_000 });
    await clean();
    state.onLook = (file) => void Object.assign(file, { status: 'failed', processing_step: 'corrupted' });
    await add(page, { ...PDF, name: 'broken.pdf' });
    await send(page, 'Again');
    await expect(page.getByRole('button', { name: t.files.without })).toBeVisible({ timeout: 10_000 });
    await clean();
  });
}
