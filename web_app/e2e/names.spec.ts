import { expect, test, type Page } from '@playwright/test';
import { attemptId, quizId, type ServerQuiz } from '../src/test/quizServer';
import { planId, samplePlan } from '../src/test/planServer';
import { KEPT, keep, localToday, mockNewPlan, mockPlans, newPlanTexts, planTexts, readyDraft } from './planSupport';
import { begin, fillProgress, mockQuizzes, progressTexts, quizTexts, quizUrl, resultUrl, sampleQuiz } from './quizSupport';
import { conversationId, fromMenu, locales, makeToken, mockApi, mockAssistant, mockCourses, mockLectures, prepare, sampleConversations, sampleCourses, sampleFileAnswer, sampleFileSources, sampleLectures, type Lang, type MockApi } from './support';
import assistantAr from '../src/features/assistant/locales/ar.json' with { type: 'json' };
import assistantEn from '../src/features/assistant/locales/en.json' with { type: 'json' };

// Every name the student gave (course, lecture, topic, quiz, file, conversation) in the other script than the UI:
// it begins on the UI's side, on every page and in every dialog. Each page is searched for texts on the wrong side,
// so a new one is found too. What is read, not a name, keeps its own side: answers, summaries, questions.

const other = (lang: Lang): Lang => (lang === 'ar' ? 'en' : 'ar');
const assistantTexts = { ar: assistantAr.assistant, en: assistantEn.assistant };
const PDF = { name: 'Databases.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 x') };
const PDF_AR = { ...PDF, name: 'قواعد البيانات.pdf' };

/** Texts in the other direction than the page that begin on the far side of it. */
const wrongSide = (page: Page) =>
  page.evaluate(() => {
    const ui = document.documentElement.dir;
    const side = ui === 'rtl' ? 'right' : 'left';
    const wrong: string[] = [];
    for (const node of document.querySelectorAll<HTMLElement>('#root *, dialog *')) {
      const own = [...node.childNodes].some((child) => child.nodeType === Node.TEXT_NODE && /\p{L}/u.test(child.textContent!));
      if (!own || !node.checkVisibility() || node.closest('.sr-only, svg, code, [data-question] p, .max-w-\\[70ch\\]')) continue;
      const style = getComputedStyle(node);
      if (style.direction === ui) continue;
      if (style.display.startsWith('inline') && !node.matches('.truncate-text')) continue; // stands in the line of its parent
      const text = document.createRange();
      text.selectNodeContents(node);
      const [box, inner] = [node.getBoundingClientRect(), text.getBoundingClientRect()];
      if (inner.width > box.width - 2 && box.height < 1.5 * parseFloat(style.lineHeight)) continue; // one line, and no wider than its text
      const align = style.textAlign === 'start' ? (style.direction === 'rtl' ? 'right' : 'left') : style.textAlign === 'end' ? side : style.textAlign;
      if (align !== side && !/center|match-parent/.test(align)) wrong.push(`${node.tagName} "${node.textContent!.slice(0, 40)}" ${align} ${node.className}`);
    }
    return wrong;
  });

interface Place {
  name: string;
  path: string;
  /** Only there on phones. */
  phone?: true;
  mock: (api: MockApi, data: Lang, page: Page) => unknown;
  open: (page: Page, lang: Lang, data: Lang) => Promise<unknown>;
}

const course = sampleCourses('en')[0];
const coursePath = `/courses/${course.course_id}`;
const lecturePath = `${coursePath}/lectures/${sampleLectures('en', course.course_id)[0].lecture_id}`;
const study = (api: MockApi, data: Lang, quizzes: ServerQuiz[] = []) => {
  const lectures = sampleLectures(data, course.course_id).map((lecture) => ({ ...lecture, summary_status: 'READY' as const, summary: '', file: { ext: 'docx' as const, body: Buffer.from('x') } }));
  mockLectures(api, mockCourses(api, sampleCourses(data)), lectures);
  return mockQuizzes(api, quizzes);
};
const everyQuiz = (api: MockApi, data: Lang) => {
  const [fresh, half, done] = [1, 2, 3].map((n) => ({ ...sampleQuiz(data, n), course_id: course.course_id }));
  const { quiz } = study(api, data, [fresh, half, done, ...[4, 5].map((n): ServerQuiz => ({ ...sampleQuiz(data, n), questions: [], num_questions: 10, status: n === 4 ? 'PENDING' : 'FAILED', created_at: new Date().toISOString() })), ...[6, 7, 8, 9, 10].map((n) => ({ ...sampleQuiz(data, n), source: 'FILE' as const, lecture_id: null, course_id: null }))]);
  quiz.attempt(half, ['right']);
  quiz.attempt(done, ['right', 'right', 'right', 'right', 'wrong'], true);
};
const quizIn = (status: ServerQuiz['status']) => (api: MockApi, data: Lang) => mockQuizzes(api, [{ ...sampleQuiz(data), status, ...(status !== 'READY' && { questions: [], num_questions: 10, created_at: new Date().toISOString() }) }]);
const firstMenu = async (page: Page, lang: Lang, item: RegExp) => {
  await page.getByRole('button', { name: new RegExp(locales[lang].common.optionsFor.replace('{{name}}', '')) }).first().click();
  await page.getByRole('menuitem', { name: item }).click();
};
const dialog = (page: Page) => page.locator('dialog[open]').waitFor();
const talk = (api: MockApi, data: Lang) => {
  const conversations = sampleConversations(data);
  Object.assign(conversations[0].messages[1], { content: sampleFileAnswer(data), sources: sampleFileSources(data) });
  return mockAssistant(api, conversations);
};
const plans = (api: MockApi, data: Lang) => mockPlans(api, data, [samplePlan(data, localToday(), 2), samplePlan(data, localToday(), 1)]);
const newPlan = (api: MockApi, data: Lang) => mockNewPlan(api, data, mockPlans(api, data, []));

const PLACES: Place[] = [
  { name: 'home', path: '/', mock: (api, data) => study(api, data), open: (page) => page.locator('main h1, main h2').first().waitFor() },
  { name: 'courses', path: '/courses', mock: (api, data) => study(api, data), open: (page, _, data) => page.getByText(sampleCourses(data)[0].course_name).first().waitFor() },
  { name: 'rename a course', path: '/courses', mock: (api, data) => study(api, data), open: (page, lang, data) => fromMenu(page, lang, sampleCourses(data)[0].course_name, locales[lang].courses.card.edit).then(() => dialog(page)) },
  { name: 'delete a course', path: '/courses', mock: (api, data) => study(api, data), open: (page, lang, data) => fromMenu(page, lang, sampleCourses(data)[0].course_name, locales[lang].courses.card.delete).then(() => dialog(page)) },
  { name: 'a course', path: coursePath, mock: everyQuiz, open: (page, _, data) => page.getByText(sampleLectures(data, '')[0].lecture_name).first().waitFor() },
  {
    name: 'upload a lecture',
    path: coursePath,
    mock: (api, data) => study(api, data),
    open: async (page, lang) => {
      await page.getByRole('button', { name: locales[lang].lectures.upload.action, exact: true }).filter({ visible: true }).first().click();
      await page.locator('dialog input[type=file]').setInputFiles(lang === 'ar' ? PDF : PDF_AR);
      await page.locator('dialog bdi').waitFor();
    },
  },
  { name: 'delete a lecture', path: coursePath, mock: (api, data) => study(api, data), open: (page, lang, data) => fromMenu(page, lang, sampleLectures(data, '')[0].lecture_name, locales[lang].courses.card.delete).then(() => dialog(page)) },
  { name: 'several lectures for a quiz', path: coursePath, mock: (api, data) => study(api, data), open: (page, lang) => page.getByRole('button', { name: locales[lang].course.quiz }).click().then(() => dialog(page)) },
  { name: 'a lecture', path: lecturePath, mock: everyQuiz, open: (page) => page.locator('#lecture-title').waitFor() },
  { name: 'a quiz of a lecture', path: lecturePath, mock: (api, data) => study(api, data), open: (page, lang) => page.getByRole('button', { name: locales[lang].lecture.quiz.action }).click().then(() => dialog(page)) },
  { name: 'quizzes', path: '/quizzes', mock: everyQuiz, open: (page) => page.locator('[data-quiz-link]').first().waitFor() },
  { name: 'the courses to filter by', phone: true, path: '/quizzes', mock: everyQuiz, open: (page, lang) => page.getByRole('button', { name: new RegExp(`^${quizTexts[lang].filter.course}`) }).click() },
  { name: 'delete a quiz', path: '/quizzes', mock: everyQuiz, open: (page, lang) => firstMenu(page, lang, /./).then(() => dialog(page)) },
  { name: 'a new quiz: the course', path: '/quizzes', mock: everyQuiz, open: (page, lang) => page.getByRole('button', { name: quizTexts[lang].create.title }).click().then(() => dialog(page)) },
  { name: 'a quiz', path: quizUrl(sampleQuiz('en')), mock: quizIn('READY'), open: (page, lang) => page.getByRole('button', { name: quizTexts[lang].start.start }).waitFor() },
  { name: 'a quiz being prepared', path: quizUrl(sampleQuiz('en')), mock: quizIn('PENDING'), open: (page, lang) => page.getByText(quizTexts[lang].preparing.queued).waitFor() },
  { name: 'a quiz that failed', path: quizUrl(sampleQuiz('en')), mock: quizIn('FAILED'), open: (page, _, data) => page.getByText(sampleQuiz(data).title).first().waitFor() },
  { name: 'taking a quiz', path: quizUrl(sampleQuiz('en')), mock: quizIn('READY'), open: (page, lang) => begin(page, lang) },
  {
    name: 'a result',
    path: resultUrl({ ...sampleQuiz('en'), quiz_id: quizId(3) }, attemptId(2)),
    mock: everyQuiz,
    open: (page, lang) => page.getByText(quizTexts[lang].result.review).waitFor(),
  },
  { name: 'progress', path: '/progress', mock: (api, data) => fillProgress(study(api, data), data, sampleLectures(data, course.course_id)[0]), open: (page, lang) => page.getByText(progressTexts[lang].topics.test, { exact: true }).first().waitFor() },
  { name: 'a quiz about a topic', path: '/progress', mock: (api, data) => fillProgress(study(api, data), data, sampleLectures(data, course.course_id)[0]), open: (page, lang) => page.getByText(progressTexts[lang].topics.test, { exact: true }).first().click().then(() => dialog(page)) },
  { name: 'a conversation with files and sources', path: `/assistant/${conversationId(1)}`, mock: talk, open: (page, lang) => page.getByText(`${assistantTexts[lang].sources.files}:`).waitFor() },
  { name: 'a file for the assistant', path: '/assistant', mock: talk, open: (page, lang) => page.getByTestId('file-picker').setInputFiles(lang === 'ar' ? PDF : PDF_AR).then(() => page.locator('[data-composer] li').waitFor()) },
  { name: 'study plans', path: '/study-plans', mock: plans, open: (page) => page.locator('[data-plan-link]').first().waitFor() },
  { name: 'a study plan', path: `/study-plans/${planId(2)}`, mock: plans, open: (page, lang) => page.getByRole('button', { name: new RegExp(planTexts[lang].past.title) }).click() },
  {
    name: 'a new plan: the lectures',
    path: '/study-plans/new',
    mock: newPlan,
    open: async (page) => {
      for (const i of [0, 1, 2]) await page.locator('[data-course] h3 button').nth(i).click();
      await expect(page.getByRole('checkbox')).toHaveCount(9);
    },
  },
  ...([2, 3] as const).map((step): Place => ({
    name: `a new plan: step ${step}`,
    path: `/study-plans/new?step=${step}`,
    mock: (api, data, page) => (newPlan(api, data), keep(page, KEPT.draft, readyDraft(data))),
    open: (page, lang) => page.getByRole('heading', { name: newPlanTexts[lang][step === 2 ? 'time' : 'review'].title }).waitFor(),
  })),
  {
    name: 'a new plan: a lecture that is not ready',
    path: '/study-plans/new?step=3',
    mock: (api, data, page) => {
      const control = mockPlans(api, data, []);
      control.server.state.notReady.push(mockNewPlan(api, data, control).lectures[0].lecture_id);
      return keep(page, KEPT.draft, readyDraft(data));
    },
    open: (page, lang) => page.getByRole('button', { name: newPlanTexts[lang].create, exact: true }).click().then(() => page.getByText(newPlanTexts[lang].notReady.text).waitFor()),
  },
];

for (const width of [1440, 375]) {
  for (const lang of ['ar', 'en'] as const) {
    test.describe(`${lang} ${width}px, names in the other script`, () => {
      for (const place of PLACES.filter(({ phone }) => !phone || width < 640)) {
        test(place.name, async ({ page }) => {
          await page.setViewportSize({ width, height: 900 });
          const api = await mockApi(page);
          await prepare(page, { lang, theme: 'light', token: makeToken('sara') });
          await place.mock(api, other(lang), page);
          await page.goto(place.path);
          await place.open(page, lang, other(lang));
          expect(await wrongSide(page)).toEqual([]);
        });
      }
    });
  }
}
