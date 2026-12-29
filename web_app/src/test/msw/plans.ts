import { delay } from 'msw';
import { HttpResponse, http } from 'msw/http';
import { createPlanServer, planLectures, type ServerPlan } from '../planServer';

/** Handlers for an in-memory Study plan service. `before` can answer (or fail, or hold back) a request in its place. */
export function planHandlers(plans: ServerPlan[], before?: (call: string) => Promise<Response | void> | Response | void, deleted: number[] = []) {
  const server = createPlanServer(plans);
  const calls: string[] = [];
  const answer = async (request: Request) => {
    const path = new URL(request.url).pathname;
    calls.push(`${request.method} ${path}`);
    const body = request.method === 'PATCH' || request.method === 'POST' ? ((await request.json()) as Record<string, unknown>) : {};
    const own = await before?.(`${request.method} ${path}`);
    if (own) return own;
    await delay(0);
    const reply = server.handle(request.method, path, body);
    if (reply?.status === 204) return new HttpResponse(null, { status: 204 });
    return HttpResponse.json((reply?.body ?? { error: 'no mock' }) as object, { status: reply?.status ?? 501 });
  };
  const handlers = [
    http.all('*/api/study-plans/', ({ request }) => answer(request)),
    http.all('*/api/study-plans/*', ({ request }) => answer(request)),
    http.get('*/api/lectures/names/', async ({ request }) => {
      const own = await before?.('GET names');
      return own ?? HttpResponse.json({ lectures: planLectures('en', new URL(request.url).searchParams.get('ids')!.split(','), deleted) });
    }),
  ];
  return { ...server, calls, handlers };
}
