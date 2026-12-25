import { expect, test, type Page } from '@playwright/test';
import ar from '../src/features/assistant/locales/ar.json' with { type: 'json' };
import en from '../src/features/assistant/locales/en.json' with { type: 'json' };
import { conversationId, locales, makeToken, mockApi, mockAssistant, mockCourses, mockLectures, prepare, sampleConversations, sampleCourses, sampleLectures, type Lang } from './support';

// Scrollbars during motion, with real scrollbars (Playwright hides them by default in headless,
// which hid this bug): the page slide must never make a scrollbar appear or vanish, and the page
// must not move sideways between a short and a long page. Regression for the stage 1 trial.
test.use({ reducedMotion: 'no-preference', launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

type Frame = { x: boolean; y: boolean; width: number; path: string };
// x: wider than the window. y: taller than the page's own layout (only something moved by a
// transform can do that: the slide, an item rising in); a page that is simply long is not counted.

async function setup(page: Page, lang: Lang) {
  const api = await mockApi(page);
  const courses = mockCourses(api, sampleCourses(lang));
  const course = courses.courses[0];
  mockLectures(api, courses, sampleLectures(lang, course.course_id));
  // A slow API: the skeletons stay up for 400 ms, so they and the content both pass through.
  await page.route('**/api/**', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    await route.fallback();
  });
  // Every frame: overflow on each axis and the width left for the page.
  await page.addInitScript(() => {
    const w = window as unknown as { __frames: Frame[] };
    w.__frames = [];
    const sample = () => {
      const d = document.documentElement;
      const layoutHeight = Math.max(d.clientHeight, document.body.offsetHeight);
      w.__frames.push({ x: d.scrollWidth > d.clientWidth, y: d.scrollHeight > layoutHeight, width: d.clientWidth, path: location.pathname });
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await prepare(page, { lang, theme: 'light', token: makeToken('sara') });
  await page.goto('/courses');
  const open = page.getByRole('link', { name: course.course_name, exact: true });
  await expect(open).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return { open, course };
}

const takeFrames = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __frames: Frame[] };
    return w.__frames.splice(0);
  });

/** No overflow from motion on either axis, and one page width throughout (the scrollbar's space
 * is always kept, so a skeleton turning into longer content moves nothing sideways). */
function expectSteady(frames: Frame[], label: string) {
  expect(frames.length, label).toBeGreaterThan(10);
  expect(frames.filter((f) => f.x), `${label}: horizontal overflow`).toEqual([]);
  expect(frames.filter((f) => f.y), `${label}: vertical overflow from motion`).toEqual([]);
  const widths = frames.filter((f, i) => i === 0 || f.width !== frames[i - 1].width);
  expect(widths.length, `${label}: page width changed ${JSON.stringify(widths)}`).toBe(1);
}

for (const lang of ['en', 'ar'] as const) {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 375, height: 812 }]) {
    test(`${lang} ${viewport.width}px: no scrollbar flashes going deeper, back, and to a page at the same level`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const { open } = await setup(page, lang);
      await takeFrames(page);

      await open.click();
      await expect(page.getByRole('button', { name: locales[lang].lectures.upload.action })).toBeVisible();
      await page.waitForTimeout(600); // the slide (200 ms) and the content fade have ended
      expectSteady(await takeFrames(page), 'deeper');

      await page.goBack();
      await expect(open).toBeVisible();
      await page.waitForTimeout(400);
      expectSteady(await takeFrames(page), 'back');

      if (viewport.width === 1440) {
        await page.getByRole('link', { name: locales[lang].nav.settings }).last().click();
        await expect(page).toHaveURL(/\/settings$/);
        await page.waitForTimeout(400);
        expectSteady(await takeFrames(page), 'same level');
      }
    });
  }
}

test('a short and a long page have the same width; the header still sticks; a dialog does not move the page', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 600 });
  const { open } = await setup(page, 'en');
  await open.click();
  await expect(page.getByRole('button', { name: locales.en.lectures.upload.action })).toBeVisible();
  const mainBox = () => page.locator('main').evaluate((m) => ({ left: Math.round(m.getBoundingClientRect().left), width: Math.round(m.getBoundingClientRect().width) }));
  const long = { scrolls: await page.evaluate(() => document.documentElement.scrollHeight > innerHeight), box: await mainBox() };
  expect(long.scrolls).toBe(true);

  // Sticky header: still at the top after scrolling.
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(100);
  expect(await page.locator('header').first().evaluate((h) => Math.round(h.getBoundingClientRect().top))).toBe(0);

  // A modal (the page behind it stops scrolling): the page keeps its place.
  await page.getByRole('button', { name: locales.en.lectures.upload.action }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).overflow)).toBe('hidden');
  expect(await mainBox()).toEqual(long.box);
  await page.keyboard.press('Escape');

  await expect(page.getByRole('dialog')).toBeHidden();

  // A short page: same width and position.
  await page.getByRole('link', { name: locales.en.nav.settings }).last().click();
  await expect(page).toHaveURL(/\/settings$/);
  await page.waitForFunction(() => document.getAnimations().length === 0); // the page slide has ended
  await page.setViewportSize({ width: 1440, height: 1200 }); // same width, tall enough that it fits
  expect(await page.evaluate(() => document.documentElement.scrollHeight > innerHeight)).toBe(false);
  expect(await mainBox()).toEqual(long.box);
});

/** The scrollbar of everything on the page that scrolls or can scroll, and the colour it should have. */
const bars = (page: Page) =>
  page.evaluate(() => {
    const line = document.createElement('i');
    line.style.color = 'var(--color-outline)';
    document.body.append(line);
    const colour = getComputedStyle(line).color;
    line.remove();
    const boxes = [...document.querySelectorAll<HTMLElement>('*')].filter((node) => {
      const { overflowX, overflowY } = getComputedStyle(node);
      return node === document.documentElement || [overflowX, overflowY].some((value) => value === 'auto' || value === 'scroll');
    });
    return {
      colour,
      page: innerWidth - document.documentElement.clientWidth,
      boxes: boxes.map((node) => ({ what: node.tagName.toLowerCase(), width: getComputedStyle(node).scrollbarWidth, colour: getComputedStyle(node).scrollbarColor })),
    };
  });

for (const [lang, theme] of [['ar', 'dark'], ['ar', 'light'], ['en', 'dark'], ['en', 'light']] as const) {
  test(`one slim scrollbar everywhere: ${lang} ${theme}`, async ({ page }) => {
    const api = await mockApi(page);
    mockAssistant(api, sampleConversations(lang));
    await prepare(page, { lang, theme, token: makeToken('sara') });
    await page.setViewportSize({ width: 1440, height: 500 });
    await page.goto(`/assistant/${conversationId(1)}`);
    await expect(page.locator('[data-answer] table')).toBeVisible();
    const check = async (expected: string[]) => {
      const { colour, page: width, boxes } = await bars(page);
      expect(boxes.map((box) => box.what)).toEqual(expect.arrayContaining(expected));
      expect(boxes.filter((box) => box.width !== 'thin' || box.colour !== `${colour} rgba(0, 0, 0, 0)`)).toEqual([]);
      return { colour, width };
    };
    // The page, the sidebar and the list of conversations, the message box, the table.
    const first = await check(['html', 'div', 'textarea']);
    expect(first.width).toBeGreaterThan(0);
    expect(first.width).toBeLessThan(15); // the browser's own is 15
    await page.setViewportSize({ width: 900, height: 500 });
    await page.getByRole('button', { name: { ar, en }[lang].assistant.conversations }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await check(['dialog']);
    // The other theme, on the page as it is.
    await page.evaluate((other) => { document.documentElement.dataset.theme = other; }, theme === 'dark' ? 'light' : 'dark');
    expect((await check(['html', 'dialog'])).colour).not.toBe(first.colour);
  });
}

test('high contrast keeps the system’s scrollbar colours', async ({ page }) => {
  await mockApi(page);
  await prepare(page, { lang: 'en', theme: 'dark', token: makeToken('sara') });
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto('/settings');
  await expect(page.locator('main')).toBeVisible();
  const { boxes } = await bars(page);
  expect(boxes.filter((box) => box.colour !== 'auto' || box.width !== 'thin')).toEqual([]);
});

for (const lang of ['ar', 'en'] as const) {
  test(`${lang}: the menu on a narrow window does not move the page`, async ({ page }) => {
    await mockApi(page);
    await prepare(page, { lang, theme: 'light', token: makeToken('sara') });
    await page.setViewportSize({ width: 800, height: 400 });
    await page.goto('/settings');
    const box = () => page.locator('main').evaluate((m) => { const { left, width } = m.getBoundingClientRect(); return [left, width]; });
    await expect.poll(async () => (await box())[1]).toBeGreaterThan(700); // the page has loaded
    const before = await box();
    await page.getByRole('button', { name: locales[lang].shell.openMenu }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(await box()).toEqual(before);
  });
}
