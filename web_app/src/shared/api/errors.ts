// One error shape for every backend service. The services answer errors in different shapes
// (see docs/Moein-Frontend-API-Reference.md §2); normalizeError() turns each into an ApiError.
//
//   {error, details?}                    Account, Course, Notification, Study Plan, Gateway
//   {error, retry_after}                 Account resend-otp 429
//   {error, code, retry_after_seconds?}  ChatBot load / LLM errors
//   {detail}                             DRF 403/404
//   {field: [msg, ...]}                  DRF validation
//   {non_field_errors: [...]}            DRF validation
//   {errors: [...]}                      Account admin change-password
//   {success: false, message, data}      Quiz

export type ApiErrorCode = 'network' | 'timeout' | 'aborted' | 'invalid_response' | (string & {});

export class ApiError extends Error {
  /** HTTP status, or 0 when no response arrived (network, timeout, aborted). */
  readonly status: number;
  /** Backend `code` (ChatBot) or a client code: network | timeout | aborted | invalid_response. */
  readonly code?: ApiErrorCode;
  /** DRF field errors: {username: ["..."]}. */
  readonly fieldErrors: Record<string, string[]>;
  /** non_field_errors / errors[] lists. */
  readonly formErrors: string[];
  /** From retry_after_seconds (ChatBot) or retry_after (Account). */
  readonly retryAfterSeconds?: number;
  /** Parsed response body, for debugging. */
  readonly body?: unknown;

  constructor(init: {
    status: number;
    message: string;
    code?: ApiErrorCode;
    fieldErrors?: Record<string, string[]>;
    formErrors?: string[];
    retryAfterSeconds?: number;
    body?: unknown;
  }) {
    // `message` is the backend's English text (for logs). The UI uses describeError() instead.
    super(init.message);
    this.name = 'ApiError';
    this.status = init.status;
    this.code = init.code;
    this.fieldErrors = init.fieldErrors ?? {};
    this.formErrors = init.formErrors ?? [];
    this.retryAfterSeconds = init.retryAfterSeconds;
    this.body = init.body;
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}

// Keys that carry metadata, not field errors.
const META_KEYS = new Set([
  'error',
  'detail',
  'message',
  'details',
  'code',
  'retry_after',
  'retry_after_seconds',
  'success',
  'data',
  'errors',
  'non_field_errors',
]);

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === 'string');
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** Builds an ApiError from a failed HTTP response. `body` is parsed JSON, or undefined if not JSON. */
export function normalizeError(status: number, body: unknown): ApiError {
  if (body === undefined || body === null || typeof body !== 'object' || Array.isArray(body)) {
    // Non-JSON (e.g. Django's HTML 500 page) or an unexpected JSON value.
    return new ApiError({ status, code: 'invalid_response', message: `HTTP ${status}`, body });
  }

  const obj = body as Record<string, unknown>;
  const formErrors = [
    ...(isStringArray(obj.non_field_errors) ? obj.non_field_errors : []),
    ...(isStringArray(obj.errors) ? obj.errors : []),
  ];

  const fieldErrors: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (META_KEYS.has(key)) continue;
    if (isStringArray(value)) fieldErrors[key] = value;
  }

  const firstFieldError = Object.values(fieldErrors)[0]?.[0];
  const message =
    (typeof obj.error === 'string' && obj.error) ||
    (typeof obj.detail === 'string' && obj.detail) ||
    (obj.success === false && typeof obj.message === 'string' && obj.message) ||
    formErrors[0] ||
    firstFieldError ||
    `HTTP ${status}`;

  return new ApiError({
    status,
    message,
    code: typeof obj.code === 'string' ? obj.code : undefined,
    fieldErrors,
    formErrors,
    retryAfterSeconds: asNumber(obj.retry_after_seconds) ?? asNumber(obj.retry_after),
    body,
  });
}

export function networkError(cause: unknown): ApiError {
  return new ApiError({ status: 0, code: 'network', message: cause instanceof Error ? cause.message : 'Network error' });
}

export function timeoutError(timeoutMs: number): ApiError {
  return new ApiError({ status: 0, code: 'timeout', message: `No response within ${timeoutMs} ms` });
}

export function abortedError(): ApiError {
  return new ApiError({ status: 0, code: 'aborted', message: 'Request aborted' });
}

/**
 * Why the gateway did not take an uploaded file: it checks the file, and scans it for viruses when that is turned on
 * (api_gateway/gateway/middleware: file_validation.py, antivirus.py). It never reached the service, so nothing was saved.
 *
 * broken    the form arrived without the file, or damaged
 * content   the content is not what the name says
 * refused   a reason we don't know, about the file
 * scanSlow, scanOff, notTaken (a reason we don't know): not about the file, so the same one can be sent again
 */
export type UploadRefusal = 'broken' | 'empty' | 'size' | 'content' | 'unsafe' | 'refused' | 'scanSlow' | 'scanOff' | 'notTaken';
const REASONS: Record<string, UploadRefusal> = {
  INVALID_MULTIPART: 'broken',
  FILE_REQUIRED: 'broken',
  INVALID_FILE_COUNT: 'broken',
  INVALID_FILE_FIELD: 'broken',
  EMPTY_FILE: 'empty',
  FILE_TOO_LARGE: 'size',
  INVALID_FILE_TYPE: 'content',
  MALICIOUS_FILE: 'unsafe',
  SUSPICIOUS_FILE: 'unsafe',
  ANTIVIRUS_TIMEOUT: 'scanSlow',
  ANTIVIRUS_UNAVAILABLE: 'scanOff',
};
/** Null: the gateway said nothing about the file. */
export function uploadRefusal({ status, body }: Pick<ApiError, 'status' | 'body'>): UploadRefusal | null {
  const reason = (body as { reason?: unknown } | null | undefined)?.reason;
  if (typeof reason !== 'string') return null;
  return Object.hasOwn(REASONS, reason) ? REASONS[reason] : status >= 500 ? 'notTaken' : 'refused';
}
/** The same file can be sent again. */
export const canSendAgain = (refusal: string) => refusal === 'scanSlow' || refusal === 'scanOff' || refusal === 'notTaken';
