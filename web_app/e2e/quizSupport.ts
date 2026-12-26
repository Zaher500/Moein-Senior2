import type { Page, Route } from '@playwright/test';
import ar from '../src/features/quizzes/locales/ar.json' with { type: 'json' };
import en from '../src/features/quizzes/locales/en.json' with { type: 'json' };
import { createQuizServer, type ServerQuiz } from '../src/test/quizServer';
import type { MockApi } from './support';

export { mixedQuiz, sampleQuiz } from '../src/test/quizServer';
export const quizTexts = { ar: ar.quiz, en: en.quiz } as const;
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
    createDelayMs: 0,
    /** The next creation, in the same two ways. */
    loseCreate: null as 'arrived' | 'sent' | null,
  };
  const handler = async (route: Route, body: Record<string, unknown>) => {
    const method = route.request().method();
    const path = new URL(route.request().url()).pathname;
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
      const lost = control.loseCreate;
      control.loseCreate = null;
      if (lost === 'arrived') quiz.handle(method, path, body);
      if (lost) return route.abort('connectionreset');
    }
    if (control.down) return route.abort('internetdisconnected');
    const reply = quiz.handle(method, path, body);
    await route.fulfill({ status: reply?.status ?? 501, contentType: 'application/json', body: reply?.status === 204 ? '' : JSON.stringify(reply?.body ?? {}) });
  };
  for (const key of [
    'GET /api/quiz/progress/',
    'GET /api/quiz/attempts/in-progress/',
    'PUT /api/quiz/attempts/:id/answer/',
    'POST /api/quiz/:id/attempts/start/',
    'POST /api/quiz/:id/submit/',
    'GET /api/quiz/:id/',
    'GET /api/quiz/:id/status/',
    'DELETE /api/quiz/:id/',
    'GET /api/quiz/lecture/:id/',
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
