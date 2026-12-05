// Upcoming public holidays and school holidays (NexGain Entertainment & Leisure),
// so the owner can plan staff for the busy days (Home, Insights, Calendar and the AI's daily check).
//
// Public holidays: the NATIONAL Australian ones, worked out exactly for any
// year (Easter is calculated). State-only holidays (Labour Day, Show days,
// Melbourne Cup...) differ by state, so they're not listed.
// School holidays: the dates differ by state and year, so these are the
// APPROXIMATE windows every Australian state has (summer, autumn, winter and
// spring breaks). The app always says "about" and asks the owner to check
// their state's exact dates. Pure functions, tested in __tests__/holidays.test.ts.

export type Holiday = {
  name: string;
  /** "YYYY-MM-DD" (first day). */
  start: string;
  /** "YYYY-MM-DD" (last day; the same as start for a one-day public holiday). */
  end: string;
  kind: 'public' | 'school';
  /** School holidays are approximate (dates differ by state). */
  approximate: boolean;
};

const pad = (n: number) => String(n).padStart(2, '0');
const keyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const day = (y: number, m: number, d: number) => new Date(y, m - 1, d);

/** Easter Sunday (the Anonymous Gregorian algorithm). */
export function easterSunday(year: number) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const date = ((h + l - 7 * m + 114) % 31) + 1;
  return day(year, month, date);
}

const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** A Saturday or Sunday holiday moves to the Monday after (Australia Day's rule). */
const toWeekday = (d: Date) => (d.getDay() === 6 ? addDays(d, 2) : d.getDay() === 0 ? addDays(d, 1) : d);

/** The second Monday of a month. */
const secondMonday = (year: number, month: number) => {
  const first = day(year, month, 1);
  const toMonday = (8 - first.getDay()) % 7;
  return addDays(first, toMonday + 7);
};

/** Australia's national public holidays in a year (plus the King's Birthday most states share). */
export function publicHolidays(year: number): Holiday[] {
  const easter = easterSunday(year);
  const one = (name: string, d: Date): Holiday => ({ name, start: keyOf(d), end: keyOf(d), kind: 'public', approximate: false });
  return [
    one('New Year’s Day', day(year, 1, 1)),
    one('Australia Day', toWeekday(day(year, 1, 26))),
    one('Good Friday', addDays(easter, -2)),
    one('Easter Saturday', addDays(easter, -1)),
    one('Easter Monday', addDays(easter, 1)),
    one('Anzac Day', day(year, 4, 25)),
    one('King’s Birthday (most states)', secondMonday(year, 6)),
    one('Christmas Day', day(year, 12, 25)),
    one('Boxing Day', day(year, 12, 26)),
  ];
}

/** The school holiday windows every state has, roughly (they differ by state: check yours). */
export function schoolHolidays(year: number): Holiday[] {
  const easter = easterSunday(year);
  const range = (name: string, start: Date, end: Date): Holiday => ({ name, start: keyOf(start), end: keyOf(end), kind: 'school', approximate: true });
  return [
    // Autumn break: the two weeks around Easter in most states.
    range('Autumn school holidays', addDays(easter, -9), addDays(easter, 9)),
    range('Winter school holidays', day(year, 6, 27), day(year, 7, 19)),
    range('Spring school holidays', day(year, 9, 20), day(year, 10, 11)),
    range('Summer school holidays', day(year, 12, 18), day(year + 1, 1, 28)),
  ];
}

/**
 * Holidays that are on now or start within `days` days, soonest first.
 * Only for Australian venues (null / 'AU' country): other countries get none.
 */
export function upcomingHolidays(now = new Date(), days = 45, country: string | null = 'AU'): (Holiday & { daysAway: number })[] {
  if (country && country !== 'AU') return [];
  const today = keyOf(now);
  const limit = keyOf(addDays(now, days));
  const year = now.getFullYear();
  const all = [...publicHolidays(year), ...publicHolidays(year + 1), ...schoolHolidays(year - 1), ...schoolHolidays(year), ...schoolHolidays(year + 1)];
  const todayDate = day(+today.slice(0, 4), +today.slice(5, 7), +today.slice(8, 10));
  return all
    .filter((h) => h.end >= today && h.start <= limit)
    .map((h) => {
      const start = day(+h.start.slice(0, 4), +h.start.slice(5, 7), +h.start.slice(8, 10));
      return { ...h, daysAway: Math.max(0, Math.round((start.getTime() - todayDate.getTime()) / 86_400_000)) };
    })
    .sort((a, b) => a.start.localeCompare(b.start) || a.kind.localeCompare(b.kind));
}

/** "Starts in 12 days", "Tomorrow", "On now". */
export function whenText(h: Holiday & { daysAway: number }, now = new Date()) {
  if (h.start <= keyOf(now)) return h.kind === 'school' ? 'On now' : 'Today';
  if (h.daysAway === 1) return 'Tomorrow';
  return `In ${h.daysAway} days`;
}

/** "Fri 3 Apr" or "about Sat 4 Apr – Sun 19 Apr". */
export function datesText(h: Holiday) {
  const fmt = (k: string) => day(+k.slice(0, 4), +k.slice(5, 7), +k.slice(8, 10)).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  if (h.start === h.end) return fmt(h.start);
  return `${h.approximate ? 'about ' : ''}${fmt(h.start)} – ${fmt(h.end)}`;
}
