import type authAr from '../../features/auth/locales/ar.json';
import type googleAr from '../../features/auth/locales/google.ar.json';
import type ar from '../../i18n/locales/ar.json';
import { isApiError, type ApiError } from './errors';

// Backend messages are English free text with no codes. Known ones map to translation keys;
// anything unknown falls back to a generic message chosen by HTTP status, so raw backend
// English never reaches the UI.

/** The texts of authAr and googleAr load with the only places where they can happen: the auth pages, Google's button. */
export type ErrorKey = `errors.${keyof typeof ar.errors | keyof typeof authAr.errors | keyof typeof googleAr.errors}`;
export interface ErrorText {
  key: ErrorKey;
  params?: Record<string, number>;
}

const EXACT: Record<string, ErrorKey> = {
  // Account: sign-up, login, OTP
  "passwords don't match": 'errors.passwordsDontMatch',
  'username already exists': 'errors.usernameTaken',
  'email already exists': 'errors.emailTaken',
  'invalid username or password': 'errors.invalidCredentials',
  'account is deactivated': 'errors.accountDeactivated',
  'email and otp are required': 'errors.otpRequired',
  'otp expired. please request a new one': 'errors.otpExpired',
  'too many attempts. please request a new otp': 'errors.otpTooManyAttempts',
  'invalid otp': 'errors.otpInvalid',
  'no pending registration found': 'errors.noPendingRegistration',
  'please wait before requesting another otp': 'errors.otpResendTooSoon',
  'email is required': 'errors.emailRequired',
  'failed to send otp': 'errors.otpSendFailed',
  'failed to resend otp': 'errors.otpSendFailed',
  // Account: Google (more in PATTERNS). "Account is deactivated" is above.
  'unsupported google account': 'errors.googleUnsupported',
  'google login is only available for students': 'errors.googleStudentsOnly',
  'account is linked to another google identity': 'errors.googleOtherAccount',
  'student profile not found': 'errors.accountProblem',
  // Gateway
  'token expired': 'errors.unauthorized',
  'token invalid or revoked': 'errors.unauthorized',
  'token validation service unavailable': 'errors.serviceUnavailable',
  'token validation unavailable': 'errors.serviceUnavailable',
  'cannot connect to service': 'errors.serviceUnavailable',
  // Course & Lecture
  'course not found': 'errors.courseNotFound',
  'course not found or access denied': 'errors.courseNotFound',
  // Course's admin endpoints
  'no course matches the given query': 'errors.courseNotFound',
  'no lecture matches the given query': 'errors.lectureNotFound',
  'lecture name already exists': 'errors.lectureNameTaken',
  // 503 from a course or lecture delete: RAG could not remove the chunks, so nothing was deleted.
  'could not remove lecture content from search. try again': 'errors.deleteSearchUnavailable',
  'lecture not found or access denied': 'errors.lectureNotFound',
  'lecture_name field is required': 'errors.required',
  'new name is identical to current name': 'errors.lectureNameSame',
  'no file submitted': 'errors.lectureFileMissing',
  'only pdf, word, and powerpoint files are allowed': 'errors.lectureFileType',
  // Summarizer export (404).
  'summary not ready': 'errors.summaryNotReady',
  'summary is empty': 'errors.summaryEmpty',
};

// Django REST Framework's built-in field messages, and Course messages that contain a value.
const PATTERNS: Array<[RegExp, (m: RegExpMatchArray) => ErrorText]> = [
  [/^(invalid google .*|google id token is required|account conflict\. please try again)$/, () => ({ key: 'errors.googleFailed' })],
  [/^google (login is not configured|verification unavailable)$/, () => ({ key: 'errors.googleUnavailable' })],
  [/^lecture name ".*" already exists in this course$/s, () => ({ key: 'errors.lectureNameTaken' })],
  [/^lecture name cannot exceed (\d+) characters$/, (m) => ({ key: 'errors.tooLong', params: { max: Number(m[1]) } })],
  [/^(a )?user with (this|that) username already exists$/, () => ({ key: 'errors.usernameTaken' })],
  [/^(a )?user with (this|that) email already exists$/, () => ({ key: 'errors.emailTaken' })],
  [/^enter a valid email address$/, () => ({ key: 'errors.emailInvalid' })],
  [/^this field (is required|may not be blank|may not be null)$/, () => ({ key: 'errors.required' })],
  [/^ensure this field has no more than (\d+) characters$/, (m) => ({ key: 'errors.tooLong', params: { max: Number(m[1]) } })],
  [/^ensure this field has at least (\d+) characters$/, (m) => ({ key: 'errors.tooShort', params: { min: Number(m[1]) } })],
];

function normalizeText(text: string): string {
  return text.trim().toLowerCase().replace(/\.+$/, '');
}

/** Maps one backend message to a translation key, or null if unknown. */
export function mapBackendMessage(text: string | undefined | null): ErrorText | null {
  if (!text) return null;
  const normalized = normalizeText(text);
  const exact = EXACT[normalized];
  if (exact) return { key: exact };
  for (const [pattern, build] of PATTERNS) {
    const match = normalized.match(pattern);
    if (match) return build(match);
  }
  return null;
}

export function statusFallback(error: Pick<ApiError, 'status' | 'code'>): ErrorKey {
  if (error.code === 'network' || error.code === 'aborted') return 'errors.network';
  if (error.code === 'timeout') return 'errors.timeout';
  switch (error.status) {
    case 400:
      return 'errors.badRequest';
    case 401:
      return 'errors.unauthorized';
    case 403:
      return 'errors.forbidden';
    case 404:
      return 'errors.notFound';
    case 409:
      return 'errors.conflict';
    case 413:
      return 'errors.tooLarge';
    case 429:
      return 'errors.tooManyRequests';
    case 502:
    case 503:
    case 504:
      return 'errors.serviceUnavailable';
    default:
      return error.status >= 500 ? 'errors.server' : 'errors.unknown';
  }
}

/**
 * Text for a whole error (banner / toast). `overrides` replace the status fallback for a
 * screen, e.g. {401: 'errors.invalidCredentials'} on the login form.
 */
export function describeError(error: unknown, overrides: Partial<Record<number, ErrorKey>> = {}): ErrorText {
  if (!isApiError(error)) return { key: 'errors.unknown' };
  const known = mapBackendMessage(error.formErrors[0]) ?? mapBackendMessage(error.message);
  if (known) return known;
  const override = error.status ? overrides[error.status] : undefined;
  return { key: override ?? statusFallback(error) };
}

// Uniqueness errors, matched by field + "already exists" so DRF wording changes
// ("user with this username already exists.", "A user with that username already exists") still map.
const ALREADY_EXISTS: Record<string, ErrorKey> = {
  username: 'errors.usernameTaken',
  email: 'errors.emailTaken',
};

/** Text for one field error message from the backend. Pass the field name when known. */
export function describeFieldMessage(text: string, field?: string): ErrorText {
  const taken = field ? ALREADY_EXISTS[field] : undefined;
  if (taken && /already exists/i.test(text)) return { key: taken };
  return mapBackendMessage(text) ?? { key: 'errors.fieldInvalid' };
}
