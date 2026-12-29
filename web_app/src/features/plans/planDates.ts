import { useSyncExternalStore } from 'react';

// The days of a plan are "YYYY-MM-DD" text. As text they compare correctly (a < b), and never become another day:
// `new Date('2026-12-16')` is midnight in London, which is still the 15th in America. Where a calculation or a
// weekday is needed, both ends are read and written in UTC.

const DAY_MS = 86_400_000;
const utc = (day: string) => Date.parse(`${day}T00:00:00Z`);

/** The day on the clock of this device. */
export function dayOf(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

export const addDays = (day: string, count: number) => new Date(utc(day) + count * DAY_MS).toISOString().slice(0, 10);

/** How many days from `from` to `to`; negative when it is over. */
export const daysBetween = (from: string, to: string) => Math.round((utc(to) - utc(from)) / DAY_MS);

const STYLES = {
  /** "Wednesday 16 December" */
  weekday: { weekday: 'long', day: 'numeric', month: 'long' },
  /** "16 December 2026" */
  full: { day: 'numeric', month: 'long', year: 'numeric' },
  /** "16 December" */
  short: { day: 'numeric', month: 'long' },
} as const;

const formats = new Map<string, Intl.DateTimeFormat>();

export function formatDay(day: string, language: string, style: keyof typeof STYLES): string {
  const locale = language === 'ar' ? 'ar-u-nu-latn' : 'en-GB';
  const key = `${locale} ${style}`;
  let format = formats.get(key);
  if (!format) formats.set(key, (format = new Intl.DateTimeFormat(locale, { ...STYLES[style], timeZone: 'UTC' })));
  return format.format(utc(day));
}

function onClock(check: () => void) {
  const timer = setInterval(check, 10_000);
  // Timers sleep in a hidden tab.
  document.addEventListener('visibilitychange', check);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', check);
  };
}

/** Today on this device. The page is drawn again when the day changes, not at every check. */
export const useToday = () => useSyncExternalStore(onClock, () => dayOf(new Date()));
