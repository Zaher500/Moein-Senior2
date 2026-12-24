const LETTER = /\p{L}/u;
const RTL_LETTER = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;
const WORD = /\p{L}[\p{L}\p{M}\p{N}'’-]*/gu;

const firstLetter = (text: string) => [...text].find((ch) => LETTER.test(ch));

/**
 * Arabic text that starts with an English word ("TCP ينشئ اتصالاً أولاً…"). Its first letter, which
 * is all dir="auto" looks at, would lay it out left to right and mix up its sentences. True when at
 * least half of its words are Arabic, so an English sentence that quotes an Arabic word stays LTR.
 */
export function isArabicAfterEnglish(text: string): boolean {
  const first = firstLetter(text);
  if (!first || RTL_LETTER.test(first)) return false;
  const words = text.match(WORD) ?? [];
  return words.filter((word) => RTL_LETTER.test(word)).length * 2 >= words.length;
}

/** The direction a text reads in; undefined when it has no letters. */
export function textDirection(text: string): 'rtl' | 'ltr' | undefined {
  const first = firstLetter(text);
  if (!first) return undefined;
  return RTL_LETTER.test(first) || isArabicAfterEnglish(text) ? 'rtl' : 'ltr';
}

/** For the `dir` attribute of one text: the browser's own rule, except for the case above. */
export const dirOf = (text: string): 'rtl' | 'auto' => (isArabicAfterEnglish(text) ? 'rtl' : 'auto');
