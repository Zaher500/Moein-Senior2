// Days are "YYYY-MM-DD" text, and months "YYYY-MM". As text they compare correctly (a < b), and never become another
// day: `new Date('2026-12-16')` is midnight in London, which is still the 15th in America. Where a calculation or a
// weekday is needed, both ends are read and written in UTC.

const DAY_MS = 86_400_000;
const utc = (day: string) => Date.parse(`${day}T00:00:00Z`);
const text = (time: number) => new Date(time).toISOString().slice(0, 10);

/** The day on the clock of this device. */
export function dayOf(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

export const addDays = (day: string, count: number) => text(utc(day) + count * DAY_MS);

/** How many days from `from` to `to`; negative when it is over. */
export const daysBetween = (from: string, to: string) => Math.round((utc(to) - utc(from)) / DAY_MS);

export const monthOf = (day: string) => day.slice(0, 7);

/** 0 is Sunday. */
export const weekdayOf = (day: string) => new Date(utc(day)).getUTCDay();

/** The same day some months later, or the last day of a month that is too short for it: 31 January → 28 February. */
export function addMonths(day: string, count: number): string {
  const [year, month, date] = day.split('-').map(Number);
  const last = new Date(Date.UTC(year, month + count, 0)).getUTCDate(); // day 0 of the month after
  return text(Date.UTC(year, month - 1 + count, Math.min(date, last)));
}

/** Always six weeks from Sunday to Saturday, so a calendar is as high in every month. */
export function weeksOf(month: string): string[][] {
  const first = `${month}-01`;
  const start = addDays(first, -weekdayOf(first));
  return Array.from({ length: 6 }, (_, week) => Array.from({ length: 7 }, (_, day) => addDays(start, week * 7 + day)));
}

const STYLES = {
  /** "Wednesday 16 December" */
  weekday: { weekday: 'long', day: 'numeric', month: 'long' },
  /** "Wednesday, 16 December 2026" */
  long: { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' },
  /** "16 December 2026" */
  full: { day: 'numeric', month: 'long', year: 'numeric' },
  /** "16 December" */
  short: { day: 'numeric', month: 'long' },
  /** "December 2026" */
  month: { month: 'long', year: 'numeric' },
  /** "December" */
  monthName: { month: 'long' },
  /** "Wednesday" */
  dayName: { weekday: 'long' },
  /** "Wed", and one letter in Arabic, whose short names are the long ones. */
  dayLetter: { weekday: 'short' },
} as const;

const formats = new Map<string, Intl.DateTimeFormat>();

export function formatDay(day: string, language: string, style: keyof typeof STYLES): string {
  const arabic = language === 'ar';
  const locale = arabic ? 'ar-u-nu-latn' : 'en-GB';
  const key = `${locale} ${style}`;
  let format = formats.get(key);
  if (!format) {
    const options = arabic && style === 'dayLetter' ? ({ weekday: 'narrow' } as const) : STYLES[style];
    formats.set(key, (format = new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' })));
  }
  return format.format(utc(day));
}
