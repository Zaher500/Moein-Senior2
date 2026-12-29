// The daily study time. The limits are the server's.
export const MIN_MINUTES = 5;
export const MAX_MINUTES = 24 * 60;
/** More than this every day is not advice to give first. */
export const LONG_DAY_MINUTES = 6 * 60;
/**
 * The checks of the service count everything until an exam, so what is missing until the first exam is missing again
 * until every later one. Only the exams until which more is missing than until the ones before.
 */
export function shortExams<T extends { exam_date: string }>(checks: readonly T[], missing: (check: T) => number): T[] {
  const found: T[] = [];
  let most = 0;
  for (const check of [...checks].sort((a, b) => (a.exam_date < b.exam_date ? -1 : 1))) {
    if (missing(check) <= most) continue;
    most = missing(check);
    found.push(check);
  }
  return found;
}
export const isDailyTime = (minutes: number) => Number.isInteger(minutes) && minutes >= MIN_MINUTES && minutes <= MAX_MINUTES;
