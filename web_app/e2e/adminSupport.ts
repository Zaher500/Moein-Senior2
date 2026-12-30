import type { Page } from '@playwright/test';
import ar from '../src/features/admin/locales/ar.json' with { type: 'json' };
import en from '../src/features/admin/locales/en.json' with { type: 'json' };
import logsAr from '../src/features/admin/locales/logs.ar.json' with { type: 'json' };
import logsEn from '../src/features/admin/locales/logs.en.json' with { type: 'json' };
import { adminServer, fillAdmin, makeAdmin, type ServerAdmin } from '../src/test/adminServer';
import { fulfillJson, makeToken, mockApi, prepare, type Lang, type MockApi, type Theme } from './support';

export const adminTexts = { ar: ar.adminPanel, en: en.adminPanel } as const;
export const logTexts = { ar: logsAr.adminLogs, en: logsEn.adminLogs } as const;
export const BOSS = { username: 'boss', email: 'boss@example.com' };

/** The admin side of the Account service, in memory. */
export function mockAdmin(api: MockApi, me: Partial<ServerAdmin> = {}, students = 45) {
  const service = fillAdmin(adminServer(makeAdmin(99, { ...BOSS, role: 'MAIN_ADMIN', ...me })), students);
  const token = () => makeToken(service.me.username, service.me.role, service.me.user_id);
  for (const key of ['GET /api/me/', 'POST /api/login/', 'PATCH /api/edit/', 'POST /api/admin/change-password/', 'GET /api/admin/list/', 'POST /api/admin/create/', 'GET /api/admin/students/', 'GET /api/admin/students/:id/', 'PATCH /api/admin/students/:id/', 'PATCH /api/admin/students/:id/deactivate/', 'PATCH /api/admin/students/:id/reactivate/', 'PATCH /api/admin/:id/edit/', 'PATCH /api/admin/:id/permissions/', 'PATCH /api/admin/:id/deactivate/', 'PATCH /api/admin/:id/reactivate/', 'GET /api/admin/audit-logs/', 'GET /api/admin/student-upload-audit-logs/', 'GET /api/notifications/failed-otps/']) {
    api.on(key, (route, body) => {
      const answer = service.answer(route.request().method(), new URL(route.request().url()), body);
      if (!answer) return route.abort();
      const reply = answer.body as Record<string, unknown>;
      if ('token' in reply) service.ended = false; // a new login
      return fulfillJson(route, answer.status, 'token' in reply ? { ...reply, token: token() } : reply);
    });
  }
  return Object.assign(service, { token });
}

export async function openAdmin(page: Page, path: string, { lang = 'ar', theme = 'light', me, students }: { lang?: Lang; theme?: Theme; me?: Partial<ServerAdmin>; students?: number } = {}) {
  const api = await mockApi(page);
  const service = mockAdmin(api, me, students);
  await prepare(page, { lang, theme, token: service.token() });
  await page.goto(path);
  await page.getByRole('heading', { level: 1 }).waitFor();
  return { api, service, t: adminTexts[lang] };
}
