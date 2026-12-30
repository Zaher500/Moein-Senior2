// Lighthouse CI on the production preview: /login (logged out), and logged in: / (home),
// /courses, a course page, a lecture page (READY, with a real PDF and a Markdown summary), the
// assistant (/assistant), one of its conversations, the quizzes page, a quiz, its result, the progress page, the study plans, one plan, the first two steps of a new plan, the recordings, one recording, and Settings.
// Usage: npm run lhci  (builds first; set CHROME_PATH to use another Chrome; LHCI_PAGES=assistant,conversation
// measures only the pages with those labels). Assertions live in lighthouserc.json.
//
// The logged-in pages need a session. Lighthouse has no login step without puppeteer, so each of
// those runs uses a Chrome on a fresh profile whose localStorage already holds a test token (see
// startSeededChrome). The API calls are answered by a small local mock gateway that the preview
// proxy points at; nothing reaches a real backend.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';

const PREVIEW_PORT = 4175;
const GATEWAY_PORT = 8799;
const BASE = `http://localhost:${PREVIEW_PORT}`;
const RUNS = Number(process.env.LHCI_RUNS) || 3; // LHCI_RUNS=9 for a steadier comparison
const require = createRequire(import.meta.url);
const LHCI = require.resolve('@lhci/cli/src/cli.js');
// The flags Lighthouse itself launches Chrome with, so /login and / run under the same conditions.
const LAUNCH_FLAGS = require('chrome-launcher').Launcher.defaultFlags();
// Playwright's Chromium by default; CHROME_PATH points at another Chrome build.
const CHROME = process.env.CHROME_PATH || chromium.executablePath();

function makeToken(username) {
  const now = Math.floor(Date.now() / 1000);
  const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const payload = { sub: 'lh-1', username, role: 'STUDENT', token_version: 1, iat: now, exp: now + 3600, student_id: 's-lh-1' };
  return `${part({ alg: 'HS256', typ: 'JWT' })}.${part(payload)}.lighthouse`;
}

// Mock data for the courses pages: two courses, the first with three READY lectures.
const STUDENT_ID = '20000000-0000-4000-8000-000000000001';
const COURSE_ID = '10000000-0000-4000-8000-000000000001';
const OTHER_COURSE_ID = '10000000-0000-4000-8000-000000000002';
const LECTURE_IDS = [1, 2, 3].map((n) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`);
const LECTURE_NAMES = ['مقدمة في هندسة المتطلبات', 'نماذج دورة حياة البرمجيات', 'مخططات UML والتصميم'];
const COURSE_URL = `/courses/${COURSE_ID}`;
const LECTURE_URL = `${COURSE_URL}/lectures/${LECTURE_IDS[0]}`;
const CONVERSATION_IDS = [1, 2, 3, 4, 5].map((n) => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`);
const CONVERSATION_URL = `/assistant/${CONVERSATION_IDS[0]}`;
const QUIZ_ID = '60000000-0000-4000-8000-000000000001';
const QUIZ_URL = `/quizzes/${QUIZ_ID}`;
const RESULT_URL = `${QUIZ_URL}/results/80000000-0000-4000-8000-000000000001`;
const PLAN_IDS = [1, 2, 3].map((n) => `90000000-0000-4000-8000-${String(n).padStart(12, '0')}`);
const PLAN_URL = `/study-plans/${PLAN_IDS[0]}`;
const RECORDING_ID = 'a0000000-0000-4000-8000-000000000001';
const RECORDING_URL = `/transcription/${RECORDING_ID}`;
// The second step of a new plan, with the choices of the first one kept from before (see startSeededChrome).
const TIME_URL = '/study-plans/new?step=2';
const PAGE_LABELS = { '/study-plans': 'plans', '/study-plans/new': 'new-plan', [TIME_URL]: 'new-plan-time', [PLAN_URL]: 'plan', '/login': 'login', '/': 'home', '/courses': 'courses', [COURSE_URL]: 'course', [LECTURE_URL]: 'lecture', '/assistant': 'assistant', [CONVERSATION_URL]: 'conversation', '/quizzes': 'quizzes', [QUIZ_URL]: 'quiz', [RESULT_URL]: 'result', '/progress': 'progress', '/transcription': 'recordings', [RECORDING_URL]: 'recording', '/settings': 'settings' };
const ONLY = process.env.LHCI_PAGES?.split(',');
const PAGES = Object.keys(PAGE_LABELS).filter((page) => !ONLY || ONLY.includes(PAGE_LABELS[page]));
const SUMMARY = [
  '## نظرة عامة',
  '',
  'تتناول هذه المحاضرة **هندسة المتطلبات** ودورها في نجاح المشروع البرمجي، من جمع المتطلبات إلى التحقق منها.',
  '',
  '## أنواع المتطلبات',
  '',
  '| النوع | الوصف | مثال |',
  '|---|---|---|',
  '| وظيفية | ما يفعله النظام | تسجيل الدخول |',
  '| غير وظيفية | جودة أداء النظام | زمن استجابة أقل من ثانيتين |',
  '',
  '- جمع المتطلبات من أصحاب المصلحة',
  '- التحقق والمصادقة (Verification & Validation)',
].join('\n');

/**
 * A two-page Arabic/English PDF printed by Chromium, with the Arabic font embedded (the same
 * document as makeLecturePdf in e2e/support.ts).
 */
async function makeLecturePdf() {
  const font = (subset) =>
    readFileSync(`node_modules/@fontsource/ibm-plex-sans-arabic/files/ibm-plex-sans-arabic-${subset}-400-normal.woff2`).toString('base64');
  const browser = await chromium.launch({ executablePath: CHROME });
  try {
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
    return await page.pdf({ format: 'A5', printBackground: true });
  } finally {
    await browser.close();
  }
}

function lectureOut(n) {
  const id = LECTURE_IDS[n];
  return {
    lecture_id: id,
    course_id: COURSE_ID,
    lecture_name: LECTURE_NAMES[n],
    summary_status: 'READY',
    created_at: new Date(Date.UTC(2026, 10, 2 + n * 7, 9)).toISOString(),
    updated_at: new Date(Date.UTC(2026, 10, 2 + n * 7, 9)).toISOString(),
    student_id: STUDENT_ID,
    course_name: 'هندسة البرمجيات',
    course_info: { course_id: COURSE_ID, course_name: 'هندسة البرمجيات' },
    // Absolute and on another host, as the real list returns it: the app keeps only the path.
    file_url: `https://example.ngrok-free.app/api/media/${STUDENT_ID}/${COURSE_ID}/${id}.pdf/`,
    filename: `${id}.pdf`,
    has_file: true,
    file_exists: true,
    detail_url: `/api/lectures/${id}/`,
  };
}

function coursesOut() {
  const created = (d) => new Date(Date.UTC(2026, 10, d, 9)).toISOString();
  return [
    {
      course_id: COURSE_ID,
      course_name: 'هندسة البرمجيات',
      course_teacher: 'د. عبد الرحمن المنصور',
      lecture_count: 3,
      lectures: LECTURE_IDS.map((id, n) => ({ lecture_id: id, lecture_name: LECTURE_NAMES[n], has_file: true, created_at: created(2 + n * 7) })),
      created_at: created(1),
    },
    { course_id: OTHER_COURSE_ID, course_name: 'قواعد البيانات', course_teacher: 'د. ليلى حداد', lecture_count: 0, lectures: [], created_at: created(3) },
  ];
}

// Two questions and their answers: a list, a table and code, as the assistant writes them.
const QUESTIONS = ['ما هو الفهرس ومتى أستخدمه؟', 'الفرق بين TCP و UDP', 'اشرح لي التطبيع مع مثال', 'ملخص أنماط التصميم', 'محاضرة هندسة المتطلبات'];
const ANSWER = [
  '**الفهرس (Index)** بنية مرتبة تسرّع البحث في عمود، بدل قراءة الجدول كله.',
  '',
  '### متى أستخدمه؟',
  '',
  '1. عندما يكون الجدول كبيراً',
  '2. عندما يظهر العمود في `WHERE` أو `JOIN`',
  '',
  '```sql',
  'CREATE INDEX idx_student_name ON students (name);',
  '```',
  '',
  '| العملية | بلا فهرس | مع فهرس |',
  '|---|---|---|',
  '| البحث | بطيء | سريع |',
  '| الإضافة | سريعة | أبطأ قليلاً |',
].join('\n');
const sessionOut = (n) => ({ session_id: CONVERSATION_IDS[n], student_id: STUDENT_ID, title: QUESTIONS[n], created_at: new Date(Date.UTC(2026, 10, 9 - n, 9)).toISOString() });
const messagesOut = () =>
  [QUESTIONS[0], ANSWER, 'أعطني مثالاً آخر', ANSWER].map((content, n) => ({
    message_id: `50000000-0000-4000-8000-${String(n + 1).padStart(12, '0')}`,
    role: n % 2 ? 'assistant' : 'user',
    content,
    created_at: new Date(Date.UTC(2026, 10, 9, 9, n)).toISOString(),
  }));

// A quiz of five questions, and the result of one attempt.
const QUIZ = {
  quiz_id: QUIZ_ID,
  lecture_id: LECTURE_IDS[0],
  course_id: COURSE_ID,
  title: 'اختبار هندسة المتطلبات',
  status: 'READY',
  source: 'EXISTING',
  num_questions: 5,
  created_at: '2026-11-09T08:30:00Z',
  error: null,
  questions: [
    ['ما الهدف الأول من هندسة المتطلبات؟', ['فهم ما يحتاجه المستخدمون', 'اختيار لغة البرمجة', 'تقليل عدد المطوّرين', 'كتابة الاختبارات']],
    ['زمن الاستجابة متطلب غير وظيفي.', []],
    ['أي مما يلي متطلب وظيفي؟', ['يسجّل الطالب دخوله باسم المستخدم', 'يعمل النظام على مدار الساعة', 'تُحمّل الصفحة في ثانيتين', 'الواجهة سهلة الاستخدام']],
    ['تنتهي هندسة المتطلبات قبل بدء التصميم، ولا نعود إليها بعد ذلك.', []],
    ['من هم أصحاب المصلحة؟', ['كل من يتأثر بالنظام أو يؤثر فيه', 'المطوّرون فقط', 'مدير المشروع فقط', 'من يدفع ثمن النظام فقط']],
  ].map(([question_text, options], i) => ({ question_id: `70000000-0000-4000-8000-00000000000${i + 1}`, question_type: options.length ? 'MCQ' : 'TRUE_FALSE', question_text, options, order: i + 1 })),
};
const RESULT = {
  attempt_id: RESULT_URL.split('/').at(-1),
  quiz_id: QUIZ_ID,
  title: QUIZ.title,
  submitted_at: '2026-11-09T09:00:00Z',
  percentage: 80,
  score: 4,
  total: 5,
  results: QUIZ.questions.map((question, i) => {
    const correct_answer = question.options[0] ?? 'True';
    return { ...question, selected_answer: i === 2 ? question.options[1] : correct_answer, correct_answer, is_correct: i !== 2, explanation: 'تبدأ هندسة المتطلبات بفهم حاجات أصحاب المصلحة، ثم تُكتب وتُراجع معهم.' };
  }),
};
// Three pages of the list, in every state.
const MINE = Array.from({ length: 120 }, (_, i) => {
  const [open, done, status] = [i === 3, i % 3 === 1, i === 0 ? 'PENDING' : i === 7 ? 'FAILED' : 'READY'];
  return {
    ...QUIZ,
    questions: undefined,
    quiz_id: i === 1 ? QUIZ_ID : `60000000-0000-4000-8000-${String(100 + i).padStart(12, '0')}`,
    lecture_id: LECTURE_IDS[i % 3],
    title: i % 2 ? LECTURE_NAMES[i % 3] : `${QUIZ.title} ${i + 1}`,
    status,
    error_code: status === 'FAILED' ? 'generation_failed' : null,
    created_at: new Date(Date.UTC(2026, 10, 9, 9, -i)).toISOString(),
    attempts_count: done ? 1 : 0,
    in_progress_attempt: open ? { attempt_id: RESULT.attempt_id, answered_questions: 2, total_questions: 5, updated_at: '2026-11-09T09:00:00Z' } : null,
    last_result: done && status === 'READY' ? { attempt_id: RESULT.attempt_id, score: 4, total: 5, percentage: 80, submitted_at: '2026-11-09T09:00:00Z' } : null,
  };
});

// Thirty results of three lectures, and eight topics worth reviewing.
const PROGRESS = {
  overview: { total_attempts: 30, unique_quizzes_completed: 24, average_score: 71, best_score: 100, latest_score: 80, total_questions: 150, correct_answers: 106, accuracy: 70.67 },
  score_trend: Array.from({ length: 30 }, (_, i) => ({ attempt_id: `80000000-0000-4000-8000-${String(100 + i).padStart(12, '0')}`, quiz_id: QUIZ_ID, title: LECTURE_NAMES[i % 3], submitted_at: new Date(Date.UTC(2026, 9, 1 + i, 9)).toISOString(), percentage: [60, 80, 40, 100, 60, 80][i % 6] })),
  lecture_performance: LECTURE_IDS.slice(0, 3).map((lecture_id, i) => ({ lecture_id, attempts: 10, average_score: 55 + i * 12 })),
  difficulty_progression: [{ difficulty: 3 }],
};
const TOPICS = ['المتطلبات غير الوظيفية', 'أصحاب المصلحة', 'المتطلبات الوظيفية', 'مراجعة المتطلبات', 'دورة حياة البرمجيات', 'النموذج الشلالي', 'التطوير الرشيق', 'اختبار البرمجيات'].map((topic, i) => ({
  topic, scope_type: 'course', scope_id: COURSE_ID, incorrect_answers: 6 - (i >> 1), unanswered_questions: 0, evaluated_questions: 8, priority: i < 3 ? 'HIGH' : 'MEDIUM',
}));

// Three plans of two courses: four weeks with tasks on most days, the first one still running.
const dayFromNow = (n) => {
  const date = new Date();
  date.setDate(date.getDate() + n);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};
const PLANS = PLAN_IDS.map((plan_id, p) => {
  const start = -7 - p * 40;
  const done = (day) => day < -1 || p > 0; // yesterday's are left: the page offers to rearrange them
  const schedule = Array.from({ length: 28 }, (_, i) => start + i)
    .filter((day) => day % 4 !== 3)
    .map((day) => ({
      date: dayFromNow(day),
      total_minutes: 90,
      tasks: [0, 1].map((i) => {
        const task_id = `7000${p}000-0000-4000-8000-${String((day - start) * 10 + i).padStart(12, '0')}`;
        return { type: 'study', course_id: COURSE_ID, course_name: 'هندسة البرمجيات', lecture_id: LECTURE_IDS[i], topic: TOPICS[(day - start + i) % TOPICS.length].topic, duration_minutes: 45, page_numbers: [1, 2, 3], source_task_id: task_id, task_id, completion_status: done(day) ? 'completed' : 'pending' };
      }),
    }));
  const all = schedule.flatMap((day) => day.tasks);
  const completed = all.filter((task) => task.completion_status === 'completed').length;
  return {
    plan_id,
    status: 'ready',
    start_date: dayFromNow(start),
    total_courses: 1,
    courses: [{ course_id: COURSE_ID, course_name: 'هندسة البرمجيات', exam_date: dayFromNow(start + 29) }],
    created_at: new Date(Date.UTC(2026, 10, 9 - p, 9)).toISOString(),
    progress: { total_tasks: all.length, completed_tasks: completed, pending_tasks: all.length - completed, missed_tasks: 0, completion_percentage: Math.round((completed / all.length) * 10_000) / 100 },
    schedule,
    generation_parameters: { courses: [{ course_id: COURSE_ID, course_name: 'هندسة البرمجيات', lecture_ids: LECTURE_IDS.slice(0, 2), exam_date: dayFromNow(start + 29) }] },
  };
});

const RECORDINGS = Array.from({ length: 20 }, (_, n) => ({
  job_id: RECORDING_ID.slice(0, -2) + String(n + 1).padStart(2, '0'),
  original_file_name: `محاضرة هندسة البرمجيات ${20 - n}.mp3`,
  status: n === 4 ? 'failed' : 'completed',
  summary_status: n === 4 ? 'not_started' : 'completed',
  created_at: new Date(Date.now() - (n + 1) * 86_400_000).toISOString().replace('Z', '000'),
}));
const TRANSCRIPT = Array.from({ length: 12 }, () => 'أهلاً بكم في محاضرة اليوم. سنتحدث عن هندسة المتطلبات، ولماذا يبدأ بها كل مشروع برمجي ناجح، وكيف نجمعها من أصحاب المصلحة ثم نراجعها معهم.').join('\n\n');

const DRAFT = {
  start: null,
  minutes: 120,
  courses: [{ id: COURSE_ID, name: 'هندسة البرمجيات', lectures: LECTURE_IDS.map((id, n) => ({ id, name: LECTURE_NAMES[n] })), exam: dayFromNow(12), level: 'intermediate' }],
};

function startMockGateway(pdf) {
  const server = http.createServer((req, res) => {
    const token = req.headers.authorization?.replace(/^Bearer /, '');
    const url = new URL(req.url, 'http://gateway');
    const send = (body) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(body));
    };
    if (req.method === 'GET' && url.pathname === '/api/me/' && token) {
      const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
      const user = { user_id: claims.sub, username: claims.username, email: 'lh@example.com', phone: '', role: claims.role, must_change_password: false };
      send({ user, student: { student_id: claims.student_id } });
      return;
    }
    if (req.method === 'GET' && token) {
      const courses = coursesOut();
      if (url.pathname === '/api/notifications/user-notifications/') return send(Array.from({ length: 3 }, (_, n) => ({ id: `n${n}`, type: 'summary', message: 'The lecture summary is ready', is_read: false })));
      if (url.pathname === '/stt/jobs/') return send({ jobs: RECORDINGS });
      if (url.pathname === `/stt/stt-status/${RECORDING_ID}/`) return send({ ...RECORDINGS[0], cleaned_transcript: TRANSCRIPT, summary: SUMMARY });
      if (url.pathname === '/api/courses/') return send({ count: courses.length, courses });
      if (url.pathname === `/api/courses/${COURSE_ID}/lectures/`) {
        const { lectures, ...course } = courses[0];
        void lectures;
        return send({ course, lectures: LECTURE_IDS.map((_, n) => lectureOut(n)), count: LECTURE_IDS.length });
      }
      if (url.pathname === '/api/chat/sessions/') return send(CONVERSATION_IDS.map((_, n) => sessionOut(n)));
      if (url.pathname === `/api/chat/sessions/${CONVERSATION_IDS[0]}/`) return send({ session: sessionOut(0), messages: messagesOut() });
      if (url.pathname === `/api/quiz/${QUIZ_ID}/`) return send({ success: true, message: 'ok', data: QUIZ });
      if (url.pathname === '/api/study-plans/') return send({ count: PLANS.length, plans: PLANS.map((plan) => ({ ...plan, schedule: undefined, generation_parameters: undefined })) });
      const plan = PLANS.find((other) => url.pathname === `/api/study-plans/${other.plan_id}/`);
      if (plan) return send(plan);
      if (url.pathname === '/api/quiz/progress/') return send({ success: true, message: 'ok', data: PROGRESS });
      if (url.pathname === '/api/quiz/review-topics/') return send({ success: true, message: 'ok', data: { topic_performance: TOPICS } });
      if (url.pathname === '/api/quiz/mine/') {
        const [page, size] = ['page', 'page_size'].map((name) => Number(url.searchParams.get(name)));
        return send({ success: true, message: 'ok', data: { count: MINE.length, page, page_size: size, quizzes: MINE.slice((page - 1) * size, page * size) } });
      }
      if (url.pathname === `/api/quiz/attempts/${RESULT.attempt_id}/result/`) return send({ success: true, message: 'ok', data: RESULT });
      if (url.pathname === '/api/lectures/names/') return send({ lectures: LECTURE_IDS.map((id, n) => ({ lecture_id: id, lecture_name: LECTURE_NAMES[n], course_id: COURSE_ID, course_name: 'هندسة البرمجيات' })) });
      if (url.pathname === '/api/quiz/attempts/in-progress/') return send({ success: true, message: 'ok', data: [] });
      if (url.pathname === `/api/lectures/${LECTURE_IDS[0]}/summary/`) return send({ lecture_id: LECTURE_IDS[0], summary: SUMMARY });
      if (url.pathname === `/api/media/${STUDENT_ID}/${COURSE_ID}/${LECTURE_IDS[0]}.pdf/`) {
        res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': pdf.length });
        res.end(pdf);
        return;
      }
    }
    res.setHeader('Content-Type', 'application/json');
    res.statusCode = 404;
    res.end(JSON.stringify({ error: `No mock for ${req.method} ${req.url}` }));
  });
  return new Promise((resolve) => server.listen(GATEWAY_PORT, '127.0.0.1', () => resolve(server)));
}

async function waitFor(url, timeoutMs = 60_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`${url} did not come up`);
}

// Each home run: start Chrome on a fresh profile, store a test session through a stub page (no
// app files load, so the measured load is still cold), then point Lighthouse at that Chrome by
// its debugging port. (Passing --user-data-dir through lhci's chromeFlags did not work: the
// launched Chrome came up without the seeded storage.)
async function startSeededChrome(token, url) {
  const dir = mkdtempSync(path.join(tmpdir(), 'moein-lh-'));
  const chrome = spawn(CHROME, [...LAUNCH_FLAGS, '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, 'about:blank'], {
    stdio: 'ignore',
  });
  const exited = new Promise((resolve) => chrome.on('exit', resolve));
  const stop = async () => {
    chrome.kill();
    await exited;
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  try {
    const portFile = path.join(dir, 'DevToolsActivePort');
    const end = Date.now() + 15_000;
    while (!existsSync(portFile) || !readFileSync(portFile, 'utf8').includes('\n')) {
      if (Date.now() > end) throw new Error('Chrome did not start');
      await new Promise((r) => setTimeout(r, 100));
    }
    const port = Number(readFileSync(portFile, 'utf8').split('\n')[0].trim());
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    const page = await browser.contexts()[0].newPage();
    await page.route(`${BASE}/__seed`, (route) =>
      route.fulfill({ contentType: 'text/html', headers: { 'Cache-Control': 'no-store' }, body: '<!doctype html><title>seed</title>' }),
    );
    await page.goto(`${BASE}/__seed`);
    await page.evaluate(([t, draft]) => {
      localStorage.setItem('moein.session', t);
      if (draft) localStorage.setItem('moein.plan.draft.lh-1', draft);
      localStorage.setItem('moein.prefs', JSON.stringify({ lang: 'ar', theme: 'light' }));
    }, [token, url === TIME_URL ? JSON.stringify(DRAFT) : null]);
    await page.close();
    await browser.close(); // disconnects Playwright; Chrome keeps running for Lighthouse
    return { port, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

// Async on purpose: the mock gateway lives in this process and must keep answering while
// Lighthouse runs (spawnSync would block the event loop and leave GET /api/me/ hanging).
function lhci(args) {
  const child = spawn(process.execPath, [LHCI, ...args], { stdio: 'inherit', env: { ...process.env, CHROME_PATH: CHROME } });
  return new Promise((resolve) => child.on('exit', (code) => resolve(code ?? 1)));
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function printScores() {
  const dir = '.lighthouseci';
  const byUrl = new Map();
  for (const file of readdirSync(dir).filter((f) => /^lhr-.*\.json$/.test(f))) {
    const lhr = JSON.parse(readFileSync(path.join(dir, file), 'utf8'));
    const pageOf = (address) => new URL(address).pathname + new URL(address).search;
    const url = pageOf(lhr.requestedUrl);
    const final = pageOf(lhr.finalDisplayedUrl);
    if (final !== url) throw new Error(`${url} ended on ${final}: the run did not measure the intended page`);
    const api = lhr.audits['network-requests'].details.items.filter((item) => /^\/(api|stt)\//.test(new URL(item.url).pathname));
    const bad = api.filter((item) => item.statusCode !== 200);
    if (bad.length) throw new Error(`${url}: API calls did not succeed: ${bad.map((item) => `${item.url} ${item.statusCode}`).join(', ')}`);
    if (url !== '/login' && !api.length) throw new Error(`${url}: GET /api/me/ was never called: the run had no session`);
    if (url === LECTURE_URL) {
      const called = (suffix) => api.some((item) => new URL(item.url).pathname.endsWith(suffix));
      if (!called('/summary/') || !called('.pdf/')) throw new Error(`${url}: the summary or the PDF was never requested`);
    }
    const needed = { '/study-plans': '/api/study-plans/', '/study-plans/new': '/api/courses/', [PLAN_URL]: `/api${PLAN_URL}/`, '/assistant': '/api/chat/sessions/', [CONVERSATION_URL]: `/api/chat/sessions/${CONVERSATION_IDS[0]}/`, [QUIZ_URL]: `/api/quiz/${QUIZ_ID}/`, '/quizzes': '/api/quiz/mine/', [RESULT_URL]: `/api/quiz/attempts/${RESULT.attempt_id}/result/`, '/progress': '/api/quiz/progress/', '/transcription': '/stt/jobs/', [RECORDING_URL]: `/stt/stt-status/${RECORDING_ID}/` }[url];
    if (needed && !api.some((item) => new URL(item.url).pathname === needed)) throw new Error(`${url}: ${needed} was never requested`);
    const scores = byUrl.get(url) ?? [];
    scores.push({
      performance: lhr.categories.performance.score,
      accessibility: lhr.categories.accessibility.score,
      bestPractices: lhr.categories['best-practices'].score,
      lcp: lhr.audits['largest-contentful-paint'].numericValue,
      tbt: lhr.audits['total-blocking-time'].numericValue,
      cls: lhr.audits['cumulative-layout-shift'].numericValue,
    });
    byUrl.set(url, scores);
  }
  console.log(`\nLighthouse ${JSON.parse(readFileSync(require.resolve('lighthouse/package.json'), 'utf8')).version}, default (mobile) preset, ${RUNS} runs per page, medians:`);
  for (const [pathname, runs] of byUrl) {
    const url = PAGE_LABELS[pathname] ?? pathname;
    const m = (key) => median(runs.map((r) => r[key]));
    console.log(
      `  ${url.padEnd(13)} performance ${Math.round(m('performance') * 100)}  accessibility ${Math.round(m('accessibility') * 100)}  best practices ${Math.round(m('bestPractices') * 100)}  | LCP ${Math.round(m('lcp'))} ms  TBT ${Math.round(m('tbt'))} ms  CLS ${m('cls').toFixed(3)}  (runs: ${runs.map((r) => Math.round(r.performance * 100)).join('/')})`,
    );
  }
}

const build = spawnSync('npm', ['run', 'build'], { stdio: 'inherit', shell: true });
if (build.status !== 0) process.exit(build.status ?? 1);

const gateway = await startMockGateway(await makeLecturePdf());
const preview = spawn(`npx vite preview --port ${PREVIEW_PORT} --strictPort`, {
  shell: true,
  stdio: 'ignore',
  env: { ...process.env, GATEWAY_PROXY_TARGET: `http://127.0.0.1:${GATEWAY_PORT}` },
});
let status = 1;
try {
  await waitFor(`${BASE}/login`);
  rmSync('.lighthouseci', { recursive: true, force: true });

  if (PAGES.includes('/login') && (await lhci(['collect', '--additive', `--url=${BASE}/login`, `--numberOfRuns=${RUNS}`])) !== 0) throw new Error('collect /login failed');
  for (const page of PAGES.filter((p) => p !== '/login')) {
    for (let i = 0; i < RUNS; i += 1) {
      const chrome = await startSeededChrome(makeToken('sara'), page);
      let code;
      try {
        code = await lhci(['collect', '--additive', `--url=${BASE}${page}`, '--numberOfRuns=1', '--settings.disableStorageReset=true', `--settings.port=${chrome.port}`]);
      } finally {
        await chrome.stop();
      }
      if (code !== 0) throw new Error(`collect ${page} failed`);
    }
  }
  printScores();
  status = await lhci(['assert']);
  await lhci(['upload']);
} catch (error) {
  console.error(error);
} finally {
  gateway.close();
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(preview.pid), '/T', '/F'], { stdio: 'ignore' });
  else preview.kill();
}
process.exit(status);
