import { expect, test, type Page } from '@playwright/test';
import { lectureUrl, locales, makeToken, mockApi, mockCourses, mockLectures, prepare, sampleCourses, sampleLectures, sampleSummary, type Lang } from './support';

// Motion (stage 1, finding 6): pages slide a little from the inline end when going deeper and from
// the start when going back (mirrored in RTL), nothing waits for an animation, nothing shifts the
// layout, and "reduce motion" turns all of it off. The rest of the suite runs with reduced motion.

/** Records every Web Animations call on <main> (page changes) before the app runs. */
async function recordPageAnimations(page: Page) {
  await page.addInitScript(() => {
    const calls: Array<{ from: string; duration: number }> = [];
    (window as unknown as { __pageAnimations: typeof calls }).__pageAnimations = calls;
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (this: Element, keyframes, options) {
      if (this.tagName === 'MAIN' && Array.isArray(keyframes)) {
        const duration = typeof options === 'number' ? options : Number(options?.duration ?? 0);
        calls.push({ from: String((keyframes[0] as Keyframe).transform ?? ''), duration });
      }
      return animate.call(this, keyframes, options);
    };
    // Layout shifts, for the CLS check (reset after the first load: see openMyCourses).
    (window as unknown as { __shift: number }).__shift = 0;
    new PerformanceObserver((list) => {
      // As CLS counts them: a shift within 500 ms of a click or key press is expected, not counted.
      for (const entry of list.getEntries() as Array<PerformanceEntry & { value: number; hadRecentInput: boolean }>) {
        if (!entry.hadRecentInput) (window as unknown as { __shift: number }).__shift += entry.value;
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
}

const pageAnimations = (page: Page) => page.evaluate(() => (window as unknown as { __pageAnimations: Array<{ from: string; duration: number }> }).__pageAnimations);
const totalShift = (page: Page) => page.evaluate(() => (window as unknown as { __shift: number }).__shift);

async function openMyCourses(page: Page, lang: Lang) {
  const api = await mockApi(page);
  const courses = mockCourses(api, sampleCourses(lang));
  const course = courses.courses[0];
  // Ready lectures only: a stuck lecture's status chip grows after its check, on its own schedule.
  mockLectures(api, courses, sampleLectures(lang, course.course_id).filter((l) => l.summary_status === 'READY'));
  await recordPageAnimations(page);
  await prepare(page, { lang, theme: 'light', token: makeToken('sara') });
  await page.goto('/courses');
  const open = page.getByRole('link', { name: locales[lang].courses.card.openLabel.replace('{{name}}', course.course_name) });
  await expect(open).toBeVisible();
  // The first load (and its web fonts swapping in) is Lighthouse's CLS; here only the navigation.
  await page.evaluate(async () => {
    await document.fonts.ready;
    (window as unknown as { __shift: number }).__shift = 0;
  });
  return { api, course, open };
}

test.describe('with motion', () => {
  test.use({ reducedMotion: 'no-preference' });

  for (const [lang, sign] of [['en', 1], ['ar', -1]] as const) {
    test(`${lang}: deeper pages come from the inline end, back from the start; the first load does not move`, async ({ page }) => {
      const t = locales[lang];
      const { api, open } = await openMyCourses(page, lang);
      expect(await pageAnimations(page)).toEqual([]); // first load: no page animation

      await open.click();
      // Usable at once: a click straight after the navigation works (nothing waits for the motion).
      await page.getByRole('button', { name: t.lectures.upload.action }).click();
      await expect(page.getByRole('dialog', { name: t.lectures.upload.title })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog', { name: t.lectures.upload.title })).toBeHidden();

      await page.goBack();
      await expect(open).toBeVisible();
      await page.evaluate(() => document.fonts.ready);

      expect(await pageAnimations(page)).toEqual([
        { from: `translateX(${8 * sign}px)`, duration: 200 },
        { from: `translateX(${-8 * sign}px)`, duration: 200 },
      ]);
      // Opacity and transform only: nothing shifts the layout (counted as CLS counts it).
      expect(await totalShift(page)).toBe(0);
      expect(api.unhandled).toEqual([]);
    });
  }

  test('a deep link to the lecture page loads with no fade; the same page reached inside the app fades its new content in', async ({ page }) => {
    const t = locales.en;
    const api = await mockApi(page);
    const courses = mockCourses(api, sampleCourses('en'));
    const course = courses.courses[0];
    // Lectures 1 and 2 are READY: give both a summary.
    const [first, second, ...rest] = sampleLectures('en', course.course_id);
    mockLectures(api, courses, [{ ...first, summary: sampleSummary('en') }, { ...second, summary: sampleSummary('en') }, ...rest]);
    await recordPageAnimations(page);
    await prepare(page, { lang: 'en', theme: 'light', token: makeToken('sara') });

    // First load, straight onto the lecture page: no page slide and no content fade (LCP untouched).
    await page.goto(lectureUrl(first));
    await expect(page.getByRole('heading', { level: 2, name: first.lecture_name })).toBeVisible();
    await expect(page.getByRole('heading', { level: 3, name: t.lecture.summary.title })).toBeVisible();
    await expect(page.locator('main h4').first()).toBeVisible(); // the summary's Markdown has rendered
    expect(await page.locator('.content-enter').count()).toBe(0);
    expect(await pageAnimations(page)).toEqual([]);

    // Inside the app: back to the course, then the other lecture. Its summary was not loaded yet,
    // so it replaces a skeleton and fades in (the lecture list was already there: no fade for it).
    await page.getByRole('link', { name: t.lecture.back.replace('{{name}}', course.course_name) }).click();
    await page.getByRole('link', { name: second.lecture_name, exact: true }).click();
    await expect(page.getByRole('heading', { level: 2, name: second.lecture_name })).toBeVisible();
    await expect(page.locator('main h4').first()).toBeVisible();
    await expect(page.locator('main .content-enter').filter({ has: page.locator('h4') })).toHaveCount(1);
    expect((await pageAnimations(page)).length).toBe(2); // back (slide from the start), then deeper
    expect(api.unhandled).toEqual([]);
  });

  test('the upload dialog fades out with a file chosen, without an error (a file input cannot be copied with its value)', async ({ page }) => {
    const t = locales.en;
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    const { open } = await openMyCourses(page, 'en');
    await open.click();
    await page.getByRole('button', { name: t.lectures.upload.action }).click();
    const dialog = page.getByRole('dialog', { name: t.lectures.upload.title });
    await dialog.getByLabel(t.lectures.upload.file).setInputFiles({ name: 'Week 9.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 test') });
    // The closing dialog's copy must appear, file field included (copying its value used to throw).
    await page.evaluate(() => {
      const w = window as unknown as { __exitCopy: boolean };
      w.__exitCopy = false;
      new MutationObserver((records) => {
        for (const record of records)
          for (const node of Array.from(record.addedNodes))
            if (node instanceof HTMLElement && node.inert && node.querySelector('input[type=file]')) w.__exitCopy = true;
      }).observe(document.body, { childList: true });
    });
    await dialog.getByRole('button', { name: t.lectures.upload.submit, exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('link', { name: 'Week 9', exact: true })).toBeVisible();
    await page.waitForTimeout(300); // the exit copy has played
    expect(await page.evaluate(() => (window as unknown as { __exitCopy: boolean }).__exitCopy)).toBe(true);
    expect(errors).toEqual([]);
  });

  test('a page at the same level rises a little', async ({ page }) => {
    await openMyCourses(page, 'en');
    await page.goto('/courses'); // full load again: still nothing
    await page.getByRole('link', { name: locales.en.nav.settings }).first().click();
    await expect(page).toHaveURL(/\/settings$/);
    expect(await pageAnimations(page)).toEqual([{ from: 'translateY(8px)', duration: 200 }]);
  });
});

test.describe('with reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('no page animation, and the enter animations end at once', async ({ page }) => {
    const { open } = await openMyCourses(page, 'en');
    await open.click();
    await expect(page.getByRole('button', { name: locales.en.lectures.upload.action })).toBeVisible();
    // The course page's lectures were not loaded yet: they get the fade class, which takes no time here.
    const durations = await page.evaluate(() => [...document.querySelectorAll('.content-enter, .item-enter')].map((el) => getComputedStyle(el).animationDuration));
    expect(durations.length).toBeGreaterThan(0);
    for (const duration of durations) expect(parseFloat(duration)).toBeLessThan(0.001);
    await page.goBack();
    await expect(open).toBeVisible();
    expect(await pageAnimations(page)).toEqual([]);
  });
});
