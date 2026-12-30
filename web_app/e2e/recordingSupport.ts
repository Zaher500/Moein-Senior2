import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page, Route } from '@playwright/test';
import ar from '../src/features/recordings/locales/ar.json' with { type: 'json' };
import en from '../src/features/recordings/locales/en.json' with { type: 'json' };
import { fileNameIn, recordingServer } from '../src/test/recordingServer';
import { fulfillJson, makeToken, mockApi, prepare, type Lang, type MockApi, type Theme } from './support';

export const recordingTexts = { ar: ar.recordings, en: en.recordings } as const;

/** Takes the whole file, then hangs up: only a real server can (an intercepted request never leaves the browser). */
async function hangUp(route: Route) {
  const server = createServer((request) => request.resume().on('end', () => (request.socket.destroy(), server.close()))).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  await route.continue({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` });
}

/** The speech-to-text service, in memory. */
export function mockRecordings(api: MockApi) {
  const service = Object.assign(recordingServer(), {
    /** An upload: 'arrived' and then its answer is lost, or it is 'lost' on the way. */
    lose: null as 'arrived' | 'lost' | null,
    uploadMs: 0,
    /** Deletes answer 409: the service began to work on it again. */
    inUse: false,
    down: false,
  });
  api.on('POST /stt/upload/', async (route) => {
    if (service.uploadMs) await new Promise((resolve) => setTimeout(resolve, service.uploadMs));
    const name = fileNameIn(route.request().postDataBuffer()?.toString('utf8') ?? '');
    const lost = service.lose;
    if (lost === 'arrived') service.upload(name);
    if (lost) return hangUp(route);
    const reply = service.upload(name);
    return fulfillJson(route, reply.status, reply.body);
  });
  for (const key of ['GET /stt/jobs/', 'GET /stt/stt-status/:id/', 'DELETE /stt/jobs/:id/']) {
    api.on(key, (route) => {
      if (service.down) return fulfillJson(route, 503, { error: 'Cannot connect to service' });
      const [method, path] = [route.request().method(), new URL(route.request().url()).pathname];
      if (method === 'DELETE' && service.inUse) return fulfillJson(route, 409, { error: 'Job cannot be deleted in its current state' });
      const reply = service.handle(method, path)!;
      return fulfillJson(route, reply.status, reply.body);
    });
  }
  return service;
}
export type RecordingControl = ReturnType<typeof mockRecordings>;

const NAMES = {
  ar: ['محاضرة هندسة المتطلبات.mp3', 'قواعد البيانات - الأسبوع الثالث.m4a', 'مراجعة الشبكات قبل الامتحان.wav', 'الذكاء الاصطناعي 2.ogg', 'Software testing, week 4.mp3', 'تسجيل من آخر القاعة.webm'],
  en: ['Requirements engineering.mp3', 'Databases - week 3.m4a', 'Networks, before the exam.wav', 'Artificial intelligence 2.ogg', 'محاضرة اختبار البرمجيات.mp3', 'From the back of the room.webm'],
};
/** One recording in each state, newest first: 1 waiting, 2 transcribing (late), 3 summarizing, 4 ready, 5 no summary, 6 failed. */
export function everyState(service: RecordingControl, lang: Lang) {
  const states = [
    { status: 'queued', minutesAgo: 1 },
    { status: 'processing', minutesAgo: 45 },
    { status: 'completed', summary_status: 'processing', minutesAgo: 50 },
    { status: 'completed' },
    { status: 'completed', summary_status: 'failed' },
    { status: 'failed' },
  ] as const;
  states.forEach((state, i) => service.add(i + 1, { original_file_name: NAMES[lang][i], ...state }));
}

export async function setupRecordings(page: Page, { lang = 'en', theme = 'light', fill }: { lang?: Lang; theme?: Theme; fill?: (service: RecordingControl) => void } = {}) {
  const api = await mockApi(page);
  const service = mockRecordings(api);
  fill?.(service);
  await prepare(page, { lang, theme, token: makeToken('sara') });
  return { api, service, s: recordingTexts[lang] };
}
