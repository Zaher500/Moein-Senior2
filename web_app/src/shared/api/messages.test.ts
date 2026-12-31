import { describe, expect, it } from 'vitest';
import authAr from '../../features/auth/locales/ar.json';
import googleAr from '../../features/auth/locales/google.ar.json';
import ar from '../../i18n/locales/ar.json';
import { ApiError, normalizeError } from './errors';
import { describeError, describeFieldMessage, mapBackendMessage } from './messages';

describe('mapBackendMessage', () => {
  it.each([
    ["Passwords don't match", 'errors.passwordsDontMatch'],
    ['Username already exists', 'errors.usernameTaken'],
    ['Email already exists', 'errors.emailTaken'],
    ['Invalid username or password', 'errors.invalidCredentials'],
    ['Account is deactivated', 'errors.accountDeactivated'],
    ['Email and OTP are required', 'errors.otpRequired'],
    ['OTP expired. Please request a new one', 'errors.otpExpired'],
    ['Too many attempts. Please request a new OTP', 'errors.otpTooManyAttempts'],
    ['Invalid OTP', 'errors.otpInvalid'],
    ['No pending registration found', 'errors.noPendingRegistration'],
    ['Please wait before requesting another OTP', 'errors.otpResendTooSoon'],
    ['Token validation service unavailable', 'errors.serviceUnavailable'],
    ['user with this username already exists.', 'errors.usernameTaken'],
    ['user with this email already exists.', 'errors.emailTaken'],
    ['Enter a valid email address.', 'errors.emailInvalid'],
    ['This field may not be blank.', 'errors.required'],
  ])('%s → %s', (message, key) => {
    expect(mapBackendMessage(message)?.key).toBe(key);
  });

  it('ignores case, surrounding space and a trailing period', () => {
    expect(mapBackendMessage('  INVALID OTP.  ')?.key).toBe('errors.otpInvalid');
  });

  it('extracts limits from DRF length messages', () => {
    expect(mapBackendMessage('Ensure this field has no more than 10 characters.')).toEqual({
      key: 'errors.tooLong',
      params: { max: 10 },
    });
    expect(mapBackendMessage('Ensure this field has at least 6 characters.')).toEqual({
      key: 'errors.tooShort',
      params: { min: 6 },
    });
  });

  it('returns null for unknown text', () => {
    expect(mapBackendMessage('Some brand new backend message')).toBeNull();
    expect(mapBackendMessage(undefined)).toBeNull();
  });
});

describe('describeError', () => {
  it('prefers a known form/backend message', () => {
    expect(describeError(normalizeError(401, { non_field_errors: ['Account is deactivated'] })).key).toBe(
      'errors.accountDeactivated',
    );
  });

  it.each([
    [400, 'errors.badRequest'],
    [401, 'errors.unauthorized'],
    [403, 'errors.forbidden'],
    [404, 'errors.notFound'],
    [409, 'errors.conflict'],
    [413, 'errors.tooLarge'],
    [429, 'errors.tooManyRequests'],
    [500, 'errors.server'],
    [502, 'errors.serviceUnavailable'],
    [503, 'errors.serviceUnavailable'],
    [418, 'errors.unknown'],
  ])('unknown message with status %i falls back to %s', (status, key) => {
    expect(describeError(normalizeError(status, { error: 'Something only the backend says' })).key).toBe(key);
  });

  it('maps client-side failures', () => {
    expect(describeError(new ApiError({ status: 0, code: 'network', message: 'x' })).key).toBe('errors.network');
    expect(describeError(new ApiError({ status: 0, code: 'timeout', message: 'x' })).key).toBe('errors.timeout');
  });

  it('lets a screen override the status fallback', () => {
    const error = normalizeError(401, { non_field_errors: ['Brand new wording'] });
    expect(describeError(error, { 401: 'errors.invalidCredentials' }).key).toBe('errors.invalidCredentials');
  });

  it('handles non-ApiError values', () => {
    expect(describeError(new TypeError('boom')).key).toBe('errors.unknown');
  });
});

describe('describeFieldMessage', () => {
  // Exact bodies from the live check (2026-12-17) and other DRF wordings.
  it.each([
    ['username', 'user with this username already exists.', 'errors.usernameTaken'],
    ['email', 'user with this email already exists.', 'errors.emailTaken'],
    ['username', 'A user with that username already exists.', 'errors.usernameTaken'],
    ['email', 'User With This Email ALREADY EXISTS', 'errors.emailTaken'],
  ])('%s: %s → %s', (field, text, key) => {
    expect(describeFieldMessage(text, field).key).toBe(key);
  });

  it('"already exists" on another field is not a username/email error', () => {
    expect(describeFieldMessage('student with this phone already exists.', 'phone').key).toBe('errors.fieldInvalid');
  });

  it('falls back to a generic field message', () => {
    expect(describeFieldMessage('Totally new validator text').key).toBe('errors.fieldInvalid');
  });
});

describe('Arabic error texts', () => {
  // File type names and "Google" (as on its own button) stay in Latin letters; nothing else may.
  const hasOtherLatin = (text: string) =>
    /[A-Za-z]/.test(text.replace(/\{\{\w+\}\}/g, '').replace(/\b(PDF|Word|PowerPoint|Google)\b|\u200e\.(doc|ppt)x?\b/g, ''));

  it('contain no Latin letters (no raw backend English in the Arabic UI), except file type names and Google', () => {
    for (const [key, text] of Object.entries({ ...ar.errors, ...authAr.errors, ...googleAr.errors })) expect(hasOtherLatin(text), key).toBe(false);
  });

  it('the exception covers only the file type names', () => {
    expect(hasOtherLatin('اختر ملف PDF أو Word أو PowerPoint.')).toBe(false);
    expect(hasOtherLatin('Unsupported file type: PDF')).toBe(true);
  });
});
