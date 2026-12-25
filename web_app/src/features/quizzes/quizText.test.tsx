import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { QuizText } from './QuizText';

const isolated = (text: string) => {
  const { container } = render(<QuizText>{text}</QuizText>);
  expect(container.textContent).toBe(text.replaceAll('`', ''));
  return [...container.querySelectorAll('bdi')].map((part) => part.textContent);
};

describe('signs in Arabic text are read left to right', () => {
  it.each([
    ['في C# و C++ يُكتب >= بهذا الترتيب.', ['C#', 'C++', '>=']],
    ['هل الشرط x >= 5 صحيح؟', ['x >= 5']],
    ['يصبح الشرط 5 >= 3 صحيحاً', ['5 >= 3']],
    ['عدد الطلاب <= 30.', ['<= 30']],
    ['نستخدم => للدوال و -> للمؤشرات', ['=>', '->']],
    ['إذا كان a != b، نتابع', ['a != b']],
    ['نكتب if (x == 5) أولاً', ['if (x == 5)']],
    ['(مثل x > y) دائماً', ['x > y']],
    ['(x < y دائماً)', ['x < y']],
    ['النتيجة ≥ 60', ['≥ 60']],
    ['العنصر <div> يحتوي غيره', ['<div>']],
    ['قال "x >= 5" ثم سكت', ['"x >= 5"']],
  ])('%s', (text, expected) => {
    expect(isolated(text)).toEqual(expected);
  });
  it('leaves the rest alone', () => {
    expect(isolated('من 2020 - 2024 في TCP/IP (مثلاً)')).toEqual([]);
    expect(isolated('ما ناتج `a >= b`؟')).toEqual([]); // code has its own direction
  });
});
