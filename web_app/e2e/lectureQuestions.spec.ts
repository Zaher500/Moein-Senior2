import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import ar from '../src/features/assistant/locales/ar.json' with { type: 'json' };
import en from '../src/features/assistant/locales/en.json' with { type: 'json' };
import { conversationId, lecturePageLectures, lectureUrl, locales, makeToken, mockApi, mockAssistant, mockCourses, mockLectures, prepare, sampleConversations, sampleCourses, type Lang, type MockLecture, type Theme } from './support';

test.use({ reducedMotion: 'no-preference' });

const ar_ = locales.ar;
const texts = { ar: ar.assistant, en: en.assistant };
const LONG = 'مقدمة في هندسة المتطلبات وتحليلها وتوثيقها '.repeat(4).trim();
const WORD = Buffer.from('PK docx');

async function setup(page: Page, lang: Lang, { theme = 'light' as Theme, name = undefined as string | undefined, status = 'READY' as MockLecture['summary_status'] } = {}) {
  const api = await mockApi(page);
  await prepare(page, { lang, theme, token: makeToken('sara') });
  const courses = mockCourses(api, sampleCourses(lang));
  const [first] = lecturePageLectures(lang, courses.courses[0].course_id, WORD);
  const lecture: MockLecture = { ...first, file: { ext: 'docx', body: WORD }, summary_status: status, ...(status !== 'READY' && { created_at: new Date().toISOString() }), ...(name && { lecture_name: name }) };
  const lectures = mockLectures(api, courses, [lecture]);
  const chat = mockAssistant(api, sampleConversations(lang));
  return { api, chat, lecture, lectures, t: texts[lang] };
}
const box = (page: Page, lang: Lang) => page.getByRole('textbox', { name: texts[lang].composer.label });
const caret = (page: Page) =>
  page.evaluate(() => {
    const at = document.activeElement as HTMLTextAreaElement;
    return { inBox: at.tagName === 'TEXTAREA', atEnd: at.selectionStart === at.value?.length && at.selectionEnd === at.value?.length };
  });

for (const lang of ['ar', 'en'] as const) {
  test(`${lang}: from a lecture to a question about it, and a reload keeps what was typed`, async ({ page }) => {
    const { chat, api, lecture, t } = await setup(page, lang);
    await page.goto(lectureUrl(lecture));
    await page.getByRole('button', { name: locales[lang].lecture.ask }).click();
    await expect(page).toHaveURL(/\/assistant$/);
    const start = t.about.lecture.replace('{{name}}', lecture.lecture_name);
    await expect(box(page, lang)).toHaveValue(start);
    await expect(box(page, lang)).toBeFocused();
    expect(await caret(page)).toEqual({ inBox: true, atEnd: true });
    await page.keyboard.type('SQL?');
    await page.reload();
    await expect(box(page, lang)).toHaveValue(`${start}SQL?`);
    expect(chat.sent).toEqual([]);
    expect(api.unhandled).toEqual([]);
  });
}

for (const [name, lang, width] of [[LONG, 'ar', 320], [LONG, 'en', 1440], ['01 - Introduction to C++', 'ar', 375], ['x'.repeat(200), 'en', 320]] as const) {
  test(`${lang} ${width}px, "${name.slice(0, 24)}": the button and the box fit, and the caret can be seen`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    const { lecture } = await setup(page, lang, { name });
    await page.goto(lectureUrl(lecture));
    const button = page.getByRole('button', { name: locales[lang].lecture.ask });
    await expect(button).toBeVisible();
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(await sideways()).toBeLessThanOrEqual(0);
    expect((await button.boundingBox())!.height).toBeLessThanOrEqual(48); // one line
    await button.click();
    await expect(box(page, lang)).toBeFocused();
    expect(await sideways()).toBeLessThanOrEqual(0);
    const area = await box(page, lang).evaluate((node) => ({ hidden: node.scrollHeight - node.clientHeight - node.scrollTop, direction: getComputedStyle(node).direction }));
    expect(area.hidden).toBeLessThanOrEqual(8); // at most the padding under the last line
    expect(area.direction).toBe(lang === 'ar' ? 'rtl' : 'ltr');
  });
}

for (const [lang, width] of [['ar', 320], ['en', 320], ['en', 1440]] as const) {
  test(`${lang} ${width}px: the lecture turns ready: the button takes the line’s place, and nothing under it moves`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    const { lecture, lectures } = await setup(page, lang, { status: 'PROCESSING' });
    lectures.nextStatus.set(lecture.lecture_id, ['PROCESSING', 'READY']);
    await page.goto(lectureUrl(lecture));
    await expect(page.getByText(locales[lang].lecture.askLater)).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const height = () => page.locator('section[aria-labelledby=lecture-title]').evaluate((node) => node.getBoundingClientRect().height);
    const before = await height();
    await expect(page.getByRole('button', { name: locales[lang].lecture.ask })).toBeVisible({ timeout: 15_000 });
    expect(await height()).toBeCloseTo(before, 0);
  });
}

test('375px: a lecture that fails on screen does not pull the page up', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const { lecture, lectures } = await setup(page, 'ar', { status: 'PROCESSING' });
  lectures.nextStatus.set(lecture.lecture_id, ['PROCESSING', 'FAILED']);
  await page.goto(lectureUrl(lecture));
  await expect(page.getByText(ar_.lecture.askLater)).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const height = () => page.locator('section[aria-labelledby=lecture-title]').evaluate((node) => node.getBoundingClientRect().height);
  const before = await height();
  await expect(page.getByText(ar_.lecture.askLater)).toHaveCount(0, { timeout: 15_000 });
  expect(await height()).toBeCloseTo(before, 0);
});

test('375px: the box has its text from the first frame of the page: it never starts lower or smaller', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const { lecture } = await setup(page, 'ar', { name: 'مقدمة في هندسة المتطلبات وتحليلها' });
  await page.goto(lectureUrl(lecture));
  await page.evaluate(() => {
    const seen = ((window as unknown as { boxes: string[] }).boxes = []) as string[];
    new MutationObserver(() => {
      const node = document.querySelector<HTMLTextAreaElement>('[data-composer] textarea');
      if (node) seen.push(`${node.value} ${node.offsetHeight}`);
    }).observe(document.body, { childList: true, subtree: true, attributes: true });
  });
  await page.getByRole('button', { name: ar_.lecture.ask }).click();
  await expect(box(page, 'ar')).toBeFocused();
  const boxes = await page.evaluate(() => [...new Set((window as unknown as { boxes: string[] }).boxes)]);
  expect(boxes).toHaveLength(1);
  expect(boxes[0]).toContain('مقدمة');
});

for (const [lang, width] of [['ar', 1440], ['ar', 375], ['en', 320]] as const) {
  test(`${lang} ${width}px: the names arrive in the starters without moving anything`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    const { t } = await setup(page, lang);
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/api/courses/', async (route) => {
      await held;
      await route.fallback();
    });
    await page.goto('/assistant');
    const starters = page.getByRole('list', { name: t.welcome.starters });
    await expect(starters.getByRole('button')).toHaveText([t.welcome.explain, t.welcome.compare, t.welcome.quiz].map((text) => new RegExp(`^${text}\\s*$`)));
    await page.evaluate(() => document.fonts.ready);
    // A font that comes late can wrap the placeholder: the box grows a line and the greeting glides, before any name.
    await expect.poll(() => page.evaluate(() => {
      const box = document.querySelector<HTMLElement>('[data-composer]');
      const settled = document.documentElement.style.getPropertyValue('--composer-height') === `${box?.offsetHeight}px`;
      return settled && !document.getAnimations().some((animation) => animation.playState === 'running');
    })).toBe(true);
    const places = () => page.locator('[data-room] h2, [data-room] li, [data-composer] form').evaluateAll((all) => all.map((node) => { const { x, y, width, height } = node.getBoundingClientRect(); return [x, y, width, height].map(Math.round); }));
    const before = await places();
    release();
    await expect(starters).toContainText(sampleCourses(lang)[0].lectures[0].lecture_name);
    expect(await places()).toEqual(before);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
}

/** "لا" as real Chrome gets it from the Arabic keyboard of Windows: one key without a name that types two letters. */
async function pressKey(page: Page, text: string) {
  const cdp = await page.context().newCDPSession(page);
  const key = text.length > 1 ? { key: 'Unidentified', code: 'KeyB', windowsVirtualKeyCode: 66 } : { key: text };
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', text, ...key });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
  await cdp.detach();
}

for (const start of ['/assistant', `/assistant/${conversationId(1)}`]) {
  test(`${start}: typing anywhere goes to the box, from its first character`, async ({ page }) => {
    const { chat } = await setup(page, 'ar');
    await page.setViewportSize({ width: 1440, height: 500 });
    await page.goto(start);
    await expect(start === '/assistant' ? page.locator('[data-room]') : page.locator('[data-answer]').first()).toBeVisible();
    await page.locator('h1').click();
    await expect(box(page, 'ar')).not.toBeFocused();
    const scrolled = await page.evaluate(() => (scrollTo(0, 40), scrollY));
    for (const key of ['لا', ' ', 'أ', 'ف']) await pressKey(page, key);
    await expect(box(page, 'ar')).toHaveValue('لا أف');
    expect(await page.evaluate(() => scrollY)).toBe(scrolled);
    // After what is there already.
    await page.locator('h1').click();
    await page.keyboard.press('h');
    await expect(box(page, 'ar')).toHaveValue('لا أفh');
    expect(chat.sent).toEqual([]);
  });
}

test('typing stays where it is: a control reached by keyboard, a menu, a dialog, shortcuts', async ({ page }) => {
  const { t } = await setup(page, 'en');
  await page.goto('/assistant');
  await expect(page.locator('[data-room]')).toBeVisible();
  const empty = async () => {
    await page.keyboard.press('k');
    await expect(box(page, 'en')).toHaveValue('');
  };
  await page.keyboard.press('Tab');
  await empty();
  await page.locator('header button[aria-expanded]').last().click();
  await expect(page.locator('[aria-expanded=true]')).toHaveCount(1);
  await empty();
  await page.keyboard.press('Escape');
  await page.locator('h1').click();
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Space');
  await expect(box(page, 'en')).not.toBeFocused();
  await page.getByRole('button', { name: new RegExp(t.delete.label.replace('{{name}}', '.*')) }).first().click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await empty();
});

for (const [lang, theme, width] of [['ar', 'light', 375], ['ar', 'dark', 1440], ['en', 'light', 1440], ['en', 'dark', 320]] as const) {
  test(`axe: ${lang} ${theme} ${width}px, the lecture button and the starters with names`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    const { lecture, t } = await setup(page, lang, { theme });
    const check = async () => expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.goto(lectureUrl(lecture));
    await expect(page.getByRole('button', { name: locales[lang].lecture.ask })).toBeVisible();
    await page.waitForTimeout(400);
    await check();
    await page.getByRole('button', { name: locales[lang].lecture.ask }).click();
    await expect(page.getByRole('list', { name: t.welcome.starters })).toContainText(sampleCourses(lang)[0].lectures[0].lecture_name);
    await page.waitForTimeout(400);
    await check();
  });
}
