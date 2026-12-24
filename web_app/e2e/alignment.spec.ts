import { expect, test, type Locator, type Page } from '@playwright/test';
import { locales, makeToken, mockApi, mockCourses, mockLectures, prepare, sampleCourses, type Lang, type MockLecture } from './support';

// A user's name in the other script than the UI (an English lecture name in the Arabic UI, or the
// reverse) lines up on the UI's side: right in Arabic, left in English. Only the cut "…" follows
// the name's own direction (courses.spec.ts, long names). Summary list items stay next to their
// own bullet, whatever the script of each item.

const SHORT = { ar: 'مقدمة قصيرة', en: 'Short intro' } as const;
const other = (lang: Lang): Lang => (lang === 'ar' ? 'en' : 'ar');

/** Left and right of the text itself (not of its box), in px. */
function textEdges(locator: Locator) {
  return locator.evaluate((node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const { left, right } = range.getBoundingClientRect();
    return { left: Math.round(left), right: Math.round(right) };
  });
}

/** The UI's start edge of the text: right in Arabic, left in English. */
const startEdge = async (lang: Lang, locator: Locator) => {
  const edges = await textEdges(locator);
  return lang === 'ar' ? edges.right : edges.left;
};

const lecture = (courseId: string, n: number, name: string): MockLecture => ({
  lecture_id: `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  course_id: courseId,
  lecture_name: name,
  summary_status: 'READY',
  created_at: new Date(Date.UTC(2026, 10, n, 9)).toISOString(),
});

async function setup(page: Page, lang: Lang, summary?: string) {
  const api = await mockApi(page);
  const data = sampleCourses(lang);
  data[0].lectures[0].lecture_name = SHORT[other(lang)];
  data[0].lectures[1].lecture_name = SHORT[lang];
  const courses = mockCourses(api, data);
  const course = courses.courses[0];
  // No file: the lecture page shows no PDF viewer, only the header and the summary.
  const lectures = [lecture(course.course_id, 1, SHORT[other(lang)]), lecture(course.course_id, 2, SHORT[lang])];
  if (summary) lectures[0].summary = summary;
  mockLectures(api, courses, lectures);
  course.course_name = SHORT[other(lang)];
  await prepare(page, { lang, theme: 'light', token: makeToken('sara') });
  return { course, lectures };
}

for (const width of [1440, 375]) {
  test.describe(`names on the UI's side, at ${width} px`, () => {
    test.use({ viewport: { width, height: 900 } });

    for (const lang of ['ar', 'en'] as const) {
      test(`${lang} UI: course card, lecture rows, lecture title and back link`, async ({ page }) => {
        const { course, lectures } = await setup(page, lang);
        const t = locales[lang];

        // Course card: the other-script name starts where the UI-script name starts.
        await page.goto('/courses');
        const card = page.getByRole('article').filter({ has: page.getByText(SHORT[lang], { exact: true }) });
        const cardOther = card.getByRole('listitem').getByText(SHORT[other(lang)], { exact: true });
        const cardOwn = card.getByRole('listitem').getByText(SHORT[lang], { exact: true });
        await expect(cardOther).toBeVisible();
        expect(await startEdge(lang, cardOther)).toBe(await startEdge(lang, cardOwn));

        // Lecture rows on the course page.
        await page.goto(`/courses/${course.course_id}`);
        const rowOther = page.getByRole('link', { name: SHORT[other(lang)], exact: true });
        const rowOwn = page.getByRole('link', { name: SHORT[lang], exact: true });
        await expect(rowOther).toBeVisible();
        expect(await startEdge(lang, rowOther)).toBe(await startEdge(lang, rowOwn));

        // Lecture page: the title starts where the date (first in the line under it) starts.
        await page.goto(`/courses/${course.course_id}/lectures/${lectures[0].lecture_id}`);
        const title = page.locator('#lecture-title');
        await expect(title).toHaveText(SHORT[other(lang)]);
        expect(await startEdge(lang, title)).toBe(await startEdge(lang, title.locator('xpath=following-sibling::div[1]/p[1]')));

        // Back link: the course name comes right after "Back to", not pushed to the far side.
        const back = page.getByRole('link', { name: t.lecture.back.replace('{{name}}', SHORT[other(lang)]) });
        const label = await textEdges(back.getByText(t.lecture.backTo, { exact: true }));
        const name = await textEdges(back.getByText(SHORT[other(lang)], { exact: true }));
        const gap = lang === 'ar' ? label.left - name.right : name.left - label.right;
        expect(gap).toBeGreaterThanOrEqual(0);
        expect(gap).toBeLessThanOrEqual(8);
      });
    }
  });
}

// Each list takes its direction from its first item; every item, in either script, starts at the
// list's bullet side.
const LISTS = [
  'قائمة عربية:',
  '',
  '- مقدمة قصيرة',
  '- تصميم الأنظمة',
  '',
  'English list:',
  '',
  '- First item',
  '- Second item',
  '',
  'قائمة مختلطة:',
  '',
  '- مقدمة قصيرة',
  '- Short English item',
  '- مقدمة عن UML',
  '',
  'Mixed list:',
  '',
  '- First item',
  '- عنصر عربي قصير',
  '- UML basics',
].join('\n');

for (const lang of ['ar', 'en'] as const) {
  test(`${lang} UI: summary list items stay next to their own bullet (Arabic, English and mixed lists)`, async ({ page }) => {
    const { course, lectures } = await setup(page, lang, LISTS);
    await page.goto(`/courses/${course.course_id}/lectures/${lectures[0].lecture_id}`);
    await expect(page.locator('main ul')).toHaveCount(4);
    const results = await page.locator('main ul li').evaluateAll((lis) =>
      lis.map((li) => {
        const list = li.closest('ul')!;
        const rtl = getComputedStyle(list).direction === 'rtl';
        const range = document.createRange();
        range.selectNodeContents(li);
        const text = range.getBoundingClientRect();
        const box = li.getBoundingClientRect();
        const style = getComputedStyle(li);
        const offset = rtl ? box.right - parseFloat(style.paddingRight) - text.right : text.left - (box.left + parseFloat(style.paddingLeft));
        return { item: li.textContent, list: rtl ? 'rtl' : 'ltr', offset: Math.round(offset) };
      }),
    );
    expect(results.map((r) => r.list)).toEqual(['rtl', 'rtl', 'ltr', 'ltr', 'rtl', 'rtl', 'rtl', 'ltr', 'ltr', 'ltr']);
    expect(results.filter((r) => r.offset !== 0)).toEqual([]);
  });
}
