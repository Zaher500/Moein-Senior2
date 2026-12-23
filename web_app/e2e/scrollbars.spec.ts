import { expect, test, type Page } from '@playwright/test';
import { locales, makeToken, mockApi, mockCourses, mockLectures, prepare, sampleCourses, sampleLectures, type Lang } from './support';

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
  const open = page.getByRole('link', { name: locales[lang].courses.card.openLabel.replace('{{name}}', course.course_name) });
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
