import { readFileSync } from 'node:fs';
import { expect, type Browser, type Page, type Route } from '@playwright/test';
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

/** What Google gives for the account `sub`. */
export const googleCredential = (sub: string) => `google.${Buffer.from(JSON.stringify({ sub })).toString('base64url')}.e2e`;

/** A small stand-in for Google's script. Its button gives the credential in window.credential at once; null: nothing. */
export const fakeGoogleScript = (credential: string) => `
  let callback;
  window.credential = '${credential}';
  window.google = { accounts: { id: {
    initialize(options) { callback = options.callback; },
    renderButton(parent, options) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = options.locale === 'ar' ? 'المتابعة باستخدام Google' : 'Continue with Google';
      button.style.cssText = 'height:40px;border:1px solid #747775;border-radius:4px;background:#fff;color:#1f1f1f;width:' + options.width + 'px';
      button.onclick = () => window.credential && callback({ credential: window.credential });
      parent.append(button);
    },
  } } };`;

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
  handlers.set('POST /api/forgot-password/', (route) => json(route, 202, { message: 'If an eligible student account exists, a password reset code will be sent.' }));
  handlers.set('POST /api/reset-password/', (route, body) =>
    body.otp === OTP ? json(route, 200, { message: 'Password reset successfully' }) : json(route, 400, { error: 'Invalid or expired password reset code' }),
  );
  handlers.set('GET /api/courses/', (route) => json(route, 200, { count: 0, courses: [] }));
  handlers.set('GET /api/chat/sessions/', (route) => json(route, 200, []));
  // No quizzes yet (lecture and course pages ask); quizSupport.ts has a whole Quiz service.
  handlers.set('GET /api/quiz/mine/', (route) => json(route, 200, { success: true, message: 'ok', data: { count: 0, page: 1, page_size: 20, quizzes: [] } }));
  handlers.set('GET /api/quiz/attempts/in-progress/', (route) => json(route, 200, { success: true, message: 'ok', data: [] }));

  // The first page of the admin panel (adminSupport.ts has a whole service).
  handlers.set('GET /api/admin/students/', (route) => json(route, 200, { count: 0, next: null, previous: null, results: [] }));

  // The home page asks for these too.
  handlers.set('GET /api/quiz/progress/', (route) => json(route, 200, { success: true, message: 'ok', data: { overview: { total_attempts: 0, unique_quizzes_completed: 0, average_score: 0 }, score_trend: [], lecture_performance: [], difficulty_progression: [] } }));
  handlers.set('GET /api/study-plans/', (route) => json(route, 200, { count: 0, plans: [] }));
  handlers.set('GET /stt/jobs/', (route) => json(route, 200, { jobs: [] }));

  // The bell asks on every page.
  handlers.set('GET /api/notifications/user-notifications/', (route) => json(route, 200, []));

  // Only the start of the path: a dev server also has files such as /src/shared/api/request.ts.
  await page.route((url) => /^\/(api|stt)\//.test(url.pathname), async (route) => {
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

// ---- Lectures ---------------------------------------------------------------------------------

export type LectureStatus = 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED';

export interface MockFile {
  ext: 'pdf' | 'docx' | 'pptx' | 'doc';
  body: Buffer;
}

export interface MockLecture {
  lecture_id: string;
  course_id: string;
  lecture_name: string;
  summary_status: LectureStatus;
  created_at: string;
  /** The stored file (default: a tiny fake PDF); null = the file is missing on the server. */
  file?: MockFile | null;
  /** Summary Markdown (READY lectures). */
  summary?: string;
}

const MEDIA_TYPES: Record<MockFile['ext'], string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  doc: 'application/msword',
};
const STUDENT_ID = '20000000-0000-4000-8000-000000000001';
const DEFAULT_FILE: MockFile = { ext: 'pdf', body: Buffer.from('%PDF-1.7 e2e') };
const fileOf = (l: MockLecture) => (l.file === undefined ? DEFAULT_FILE : l.file);

/** A summary with headings, a table, a paragraph in the other language, a list, code and a link. */
export function sampleSummary(lang: Lang): string {
  const ar = [
    '## نظرة عامة',
    '',
    'تتناول هذه المحاضرة **هندسة المتطلبات** ودورها في نجاح المشروع البرمجي.',
    '',
    'Requirements engineering defines what the system must do, before any design starts.',
    '',
    '### أنواع المتطلبات',
    '',
    '| النوع | الوصف | مثال |',
    '|---|---|---|',
    '| وظيفية | ما يفعله النظام | تسجيل الدخول باسم المستخدم وكلمة المرور |',
    '| غير وظيفية (Non-functional) | جودة أداء النظام | زمن استجابة أقل من ثانيتين لـ 95% من الطلبات |',
    '| قيود | حدود التنفيذ | استخدام قاعدة بيانات MySQL فقط |',
    '',
    '- جمع المتطلبات من أصحاب المصلحة',
    '- التحقق والمصادقة (Verification & Validation)',
    '',
    'مثال على استعلام: `SELECT * FROM requirements;`',
    '',
    'للمزيد راجع [دليل IEEE 830](https://standards.ieee.org/).',
  ];
  const en = [
    '## Overview',
    '',
    'This lecture covers **requirements engineering** and its role in project success.',
    '',
    'تحدد هندسة المتطلبات ما يجب أن يفعله النظام قبل بدء التصميم.',
    '',
    '### Kinds of requirements',
    '',
    '| Kind | Description | Example |',
    '|---|---|---|',
    '| Functional | What the system does | Log in with a username and password |',
    '| Non-functional | How well it does it | Response time under 2 s for 95% of requests |',
    '| Constraints | Limits on the build | MySQL only |',
    '',
    '- Gather requirements from stakeholders',
    '- Verification & validation',
    '',
    'Example query: `SELECT * FROM requirements;`',
    '',
    'See the [IEEE 830 guide](https://standards.ieee.org/).',
  ];
  return (lang === 'ar' ? ar : en).join('\n');
}

let lecturePdf: Promise<Buffer> | null = null;

/**
 * A real two-page PDF with Arabic and English text, printed by Chromium from HTML. The Arabic font
 * is embedded (IBM Plex Sans Arabic from node_modules), so it renders the same on any machine.
 */
export function makeLecturePdf(browser: Browser): Promise<Buffer> {
  lecturePdf ??= (async () => {
    const font = (subset: string) =>
      readFileSync(new URL(`../node_modules/@fontsource/ibm-plex-sans-arabic/files/ibm-plex-sans-arabic-${subset}-400-normal.woff2`, import.meta.url)).toString(
        'base64',
      );
    const page = await browser.newPage();
    await page.setContent(`<!doctype html><html lang="ar" dir="rtl"><head><style>
      @font-face { font-family: Plex; src: url(data:font/woff2;base64,${font('arabic')}) format('woff2'); unicode-range: U+0600-06FF, U+FE70-FEFF; }
      @font-face { font-family: Plex; src: url(data:font/woff2;base64,${font('latin')}) format('woff2'); unicode-range: U+0000-00FF, U+2014; }
      body { font-family: Plex; margin: 0; }
      section { height: 100vh; padding: 48px; box-sizing: border-box; break-after: page; }
      h1 { font-size: 34px; color: #1d4ed8; } p { font-size: 20px; line-height: 1.7; }
    </style></head><body>
      <section><h1>المحاضرة الأولى: مقدمة في هندسة المتطلبات</h1><p>تعرّف المتطلبات ما يجب أن يفعله النظام.</p><p dir="ltr">Requirements engineering, page 1</p></section>
      <section><h1>الصفحة الثانية: أنواع المتطلبات</h1><p>متطلبات وظيفية وغير وظيفية.</p><p dir="ltr">Functional and non-functional, page 2</p></section>
    </body></html>`);
    await page.evaluate(() => document.fonts.ready);
    const pdf = await page.pdf({ format: 'A5', printBackground: true });
    await page.close();
    return pdf;
  })();
  return lecturePdf;
}

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

/** Five lectures of `courseId`, one per status (the last one has been processing for hours: Stuck). */
export function sampleLectures(lang: Lang, courseId: string): MockLecture[] {
  const names =
    lang === 'ar'
      ? ['مقدمة في هندسة المتطلبات', 'نماذج دورة حياة البرمجيات', 'مخططات UML والتصميم', 'معمارية الخدمات المصغرة', 'اختبار الوحدات والتكامل']
      : ['Introduction to requirements', 'Software life-cycle models', 'UML diagrams and design', 'Microservices architecture', 'Unit and integration testing'];
  const rows: Array<[LectureStatus, string]> = [
    ['READY', new Date(Date.UTC(2026, 10, 2, 9)).toISOString()],
    ['READY', new Date(Date.UTC(2026, 10, 9, 9)).toISOString()],
    ['FAILED', new Date(Date.UTC(2026, 10, 16, 9)).toISOString()],
    ['PROCESSING', minutesAgo(3 * 60)],
    ['PROCESSING', minutesAgo(1)],
  ];
  return rows.map(([status, created], i) => ({
    lecture_id: `30000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
    course_id: courseId,
    lecture_name: names[i],
    summary_status: status,
    created_at: created,
  }));
}

/**
 * Lectures for lecture-page checks, by id suffix: 1 PDF ready with a summary, 2 Word ready with a
 * summary, 3 failed (PDF), 4 processing (PDF, uploaded a minute ago).
 */
export function lecturePageLectures(lang: Lang, courseId: string, pdf: Buffer): MockLecture[] {
  const [first, second, third, fourth] = sampleLectures(lang, courseId);
  return [
    { ...first, file: { ext: 'pdf', body: pdf }, summary: sampleSummary(lang) },
    { ...second, file: { ext: 'docx', body: Buffer.from('PK docx') }, summary: sampleSummary(lang) },
    { ...third, file: { ext: 'pdf', body: pdf } },
    { ...fourth, file: { ext: 'pdf', body: pdf }, created_at: new Date(Date.now() - 60_000).toISOString() },
  ];
}

/** Opens the "⋯" menu of a course or lecture and picks an item ("Rename", "Delete"…). */
export async function fromMenu(page: Page, lang: Lang, name: string, item: string) {
  await page.getByRole('button', { name: locales[lang].common.optionsFor.replace('{{name}}', name) }).click();
  await page.getByRole('menuitem', { name: item }).click();
}

export const lectureUrl = (l: Pick<MockLecture, 'course_id' | 'lecture_id'>) => `/courses/${l.course_id}/lectures/${l.lecture_id}`;

/**
 * The course page's endpoints for the courses in `courses` (from mockCourses). `nextStatus` sets
 * what the next GET /api/lectures/<id>/ answers for a lecture (as the backend flips it to READY).
 */
export function mockLectures(api: MockApi, courses: { courses: MockCourse[] }, initial: MockLecture[] = []) {
  const state = { lectures: initial.map((l) => ({ ...l })), nextStatus: new Map<string, LectureStatus[]>(), deletes: [] as string[] };
  const parts = (route: Route) => new URL(route.request().url()).pathname.split('/');
  const full = (l: MockLecture) => {
    const course = courses.courses.find((c) => c.course_id === l.course_id);
    return {
      lecture_id: l.lecture_id,
      course_id: l.course_id,
      lecture_name: l.lecture_name,
      summary_status: l.summary_status,
      created_at: l.created_at,
      student_id: STUDENT_ID,
      course_info: { course_id: l.course_id, course_name: course?.course_name ?? '' },
      updated_at: l.created_at,
      course_name: course?.course_name ?? '',
      // Absolute and on the backend's GATEWAY_URL host, as the real list returns it.
      file_url: fileOf(l) ? `https://example.ngrok-free.app/api/media/${STUDENT_ID}/${l.course_id}/${l.lecture_id}.${fileOf(l)!.ext}/` : null,
      filename: `${l.lecture_id}.${fileOf(l)?.ext ?? 'pdf'}`,
      has_file: true,
      file_exists: fileOf(l) !== null,
      detail_url: `/api/lectures/${l.lecture_id}/`,
    };
  };

  api.on('GET /api/courses/:id/lectures/', (route) => {
    const course = courses.courses.find((c) => c.course_id === parts(route)[3]);
    if (!course) return json(route, 404, { error: 'Course not found' });
    const own = state.lectures.filter((l) => l.course_id === course.course_id).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
    return json(route, 200, {
      course: { course_id: course.course_id, course_name: course.course_name, course_teacher: course.course_teacher, created_at: course.created_at, lecture_count: own.length },
      lectures: own.map(full),
      count: own.length,
    });
  });
  api.on('POST /api/courses/:id/lectures/upload/', (route) => {
    const body = route.request().postDataBuffer()?.toString('utf8') ?? '';
    const name = body.match(/name="lecture_name"\r\n\r\n([^\r]*)/)?.[1] ?? '';
    const lecture: MockLecture = {
      lecture_id: `30000000-0000-4000-8000-${String(900 + state.lectures.length).padStart(12, '0')}`,
      course_id: parts(route)[3],
      lecture_name: name,
      summary_status: 'PROCESSING',
      created_at: new Date().toISOString(),
    };
    state.lectures.push(lecture);
    return json(route, 201, { message: 'Lecture uploaded successfully', lecture: full(lecture), file_saved_as: `${lecture.lecture_id}.pdf` });
  });
  api.on('PUT /api/courses/:id/lectures/:lid/update-name/', (route, body) => {
    const lecture = state.lectures.find((l) => l.lecture_id === parts(route)[5]);
    if (!lecture) return json(route, 404, { error: 'Lecture not found or access denied' });
    lecture.lecture_name = String(body.lecture_name ?? '');
    return json(route, 200, { message: 'Lecture name updated successfully', lecture: full(lecture) });
  });
  api.on('DELETE /api/courses/:id/lectures/:lid/delete/', (route) => {
    const id = parts(route)[5];
    state.deletes.push(id);
    const before = state.lectures.length;
    state.lectures = state.lectures.filter((l) => l.lecture_id !== id);
    if (state.lectures.length === before) return json(route, 404, { error: 'Lecture not found or access denied' });
    return json(route, 200, { message: 'Lecture deleted successfully', deleted_lecture: '' });
  });
  api.on('GET /api/lectures/names/', (route) => {
    const ids = new URL(route.request().url()).searchParams.get('ids')?.split(',') ?? [];
    return json(route, 200, { lectures: state.lectures.filter((l) => ids.includes(l.lecture_id)).map((l) => ({ lecture_id: l.lecture_id, lecture_name: l.lecture_name, course_id: l.course_id, course_name: full(l).course_name })) });
  });
  api.on('GET /api/lectures/:lid/', (route) => {
    const lecture = state.lectures.find((l) => l.lecture_id === parts(route)[3]);
    if (!lecture) return json(route, 404, { error: 'Lecture not found or access denied' });
    const next = state.nextStatus.get(lecture.lecture_id)?.shift();
    if (next) lecture.summary_status = next;
    const course = courses.courses.find((c) => c.course_id === lecture.course_id);
    return json(route, 200, {
      ...full(lecture),
      course: { course_id: lecture.course_id, course_name: course?.course_name ?? '', course_teacher: course?.course_teacher ?? '' },
      file_url: `/api/media/${STUDENT_ID}/${lecture.course_id}/${lecture.lecture_id}.${fileOf(lecture)?.ext ?? 'pdf'}/`,
    });
  });
  api.on('GET /api/lectures/:lid/summary/', (route) => {
    const lecture = state.lectures.find((l) => l.lecture_id === parts(route)[3]);
    if (!lecture) return json(route, 404, { error: 'Lecture not found or access denied' });
    if (lecture.summary_status !== 'READY') return json(route, 409, { error: 'Summary is not ready yet', summary_status: lecture.summary_status });
    return json(route, 200, { lecture_id: lecture.lecture_id, summary: lecture.summary ?? null });
  });
  api.on('GET /api/media/:s/:c/:f/', (route) => {
    const name = parts(route)[5];
    const lecture = state.lectures.find((l) => `${l.lecture_id}.${fileOf(l)?.ext}` === name);
    const file = lecture && fileOf(lecture);
    if (!file) return json(route, 404, { error: 'File not found' });
    return route.fulfill({ status: 200, contentType: MEDIA_TYPES[file.ext], body: file.body, headers: { 'Content-Disposition': `inline; filename="${name}"` } });
  });
  api.on('GET /api/summarize/summary/:lid/:format/', (route) => {
    const [, , , , lectureId, format] = parts(route);
    const lecture = state.lectures.find((l) => l.lecture_id === lectureId);
    if (!lecture?.summary) return json(route, 404, { error: 'Summary not ready' });
    const ext = format === 'pdf' ? 'pdf' : 'docx';
    return route.fulfill({
      status: 200,
      contentType: MEDIA_TYPES[ext],
      body: Buffer.from(lecture.summary),
      headers: { 'Content-Disposition': `attachment; filename="summary_${lectureId}.${ext}"` },
    });
  });
  return state;
}

// ---- Assistant --------------------------------------------------------------------------------

export interface MockMessage {
  message_id: string;
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
  sources?: MockSource[];
}

export type MockSource =
  | { type: 'attachment'; attachment_id: string; original_name: string }
  | { type: 'course'; ref: number; lecture_id: string | null; course_id: string | null; lecture_name: string | null; course_name: string | null };

export interface MockAttachment {
  attachment_id: string;
  session_id: string;
  original_name: string;
  detected_type: string;
  size_bytes: number;
  status: 'pending' | 'processing' | 'ready' | 'failed';
  processing_step: string | null;
}

export interface MockConversation {
  session_id: string;
  title: string;
  created_at: string;
  messages: MockMessage[];
}

/** An answer with the things that go wrong in RTL: English terms, a nested list, a table and code. */
export function sampleAnswer(lang: Lang): string {
  const ar = [
    'الفهرس (Index) بنية تجعل البحث في الجدول أسرع. أشهر أنواعه **B+ Tree**، وفيه تبقى المفاتيح مرتبة.',
    '',
    '### متى نستخدمه؟',
    '',
    '- عند البحث المتكرر في عمود واحد:',
    '  - شرط `WHERE` على المفتاح',
    '  - الترتيب باستخدام ORDER BY',
    '- عند ربط الجداول (Join)',
    '',
    '| النوع | الأنسب له | مثال |',
    '|---|---|---|',
    '| B+ Tree | البحث ضمن مجال | الأسعار بين 10 و 50 |',
    '| Hash | البحث عن قيمة واحدة | رقم الطالب |',
    '',
    '```sql',
    'CREATE INDEX idx_student ON students (student_no);',
    '```',
    '',
    'لكن كل فهرس إضافي يبطئ الإضافة والتعديل.',
  ];
  const en = [
    'An index is a structure that makes searching a table faster. The most common kind is the **B+ tree**, which keeps its keys sorted.',
    '',
    '### When do we use one?',
    '',
    '- When one column is searched often:',
    '  - a `WHERE` condition on the key',
    '  - sorting with ORDER BY',
    '- When tables are joined',
    '',
    '| Kind | Best for | Example |',
    '|---|---|---|',
    '| B+ tree | Ranges | Prices between 10 and 50 |',
    '| Hash | One exact value | A student number |',
    '',
    '```sql',
    'CREATE INDEX idx_student ON students (student_no);',
    '```',
    '',
    'Every extra index slows down inserts and updates, though.',
  ];
  return (lang === 'ar' ? ar : en).join('\n');
}

/** What an answer was given: two lectures (one of them twice), one that it does not cite, and one deleted since. */
export function sampleSources(lang: Lang): MockSource[] {
  const [first, second, third, gone] = lang === 'ar' ? ['الفهارس وأشجار B+', 'لغة SQL', 'التطبيع', 'المعاملات'] : ['Indexes and B+ trees', 'The SQL language', 'Normalization', 'Transactions'];
  const course = { course_id: uuid(1), course_name: lang === 'ar' ? 'قواعد البيانات' : 'Databases' };
  const lecture = (ref: number, n: number, lecture_name: string): MockSource => ({ type: 'course', ref, lecture_id: `70000000-0000-4000-8000-${String(n).padStart(12, '0')}`, lecture_name, ...course });
  return [lecture(1, 1, first), lecture(2, 2, second), lecture(3, 1, first), lecture(4, 3, third), lecture(5, 4, gone)];
}

/** Cites 1, 2, 3 and 5 of sampleSources(); [9] has no source, and the one in the code is code. */
export const sampleCitedAnswer = (lang: Lang) =>
  lang === 'ar'
    ? 'الفهرس (Index) بنية مرتبة تسرّع البحث في عمود [1]. تُنشئه بالأمر `CREATE INDEX` [2, 3]، ولا يستخدمه الاستعلام إلا إذا وفّر قراءة الصفحات [5].\n\n```\nrows[1] = 20\n```\n\nأما [9] فليس مصدراً.'
    : 'An index is a sorted structure that speeds up searching a column [1]. You create one with `CREATE INDEX` [2, 3], and a query uses it only when that saves reading pages [5].\n\n```\nrows[1] = 20\n```\n\nAnd [9] is not a source.';

/** An answer from two files and the lectures together, in the shape Claude really writes them (live check, 25 December 2026). */
export const FILES_CITED = { ar: ['ملخص المتطلبات.pdf', 'مخطط الجداول.png'], en: ['Requirements summary.pdf', 'Tables diagram.png'] } as const;
export const sampleFileAnswer = (lang: Lang) =>
  lang === 'ar'
    ? `**هندسة المتطلبات** هي عملية فهم ما يحتاجه المستخدم وتوثيقه قبل بدء التصميم (ملخص المتطلبات.pdf، صفحة 1).

**أنواع المتطلبات:**

- **الوظيفية:** ما يفعله النظام، مثل تسجيل الطالب في مقرر (ملخص المتطلبات.pdf، صفحة 1) [1].
- **غير الوظيفية:** كيف يعمل النظام، مثل السرعة والأمان (ملخص المتطلبات.pdf، الصفحات 1-2)، وتُكتب بأرقام يمكن قياسها [2, 3].

ويربط المخطط جدول الطلاب بجدول المقررات عن طريق جدول التسجيل (مخطط الجداول.png). أما محاضراتك فتضيف أن المراجعة تبدأ مبكراً [1].`
    : `**Requirements engineering** is the process of understanding what users need and writing it down before design starts (Requirements summary.pdf, page 1).

**Types of requirements:**

- **Functional:** what the system does, such as enrolling a student in a course (Requirements summary.pdf, page 1) [1].
- **Non-functional:** how the system works, such as speed and security (Requirements summary.pdf, pages 1-2), written as numbers that can be measured [2, 3].

The diagram links the students table to the courses table through the enrolments table (Tables diagram.png). Your lectures add that the review starts early [1].`;
export const sampleFileSources = (lang: Lang): MockSource[] => [...FILES_CITED[lang].map((original_name, i): MockSource => ({ type: 'attachment', attachment_id: `file-${i}`, original_name })), ...sampleSources(lang)];

export const conversationId = (n: number) => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const messageId = (n: number) => `50000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** Five conversations: two from today, one from yesterday, two older; the first one has the long answer. */
export function sampleConversations(lang: Lang): MockConversation[] {
  const titles =
    lang === 'ar'
      ? ['ما هو الفهرس ومتى أستخدمه؟', 'الفرق بين TCP و UDP', 'Normalization: 1NF, 2NF and 3NF with one worked example', 'ملخص أنماط التصميم', 'محاضرة هندسة المتطلبات']
      : ['What is an index and when do I use one?', 'TCP or UDP', 'التطبيع: الفرق بين 2NF و 3NF مع مثال محلول', 'Design patterns in short', 'Requirements engineering lecture'];
  const hours = [0.1, 0.3, 24, 72, 200];
  return titles.map((title, i) => {
    const created_at = new Date(Date.now() - hours[i] * 3_600_000).toISOString();
    const answer = i === 0 ? sampleAnswer(lang) : lang === 'ar' ? 'هذه إجابة قصيرة من محاضراتك.' : 'This is a short answer from your lectures.';
    return {
      session_id: conversationId(i + 1),
      title,
      created_at,
      messages: [
        { message_id: messageId(i * 10 + 1), role: 'user' as const, content: title, created_at },
        { message_id: messageId(i * 10 + 2), role: 'assistant' as const, content: answer, created_at },
      ],
    };
  });
}

/** An in-memory ChatBot. `reply` writes the answers; `delayMs` is how long they take. */
export function mockAssistant(api: MockApi, initial: MockConversation[] = []) {
  const state = {
    conversations: initial.map((c) => ({ ...c, messages: [...c.messages] })),
    reply: (content: string): string => `Answer to: ${content}`,
    delayMs: 0,
    sent: [] as string[],
    deletes: [] as string[],
    /** What the course search gives the answer. */
    sources: (() => []) as (content: string) => MockSource[],
    /** Returned with every answer when set. */
    quota: undefined as object | undefined,
    warnings: undefined as string[] | undefined,
    attachments: [] as MockAttachment[],
    /** Names of the uploaded files, refused ones too. */
    uploads: [] as string[],
    uploadMs: 0,
    /** Answers an upload in the backend's place; false: the upload goes on as usual. */
    onUpload: (async () => false) as (route: Route, name: string) => Promise<boolean>,
    /** Every look at a file being prepared; by default it is ready. */
    onLook: (file: MockAttachment): void => void (file.status = 'ready'),
    attach(session_id: string, original_name: string): MockAttachment {
      const file: MockAttachment = { attachment_id: crypto.randomUUID(), session_id, original_name, detected_type: 'application/pdf', size_bytes: 1000, status: 'pending', processing_step: 'queued' };
      state.attachments.push(file);
      return file;
    },
    /** Lectures that were deleted since. */
    goneLectures: ['70000000-0000-4000-8000-000000000004'],
  };
  let next = 900;
  const find = (route: Route) => state.conversations.find((c) => c.session_id === new URL(route.request().url()).pathname.split('/')[4]);
  const session = (c: MockConversation) => ({ session_id: c.session_id, student_id: STUDENT_ID, title: c.title, created_at: c.created_at, updated_at: c.created_at });
  const message = (role: MockMessage['role'], content: string): MockMessage => ({ message_id: messageId(next++), role, content, created_at: new Date().toISOString() });
  const missing = (route: Route) => json(route, 404, { detail: 'No ChatSession matches the given query.' });

  api.on('GET /api/chat/sessions/', (route) =>
    json(route, 200, [...state.conversations].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).map(session)),
  );
  api.on('POST /api/chat/sessions/create/', (route, body) => {
    const created: MockConversation = { session_id: conversationId(next++), title: String(body.title ?? 'New Chat'), created_at: new Date().toISOString(), messages: [] };
    state.conversations.push(created);
    return json(route, 201, session(created));
  });
  api.on('GET /api/chat/sessions/:id/', (route) => {
    const found = find(route);
    return found ? json(route, 200, { session: session(found), messages: found.messages }) : missing(route);
  });
  api.on('DELETE /api/chat/sessions/:id/delete/', (route) => {
    const found = find(route);
    if (!found) return missing(route);
    state.deletes.push(found.session_id);
    state.conversations = state.conversations.filter((c) => c !== found);
    return route.fulfill({ status: 204, body: '' });
  });
  api.on('POST /api/chat/sessions/:id/messages/send/', async (route, body) => {
    const found = find(route);
    if (!found) return missing(route);
    const content = String(body.content ?? '');
    const files = state.attachments.filter((a) => a.session_id === found.session_id);
    const blocking = files.filter((a) => a.status === 'pending' || a.status === 'processing');
    if (blocking.length > 0) return json(route, 409, { error: 'Attachments are not ready.', code: 'attachments_not_ready', attachment_ids: blocking.map((a) => a.attachment_id) });
    state.sent.push(content);
    // Like the Groq path: the question is saved first, the answer when it is ready.
    const question = message('user', content);
    found.messages.push(question);
    if (state.delayMs) await new Promise((resolve) => setTimeout(resolve, state.delayMs));
    const answer = message('assistant', state.reply(content));
    const sources = [...files.filter((a) => a.status === 'ready').map(({ attachment_id, original_name }) => ({ type: 'attachment' as const, attachment_id, original_name })), ...state.sources(content)];
    if (sources.length > 0) answer.sources = sources;
    found.messages.push(answer);
    return json(route, 201, { user_message: question, assistant_message: answer, ...(state.quota && { quota: state.quota }), ...(state.warnings && { warnings: state.warnings }) });
  });
  api.on('POST /api/chat/sessions/:id/attachments/upload/', async (route) => {
    const found = find(route);
    const data = route.request().postDataBuffer()?.toString('utf8') ?? '';
    const name = /name="file"; filename="([^"]*)"/.exec(data)?.[1] ?? '';
    state.uploads.push(name);
    if (state.uploadMs) await new Promise((resolve) => setTimeout(resolve, state.uploadMs));
    if (await state.onUpload(route, name)) return;
    if (!found) return missing(route);
    return json(route, 202, state.attach(found.session_id, name));
  });
  api.on('GET /api/chat/sessions/:id/attachments/:file/', (route) => {
    const file = state.attachments.find((a) => a.attachment_id === new URL(route.request().url()).pathname.split('/')[6]);
    if (!file) return json(route, 404, { detail: 'No ChatAttachment matches the given query.' });
    if (file.status !== 'ready') state.onLook(file);
    return json(route, 200, file);
  });
  api.on('GET /api/lectures/names/', (route) => {
    const ids = new URL(route.request().url()).searchParams.get('ids')?.split(',') ?? [];
    const known = state.conversations.flatMap((c) => c.messages.flatMap((m) => m.sources ?? []));
    const lectures = ids.flatMap((id) => {
      const source = known.find((s) => s.type === 'course' && s.lecture_id === id);
      return source?.type === 'course' && !state.goneLectures.includes(id)
        ? [{ lecture_id: id, lecture_name: source.lecture_name ?? '-', course_id: source.course_id, course_name: source.course_name ?? '-' }]
        : [];
    });
    return json(route, 200, { lectures });
  });
  return state;
}

/** The Course service's answer when RAG cannot delete the chunks: nothing was deleted. */
export const RAG_DOWN_503 = { error: 'Could not remove lecture content from search. Try again.' };

export { json as fulfillJson };

/**
 * Every visible `.truncate-text` element (at least `atLeast` of them) has a padding box tall
 * enough for its font's ascent and descent: overflow: hidden clips there, and Arabic dots below
 * the line (final ي) were cut off when it was only as tall as the line.
 */
export async function expectTruncatedTextFits(page: Page, atLeast: number) {
  const boxes = await page.locator('.truncate-text:visible').evaluateAll((elements) =>
    elements.map((el) => {
      const style = getComputedStyle(el);
      const context = document.createElement('canvas').getContext('2d')!;
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const metrics = context.measureText(el.textContent ?? '');
      const fontBox = metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent;
      const text = (el.textContent ?? '').slice(0, 30);
      return { text, fits: el.clientHeight >= fontBox, clientHeight: el.clientHeight, fontBox };
    }),
  );
  expect(boxes.length).toBeGreaterThanOrEqual(atLeast);
  for (const box of boxes) expect(box.fits, JSON.stringify(box)).toBe(true);
}
