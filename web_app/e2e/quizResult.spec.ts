import { expect, test, type Locator, type Page } from '@playwright/test';
import { attemptId, type ServerQuiz } from '../src/test/quizServer';
import { begin, DONT_KNOW, mixedQuiz, mockQuizzes, quizTexts, quizUrl, resultUrl, sampleQuiz } from './quizSupport';
import { makeToken, mockApi, prepare, type Lang } from './support';

// The result of a quiz: all of it, in any browser.

async function setup(page: Page, lang: Lang, quiz: ServerQuiz, answers: string[], submitted = false) {
  const api = await mockApi(page);
  await prepare(page, { lang, theme: 'light', token: makeToken('sara') });
  const state = mockQuizzes(api, [quiz]);
  state.quiz.attempt(quiz, answers, submitted);
  return { api, state, t: quizTexts[lang] };
}
async function submit(page: Page, lang: Lang, quiz: ServerQuiz) {
  const t = quizTexts[lang];
  await page.goto(quizUrl(quiz));
  await begin(page, lang);
  await page.getByRole('button', { name: t.take.submit }).first().click();
  await page.getByRole('button', { name: t.submit.confirm, exact: true }).click();
  await expect(page.getByText(t.result.review)).toBeVisible();
}
const MIXED = ['right', DONT_KNOW, 'wrong', 'right', 'right'];

test('the score, every question in order, and the filters; a reload shows the same', async ({ page }) => {
  const quiz = sampleQuiz('en');
  const { api, t } = await setup(page, 'en', quiz, MIXED);
  await submit(page, 'en', quiz);
  for (const time of ['first', 'after a reload']) {
    await expect(page.getByText('3 of 5 answers are right'), time).toBeVisible();
    await expect(page.getByText(t.result.middle)).toBeVisible();
    const at = await Promise.all(quiz.questions.map(async (q) => (await page.getByText(q.question_text).boundingBox())!.y));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    await page.getByRole('radio', { name: "I don't know (1)" }).check({ force: true });
    await expect(page.getByText(quiz.questions[1].question_text)).toBeVisible();
    await expect(page.getByText(quiz.questions[2].question_text)).toHaveCount(0);
    await page.getByRole('radio', { name: 'Wrong (1)' }).check({ force: true });
    await expect(page.getByText(quiz.questions[2].question_text)).toBeVisible();
    await expect(page.getByText(quiz.questions[1].question_text)).toHaveCount(0);
    if (time === 'first') await page.reload();
  }
  expect(api.unhandled).toEqual([]);
});

test('opened on another device: everything, and a question that was never answered says so', async ({ page }) => {
  const quiz = sampleQuiz('ar');
  const { api, t } = await setup(page, 'ar', quiz, ['right', 'right', 'wrong', DONT_KNOW], true);
  await page.goto(resultUrl(quiz, attemptId(1)));
  await expect(page.getByText(t.result.review)).toBeVisible();
  for (const question of quiz.questions) await expect(page.getByText(question.explanation)).toBeVisible();
  await page.getByRole('radio', { name: t.result.filterUnanswered.replace('{{count}}', '1') }).check({ force: true });
  await expect(page.getByText(quiz.questions[4].question_text)).toBeVisible();
  await expect(page.getByText(t.result.wrong, { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: t.result.again })).toBeVisible();
  expect(api.unhandled).toEqual([]);
});

test('"Take it again" starts a new, empty attempt', async ({ page }) => {
  const quiz = sampleQuiz('ar');
  const { state, t } = await setup(page, 'ar', quiz, MIXED);
  await submit(page, 'ar', quiz);
  await page.getByRole('button', { name: t.result.again }).click();
  await expect(page.getByRole('radiogroup')).toBeVisible();
  await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);
  expect(state.quiz.state.attempts.map((attempt) => attempt.status)).toEqual(['SUBMITTED', 'IN_PROGRESS']);
});

test('while the result loads, the place of the score is round', async ({ page }) => {
  const quiz = sampleQuiz('ar');
  const { state } = await setup(page, 'ar', quiz, MIXED, true);
  await page.route('**/api/quiz/attempts/*/result/', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.fallback();
  });
  await page.goto(resultUrl(quiz, attemptId(1)));
  const place = page.locator('[aria-busy="true"] .size-32');
  const [radius, width] = await place.evaluate((node) => [parseFloat(getComputedStyle(node).borderTopLeftRadius), node.clientWidth]);
  expect(radius).toBeGreaterThanOrEqual(width / 2);
  expect(state.quiz.state.submits).toHaveLength(1);
});

test('submitted on another device while it is open here: the notice is there before the score, which then does not move', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  const quiz = sampleQuiz('ar');
  const { t } = await setup(page, 'ar', quiz, MIXED, true);
  await page.route('**/api/quiz/attempts/*/result/', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.fallback();
  });
  await page.addInitScript(([id, attempt]) => localStorage.setItem(`moein.quiz.unsaved.id-sara.${attempt}`, JSON.stringify({ quizId: id, answers: { q: 'x' } })), [quiz.quiz_id, attemptId(1)] as const);
  await page.goto(quizUrl(quiz));
  const loading = page.locator('[aria-busy="true"]').filter({ has: page.locator('.size-32') });
  await expect(page.getByText(t.result.elsewhere)).toBeVisible({ timeout: 3000 });
  const before = (await loading.boundingBox())!;
  const score = page.getByRole('region', { name: /60%/ });
  await expect(score).toBeVisible();
  expect((await score.boundingBox())!.y).toBeCloseTo(before.y, 0);
});

test('everything right: the way back is the main button; a long answer is whole, and signs read left to right', async ({ page }) => {
  const quiz = mixedQuiz();
  const { t } = await setup(page, 'ar', quiz, Array(7).fill('right'));
  await submit(page, 'ar', quiz);
  const colour = (at: Locator) => at.evaluate((node) => getComputedStyle(node).backgroundColor);
  const [back, again] = [page.getByRole('link', { name: t.backToLecture }), page.getByRole('button', { name: t.result.again })];
  expect(await colour(back)).not.toBe(await colour(again));
  expect((await back.boundingBox())!.x).toBeGreaterThan((await again.boundingBox())!.x); // first, from the right
  await expect(page.getByText(quiz.questions[0].options[0])).toBeVisible();
  const order = await page.getByText('بهذا الترتيب').evaluate((node) => {
    const sign = [...node.querySelectorAll('bdi')].find((part) => part.textContent!.includes('>='))!.firstChild!;
    const at = sign.textContent!.indexOf('>=');
    return [0, 1].map((i) => {
      const range = document.createRange();
      range.setStart(sign, at + i);
      range.setEnd(sign, at + i + 1);
      return range.getBoundingClientRect().left;
    });
  });
  expect(order[0]).toBeLessThan(order[1]);
});

for (const lang of ['ar', 'en'] as const) {
  test(`${lang}, 320px: long and code answers stay inside the page`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    const quiz = mixedQuiz();
    await setup(page, lang, quiz, ['right', 'wrong', 'wrong', DONT_KNOW, 'right', 'right', 'right']);
    await submit(page, lang, quiz);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
}
