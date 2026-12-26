import { delay } from 'msw';
import { HttpResponse, http } from 'msw/http';
import { createQuizServer, formFields, type QuizServer, type ServerQuiz } from '../quizServer';

/** Handlers for an in-memory Quiz service. `before` can answer (or fail) a request in its place. */
export function quizHandlers(quizzes: ServerQuiz[], before?: (call: string, server: QuizServer, search: string) => Promise<Response | void> | Response | void) {
  const quiz = createQuizServer(quizzes);
  const handler = http.all('*/api/quiz/*', async ({ request }) => {
    const { pathname: path, search } = new URL(request.url);
    const body = ['GET', 'DELETE'].includes(request.method) ? {} : path.endsWith('/file/') ? formFields(await request.text()) : ((await request.json()) as Record<string, unknown>);
    const own = await before?.(`${request.method} ${path}`, quiz, search);
    if (own) return own;
    await delay(0);
    const reply = quiz.handle(request.method, path + search, body);
    if (reply?.status === 204) return new HttpResponse(null, { status: 204 });
    return HttpResponse.json((reply?.body ?? { error: 'no mock' }) as object, { status: reply?.status ?? 501 });
  });
  return { quiz, handler };
}
