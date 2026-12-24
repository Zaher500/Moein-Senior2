import { describe, expect, it } from 'vitest';
import { dirOf, textDirection } from './textDirection';

describe('text direction', () => {
  it.each([
    ['TCP ينشئ اتصالاً أولاً، ويضمن وصول البيانات.', 'rtl'],
    ['UDP أسرع', 'rtl'],
    ['ما هو TCP؟', 'rtl'],
    ['TCP opens a connection first.', 'ltr'],
    ['The word فهرس means index in English.', 'ltr'],
    ['Lecture 01 - Foundations', 'ltr'],
    ['1. 2. 3.', undefined],
  ])('%s', (text, direction) => expect(textDirection(text)).toBe(direction));

  it('leaves every other text to the browser', () => {
    expect(dirOf('TCP ينشئ اتصالاً أولاً')).toBe('rtl');
    expect(dirOf('UDP أسرع')).toBe('rtl');
    expect(dirOf('ما هو TCP؟')).toBe('auto');
    expect(dirOf('TCP or UDP')).toBe('auto');
  });
});
