import type { Page } from '@playwright/test';
import ar from '../src/features/settings/locales/ar.json' with { type: 'json' };
import en from '../src/features/settings/locales/en.json' with { type: 'json' };
import { accountServer } from '../src/test/accountServer';
import { fulfillJson, STUDENT, type MockApi } from './support';

export const settingsTexts = { ar: ar.settings, en: en.settings } as const;

/** The Account service for Settings, in memory. */
export function mockAccount(api: MockApi) {
  const server = accountServer({ user_id: `id-${STUDENT.username}`, username: STUDENT.username, email: STUDENT.email }, STUDENT.password);
  for (const request of ['GET /api/me/', 'POST /api/login/', 'POST /api/google-login/', 'PATCH /api/edit/', 'DELETE /api/delete/']) {
    api.on(request, (route, body) => {
      const answer = server.answer(request, body);
      return answer ? fulfillJson(route, answer.status, answer.body) : route.abort();
    });
  }
  return server;
}

export const field = (page: Page, name: string) => page.locator(`#settings-${name}`);
