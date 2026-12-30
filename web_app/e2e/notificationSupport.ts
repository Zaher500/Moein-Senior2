import { expect, type Page } from '@playwright/test';
import ar from '../src/features/notifications/locales/ar.json' with { type: 'json' };
import en from '../src/features/notifications/locales/en.json' with { type: 'json' };
import { notificationServer } from '../src/test/notificationServer';
import { fulfillJson, makeToken, mockApi, mockCourses, prepare, sampleCourses, STUDENT, type Lang, type MockApi, type Theme } from './support';

export const bellTexts = { ar: ar.notifications, en: en.notifications } as const;
export const LIST = 'GET /api/notifications/user-notifications/';
export const MARK = 'POST /api/notifications/mark-as-read/';

/** The Notification service, in memory. */
export function mockNotifications(api: MockApi) {
  const server = notificationServer();
  for (const request of [LIST, MARK]) {
    api.on(request, (route, body) => {
      const answer = server.answer(request.split(' ')[0], body);
      return fulfillJson(route, answer.status, answer.body);
    });
  }
  return server;
}

/** The app with the bell in its header. */
export async function openWithBell(page: Page, { lang = 'en', theme = 'light', path = '/', fill }: { lang?: Lang; theme?: Theme; path?: string; fill?: (service: ReturnType<typeof mockNotifications>) => void } = {}) {
  const api = await mockApi(page);
  const service = mockNotifications(api);
  mockCourses(api, sampleCourses(lang));
  fill?.(service);
  await prepare(page, { lang, theme, token: makeToken(STUDENT.username) });
  await page.goto(path);
  const s = bellTexts[lang];
  const bell = page.locator('header').getByRole('button', { name: new RegExp(`^${s.title}`) });
  await expect(bell).toBeVisible();
  return { api, service, s, bell, badge: bell.locator('[data-count]:not([data-leaving])'), lines: page.locator('li a').filter({ has: page.locator('span.rounded-full') }) };
}
