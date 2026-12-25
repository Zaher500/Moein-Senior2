import { expect, test, type Page } from '@playwright/test';
import { conversationId, lectureUrl, locales, lecturePageLectures, makeToken, mockApi, mockAssistant, mockCourses, mockLectures, prepare, sampleConversations, sampleCourses, type Lang } from './support';

// The message box grows and shrinks at its upper edge only, together with what is above it.
test.use({ reducedMotion: 'no-preference' });

const WORD = Buffer.from('PK docx');
const FILES = ['notes.pdf', 'more.pdf'].map((name) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\n%test') }));
const box = (page: Page) => page.locator('[data-composer] textarea');

async function setup(page: Page, lang: Lang, width: number) {
  await page.setViewportSize({ width, height: 812 });
  const api = await mockApi(page);
  await prepare(page, { lang, theme: 'light', token: makeToken('sara') });
  const courses = mockCourses(api, sampleCourses(lang));
  const [first] = lecturePageLectures(lang, courses.courses[0].course_id, WORD);
  mockLectures(api, courses, [first]);
  mockAssistant(api, sampleConversations(lang));
  return first;
}

interface Frame {
  /** The box as it is drawn: its layer. */
  top: number;
  bottom: number;
  button: number;
  /** What glides with it: the greeting's heading (its starters may go, to make room) or the messages. */
  above: number;
}
/** What is on screen in every frame of `act`, and 400 ms after it. */
async function film(page: Page, act: () => Promise<unknown>): Promise<Frame[]> {
  await page.evaluate(() => {
    const w = window as unknown as { film: Frame[] | null };
    const film: Frame[] = (w.film = []);
    const look = () => {
      if (w.film !== film) return;
      const form = document.querySelector<HTMLElement>('[data-composer] form')!;
      const { top, bottom } = form.getBoundingClientRect();
      const layer = parseFloat(getComputedStyle(form, '::before').top) || 0;
      film.push({ top: top + layer, bottom, button: form.querySelector('[type=submit]')!.getBoundingClientRect().bottom, above: document.querySelector('[data-room] h2, .assistant-thread:not(:has([data-room])) > *')!.getBoundingClientRect().top });
      next();
    };
    // After the frame is drawn: before it, the sizes are new but what glides has not been put back yet.
    const next = () => requestAnimationFrame(() => setTimeout(look));
    look();
  });
  await act();
  await page.waitForTimeout(400);
  return page.evaluate(() => {
    const w = window as unknown as { film: Frame[] };
    const film = w.film;
    (w as { film: unknown }).film = null;
    return film;
  });
}
const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
/** Starts where it was, goes one way and in steps. */
function smooth(values: number[], what: string) {
  const [first, last] = [values[0], values.at(-1)!];
  const total = Math.abs(last - first);
  expect(total, `${what} moves`).toBeGreaterThan(5);
  expect(spread(values), `${what} never goes the wrong way`).toBeLessThan(total + 1.5);
  expect(values.filter((y) => Math.abs(y - first) > 1 && Math.abs(y - last) > 1).length, `${what}: frames between`).toBeGreaterThan(2);
}
function check(frames: Frame[], what: string) {
  expect(spread(frames.map((f) => f.bottom)), `${what}: lower edge`).toBeLessThan(0.6);
  expect(spread(frames.map((f) => f.button)), `${what}: button`).toBeLessThan(0.6);
}

for (const [lang, width] of [['ar', 375], ['en', 375], ['ar', 1440], ['en', 1440]] as const) {
  test(`${lang} ${width}px: lines and files come and go, and the box’s lower edge stays`, async ({ page }) => {
    await setup(page, lang, width);
    for (const url of ['/assistant', `/assistant/${conversationId(1)}`]) {
      await page.goto(url);
      await expect(url === '/assistant' ? page.locator('[data-room]') : page.locator('[data-answer]').first()).toBeVisible();
      await page.waitForTimeout(500);
      await box(page).fill('1');
      const more = await film(page, () => page.keyboard.press('Shift+Enter'));
      check(more, 'a line more');
      smooth(more.map((f) => f.top), 'the upper edge');
      smooth(more.map((f) => f.above), `${url}: what is above`);
      const less = await film(page, () => page.keyboard.press('Backspace'));
      check(less, 'a line less');
      smooth(less.map((f) => f.top), 'the upper edge');
      smooth(less.map((f) => f.above), `${url}: what is above, a line less`);
      const added = await film(page, () => page.getByTestId('file-picker').setInputFiles(FILES));
      check(added, 'files');
      smooth(added.map((f) => f.above), `${url}: what is above, files`);
      await expect(page.locator('[data-composer] li')).toHaveCount(2);
      check(await film(page, () => page.keyboard.press('Shift+Enter')), 'a line more under files');
      for (const left of [1, 0]) {
        const removed = await film(page, () => page.locator('[data-composer] li button').first().click());
        check(removed, 'a file less');
        if (left === 0) smooth(removed.map((f) => f.above), `${url}: what is above, the last file less`);
        await expect(page.locator('[data-composer] li')).toHaveCount(left);
      }
      await box(page).fill('');
    }
  });
}

test('a starter on a phone: the box grows to its text without leaving the screen', async ({ page }) => {
  await setup(page, 'ar', 375);
  await page.goto('/assistant');
  await expect(page.locator('[data-room]')).toContainText(sampleCourses('ar')[0].lectures[0].lecture_name);
  await page.waitForTimeout(500);
  const frames = await film(page, () => page.locator('[data-room] li button').first().click());
  check(frames, 'starter');
  smooth(frames.map((f) => f.top), 'the upper edge');
});

test('from a lecture to the assistant: the header and the sidebar change in the same frame', async ({ page }) => {
  const lecture = await setup(page, 'ar', 1440);
  await page.goto(lectureUrl(lecture));
  const ask = page.getByRole('button', { name: locales.ar.lecture.ask });
  await expect(ask).toBeVisible();
  await page.evaluate(() => {
    const w = window as unknown as { seen: string[] };
    w.seen = [];
    const colour = (href: string) => getComputedStyle(document.querySelector(`nav a[href="${href}"]`)!).backgroundColor;
    const look = () => {
      w.seen.push([document.querySelector('h1')!.textContent, colour('/courses'), colour('/assistant')].join(' | '));
      requestAnimationFrame(look);
    };
    look();
  });
  await ask.click();
  await expect(page).toHaveURL(/\/assistant$/);
  await page.mouse.move(700, 5);
  await page.waitForTimeout(400);
  const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
  expect([...new Set(seen)]).toHaveLength(2);
});
