import { describe, expect, it } from 'vitest';
import { safeRedirect } from './safeRedirect';

describe('safeRedirect', () => {
  it.each(['/', '/courses/12/', '/settings?tab=appearance', '/chat#last'])('allows in-app path %s', (path) => {
    expect(safeRedirect(path)).toBe(path);
  });

  it.each([
    null,
    undefined,
    '',
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    'javascript:alert(1)',
    'courses',
    '/login',
    '/login?next=/x',
    '/signup',
    '/verify-email',
    '/forgot-password',
    '/reset-password',
    '/path\nwith-newline',
  ])('rejects %s', (value) => {
    expect(safeRedirect(value)).toBe('/');
  });
});
