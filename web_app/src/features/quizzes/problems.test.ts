import { describe, expect, it } from 'vitest';
import { ApiError } from '../../shared/api/errors';
import ar from './locales/ar.json';
import { failureOf, isFinal, refusalOf } from './problems';

const refusal = (status: number, body: unknown) => refusalOf(new ApiError({ code: 'http', status, body } as ConstructorParameters<typeof ApiError>[0]));

describe('why a quiz could not be made', () => {
  it('every code of the service has a text; an unknown one the general text', () => {
    const codes = ['generation_failed', 'no_text_found', 'timed_out', 'unsupported_file', 'extraction_failed', 'course_unavailable', 'queue_unavailable'];
    expect(new Set(codes.map(failureOf)).size).toBe(codes.length);
    for (const code of codes) expect(ar.quiz.problems).toHaveProperty(failureOf(code));
    for (const code of ['something_new', 'toString', '', null, undefined]) expect(failureOf(code)).toBe('generation');
  });

  it("the gateway's check of a file", () => {
    const reasons = { MALICIOUS_FILE: 'unsafe', SUSPICIOUS_FILE: 'unsafe', ANTIVIRUS_TIMEOUT: 'scanSlow', ANTIVIRUS_UNAVAILABLE: 'scanOff', INVALID_FILE_TYPE: 'content', FILE_TOO_LARGE: 'fileSize', EMPTY_FILE: 'emptyFile', INVALID_MULTIPART: 'broken', FILE_REQUIRED: 'broken', INVALID_FILE_COUNT: 'broken', INVALID_FILE_FIELD: 'broken', SOMETHING_NEW: 'refused', toString: 'refused' };
    for (const [reason, key] of Object.entries(reasons)) expect(refusal(422, { error: 'The server says', reason })).toBe(key);
    expect(refusal(503, { reason: 'SOMETHING_NEW' })).toBe('failed'); // not about the file
    for (const key of Object.values(reasons)) expect(ar.quiz.problems).toHaveProperty(key);
  });

  it('a refusal of the service, and no answer at all', () => {
    expect(refusal(500, { success: false, data: { error_code: 'queue_unavailable' } })).toBe('busy');
    expect(refusal(400, { success: false, message: 'x', data: null })).toBe('failed');
    expect(refusal(500, { error: 'Failed to connect' })).toBeNull();
    expect(refusal(0, undefined)).toBeNull();
  });

  it('trying again helps with some, and not with others', () => {
    expect(['generation', 'timedOut', 'busy', 'scanSlow', 'scanOff', 'unknown'].some(isFinal)).toBe(false);
    expect(['noText', 'unreadable', 'fileType', 'fileSize', 'emptyFile', 'broken', 'content', 'refused', 'unsafe'].every(isFinal)).toBe(true);
  });
});
