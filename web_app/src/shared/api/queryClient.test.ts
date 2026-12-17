import { describe, expect, it } from 'vitest';
import { ApiError } from './errors';
import { createQueryClient, retryDelay, shouldRetry } from './queryClient';

const apiError = (status: number, code?: string) => new ApiError({ status, code, message: 'x' });

describe('shouldRetry', () => {
  it.each([400, 401, 403, 404, 409, 429])('never retries %i', (status) => {
    expect(shouldRetry(0, apiError(status))).toBe(false);
  });

  it.each([
    ['500', apiError(500)],
    ['503', apiError(503)],
    ['network', apiError(0, 'network')],
    ['timeout', apiError(0, 'timeout')],
  ])('retries %s at most twice', (_label, error) => {
    expect(shouldRetry(0, error)).toBe(true);
    expect(shouldRetry(1, error)).toBe(true);
    expect(shouldRetry(2, error)).toBe(false);
  });

  it('does not retry a cancelled request or a code bug', () => {
    expect(shouldRetry(0, apiError(0, 'aborted'))).toBe(false);
    expect(shouldRetry(0, new TypeError('x is undefined'))).toBe(false);
  });
});

describe('retryDelay', () => {
  it('backs off exponentially, capped at 8 s', () => {
    expect([0, 1, 2, 3, 4].map(retryDelay)).toEqual([1000, 2000, 4000, 8000, 8000]);
  });
});

describe('createQueryClient defaults', () => {
  const defaults = createQueryClient().getDefaultOptions();

  it('queries: retry policy, no refetch on focus, a stale time', () => {
    expect(defaults.queries?.retry).toBe(shouldRetry);
    expect(defaults.queries?.refetchOnWindowFocus).toBe(false);
    expect(defaults.queries?.staleTime).toBeGreaterThan(0);
  });

  it('mutations never retry', () => {
    expect(defaults.mutations?.retry).toBe(false);
  });
});
