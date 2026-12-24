import { toLatinDigits } from '../../shared/lib/digits';
import type { Source } from './api';

// The [n] marks in an answer. The backend numbers the passages it gave the model, and the model
// writes the number after what it used. Only a number that is among the sources is a mark: "[7]"
// without a source 7, or anything inside code, is the answer's own text.

export type CourseSource = Extract<Source, { type: 'course' }>;

/** [1], and also [1, 3] and [١]. */
const MARK = /\[([\d٠-٩]{1,3}(?:\s*[,،]\s*[\d٠-٩]{1,3})*)\]/g;

/** The numbers of one mark, or null when one of them has no source. */
function numbersOf(inside: string, known: ReadonlySet<number>): number[] | null {
  const numbers = toLatinDigits(inside).split(/[,،]/).map(Number);
  return numbers.every((n) => known.has(n)) ? numbers : null;
}

/** The text cut at its marks: strings, and the numbers of each mark. */
export function splitAtMarks(text: string, known: ReadonlySet<number>): Array<string | number[]> {
  const parts: Array<string | number[]> = [];
  let from = 0;
  for (const match of text.matchAll(MARK)) {
    const numbers = numbersOf(match[1], known);
    if (!numbers) continue;
    if (match.index > from) parts.push(text.slice(from, match.index));
    parts.push(numbers);
    from = match.index + match[0].length;
  }
  if (from < text.length) parts.push(text.slice(from));
  return parts;
}

/** Blocks between fences, and `inline` code, in Markdown. */
const CODE = /((?:^|\n) {0,3}(```|~~~)[\s\S]*?(?:\n {0,3}\2[^\n]*|$)|(`+)(?!`)[\s\S]*?[^`]\3(?!`))/;

/** Calls `change` for the parts of a Markdown text that are not code. */
function outsideCode(markdown: string, change: (text: string) => string): string {
  let rest = markdown;
  let out = '';
  for (;;) {
    const code = CODE.exec(rest);
    if (!code) return out + change(rest);
    out += change(rest.slice(0, code.index)) + code[0];
    rest = rest.slice(code.index + code[0].length);
  }
}

/** For "Copy": the answer without its marks, and without the space each one leaves. */
export function withoutMarks(markdown: string, known: ReadonlySet<number>): string {
  if (known.size === 0) return markdown;
  return outsideCode(markdown, (text) => text.replace(new RegExp(`[ \\t]*${MARK.source}`, 'g'), (mark, inside: string) => (numbersOf(inside, known) ? '' : mark)));
}

export interface CitedLecture {
  key: string;
  numbers: number[];
  source: CourseSource;
}

/** The lectures an answer cites, by their numbers. */
export function citedLectures(markdown: string, sources: readonly Source[]): CitedLecture[] {
  const courses = new Map(sources.flatMap((s) => (s.type === 'course' ? [[s.ref, s] as const] : [])));
  const cited: number[] = [];
  outsideCode(markdown, (text) => {
    for (const part of splitAtMarks(text, new Set(courses.keys()))) if (typeof part !== 'string') cited.push(...part);
    return text;
  });
  const lectures = new Map<string, CitedLecture>();
  for (const n of [...new Set(cited)].sort((a, b) => a - b)) {
    const source = courses.get(n)!;
    const key = source.lecture_id ?? 'unknown';
    const lecture = lectures.get(key);
    if (lecture) lecture.numbers.push(n);
    else lectures.set(key, { key, numbers: [n], source });
  }
  return [...lectures.values()];
}
