import { afterEach, describe, expect, it } from 'vitest';
import { addDays, addMonths, dayOf, daysBetween, formatDay, monthOf, weekdayOf, weeksOf } from './days';

const zone = process.env.TZ;
afterEach(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

// From the first to the last clock of the world, with half hours, and with a change to summer time at midnight.
describe.each(['Pacific/Pago_Pago', 'America/St_Johns', 'UTC', 'Asia/Damascus', 'Asia/Beirut', 'Asia/Kathmandu', 'Pacific/Kiritimati'])('in %s', (tz) => {
  it('a day stays the same day', () => {
    process.env.TZ = tz;
    expect(dayOf(new Date(2026, 11, 29, 0, 0))).toBe('2026-12-29');
    expect(dayOf(new Date(2026, 11, 29, 23, 59))).toBe('2026-12-29');
    expect(formatDay('2026-12-29', 'en', 'long')).toBe('Tuesday, 29 December 2026');
    expect(weekdayOf('2026-12-29')).toBe(2);
    expect([addDays('2026-12-31', 1), addDays('2027-01-01', -1)]).toEqual(['2027-01-01', '2026-12-31']);
    // Every day of three years follows the one before, also where the clocks change.
    let day = '2027-01-01';
    for (let i = 0; i < 1096; i++) {
      const next = addDays(day, 1);
      expect(daysBetween(day, next)).toBe(1);
      expect(weekdayOf(next)).toBe((weekdayOf(day) + 1) % 7);
      day = next;
    }
    expect(day).toBe('2030-01-01');
  });

  it('a month has each of its days once, from Sunday, in six weeks', () => {
    process.env.TZ = tz;
    for (let month = '2026-01'; month < '2033-01'; month = monthOf(addMonths(`${month}-01`, 1))) {
      const weeks = weeksOf(month);
      const days = weeks.flat();
      expect([weeks.length, days.length, new Set(days).size]).toEqual([6, 42, 42]);
      expect(weeks.every((week) => weekdayOf(week[0]) === 0)).toBe(true);
      const own = days.filter((day) => monthOf(day) === month);
      expect(own[0]).toBe(`${month}-01`);
      expect(own).toHaveLength(new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate());
      expect(days.indexOf(own[0])).toBeLessThan(7);
    }
  });
});

it('February: 29 days in a leap year, and in 2100 not', () => {
  const last = (month: string) => weeksOf(month).flat().filter((day) => monthOf(day) === month).at(-1);
  expect(['2027-02', '2028-02', '2100-02', '2000-02'].map(last)).toEqual(['2027-02-28', '2028-02-29', '2100-02-28', '2000-02-29']);
});

it('some months later: the same day, or the last one of a shorter month', () => {
  expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
  expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
  expect(addMonths('2028-02-29', 12)).toBe('2029-02-28');
  expect(addMonths('2027-03-31', -1)).toBe('2027-02-28');
  expect(addMonths('2026-12-15', 1)).toBe('2027-01-15');
  expect(addMonths('2027-01-15', -1)).toBe('2026-12-15');
  expect(addMonths('2027-05-31', -14)).toBe('2026-03-31');
});

it('the names are in the language of the app', () => {
  expect([formatDay('2027-01-10', 'ar', 'month'), formatDay('2027-01-10', 'en', 'month')]).toEqual(['يناير 2027', 'January 2027']);
  expect(formatDay('2027-01-10', 'ar', 'long')).toBe('الأحد، 10 يناير 2027');
  expect(weeksOf('2027-01')[0].map((day) => formatDay(day, 'ar', 'dayLetter')).join('')).toBe('حنثرخجس');
  expect(weeksOf('2027-01')[0].map((day) => formatDay(day, 'en', 'dayLetter'))).toEqual(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
});
