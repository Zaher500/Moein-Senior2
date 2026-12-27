import { expect, test, type Locator, type Page } from '@playwright/test';
import { quizId, type ServerQuiz } from '../src/test/quizServer';
import { fillProgress, mockQuizzes, progressTexts, quizTexts, quizUrl, sampleQuiz } from './quizSupport';
import { fulfillJson, lectureUrl, locales, makeToken, mockApi, mockCourses, mockLectures, prepare, sampleCourses, sampleLectures, sampleSummary, type Lang, type MockLecture } from './support';

// Creating a quiz costs money: whatever happens, one press makes one quiz. Then waiting for it, anywhere in the app.

const MINUTE = 60_000;
const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE).toISOString();
const file = (ext: string) => ({ ext, body: Buffer.from('x') }) as MockLecture['file'];

async function setup(page: Page, lang: Lang, { lectures = 5, quizzes = [] as ServerQuiz[], third = 'pptx' } = {}) {
  const api = await mockApi(page);
  await prepare(page, { lang, theme: 'light', token: makeToken('sara') });
  const courses = mockCourses(api, sampleCourses(lang));
  const course = courses.courses[0];
  const samples = sampleLectures(lang, course.course_id);
  const all = Array.from({ length: lectures }, (_, i): MockLecture => ({
    ...samples[i % 5],
    lecture_id: `30000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
    lecture_name: i < 5 ? samples[i].lecture_name : `${samples[i % 5].lecture_name} ${i + 1}`,
    summary_status: 'READY',
    file: file(i === 2 ? third : 'docx'),
    summary: sampleSummary(lang),
  }));
  mockLectures(api, courses, all);
  const control = mockQuizzes(api, quizzes);
  const { state } = control.quiz;
  return { api, control, state, server: control.quiz, course, lectures: all, courseUrl: `/courses/${course.course_id}`, t: quizTexts[lang], m: locales[lang] };
}
type Setup = Awaited<ReturnType<typeof setup>>;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const form = (page: Page) => page.getByRole('dialog');
const newQuiz = (n = 1) => new RegExp(`/quizzes/${quizId(500 + n)}$`);
/** This browser is waiting for `quiz`, asked for `minutes` ago. */
const waitFor = (page: Page, quiz: ServerQuiz, minutes: number) =>
  page.addInitScript(([id, at]) => {
    if (sessionStorage.getItem('e2e.waiting')) return;
    sessionStorage.setItem('e2e.waiting', '1');
    localStorage.setItem('moein.quiz.waiting.id-sara', JSON.stringify([{ id, kind: 'lecture', at }]));
  }, [quiz.quiz_id, Date.now() - minutes * MINUTE] as const);
const lookAgain = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
async function openForm(page: Page, s: Setup) {
  await page.goto(lectureUrl(s.lectures[0]));
  await button(page, s.m.lecture.quiz.action).click();
  await expect(form(page)).toBeVisible();
}

for (const lang of ['ar', 'en'] as const) {
  for (const viewport of [{ width: 1530, height: 650 }, { width: 375, height: 667 }, { width: 320, height: 568 }]) {
    test(`${lang}, ${viewport.width}px: from the lecture to a ready quiz, with one press`, async ({ page }) => {
      await page.clock.install();
      await page.setViewportSize(viewport);
      const s = await setup(page, lang);
      await openForm(page, s);
      // The main button is in the window, without scrolling.
      const place = async () => (await button(page, s.t.create.submit).boundingBox())!;
      await expect.poll(async () => { const { y, height } = await place(); return y + height; }).toBeLessThanOrEqual(viewport.height);
      const box = await place();
      expect(box.height).toBeGreaterThanOrEqual(44);
      for (const label of await form(page).locator('label:has(input[type=radio])').all()) expect((await label.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await button(page, s.t.create.submit).click();
      await expect(page).toHaveURL(newQuiz());
      await expect(page.getByText(s.t.preparing.queued)).toBeVisible();
      await expect(page.getByText(s.t.preparing.leave)).toBeVisible();
      expect(s.state.created).toEqual([['existing', { lecture_id: s.lectures[0].lecture_id, course_id: s.course.course_id, num_questions: 10, question_mode: 'mixed', title: s.lectures[0].lecture_name }]]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      s.server.finish(quizId(501), sampleQuiz(lang));
      await page.clock.fastForward(9000);
      await expect(button(page, s.t.start.start)).toBeVisible();
      expect(s.state.attempts).toHaveLength(0); // nothing starts by itself
      await expect(page.locator('[data-toast]')).toHaveCount(0);
      await button(page, s.t.start.start).click();
      await expect(page.getByRole('radiogroup')).toBeVisible();
      expect(s.state.attempts).toHaveLength(1);
      expect(s.api.unhandled).toEqual([]);
    });
  }
}

test('a double click, and Enter pressed again and again: one quiz', async ({ page }) => {
  const s = await setup(page, 'ar');
  s.control.createDelayMs = 500;
  await openForm(page, s);
  await button(page, s.t.create.submit).dblclick();
  for (let i = 0; i < 3; i++) await page.keyboard.press('Enter');
  await expect(page).toHaveURL(newQuiz());
  expect(s.state.created).toHaveLength(1);
});

test('keyboard only: the arrows choose, Enter creates; nothing moves between the lecture and a topic', async ({ page }) => {
  const s = await setup(page, 'en');
  await openForm(page, s);
  const places = () => form(page).evaluate((node) => [node, ...node.querySelectorAll('label, button[type=submit]')].filter((n) => !n.matches('.sr-only, [for]')).map((n) => Math.round(n.getBoundingClientRect().top)));
  const before = await places();
  const whole = form(page).getByRole('radio', { name: s.t.create.whole });
  await whole.focus();
  await page.keyboard.press('ArrowRight');
  await expect(form(page).getByRole('radio', { name: s.t.create.topic })).toBeFocused();
  expect(await places()).toEqual(before);
  await page.keyboard.press('Enter'); // without a topic
  await expect(form(page).getByText(s.t.create.topicMissing)).toBeVisible();
  expect(await places()).toEqual(before);
  await expect(form(page).getByRole('textbox')).toBeFocused();
  await page.keyboard.type('  Joins   and keys ');
  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowRight'); // 15 questions
  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowRight'); // multiple choice
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(newQuiz());
  expect(s.state.created[0]).toEqual(['scope', expect.objectContaining({ scope: 'Joins and keys', num_questions: 15, question_mode: 'mcq', title: `Joins and keys - ${s.lectures[0].lecture_name}` })]);
});

test('several lectures: the chosen ones are sent, and never fewer questions than lectures', async ({ page }) => {
  const s = await setup(page, 'en', { lectures: 8, third: 'doc' });
  await page.goto(s.courseUrl);
  await button(page, s.m.course.quiz).click();
  // Seven can be used; the old Word file says why it can't.
  await expect(form(page).getByText('7 of 7 selected')).toBeVisible();
  await expect(form(page).getByRole('checkbox', { name: s.lectures[2].lecture_name, exact: true })).toBeDisabled();
  await expect(form(page).getByText(s.t.create.reasons.oldWord)).toBeVisible();
  await expect(form(page).getByRole('radio', { name: '5', exact: true })).toBeDisabled();
  await button(page, s.t.create.none).click();
  await button(page, s.t.create.submit).click();
  await expect(form(page).getByText(s.t.create.lecturesMissing)).toBeVisible();
  expect(s.state.created).toEqual([]);
  await form(page).getByRole('checkbox', { name: s.lectures[0].lecture_name, exact: true }).check();
  await form(page).getByRole('checkbox', { name: s.lectures[1].lecture_name, exact: true }).check();
  await form(page).getByRole('radio', { name: '5', exact: true }).check({ force: true });
  await button(page, s.t.create.submit).click();
  await expect(page).toHaveURL(newQuiz());
  expect(s.state.created).toEqual([
    ['exam', { course_id: s.course.course_id, selection_mode: 'selected', lecture_ids: s.lectures.slice(0, 2).map((l) => l.lecture_id), num_questions: 5, question_mode: 'mixed', title: s.course.course_name }],
  ]);
  // It has no lecture page: until it is finished it is found on its course's page.
  await page.goto(s.courseUrl);
  await expect(page.getByRole('region', { name: s.m.quizzesOf.courseTitle }).getByRole('link')).toHaveAttribute('href', quizUrl({ quiz_id: quizId(501) } as ServerQuiz));
});

test('more than ten lectures: none is chosen for the student, and the eleventh cannot be', async ({ page }) => {
  const s = await setup(page, 'en', { lectures: 13, third: 'doc' });
  await page.goto(s.courseUrl);
  await button(page, s.m.course.quiz).click();
  await expect(form(page).getByText('0 of 12 selected')).toBeVisible();
  await expect(button(page, s.t.create.all)).toHaveCount(0);
  const boxes = form(page).locator('input[type=checkbox]:not(:disabled)');
  for (let i = 0; i < 10; i++) await boxes.nth(i).check();
  await expect(form(page).getByText('10 selected, the most possible.')).toBeVisible();
  await expect(boxes).toHaveCount(10);
});

test('an old Word file: no quiz button, one short reason', async ({ page }) => {
  const s = await setup(page, 'ar', { third: 'doc' });
  await page.goto(lectureUrl(s.lectures[2]));
  await expect(page.getByText(s.m.lecture.quiz.oldWord)).toBeVisible();
  await expect(button(page, s.m.lecture.quiz.action)).toHaveCount(0);
});

for (const lang of ['ar', 'en'] as const) {
  for (const width of [1440, 375]) {
    test(`${lang}, ${width}px: a PowerPoint lecture: all of it, one topic, and with other lectures`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      const s = await setup(page, lang);
      const slides = s.lectures[2];
      const open = async () => {
        await page.goto(lectureUrl(slides));
        await button(page, s.m.lecture.quiz.action).click();
      };
      await open();
      await button(page, s.t.create.submit).click();
      await expect(page).toHaveURL(newQuiz(1));
      await open();
      await form(page).getByText(s.t.create.topic, { exact: true }).click();
      await form(page).getByRole('textbox').fill('Joins');
      await button(page, s.t.create.submit).click();
      await expect(page).toHaveURL(newQuiz(2));
      await page.goto(s.courseUrl);
      await button(page, s.m.course.quiz).click();
      await expect(form(page).getByRole('checkbox', { name: slides.lecture_name, exact: true })).toBeChecked();
      await button(page, s.t.create.submit).click();
      await expect(page).toHaveURL(newQuiz(3));
      expect(s.state.created).toEqual([
        ['existing', expect.objectContaining({ lecture_id: slides.lecture_id })],
        ['scope', expect.objectContaining({ lecture_id: slides.lecture_id, scope: 'Joins' })],
        ['exam', expect.objectContaining({ lecture_ids: s.lectures.map((l) => l.lecture_id) })],
      ]);
    });
  }
}

test('the answer to the creation is lost: a lecture opens the quiz that was made', async ({ page }) => {
  const s = await setup(page, 'ar');
  s.control.loseCreate = 'arrived';
  await openForm(page, s);
  await button(page, s.t.create.submit).click();
  await expect(page).toHaveURL(newQuiz());
  expect(s.state.created).toHaveLength(1);
});

test('the same with several lectures: that quiz is opened too', async ({ page }) => {
  const s = await setup(page, 'ar');
  s.control.loseCreate = 'arrived';
  await page.goto(s.courseUrl);
  await button(page, s.m.course.quiz).click();
  await button(page, s.t.create.submit).click();
  await expect(page).toHaveURL(newQuiz());
  expect(s.state.created).toHaveLength(1);
});

test('closed while it is being created, and opened again: the same one goes on', async ({ page }) => {
  const s = await setup(page, 'en');
  s.control.createDelayMs = 2500;
  await openForm(page, s);
  await button(page, s.t.create.submit).click();
  await page.keyboard.press('Escape');
  await expect(form(page)).toHaveCount(0);
  await button(page, s.m.lecture.quiz.action).click();
  await expect(button(page, s.t.create.submit)).toBeDisabled();
  await expect(page).toHaveURL(newQuiz());
  // And closed for good: a message says that it is being prepared.
  await page.goto(lectureUrl(s.lectures[1]));
  await button(page, s.m.lecture.quiz.action).click();
  await button(page, s.t.create.submit).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-toast]')).toContainText(s.t.create.started);
  await expect(page.getByRole('region', { name: s.m.quizzesOf.title })).toContainText(s.m.quizzesOf.preparing);
  expect(s.state.created).toHaveLength(2);
});

for (const width of [1440, 375]) {
  test(`${width}px: closed, opened and closed again while it is being created: one message`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const s = await setup(page, 'ar');
    s.control.createDelayMs = 2500;
    await openForm(page, s);
    await button(page, s.t.create.submit).click();
    for (let i = 0; i < 2; i++) {
      await page.keyboard.press('Escape');
      await expect(form(page)).toHaveCount(0);
      await button(page, s.m.lecture.quiz.action).click();
      await expect(form(page)).toBeVisible();
    }
    await page.keyboard.press('Escape');
    const toasts = page.locator('[data-toast]').filter({ hasText: s.t.create.started });
    await expect(toasts).toHaveCount(1);
    await page.waitForTimeout(500);
    await expect(toasts).toHaveCount(1);
    expect(s.state.created).toHaveLength(1);
  });
}

test('closing the form gives the focus back to the button that opened it', async ({ page }) => {
  const s = await setup(page, 'en', { quizzes: [] });
  fillProgress(s.control, 'en', s.lectures[0]);
  const places: Array<[path: string, opener: Locator]> = [
    [lectureUrl(s.lectures[0]), button(page, s.m.lecture.quiz.action)],
    [s.courseUrl, button(page, s.m.course.quiz)],
    ['/quizzes', button(page, s.t.create.title)],
    ['/progress', page.getByText(progressTexts.en.topics.test, { exact: true }).first().locator('xpath=ancestor-or-self::button')],
  ];
  for (const [path, opener] of places) {
    await page.goto(path);
    for (const how of ['click', 'Enter', 'click']) {
      await (how === 'click' ? opener.click() : opener.press('Enter'));
      await expect(form(page), path).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(form(page)).toHaveCount(0);
      await expect(opener, `${path}, ${how}`).toBeFocused();
    }
  }
});

const base = (lang: Lang): ServerQuiz => ({ ...sampleQuiz(lang), questions: [], num_questions: 10 });

test('longer than usual after 3 minutes, and after 10 the old one goes before a new one is made', async ({ page }) => {
  const slow = { ...base('ar'), status: 'PENDING' as const, created_at: ago(4) };
  const s = await setup(page, 'ar', { quizzes: [slow] });
  await page.clock.install();
  await waitFor(page, slow, 4);
  await page.goto(quizUrl(slow));
  await expect(page.getByText(s.t.preparing.long)).toBeVisible();
  await expect(button(page, s.t.preparing.again)).toHaveCount(0);
  await page.clock.fastForward(6.5 * MINUTE);
  await expect(page.getByText(s.t.preparing.late)).toBeVisible();
  // The choices are not known here (another visit): the form asks, with what is known filled in.
  await button(page, s.t.preparing.again).click();
  await expect(form(page).getByRole('radio', { name: '10' })).toBeChecked();
  await button(page, s.t.create.submit).dblclick();
  await expect(page).toHaveURL(newQuiz());
  expect([s.state.deleted, s.state.created.length]).toEqual([[slow.quiz_id], 1]);
  // Now they are known: one press is enough.
  s.server.finish(quizId(501), null);
  await page.clock.fastForward(21_000); // the page's clock is ahead of the server's: it looks less often
  await expect(page.getByText(s.t.problems.generation)).toBeVisible();
  await button(page, s.m.common.retry).dblclick();
  await expect(page).toHaveURL(newQuiz(2));
  expect(s.state.created).toHaveLength(2);
  expect(s.state.quizzes.map((quiz) => quiz.quiz_id)).toEqual([quizId(502)]);
});

test('while the server writes it is never offered again, and pressing just then deletes nothing', async ({ page }) => {
  const slow: ServerQuiz = { ...base('ar'), status: 'PROCESSING', created_at: ago(200) };
  const s = await setup(page, 'ar', { quizzes: [slow] });
  const stored = s.state.quizzes[0];
  const again = button(page, s.t.preparing.again);
  await page.goto(quizUrl(slow));
  await expect(page.getByText(s.t.preparing.long)).toBeVisible();
  await expect(again).toHaveCount(0);
  // Waiting for its turn, and its turn comes just before the press (through the form: the choices are not known here).
  stored.status = 'PENDING';
  await page.reload();
  await again.click();
  stored.status = 'PROCESSING';
  await button(page, s.t.create.submit).click();
  await expect(page).toHaveURL(quizUrl(slow));
  await expect(page.getByText(s.t.preparing.long)).toBeVisible();
  await expect(again).toHaveCount(0);
  expect([s.state.deleted, s.state.created]).toEqual([[], []]);
});

for (const lang of ['ar', 'en'] as const) {
  test(`${lang}: fewer questions than asked for: every page has the real number, the start page says why`, async ({ page }) => {
    const quiz = { ...sampleQuiz(lang), num_questions: 10, created_at: ago(5) };
    const s = await setup(page, lang, { quizzes: [quiz] });
    const why = page.getByText(s.t.start.fewer.replace('{{asked}}', '10'));
    await page.goto(quizUrl(quiz));
    await expect(why).toBeVisible();
    await button(page, s.t.start.start).click();
    await expect(page.getByText(s.t.take.position.replace('{{number}}', '1').replace('{{total}}', '5')).first()).toBeVisible();
    await expect(why).toHaveCount(0);
    s.server.attempt(quiz, ['right', 'right', 'right', 'right', 'wrong'], true);
    await page.goto('/quizzes');
    await expect(page.getByRole('main').getByRole('link').first()).toBeVisible();
    await expect(page.getByRole('main')).not.toContainText('10');
  });
}

test('a topic that is not in the lecture: says so in plain words, and the topic can be changed', async ({ page }) => {
  await page.clock.install();
  const s = await setup(page, 'en');
  await openForm(page, s);
  await form(page).getByText(s.t.create.topic, { exact: true }).click();
  await expect(form(page).getByRole('textbox')).toBeFocused();
  await page.keyboard.type('Cooking');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(newQuiz());
  s.server.finish(quizId(501), null);
  await page.clock.fastForward(9000);
  await expect(page.getByRole('heading', { name: s.t.failed.topicTitle })).toBeVisible();
  await expect(page.getByText(/LLM|schema/)).toHaveCount(0);
  await button(page, s.t.failed.changeTopic).click();
  await expect(form(page).getByRole('textbox')).toHaveValue('Cooking');
  await form(page).getByRole('textbox').fill('Stakeholders');
  await button(page, s.t.create.submit).click();
  await expect(page).toHaveURL(newQuiz(2));
  expect(s.state.deleted).toEqual([quizId(501)]);
  // Back does not open the form again.
  await page.goBack();
  await expect(page.getByRole('heading', { name: s.lectures[0].lecture_name })).toBeVisible();
  await expect(form(page)).toHaveCount(0);
});

test('ready while the student is elsewhere: one message, also after logging out and in again', async ({ page }) => {
  const quiz = { ...base('ar'), status: 'PENDING' as const, created_at: ago(1) };
  const s = await setup(page, 'ar', { quizzes: [quiz] });
  await waitFor(page, quiz, 1);
  await page.goto('/settings');
  await page.locator('main').getByRole('button', { name: s.m.auth.logout }).click();
  await expect(page).toHaveURL(/login/);
  await page.getByLabel(s.m.auth.login.username).fill('sara');
  await page.getByLabel(s.m.auth.login.password, { exact: true }).fill('secret1');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-shell]')).toBeVisible();
  s.server.finish(quiz.quiz_id, sampleQuiz('ar'));
  await expect.poll(async () => { await lookAgain(page); return page.locator('[data-toast]').count(); }).toBe(1);
  await lookAgain(page);
  await page.waitForTimeout(500);
  await expect(page.locator('[data-toast]')).toHaveCount(1);
  await button(page, s.t.watch.open).click();
  await expect(page).toHaveURL(quizUrl(quiz));
  await expect(button(page, s.t.start.start)).toBeVisible();
});

test('the lecture page never waits for its quizzes, nothing being read moves, and an error is no error', async ({ page }) => {
  const s = await setup(page, 'ar', { quizzes: [{ ...sampleQuiz('ar'), created_at: ago(60) }] });
  let answer = () => {};
  const own = s.server;
  s.api.on('GET /api/quiz/mine/', async (route) => {
    await new Promise<void>((resolve) => (answer = resolve));
    return fulfillJson(route, 200, own.handle('GET', route.request().url())!.body);
  });
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto(lectureUrl(s.lectures[0]));
  const summary = page.getByRole('heading', { name: s.m.lecture.summary.title });
  await expect(page.getByRole('table')).toBeVisible();
  await page.waitForTimeout(300);
  const y = (await summary.boundingBox())!.y;
  answer();
  const section = page.getByRole('region', { name: s.m.quizzesOf.title });
  await expect(section).toContainText(s.m.quizzesOf.new);
  expect((await summary.boundingBox())!.y).toBe(y);
  s.api.on('GET /api/quiz/mine/', (route) => fulfillJson(route, 500, { error: 'x' }));
  await page.reload();
  await expect(page.getByRole('table')).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(section).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});
