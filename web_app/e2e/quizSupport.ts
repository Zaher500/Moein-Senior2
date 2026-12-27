import type { Page, Route } from '@playwright/test';
import ar from '../src/features/quizzes/locales/ar.json' with { type: 'json' };
import en from '../src/features/quizzes/locales/en.json' with { type: 'json' };
import formsAr from '../src/features/quizzes/locales/forms.ar.json' with { type: 'json' };
import formsEn from '../src/features/quizzes/locales/forms.en.json' with { type: 'json' };
import progressAr from '../src/features/progress/locales/ar.json' with { type: 'json' };
import progressEn from '../src/features/progress/locales/en.json' with { type: 'json' };
import { createQuizServer, formFields, sampleQuiz, type ServerQuiz } from '../src/test/quizServer';
import type { MockApi } from './support';

export { mixedQuiz, sampleQuiz } from '../src/test/quizServer';
export const quizTexts = {
  ar: { ...ar.quiz, ...formsAr.quiz, create: { ...ar.quiz.create, ...formsAr.quiz.create } },
  en: { ...en.quiz, ...formsEn.quiz, create: { ...en.quiz.create, ...formsEn.quiz.create } },
} as const;
export const DONT_KNOW = "I don't know";

/** The in-memory Quiz service behind the mock gateway, with the ways a connection can fail. `quiz`: one that other tabs use too. */
export function mockQuizzes(api: MockApi, quizzes: ServerQuiz[], quiz = createQuizServer(quizzes)) {
  const control = {
    /** Nothing reaches the server. */
    down: false,
    /** Saving an answer takes this long. */
    saveDelayMs: 0,
    submitDelayMs: 0,
    /** The next submit: its answer is lost after it 'arrived', or it is lost on the way ('sent'). */
    loseSubmit: null as 'arrived' | 'sent' | null,
    deleteDelayMs: 0,
    /** The next deletes are refused. */
    refuseDelete: false,
    /** The gateway's answer to a file: refused by its check, with this `reason`. */
    refuseFile: null as string | null,
    createDelayMs: 0,
    /** The next creation, in the same two ways. */
    loseCreate: null as 'arrived' | 'sent' | null,
  };
  const handler = async (route: Route, body: Record<string, unknown>) => {
    const method = route.request().method();
    const { pathname: path, search } = new URL(route.request().url());
    if (path.endsWith('/file/')) body = formFields(route.request().postDataBuffer()?.toString('utf8') ?? '');
    if (control.down) return route.abort('internetdisconnected');
    if (method === 'PUT' && control.saveDelayMs) await new Promise((resolve) => setTimeout(resolve, control.saveDelayMs));
    if (path.endsWith('/submit/')) {
      if (control.submitDelayMs) await new Promise((resolve) => setTimeout(resolve, control.submitDelayMs));
      const lost = control.loseSubmit;
      control.loseSubmit = null;
      if (lost === 'arrived') quiz.handle(method, path, body);
      if (lost) return route.abort('connectionreset');
    }
    if (path.includes('/generate/')) {
      if (control.createDelayMs) await new Promise((resolve) => setTimeout(resolve, control.createDelayMs));
      if (control.refuseFile && path.endsWith('/file/')) return route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ error: 'File flagged by 12 engines', reason: control.refuseFile }) });
      const lost = control.loseCreate;
      control.loseCreate = null;
      if (lost === 'arrived') quiz.handle(method, path, body);
      if (lost) return route.abort('connectionreset');
    }
    if (control.down) return route.abort('internetdisconnected');
    if (method === 'DELETE') {
      if (control.deleteDelayMs) await new Promise((resolve) => setTimeout(resolve, control.deleteDelayMs));
      if (control.refuseDelete) return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
    }
    const reply = quiz.handle(method, path + search, body);
    await route.fulfill({ status: reply?.status ?? 501, contentType: 'application/json', body: reply?.status === 204 ? '' : JSON.stringify(reply?.body ?? {}) });
  };
  for (const key of [
    'GET /api/quiz/mine/',
    'GET /api/quiz/progress/',
    'GET /api/quiz/review-topics/',
    'GET /api/quiz/attempts/:id/result/',
    'GET /api/quiz/attempts/in-progress/',
    'PUT /api/quiz/attempts/:id/answer/',
    'POST /api/quiz/:id/attempts/start/',
    'POST /api/quiz/:id/submit/',
    'GET /api/quiz/:id/',
    'GET /api/quiz/:id/status/',
    'DELETE /api/quiz/:id/',
    'POST /api/quiz/generate/:kind/',
  ]) {
    api.on(key, handler);
  }
  return Object.assign(control, { quiz });
}

export const quizUrl = (quiz: ServerQuiz) => `/quizzes/${quiz.quiz_id}`;
export const resultUrl = (quiz: ServerQuiz, attempt: string) => `${quizUrl(quiz)}/results/${attempt}`;

/** Clicks Start or Continue. */
export async function begin(page: Page, lang: 'ar' | 'en') {
  const t = quizTexts[lang].start;
  await page.getByRole('button', { name: new RegExp(`^(${t.start}|${t.continue})$`) }).click();
  await page.getByRole('radiogroup').waitFor();
}

const TOPICS = {
  ar: ['أهداف هندسة المتطلبات', 'المتطلبات غير الوظيفية', 'المتطلبات الوظيفية', 'مراجعة المتطلبات وتغيّرها', 'أصحاب المصلحة'],
  en: ['Goals of requirements engineering', 'Non-functional requirements', 'Functional requirements', 'Reviewing and changing requirements', 'Stakeholders'],
};
const DAY_MS = 86_400_000;
/** A finished quiz, `days` ago. Its topics can be reviewed; `answers` as in `attempt`. */
export function finished(quizzes: ReturnType<typeof mockQuizzes>, lang: 'ar' | 'en', n: number, days: number, answers: Array<string | null>, over: Partial<ServerQuiz> = {}, topics = TOPICS[lang]) {
  const { quiz: service } = quizzes;
  const at = new Date(Date.now() - days * DAY_MS).toISOString();
  const like = sampleQuiz(lang, n);
  const quiz: ServerQuiz = { ...like, created_at: at, ...over, questions: like.questions.map((question, i) => ({ ...question, topic: topics[i] })) };
  service.state.quizzes.push(quiz);
  const attempt = service.attempt(quiz, answers, true);
  service.state.attempts.find((other) => other.attempt_id === attempt)!.submitted_at = at;
  return { quiz, attempt };
}

export const progressTexts = { ar: progressAr.myProgress, en: progressEn.myProgress } as const;
/**
 * Six results, oldest first: three of the first lecture, two of a deleted one, one of a file. The second question
 * is always wrong. Four of them are of the same course.
 */
export function fillProgress(quizzes: ReturnType<typeof mockQuizzes>, lang: 'ar' | 'en', lecture: { lecture_id: string; course_id: string; lecture_name: string }) {
  const of = { lecture_id: lecture.lecture_id, course_id: lecture.course_id, title: lecture.lecture_name };
  const [R, W] = ['right', 'wrong'];
  return [
    finished(quizzes, lang, 801, 30, [W, W, R, R, W], of),
    finished(quizzes, lang, 802, 24, [R, W, R, R, W], of),
    finished(quizzes, lang, 803, 16, [R, W, W, R, R], { ...of, lecture_id: '30000000-0000-4000-8000-000000000999' }),
    finished(quizzes, lang, 804, 9, [R, W, R, DONT_KNOW, R], { ...of, lecture_id: '30000000-0000-4000-8000-000000000999' }),
    finished(quizzes, lang, 805, 5, [R, W, R, R, R], { lecture_id: null, course_id: null, source: 'FILE', title: lang === 'ar' ? 'ملخص الفصل الثالث' : 'Chapter 3 summary' }),
    finished(quizzes, lang, 806, 1, [R, W, R, R, R], of),
  ];
}
