import type { TFunction } from 'i18next';
import { textDirection } from '../../shared/lib/textDirection';
import { shorten } from './text';

// Questions the app writes in the message box about the student's own lectures. The student sends them.

/** Router state of a visit to /assistant from a lecture: its name. */
export interface AskAboutState {
  askAbout: string;
}

export function askAboutOf(state: unknown): string | undefined {
  const name = (state as Partial<AskAboutState> | null)?.askAbout;
  return typeof name === 'string' && name.trim() ? name : undefined;
}

/** A very long name would fill the box on a phone. */
const MAX_NAME = 80;
const LETTER = /\p{L}/u;

/**
 * A name inside a sentence of the message box, where `isolate` would leave two invisible characters
 * to delete. In the other direction the signs and digits at its ends would jump to the wrong side
 * ("01 - Intro to C++" in Arabic), so each such end gets one direction mark.
 */
export function nameInQuestion(name: string, lang: string): string {
  const short = shorten(name, MAX_NAME);
  const direction = textDirection(short);
  if (!direction || (direction === 'rtl') === (lang === 'ar')) return short;
  const mark = direction === 'rtl' ? '\u200f' : '\u200e';
  return (LETTER.test(short[0]) ? '' : mark) + short + (LETTER.test(short.at(-1)!) ? '' : mark);
}

const OURS = [
  'assistant.welcome.explainText',
  'assistant.welcome.compareText',
  'assistant.welcome.quizText',
  'assistant.about.lecture',
  'assistant.about.explain',
  'assistant.about.compare',
  'assistant.about.quiz',
] as const;

/** Nothing of the student's own: empty, or one of our texts as we wrote it, whatever its name. It can be replaced. */
function isUntouched(draft: string, t: TFunction): boolean {
  const nameless = draft.replace(/([«“])[^«»“”]*([»”])/, '$1$2');
  return !draft.trim() || OURS.some((key) => t(key, { name: '' }) === nameless);
}

/** The box after a starter was pressed: what the student had typed stays, after it. */
export function withStarter(draft: string, text: string, t: TFunction): string {
  if (isUntouched(draft, t)) return text;
  return text + (/\s$/.test(text) ? '' : ': ') + draft;
}

/** The box after "Ask Moein about this lecture": the lecture first, then what the student had typed. */
export function withLecture(draft: string, name: string, t: TFunction, lang: string): string {
  const text = t('assistant.about.lecture', { name: nameInQuestion(name, lang) });
  if (isUntouched(draft, t)) return text;
  if (draft.startsWith(text)) return draft;
  // A question about another lecture is already there: this one starts a new line.
  if (draft.startsWith(t('assistant.about.lecture', { name: '\n' }).split('\n')[0])) return draft.split('\n').at(-1) === text ? draft : `${draft.trimEnd()}\n${text}`;
  return text + draft;
}
