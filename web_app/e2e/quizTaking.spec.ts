import { expect, test, type Locator, type Page } from '@playwright/test';
import { createQuizServer, type ServerQuiz } from '../src/test/quizServer';
import { begin, DONT_KNOW, mixedQuiz, mockQuizzes, quizTexts, quizUrl, sampleQuiz } from './quizSupport';
import { locales, makeToken, mockApi, prepare, type Lang } from './support';

// Taking a quiz in the built app, against a Quiz service that keeps the answers like the real one.

async function setup(page: Page, lang: Lang, quiz: ServerQuiz = sampleQuiz(lang), server = createQuizServer([quiz])) {
  const api = await mockApi(page);
  await prepare(page, { lang, theme: 'light', token: makeToken('sara') });
  const state = mockQuizzes(api, [quiz], server);
  return { api, state, quiz, server, t: quizTexts[lang] };
}
const choice = (page: Page, i: number) => page.locator('.quiz-choice').nth(i);
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const question = (page: Page) => page.locator('h3[tabindex]');
const top = async (at: Locator) => (await at.boundingBox())!.y;
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const lang of ['ar', 'en'] as const) {
  for (const width of [1440, 375]) {
    test(`${lang}, ${width}px: start, answer every question, submit, see the result`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      const { api, state, quiz, t } = await setup(page, lang);
      await page.goto(quizUrl(quiz));
      await expect(page.getByText(t.start.saved)).toBeVisible();
      expect(state.quiz.state.attempts).toHaveLength(0);
      await begin(page, lang);
      for (let i = 0; i < 5; i++) {
        await expect(question(page)).toContainText(quiz.questions[i].question_text);
        // The second one: "I don't know".
        await (i === 1 ? page.getByText(t.answers.dontKnow, { exact: true }).first() : choice(page, 0)).click();
        await expect(page.getByText(t.save.saved, { exact: true })).toBeVisible();
        if (i < 4) await button(page, t.take.next).click();
      }
      await button(page, t.take.submit).first().click();
      await expect(page.getByRole('alertdialog')).toContainText(t.submit.body);
      await button(page, t.submit.confirm).click();
      await expect(page).toHaveURL(/\/results\//);
      await expect(page.getByText(t.result.review)).toBeVisible();
      expect(state.quiz.state.saved).toHaveLength(5);
      expect(state.quiz.state.saved[1][1]).toBe(DONT_KNOW);
      expect(state.quiz.state.submits).toEqual([{ attempt_id: state.quiz.state.attempts[0].attempt_id }]);
      expect(api.unhandled).toEqual([]);
      // Back does not return to a finished attempt.
      await page.goBack();
      await expect(page.getByRole('radiogroup')).toHaveCount(0);
    });
  }
}

test('phone: back to a quiz with every question answered, the way to submit is on the screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  const { quiz, server, t } = await setup(page, 'ar');
  server.attempt(quiz, ['right', 'right', 'wrong', 'right', 'right']);
  await page.goto(quizUrl(quiz));
  await begin(page, 'ar');
  await button(page, t.take.submit).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
});

test('submitting with questions left goes to the first one, and "Next" goes from gap to gap', async ({ page }) => {
  const { state, quiz, server, t } = await setup(page, 'en');
  server.attempt(quiz, ['right']);
  await page.goto(quizUrl(quiz));
  await begin(page, 'en');
  await choice(page, 0).click();
  await button(page, t.take.next).click();
  await button(page, t.take.next).click(); // question 3 skipped
  await button(page, t.take.submit).click();
  await expect(page.getByText('3 questions are not answered.', { exact: true })).toBeVisible();
  await expect(page.getByText('Question 3 of 5', { exact: true })).toBeVisible();
  await expect(question(page)).toBeFocused();
  await choice(page, 0).click();
  await button(page, t.take.nextOpen).click();
  await expect(page.getByText('Question 4 of 5', { exact: true })).toBeVisible();
  expect(state.quiz.state.submits).toEqual([]);
});

for (const lang of ['ar', 'en'] as const) {
  for (const width of [1440, 375]) {
    test(`${lang}, ${width}px: only the last question is left: the main button is Submit, and without an answer it stays there`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.setViewportSize({ width, height: 800 });
      const { state, quiz, server, t } = await setup(page, lang);
      server.attempt(quiz, ['right', 'right', 'right', 'right']);
      await page.goto(quizUrl(quiz));
      await begin(page, lang);
      const left = page.getByText(lang === 'ar' ? 'بقي سؤال واحد بلا إجابة.' : '1 question is not answered.', { exact: true });
      const position = page.getByText(t.take.position.replace('{{number}}', '5').replace('{{total}}', '5'), { exact: true });
      for (let i = 0; i < 3; i++) {
        await button(page, t.take.submit).click();
        await expect(left).toBeVisible();
        await expect(position).toBeVisible();
        await expect(question(page)).toBeFocused();
        await expect(button(page, t.take.next)).toHaveCount(0);
      }
      if (width === 375) {
        // The same from the list of questions.
        await page.locator('[data-bottom-bar] button[aria-haspopup]').click();
        await page.getByRole('dialog').getByRole('button', { name: t.take.submit, exact: true }).click();
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(position).toBeVisible();
        await expect(question(page)).toBeFocused();
      }
      expect(state.quiz.state.submits).toEqual([]);
      await choice(page, 0).click();
      await button(page, t.take.submit).click();
      await button(page, t.submit.confirm).click();
      await expect(page).toHaveURL(/\/results\//);
      expect(errors).toEqual([]);
    });
  }
}

for (const how of ['here, its answers were lost', 'on another device'] as const) {
  test(`submitted ${how}, and found on coming back to the tab`, async ({ page }) => {
    const { quiz, server, t } = await setup(page, 'ar');
    const attempt = server.attempt(quiz, ['right', 'right', 'right', 'right', 'right']);
    const submit = () => server.handle('POST', `/api/quiz/${quiz.quiz_id}/submit/`, { attempt_id: attempt });
    let sent = 0;
    await page.route('**/submit/', (route) => {
      if (!sent++) submit();
      return route.abort('connectionreset');
    });
    await page.goto(quizUrl(quiz));
    await begin(page, 'ar');
    await button(page, t.take.submit).click();
    const here = how.startsWith('here');
    if (here) {
      await button(page, t.submit.confirm).click();
      await expect(page.getByText(t.submit.failed, { exact: true })).toBeVisible({ timeout: 10_000 });
      expect(sent).toBe(3);
    } else submit();
    await button(page, locales.ar.common.cancel).click();
    await expect(button(page, t.take.submit), 'the focus is back').toBeFocused();
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(page.getByText(t.result.review)).toBeVisible();
    await expect(page.getByText(t.result.elsewhere)).toHaveCount(here ? 0 : 1);
  });
}

test('320px: the note about questions left follows the count, and moves nothing', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const { quiz, server, t } = await setup(page, 'en');
  server.attempt(quiz, ['right', 'right', 'right']);
  await page.goto(quizUrl(quiz));
  await begin(page, 'en');
  await button(page, t.take.next).click();
  await button(page, t.take.submit).click();
  await expect(page.getByText('2 questions are not answered.', { exact: true })).toBeVisible();
  const before = await top(question(page));
  await choice(page, 0).click();
  await expect(page.getByText('1 question is not answered.', { exact: true })).toBeVisible();
  expect(await top(question(page))).toBe(before);
  await button(page, t.take.next).click();
  await choice(page, 0).click();
  await expect(page.getByText('Every question is answered.')).toBeVisible();
});

for (const [width, height] of [[1530, 650], [1366, 640]]) {
  for (const lang of ['ar', 'en'] as const) {
    test(`${lang}, ${width} x ${height}: a one-line question, its four options and "I don't know" are on the screen without scrolling`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const { quiz, t } = await setup(page, lang);
      await page.goto(quizUrl(quiz));
      await begin(page, lang);
      const bar = await top(button(page, t.take.next));
      for (let i = 0; i < 5; i++) {
        const box = (await choice(page, i).boundingBox())!;
        expect(box.y + box.height, `choice ${i + 1}`).toBeLessThan(bar);
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight), 'nothing to scroll').toBeLessThanOrEqual(0);
    });
  }
}

for (const lang of ['ar', 'en'] as const) {
  test(`${lang}, phone: the middle button says what it opens, at 320 px too, and nothing is cut`, async ({ page }) => {
    for (const width of [375, 320]) {
      await page.unrouteAll();
      await page.setViewportSize({ width, height: 640 });
      const { quiz, server, t } = await setup(page, lang);
      server.attempt(quiz, ['right', 'right', 'right', 'right', 'right']);
      await page.goto(quizUrl(quiz));
      await begin(page, lang);
      const check = async (where: string) => {
        const label = page.locator('[data-bottom-bar] button[aria-haspopup] > span');
        const [word, box] = await label.evaluate((node) => {
          const range = document.createRange();
          range.selectNodeContents(node.firstChild!);
          return [range.getBoundingClientRect(), node.getBoundingClientRect()].map(({ left, right }) => ({ left, right }));
        });
        await expect(label).toContainText(t.list.title);
        for (const part of await page.locator('[data-bottom-bar] > button').all()) expect((await part.boundingBox())!.height, where).toBeLessThan(50); // one line
        expect(word.right - word.left, where).toBeGreaterThan(30);
        expect(word.left, where).toBeGreaterThanOrEqual(box.left - 1);
        expect(word.right, where).toBeLessThanOrEqual(box.right + 1);
        expect(await page.locator('[data-bottom-bar]').evaluate((bar) => bar.scrollWidth - bar.clientWidth), where).toBeLessThanOrEqual(0);
      };
      await check(`${width}px, the last question`);
      await button(page, t.take.previous).click();
      await check(`${width}px, in the middle`);
    }
  });
}

test('nothing under the question moves from one question to the next', async ({ page }) => {
  for (const [width, height] of [[1440, 900], [375, 812], [320, 640]]) {
    await page.unrouteAll();
    await page.setViewportSize({ width, height });
    const { quiz, t } = await setup(page, 'ar');
    await page.goto(quizUrl(quiz));
    await begin(page, 'ar');
    const next = button(page, t.take.next);
    const card = page.locator('section', { has: page.getByRole('radiogroup') });
    const places: string[] = [];
    for (let i = 0; i < 4; i++) {
      const box = (await card.boundingBox())!;
      // On a small phone the longest question is taller than the window; then only the card's end differs.
      places.push([await top(next), box.y, width === 320 ? 0 : box.height].map(Math.round).join(' '));
      await next.click();
    }
    expect(new Set(places).size, `${width}px: ${places.join(' | ')}`).toBe(1);
  }
});

test.describe('with motion', () => {
  test.use({ reducedMotion: 'no-preference' });
  for (const [lang, sign] of [['en', 1], ['ar', -1]] as const) {
    test(`${lang}: the next question comes from the reading direction, the previous one from the other side`, async ({ page }) => {
      const { quiz, t } = await setup(page, lang);
      await recordMoves(page);
      await page.goto(quizUrl(quiz));
      await begin(page, lang);
      await button(page, t.take.next).click();
      await button(page, t.take.previous).click();
      expect(await moves(page)).toEqual([sign * 24, sign * -24]);
    });
  }
});
test('reduced motion: questions change without moving', async ({ page }) => {
  const { quiz, t } = await setup(page, 'ar');
  await recordMoves(page);
  await page.goto(quizUrl(quiz));
  await begin(page, 'ar');
  await button(page, t.take.next).click();
  await expect(page.getByText('السؤال 2 من 5', { exact: true })).toBeVisible();
  expect(await moves(page)).toEqual([]);
});
/** Notes how far every question slides, before the app runs. */
async function recordMoves(page: Page) {
  await page.addInitScript(() => {
    const seen: number[] = [];
    Object.assign(window, { __moves: seen });
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (this: Element, frames, options) {
      if (this.querySelector('[role="radiogroup"]') && this.tagName === 'DIV') seen.push(parseFloat(/translateX\((.+)px/.exec(String((frames as Keyframe[])[0].transform))?.[1] ?? '0'));
      return animate.call(this, frames, options);
    };
  });
}
const moves = (page: Page) => page.evaluate(() => (window as unknown as { __moves: number[] }).__moves);

test('no connection: the answer stays on the device through a reload, and is sent when the connection is back', async ({ page }) => {
  const { state, quiz, t } = await setup(page, 'ar');
  await page.goto(quizUrl(quiz));
  await begin(page, 'ar');
  state.down = true;
  await choice(page, 2).click();
  await expect(page.getByText(t.save.waiting).first()).toBeVisible();
  expect(state.quiz.state.saved).toEqual([]);

  // Leaving asks first; staying changes nothing.
  await page.getByRole('link', { name: locales.ar.nav.home }).first().click();
  await expect(page.getByText(t.leave.title)).toBeVisible();
  await button(page, t.leave.stay).click();
  await expect(choice(page, 2).getByRole('radio')).toBeChecked();

  page.on('dialog', (dialog) => void dialog.accept()); // the browser's own question
  state.down = false;
  await page.reload();
  await button(page, t.start.continue).waitFor();
  await expect.poll(() => state.quiz.state.saved).toEqual([[quiz.questions[0].question_id, quiz.questions[0].options[2]]]);
  await begin(page, 'ar');
  await button(page, t.take.previous).click();
  await expect(choice(page, 2).getByRole('radio')).toBeChecked();
});

test('the connection comes back: saved by itself', async ({ page }) => {
  const { state, quiz, t } = await setup(page, 'en');
  await page.goto(quizUrl(quiz));
  await begin(page, 'en');
  state.down = true;
  await choice(page, 0).click();
  await expect(page.getByText(t.save.waiting).first()).toBeVisible();
  state.down = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByText(t.save.saved, { exact: true })).toBeVisible();
  expect(state.quiz.state.saved).toHaveLength(1);
});

test('slow saving: one request at a time, and the last choice is the one kept', async ({ page }) => {
  const { state, quiz, t } = await setup(page, 'en');
  state.saveDelayMs = 400;
  await page.goto(quizUrl(quiz));
  await begin(page, 'en');
  for (const i of [0, 1, 2, 3]) await choice(page, i).click();
  await expect(page.getByText(t.save.saving)).toBeVisible();
  await expect(page.getByText(t.save.saved, { exact: true })).toBeVisible();
  expect(state.quiz.state.saved.map(([, answer]) => answer)).toEqual([quiz.questions[0].options[0], quiz.questions[0].options[3]]);
});

test('two tabs: submitted in one, the other says so and shows the score', async ({ context, page }) => {
  const one = await setup(page, 'ar');
  one.server.attempt(one.quiz, ['right', 'right', 'right', 'wrong', 'right']);
  const other = await context.newPage();
  await setup(other, 'ar', one.quiz, one.server);
  for (const tab of [page, other]) {
    await tab.goto(quizUrl(one.quiz));
    await begin(tab, 'ar');
  }
  await button(other, one.t.take.submit).first().click();
  await button(other, one.t.submit.confirm).click();
  await expect(other.getByText(one.t.result.review)).toBeVisible();
  await expect(page.getByText(one.t.result.elsewhere)).toBeVisible();
  expect(one.server.state.submits).toHaveLength(1);
  expect(one.server.state.attempts).toHaveLength(1);
});

for (const how of ['arrived', 'sent'] as const) {
  test(`the answer to the submit is lost (${how}): never submitted twice`, async ({ page }) => {
    const { state, quiz, server, t } = await setup(page, 'ar');
    server.attempt(quiz, ['right', 'right', 'right', 'wrong', 'right']);
    state.loseSubmit = how;
    await page.goto(quizUrl(quiz));
    await begin(page, 'ar');
    await button(page, t.take.submit).first().click();
    await button(page, t.submit.confirm).click();
    // Sent again by itself; the server answers with the one result.
    await expect(page.getByText(t.result.review)).toBeVisible();
    await expect(page.getByText(quiz.questions[0].explanation)).toBeVisible();
    expect(server.state.attempts).toHaveLength(1);
  });
}

test('phone: the list opens as a sheet, tells the states apart in words, and goes to a question', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  const { quiz, server, t } = await setup(page, 'en');
  server.attempt(quiz, ['right', DONT_KNOW]);
  await page.goto(quizUrl(quiz));
  await begin(page, 'en');
  await button(page, 'All questions, question 3 of 5').click();
  const sheet = page.getByRole('dialog', { name: t.list.title });
  await expect(sheet.getByRole('button', { name: /^Question/ })).toHaveCount(5);
  await expect(sheet.getByRole('button', { name: 'Question 1: Answered' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Question 3: Not answered' })).toHaveAttribute('aria-current', 'step');
  await sheet.getByRole('button', { name: "Question 2: I don't know" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByText('Question 2 of 5', { exact: true })).toBeVisible();
  await expect(question(page)).toBeFocused();
});

test('keyboard only: Tab, arrows and Enter are enough', async ({ page }) => {
  const { state, quiz, t } = await setup(page, 'en');
  await page.goto(quizUrl(quiz));
  await button(page, t.start.start).focus();
  await page.keyboard.press('Enter');
  await expect(question(page)).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowDown');
  await expect(choice(page, 1).getByRole('radio')).toBeChecked();
  await expect.poll(() => state.quiz.state.saved.at(-1)?.[1]).toBe(quiz.questions[0].options[1]);
  await page.keyboard.press('Tab'); // "Previous" is off on the first question
  await expect(button(page, t.take.next)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(question(page)).toBeFocused();
  await expect(question(page)).toContainText(quiz.questions[1].question_text);
});

for (const width of [320, 375, 1440]) {
  test(`${width}px: long, English and code questions never reach over the edge, and read from their own side`, async ({ page }) => {
    await page.setViewportSize({ width, height: 640 });
    const { quiz, t } = await setup(page, 'ar', mixedQuiz());
    await page.goto(quizUrl(quiz));
    await begin(page, 'ar');
    for (let i = 0; i < quiz.questions.length; i++) {
      expect(await sideways(page), `question ${i + 1}`).toBeLessThanOrEqual(0);
      for (const label of await page.locator('.quiz-choice').all()) {
        const [outer, text] = [(await label.boundingBox())!, await label.evaluate((node) => Math.max(...[...node.querySelectorAll('*')].map((child) => child.getBoundingClientRect().right)))];
        expect(text, `question ${i + 1}`).toBeLessThanOrEqual(outer.x + outer.width + 1);
      }
      if (i === 1) {
        // An English question in the Arabic page: left to right, aligned to its own start.
        const look = await page.getByText(quiz.questions[1].question_text).last().evaluate((node) => {
          const block = node.closest('[dir]') ?? node;
          const style = getComputedStyle(block);
          return { direction: style.direction, align: style.textAlign };
        });
        expect(look).toEqual({ direction: 'ltr', align: 'start' });
      }
      if (i < quiz.questions.length - 1) await button(page, t.take.next).click();
    }
    // True or false: the words sit in the middle of their boxes.
    const [half, dot] = [(await choice(page, 0).boundingBox())!, (await choice(page, 0).locator('.quiz-dot').boundingBox())!];
    expect(Math.abs(half.x + half.width / 2 - (dot.x + dot.width / 2))).toBeLessThan(2);
  });
}

for (const width of [1440, 375]) {
  test(`${width}px: two answers, another page, a refresh there and here: the same quiz goes on from the third`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const { state, quiz, t } = await setup(page, 'ar');
    await page.goto(quizUrl(quiz));
    await begin(page, 'ar');
    for (let i = 0; i < 2; i++) {
      await choice(page, 0).click();
      await expect(page.getByText(t.save.saved, { exact: true })).toBeVisible();
      await button(page, t.take.next).click();
    }
    await expect(question(page)).toContainText(quiz.questions[2].question_text);
    await page.goto('/courses');
    await page.reload();
    await page.goto('/quizzes');
    await page.locator(`[data-quiz-link="${quiz.quiz_id}"]`).click();
    await button(page, t.start.continue).click();
    await expect(question(page)).toContainText(quiz.questions[2].question_text);
    await page.reload(); // in the middle of it, too
    await expect(page).toHaveURL(new RegExp(quiz.quiz_id));
    await begin(page, 'ar');
    await expect(question(page)).toContainText(quiz.questions[2].question_text);
    await button(page, t.take.previous).click();
    await expect(choice(page, 0).locator('input')).toBeChecked();
    expect(state.quiz.state.attempts).toHaveLength(1);
    expect(state.quiz.state.saved).toHaveLength(2);
  });
}
