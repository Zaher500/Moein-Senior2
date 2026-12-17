import { describe, expect, it } from 'vitest';
import { onlyDigits, toLatinDigits } from './digits';

describe('toLatinDigits', () => {
  it('converts Arabic-Indic and Extended Arabic-Indic digits', () => {
    expect(toLatinDigits('٠١٢٣٤٥٦٧٨٩')).toBe('0123456789');
    expect(toLatinDigits('۰۱۲۳۴۵۶۷۸۹')).toBe('0123456789');
  });

  it('leaves other characters alone', () => {
    expect(toLatinDigits('رمز ١٢3 abc')).toBe('رمز 123 abc');
  });
});

describe('onlyDigits', () => {
  it('keeps only 0-9 after conversion', () => {
    expect(onlyDigits(' 48-2 9٠۵ ')).toBe('482905');
    expect(onlyDigits('code: ٤٨٢٩١٥')).toBe('482915');
    expect(onlyDigits('')).toBe('');
  });
});
