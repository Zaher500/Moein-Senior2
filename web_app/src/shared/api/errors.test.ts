import { describe, expect, it } from 'vitest';
import { normalizeError } from './errors';

describe('normalizeError', () => {
  it('{error} (Account, Course, Gateway)', () => {
    const e = normalizeError(400, { error: 'Invalid OTP' });
    expect(e).toMatchObject({ status: 400, message: 'Invalid OTP', fieldErrors: {}, formErrors: [] });
    expect(e.code).toBeUndefined();
  });

  it('{error, details} keeps the main message', () => {
    expect(normalizeError(500, { error: 'Failed to send OTP', details: 'smtp down' }).message).toBe('Failed to send OTP');
  });

  it('{error, retry_after} (Account resend-otp 429)', () => {
    const e = normalizeError(429, { error: 'Please wait before requesting another OTP', retry_after: 17 });
    expect(e.retryAfterSeconds).toBe(17);
  });

  it('{error, code, retry_after_seconds} (ChatBot)', () => {
    const e = normalizeError(429, { error: 'Too many messages', code: 'rate_limited', retry_after_seconds: 42 });
    expect(e).toMatchObject({ status: 429, code: 'rate_limited', retryAfterSeconds: 42 });
  });

  it('{field: [msg]} (DRF validation)', () => {
    const e = normalizeError(400, {
      username: ['user with this username already exists.'],
      email: ['user with this email already exists.'],
    });
    expect(e.fieldErrors).toEqual({
      username: ['user with this username already exists.'],
      email: ['user with this email already exists.'],
    });
    expect(e.formErrors).toEqual([]);
    expect(e.message).toBe('user with this username already exists.');
  });

  it('{non_field_errors: [...]} (DRF validate())', () => {
    const e = normalizeError(401, { non_field_errors: ['Invalid username or password'] });
    expect(e.formErrors).toEqual(['Invalid username or password']);
    expect(e.fieldErrors).toEqual({});
    expect(e.message).toBe('Invalid username or password');
  });

  it('{detail} (DRF 403/404)', () => {
    expect(normalizeError(404, { detail: 'Not found.' }).message).toBe('Not found.');
  });

  it('{errors: [...]} (admin change-password)', () => {
    const e = normalizeError(400, { errors: ['This password is too common.'] });
    expect(e.formErrors).toEqual(['This password is too common.']);
  });

  it('Quiz {success: false, message, data}', () => {
    const e = normalizeError(400, { success: false, message: 'Quiz is not ready', data: {} });
    expect(e.message).toBe('Quiz is not ready');
    expect(e.fieldErrors).toEqual({});
  });

  it('non-JSON body (Django HTML 500 page)', () => {
    const e = normalizeError(500, undefined);
    expect(e).toMatchObject({ status: 500, code: 'invalid_response' });
  });

  it('unexpected JSON values', () => {
    expect(normalizeError(502, ['x']).code).toBe('invalid_response');
    expect(normalizeError(502, 'text').code).toBe('invalid_response');
  });

  // Verbatim bodies from the live check (POST /api/signup/ through the gateway, 2026-12-17).
  it.each([
    [{ username: ['user with this username already exists.'] }, 'username'],
    [{ email: ['user with this email already exists.'] }, 'email'],
  ])('live sign-up duplicate %j', (body, field) => {
    const e = normalizeError(400, body);
    expect(e.fieldErrors).toEqual(body);
    expect(e.formErrors).toEqual([]);
    expect(Object.keys(e.fieldErrors)).toEqual([field]);
  });

  it('ignores negative or non-numeric retry values', () => {
    expect(normalizeError(429, { error: 'x', retry_after: -3 }).retryAfterSeconds).toBeUndefined();
    expect(normalizeError(429, { error: 'x', retry_after: '5' }).retryAfterSeconds).toBeUndefined();
  });
});
