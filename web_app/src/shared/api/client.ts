import { abortedError, ApiError, networkError, normalizeError, timeoutError } from './errors';

// The one HTTP entry point. Everything goes to the API Gateway.

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface RequestOptions {
  method?: HttpMethod;
  /** Sent as JSON. */
  json?: unknown;
  /** Sent as multipart/form-data (the browser sets the boundary). */
  formData?: FormData;
  /** Attach the Bearer token (default true). Public auth endpoints pass false. */
  auth?: boolean;
  /** Abort after this many ms (default 20 s; the gateway itself gives up at 60 s). */
  timeoutMs?: number;
  /** Caller cancellation, e.g. TanStack Query's signal. */
  signal?: AbortSignal;
  query?: Record<string, string>;
}

export const DEFAULT_TIMEOUT_MS = 20_000;

interface ClientHooks {
  getToken: () => string | null;
  /** Called with the token that got a 401, so stale responses for an old token are ignored. */
  onUnauthorized: (token: string) => void;
}

let hooks: ClientHooks = { getToken: () => null, onUnauthorized: () => {} };

/** The session module plugs in here; keeps shared/api free of feature imports. */
export function configureApiClient(next: ClientHooks): void {
  hooks = next;
}

// Gateway public paths are matched exactly, trailing slash included ("/api/login/").
const PATH_PATTERN = /^\/[^?#]*\/$/;

export function buildUrl(path: string, query?: Record<string, string>): string {
  if (!PATH_PATTERN.test(path)) {
    throw new Error(`API path must start and end with "/": ${path}`);
  }
  const base = import.meta.env.VITE_API_BASE_URL || window.location.origin;
  const url = new URL(path, base.endsWith('/') ? base : `${base}/`);
  for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value);
  return url.toString();
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', json, formData, auth = true, timeoutMs = DEFAULT_TIMEOUT_MS, signal, query } = options;

  const headers: Record<string, string> = { Accept: 'application/json' };
  let body: BodyInit | undefined;
  if (formData) {
    body = formData;
  } else if (json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(json);
  }

  const token = auth ? hooks.getToken() : null;
  if (token) headers.Authorization = `Bearer ${token}`;

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onCallerAbort = () => controller.abort();
  signal?.addEventListener('abort', onCallerAbort);

  let response: Response;
  let text: string;
  try {
    response = await fetch(buildUrl(path, query), { method, headers, body, signal: controller.signal });
    text = await response.text();
  } catch (cause) {
    if (timedOut) throw timeoutError(timeoutMs);
    if (signal?.aborted) throw abortedError();
    throw networkError(cause);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onCallerAbort);
  }

  const parsed = parseJson(text);

  if (!response.ok) {
    const error = normalizeError(response.status, parsed);
    // Only a 401 for a request that carried our token means "this session is over".
    // A 401 from the login form (no token) is just a form error.
    if (response.status === 401 && token) hooks.onUnauthorized(token);
    throw error;
  }

  if (response.status === 204 || text === '') return undefined as T;
  if (parsed === undefined) {
    throw new ApiError({ status: response.status, code: 'invalid_response', message: 'Response is not JSON' });
  }
  return parsed as T;
}

function parseJson(text: string): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined; // e.g. an HTML error page
  }
}
