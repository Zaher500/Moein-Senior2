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

/** The scrollbar of everything on the page that scrolls or can scroll, and the colour it should have.
 * Chromium draws it from the ::-webkit-scrollbar parts, and only while both standard properties are `auto`. */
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
      boxes: boxes.map((node) => {
        const own = getComputedStyle(node);
        const part = (name: string) => getComputedStyle(node, `::-webkit-scrollbar${name}`);
        return {
          what: node.tagName.toLowerCase(),
          width: own.scrollbarWidth,
          colour: own.scrollbarColor,
          size: `${part('').width} ${part('').height}`,
          buttons: part('-button').display,
          behind: ['', '-track', '-corner'].map((name) => part(name).backgroundColor),
          thumb: part('-thumb').backgroundColor,
        };
      }),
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
      const clear = 'rgba(0, 0, 0, 0)';
      for (const bar of boxes) expect(bar).toEqual({ what: bar.what, width: 'auto', colour: 'auto', size: '11px 11px', buttons: 'none', behind: [clear, clear, clear], thumb: colour });
      return { colour, width };
    };
    // The page, the sidebar and the list of conversations, the message box, the table.
    const first = await check(['html', 'div', 'textarea']);
    expect(first.width).toBe(11); // as wide as `thin`; the browser's own is 15
    await page.setViewportSize({ width: 900, height: 500 });
    await page.getByRole('button', { name: { ar, en }[lang].assistant.conversations }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await check(['dialog']);
    // The other theme, on the page as it is.
    await page.evaluate((other) => { document.documentElement.dataset.theme = other; }, theme === 'dark' ? 'light' : 'dark');
    expect((await check(['html', 'dialog'])).colour).not.toBe(first.colour);
  });
}

/** The colours in a part of the window, as they are drawn. */
async function colours(page: Page, clip: { x: number; y: number; width: number; height: number }) {
  const png = (await page.screenshot({ clip })).toString('base64');
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const { data: bytes } = context.getImageData(0, 0, image.width, image.height);
    const seen = new Set<string>();
    for (let i = 0; i < bytes.length; i += 4) seen.add(bytes.slice(i, i + 3).join());
    return [...seen];
  }, png);
}

for (const [lang, theme] of [['ar', 'light'], ['en', 'dark']] as const) {
  test(`with nothing to scroll, the strip looks like the page: ${lang} ${theme}`, async ({ page }) => {
    mockCourses(await mockApi(page), sampleCourses(lang));
    await prepare(page, { lang, theme, token: makeToken('sara') });
    await page.setViewportSize({ width: 1440, height: 1200 });
    await page.goto('/courses');
    await expect(page.getByRole('link', { name: sampleCourses(lang)[0].course_name, exact: true })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => document.getAnimations().length === 0);
    expect(await page.evaluate(() => [innerWidth - document.documentElement.clientWidth, document.documentElement.scrollHeight > innerHeight])).toEqual([11, false]);
    // It continues what is beside it all the way down: no arrows, no track, no thumb. In Arabic the sidebar,
    // in English the header with its line and then the page, also behind an open dialog.
    const continues = async () => {
      for (const [y, height] of [[0, 67], [68, 1], [70, 1130]]) expect(await colours(page, { x: 1429, y, width: 11, height }), `from ${y}`).toEqual(await colours(page, { x: 1424, y, width: 5, height }));
      expect(await colours(page, { x: 1429, y: 70, width: 11, height: 1130 })).toHaveLength(1);
    };
    await continues();
    await page.getByRole('button', { name: locales[lang].courses.add }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.waitForFunction(() => document.getAnimations().length === 0);
    await continues();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
    // Something to scroll: the thumb shows, once the page is bright again (the scrollbar waits for that).
    await expect(page.locator('[data-scrim]')).toHaveCount(0);
    await page.setViewportSize({ width: 1440, height: 300 });
    expect((await colours(page, { x: 1429, y: 0, width: 11, height: 300 })).length).toBeGreaterThan(1);
  });
}

for (const [what, width] of [['dialog', 1440], ['menu', 800]] as const) {
  test(`closing a ${what}: the scrollbar comes back only when the page is bright again, and nothing moves`, async ({ page }) => {
    mockCourses(await mockApi(page), sampleCourses('ar'));
    await prepare(page, { lang: 'ar', theme: 'light', token: makeToken('sara') });
    await page.setViewportSize({ width, height: 500 });
    await page.goto('/courses');
    await expect(page.getByRole('link', { name: sampleCourses('ar')[0].course_name, exact: true })).toBeVisible();
    await page.waitForFunction(() => document.getAnimations().length === 0);
    const opener = page.getByRole('button', { name: what === 'dialog' ? locales.ar.courses.add : locales.ar.shell.openMenu }).first();
    await opener.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.waitForTimeout(300);
    const frames = await page.evaluate(async () => {
      const seen: { dark: boolean; bar: number; width: number }[] = [];
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      document.querySelector('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }));
      for (const end = performance.now() + 500; performance.now() < end; ) {
        await new Promise((next) => requestAnimationFrame(() => setTimeout(next)));
        const dark = [...document.querySelectorAll('.bg-scrim')].some((node) => Number(getComputedStyle(node).opacity) > 0.05) || !!document.querySelector('dialog[open]');
        seen.push({ dark, bar: innerWidth - document.documentElement.clientWidth, width: document.querySelector('main')!.getBoundingClientRect().width });
      }
      return seen;
    });
    expect(frames.filter((f) => f.dark).length).toBeGreaterThan(2);
    expect(frames.filter((f) => f.dark && f.bar > 0)).toEqual([]);
    expect(frames.at(-1)).toMatchObject({ dark: false, bar: 11 });
    expect(new Set(frames.map((f) => f.width)).size).toBe(1);
    // Opened again while the last one is still fading: the kept width is still right.
    if (what === 'dialog') {
      const before = await page.locator('main').evaluate((m) => m.getBoundingClientRect().width);
      await opener.click();
      await page.keyboard.press('Escape');
      await opener.evaluate((button: HTMLElement) => button.click());
      await expect(page.getByRole('dialog')).toBeVisible();
      expect(await page.locator('main').evaluate((m) => m.getBoundingClientRect().width)).toBe(before);
    }
  });
}

for (const lang of ['ar', 'en'] as const) {
  test(`${lang}: nothing covers the scrollbar of the conversations list`, async ({ page }) => {
    mockAssistant(await mockApi(page), sampleConversations(lang));
    await prepare(page, { lang, theme: 'light', token: makeToken('sara') });
    await page.setViewportSize({ width: 1440, height: 560 });
    await page.goto(`/assistant/${conversationId(1)}`);
    await expect(page.locator('[data-answer]').first()).toBeVisible();
    // Every pixel across the scrollbar, beside the message box.
    const on = await page.evaluate(() => {
      const list = [...document.querySelectorAll('.assistant-panel *')].find((node) => node.scrollHeight > node.clientHeight && getComputedStyle(node).overflowY === 'auto')!;
      const { left, right, bottom } = list.getBoundingClientRect();
      const from = document.dir === 'rtl' ? left : right - 11;
      return Array.from({ length: 11 }, (_, i) => document.elementFromPoint(from + i + 0.5, bottom - 20) === list);
    });
    expect(on).toEqual(Array(11).fill(true));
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
