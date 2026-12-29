import { expect, test, type Page } from '@playwright/test';
import en from '../src/features/assistant/locales/en.json' with { type: 'json' };
import ar from '../src/features/assistant/locales/ar.json' with { type: 'json' };
import { makePlan } from '../src/test/planServer';
import { keep, KEPT, localToday, newPlanTexts, planTexts, readyDraft, setupNewPlan, setupPlans } from './planSupport';
import { conversationId, locales, makeToken, mockApi, mockAssistant, mockCourses, prepare, sampleConversations, sampleCourses, type Lang, type Theme } from './support';

// A sheet goes from edge to edge of the window, also over the room of the page's scrollbar, and nothing moves
// sideways when it opens or closes. With real scrollbars, which Playwright hides by default.
test.use({ reducedMotion: 'no-preference', launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

type Opener = (page: Page, lang: Lang, theme: Theme) => Promise<() => Promise<void>>;
const sheets: Record<string, Opener> = {
  'a new course': async (page, lang, theme) => {
    mockCourses(await mockApi(page), sampleCourses(lang));
    await prepare(page, { lang, theme, token: makeToken('sara') });
    await page.goto('/courses');
    return () => page.getByRole('button', { name: locales[lang].courses.add }).first().click();
  },
  'the conversations': async (page, lang, theme) => {
    mockAssistant(await mockApi(page), sampleConversations(lang));
    await prepare(page, { lang, theme, token: makeToken('sara') });
    await page.goto(`/assistant/${conversationId(1)}`);
    return () => page.getByRole('button', { name: { ar, en }[lang].assistant.conversations }).click();
  },
  'the calendar': async (page, lang, theme) => {
    await setupNewPlan(page, lang, theme);
    await keep(page, KEPT.draft, readyDraft(lang));
    await page.goto('/study-plans/new?step=2');
    return () => page.getByLabel(newPlanTexts[lang].time.start).click();
  },
  'rearranging a plan': async (page, lang, theme) => {
    await setupPlans(page, lang, [makePlan({ n: 5, today: localToday(), start: -4, courses: [['Networks', 6]], tasks: [{ day: -2 }, { day: 0 }, { day: 2 }] })], theme);
    await page.goto('/study-plans');
    return () => page.getByRole('button', { name: planTexts[lang].replan.offer }).click();
  },
};

for (const [name, prepared] of Object.entries(sheets)) {
  for (const [lang, theme, width] of [['ar', 'light', 375], ['ar', 'dark', 600], ['en', 'light', 600], ['en', 'dark', 375]] as const) {
    test(`${name}: ${lang} ${theme} ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      const open = await prepared(page, lang, theme);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(500);
      await page.evaluate(() => {
        const seen: string[][] = [[], []];
        (window as unknown as { seen: string[][] }).seen = seen;
        const look = () => {
          const main = document.querySelector('main')!.getBoundingClientRect();
          seen[0].push(`${main.left} ${main.width}`);
          // The copy that slides out too.
          for (const sheet of document.querySelectorAll('.dialog-sheet')) seen[1].push(`${sheet.getBoundingClientRect().left} ${sheet.getBoundingClientRect().right - innerWidth}`);
          requestAnimationFrame(look);
        };
        look();
      });
      expect(await page.evaluate(() => innerWidth - document.documentElement.clientWidth)).toBe(11); // the page has its scrollbar
      await open();
      await expect(page.locator('dialog')).toBeVisible();
      await page.waitForTimeout(400);
      await page.keyboard.press('Escape');
      await expect(page.locator('dialog')).toHaveCount(0);
      await page.waitForTimeout(400);
      const [main, sheet] = await page.evaluate(() => (window as unknown as { seen: string[][] }).seen.map((all) => [...new Set(all)]));
      expect(sheet).toEqual(['0 0']);
      expect(main).toHaveLength(1);
    });
  }
}
