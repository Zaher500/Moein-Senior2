import { describe, expect, it } from 'vitest';
import { formatLongDate } from './formatDate';

describe('formatLongDate', () => {
  it('writes the month out, day first, with Western digits in both languages', () => {
    expect(formatLongDate('2026-12-16T12:00:00Z', 'ar')).toBe('16 ديسمبر 2026');
    expect(formatLongDate('2026-12-16T12:00:00Z', 'en')).toBe('16 December 2026');
  });
});
