import { expect, test, type Page } from '@playwright/test';
import ar from '../src/features/assistant/locales/ar.json' with { type: 'json' };
import en from '../src/features/assistant/locales/en.json' with { type: 'json' };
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
  /** The left edge of every file card. */
  cards: number[];
}
/** What is on screen in every frame of `act`, and 400 ms after it. */
async function film(page: Page, act: () => Promise<unknown>): Promise<Frame[]> {
  await page.evaluate(() => {
    const w = window as unknown as { film: Frame[] | null };
    const film: Frame[] = (w.film = []);
    const look = () => {
      if (w.film !== film) return;
      // The box has a new size that the page has not reacted to yet: this is never drawn (the page notes the size when it reacts).
      const composer = document.querySelector<HTMLElement>('[data-composer]')!;
      if (composer.offsetHeight !== parseFloat(document.documentElement.style.getPropertyValue('--composer-height'))) return next();
      const form = document.querySelector<HTMLElement>('[data-composer] form')!;
      const { top, bottom } = form.getBoundingClientRect();
      const layer = parseFloat(getComputedStyle(form, '::before').top) || 0;
      film.push({ top: top + layer, bottom, button: form.querySelector('[type=submit]')!.getBoundingClientRect().bottom, above: document.querySelector('[data-room] h2, .assistant-thread:not(:has([data-room])) > *')!.getBoundingClientRect().top, cards: [...document.querySelectorAll('[data-composer] li')].map((card) => card.getBoundingClientRect().left) });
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

test('files on the empty page: the greeting goes one way, whichever size observer the browser calls first', async ({ page }) => {
  // They are called in the order they were made, which depends on what loads first: here the last one is first.
  await page.addInitScript(() => {
    const Native = window.ResizeObserver;
    const made: Array<() => void> = [];
    window.ResizeObserver = class {
      private native: ResizeObserver | null = null;
      private targets = new Set<Element>();
      constructor(callback: ResizeObserverCallback) {
        made.unshift(() => {
          this.native = new Native(callback);
          this.targets.forEach((target) => this.native!.observe(target));
        });
        setTimeout(() => made.splice(0).forEach((make) => make()), 300);
      }
      observe(target: Element) {
        this.targets.add(target);
        this.native?.observe(target);
      }
      unobserve(target: Element) {
        this.targets.delete(target);
        this.native?.unobserve(target);
      }
      disconnect() {
        this.targets.clear();
        this.native?.disconnect();
      }
    };
  });
  await setup(page, 'en', 375);
  await page.goto('/assistant');
  await expect(page.locator('[data-room]')).toBeVisible();
  await page.waitForTimeout(900);
  const added = await film(page, () => page.getByTestId('file-picker').setInputFiles(FILES));
  smooth(added.map((f) => f.above), 'what is above');
});

for (const [lang, width] of [['ar', 1440], ['en', 1440], ['ar', 375], ['en', 375], ['ar', 320]] as const) {
  test(`${lang} ${width}px: with 1, 2 and 3 files, the cards move only up and down, and typing changes no height`, async ({ page }) => {
    const text = { ar, en }[lang].assistant;
    await setup(page, lang, width);
    await page.goto(`/assistant/${conversationId(1)}`);
    await expect(page.locator('[data-answer]').first()).toBeVisible();
    await page.waitForTimeout(500);
    const still = (frames: Frame[], what: string) => {
      check(frames, what);
      for (const i of frames[0].cards.keys()) expect(spread(frames.map((f) => f.cards[i])), `${what}: card ${i + 1} sideways`).toBeLessThan(0.6);
    };
    for (const count of [1, 2, 3]) {
      await page.getByTestId('file-picker').setInputFiles({ ...FILES[0], name: `${count}.pdf` });
      await expect(page.locator('[data-composer] li')).toHaveCount(count);
      await page.waitForTimeout(400);
      // The 3-file line is there from the start; the empty box asks for the question, on one line.
      await expect(page.locator('#composer-hint')).toHaveText(text.files.hint);
      await expect(box(page)).toHaveAttribute('placeholder', count === 1 ? text.composer.askFile : text.composer.askFiles);
      expect(await box(page).evaluate((node) => node.clientHeight)).toBeLessThan(50);
      await box(page).focus();
      const typed = await film(page, () => page.keyboard.type('a'));
      still(typed, `${count} files, first letter`);
      expect(spread(typed.map((f) => f.top)), `${count} files: the box’s height`).toBeLessThan(0.6);
      expect(spread(typed.map((f) => f.above)), `${count} files: what is above`).toBeLessThan(0.6);
      await expect(page.locator('#composer-hint')).toHaveText(text.files.hint);
      for (const [key, what] of [['Shift+Enter', 'a line more'], ['Shift+Enter', 'two lines more'], ['Backspace', 'a line less'], ['Backspace', 'two lines less']]) {
        const frames = await film(page, () => page.keyboard.press(key));
        still(frames, `${count} files, ${what}`);
        smooth(frames.map((f) => f.top), `${count} files, ${what}: the upper edge`);
      }
      // The next key while the box is still gliding, as in quick typing.
      for (const keys of [['Shift+Enter', 'b'], ['Backspace', 'Backspace']]) {
        const frames = await film(page, async () => {
          for (const key of keys) {
            await page.keyboard.press(key);
            await page.waitForTimeout(50);
          }
        });
        still(frames, `${count} files, quickly ${keys.join(' ')}`);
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
