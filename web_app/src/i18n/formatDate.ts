import type { Language } from '../theme/preferences';

// Every date in the app is written out, day first: "16 ديسمبر 2026" / "16 December 2026" (en-GB:
// plain "en" puts the month first). Arabic keeps Western digits, as everywhere in the design.
const DATE_LOCALE: Record<Language, string> = { ar: 'ar-u-nu-latn', en: 'en-GB' };

/** The time of day, to the nearest minute: "00:00" / "12:00 ص". */
export function formatTime(time: number, language: string): string {
  const minute = 60_000;
  return new Intl.DateTimeFormat(DATE_LOCALE[language === 'ar' ? 'ar' : 'en'], { timeStyle: 'short' }).format(Math.round(time / minute) * minute);
}

const longDates = new Map<Language, Intl.DateTimeFormat>();

/** `value` is an ISO timestamp from the backend; shown in the student's own time zone. */
export function formatLongDate(value: string, language: string): string {
  const lang: Language = language === 'ar' ? 'ar' : 'en';
  let format = longDates.get(lang);
  if (!format) longDates.set(lang, (format = new Intl.DateTimeFormat(DATE_LOCALE[lang], { dateStyle: 'long' })));
  return format.format(new Date(value));
}
