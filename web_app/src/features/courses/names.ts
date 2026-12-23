import { LECTURE_FILE_EXTENSIONS } from './limits';

/** Lecture names are compared like the backend's rename check: ignoring case (iexact). */
export function sameName(a: string, b: string): boolean {
  return a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
}

/** "Week 3 - Trees.pdf" → { base: "Week 3 - Trees", ext: ".pdf" } (ext lower-cased, '' when none). */
export function splitFileName(fileName: string): { base: string; ext: string } {
  const dot = fileName.lastIndexOf('.');
  if (dot <= 0) return { base: fileName, ext: '' };
  return { base: fileName.slice(0, dot), ext: fileName.slice(dot).toLowerCase() };
}

export function isAllowedLectureFile(fileName: string): boolean {
  return (LECTURE_FILE_EXTENSIONS as readonly string[]).includes(splitFileName(fileName).ext);
}
