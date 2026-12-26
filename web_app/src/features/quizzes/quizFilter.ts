import { toLatinDigits } from '../../shared/lib/digits';
import type { LectureName } from './api';
import type { QuizRow } from './quizLists';

// The search and the course choice of the quizzes page, on the quizzes that are loaded already.

/** Quizzes made from the student's own files. */
export const FROM_FILES = 'file';
/** Quizzes whose course is not there any more: one choice for all of them. */
export const DELETED = 'deleted';

/** As it is compared: without what is written differently for the same word. */
export const plain = (text: string) =>
  toLatinDigits(text)
    .toLowerCase()
    .replace(/[\u064b-\u065f\u0670\u0640]/g, '') // diacritics, the small alef, tatweel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();

export interface Names {
  lectures: ReadonlyMap<string, LectureName>;
  /** Undefined until they are loaded. */
  courses: ReadonlyMap<string, string> | undefined;
}

/** The course of a quiz, as a choice. */
export function choiceOf(row: Pick<QuizRow, 'source' | 'courseId' | 'lectureId'>, { lectures, courses }: Names): string {
  const id = row.courseId ?? lectures.get(row.lectureId ?? '')?.course_id;
  if (!id) return row.source === 'FILE' ? FROM_FILES : DELETED;
  return courses && !courses.has(id) ? DELETED : id;
}

/** Every word somewhere in the title, the lecture's name or the course's name. */
export function matches(row: QuizRow, words: string, names: Names): boolean {
  if (!words) return true;
  const lecture = names.lectures.get(row.lectureId ?? '');
  const text = plain([row.title, lecture?.lecture_name, lecture?.course_name, names.courses?.get(row.courseId ?? '')].filter(Boolean).join(' '));
  return words.split(' ').every((word) => text.includes(word));
}
