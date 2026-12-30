import { expect, test, type Page } from '@playwright/test';
import { recordingId, SECRETS, TRANSCRIPT } from '../src/test/recordingServer';
import { everyState, setupRecordings } from './recordingSupport';
import { locales, type Lang } from './support';

const LIST = 'GET /stt/jobs/';
const file = (name: string, buffer = Buffer.from('ID3 e2e')) => ({ name, mimeType: 'audio/mpeg', buffer });
const input = (page: Page) => page.locator('input[type=file]');
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true });
const state = (page: Page, name: string) => page.locator('li', { has: link(page, name) }).locator('[data-state]');
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('from the upload to the summary, with the page open: every state in its place, and then nothing more is asked', async ({ page }) => {
  await page.clock.install();
  const { api, service, s } = await setupRecordings(page);
  await page.goto('/transcription');
  await expect(page.getByText(s.empty)).toBeVisible();
  await input(page).setInputFiles(file('Week 1.opus'));
  await page.getByRole('button', { name: s.upload.submit }).click();
  await page.clock.runFor(2_000);
  await expect(state(page, 'Week 1')).toHaveText(s.state.waiting);
  expect(service.uploads).toEqual(['Week 1.ogg']);
  const [recording] = service.list;
  for (const [step, text] of [['processing', s.state.transcribing], ['transcribed', s.state.summarizing], ['summarized', s.state.ready]] as const) {
    service.step(recording, step);
    await page.clock.runFor(10_500);
    await expect(state(page, 'Week 1')).toHaveText(text);
  }
  const asked = api.calls.filter((call) => call === LIST).length;
  await page.clock.runFor(200_000);
  expect(api.calls.filter((call) => call === LIST)).toHaveLength(asked);
  expect(api.calls.filter((call) => call.includes('stt-status'))).toEqual([]);
});

test('a hidden tab asks for nothing; back in sight it asks at once', async ({ page }) => {
  await page.clock.install();
  const { api, service, s } = await setupRecordings(page, { fill: (all) => all.add(1, { status: 'processing', minutesAgo: 0 }) });
  await page.goto('/transcription');
  await expect(state(page, 'lecture-1')).toHaveText(s.state.transcribing);
  const show = (hidden: boolean) =>
    page.evaluate((value) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (value ? 'hidden' : 'visible') });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
    }, hidden);
  await show(true);
  const asked = api.calls.filter((call) => call === LIST).length;
  await page.clock.runFor(120_000);
  expect(api.calls.filter((call) => call === LIST)).toHaveLength(asked);
  service.step(service.list[0], 'failed');
  await show(false);
  await expect(state(page, 'lecture-1')).toHaveText(s.state.failed);
});

for (const [lost, name] of [['arrived', 'it is in the list: goes on as normal'], ['lost', 'it is not there: says so, and does not send it again']] as const) {
  test(`the answer to an upload is lost, and ${name}`, async ({ page }) => {
    const { api, s } = await setupRecordings(page, { fill: (all) => (all.lose = lost) });
    await page.goto('/transcription');
    await expect(page.getByText(s.empty)).toBeVisible();
    await input(page).setInputFiles(file('Week 1.mp3'));
    await page.getByRole('button', { name: s.upload.submit }).click();
    if (lost === 'arrived') {
      await expect(state(page, 'Week 1')).toBeVisible();
      await expect(page.getByText('Week 1.mp3')).toHaveCount(0);
    } else await expect(page.getByRole('button', { name: s.upload.refresh })).toBeVisible();
    await expect(page.getByText(s.upload.unknown)).toHaveCount(lost === 'arrived' ? 0 : 1);
    expect(api.calls.filter((call) => call.startsWith('POST'))).toHaveLength(1);
  });
}

test('an Arabic file name that ends in a number: the number, then its ending, in both languages', async ({ page }) => {
  for (const lang of ['ar', 'en'] as Lang[]) {
    await setupRecordings(page, { lang });
    await page.goto('/transcription');
    for (const name of ['محاضرة 3.mp3', 'محاضرة_٣.mp3', 'محاضرة 3.10.mp3', 'شرح TCP 3.mp3']) {
      await input(page).setInputFiles(file(name));
      const shown = page.locator('[id$=-chosen] > bdi');
      await expect(shown).toHaveText(name);
      // Where each character of "3.mp3" stands: one after the other, left to right.
      const lefts = await shown.evaluate((node, from) => {
        const all: number[] = [];
        const texts = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        while (texts.nextNode()) {
          for (let i = 0; i < texts.currentNode.nodeValue!.length; i++) {
            const range = document.createRange();
            range.setStart(texts.currentNode, i);
            range.setEnd(texts.currentNode, i + 1);
            all.push(range.getBoundingClientRect().left);
          }
        }
        return all.slice(from);
      }, name.search(/\p{Nd}/u));
      expect(lefts, `${lang} ${name}`).toEqual([...lefts].sort((a, b) => a - b));
    }
  }
});

test('more than 100 MB is refused before it is sent', async ({ page }) => {
  const { api } = await setupRecordings(page);
  await page.goto('/transcription');
  await input(page).evaluate((node: HTMLInputElement) => {
    const big = new File(['x'], 'big.wav');
    Object.defineProperty(big, 'size', { value: 100 * 1024 * 1024 + 1 });
    const data = new DataTransfer();
    data.items.add(new File(['x'], 'big.wav'));
    node.files = data.files;
    Object.defineProperty(node, 'files', { value: [big] });
    node.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(page.getByRole('alert')).toHaveText(locales.en.errors.lectureFileTooLarge.replace('{{max}}', '100'));
  expect(api.calls.filter((call) => call.startsWith('POST'))).toEqual([]);
});

test('the transcript can be read while the summary is written; the Markdown code comes only with the summary', async ({ page }) => {
  const code: string[] = [];
  page.on('request', (request) => /Markdown-/.test(request.url()) && code.push(request.url()));
  const { service, s } = await setupRecordings(page, { fill: (all) => all.add(1, { summary_status: 'processing', minutesAgo: 2 }) });
  await page.goto(`/transcription/${recordingId(1)}`);
  await expect(page.getByText('سنتحدث عن هندسة المتطلبات')).toBeVisible();
  await page.getByRole('tab', { name: s.page.summary }).click();
  await expect(page.getByText(s.page.summaryWorking)).toBeVisible();
  expect(code).toEqual([]);
  service.step(service.list[0], 'summarized');
  await expect(page.getByRole('heading', { name: 'أنواع المتطلبات' })).toBeVisible({ timeout: 15_000 });
  expect(code).toHaveLength(1);
  const html = await page.content();
  for (const secret of Object.values(SECRETS)) expect(html).not.toContain(secret);
});

test('delete: Undo brings it back; a 409 too, with a short message', async ({ page }) => {
  const { s } = await setupRecordings(page, { fill: (all) => (all.add(1), all.add(2), (all.inUse = true)) });
  await page.goto('/transcription');
  const remove = async () => {
    await page.getByRole('button', { name: locales.en.common.optionsFor.replace('{{name}}', 'lecture-1') }).click();
    await page.getByRole('menuitem', { name: locales.en.common.delete }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: locales.en.common.delete }).click();
    await expect(link(page, 'lecture-1')).toHaveCount(0);
  };
  await remove();
  await expect(link(page, 'lecture-2')).toBeFocused();
  await page.getByRole('button', { name: locales.en.lectures.delete.undo }).click();
  await expect(link(page, 'lecture-1')).toBeFocused();
  await remove();
  await page.getByRole('button', { name: locales.en.common.dismiss }).click();
  await expect(page.getByText(s.delete.inUse.replace('{{name}}', 'lecture-1'))).toBeVisible();
  await expect(link(page, 'lecture-1')).toBeVisible();
});

test('a time late in the evening in UTC is the next day in Damascus', async ({ browser }) => {
  const context = await browser.newContext({ timezoneId: 'Asia/Damascus' });
  const page = await context.newPage();
  await setupRecordings(page, { fill: (all) => (all.add(1).created_at = '2026-12-28T22:30:00.123000') });
  await page.goto('/transcription');
  await expect(page.locator('li', { has: link(page, 'lecture-1') })).toContainText('29 December 2026');
  await context.close();
});

for (const lang of ['ar', 'en'] as Lang[]) {
  test(`${lang}: a very long name and a long transcript fit at every width`, async ({ page }) => {
    const long = `${'تسجيل_محاضرة_هندسة_المتطلبات_'.repeat(6)}final_version_(copy).mp3`;
    const { s } = await setupRecordings(page, { lang, fill: (all) => (everyState(all, lang), all.add(7, { original_file_name: long, status: 'failed' }), all.add(8, { original_file_name: long, cleaned_transcript: `${TRANSCRIPT.replaceAll('\n', ' ')} `.repeat(150) })) });
    for (const width of [320, 375, 1440]) {
      await page.setViewportSize({ width, height: 720 });
      await page.goto('/transcription');
      await expect(page.locator('[data-state]')).toHaveCount(8);
      expect(await noOverflow(page)).toBe(0);
      await page.goto(`/transcription/${recordingId(8)}`);
      await expect(page.getByRole('tab', { name: s.page.transcript })).toBeVisible();
      await expect(page.locator('#recording-text p').first()).toBeVisible();
      expect(await noOverflow(page)).toBe(0);
      expect(await page.locator('#recording-text p').count()).toBeGreaterThan(50);
    }
  });
}

test('the state stands on the line of the date, whatever it is', async ({ page }) => {
  await setupRecordings(page, { fill: (all) => everyState(all, 'en') });
  const gaps: number[] = [];
  for (const n of [1, 2, 3, 4, 5, 6]) {
    await page.goto(`/transcription/${recordingId(n)}`);
    const shown = page.locator('header [data-state]');
    await expect(shown).toBeVisible();
    gaps.push(await shown.evaluate((node) => {
      const middle = (box: DOMRect) => box.top + box.height / 2;
      return Math.abs(middle(node.getBoundingClientRect()) - middle(node.closest('header')!.querySelector('h2 + div > span')!.getBoundingClientRect()));
    }));
  }
  expect(Math.max(...gaps), gaps.join(' ')).toBeLessThanOrEqual(1);
});

test.describe('motion', () => {
  test.use({ reducedMotion: 'no-preference' });
  test('a state that changes in place moves nothing', async ({ page }) => {
    const { service, s } = await setupRecordings(page, { fill: (all) => (all.add(1, { status: 'queued', minutesAgo: 0 }), all.add(2), all.add(3)) });
    await page.goto('/transcription');
    await expect(state(page, 'lecture-1')).toHaveText(s.state.waiting);
    await page.waitForTimeout(500);
    const tops = () => page.locator('[data-recording-link]').evaluateAll((links) => links.map((one) => Math.round(one.getBoundingClientRect().top)));
    const before = await tops();
    service.step(service.list[0], 'processing');
    await expect(state(page, 'lecture-1')).toHaveText(s.state.transcribing, { timeout: 15_000 });
    expect(await tops()).toEqual(before);
  });
});
