import { abortedError, ApiError, networkError, normalizeError, timeoutError } from './errors';

// The one HTTP entry point. Everything goes to the API Gateway.
// Three ways in, sharing the token, the 401 rule and the error normalizer (startCall,
// failedResponse, successBody below):
//   request()             JSON in, JSON out (fetch)
//   requestBlob()         a file download (fetch, Blob out)
//   uploadWithProgress()  multipart upload with progress (XMLHttpRequest: fetch has no upload progress)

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
/** Files can be large and the gateway buffers them whole: allow as long as the gateway does. */
export const DEFAULT_BLOB_TIMEOUT_MS = 60_000;
/** Upload: no progress for this long means the connection is stuck. */
export const UPLOAD_STALL_TIMEOUT_MS = 60_000;
/** Upload: wait this long for the answer once the whole body is sent. Longer than the gateway can take, so its answer
 *  arrives first: about 135 s for the virus scan (when it is on: sending the file on, then the verdict), then 60 s for
 *  the service. */
export const UPLOAD_RESPONSE_TIMEOUT_MS = 240_000;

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

// ---------------------------------------------------------------------------------------------
// Shared by every call

/** The token this call uses (null if none) and the headers every call sends. */
function startCall(auth: boolean, accept = 'application/json'): { token: string | null; headers: Record<string, string> } {
  const token = auth ? hooks.getToken() : null;
  const headers: Record<string, string> = { Accept: accept };
  if (token) headers.Authorization = `Bearer ${token}`;
  return { token, headers };
}

/** The error for a non-2xx response. */
function failedResponse(status: number, text: string, token: string | null): ApiError {
  const error = normalizeError(status, parseJson(text));
  // Only a 401 for a request that carried our token means "this session is over".
  // A 401 from the login form (no token) is just a form error.
  if (status === 401 && token) hooks.onUnauthorized(token);
  return error;
}

/** The parsed body of a 2xx JSON response. */
function successBody<T>(status: number, text: string): T {
  if (status === 204 || text === '') return undefined as T;
  const parsed = parseJson(text);
  if (parsed === undefined) {
    throw new ApiError({ status, code: 'invalid_response', message: 'Response is not JSON' });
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

/** An AbortController that also fires on the caller's signal and after `timeoutMs`. */
function abortable(timeoutMs: number, signal?: AbortSignal) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onCallerAbort = () => controller.abort();
  signal?.addEventListener('abort', onCallerAbort);
  return {
    signal: controller.signal,
    abort: () => controller.abort(),
    /** The error for a failed fetch: our timeout, the caller's abort, or the network. */
    errorFor: (cause: unknown) => (timedOut ? timeoutError(timeoutMs) : signal?.aborted ? abortedError() : networkError(cause)),
    done: () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onCallerAbort);
    },
  };
}

// ---------------------------------------------------------------------------------------------
// request(): JSON

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', json, formData, auth = true, timeoutMs = DEFAULT_TIMEOUT_MS, signal, query } = options;

  const { token, headers } = startCall(auth);
  let body: BodyInit | undefined;
  if (formData) {
    body = formData;
  } else if (json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(json);
  }

  const call = abortable(timeoutMs, signal);
  let response: Response;
  let text: string;
  try {
    response = await fetch(buildUrl(path, query), { method, headers, body, signal: call.signal });
    text = await response.text();
  } catch (cause) {
    throw call.errorFor(cause);
  } finally {
    call.done();
  }

  if (!response.ok) throw failedResponse(response.status, text, token);
  return successBody<T>(response.status, text);
}

// ---------------------------------------------------------------------------------------------
// requestBlob(): file downloads

export interface BlobOptions {
  /** Default 60 s. */
  timeoutMs?: number;
  signal?: AbortSignal;
  query?: Record<string, string>;
  /**
   * Stop before downloading the body when the Content-Length header says the file is bigger
   * (error code `too_large`). Without the header the file is downloaded as usual.
   */
  maxBytes?: number;
}

export async function requestBlob(path: string, options: BlobOptions = {}): Promise<Blob> {
  const { timeoutMs = DEFAULT_BLOB_TIMEOUT_MS, signal, query, maxBytes } = options;
  const { token, headers } = startCall(true, '*/*');

  const call = abortable(timeoutMs, signal);
  try {
    let response: Response;
    try {
      response = await fetch(buildUrl(path, query), { headers, signal: call.signal });
    } catch (cause) {
      throw call.errorFor(cause);
    }

    if (!response.ok) {
      let text = '';
      try {
        text = await response.text();
      } catch (cause) {
        throw call.errorFor(cause);
      }
      throw failedResponse(response.status, text, token);
    }

    const length = Number(response.headers.get('Content-Length'));
    if (maxBytes !== undefined && length > maxBytes) {
      call.abort(); // do not download a body we will not use
      throw new ApiError({ status: response.status, code: 'too_large', message: `File is ${length} bytes, limit ${maxBytes}` });
    }

    try {
      return await response.blob();
    } catch (cause) {
      throw call.errorFor(cause);
    }
  } finally {
    call.done();
  }
}

// ---------------------------------------------------------------------------------------------
// uploadWithProgress(): multipart upload

export interface UploadOptions {
  method?: 'POST' | 'PUT';
  signal?: AbortSignal;
  /** Bytes sent so far. `total` is 0 when the browser does not know it. */
  onProgress?: (loaded: number, total: number) => void;
  /**
   * The whole body has been sent. From here the server may act on it even if no answer arrives
   * (timeout, cancel, network error), so the caller should re-check instead of assuming failure.
   */
  onBodySent?: () => void;
  stallTimeoutMs?: number;
  responseTimeoutMs?: number;
}

/**
 * Uploads `formData` and resolves with the parsed JSON answer. Errors are the same ApiError shapes
 * as request(): `aborted` (signal), `timeout` (stalled, or no answer in time), `network`, or the
 * normalized server error. A 401 ends the session exactly as in request().
 */
export function uploadWithProgress<T>(path: string, formData: FormData, options: UploadOptions = {}): Promise<T> {
  const {
    method = 'POST',
    signal,
    onProgress,
    onBodySent,
    stallTimeoutMs = UPLOAD_STALL_TIMEOUT_MS,
    responseTimeoutMs = UPLOAD_RESPONSE_TIMEOUT_MS,
  } = options;

  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortedError());
      return;
    }
    const { token, headers } = startCall(true);
    const xhr = new XMLHttpRequest();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;

    const settle = (outcome: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onCallerAbort);
      outcome();
    };
    // One timer at a time: the stall timer while sending, then the response timer.
    const startTimer = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        settle(() => reject(timeoutError(ms)));
        xhr.abort();
      }, ms);
    };
    function onCallerAbort() {
      settle(() => reject(abortedError()));
      xhr.abort();
    }

    xhr.open(method, buildUrl(path));
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);

    xhr.upload.onprogress = (event) => {
      startTimer(stallTimeoutMs);
      onProgress?.(event.loaded, event.lengthComputable ? event.total : 0);
    };
    xhr.upload.onload = () => {
      startTimer(responseTimeoutMs);
      onBodySent?.();
    };
    xhr.onload = () =>
      settle(() => {
        if (xhr.status < 200 || xhr.status >= 300) {
          reject(failedResponse(xhr.status, xhr.responseText, token));
          return;
        }
        try {
          resolve(successBody<T>(xhr.status, xhr.responseText));
        } catch (error) {
          reject(error);
        }
      });
    xhr.onerror = () => settle(() => reject(networkError(new Error('Upload failed'))));

    signal?.addEventListener('abort', onCallerAbort);
    startTimer(stallTimeoutMs);
    xhr.send(formData);
  });
}
