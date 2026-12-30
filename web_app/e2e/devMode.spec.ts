import { expect, test, type Page } from '@playwright/test';
import assistantEn from '../src/features/assistant/locales/en.json' with { type: 'json' };
import { settingsTexts } from './accountSupport';
import type { ServerQuiz } from '../src/test/quizServer';
import { begin, fillProgress, mockQuizzes, progressTexts, quizTexts, quizUrl, sampleQuiz } from './quizSupport';
import { conversationId, fromMenu, lectureUrl, locales, makeToken, mockApi, mockAssistant, mockCourses, mockLectures, prepare, sampleCitedAnswer, sampleConversations, sampleCourses, sampleLectures, sampleSources, sampleSummary } from './support';

// The app as `npm run dev` serves it. There StrictMode runs every effect twice when something appears, which the
// build does not do. Once that closed every dialog at the moment it opened, and no test on the build saw it.

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 375, height: 667 };
const m = locales.en;
const q = quizTexts.en;
const a = assistantEn.assistant;

async function setup(page: Page) {
  const api = await mockApi(page);
  await prepare(page, { lang: 'en', theme: 'light', token: makeToken('sara') });
  // Counts what the page asks of <dialog>.
  await page.addInitScript(() => {
    const seen = ((window as unknown as { __dialogs: { shown: number; closed: number } }).__dialogs = { shown: 0, closed: 0 });
    const { showModal, close } = HTMLDialogElement.prototype;
    HTMLDialogElement.prototype.showModal = function () {
      seen.shown += 1;
      showModal.call(this);
    };
    HTMLDialogElement.prototype.close = function (value) {
      seen.closed += 1;
      close.call(this, value);
    };
  });
  const courses = mockCourses(api, sampleCourses('en'));
  const course = courses.courses[0];
  const lectures = sampleLectures('en', course.course_id).map((l) => ({ ...l, summary_status: 'READY' as const, summary: sampleSummary('en'), file: { ext: 'docx' as const, body: Buffer.from('x') } }));
  mockLectures(api, courses, lectures);
  const quizzes = Array.from({ length: 12 }, (_, i): ServerQuiz => ({ ...sampleQuiz('en', i + 1), title: `Quiz ${i + 1}`, lecture_id: lectures[0].lecture_id, course_id: course.course_id }));
  Object.assign(quizzes[11], { source: 'FILE', course_id: null, lecture_id: null }); // two kinds: there is something to filter
  const control = mockQuizzes(api, quizzes);
  const conversations = sampleConversations('en');
  Object.assign(conversations[0].messages[1], { content: sampleCitedAnswer('en'), sources: sampleSources('en') });
  mockAssistant(api, conversations);
  return { api, control, course, lecture: lectures[0], lectures, quiz: quizzes[0], conversation: conversations[0], courseUrl: `/courses/${course.course_id}` };
}
type Setup = Awaited<ReturnType<typeof setup>>;
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
const dialog = (page: Page) => page.locator('dialog');
const counts = (page: Page) => page.evaluate(() => ({ ...(window as unknown as { __dialogs: { shown: number; closed: number } }).__dialogs }));

/** Open, and still open a second later. Shown twice: StrictMode did run it again, so this test means something. */
async function staysOpen(page: Page, name: string) {
  await expect(dialog(page), name).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(dialog(page), `${name}, a second later`).toBeVisible();
  await expect(dialog(page)).toHaveCount(1);
  expect(await dialog(page).evaluate((node) => node.matches(':modal'))).toBe(true);
  expect(await counts(page), name).toEqual({ shown: 2, closed: 1 });
}

for (const viewport of [DESKTOP, PHONE]) {
  test(`${viewport.width}px: a dialog stays open, and closes once by X, Escape, a press outside and Back`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const s = await setup(page);
    await page.goto('/courses');
    await page.getByRole('link', { name: s.course.course_name }).first().click();
    const opener = button(page, m.lectures.upload.action).first();
    const ways: Array<[string, () => Promise<unknown>]> = [
      ['X', () => dialog(page).getByRole('button', { name: m.common.close }).click()],
      ['Escape', () => page.keyboard.press('Escape')],
      ['outside', () => page.mouse.click(viewport.width / 2, 8)],
      ['Back', () => page.goBack()],
    ];
    for (const [name, close] of ways) {
      await page.evaluate(() => Object.assign((window as unknown as { __dialogs: object }).__dialogs, { shown: 0, closed: 0 }));
      await opener.click();
      await staysOpen(page, name);
      await close();
      await expect(dialog(page), name).toHaveCount(0);
      await page.waitForTimeout(300);
      await expect(dialog(page), `${name}: not again`).toHaveCount(0);
      expect(await counts(page), `${name}: closed once`).toEqual({ shown: 2, closed: 2 });
      await expect(page, name).toHaveURL(new RegExp(`${s.courseUrl}$`));
      await expect(opener, `${name}: the focus is back`).toBeFocused();
    }
    await page.goBack(); // no step was lost or added
    await expect(page).toHaveURL(/\/courses$/);
    expect(s.api.unhandled).toEqual([]);
  });
}

test('a quiz form closed, opened and closed again while it creates: one message', async ({ page }) => {
  const s = await setup(page);
  s.control.createDelayMs = 2500;
  await page.goto(lectureUrl(s.lecture));
  const opener = button(page, m.lecture.quiz.action);
  await opener.click();
  await button(page, q.create.submit).click();
  await page.keyboard.press('Escape');
  await expect(opener, 'the focus is back').toBeFocused();
  await opener.click();
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  const toasts = page.locator('[data-toast]').filter({ hasText: q.create.started });
  await expect(toasts).toHaveCount(1);
  await page.waitForTimeout(500);
  await expect(toasts).toHaveCount(1);
});

/** A quiz is open, and its answers cannot be saved. */
async function unsaved(page: Page, s: Setup) {
  await page.goto('/quizzes');
  await page.locator('[data-quiz-link]').first().click();
  await begin(page, 'en');
  s.control.down = true;
  await page.locator('.quiz-choice').first().click();
  await expect(page.getByText(q.save.waiting).first()).toBeVisible();
}

/** Every dialog and sheet of the app, except those that need a failed request. */
const openers: Array<{ name: string; only?: typeof PHONE; open: (page: Page, s: Setup) => Promise<unknown> }> = [
  { name: 'add a course', open: async (page) => (await page.goto('/courses'), button(page, m.courses.add).first().click()) },
  { name: 'edit a course', open: async (page, s) => (await page.goto('/courses'), fromMenu(page, 'en', s.course.course_name, m.courses.card.edit)) },
  { name: 'delete a course', open: async (page, s) => (await page.goto('/courses'), fromMenu(page, 'en', s.course.course_name, m.courses.card.delete)) },
  { name: 'upload a lecture', open: async (page, s) => (await page.goto(s.courseUrl), button(page, m.lectures.upload.action).last().click()) },
  { name: 'rename a lecture', open: async (page, s) => (await page.goto(s.courseUrl), fromMenu(page, 'en', s.lecture.lecture_name, m.lectures.rename.action)) },
  { name: 'delete a lecture', open: async (page, s) => (await page.goto(s.courseUrl), fromMenu(page, 'en', s.lecture.lecture_name, m.common.delete)) },
  { name: 'rename a lecture on its page', open: async (page, s) => (await page.goto(lectureUrl(s.lecture)), fromMenu(page, 'en', s.lecture.lecture_name, m.lectures.rename.action)) },
  { name: 'a quiz from a lecture', open: async (page, s) => (await page.goto(lectureUrl(s.lecture)), button(page, m.lecture.quiz.action).click()) },
  { name: 'a quiz from several lectures', open: async (page, s) => (await page.goto(s.courseUrl), button(page, m.course.quiz).click()) },
  { name: 'a new quiz on the quizzes page', open: async (page) => (await page.goto('/quizzes'), button(page, q.create.title).click()) },
  {
    name: 'a quiz on a topic from the progress page',
    open: async (page, s) => {
      const done = fillProgress(s.control, 'en', s.lecture);
      await page.goto('/progress');
      await button(page, progressTexts.en.topics.testLabel.replace('{{topic}}', done[0].quiz.questions[1].topic!)).click();
    },
  },
  { name: 'delete a quiz', open: async (page, s) => (await page.goto('/quizzes'), fromMenu(page, 'en', s.quiz.title, m.common.delete)) },
  {
    name: 'submit a quiz',
    open: async (page, s) => {
      s.control.quiz.attempt(s.quiz, ['right', 'right', 'right', 'right', 'right']);
      await page.goto(quizUrl(s.quiz));
      await begin(page, 'en');
      await button(page, q.take.submit).click();
    },
  },
  { name: 'the list of questions', only: PHONE, open: async (page, s) => (await page.goto(quizUrl(s.quiz)), await begin(page, 'en'), button(page, new RegExp(q.list.title, 'i')).click()) },
  { name: 'leave with an answer not saved', open: async (page, s) => (await unsaved(page, s), page.goBack()) },
  { name: 'log out with an answer not saved', only: DESKTOP, open: async (page, s) => (await unsaved(page, s), button(page, m.auth.logout).first().click()) },
  { name: 'delete a lecture on its page', open: async (page, s) => (await page.goto(lectureUrl(s.lecture)), fromMenu(page, 'en', s.lecture.lecture_name, m.common.delete)) },
  { name: 'the filter by course', only: PHONE, open: async (page) => (await page.goto('/quizzes'), button(page, new RegExp(`^${q.filter.course}`)).click()) },
  { name: 'the conversations', only: PHONE, open: async (page) => (await page.goto('/assistant'), button(page, a.conversations).click()) },
  { name: 'a source of an answer', only: PHONE, open: async (page) => (await page.goto(`/assistant/${conversationId(1)}`), page.locator('[data-answer] section li button').first().click()) },
  { name: 'delete the account', open: async (page) => (await page.goto('/settings'), button(page, settingsTexts.en.delete.open).click()) },
  { name: 'delete a conversation', only: DESKTOP, open: async (page, s) => (await page.goto('/assistant'), button(page, a.delete.label.replace('{{name}}', s.conversation.title)).click()) },
];
for (const viewport of [DESKTOP, PHONE]) {
  for (const { name, only, open } of openers) {
    if (only && only !== viewport) continue;
    test(`${viewport.width}px: ${name}: stays open`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const s = await setup(page);
      await open(page, s);
      await staysOpen(page, name);
    });
  }
}
