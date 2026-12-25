import { toLatinDigits } from '../../shared/lib/digits';
import { collapse } from './text';

// How an answer cites the student's own files. The backend's prompt asks for "(lec3.pdf, page 7)" and
// "(diagram.png)", and the model writes it in the answer's language: "(ملخص.pdf، صفحة 1)". Only a name
// that is exactly a file of the conversation counts, and the brackets must hold nothing else.

export interface FileRef {
  name: string;
  /** [3] a page, [1, 4] from page 1 to page 4. Empty: the whole file, or an image. */
  pages: number[][];
}

/** The name as the model saw it: prompt_builder.py, safe_file_name(). */
const seenName = (name: string) => [...collapse(name.replace(/[\p{C}\p{Z}]/gu, ' '))].slice(0, 100).join('').trim();

const PAGE = '(?:(?:ال)?صفح(?:[ةه]|ات|تان|تين|تي)|ص\\.?|pages?|pp?\\.?|pgs?\\.?)\\s*';
const NUMBER = '[\\d٠-٩]{1,4}';
const TO = '[-–—]|to|إلى|الى';
const PAGES = `${PAGE}${NUMBER}(?:\\s*(?:${TO}|[,،;؛]?\\s*(?:and|&|و)|[,،;؛])\\s*(?:${PAGE})?${NUMBER})*`;

/** Cuts a text at its file references. Null when the conversation has no files. */
export function fileRefSplitter(names: readonly string[]): ((text: string) => Array<string | FileRef[]>) | null {
  // The longest first: one name can begin with another.
  const known = [...new Set(names.map(seenName))].filter(Boolean).sort((a, b) => b.length - a.length);
  if (known.length === 0) return null;
  const one = `(${known.map((name) => name.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('|')})(?:\\s*[,،:]?\\s*(${PAGES}))?(?=\\s*[,،;؛)])`;
  const all = new RegExp(`\\(\\s*${one}(?:\\s*[,،;؛]\\s*${one})*\\s*\\)`, 'gi');
  const each = new RegExp(one, 'gi');
  const isKnown = new Set(known);
  return (text) => {
    const parts: Array<string | FileRef[]> = [];
    let from = 0;
    for (const match of text.matchAll(all)) {
      const refs = [...match[0].matchAll(each)].map(([, name, pages = '']): FileRef => ({ name, pages: readPages(pages) }));
      // "i" is for "Page": the name itself must be the same to the letter.
      if (!refs.every((ref) => isKnown.has(ref.name))) continue;
      if (match.index > from) parts.push(text.slice(from, match.index));
      parts.push(refs);
      from = match.index + match[0].length;
    }
    if (from < text.length) parts.push(text.slice(from));
    return parts;
  };
}

function readPages(text: string): number[][] {
  const pages: number[][] = [];
  let range = false;
  for (const [part] of toLatinDigits(text).matchAll(new RegExp(`\\d+|${TO}`, 'gi'))) {
    if (!/\d/.test(part)) range = pages.length > 0;
    else {
      if (range && pages.at(-1)!.length === 1) pages.at(-1)!.push(Number(part));
      else pages.push([Number(part)]);
      range = false;
    }
  }
  return pages;
}
