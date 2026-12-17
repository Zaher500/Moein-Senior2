import type { Page, Route } from '@playwright/test';
import ar from '../src/i18n/locales/ar.json' with { type: 'json' };
import en from '../src/i18n/locales/en.json' with { type: 'json' };

export const locales = { ar, en } as const;
export type Lang = keyof typeof locales;
export type Theme = 'light' | 'dark';

export const OTP = '482915';
export const STUDENT = { username: 'sara', password: 'secret1', email: 'sara@example.com' };
export const ADMIN = { username: 'admin', password: 'admin-pass' };

type Role = 'STUDENT' | 'ADMIN' | 'MAIN_ADMIN';

/** An unsigned JWT with the claims the Account service puts in real ones (the UI only decodes it). */
export function makeToken(username: string, role: Role = 'STUDENT', userId = `id-${username}`): string {
  const now = Math.floor(Date.now() / 1000);
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const payload = { sub: userId, username, role, token_version: 1, iat: now, exp: now + 24 * 3600 };
  return `${part({ alg: 'HS256', typ: 'JWT' })}.${part(role === 'STUDENT' ? { ...payload, student_id: `s-${userId}` } : payload)}.e2e`;
}

function userFromToken(token: string | undefined) {
  if (!token) return null;
  try {
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    return {
      user: {
        user_id: claims.sub,
        username: claims.username,
        email: `${claims.username}@example.com`,
        phone: '',
        role: claims.role,
        must_change_password: false,
      },
      student: claims.role === 'STUDENT' ? { student_id: claims.student_id } : null,
    };
  } catch {
    return null;
  }
}

type Handler = (route: Route, body: Record<string, unknown>) => Promise<void> | void;

export interface MockApi {
  /** Override one endpoint, e.g. `api.on('GET /api/me/', ...)`. */
  on(key: string, handler: Handler): void;
  /** Requests that had no mock (should stay empty). */
  unhandled: string[];
  calls: string[];
}

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/** Mocks the gateway inside the browser. Nothing reaches a real backend. */
export async function mockApi(page: Page): Promise<MockApi> {
  const handlers = new Map<string, Handler>();
  const api: MockApi = { on: (key, handler) => handlers.set(key, handler), unhandled: [], calls: [] };

  handlers.set('POST /api/login/', (route, body) => {
    if (body.username === ADMIN.username && body.password === ADMIN.password) {
      const token = makeToken(ADMIN.username, 'ADMIN');
      return json(route, 200, { message: 'Login successful', token, ...userFromToken(token) });
    }
    if (body.password === STUDENT.password && typeof body.username === 'string' && body.username) {
      const token = makeToken(body.username);
      return json(route, 200, { message: 'Login successful', token, ...userFromToken(token) });
    }
    return json(route, 401, { non_field_errors: ['Invalid username or password'] });
  });
  handlers.set('GET /api/me/', (route) => {
    const token = route.request().headers().authorization?.replace(/^Bearer /, '');
    const me = userFromToken(token);
    return me ? json(route, 200, me) : json(route, 401, { error: 'Token invalid or revoked' });
  });
  handlers.set('POST /api/signup/', (route, body) => json(route, 200, { message: 'OTP sent successfully', email: body.email }));
  handlers.set('POST /api/verify-otp/', (route, body) =>
    body.otp === OTP
      ? json(route, 201, { message: 'Account created successfully', user: { user_id: 'id-new', username: 'x', email: body.email } })
      : json(route, 400, { error: 'Invalid OTP' }),
  );
  handlers.set('POST /api/resend-otp/', (route, body) => json(route, 200, { message: 'OTP resent successfully', email: body.email }));

  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const key = `${request.method()} ${new URL(request.url()).pathname}`;
    api.calls.push(key);
    const handler = handlers.get(key);
    if (!handler) {
      api.unhandled.push(key);
      return json(route, 501, { error: `No e2e mock for ${key}` });
    }
    let body: Record<string, unknown> = {};
    try {
      body = (request.postDataJSON() as Record<string, unknown>) ?? {};
    } catch {
      // not JSON
    }
    return handler(route, body);
  });
  return api;
}

/** Language, theme and (optionally) a stored session, applied before any page script runs. */
export async function prepare(page: Page, opts: { lang?: Lang; theme?: Theme; token?: string; pendingEmail?: string } = {}) {
  await page.addInitScript(
    ({ lang, theme, token, pendingEmail }) => {
      // Only on the first document of the test, so reload checks see what the app saved.
      if (sessionStorage.getItem('e2e.prepared')) return;
      sessionStorage.setItem('e2e.prepared', '1');
      localStorage.setItem('moein.prefs', JSON.stringify({ lang, theme }));
      if (token) localStorage.setItem('moein.session', token);
      if (pendingEmail) {
        sessionStorage.setItem(
          'moein.pendingSignup',
          JSON.stringify({ email: pendingEmail, username: 'sara', resendAvailableAt: Date.now() + 30_000 }),
        );
      }
    },
    { lang: opts.lang ?? 'ar', theme: opts.theme ?? 'light', token: opts.token ?? null, pendingEmail: opts.pendingEmail ?? null },
  );
}
