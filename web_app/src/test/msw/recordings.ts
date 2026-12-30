import { delay } from 'msw';
import { HttpResponse, http } from 'msw/http';
import { fileNameIn, recordingServer } from '../recordingServer';

/** Handlers for an in-memory speech-to-text service. `before` can answer (or fail, or hold back) a request in its place. */
export function recordingHandlers(before?: (call: string) => Promise<Response | void> | Response | void) {
  const service = recordingServer();
  const calls: string[] = [];
  const handler = http.all('*/stt/*', async ({ request }) => {
    const path = new URL(request.url).pathname;
    const call = `${request.method} ${path}`;
    calls.push(call);
    const name = request.method === 'POST' ? fileNameIn(await request.text()) : '';
    const own = await before?.(call);
    if (own) return own;
    await delay(0);
    const reply = request.method === 'POST' ? service.upload(name) : service.handle(request.method, path);
    return HttpResponse.json((reply?.body ?? { error: 'no mock' }) as object, { status: reply?.status ?? 501 });
  });
  return { service, calls, handler };
}
