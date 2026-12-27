import { describe, expect, it } from 'vitest';
import { choiceOf, DELETED, FROM_FILES, matches, plain, type Names } from './quizFilter';
import type { QuizRow } from './quizLists';

const row = (title: string, over: Partial<QuizRow> = {}): QuizRow => ({ quizId: 'q', title, source: 'EXISTING', lectureId: 'l', courseId: 'c', questions: null, createdAt: null, at: '', state: { kind: 'new' }, ...over });
const names: Names = { lectures: new Map([['l', { lecture_id: 'l', lecture_name: 'المُقدِّمة', course_id: 'c', course_name: 'قواعد البيانات' }]]), courses: new Map([['c', 'قواعد البيانات']]) };

describe('the search', () => {
  it.each([
    ['الأُسُسُ', 'الاسس'],
    ['إدارة', 'اداره'],
    ['آليّة', 'اليه'],
    ['مستوى', 'مستوي'],
    ['العـــربية', 'العربيه'],
    ['  SQL  Joins ', 'sql joins'],
    ['الأسبوع ٣', 'الاسبوع 3'],
  ])('%s = %s', (written, typed) => expect(plain(written)).toBe(plain(typed)));

  it('every word, in the title, the lecture or the course', () => {
    const quiz = row('Week 1 quiz');
    for (const words of ['week', 'مقدمه', 'البيانات', 'quiz قواعد', '']) expect(matches(quiz, plain(words), names), words).toBe(true);
    expect(matches(quiz, plain('week هندسة'), names)).toBe(false);
  });
});

it('the course of a quiz: its own, its lecture\'s, deleted, or none because it is from a file', () => {
  expect(choiceOf(row(''), names)).toBe('c');
  expect(choiceOf(row('', { courseId: null }), names)).toBe('c');
  expect(choiceOf(row('', { courseId: 'x' }), names)).toBe(DELETED);
  expect(choiceOf(row('', { courseId: 'x' }), { ...names, courses: undefined })).toBe('x'); // not known yet
  expect(choiceOf(row('', { courseId: null, lectureId: null, source: 'FILE' }), names)).toBe(FROM_FILES);
});
