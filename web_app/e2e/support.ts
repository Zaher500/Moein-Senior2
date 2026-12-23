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
  /** Override one endpoint, e.g. `api.on('GET /api/me/', ...)`. `:name` matches one path segment. */
  on(key: string, handler: Handler): void;
  /** Requests that had no mock (should stay empty). */
  unhandled: string[];
  calls: string[];
}

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/** "PUT /api/courses/:id/edit/" matches "PUT /api/courses/abc/edit/". */
function matchesPattern(pattern: string, key: string): boolean {
  if (!pattern.includes('/:')) return false;
  const source = pattern.split('/').map((part) => (part.startsWith(':') ? '[^/]+' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('/');
  return new RegExp(`^${source}$`).test(key);
}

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
  handlers.set('GET /api/courses/', (route) => json(route, 200, { count: 0, courses: [] }));

  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const key = `${request.method()} ${new URL(request.url()).pathname}`;
    api.calls.push(key);
    const handler = handlers.get(key) ?? [...handlers].find(([pattern]) => matchesPattern(pattern, key))?.[1];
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

// ---- Courses --------------------------------------------------------------------------------

export interface MockCourse {
  course_id: string;
  course_name: string;
  course_teacher: string;
  lecture_count: number;
  lectures: Array<{ lecture_id: string; lecture_name: string; has_file: boolean; created_at: string }>;
  created_at: string;
}

const uuid = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** Four courses like the Stitch design, in the page language. */
export function sampleCourses(lang: Lang): MockCourse[] {
  const data =
    lang === 'ar'
      ? [
          ['هندسة البرمجيات', 'د. عبد الرحمن المنصور', 12, ['معمارية الخدمات المصغرة', 'أنماط التصميم البرمجية', 'اختبار الوحدات والتكامل']],
          ['الذكاء الاصطناعي', 'د. نورة السديري', 9, ['الشبكات العصبية الالتفافية', 'خوارزميات البحث الإرشادي', 'تمثيل المعرفة والمنطق']],
          ['قواعد البيانات', 'د. خالد العتيبي', 2, ['الفهرسة وبنية B+ Tree', 'التطبيع (Normalization 3NF)']],
          ['شبكات الحاسب', '', 0, []],
        ]
      : [
          ['Software Engineering', 'Dr. Abdulrahman Al-Mansour', 12, ['Microservices architecture', 'Design patterns', 'Unit and integration testing']],
          ['Artificial Intelligence', 'Dr. Noura Al-Sudairi', 9, ['Convolutional neural networks', 'Heuristic search', 'Knowledge representation']],
          ['Databases', 'Dr. Khaled Al-Otaibi', 2, ['Indexing and B+ trees', 'Normalization (3NF)']],
          ['Computer Networks', '', 0, []],
        ];
  return (data as Array<[string, string, number, string[]]>).map(([name, teacher, count, lectures], i) => ({
    course_id: uuid(i + 1),
    course_name: name,
    course_teacher: teacher,
    lecture_count: count,
    lectures: lectures.map((lecture_name, j) => ({
      lecture_id: uuid(100 + i * 10 + j),
      lecture_name,
      has_file: true,
      created_at: new Date(Date.UTC(2026, 11, 10 - j, 9)).toISOString(),
    })),
    created_at: new Date(Date.UTC(2026, 11, 20 - i, 9)).toISOString(),
  }));
}

/** An in-memory Course service for the My courses page (list, create, edit, delete). */
export function mockCourses(api: MockApi, initial: MockCourse[] = []) {
  const state = { courses: initial.map((c) => ({ ...c })) };
  const idFrom = (route: Route) => new URL(route.request().url()).pathname.split('/')[3];
  const writeResponse = (c: MockCourse) => ({ ...c, lectures: [], lecture_count: 0 });

  api.on('GET /api/courses/', (route) => json(route, 200, { count: state.courses.length, courses: state.courses }));
  api.on('POST /api/courses/create/', (route, body) => {
    const course: MockCourse = {
      course_id: uuid(900 + state.courses.length),
      course_name: String(body.course_name ?? ''),
      course_teacher: String(body.course_teacher ?? ''),
      lecture_count: 0,
      lectures: [],
      created_at: new Date().toISOString(),
    };
    state.courses.push(course);
    return json(route, 201, writeResponse(course));
  });
  api.on('PUT /api/courses/:id/edit/', (route, body) => {
    const course = state.courses.find((c) => c.course_id === idFrom(route));
    if (!course) return json(route, 404, { error: 'Course not found' });
    Object.assign(course, body);
    return json(route, 200, writeResponse(course));
  });
  api.on('DELETE /api/courses/:id/delete/', (route) => {
    const before = state.courses.length;
    state.courses = state.courses.filter((c) => c.course_id !== idFrom(route));
    if (state.courses.length === before) return json(route, 404, { error: 'Course not found' });
    return json(route, 200, { message: 'Course and all lectures deleted', deleted_course: '', files_deleted: [], files_count: 0, folder_deleted: false });
  });
  return state;
}

/** The Course service's answer when RAG cannot delete the chunks: nothing was deleted. */
export const RAG_DOWN_503 = { error: 'Could not remove lecture content from search. Try again.' };

export { json as fulfillJson };
