import { delay } from 'msw';
import { HttpResponse, http } from 'msw/http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getSession, signIn, subscribeSessionEnded } from '../../features/auth/session';
import { makeToken } from '../../test/fixtures';
import { server } from '../../test/msw/server';
import { requestBlob, uploadWithProgress, UPLOAD_RESPONSE_TIMEOUT_MS, UPLOAD_STALL_TIMEOUT_MS } from './client';
import { ApiError } from './errors';

async function caught(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    return error as ApiError;
  }
  throw new Error('expected the request to fail');
}

describe('requestBlob', () => {
  it('sends the token and returns the body as a Blob', async () => {
    const token = makeToken();
    signIn(token);
    let auth: string | null = null;
    server.use(
      http.get('*/api/media/s/c/file.pdf/', ({ request }) => {
        auth = request.headers.get('Authorization');
        return new HttpResponse(new Uint8Array([37, 80, 68, 70]), { headers: { 'Content-Type': 'application/pdf' } });
      }),
    );
    const blob = await requestBlob('/api/media/s/c/file.pdf/');
    expect(auth).toBe(`Bearer ${token}`);
    expect(blob.type).toBe('application/pdf');
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(new Uint8Array([37, 80, 68, 70]));
  });

  it('normalizes a JSON error body like request()', async () => {
    server.use(http.get('*/api/summarize/summary/x/pdf/', () => HttpResponse.json({ error: 'Summary not ready' }, { status: 404 })));
    expect(await caught(requestBlob('/api/summarize/summary/x/pdf/'))).toMatchObject({ status: 404, message: 'Summary not ready' });
  });

  it('a 401 ends the session, as in request()', async () => {
    signIn(makeToken());
    const ended = vi.fn();
    subscribeSessionEnded(ended);
    server.use(http.get('*/api/file/', () => HttpResponse.json({ error: 'Token expired' }, { status: 401 })));
    await caught(requestBlob('/api/file/'));
    expect(getSession()).toBeNull();
    expect(ended).toHaveBeenCalledWith('unauthorized', 'user-1');
  });

  it('stops with too_large when Content-Length is above maxBytes', async () => {
    server.use(
      http.get('*/api/big/', () => new HttpResponse(new Uint8Array(2048), { headers: { 'Content-Length': '2048' } })),
    );
    expect(await caught(requestBlob('/api/big/', { maxBytes: 1024 }))).toMatchObject({ code: 'too_large', status: 200 });
    await expect(requestBlob('/api/big/', { maxBytes: 4096 })).resolves.toBeInstanceOf(Blob);
  });

  it('times out and reports a caller abort', async () => {
    server.use(
      http.get('*/api/slow/', async () => {
        await delay(200);
        return new HttpResponse('x');
      }),
    );
    expect(await caught(requestBlob('/api/slow/', { timeoutMs: 20 }))).toMatchObject({ status: 0, code: 'timeout' });
    const controller = new AbortController();
    const pending = requestBlob('/api/slow/', { signal: controller.signal });
    controller.abort();
    expect((await caught(pending)).code).toBe('aborted');
  });
});

/** Stand-in for XMLHttpRequest: the test drives progress, completion and errors by hand. */
class FakeXhr {
  static last: FakeXhr | undefined;
  upload: { onprogress: ((event: ProgressEvent) => void) | null; onload: (() => void) | null } = { onprogress: null, onload: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  status = 0;
  responseText = '';
  method = '';
  url = '';
  headers: Record<string, string> = {};
  body: unknown;
  aborted = false;

  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send(body: unknown) {
    this.body = body;
    FakeXhr.last = this;
  }
  abort() {
    this.aborted = true;
  }

  progress(loaded: number, total: number) {
    this.upload.onprogress?.({ loaded, total, lengthComputable: true } as ProgressEvent);
  }
  bodySent() {
    this.upload.onload?.();
  }
  respond(status: number, body: unknown) {
    this.status = status;
    this.responseText = typeof body === 'string' ? body : JSON.stringify(body);
    this.onload?.();
  }
}

function useFakeXhr(): () => FakeXhr {
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
  return () => {
    if (!FakeXhr.last) throw new Error('no request sent');
    return FakeXhr.last;
  };
}

describe('uploadWithProgress', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    FakeXhr.last = undefined;
  });

  it('sends the form with the token, reports progress and parses the JSON answer', async () => {
    const xhr = useFakeXhr();
    const token = makeToken();
    signIn(token);
    const onProgress = vi.fn();
    const onBodySent = vi.fn();
    const form = new FormData();
    form.set('lecture_name', 'Week 1');

    const pending = uploadWithProgress('/api/courses/c1/lectures/upload/', form, { onProgress, onBodySent });
    expect(xhr()).toMatchObject({ method: 'POST', url: `${window.location.origin}/api/courses/c1/lectures/upload/`, body: form });
    expect(xhr().headers).toEqual({ Accept: 'application/json', Authorization: `Bearer ${token}` });

    xhr().progress(50, 200);
    xhr().progress(200, 200);
    xhr().bodySent();
    xhr().respond(201, { message: 'Lecture uploaded successfully', lecture: { lecture_id: 'l1' } });

    await expect(pending).resolves.toEqual({ message: 'Lecture uploaded successfully', lecture: { lecture_id: 'l1' } });
    expect(onProgress.mock.calls).toEqual([
      [50, 200],
      [200, 200],
    ]);
    expect(onBodySent).toHaveBeenCalledTimes(1);
  });

  it('normalizes server errors like request()', async () => {
    const xhr = useFakeXhr();
    const pending = uploadWithProgress('/api/up/', new FormData());
    xhr().respond(400, { lecture_name: ['This field is required.'] });
    expect(await caught(pending)).toMatchObject({ status: 400, fieldErrors: { lecture_name: ['This field is required.'] } });
  });

  it('a 401 ends the session, as in request()', async () => {
    const xhr = useFakeXhr();
    signIn(makeToken());
    const pending = uploadWithProgress('/api/up/', new FormData());
    xhr().respond(401, { error: 'Token expired' });
    expect((await caught(pending)).status).toBe(401);
    expect(getSession()).toBeNull();
  });

  it('a non-JSON success body is invalid_response; a network error is network', async () => {
    let xhr = useFakeXhr();
    let pending = uploadWithProgress('/api/up/', new FormData());
    xhr().respond(201, '<html></html>');
    expect((await caught(pending)).code).toBe('invalid_response');

    xhr = useFakeXhr();
    pending = uploadWithProgress('/api/up/', new FormData());
    xhr().onerror?.();
    expect(await caught(pending)).toMatchObject({ status: 0, code: 'network' });
  });

  it('cancel: the caller signal aborts the request', async () => {
    const xhr = useFakeXhr();
    const controller = new AbortController();
    const pending = uploadWithProgress('/api/up/', new FormData(), { signal: controller.signal });
    controller.abort();
    expect((await caught(pending)).code).toBe('aborted');
    expect(xhr().aborted).toBe(true);
  });

  it('an already aborted signal sends nothing', async () => {
    useFakeXhr();
    const controller = new AbortController();
    controller.abort();
    expect((await caught(uploadWithProgress('/api/up/', new FormData(), { signal: controller.signal }))).code).toBe('aborted');
    expect(FakeXhr.last).toBeUndefined();
  });

  it('times out when the upload stalls; progress restarts the stall timer', async () => {
    vi.useFakeTimers();
    const xhr = useFakeXhr();
    const pending = uploadWithProgress('/api/up/', new FormData());
    const result = caught(pending);

    vi.advanceTimersByTime(UPLOAD_STALL_TIMEOUT_MS - 1);
    xhr().progress(10, 100); // still moving
    vi.advanceTimersByTime(UPLOAD_STALL_TIMEOUT_MS - 1);
    expect(xhr().aborted).toBe(false);
    vi.advanceTimersByTime(1);

    expect(await result).toMatchObject({ status: 0, code: 'timeout' });
    expect(xhr().aborted).toBe(true);
  });

  it('after the body is sent, waits for the answer with the response timeout', async () => {
    vi.useFakeTimers();
    const xhr = useFakeXhr();
    const onBodySent = vi.fn();
    const result = caught(uploadWithProgress('/api/up/', new FormData(), { onBodySent }));

    xhr().progress(100, 100);
    xhr().bodySent();
    expect(onBodySent).toHaveBeenCalled();
    vi.advanceTimersByTime(UPLOAD_STALL_TIMEOUT_MS + 1); // the stall timer no longer applies
    expect(xhr().aborted).toBe(false);
    vi.advanceTimersByTime(UPLOAD_RESPONSE_TIMEOUT_MS - UPLOAD_STALL_TIMEOUT_MS);

    expect(await result).toMatchObject({ code: 'timeout' });
  });

  it('works with the real XMLHttpRequest (through MSW)', async () => {
    const token = makeToken();
    signIn(token);
    let seen: { auth: string | null; type: string; body: string } | undefined;
    server.use(
      http.post('*/api/courses/c1/lectures/upload/', async ({ request }) => {
        // Raw body: MSW's formData() parser rejects jsdom's File objects (a test-environment mismatch).
        seen = { auth: request.headers.get('Authorization'), type: request.headers.get('Content-Type') ?? '', body: await request.text() };
        return HttpResponse.json({ ok: true }, { status: 201 });
      }),
    );
    const form = new FormData();
    form.set('lecture_name', 'محاضرة 1');
    form.set('file', new File(['%PDF'], 'week 1.pdf', { type: 'application/pdf' }));
    await expect(uploadWithProgress('/api/courses/c1/lectures/upload/', form)).resolves.toEqual({ ok: true });
    expect(seen?.auth).toBe(`Bearer ${token}`);
    expect(seen?.type).toMatch(/^multipart\/form-data; boundary=/);
    expect(seen?.body).toContain('name="lecture_name"\r\n\r\nمحاضرة 1');
    expect(seen?.body).toContain('filename="week 1.pdf"');
  });
});
