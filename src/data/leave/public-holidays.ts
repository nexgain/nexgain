// Australian public holidays by state / territory, for weekend & public
// holiday pay rates (Leave & Pay Rates settings). Worked out by rule for any
// year: the national days (with the usual Monday / Tuesday substitute days when
// Christmas, Boxing Day, New Year's Day or Australia Day fall on a weekend) and
// each state's own days (Labour Day, King's Birthday, Canberra Day, Melbourne
// Cup...). Local days that only some towns get (show days, regattas, AFL
// Grand Final Friday) aren't built in: the owner adds them as their own.
// The owner can also remove any day from the list. Pure, tested in
// __tests__/leave.test.ts.

export const AU_STATES = ['NSW', 'VIC', 'QLD', 'SA', 'WA', 'TAS', 'NT', 'ACT'] as const;
export type AuState = (typeof AU_STATES)[number];

export const STATE_NAMES: Record<AuState, string> = {
  NSW: 'New South Wales',
  VIC: 'Victoria',
  QLD: 'Queensland',
  SA: 'South Australia',
  WA: 'Western Australia',
  TAS: 'Tasmania',
  NT: 'Northern Territory',
  ACT: 'Australian Capital Territory',
};

export type PublicHoliday = { date: string; name: string };

const pad = (n: number) => String(n).padStart(2, '0');
const key = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const day = (y: number, m: number, d: number) => new Date(y, m - 1, d);
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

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
  return day(year, Math.floor((h + l - 7 * m + 114) / 31), ((h + l - 7 * m + 114) % 31) + 1);
}

/** The nth Monday (or other weekday, 0 = Sunday) of a month; n = -1 is the last one. */
function nthWeekday(year: number, month: number, weekday: number, n: number) {
  if (n < 0) {
    const last = day(year, month + 1, 0);
    return addDays(last, -((last.getDay() - weekday + 7) % 7));
  }
  const first = day(year, month, 1);
  return addDays(first, ((weekday - first.getDay() + 7) % 7) + (n - 1) * 7);
}

/** A Saturday or Sunday holiday moves to the Monday after. */
const nextWeekday = (d: Date) => (d.getDay() === 6 ? addDays(d, 2) : d.getDay() === 0 ? addDays(d, 1) : d);

/** One year's public holidays for a state, in date order. */
export function stateHolidays(state: AuState, year: number): PublicHoliday[] {
  const out: PublicHoliday[] = [];
  const add = (name: string, d: Date) => out.push({ date: key(d), name });
  const easter = easterSunday(year);

  // New Year's Day, and the Monday after when it's on a weekend.
  const newYear = day(year, 1, 1);
  add('New Year’s Day', newYear);
  if (newYear.getDay() === 0 || newYear.getDay() === 6) add('New Year’s Day (additional day)', nextWeekday(newYear));
  // Australia Day: the Monday after when it's on a weekend.
  add('Australia Day', nextWeekday(day(year, 1, 26)));

  if (state === 'VIC' || state === 'TAS') add(state === 'VIC' ? 'Labour Day' : 'Eight Hours Day', nthWeekday(year, 3, 1, 2));
  if (state === 'WA') add('Labour Day', nthWeekday(year, 3, 1, 1));
  if (state === 'ACT') add('Canberra Day', nthWeekday(year, 3, 1, 2));
  if (state === 'SA') add('Adelaide Cup Day', nthWeekday(year, 3, 1, 2));

  add('Good Friday', addDays(easter, -2));
  if (state !== 'WA' && state !== 'TAS') add('Easter Saturday', addDays(easter, -1));
  if (state === 'NSW' || state === 'VIC' || state === 'QLD' || state === 'ACT' || state === 'WA') add('Easter Sunday', easter);
  add('Easter Monday', addDays(easter, 1));

  const anzac = day(year, 4, 25);
  add('Anzac Day', anzac);
  if ((state === 'WA' || state === 'ACT') && (anzac.getDay() === 0 || anzac.getDay() === 6)) add('Anzac Day (additional day)', nextWeekday(anzac));

  if (state === 'QLD') add('Labour Day', nthWeekday(year, 5, 1, 1));
  if (state === 'NT') add('May Day', nthWeekday(year, 5, 1, 1));
  if (state === 'ACT') {
    // Reconciliation Day: 27 May, or the Monday after.
    const r = day(year, 5, 27);
    add('Reconciliation Day', r.getDay() === 1 ? r : addDays(r, (8 - r.getDay()) % 7));
  }
  if (state === 'WA') add('Western Australia Day', nthWeekday(year, 6, 1, 1));
  if (state !== 'QLD' && state !== 'WA') add('King’s Birthday', nthWeekday(year, 6, 1, 2));
  if (state === 'NT') add('Picnic Day', nthWeekday(year, 8, 1, 1));
  if (state === 'WA') add('King’s Birthday', nthWeekday(year, 9, 1, -1));
  if (state === 'NSW' || state === 'ACT' || state === 'SA') add('Labour Day', nthWeekday(year, 10, 1, 1));
  if (state === 'QLD') add('King’s Birthday', nthWeekday(year, 10, 1, 1));
  if (state === 'VIC') add('Melbourne Cup Day', nthWeekday(year, 11, 2, 1));

  // Christmas and Boxing Day, with the extra weekday(s) when they fall on a weekend.
  const christmas = day(year, 12, 25);
  add('Christmas Day', christmas);
  add(state === 'SA' ? 'Proclamation Day' : 'Boxing Day', day(year, 12, 26));
  const xmasDay = christmas.getDay();
  if (xmasDay === 6) {
    add('Christmas Day (additional day)', day(year, 12, 27));
    add('Boxing Day (additional day)', day(year, 12, 28));
  } else if (xmasDay === 0) {
    add('Christmas Day (additional day)', day(year, 12, 27));
  } else if (xmasDay === 5) {
    add('Boxing Day (additional day)', day(year, 12, 28));
  }

  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * The business's public holiday list: the built-in days for its state for this
 * year and next, minus any the owner removed, plus the owner's own days.
 * No state (or outside Australia): only the owner's own days.
 */
export function holidayList(
  state: AuState | null,
  custom: PublicHoliday[],
  removed: string[],
  now = new Date(),
): PublicHoliday[] {
  const year = now.getFullYear();
  const builtIn = state ? [...stateHolidays(state, year - 1), ...stateHolidays(state, year), ...stateHolidays(state, year + 1)] : [];
  const gone = new Set(removed);
  const byDate = new Map<string, PublicHoliday>();
  for (const h of builtIn) if (!gone.has(h.date)) byDate.set(h.date, h);
  for (const h of custom) if (/^\d{4}-\d{2}-\d{2}$/.test(h.date)) byDate.set(h.date, h);
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}
