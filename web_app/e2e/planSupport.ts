import { expect, type Locator, type Page } from '@playwright/test';
import plansAr from '../src/features/plans/locales/ar.json' with { type: 'json' };
import plansEn from '../src/features/plans/locales/en.json' with { type: 'json' };
import newAr from '../src/features/plans/locales/new.ar.json' with { type: 'json' };
import newEn from '../src/features/plans/locales/new.en.json' with { type: 'json' };
import { formatDay } from '../src/shared/lib/days';
import { createPlanServer, planLectures, shiftDay, type PlanReply, type ServerPlan } from '../src/test/planServer';
import { fulfillJson, makeToken, mockApi, mockCourses, mockLectures, prepare, type Lang, type LectureStatus, type MockApi, type MockCourse, type MockLecture, type Theme } from './support';

export const planTexts = { ar: plansAr.studyPlans, en: plansEn.studyPlans };
export const newPlanTexts = { ar: newAr.newPlan, en: newEn.newPlan };

export interface PlanControl {
  server: ReturnType<typeof createPlanServer>;
  /** How long a change takes. */
  saveMs: number;
  /** Refuse changes, or the calls whose path contains one of these. */
  failSaves: boolean;
  fail: string[];
  /** Numbers of lectures that were deleted. */
  deleted: number[];
  /** Another answer than the service's, or none at all. Called with "POST /api/...". */
  instead?: (call: string) => PlanReply | 'lost' | void | Promise<void>;
}

/** An in-memory Study plan service in place of the gateway. */
export function mockPlans(api: MockApi, lang: Lang, plans: ServerPlan[]): PlanControl {
  const control: PlanControl = { server: createPlanServer(plans), saveMs: 0, failSaves: false, fail: [], deleted: [] };
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  for (const key of ['GET /api/study-plans/', 'GET /api/study-plans/:id/', 'PATCH /api/study-plans/:id/tasks/:task/', 'DELETE /api/study-plans/:id/delete/', 'POST /api/study-plans/generate/', 'GET /api/study-plans/jobs/:id/', 'POST /api/study-plans/:id/replan/']) {
    api.on(key, async (route, body) => {
      const [method, path] = [route.request().method(), new URL(route.request().url()).pathname];
      const save = method === 'PATCH';
      if (save && control.saveMs) await wait(control.saveMs);
      const instead = await control.instead?.(`${method} ${path}`);
      if (instead === 'lost') return route.abort('connectionreset');
      const refused = (save && control.failSaves) || control.fail.some((part) => path.includes(part));
      const reply = instead ?? (refused ? { status: 400, body: {} } : control.server.handle(method, path, body)!);
      if (reply.status === 204) return route.fulfill({ status: 204 });
      await route.fulfill({ status: reply.status, contentType: 'application/json', body: JSON.stringify(reply.body) }).catch(() => {});
    });
  }
  api.on('GET /api/lectures/names/', (route) => {
    const ids = new URL(route.request().url()).searchParams.get('ids')!.split(',');
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ lectures: planLectures(lang, ids, control.deleted) }) });
  });
  return control;
}

export async function setupPlans(page: Page, lang: Lang, plans: ServerPlan[], theme: Theme = 'light') {
  const api = await mockApi(page);
  await prepare(page, { lang, theme, token: makeToken('sara') });
  return { api, control: mockPlans(api, lang, plans), t: planTexts[lang] };
}

/** The day on the clock of this machine (the browser has the same one). */
export function localToday(date = new Date()) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

// ---- A new plan -------------------------------------------------------------------------------------------------

const NAMES = {
  ar: [
    ['هندسة البرمجيات', ['مقدمة في هندسة المتطلبات', 'نماذج دورة حياة البرمجيات', 'Functional and non-functional requirements, with examples from real projects', 'مخططات UML والتصميم', 'اختبار الوحدات والتكامل']],
    ['قواعد البيانات', ['الفهرسة وبنية B+ Tree', 'التطبيع حتى الشكل الثالث (3NF)', 'المعاملات والتحكم بالتزامن']],
    ['الذكاء الاصطناعي', ['الشبكات العصبية']],
    ['شبكات الحاسب', []],
  ],
  en: [
    ['Software Engineering', ['Introduction to requirements engineering', 'Software life cycle models', 'أنواع المتطلبات مع أمثلة من مشاريع حقيقية', 'UML diagrams and design', 'Unit and integration testing']],
    ['Databases', ['Indexing and B+ trees', 'Normalization up to third normal form (3NF)', 'Transactions and concurrency control']],
    ['Artificial Intelligence', ['Neural networks']],
    ['Computer Networks', []],
  ],
} as const;

/** Four courses: one with a failed and a new lecture, one with three ready ones, one that is being prepared, an empty one. */
export function coursesToStudy(lang: Lang): { courses: MockCourse[]; lectures: MockLecture[] } {
  const states: Record<string, LectureStatus> = { '0-3': 'FAILED', '0-4': 'PROCESSING', '2-0': 'PENDING' };
  const id = (group: string, n: number) => `${group}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const all = NAMES[lang].map(([course_name, names], c) => {
    const course_id = id('1', c + 1);
    const lectures = names.map((lecture_name, l): MockLecture => {
      const summary_status = states[`${c}-${l}`] ?? 'READY';
      const isNew = summary_status === 'PROCESSING' || summary_status === 'PENDING';
      return { lecture_id: id('3', c * 10 + l + 1), course_id, lecture_name, summary_status, created_at: isNew ? new Date().toISOString() : new Date(Date.UTC(2026, 10, 2 + l, 9)).toISOString() };
    });
    return { course: { course_id, course_name, course_teacher: '', lecture_count: lectures.length, lectures: [], created_at: new Date(Date.UTC(2026, 10, 9 - c, 9)).toISOString() }, lectures };
  });
  return { courses: all.map(({ course }) => course), lectures: all.flatMap(({ lectures }) => lectures) };
}

/** The student id in the names of what the browser keeps. */
export const KEPT = { draft: 'moein.plan.draft.id-sara', making: 'moein.plan.making.id-sara' };

export async function setupNewPlan(page: Page, lang: Lang, theme: Theme = 'light', plans: ServerPlan[] = []) {
  const { api, control } = await setupPlans(page, lang, plans, theme);
  const study = mockNewPlan(api, lang, control);
  return { api, control, study, t: newPlanTexts[lang], plansT: planTexts[lang] };
}

export function mockNewPlan(api: MockApi, lang: Lang, control: PlanControl) {
  const study = coursesToStudy(lang);
  mockLectures(api, mockCourses(api, study.courses), study.lectures);
  api.on('GET /api/lectures/names/', (route) => {
    const ids = new URL(route.request().url()).searchParams.get('ids')!.split(',');
    const lectures = study.lectures.filter((lecture) => ids.includes(lecture.lecture_id)).map(({ lecture_id, lecture_name, course_id }) => ({ lecture_id, lecture_name, course_id, course_name: study.courses.find((course) => course.course_id === course_id)!.course_name }));
    return fulfillJson(route, 200, { lectures });
  });
  for (const course of study.courses) control.server.state.names.set(course.course_id, course.course_name);
  return study;
}

/** Choices that are complete: two lectures of the first course, one of the second. */
export function readyDraft(lang: Lang, change: object = {}) {
  const { courses, lectures } = coursesToStudy(lang);
  const pick = (c: number, ...at: number[]) => at.map((l) => lectures.filter((lecture) => lecture.course_id === courses[c].course_id)[l]).map(({ lecture_id, lecture_name }) => ({ id: lecture_id, name: lecture_name }));
  const course = (c: number, exam: number, level: string, ...at: number[]) => ({ id: courses[c].course_id, name: courses[c].course_name, lectures: pick(c, ...at), exam: shiftDay(localToday(), exam), level });
  return { start: null, minutes: 120, courses: [course(0, 12, 'intermediate', 0, 2), course(1, 7, 'beginner', 0)], ...change };
}

/** Put there before the page starts, on the first document only. */
export const keep = (page: Page, key: string, value: object) =>
  page.addInitScript(
    ([name, text]) => {
      if (sessionStorage.getItem(`e2e.${name}`)) return;
      sessionStorage.setItem(`e2e.${name}`, '1');
      localStorage.setItem(name, text);
    },
    [key, JSON.stringify(value)] as const,
  );

/**
 * The page asks again when it is looked at again: no need to wait for its own rhythm. Twice, because the first time is
 * left out while a question is still on its way, and that one may bring the state of before.
 */
export async function askAgain(page: Page) {
  for (const pause of [300, 0]) {
    await page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange', { bubbles: true })));
    await page.waitForTimeout(pause);
  }
}

/** The plan was asked for so many minutes ago. */
export const olderBy = (page: Page, minutes: number) =>
  page.evaluate(
    ([key, by]) => {
      const making = JSON.parse(localStorage.getItem(key)!);
      localStorage.setItem(key, JSON.stringify({ ...making, at: making.at - Number(by) * 60_000 }));
      window.dispatchEvent(new StorageEvent('storage', { key }));
    },
    [KEPT.making, String(minutes)] as const,
  );

/** From the review to the waiting page. */
export async function createFromReview(page: Page, lang: Lang) {
  await keep(page, KEPT.draft, readyDraft(lang));
  await page.goto('/study-plans/new?step=3');
  await page.getByRole('button', { name: newPlanTexts[lang].create }).click();
  await expect(page).toHaveURL(/\/study-plans\/jobs\//);
}

/** Chooses a day in the calendar of a date field: the month over the list of months, however far it is. */
export async function pickDate(page: Page, field: Locator, day: string) {
  await field.click();
  const calendar = page.getByRole('dialog');
  await pickInCalendar(calendar, day);
  await expect(calendar).toHaveCount(0);
}
async function pickInCalendar(calendar: Locator, day: string) {
  const next = calendar.getByRole('button', { name: /^(Next month|الشهر التالي)$/ });
  const target = calendar.locator(`:not([inert] *)[data-day="${day}"]`);
  for (let turns = 0; !(await target.count()) && turns < 14; turns++) await next.click();
  await target.click();
}
/** The date a field shows, in words. */
export const written = (lang: Lang, day: string) => formatDay(day, lang, 'long');
