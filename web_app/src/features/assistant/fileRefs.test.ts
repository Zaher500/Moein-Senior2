import { describe, expect, it } from 'vitest';
import { fileRefSplitter } from './fileRefs';

const split = fileRefSplitter(['ملخص المتطلبات.pdf', 'lec3.pdf', 'lec3.pdf.png', 'notes (1).pdf', 'مخطط الجداول.png', '3 plan.pdf'])!;
const refs = (text: string) => split(text).flatMap((part) => (typeof part === 'string' ? [] : part));

describe('file references', () => {
  it.each([
    ['(ملخص المتطلبات.pdf، صفحة 1)', 'ملخص المتطلبات.pdf', [[1]]],
    ['(ملخص المتطلبات.pdf، ص 1)', 'ملخص المتطلبات.pdf', [[1]]],
    ['(ملخص المتطلبات.pdf، ص. ١٢)', 'ملخص المتطلبات.pdf', [[12]]],
    ['(ملخص المتطلبات.pdf، الصفحة 2)', 'ملخص المتطلبات.pdf', [[2]]],
    ['(ملخص المتطلبات.pdf، الصفحتان 1 و2)', 'ملخص المتطلبات.pdf', [[1], [2]]],
    ['(ملخص المتطلبات.pdf، الصفحات 1، 2 و 4)', 'ملخص المتطلبات.pdf', [[1], [2], [4]]],
    ['(ملخص المتطلبات.pdf، الصفحات 1-3)', 'ملخص المتطلبات.pdf', [[1, 3]]],
    ['(ملخص المتطلبات.pdf، الصفحات 1 إلى 3)', 'ملخص المتطلبات.pdf', [[1, 3]]],
    ['(ملخص المتطلبات.pdf، صفحة 1 وصفحة 3)', 'ملخص المتطلبات.pdf', [[1], [3]]],
    ['(ملخص المتطلبات.pdf, page 1)', 'ملخص المتطلبات.pdf', [[1]]],
    ['(lec3.pdf, page 7)', 'lec3.pdf', [[7]]],
    ['(lec3.pdf, Page 7)', 'lec3.pdf', [[7]]],
    ['(lec3.pdf, p. 7)', 'lec3.pdf', [[7]]],
    ['(lec3.pdf page 7)', 'lec3.pdf', [[7]]],
    ['(lec3.pdf, pp. 1–3, 5)', 'lec3.pdf', [[1, 3], [5]]],
    ['(lec3.pdf, pages 1, 2, and 4)', 'lec3.pdf', [[1], [2], [4]]],
    ['(lec3.pdf, pages 2 and 3)', 'lec3.pdf', [[2], [3]]],
    ['(lec3.pdf, page 1, page 3)', 'lec3.pdf', [[1], [3]]],
    ['(lec3.pdf.png)', 'lec3.pdf.png', []],
    ['(مخطط الجداول.png)', 'مخطط الجداول.png', []],
    ['(notes (1).pdf, page 2)', 'notes (1).pdf', [[2]]],
  ])('%s', (text, name, pages) => {
    expect(split(`a ${text}. b`)).toEqual(['a ', [{ name, pages }], '. b']);
  });

  it('two files in one pair of brackets', () => {
    expect(refs('(lec3.pdf, page 1; مخطط الجداول.png)')).toEqual([{ name: 'lec3.pdf', pages: [[1]] }, { name: 'مخطط الجداول.png', pages: [] }]);
    expect(refs('(lec3.pdf, page 1, 3 plan.pdf, page 2)')).toEqual([{ name: 'lec3.pdf', pages: [[1]] }, { name: '3 plan.pdf', pages: [[2]] }]);
  });

  it.each([
    '(other.pdf, page 1)',
    '(Lec3.pdf, page 1)',
    '(my lec3.pdf, page 1)',
    '(lec3, page 1)',
    '(lec3.pdf, page 1 of 9)',
    '(lec3.pdf, section 1)',
    '(see lec3.pdf, page 1)',
    '(lec3.pdf, page 1; other.pdf, page 2)',
    'lec3.pdf, page 1',
    '(ملخص.pdf، صفحة 1)',
  ])('left as it is: %s', (text) => {
    expect(split(text)).toEqual([text]);
  });

  it('knows a name as the model saw it: one line, 100 characters', () => {
    const long = `${'x'.repeat(120)}.pdf`;
    const cut = fileRefSplitter(['a\u00a0 b\u200f.pdf', long])!;
    expect(cut('(a b .pdf, page 1)')).toEqual([[{ name: 'a b .pdf', pages: [[1]] }]]);
    expect(cut(`(${'x'.repeat(100)}, page 1)`)).toEqual([[{ name: 'x'.repeat(100), pages: [[1]] }]]);
  });

  it('no files, nothing to look for', () => expect(fileRefSplitter([])).toBeNull());
});
