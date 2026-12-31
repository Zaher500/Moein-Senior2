import AxeBuilder from '@axe-core/playwright';
import { recordingId } from '../src/test/recordingServer';
import { courseId, studentId, TEMPORARY } from '../src/test/adminServer';
import { settingsTexts } from './accountSupport';
import authAr from '../src/features/auth/locales/ar.json' with { type: 'json' };
import authEn from '../src/features/auth/locales/en.json' with { type: 'json' };
import resetAr from '../src/features/auth/locales/reset.ar.json' with { type: 'json' };
import resetEn from '../src/features/auth/locales/reset.en.json' with { type: 'json' };
import { adminTexts, logTexts, mockAdmin } from './adminSupport';
import { homeTexts, mockHome } from './homeSupport';
import { everyState, mockRecordings, recordingTexts } from './recordingSupport';
import { expect, test, type Page } from '@playwright/test';
import {
  fromMenu,
  ADMIN,
  RAG_DOWN_503,
  fulfillJson,
  lecturePageLectures,
  lectureUrl,
  locales,
  makeLecturePdf,
  makeToken,
  mockApi,
  mockCourses,
  mockLectures,
  prepare,
  sampleCourses,
  sampleLectures,
  sampleSummary,
  type Lang,
  type MockApi,
  type Theme,
} from './support';
import { begin, DONT_KNOW, mockQuizzes, quizTexts, quizUrl, resultUrl, sampleQuiz, fillProgress, progressTexts } from './quizSupport';
import { attemptId, quizId, type ServerQuiz } from '../src/test/quizServer';
import { jobId, makePlan, planId, samplePlan, shiftDay } from '../src/test/planServer';
import { keep, KEPT, localToday, mockNewPlan, mockPlans, newPlanTexts, planTexts, readyDraft, type PlanControl } from './planSupport';

// WCAG 2.2 A/AA plus axe best practices; the goal is zero violations on every page.
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

interface PageCase {
  name: string;
  path: string;
  session?: 'student' | 'admin';
  pendingSignup?: boolean;
  viewport?: { width: number; height: number };
  /** Open something before scanning. */
  setup?: (page: Page, lang: Lang) => Promise<void>;
  /** Extra API mocks, set before the page loads. */
  mock?: (api: MockApi, lang: Lang) => void;
  /** What the browser has kept from the last time. */
  kept?: (lang: Lang) => Record<string, object>;
}

// The first sample course, with one lecture per status (or none).
const COURSE_PATH = `/courses/${sampleCourses('en')[0].course_id}`;
const EMPTY_COURSE_PATH = `/courses/${sampleCourses('en')[3].course_id}`;
const mockCoursePage = (api: MockApi, lang: Lang) => {
  const courses = mockCourses(api, sampleCourses(lang));
  return mockLectures(api, courses, sampleLectures(lang, courses.courses[0].course_id));
};

const ADMIN_COURSE = `/admin/students/${studentId(1)}/courses/${courseId(1)}`;
const LOG_CASES: Array<Omit<PageCase, 'session' | 'viewport'>> = [
  {
    name: 'logs: actions, with details',
    path: '/admin/logs',
    mock: (api) => void mockAdmin(api),
    setup: async (page, lang) => {
      await page.getByRole('main').getByRole('button', { name: logTexts[lang].details }).first().click();
      await expect(page.getByText(logTexts[lang].before).first()).toBeVisible();
    },
  },
  { name: 'logs: uploads of one student', path: `/admin/logs?tab=uploads&student=${studentId(2)}`, mock: (api) => void mockAdmin(api), setup: (page) => expect(page.getByRole('main').getByRole('link', { name: 'omar_khaled' }).first()).toBeVisible() },
  { name: 'logs: uploads', path: '/admin/logs?tab=uploads', mock: (api) => void mockAdmin(api), setup: (page, lang) => expect(page.getByText(logTexts[lang].uploads.gone).first()).toBeVisible() },
  { name: 'logs: failed codes', path: '/admin/logs?tab=codes', mock: (api) => void mockAdmin(api), setup: (page) => expect(page.getByRole('main').getByRole('listitem')).toHaveCount(50) },
  { name: 'logs: failed codes are down', path: '/admin/logs?tab=codes', mock: (api) => void (mockAdmin(api).codesDown = true), setup: (page, lang) => expect(page.getByText(logTexts[lang].codes.down)).toBeVisible() },
  { name: 'courses of a student', path: `/admin/students/${studentId(1)}`, mock: (api) => void mockAdmin(api), setup: (page) => expect(page.getByRole('main').getByRole('listitem')).toHaveCount(2) },
  { name: 'courses are down', path: `/admin/students/${studentId(1)}`, mock: (api) => void (mockAdmin(api).coursesDown = true), setup: (page, lang) => expect(page.getByText(adminTexts[lang].courses.down)).toBeVisible() },
  { name: 'a course', path: ADMIN_COURSE, mock: (api) => void mockAdmin(api), setup: (page) => expect(page.getByRole('main').getByRole('listitem')).toHaveCount(4) },
  {
    name: 'a course: nothing was deleted',
    path: ADMIN_COURSE,
    mock: (api) => void (mockAdmin(api).ragDown = true),
    setup: async (page, lang) => {
      await page.getByRole('button', { name: locales[lang].courses.card.delete }).first().click();
      await page.getByRole('alertdialog').getByRole('button', { name: locales[lang].common.delete }).click();
      await expect(page.getByText(locales[lang].errors.deleteSearchUnavailable)).toBeVisible();
    },
  },
];

// The admin panel, on a desktop and on a phone.
const ADMIN_CASES: PageCase[] = [1440, 375, 320].flatMap((width) => {
  const openMenu = (page: Page, lang: Lang, item: string) => page.getByRole('main').getByRole('listitem').getByRole('button').first().click().then(() => page.getByRole('menuitem', { name: item }).click());
  const addAdmin = async (page: Page, lang: Lang) => {
    await page.getByRole('button', { name: adminTexts[lang].admins.add }).click();
    await page.locator('#new-admin-username').fill('nada');
    await page.locator('#new-admin-email').fill('nada@example.com');
  };
  const cases: Array<Omit<PageCase, 'session' | 'viewport'>> = [
    { name: 'students', path: '/admin/students', mock: (api) => void mockAdmin(api), setup: (page) => expect(page.locator('[data-active]')).toHaveCount(20) },
    { name: 'no students', path: '/admin/students', mock: (api) => void mockAdmin(api, {}, 0), setup: (page, lang) => expect(page.getByText(adminTexts[lang].students.none)).toBeVisible() },
    { name: 'students: not allowed', path: '/admin/students', mock: (api) => void mockAdmin(api, { role: 'ADMIN' }), setup: (page, lang) => expect(page.getByText(adminTexts[lang].denied)).toBeVisible() },
    { name: 'a deactivated student', path: `/admin/students/${studentId(5)}`, mock: (api) => void mockAdmin(api), setup: (page, lang) => expect(page.getByText(adminTexts[lang].student.inactiveNote)).toBeVisible() },
    { name: 'editing a student', path: `/admin/students/${studentId(1)}`, mock: (api) => void mockAdmin(api), setup: (page, lang) => page.getByRole('button', { name: settingsTexts[lang].edit }).click() },
    { name: 'admins', path: '/admin/admins', mock: (api) => void mockAdmin(api), setup: (page) => expect(page.locator('[data-active]')).toHaveCount(3) },
    { name: 'permissions', path: '/admin/admins', mock: (api) => void mockAdmin(api), setup: (page, lang) => openMenu(page, lang, adminTexts[lang].admins.permissions) },
    { name: 'deactivating an admin', path: '/admin/admins', mock: (api) => void mockAdmin(api), setup: (page, lang) => openMenu(page, lang, adminTexts[lang].deactivate) },
    { name: 'a new admin', path: '/admin/admins', mock: (api) => void mockAdmin(api), setup: addAdmin },
    {
      name: 'temporary password, asking before it closes',
      path: '/admin/admins',
      mock: (api) => void mockAdmin(api),
      setup: async (page, lang) => {
        await addAdmin(page, lang);
        await page.getByRole('dialog').getByRole('button', { name: adminTexts[lang].admins.add }).click();
        await expect(page.getByText(TEMPORARY)).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.getByText(adminTexts[lang].temporary.sure)).toBeVisible();
      },
    },
    { name: 'my account', path: '/admin/account', mock: (api) => void mockAdmin(api) },
    { name: 'first login, with errors', path: '/admin', mock: (api) => void mockAdmin(api, { must_change_password: true }), setup: (page, lang) => page.getByRole('button', { name: settingsTexts[lang].password.save }).click() },
  ];
  cases.push(...LOG_CASES);
  // 320 px: what came with the logs and with the courses.
  return (width === 320 ? LOG_CASES : cases).map((one): PageCase => ({ ...one, name: `admin: ${one.name}, ${width}`, session: 'admin', viewport: { width, height: 812 } }));
});

const CASES: PageCase[] = [
  { name: 'login', path: '/login' },
  { name: 'sign up', path: '/signup' },
  { name: 'verify email', path: '/verify-email', pendingSignup: true },
  { name: 'forgot password, with an error', path: '/forgot-password', viewport: { width: 320, height: 640 }, setup: (page) => page.locator('button[type=submit]').click() },
  {
    name: 'new password, with errors',
    path: '/forgot-password',
    viewport: { width: 320, height: 640 },
    setup: async (page, lang) => {
      const { choose } = { ar: resetAr, en: resetEn }[lang].passwordReset;
      await page.locator('#forgot-email').fill('sara@example.com');
      await page.locator('button[type=submit]').click();
      await expect(page.getByRole('heading', { name: choose.title })).toBeVisible();
      await page.locator('button[type=submit]').click();
      await expect(page.getByText({ ar: authAr, en: authEn }[lang].errors.otpRequired)).toBeVisible();
    },
  },
  { name: 'home (a new student)', path: '/', session: 'student', setup: (page, lang) => expect(page.getByRole('button', { name: homeTexts[lang].first.title })).toBeVisible() },
  { name: 'home', path: '/', session: 'student', mock: (api, lang) => void mockHome(api, lang), setup: (page) => expect(page.locator('[data-home=progress]')).toBeVisible() },
  { name: 'home, phone', path: '/', session: 'student', viewport: { width: 320, height: 640 }, mock: (api, lang) => void mockHome(api, lang), setup: (page) => expect(page.locator('[data-home=progress]')).toBeVisible() },
  { name: 'home: everything but the courses is down', path: '/', session: 'student', mock: (api, lang) => { const { plans, quizzes } = mockHome(api, lang); plans.fail.push('study-plans'); quizzes.down = true; }, setup: (page, lang) => expect(page.getByText(homeTexts[lang].progressError)).toBeVisible() },
  { name: 'recordings (none)', path: '/transcription', session: 'student' },
  ...[1440, 375, 320].map((width): PageCase => ({ name: `recordings, every state, ${width}`, path: '/transcription', session: 'student', viewport: { width, height: 800 }, mock: (api, lang) => everyState(mockRecordings(api), lang), setup: (page) => expect(page.locator('[data-state]')).toHaveCount(6) })),
  {
    name: 'recordings: the upload could not be confirmed',
    path: '/transcription',
    session: 'student',
    mock: (api) => (mockRecordings(api).lose = 'lost'),
    setup: async (page, lang) => {
      await page.locator('input[type=file]').setInputFiles({ name: 'a.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('ID3') });
      await page.getByRole('button', { name: recordingTexts[lang].upload.submit }).click();
      await expect(page.getByText(recordingTexts[lang].upload.unknown)).toBeVisible();
    },
  },
  ...(['transcript', 'summary'] as const).map((tab): PageCase => ({
    name: `a recording: its ${tab}`,
    path: `/transcription/${recordingId(4)}`,
    session: 'student',
    mock: (api, lang) => everyState(mockRecordings(api), lang),
    setup: async (page, lang) => {
      await page.getByRole('tab', { name: recordingTexts[lang].page[tab] }).click();
      await expect(page.locator('#recording-text p').first()).toBeVisible();
    },
  })),
  { name: 'a recording that failed', path: `/transcription/${recordingId(6)}`, session: 'student', mock: (api, lang) => everyState(mockRecordings(api), lang), setup: (page, lang) => expect(page.getByText(recordingTexts[lang].page.failed)).toBeVisible() },
  { name: 'a recording that is not there', path: `/transcription/${recordingId(9)}`, session: 'student', setup: (page, lang) => expect(page.getByText(recordingTexts[lang].page.missingTitle)).toBeVisible() },
  { name: 'my courses', path: '/courses', session: 'student', mock: (api, lang) => mockCourses(api, sampleCourses(lang)) },
  { name: 'my courses (empty)', path: '/courses', session: 'student' },
  {
    name: 'my courses: create dialog with an error',
    path: '/courses',
    session: 'student',
    mock: (api, lang) => mockCourses(api, sampleCourses(lang)),
    setup: async (page, lang) => {
      await page.getByRole('button', { name: locales[lang].courses.add, exact: true }).click();
      await page.getByRole('button', { name: locales[lang].courses.form.createSubmit }).click();
      await expect(page.getByText(locales[lang].errors.required)).toBeVisible();
    },
  },
  {
    name: 'my courses: a course delete that failed (503), with Retry',
    path: '/courses',
    session: 'student',
    mock: (api, lang) => {
      mockCourses(api, sampleCourses(lang));
      api.on('DELETE /api/courses/:id/delete/', (route) => fulfillJson(route, 503, RAG_DOWN_503));
    },
    setup: async (page, lang) => {
      const name = sampleCourses(lang)[0].course_name;
      await fromMenu(page, lang, name, locales[lang].courses.card.delete);
      await page.getByRole('alertdialog').getByRole('button', { name: locales[lang].common.delete }).click();
      // The undo toast; its X sends the DELETE now, which fails: the card is back, with Retry.
      await page.getByRole('button', { name: locales[lang].common.dismiss }).click();
      await expect(page.getByText(locales[lang].courses.delete.failed.replace('{{name}}', name))).toBeVisible();
    },
  },
  {
    name: 'course page (every status, late after its check, with Check again and Upload again)',
    path: COURSE_PATH,
    session: 'student',
    mock: mockCoursePage,
    setup: async (page, lang) => {
      await expect(page.getByText(locales[lang].lectures.status.stuck)).toBeVisible();
      // Late: its sentence, with "Check again" and "Upload again" beside the status.
      await expect(page.getByText(locales[lang].lectures.hint.slow)).toBeVisible();
    },
  },
  { name: 'course page (empty)', path: EMPTY_COURSE_PATH, session: 'student', mock: mockCoursePage },
  {
    name: 'course page: upload dialog with an error',
    path: COURSE_PATH,
    session: 'student',
    mock: mockCoursePage,
    setup: async (page, lang) => {
      await page.getByRole('button', { name: locales[lang].lectures.upload.action }).click();
      await page.getByRole('button', { name: locales[lang].lectures.upload.submit, exact: true }).click();
      await expect(page.getByText(locales[lang].errors.lectureFileMissing)).toBeVisible();
    },
  },
  {
    name: 'course page: a lecture’s "⋯" menu open',
    path: COURSE_PATH,
    session: 'student',
    mock: mockCoursePage,
    setup: async (page, lang) => {
      const name = sampleLectures(lang, '')[1].lecture_name;
      await page.getByRole('button', { name: locales[lang].common.optionsFor.replace('{{name}}', name) }).click();
      await expect(page.getByRole('menu')).toBeVisible();
    },
  },
  {
    name: 'course page: upload again (failed lecture)',
    path: COURSE_PATH,
    session: 'student',
    mock: mockCoursePage,
    setup: async (page, lang) => {
      const name = sampleLectures(lang, '')[2].lecture_name;
      await page.getByRole('button', { name: locales[lang].lectures.replace.label.replace('{{name}}', name) }).click();
      await expect(page.getByRole('dialog').getByText(locales[lang].lectures.replace.body)).toBeVisible();
    },
  },
  {
    name: 'course page: rename dialog with an error',
    path: COURSE_PATH,
    session: 'student',
    mock: mockCoursePage,
    setup: async (page, lang) => {
      await fromMenu(page, lang, sampleLectures(lang, '')[0].lecture_name, locales[lang].lectures.rename.action);
      await page.getByRole('button', { name: locales[lang].lectures.rename.submit }).click();
      await expect(page.getByText(locales[lang].errors.lectureNameSame)).toBeVisible();
    },
  },
  {
    name: 'course page: undo toast',
    path: COURSE_PATH,
    session: 'student',
    mock: mockCoursePage,
    setup: async (page, lang) => {
      const name = sampleLectures(lang, '')[1].lecture_name;
      await fromMenu(page, lang, name, locales[lang].courses.card.delete);
      await page.getByRole('alertdialog').getByRole('button', { name: locales[lang].common.delete }).click();
      await expect(page.getByRole('button', { name: locales[lang].lectures.delete.undo })).toBeVisible();
    },
  },
  {
    name: 'course page: being deleted (opened by Back), with Undo',
    path: COURSE_PATH,
    session: 'student',
    mock: mockCoursePage,
    setup: async (page, lang) => {
      const t = locales[lang];
      const name = sampleCourses(lang)[0].course_name;
      await page.getByRole('button', { name: t.courses.card.deleteLabel.replace('{{name}}', name) }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: t.common.delete }).click();
      await expect(page).toHaveURL(/\/courses$/);
      await page.goBack();
      await expect(page.getByText(t.course.deleting.replace('{{name}}', name))).toBeVisible();
    },
  },
  ...lectureCases(),
  ...quizCases(),
  ...creatingCases(),
  ...planCases(),
  ...newPlanCases(),
  { name: 'settings', path: '/settings', session: 'student' },
  ...ADMIN_CASES,
  { name: '404', path: '/no-such-page' },
  {
    name: 'account menu open',
    path: '/',
    session: 'student',
    setup: async (page, lang) => {
      await page.getByRole('button', { name: locales[lang].shell.accountMenu }).click();
      await expect(page.getByRole('link', { name: locales[lang].nav.settings }).last()).toBeVisible();
    },
  },
  {
    name: 'drawer open (768 px)',
    path: '/',
    session: 'student',
    viewport: { width: 768, height: 1024 },
    setup: async (page, lang) => {
      await page.getByRole('button', { name: locales[lang].shell.openMenu }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
    },
  },
  {
    name: 'error page (a page chunk failed to load)',
    path: '/no-such-page',
    setup: async () => {},
  },
];

// The lecture pages use a real PDF (printed by the browser once per worker).
let lecturePdf: Buffer = Buffer.alloc(0);
test.beforeAll(async ({ browser }) => {
  lecturePdf = await makeLecturePdf(browser);
});

function lectureCases(): PageCase[] {
  const courseId = sampleCourses('en')[0].course_id;
  const [pdf, docx, failed, processing] = lecturePageLectures('en', courseId, Buffer.alloc(0));
  const mock = (api: MockApi, lang: Lang) => {
    const courses = mockCourses(api, sampleCourses(lang));
    mockLectures(api, courses, lecturePageLectures(lang, courseId, lecturePdf));
  };
  const summaryShown = async (page: Page, lang: Lang) => {
    await expect(page.getByRole('region', { name: locales[lang].lecture.summary.table })).toBeVisible();
  };
  return [
    {
      name: 'lecture page: PDF with thumbnail and summary',
      path: lectureUrl(pdf),
      session: 'student',
      mock,
      setup: async (page, lang) => {
        await summaryShown(page, lang);
        await expect(page.getByRole('button', { name: locales[lang].lecture.file.open })).toBeVisible();
      },
    },
    {
      name: 'lecture page: PDF viewer open',
      path: lectureUrl(pdf),
      session: 'student',
      mock,
      setup: async (page, lang) => {
        await page.getByRole('button', { name: locales[lang].lecture.file.open }).click();
        await expect(page.getByText(locales[lang].lecture.viewer.page.replace('{{page}}', '1').replace('{{total}}', '2'))).toBeVisible();
      },
    },
    { name: 'lecture page: Word file', path: lectureUrl(docx), session: 'student', mock, setup: summaryShown },
    {
      name: 'lecture page: failed',
      path: lectureUrl(failed),
      session: 'student',
      mock,
      setup: async (page, lang) => {
        await expect(page.getByRole('heading', { level: 4, name: locales[lang].lecture.failed.title })).toBeVisible();
      },
    },
    {
      name: 'lecture page: late (Check again and Upload again in the preparing step)',
      path: lectureUrl(processing),
      session: 'student',
      mock: (api: MockApi, lang: Lang) => {
        const courses = mockCourses(api, sampleCourses(lang));
        const lectures = lecturePageLectures(lang, courseId, lecturePdf);
        lectures[3].created_at = new Date(Date.now() - 3 * 3_600_000).toISOString();
        mockLectures(api, courses, lectures);
      },
      setup: async (page, lang) => {
        await expect(page.getByRole('button', { name: locales[lang].lectures.checkAgain })).toBeVisible();
        await expect(page.getByRole('button', { name: locales[lang].lectures.replace.action, exact: true })).toBeVisible();
      },
    },
    {
      name: 'lecture page: summary ready while open (steps done, summary revealed)',
      path: lectureUrl(processing),
      session: 'student',
      mock: (api: MockApi, lang: Lang) => {
        const courses = mockCourses(api, sampleCourses(lang));
        const lectures = lecturePageLectures(lang, courseId, lecturePdf);
        lectures[3].summary = sampleSummary(lang);
        mockLectures(api, courses, lectures).nextStatus.set(lectures[3].lecture_id, ['READY']);
      },
      setup: async (page, lang) => {
        await expect(page.getByRole('region', { name: locales[lang].lecture.summary.table })).toBeVisible({ timeout: 10_000 });
        await page.waitForTimeout(600);
      },
    },
    {
      name: 'lecture page: processing',
      path: lectureUrl(processing),
      session: 'student',
      mock,
      setup: async (page, lang) => {
        await expect(page.getByText(locales[lang].lecture.progress.preparing)).toBeVisible();
      },
    },
  ];
}

function planCases(): PageCase[] {
  const today = localToday();
  const path = `/study-plans/${planId(3)}`;
  const over = (n: number) => makePlan({ n, today, start: -20, courses: [['Networks', -2]], tasks: [{ day: -9, status: 'missed' }] });
  const all = (lang: Lang) => [samplePlan(lang, today, 3), over(2), over(1)];
  return [
    { name: 'study plans (none)', path: '/study-plans', session: 'student', mock: (api, lang) => mockPlans(api, lang, []), setup: async (page, lang) => expect(page.getByText(planTexts[lang].empty.title)).toBeVisible() },
    {
      name: 'study plans: others, and the days of the current one could not be loaded',
      path: '/study-plans',
      session: 'student',
      mock: (api, lang) => mockPlans(api, lang, all(lang)).fail.push(planId(3)),
      setup: async (page, lang) => expect(page.getByText(planTexts[lang].planError)).toBeVisible(),
    },
    { name: 'study plans: none running', path: '/study-plans', session: 'student', mock: (api, lang) => mockPlans(api, lang, [over(2)]), setup: async (page, lang) => expect(page.getByText(planTexts[lang].noCurrent)).toBeVisible() },
    {
      name: 'a study plan: past days open, one task being saved, a deleted lecture, the menu open',
      path,
      session: 'student',
      mock: (api, lang) => Object.assign(mockPlans(api, lang, all(lang)), { deleted: [11], saveMs: 60_000 }),
      setup: async (page, lang) => {
        await page.getByRole('button', { name: planTexts[lang].past.title }).click();
        await page.locator('[data-task] > button').nth(1).click();
        await page.locator('[data-task] [aria-haspopup]').first().click();
        await expect(page.getByRole('menu')).toBeVisible();
      },
    },
    {
      name: 'a study plan on a phone: the progress and the exams open',
      path,
      session: 'student',
      viewport: { width: 375, height: 812 },
      mock: (api, lang) => mockPlans(api, lang, all(lang)),
      setup: async (page, lang) => {
        await page.getByRole('region', { name: planTexts[lang].progress.title }).getByRole('button').click();
        await expect(page.locator('[data-course]').last()).toBeVisible();
      },
    },
    {
      name: 'a study plan: a task that could not be saved',
      path,
      session: 'student',
      mock: (api, lang) => Object.assign(mockPlans(api, lang, all(lang)), { failSaves: true }),
      setup: async (page) => {
        await page.locator('[data-task] > button').nth(1).click();
        await expect(page.locator('[data-toast]')).toBeVisible();
      },
    },
    {
      name: 'a study plan: the past days open, and the menu of a task that is left',
      path,
      session: 'student',
      viewport: { width: 375, height: 812 },
      mock: (api, lang) => mockPlans(api, lang, [makePlan({ n: 3, today, start: -4, courses: [['Networks', 5]], tasks: [{ day: -2 }, { day: 0 }] })]),
      setup: async (page, lang) => {
        await page.getByRole('button', { name: planTexts[lang].past.title }).click();
        await page.locator('[data-task] [aria-haspopup]').last().click();
        await expect(page.getByRole('menuitem', { name: planTexts[lang].replan.offer })).toBeVisible();
      },
    },
    {
      name: 'study plans: the question before a delete',
      path: '/study-plans',
      session: 'student',
      viewport: { width: 375, height: 812 },
      mock: (api, lang) => mockPlans(api, lang, all(lang)),
      setup: async (page, lang) => {
        await page.locator('[data-plan] [aria-haspopup]').last().click();
        await page.getByRole('menuitem', { name: planTexts[lang].delete.action }).click();
        await expect(page.getByRole('alertdialog')).toBeVisible();
      },
    },
    {
      name: 'a study plan that is being deleted: its page, with Undo there and in the message',
      path,
      session: 'student',
      mock: (api, lang) => mockPlans(api, lang, all(lang)),
      setup: async (page, lang) => {
        await page.locator('main [aria-haspopup]').first().click();
        await page.getByRole('menuitem', { name: planTexts[lang].delete.action }).click();
        await page.getByRole('alertdialog').getByRole('button', { name: locales[lang].common.delete }).click();
        await expect(page).toHaveURL(/\/study-plans$/);
        await page.goBack();
        await expect(page.getByRole('main').getByRole('button', { name: locales[lang].lectures.delete.undo })).toBeVisible();
      },
    },
    ...[
      { name: 'the days before are not finished: the question', minutes: 60, width: 1440, text: (lang: Lang) => planTexts[lang].replan.stays },
      { name: 'the days before are not finished: too little time', minutes: 900, width: 375, press: true, text: (lang: Lang) => planTexts[lang].replan.enoughLong.split('{{time}}')[1] },
      { name: 'the days before are not finished: a time that is enough', minutes: 900, width: 375, press: true, take: true, text: (lang: Lang) => planTexts[lang].replan.fitsLong.split('{{time}}')[1] },
      { name: 'the days before are not finished: no time is enough', minutes: 3000, width: 1440, press: true, text: (lang: Lang) => planTexts[lang].replan.never },
    ].map(
      ({ name, minutes, width, press: pressed, take, text }): PageCase => ({
        name: `a study plan: ${name}`,
        path,
        session: 'student',
        viewport: { width, height: 812 },
        mock: (api, lang) => mockPlans(api, lang, [makePlan({ n: 3, today, start: -4, courses: [['Networks', 2], ['Databases', -1]], tasks: [{ day: -2, minutes }, { day: -3, course: 1 }, { day: 0 }] })]),
        setup: async (page, lang) => {
          await page.getByRole('button', { name: planTexts[lang].replan.offer }).first().click();
          if (pressed) await page.getByRole('dialog').getByRole('button', { name: planTexts[lang].replan.confirm, exact: true }).click();
          if (take) await page.getByRole('alert').getByRole('button').click();
          await expect(page.getByRole('dialog').getByText(text(lang))).toBeVisible();
        },
      }),
    ),
  ];
}

/** A new plan: the steps, what can be missing or refused, and every state of the wait. */
function newPlanCases(): PageCase[] {
  const today = localToday();
  const NEW = '/study-plans/new';
  const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
  const start = (set?: (control: PlanControl, lang: Lang) => void) => (api: MockApi, lang: Lang) => {
    const control = mockPlans(api, lang, []);
    mockNewPlan(api, lang, control);
    set?.(control, lang);
  };
  const draft = (change?: object) => (lang: Lang) => ({ [KEPT.draft]: readyDraft(lang, change) });
  const without = (lang: Lang) => readyDraft(lang).courses.map((course, i) => (i ? { ...course, exam: '' } : course));
  const askFor = (control: PlanControl, lang: Lang) =>
    control.server.handle('POST', '/api/study-plans/generate/', { start_date: today, daily_study_minutes: 120, courses: readyDraft(lang).courses.map((course) => ({ course_id: course.id, lecture_ids: course.lectures.map((lecture) => lecture.id), exam_date: course.exam, knowledge_level: course.level })) });
  /** Asked for so many minutes ago; `job`: what the service says about it. */
  const waiting = (name: string, minutes: number, job: object, text: (lang: Lang) => string): PageCase => ({
    name: `a new study plan: ${name}`,
    path: `/study-plans/jobs/${jobId(1)}`,
    session: 'student',
    mock: start((control, lang) => {
      askFor(control, lang);
      Object.assign(control.server.state.jobs[0], job);
    }),
    kept: (lang) => ({ ...draft()(lang), [KEPT.making]: { jobId: jobId(1), at: Date.now() - minutes * 60_000, lectures: 3, start: today, courseIds: [], before: [] } }),
    setup: async (page, lang) => expect(page.getByText(text(lang), { exact: true })).toBeVisible(),
  });
  const short = (days: number, required: number, missing: number) => ({ exam_date: shiftDay(today, days), required_minutes: required, available_minutes: required - missing, missing_minutes: missing });
  return [
    {
      name: 'a new study plan: the lectures, every course open, nothing chosen though Next was pressed',
      path: NEW,
      session: 'student',
      mock: start(),
      setup: async (page, lang) => {
        for (const i of [0, 1, 2, 3]) await page.locator('[data-course] h3 button').nth(i).click();
        await press(page, newPlanTexts[lang].next);
        await expect(page.getByText(newPlanTexts[lang].missing.lectures)).toBeVisible();
      },
    },
    { name: 'a new study plan: the choices from last time', path: NEW, session: 'student', mock: start(), kept: draft(), setup: async (page, lang) => expect(page.getByText(newPlanTexts[lang].kept.title)).toBeVisible() },
    {
      name: 'a new study plan: the time, with an own time out of range and an exam missing',
      path: `${NEW}?step=2`,
      session: 'student',
      viewport: { width: 375, height: 812 },
      mock: start(),
      kept: (lang) => draft({ minutes: 3, courses: without(lang) })(lang),
      setup: async (page, lang) => {
        await press(page, newPlanTexts[lang].next);
        await expect(page.getByText(newPlanTexts[lang].time.examProblems.missing)).toBeVisible();
      },
    },
    ...[1440, 375].map(
      (width): PageCase => ({
        name: `a new study plan: the calendar at ${width} px, with days that cannot be chosen`,
        path: `${NEW}?step=2`,
        session: 'student',
        viewport: { width, height: 812 },
        mock: start(),
        kept: draft(),
        setup: async (page, lang) => {
          await page.getByLabel(newPlanTexts[lang].time.start).click();
          await expect(page.getByRole('dialog').locator('[data-cursor]:not([inert] *)')).toBeVisible();
        },
      }),
    ),
    {
      name: 'a new study plan: the months of a year',
      path: `${NEW}?step=2`,
      session: 'student',
      mock: start(),
      kept: draft(),
      setup: async (page, lang) => {
        await page.getByLabel(newPlanTexts[lang].time.exam).first().click();
        await page.getByRole('dialog').locator('[aria-live]').click();
        await expect(page.getByRole('dialog').getByRole('button', { pressed: true })).toBeVisible();
      },
    },
    { name: 'a new study plan: the review', path: `${NEW}?step=3`, session: 'student', mock: start(), kept: draft(), setup: async (page, lang) => expect(page.getByRole('heading', { name: newPlanTexts[lang].review.title })).toBeVisible() },
    {
      name: 'a new study plan: a lecture is not ready',
      path: `${NEW}?step=3`,
      session: 'student',
      mock: start((control, lang) => void control.server.state.notReady.push(readyDraft(lang).courses[0].lectures[0].id)),
      kept: draft(),
      setup: async (page, lang) => {
        await press(page, newPlanTexts[lang].create);
        await expect(page.getByRole('button', { name: newPlanTexts[lang].notReady.without })).toBeVisible();
      },
    },
    waiting('waiting', 1, { status: 'processing' }, (lang) => newPlanTexts[lang].waiting.started),
    waiting('waiting for half an hour', 31, { status: 'processing' }, (lang) => newPlanTexts[lang].waiting.again),
    waiting('it could not be made', 1, { status: 'failed', error: 'x' }, (lang) => newPlanTexts[lang].failed.title),
    waiting('not enough time', 1, { status: 'insufficient_time', deadline_checks: [short(7, 1270, 430), short(12, 1500, 60)] }, (lang) => newPlanTexts[lang].noTime.title),
    waiting('the plan was deleted', 1, { status: 'completed', plan_id: planId(99) }, (lang) => newPlanTexts[lang].job.deleted),
    {
      name: 'a new study plan: the message on another page that it is ready',
      path: '/settings',
      session: 'student',
      mock: start((control, lang) => {
        askFor(control, lang);
        control.server.finish();
      }),
      kept: waiting('', 1, {}, () => '').kept,
      setup: async (page) => expect(page.locator('[data-toast]')).toBeVisible(),
    },
  ];
}
function quizCases(): PageCase[] {
  const path = quizUrl(sampleQuiz('en'));
  const withAnswers = (answers: string[], submitted = false) => (api: MockApi, lang: Lang) => {
    const quiz = sampleQuiz(lang);
    mockQuizzes(api, [quiz]).quiz.attempt(quiz, answers, submitted);
  };
  const ALL = ['right', DONT_KNOW, 'wrong', 'right', 'right'];
  return [
    {
      name: 'quiz: start',
      path,
      session: 'student',
      mock: (api, lang) => mockQuizzes(api, [sampleQuiz(lang)]),
      setup: async (page, lang) => expect(page.getByRole('button', { name: quizTexts[lang].start.start })).toBeVisible(),
    },
    {
      name: 'quiz: a question, sent back to it because it has no answer',
      path,
      session: 'student',
      mock: withAnswers(['right', DONT_KNOW]),
      setup: async (page, lang) => {
        await begin(page, lang);
        await page.getByRole('button', { name: quizTexts[lang].take.submit }).click();
        await expect(page.getByRole('radiogroup')).toBeVisible();
      },
    },
    {
      name: 'quiz: the list of questions on a phone',
      path,
      session: 'student',
      viewport: { width: 375, height: 667 },
      mock: withAnswers(['right', DONT_KNOW]),
      setup: async (page, lang) => {
        await begin(page, lang);
        await page.getByRole('button', { name: /3.*5/ }).click();
        await expect(page.getByRole('dialog', { name: quizTexts[lang].list.title })).toBeVisible();
      },
    },
    {
      name: 'quiz: the question before submitting',
      path,
      session: 'student',
      mock: withAnswers(ALL),
      setup: async (page, lang) => {
        await begin(page, lang);
        await page.getByRole('button', { name: quizTexts[lang].take.submit }).first().click();
        await expect(page.getByRole('alertdialog')).toBeVisible();
      },
    },
    {
      name: 'quiz: not found',
      path,
      session: 'student',
      mock: (api) => mockQuizzes(api, []),
      setup: async (page, lang) => expect(page.getByText(quizTexts[lang].notFound.title)).toBeVisible(),
    },
    {
      name: 'quiz result: after submitting, every question',
      path,
      session: 'student',
      mock: withAnswers(ALL),
      setup: async (page, lang) => {
        await begin(page, lang);
        await page.getByRole('button', { name: quizTexts[lang].take.submit }).first().click();
        await page.getByRole('button', { name: quizTexts[lang].submit.confirm, exact: true }).click();
        await expect(page.getByText(quizTexts[lang].result.review)).toBeVisible();
      },
    },
    {
      name: 'quiz result: opened later, with a question never answered',
      path: resultUrl(sampleQuiz('en'), attemptId(1)),
      session: 'student',
      mock: withAnswers(ALL.slice(0, 4), true),
      setup: async (page, lang) => expect(page.getByText(quizTexts[lang].result.unanswered, { exact: true }).first()).toBeVisible(),
    },
  ];
}

function creatingCases(): PageCase[] {
  const course = sampleCourses('en')[0];
  const path = `/courses/${course.course_id}`;
  const lecture = `${path}/lectures/${sampleLectures('en', course.course_id)[0].lecture_id}`;
  const lectures = (api: MockApi, lang: Lang, quizzes: ServerQuiz[] = []) => {
    const all = sampleLectures(lang, course.course_id).map((l, i) => ({ ...l, summary_status: 'READY' as const, summary: sampleSummary(lang), file: { ext: i === 2 ? ('doc' as const) : ('docx' as const), body: Buffer.from('x') } }));
    mockLectures(api, mockCourses(api, sampleCourses(lang)), all);
    return mockQuizzes(api, quizzes);
  };
  const pending = (lang: Lang, over: Partial<ServerQuiz>): ServerQuiz => ({ ...sampleQuiz(lang), questions: [], num_questions: 10, created_at: new Date().toISOString(), ...over });
  const everyState = (api: MockApi, lang: Lang) => {
    const [fresh, half, done] = [1, 2, 3].map((n) => sampleQuiz(lang, n));
    const { quiz } = lectures(api, lang, [fresh, half, done, pending(lang, { quiz_id: quizId(4), status: 'PENDING' }), pending(lang, { quiz_id: quizId(5), status: 'FAILED' })]);
    quiz.attempt(half, ['right']);
    quiz.attempt(done, ['right', 'right', 'right', 'right', 'wrong'], true);
  };
  const quizCase = (name: string, over: Partial<ServerQuiz>, shown: (lang: Lang) => string): PageCase => ({
    name,
    path: quizUrl(sampleQuiz('en')),
    session: 'student',
    mock: (api, lang) => mockQuizzes(api, [pending(lang, over)]),
    setup: async (page, lang) => expect(page.getByText(shown(lang))).toBeVisible(),
  });
  return [
    {
      name: 'new quiz: a topic is missing',
      path: lecture,
      session: 'student',
      mock: (api, lang) => lectures(api, lang),
      setup: async (page, lang) => {
        const t = quizTexts[lang].create;
        await page.getByRole('button', { name: locales[lang].lecture.quiz.action }).click();
        await page.getByRole('dialog').getByText(t.topic, { exact: true }).click();
        await page.getByRole('button', { name: t.submit }).click();
        await expect(page.getByText(t.topicMissing)).toBeVisible();
      },
    },
    {
      name: 'new quiz: several lectures, on a phone',
      path,
      session: 'student',
      viewport: { width: 375, height: 667 },
      mock: (api, lang) => lectures(api, lang),
      setup: async (page, lang) => {
        await page.getByRole('button', { name: locales[lang].course.quiz }).click();
        await expect(page.getByRole('dialog').getByRole('checkbox').first()).toBeVisible();
      },
    },
    {
      name: "a lecture's quizzes",
      path: lecture,
      session: 'student',
      mock: (api, lang) => {
        const [fresh, half, done] = [1, 2, 3].map((n) => sampleQuiz(lang, n));
        const { quiz } = lectures(api, lang, [fresh, half, done, pending(lang, { quiz_id: quizId(4), status: 'PENDING' })]);
        quiz.attempt(half, ['right']);
        quiz.attempt(done, ['right', 'right', 'right', 'right', 'wrong'], true);
      },
      setup: async (page, lang) => {
        const section = page.getByRole('region', { name: locales[lang].quizzesOf.title });
        await section.getByRole('button', { name: locales[lang].quizzesOf.all.replace('{{count}}', '4') }).click();
        await expect(section.getByRole('link')).toHaveCount(4);
      },
    },
    quizCase('quiz: being prepared', { status: 'PENDING' }, (lang) => quizTexts[lang].preparing.queued),
    quizCase('quiz: very late', { status: 'PENDING', created_at: '2026-01-01T00:00:00Z' }, (lang) => quizTexts[lang].preparing.late),
    quizCase('quiz: failed, its topic was not found', { status: 'FAILED', source: 'SCOPE' }, (lang) => quizTexts[lang].failed.topic),
    quizCase('quiz: failed, a file without text', { status: 'FAILED', source: 'FILE', lecture_id: null, course_id: null, error_code: 'no_text_found' }, (lang) => quizTexts[lang].problems.noText),
    {
      name: 'quizzes: every state, with a menu open',
      path: '/quizzes',
      session: 'student',
      mock: everyState,
      setup: async (page, lang) => {
        await page.getByRole('button', { name: new RegExp(locales[lang].common.optionsFor.replace('{{name}}', '')) }).first().click();
        await expect(page.getByRole('menu')).toBeVisible();
      },
    },
    { name: 'quizzes: none yet', path: '/quizzes', session: 'student', mock: (api) => mockQuizzes(api, []), setup: async (page, lang) => expect(page.getByText(quizTexts[lang].page.empty)).toBeVisible() },
    {
      name: 'quizzes: searched, nothing found',
      path: '/quizzes?q=zzz',
      session: 'student',
      mock: (api, lang) => void lectures(api, lang, Array.from({ length: 10 }, (_, i) => sampleQuiz(lang, i + 1))),
      setup: async (page, lang) => expect(page.getByText(quizTexts[lang].filter.nothing)).toBeVisible(),
    },
    {
      name: 'quizzes: the courses to choose from, on a phone',
      path: '/quizzes?course=file',
      session: 'student',
      viewport: { width: 375, height: 667 },
      mock: (api, lang) => {
        const files = { source: 'FILE' as const, lecture_id: null, course_id: null };
        void lectures(api, lang, Array.from({ length: 10 }, (_, i) => ({ ...sampleQuiz(lang, i + 1), ...(i > 6 && files) })));
      },
      setup: async (page, lang) => {
        await expect(page.locator('[data-quiz-link]')).toHaveCount(3);
        await page.getByRole('button', { name: new RegExp(`^${quizTexts[lang].filter.course}`) }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
      },
    },
    { name: 'progress: nothing finished yet', path: '/progress', session: 'student', mock: (api) => mockQuizzes(api, []), setup: async (page, lang) => expect(page.getByText(progressTexts[lang].empty)).toBeVisible() },
    {
      name: 'progress: results, a deleted lecture',
      path: '/progress',
      session: 'student',
      mock: (api, lang) => fillProgress(lectures(api, lang), lang, sampleLectures(lang, course.course_id)[0]),
      setup: async (page, lang) => {
        await expect(page.getByText(progressTexts[lang].lectures.deleted)).toBeVisible();
        await expect(page.getByRole('slider')).toBeAttached();
      },
    },
    {
      name: 'progress: a part that did not load',
      path: '/progress',
      session: 'student',
      mock: (api, lang) => {
        fillProgress(lectures(api, lang), lang, sampleLectures(lang, course.course_id)[0]);
        api.on('GET /api/quiz/review-topics/', (route) => fulfillJson(route, 400, {}));
      },
      setup: async (page, lang) => expect(page.getByText(progressTexts[lang].topics.loadError)).toBeVisible(),
    },
    {
      name: 'progress: a topic that knows its lecture',
      path: '/progress',
      session: 'student',
      mock: (api, lang) => fillProgress(lectures(api, lang), lang, sampleLectures(lang, course.course_id)[0]),
      setup: async (page, lang) => {
        await page.getByText(progressTexts[lang].topics.test, { exact: true }).first().click();
        await expect(page.getByRole('dialog').getByRole('button', { name: quizTexts[lang].create.submit })).toBeVisible();
      },
    },
    {
      name: 'progress: which lecture is the topic in (an older Quiz service)',
      path: '/progress',
      session: 'student',
      mock: (api, lang) => {
        const quizzes = lectures(api, lang);
        fillProgress(quizzes, lang, sampleLectures(lang, course.course_id)[0]);
        quizzes.quiz.state.topicLectures = false;
      },
      setup: async (page, lang) => {
        await page.getByText(progressTexts[lang].topics.test, { exact: true }).first().click();
        await expect(page.getByRole('dialog').getByRole('listitem')).toHaveCount(4);
      },
    },
    ...(['ANTIVIRUS_TIMEOUT', 'MALICIOUS_FILE'] as const).map((reason): PageCase => ({
      name: `upload dialog: ${reason}`,
      path,
      session: 'student',
      mock: (api, lang) => {
        lectures(api, lang);
        api.on('POST /api/courses/:id/lectures/upload/', (route) => fulfillJson(route, reason === 'MALICIOUS_FILE' ? 422 : 504, { error: 'x', reason }));
      },
      setup: async (page, lang) => {
        const m = locales[lang];
        await page.getByRole('button', { name: m.lectures.upload.action, exact: true }).filter({ visible: true }).first().click();
        await page.locator('dialog input[type=file]').setInputFiles({ name: 'a.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 x') });
        await page.getByRole('button', { name: m.lectures.upload.submit, exact: true }).click();
        await expect(page.getByText(reason === 'MALICIOUS_FILE' ? m.errors.fileUnsafe : m.errors.fileScanSlow)).toBeVisible();
      },
    })),
    {
      name: 'quizzes: before deleting one',
      path: '/quizzes',
      session: 'student',
      mock: everyState,
      setup: async (page, lang) => {
        await page.getByRole('button', { name: new RegExp(locales[lang].common.optionsFor.replace('{{name}}', '')) }).first().click();
        await page.getByRole('menuitem').click();
        await expect(page.getByRole('alertdialog')).toBeVisible();
      },
    },
    {
      name: 'new quiz: what it is made from',
      path: '/quizzes',
      session: 'student',
      mock: everyState,
      setup: async (page, lang) => {
        await page.getByRole('button', { name: quizTexts[lang].create.title }).click();
        await expect(page.getByRole('button', { name: new RegExp(quizTexts[lang].new.fileSource) })).toBeVisible();
      },
    },
    {
      name: 'new quiz: a file is chosen',
      path: '/quizzes',
      session: 'student',
      mock: (api) => void mockQuizzes(api, []),
      setup: async (page, lang) => {
        await page.getByRole('button', { name: quizTexts[lang].page.first }).click();
        await page.getByRole('button', { name: new RegExp(quizTexts[lang].new.fileSource) }).click();
        await page.locator('input[type=file]').setInputFiles({ name: 'a.pdf', mimeType: 'application/pdf', buffer: Buffer.from('x') });
        await expect(page.getByText('a.pdf')).toBeVisible();
      },
    },
    {
      name: 'new quiz: a file that was refused, on a phone',
      path: '/quizzes',
      session: 'student',
      viewport: { width: 375, height: 667 },
      mock: (api) => void (mockQuizzes(api, []).refuseFile = 'MALICIOUS_FILE'),
      setup: async (page, lang) => {
        await page.getByRole('button', { name: quizTexts[lang].page.first }).click();
        await page.getByRole('button', { name: new RegExp(quizTexts[lang].new.fileSource) }).click();
        await page.locator('input[type=file]').setInputFiles({ name: 'a.pdf', mimeType: 'application/pdf', buffer: Buffer.from('x') });
        await page.getByRole('button', { name: quizTexts[lang].create.submit }).click();
        await expect(page.getByText(quizTexts[lang].problems.unsafe)).toBeVisible();
      },
    },
  ];
}

for (const lang of ['ar', 'en'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    for (const c of CASES) {
      test(`axe: ${c.name} — ${lang} ${theme}`, async ({ page }) => {
        await scan(page, c, lang, theme);
      });
    }
  }
}

async function scan(page: Page, c: PageCase, lang: Lang, theme: Theme) {
  const api = await mockApi(page);
  c.mock?.(api, lang);
  if (c.viewport) await page.setViewportSize(c.viewport);
  const token = c.session === 'admin' ? makeToken(ADMIN.username, 'ADMIN') : c.session ? makeToken('sara') : undefined;
  await prepare(page, { lang, theme, token, pendingEmail: c.pendingSignup ? 'sara@example.com' : undefined });
  if (c.name.startsWith('error page')) {
    // Simulate a deploy that removed an old chunk: the lazy 404 page cannot load.
    await page.route('**/assets/NotFoundPage-*.js', (route) => route.abort());
  }
  for (const [key, value] of Object.entries(c.kept?.(lang) ?? {})) await keep(page, key, value);
  await page.goto(c.path);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  if (c.name.startsWith('error page')) {
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(locales[lang].errorPage.title);
  }
  await c.setup?.(page, lang);
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  await expect(page.locator('html')).toHaveAttribute('lang', lang);

  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const summary = results.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
  expect(summary).toEqual([]);
  expect(api.unhandled).toEqual([]);
}
