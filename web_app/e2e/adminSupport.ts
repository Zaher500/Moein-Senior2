import type { Page } from '@playwright/test';
import ar from '../src/features/admin/locales/ar.json' with { type: 'json' };
import en from '../src/features/admin/locales/en.json' with { type: 'json' };
import logsAr from '../src/features/admin/locales/logs.ar.json' with { type: 'json' };
import logsEn from '../src/features/admin/locales/logs.en.json' with { type: 'json' };
import { adminServer, fillAdmin, makeAdmin, type ServerAdmin } from '../src/test/adminServer';
import { fulfillJson, makeToken, mockApi, prepare, type Lang, type MockApi, type Theme } from './support';

export const adminTexts = { ar: ar.adminPanel, en: en.adminPanel } as const;
export const logTexts = { ar: logsAr.adminLogs, en: logsEn.adminLogs } as const;
const COURSE = '/api/courses/admin/:id/';
const COURSES = [
  ...['GET', 'POST'].flatMap((method) => [`${method} /api/courses/admin/students/:id/`, `${method} ${COURSE}lectures/`]),
  ...['GET', 'PATCH', 'DELETE'].flatMap((method) => [`${method} ${COURSE}`, `${method} ${COURSE}lectures/:lid/`]),
  `GET ${COURSE}lectures/:lid/file/`,
];
export const BOSS = { username: 'boss', email: 'boss@example.com' };

/** The admin side of the Account and Course services, in memory. `pdf`: what every PDF lecture holds. */
export function mockAdmin(api: MockApi, me: Partial<ServerAdmin> = {}, students = 45, pdf: Buffer = Buffer.from('%PDF-1.7 e2e')) {
  const service = fillAdmin(adminServer(makeAdmin(99, { ...BOSS, role: 'MAIN_ADMIN', ...me })), students);
  const token = () => makeToken(service.me.username, service.me.role, service.me.user_id);
  for (const key of ['GET /api/me/', 'POST /api/login/', 'PATCH /api/edit/', 'POST /api/admin/change-password/', 'GET /api/admin/list/', 'POST /api/admin/create/', 'GET /api/admin/students/', 'GET /api/admin/students/:id/', 'PATCH /api/admin/students/:id/', 'PATCH /api/admin/students/:id/deactivate/', 'PATCH /api/admin/students/:id/reactivate/', 'PATCH /api/admin/:id/edit/', 'PATCH /api/admin/:id/permissions/', 'PATCH /api/admin/:id/deactivate/', 'PATCH /api/admin/:id/reactivate/', 'GET /api/admin/audit-logs/', 'GET /api/admin/student-upload-audit-logs/', 'GET /api/notifications/failed-otps/', ...COURSES]) {
    api.on(key, (route, json) => {
      const form = route.request().postDataBuffer()?.toString('utf8') ?? '';
      const body = form.startsWith('--') ? { lecture_name: form.match(/name="lecture_name"\r\n\r\n([^\r]*)/)?.[1] } : json;
      const answer = service.answer(route.request().method(), new URL(route.request().url()), body);
      if (!answer) return route.abort();
      if (answer.file) return route.fulfill({ body: answer.file === 'application/pdf' ? pdf : 'PK docx', contentType: answer.file });
      const reply = answer.body as Record<string, unknown>;
      if ('token' in reply) service.ended = false; // a new login
      return fulfillJson(route, answer.status, 'token' in reply ? { ...reply, token: token() } : reply);
    });
  }
  return Object.assign(service, { token });
}

export async function openAdmin(page: Page, path: string, { lang = 'ar', theme = 'light', me, students, pdf }: { lang?: Lang; theme?: Theme; me?: Partial<ServerAdmin>; students?: number; pdf?: Buffer } = {}) {
  const api = await mockApi(page);
  const service = mockAdmin(api, me, students, pdf);
  await prepare(page, { lang, theme, token: service.token() });
  await page.goto(path);
  await page.getByRole('heading', { level: 1 }).waitFor();
  return { api, service, t: adminTexts[lang] };
}
