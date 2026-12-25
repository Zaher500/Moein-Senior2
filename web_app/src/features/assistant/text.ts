/** The longest question that can be sent (our limit; the backend has none). */
/** 75 → "1:15". */
export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

export const MAX_QUESTION = 2000;
/** The counter appears from here. */
export const COUNTER_FROM = 1800;
const MAX_TITLE = 60;

/** Characters as people count them (an emoji is one), of what would be sent. */
export const questionLength = (text: string) => [...text.trim()].length;

export const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();

/** A conversation is named after its first question. */
export const titleFrom = (question: string) => shorten(question, MAX_TITLE);

/** On one line, at most `max` characters, cut at a word when there is one. */
export function shorten(text: string, max: number): string {
  const chars = [...collapse(text)];
  if (chars.length <= max) return chars.join('');
  const cut = chars.slice(0, max).join('');
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s،,.;:؛]+$/, '')}…`;
}

/** A name inside a sentence of the other language keeps its own order ("3NF" in an Arabic title). */
export const isolate = (name: string) => `\u2068${name}\u2069`;
