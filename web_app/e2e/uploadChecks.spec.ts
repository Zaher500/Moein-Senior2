import { expect, test, type Page, type Route } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import ar from '../src/features/assistant/locales/ar.json' with { type: 'json' };
import en from '../src/features/assistant/locales/en.json' with { type: 'json' };
import { quizId } from '../src/test/quizServer';
import { mockQuizzes, quizTexts } from './quizSupport';
import { conversationId, locales, makeToken, mockApi, mockAssistant, mockCourses, mockLectures, prepare, sampleConversations, sampleCourses, sampleLectures, type Lang, type MockLecture } from './support';

// The gateway checks an uploaded file, for viruses too when that is on: all of it is sent, and the answer comes up to
// minutes later. Only a real server can take a file and wait (an intercepted request never leaves the browser).

const PDF = { name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\n%test') };
const refusal = (reason: string) => ({ error: `The server says ${reason}`, reason });

async function gateway() {
  let arrived: ((answer: (status: number, body: unknown) => void) => void) | null = null;
  const waiting: Array<(status: number, body: unknown) => void> = [];
  const server = createServer((request, response) => {
    request.resume().on('end', () => {
      const answer = (status: number, body: unknown) => void response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
      if (arrived) arrived(answer);
      else waiting.push(answer);
      arrived = null;
    });
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  return {
    to: (route: Route) => route.continue({ url }),
    /** The next upload has arrived in full; the answer is given later. */
    next: () => new Promise<(status: number, body: unknown) => void>((resolve) => (waiting.length ? resolve(waiting.shift()!) : (arrived = resolve))),
    close: () => server.close(),
  };
}
async function setup(page: Page, lang: Lang, width: number) {
  await page.setViewportSize({ width, height: 800 });
  const api = await mockApi(page);
  await prepare(page, { lang, theme: 'light', token: makeToken('sara') });
  return { api, server: await gateway(), m: locales[lang], t: { ar: ar.assistant, en: en.assistant }[lang], q: quizTexts[lang] };
}
const named = (text: string, name: string) => text.replace('{{name}}', name);
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

for (const lang of ['ar', 'en'] as const) {
  for (const width of [1440, 375]) {
    test(`${lang}, ${width}px, a lecture: says it is being checked; too slow keeps the file, a refusal asks for another`, async ({ page }) => {
      const { api, server, m } = await setup(page, lang, width);
      const courses = mockCourses(api, sampleCourses(lang));
      const course = courses.courses[0];
      const state = mockLectures(api, courses, sampleLectures(lang, course.course_id));
      await page.route('**/lectures/upload/', server.to);
      await page.goto(`/courses/${course.course_id}`);
      await button(page, m.lectures.upload.action).filter({ visible: true }).first().click();
      const dialog = page.getByRole('dialog');
      const input = dialog.locator('input[type=file]');
      await input.setInputFiles(PDF);
      await button(page, m.lectures.upload.submit).click();
      let answer = await server.next();
      await expect(dialog.getByText(m.lectures.upload.saving)).toBeVisible();
      const height = (await dialog.boundingBox())!.height;
      await expect(dialog.getByText(m.lectures.upload.slow)).toBeVisible({ timeout: 6000 });
      expect((await dialog.boundingBox())!.height).toBe(height); // its room was there
      await expect(dialog.getByText(/%/)).toHaveCount(0);
      await expect(page.locator('[data-toast]')).toHaveCount(0);
      answer(504, refusal('ANTIVIRUS_TIMEOUT'));
      await expect(dialog.getByText(m.errors.fileScanSlow)).toBeVisible();
      await expect(dialog.getByText(PDF.name)).toBeVisible();
      await button(page, m.common.retry).click();
      answer = await server.next();
      await expect(dialog.getByText(m.errors.fileScanSlow)).toHaveCount(0);
      answer(422, refusal('MALICIOUS_FILE'));
      await expect(dialog.getByText(m.errors.fileUnsafe)).toBeVisible();
      await expect(dialog.getByText(PDF.name)).toHaveCount(0);
      await expect(dialog.getByText(/server says|MALICIOUS/)).toHaveCount(0);
      expect(await fits(page)).toBe(true);
      await input.setInputFiles({ ...PDF, name: 'Another.pdf' });
      await expect(dialog.getByText(m.errors.fileUnsafe)).toHaveCount(0);
      await button(page, m.lectures.upload.submit).click();
      answer = await server.next();
      const lecture: MockLecture = { lecture_id: '30000000-0000-4000-8000-000000000950', course_id: course.course_id, lecture_name: 'Another', summary_status: 'PROCESSING', created_at: new Date().toISOString() };
      state.lectures.push(lecture);
      answer(201, { message: 'Lecture uploaded successfully', lecture });
      await expect(dialog).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Another', exact: true })).toBeVisible();
      server.close();
    });

    test(`${lang}, ${width}px, a file in the chat: the same`, async ({ page }) => {
      const { api, server, t } = await setup(page, lang, width);
      const state = mockAssistant(api, sampleConversations(lang));
      state.onUpload = async (route) => (await server.to(route), true);
      await page.goto(`/assistant/${conversationId(1)}`);
      await page.getByTestId('file-picker').setInputFiles(PDF);
      const box = page.locator('[data-composer] textarea');
      await box.fill('Explain');
      await page.locator('[data-composer] [type=submit]').click();
      let answer = await server.next();
      await expect(page.getByText(t.waiting.scanning)).toBeVisible();
      await expect(page.getByTestId('elapsed')).toHaveCount(0); // no "100%"
      answer(503, refusal('ANTIVIRUS_UNAVAILABLE'));
      const says = (key: 'scanOff' | 'content') => page.getByRole('status').filter({ hasText: t.files.failed[key].split('{{name}}')[0].replace(/[«“]$/, '') }).filter({ hasText: PDF.name }).first();
      await expect(says('scanOff')).toBeVisible();
      await button(page, t.files.retry).click();
      answer = await server.next();
      answer(415, refusal('INVALID_FILE_TYPE'));
      await expect(says('content')).toBeVisible();
      await expect(button(page, t.files.retry)).toHaveCount(0);
      expect(await fits(page)).toBe(true);
      await button(page, t.problem.edit).click();
      await expect(box).toHaveValue('Explain');
      await expect(page.locator('[data-composer] li')).toHaveCount(0); // it is not sent again
      expect(state.sent).toEqual([]);
      expect(state.uploads).toHaveLength(2);
      server.close();
    });

    test(`${lang}, ${width}px, a quiz from a file: the same`, async ({ page }) => {
      const { api, server, q } = await setup(page, lang, width);
      mockCourses(api, sampleCourses(lang));
      const control = mockQuizzes(api, []);
      await page.route('**/generate/file/', server.to);
      await page.goto('/quizzes');
      await button(page, q.page.first).click();
      await page.getByRole('button', { name: new RegExp(`^${q.new.fileSource}`) }).click();
      const dialog = page.getByRole('dialog');
      await dialog.locator('input[type=file]').setInputFiles(PDF);
      await button(page, q.create.submit).click();
      let answer = await server.next();
      await expect(dialog.getByText(q.create.checking)).toBeVisible();
      answer(504, refusal('ANTIVIRUS_TIMEOUT'));
      await expect(dialog.getByText(q.problems.scanSlow)).toBeVisible();
      await expect(dialog.getByText(PDF.name)).toBeVisible();
      await button(page, locales[lang].common.retry).click();
      answer = await server.next();
      answer(415, refusal('INVALID_FILE_TYPE'));
      await expect(dialog.getByText(q.problems.content)).toContainText(q.create.anotherFile);
      await expect(dialog.getByText(PDF.name)).toHaveCount(0);
      expect(control.quiz.state.created).toEqual([]);
      expect(page.url()).not.toContain(quizId(501));
      server.close();
    });
  }
}

test('en: a lecture window closed while its file is checked: the message says so, then why it was refused', async ({ page }) => {
  const { api, server, m } = await setup(page, 'en', 1440);
  const courses = mockCourses(api, sampleCourses('en'));
  mockLectures(api, courses, []);
  await page.route('**/lectures/upload/', server.to);
  await page.goto(`/courses/${courses.courses[0].course_id}`);
  await button(page, m.lectures.upload.action).filter({ visible: true }).first().click();
  await page.getByRole('dialog').locator('input[type=file]').setInputFiles(PDF);
  await button(page, m.lectures.upload.submit).click();
  const answer = await server.next();
  await expect(page.getByText(m.lectures.upload.saving)).toBeVisible();
  await page.keyboard.press('Escape');
  const toast = page.locator('[data-toast]');
  await expect(toast).toContainText(named(m.lectures.upload.checking, 'notes'));
  answer(422, refusal('SUSPICIOUS_FILE'));
  await expect(toast).toContainText(`${named(m.lectures.upload.failed, 'notes')} ${m.errors.fileUnsafe}`);
  await toast.getByRole('button', { name: m.lectures.upload.show }).click();
  await expect(page.getByRole('dialog').getByText(m.errors.fileUnsafe)).toBeVisible();
  server.close();
});
