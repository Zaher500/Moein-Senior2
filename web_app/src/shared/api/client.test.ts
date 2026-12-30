import { delay } from 'msw';
import { HttpResponse, http } from 'msw/http';
import { describe, expect, it, vi } from 'vitest';
import { getSession, signIn, subscribeSessionEnded } from '../../features/auth/session';
import { makeToken } from '../../test/fixtures';
import { server } from '../../test/msw/server';
import { buildUrl, request } from './client';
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

describe('buildUrl', () => {
  it('keeps the exact trailing slash and adds the query', () => {
    expect(buildUrl('/api/me/')).toBe(`${window.location.origin}/api/me/`);
    expect(buildUrl('/api/lectures/names/', { ids: 'a,b' })).toBe(
      `${window.location.origin}/api/lectures/names/?ids=a%2Cb`,
    );
  });

  it.each(['/api/me', 'api/me/', '/api/me/?x=1'])('rejects %s', (path) => {
    expect(() => buildUrl(path)).toThrow();
  });
});

describe('request', () => {
  it('sends JSON and the Bearer token, and parses JSON', async () => {
    const token = makeToken();
    signIn(token);
    let seen: { auth: string | null; type: string | null; body: unknown } | undefined;
    server.use(
      http.post('*/api/echo/', async ({ request: req }) => {
        seen = { auth: req.headers.get('Authorization'), type: req.headers.get('Content-Type'), body: await req.json() };
        return HttpResponse.json({ ok: true });
      }),
    );
    await expect(request('/api/echo/', { method: 'POST', json: { a: 1 } })).resolves.toEqual({ ok: true });
    expect(seen).toEqual({ auth: `Bearer ${token}`, type: 'application/json', body: { a: 1 } });
  });

  it('omits the token when auth is false', async () => {
    signIn(makeToken());
    let auth: string | null = 'unset';
    server.use(
      http.post('*/api/login/', ({ request: req }) => {
        auth = req.headers.get('Authorization');
        return HttpResponse.json({});
      }),
    );
    await request('/api/login/', { method: 'POST', json: {}, auth: false });
    expect(auth).toBeNull();
  });

  it('sends FormData as multipart without a JSON content type', async () => {
    let type = '';
    let field: FormDataEntryValue | null = null;
    server.use(
      http.post('*/api/upload/', async ({ request: req }) => {
        type = req.headers.get('Content-Type') ?? '';
        field = (await req.formData()).get('title');
        return HttpResponse.json({ ok: true });
      }),
    );
    const form = new FormData();
    form.set('title', 'Lecture 1');
    await request('/api/upload/', { method: 'POST', formData: form });
    expect(type).toMatch(/^multipart\/form-data; boundary=/);
    expect(field).toBe('Lecture 1');
  });

  it('returns undefined for 204', async () => {
    server.use(http.delete('*/api/thing/', () => new HttpResponse(null, { status: 204 })));
    await expect(request('/api/thing/', { method: 'DELETE' })).resolves.toBeUndefined();
  });

  it('normalizes an error body', async () => {
    server.use(http.post('*/api/signup/', () => HttpResponse.json({ email: ['user with this email already exists.'] }, { status: 400 })));
    const error = await caught(request('/api/signup/', { method: 'POST', json: {}, auth: false }));
    expect(error.status).toBe(400);
    expect(error.fieldErrors).toEqual({ email: ['user with this email already exists.'] });
  });

  it('reports a non-JSON error page as invalid_response', async () => {
    server.use(http.get('*/api/boom/', () => new HttpResponse('<html>Server Error</html>', { status: 500 })));
    const error = await caught(request('/api/boom/'));
    expect(error).toMatchObject({ status: 500, code: 'invalid_response' });
  });

  it('reports a non-JSON success body as invalid_response', async () => {
    server.use(http.get('*/api/html/', () => new HttpResponse('<html></html>', { status: 200 })));
    expect((await caught(request('/api/html/'))).code).toBe('invalid_response');
  });

  it('reports a network failure', async () => {
    server.use(http.get('*/api/down/', () => HttpResponse.error()));
    expect(await caught(request('/api/down/'))).toMatchObject({ status: 0, code: 'network' });
  });

  it('times out after timeoutMs', async () => {
    server.use(
      http.get('*/api/slow/', async () => {
        await delay(200);
        return HttpResponse.json({});
      }),
    );
    expect(await caught(request('/api/slow/', { timeoutMs: 20 }))).toMatchObject({ status: 0, code: 'timeout' });
  });

  it('reports a caller abort as aborted', async () => {
    server.use(
      http.get('*/api/slow/', async () => {
        await delay(200);
        return HttpResponse.json({});
      }),
    );
    const controller = new AbortController();
    const pending = request('/api/slow/', { signal: controller.signal });
    controller.abort();
    expect((await caught(pending)).code).toBe('aborted');
  });
});

describe('401 handling', () => {
  it('a 401 without a token (login form) does not end the session', async () => {
    signIn(makeToken());
    server.use(
      http.post('*/api/login/', () =>
        HttpResponse.json({ non_field_errors: ['Invalid username or password'] }, { status: 401 }),
      ),
    );
    await caught(request('/api/login/', { method: 'POST', json: {}, auth: false }));
    expect(getSession()).not.toBeNull();
  });

  it('5 parallel 401s end the session once', async () => {
    signIn(makeToken());
    const ended = vi.fn();
    subscribeSessionEnded(ended);
    server.use(http.get('*/api/me/', () => HttpResponse.json({ error: 'Token invalid or revoked' }, { status: 401 })));
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => request('/api/me/')));
    expect(results.every((r) => r.status === 'rejected')).toBe(true);
    expect(getSession()).toBeNull();
    expect(ended).toHaveBeenCalledTimes(1);
    expect(ended).toHaveBeenCalledWith('unauthorized', 'user-1');
  });

  it('a late 401 for an old token does not end a newer session', async () => {
    const oldToken = makeToken({ userId: 'old' });
    signIn(oldToken);
    server.use(
      http.get('*/api/me/', async () => {
        await delay(30);
        return HttpResponse.json({ error: 'Token expired' }, { status: 401 });
      }),
    );
    const pending = request('/api/me/');
    const newToken = makeToken({ userId: 'new' });
    signIn(newToken);
    await caught(pending);
    expect(getSession()?.token).toBe(newToken);
  });

  it('a 503 "Token validation service unavailable" does not log out', async () => {
    signIn(makeToken());
    server.use(
      http.get('*/api/me/', () => HttpResponse.json({ error: 'Token validation service unavailable' }, { status: 503 })),
    );
    expect((await caught(request('/api/me/'))).status).toBe(503);
    expect(getSession()).not.toBeNull();
  });
});
