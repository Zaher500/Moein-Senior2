import type { Page } from '@playwright/test';
import plansAr from '../src/features/plans/locales/ar.json' with { type: 'json' };
import plansEn from '../src/features/plans/locales/en.json' with { type: 'json' };
import { createPlanServer, planLectures, type ServerPlan } from '../src/test/planServer';
import { makeToken, mockApi, prepare, type Lang, type MockApi, type Theme } from './support';

export const planTexts = { ar: plansAr.studyPlans, en: plansEn.studyPlans };

export interface PlanControl {
  server: ReturnType<typeof createPlanServer>;
  /** How long a change takes. */
  saveMs: number;
  /** Refuse changes, or the calls whose path contains one of these. */
  failSaves: boolean;
  fail: string[];
  /** Numbers of lectures that were deleted. */
  deleted: number[];
}

/** An in-memory Study plan service in place of the gateway. */
export function mockPlans(api: MockApi, lang: Lang, plans: ServerPlan[]): PlanControl {
  const control: PlanControl = { server: createPlanServer(plans), saveMs: 0, failSaves: false, fail: [], deleted: [] };
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  for (const key of ['GET /api/study-plans/', 'GET /api/study-plans/:id/', 'PATCH /api/study-plans/:id/tasks/:task/']) {
    api.on(key, async (route, body) => {
      const [method, path] = [route.request().method(), new URL(route.request().url()).pathname];
      const save = method === 'PATCH';
      if (save && control.saveMs) await wait(control.saveMs);
      const refused = (save && control.failSaves) || control.fail.some((part) => path.includes(part));
      const reply = refused ? { status: 400, body: {} } : control.server.handle(method, path, body)!;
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
