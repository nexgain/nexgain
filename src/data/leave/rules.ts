// Leave & penalty rates: THE one place the maths lives, used by payroll,
// payslips, the owner's Leave card and the employee's My Leave page in all
// five NexGain systems (they share src/data/payroll.ts). Pure functions only
// (no database), tested in __tests__/leave.test.ts.
//
//   Annual leave   accrues per ORDINARY hour (worked + paid leave + public
//                  holidays not worked; never overtime): weeks ÷ 52 per hour
//                  (4 weeks = 152 ÷ 1976 = 0.0769231). Salary workers accrue
//                  on their standard weekly hours.
//   Sick / carer's accrues days ÷ 260 per ordinary hour (10 days = 76 ÷ 1976).
//   Casuals        no paid leave (their casual loading is in their rate).
//   Contractors    nothing here at all (they invoice).
//   Penalty rates  Saturday / Sunday / public holiday hours paid at a % of the
//                  normal hourly rate. Never stacked with overtime: the higher
//                  of the two is paid. Salary workers only if the owner says so.
//
// Nothing here applies until the owner has saved Leave & Pay Rates once
// (settings.enabled), so pay is exactly as before for everyone else.
import type { Employee } from '@/data/employees';

import type { AuState, PublicHoliday } from './public-holidays';

export type PenaltyRates = { saturday: number | null; sunday: number | null; publicHoliday: number | null };

export type LeaveSettings = {
  /** False until the owner saves the Leave & Pay Rates screen (nothing applies before that). */
  enabled: boolean;
  /** Australian state / territory, for the public holiday list. */
  state: AuState | null;
  /** Annual leave weeks per year for full-time staff (null = none set). */
  annualWeeks: number | null;
  /** The owner's own accrual rate per ordinary hour (overrides annualWeeks). */
  annualRate: number | null;
  /** Sick & carer's leave days per year for full-time staff (null = none set). */
  sickDays: number | null;
  loadingOn: boolean;
  /** Annual leave loading, % (e.g. 17.5). */
  loadingPercent: number;
  allowNegative: boolean;
  /** % of the normal hourly rate (null = no special rate). */
  permanent: PenaltyRates;
  casual: PenaltyRates;
  penaltiesForSalary: boolean;
  /** The owner's own days (e.g. a local show day). */
  customHolidays: PublicHoliday[];
  /** Built-in days the owner took off the list ("YYYY-MM-DD"). */
  removedHolidays: string[];
};

/** Per-employee changes on their profile (null = use the business setting). */
export type EmployeeLeaveOverride = {
  annualRate: number | null;
  sickRate: number | null;
  saturday: number | null;
  sunday: number | null;
  publicHoliday: number | null;
  /** Shift worker: 5 weeks of annual leave. */
  shiftWorker: boolean;
  /** Standard weekly hours (salary workers accrue on these). Default 38. */
  weeklyHours: number | null;
};

export const STANDARD_WEEK = 38;
export const HOURS_PER_DAY = 7.6;

/** The Australian defaults the screen starts with. */
export const AU_DEFAULTS: LeaveSettings = {
  enabled: false,
  state: null,
  annualWeeks: 4,
  annualRate: null,
  sickDays: 10,
  loadingOn: false,
  loadingPercent: 17.5,
  allowNegative: false,
  permanent: { saturday: 125, sunday: 150, publicHoliday: 250 },
  casual: { saturday: 150, sunday: 175, publicHoliday: 275 },
  penaltiesForSalary: false,
  customHolidays: [],
  removedHolidays: [],
};

/** Outside Australia: blank values the owner fills in (no Australian rules forced on them). */
export const NEUTRAL_DEFAULTS: LeaveSettings = {
  ...AU_DEFAULTS,
  annualWeeks: null,
  sickDays: null,
  loadingPercent: 0,
  permanent: { saturday: null, sunday: null, publicHoliday: null },
  casual: { saturday: null, sunday: null, publicHoliday: null },
};

export const NO_OVERRIDE: EmployeeLeaveOverride = {
  annualRate: null,
  sickRate: null,
  saturday: null,
  sunday: null,
  publicHoliday: null,
  shiftWorker: false,
  weeklyHours: null,
};

export const defaultsFor = (country: string | null | undefined) => (!country || country === 'AU' ? AU_DEFAULTS : NEUTRAL_DEFAULTS);

/** Settings as saved (anything missing or wrong falls back to the defaults). */
export function readSettings(saved: unknown, country: string | null | undefined): LeaveSettings {
  const base = defaultsFor(country);
  if (!saved || typeof saved !== 'object') return base;
  const s = saved as Partial<LeaveSettings>;
  const num = (v: unknown, fallback: number | null) => (v === null ? null : typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback);
  const rates = (r: Partial<PenaltyRates> | undefined, d: PenaltyRates): PenaltyRates => ({
    saturday: num(r?.saturday, d.saturday),
    sunday: num(r?.sunday, d.sunday),
    publicHoliday: num(r?.publicHoliday, d.publicHoliday),
  });
  return {
    enabled: s.enabled === true,
    state: (s.state as AuState) ?? null,
    annualWeeks: num(s.annualWeeks, base.annualWeeks),
    annualRate: num(s.annualRate, null),
    sickDays: num(s.sickDays, base.sickDays),
    loadingOn: s.loadingOn === true,
    loadingPercent: num(s.loadingPercent, base.loadingPercent) ?? 0,
    allowNegative: s.allowNegative === true,
    permanent: rates(s.permanent, base.permanent),
    casual: rates(s.casual, base.casual),
    penaltiesForSalary: s.penaltiesForSalary === true,
    customHolidays: Array.isArray(s.customHolidays) ? s.customHolidays.filter((h) => h && typeof h.date === 'string') : [],
    removedHolidays: Array.isArray(s.removedHolidays) ? s.removedHolidays.filter((d) => typeof d === 'string') : [],
  };
}

// ---------------------------------------------------------------------------
// Who gets what
// ---------------------------------------------------------------------------

/** 'leave': builds up annual and sick leave. 'casual': penalty rates only. 'none': contractors. */
export type LeaveKind = 'leave' | 'casual' | 'none';

export function leaveKindOf(employee: Pick<Employee, 'employmentType'>): LeaveKind {
  if (employee.employmentType === 'Contractor') return 'none';
  if (employee.employmentType === 'Casual') return 'casual';
  // Full-time, Part-time, Salary (and older profiles with no type saved).
  return 'leave';
}

const round4 = (n: number) => Math.round(n * 10_000_000) / 10_000_000;
const money = (n: number) => Math.round(n * 100) / 100;
const hrs = (n: number) => Math.round(n * 100) / 100;

/** Annual leave hours earned per ordinary hour (e.g. 0.0769231 for 4 weeks). */
export function annualRateFor(settings: LeaveSettings, override: EmployeeLeaveOverride = NO_OVERRIDE) {
  if (override.annualRate !== null) return override.annualRate;
  if (override.shiftWorker) return round4(5 / 52);
  if (settings.annualRate !== null) return settings.annualRate;
  return settings.annualWeeks === null ? 0 : round4(settings.annualWeeks / 52);
}

/** Sick & carer's leave hours earned per ordinary hour (e.g. 0.0384615 for 10 days). */
export function sickRateFor(settings: LeaveSettings, override: EmployeeLeaveOverride = NO_OVERRIDE) {
  if (override.sickRate !== null) return override.sickRate;
  return settings.sickDays === null ? 0 : round4(settings.sickDays / 260);
}

/** The Saturday / Sunday / public holiday % for this person (null = paid normally). */
export function penaltyRatesFor(employee: Pick<Employee, 'employmentType' | 'payType'>, settings: LeaveSettings, override: EmployeeLeaveOverride = NO_OVERRIDE): PenaltyRates {
  const none = { saturday: null, sunday: null, publicHoliday: null };
  const kind = leaveKindOf(employee);
  if (!settings.enabled || kind === 'none') return none;
  if (employee.payType === 'salary' && !settings.penaltiesForSalary) return none;
  const base = kind === 'casual' ? settings.casual : settings.permanent;
  return {
    saturday: override.saturday ?? base.saturday,
    sunday: override.sunday ?? base.sunday,
    publicHoliday: override.publicHoliday ?? base.publicHoliday,
  };
}

/** "You earn about 2.9 hrs of annual leave for every 38 hrs you work." */
export function buildsUpText(rate: number, what: string) {
  if (rate <= 0) return `You don’t build up ${what} yet.`;
  return `You earn about ${(Math.round(rate * STANDARD_WEEK * 10) / 10).toString()} hrs of ${what} for every ${STANDARD_WEEK} hrs you work.`;
}

/** "45.6 hrs" and "≈ 6 days" (at 7.6 hours a day). */
export const hoursText = (h: number) => `${hrs(h).toLocaleString(undefined, { maximumFractionDigits: 2 })} hrs`;
export const daysText = (h: number) => {
  const d = Math.round((h / HOURS_PER_DAY) * 10) / 10;
  return `≈ ${d % 1 === 0 ? d.toFixed(0) : d.toFixed(1)} day${Math.abs(d) === 1 ? '' : 's'}`;
};

// ---------------------------------------------------------------------------
// Days in the business's time zone
// ---------------------------------------------------------------------------

/** "YYYY-MM-DD" and the hour, in a time zone (the phone's own when none is given or it's unknown). */
function wallClock(ms: number, timeZone: string | null) {
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      }).formatToParts(new Date(ms));
      const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
      return { y: get('year'), m: get('month'), d: get('day'), h: get('hour'), min: get('minute'), s: get('second') };
    } catch {
      // Unknown time zone: the phone's own below.
    }
  }
  const d = new Date(ms);
  return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate(), h: d.getHours(), min: d.getMinutes(), s: d.getSeconds() };
}

const pad = (n: number) => String(n).padStart(2, '0');
export const dayKeyIn = (ms: number, timeZone: string | null) => {
  const w = wallClock(ms, timeZone);
  return `${w.y}-${pad(w.m)}-${pad(w.d)}`;
};

/** The instant the next day starts (midnight), in the time zone. */
function nextMidnight(ms: number, timeZone: string | null) {
  const w = wallClock(ms, timeZone);
  const sinceMidnight = ((w.h * 60 + w.min) * 60 + w.s) * 1000 + (ms % 1000);
  // 24 hours after this day's midnight; checked again for daylight saving days.
  let guess = ms - sinceMidnight + 24 * 3_600_000;
  const g = wallClock(guess, timeZone);
  if (g.h !== 0) guess -= ((g.h >= 12 ? g.h - 24 : g.h) * 60 + g.min) * 60_000;
  return guess > ms ? guess : ms + 3_600_000;
}

export type DayType = 'weekday' | 'saturday' | 'sunday' | 'publicHoliday';

/** What kind of day a date is (a public holiday wins over the weekend). */
export function dayTypeOf(dateKey: string, holidays: Set<string>): DayType {
  if (holidays.has(dateKey)) return 'publicHoliday';
  const [y, m, d] = dateKey.split('-').map(Number);
  const weekday = new Date(y, m - 1, d).getDay();
  return weekday === 6 ? 'saturday' : weekday === 0 ? 'sunday' : 'weekday';
}

export type Session = { employeeId: string | null; start: Date; end: Date | null };

/**
 * Hours clocked on each day (the business's days). A shift that crosses
 * midnight is split across the two days. Only shifts that STARTED in the
 * period count (the same rule as payroll), and a shift still going counts up to now.
 */
export function hoursByDay(sessions: Session[], employeeId: string, period: { start: Date; end: Date }, timeZone: string | null, now = new Date()) {
  const out = new Map<string, number>();
  for (const s of sessions) {
    if (s.employeeId !== employeeId) continue;
    const start = s.start.getTime();
    if (start < period.start.getTime() || start >= period.end.getTime()) continue;
    let from = start;
    const to = Math.max(from, (s.end ?? now).getTime());
    while (from < to) {
      const cut = Math.min(to, nextMidnight(from, timeZone));
      const k = dayKeyIn(from, timeZone);
      out.set(k, (out.get(k) ?? 0) + (cut - from) / 3_600_000);
      from = cut;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Pay: weekend, public holiday and leave lines
// ---------------------------------------------------------------------------

export type ExtraKind = 'saturday' | 'sunday' | 'publicHoliday' | 'publicHolidayNotWorked' | 'annualLeave' | 'sickLeave' | 'leaveLoading'
  // NexGain Bookings: employees on commission (src/systems/bookings/data/commission-pay.ts).
  | 'commission'
  | 'tips'
  // NexGain Real Estate: an agent's weekly retainer (src/systems/realestate/data/agent-pay.ts).
  | 'retainer';

export type ExtraLine = { kind: ExtraKind; label: string; hours: number; percent: number | null; amount: number };

export const EXTRA_LABELS: Record<ExtraKind, string> = {
  saturday: 'Saturday',
  sunday: 'Sunday',
  publicHoliday: 'Public holiday',
  publicHolidayNotWorked: 'Public holiday (not worked)',
  annualLeave: 'Annual leave',
  sickLeave: 'Sick & carer’s leave',
  leaveLoading: 'Annual leave loading',
  commission: 'Commission',
  tips: 'Tips',
  retainer: 'Retainer',
};

/** Leave the owner recorded (see employee_leave). */
export type LeaveRecord = {
  id: string;
  employeeId: string;
  type: 'annual' | 'sick';
  /** "YYYY-MM-DD" */
  startDate: string;
  endDate: string;
  hoursPerDay: number;
  note: string;
  status: 'booked' | 'cancelled';
};

export type PayExtras = {
  lines: ExtraLine[];
  /** Total of the lines (added to gross pay). */
  amount: number;
  /** Ordinary hours paid in the weekend / public holiday lines instead of "Ordinary hours". */
  movedOrdinary: number;
  /** Overtime hours paid at a weekend / public holiday rate (it was higher than overtime). */
  movedOvertime: number;
  /** Pay counted as ordinary pay for super (weekend pay for ordinary hours, leave, public holidays not worked). */
  superOrdinary: number;
  /** Pay counted as overtime for super. */
  superOvertime: number;
  /** Ordinary hours leave is earned on (worked + paid leave + public holidays not worked). */
  accrualHours: number;
  annualAccrued: number;
  sickAccrued: number;
  annualTaken: number;
  sickTaken: number;
  /** Each leave record's hours in this pay. */
  leaveTaken: { leaveId: string; type: 'annual' | 'sick'; hours: number }[];
};

export type ExtrasInput = {
  employee: Pick<Employee, 'id' | 'employmentType' | 'payType' | 'payRate' | 'status'>;
  sessions: Session[];
  period: { start: Date; end: Date };
  /** Hours a day before overtime starts (the business's overtime rule). */
  dailyLimit: number;
  /** Per hour; null for salaried staff. */
  overtimeRate: number | null;
  /** Weeks in the pay period (salary). */
  weeks: number;
  settings: LeaveSettings;
  override: EmployeeLeaveOverride;
  holidays: PublicHoliday[];
  /** This employee's recorded leave. */
  leave: LeaveRecord[];
  /** This employee's rostered shifts (for public holidays not worked). */
  roster: { date: string; start: string; end: string; employeeIds: string[] }[];
  timeZone: string | null;
  now?: Date;
};

const toMinutes = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + (m || 0);
};

/** Each date from start to end ("YYYY-MM-DD", both included). */
function datesBetween(start: string, end: string) {
  const out: string[] = [];
  const [y, m, d] = start.split('-').map(Number);
  for (let date = new Date(y, m - 1, d); ; date.setDate(date.getDate() + 1)) {
    const k = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    if (k > end || out.length > 400) break;
    out.push(k);
  }
  return out;
}

/** The days a leave record covers that are working days (not weekends or public holidays). */
export function leaveDays(leave: Pick<LeaveRecord, 'startDate' | 'endDate'>, holidays: Set<string>) {
  return datesBetween(leave.startDate, leave.endDate).filter((k) => dayTypeOf(k, holidays) === 'weekday');
}

/**
 * The extra pay lines and leave for one employee's pay period. null when
 * nothing applies (Leave & Pay Rates not saved yet, contractors, no pay rate),
 * so their pay is worked out exactly as before.
 */
export function computePayExtras(input: ExtrasInput): PayExtras | null {
  const { employee, settings, override } = input;
  const kind = leaveKindOf(employee);
  const rate = employee.payRate;
  if (!settings.enabled || kind === 'none' || rate === null) return null;
  const salaried = employee.payType === 'salary';
  const weeklyHours = override.weeklyHours ?? STANDARD_WEEK;
  // What one hour is worth: the hourly rate, or a salary's hourly equivalent.
  const hourly = salaried ? rate / 52 / weeklyHours : rate;
  const holidaySet = new Set(input.holidays.map((h) => h.date));
  const periodDays = (() => {
    const out: string[] = [];
    for (let t = input.period.start.getTime(); t < input.period.end.getTime(); t = nextMidnight(t, input.timeZone)) out.push(dayKeyIn(t, input.timeZone));
    return out;
  })();
  const inPeriod = new Set(periodDays);

  const lines = new Map<ExtraKind, ExtraLine>();
  const addLine = (k: ExtraKind, hours: number, percent: number | null, amount: number) => {
    if (hours <= 0 && amount <= 0) return;
    const line = lines.get(k) ?? { kind: k, label: EXTRA_LABELS[k], hours: 0, percent, amount: 0 };
    line.hours += hours;
    line.amount += amount;
    lines.set(k, line);
  };
  let movedOrdinary = 0;
  let movedOvertime = 0;
  let superOrdinary = 0;
  let superOvertime = 0;

  // 1. Weekend and public holiday hours.
  const rates = penaltyRatesFor(employee, settings, override);
  const worked = hoursByDay(input.sessions, employee.id, input.period, input.timeZone, input.now);
  let ordinaryWorked = 0;
  for (const [date, hours] of worked) {
    const ordinary = salaried ? hours : Math.min(hours, input.dailyLimit);
    const overtime = salaried ? 0 : Math.max(0, hours - input.dailyLimit);
    ordinaryWorked += ordinary;
    const type = dayTypeOf(date, holidaySet);
    if (type === 'weekday') continue;
    const percent = rates[type];
    if (percent === null || percent <= 100) continue;
    if (salaried) {
      // Salary already pays the hours: only the extra part of the rate is added.
      const extra = ordinary * hourly * ((percent - 100) / 100);
      addLine(type, ordinary, percent, extra);
      superOrdinary += extra;
      continue;
    }
    const penaltyHourly = hourly * (percent / 100);
    const ordinaryAmount = ordinary * penaltyHourly;
    addLine(type, ordinary, percent, ordinaryAmount);
    movedOrdinary += ordinary;
    superOrdinary += ordinaryAmount;
    // Overtime on the same day: whichever rate is higher (never both).
    if (overtime > 0 && penaltyHourly > (input.overtimeRate ?? 0)) {
      addLine(type, overtime, percent, overtime * penaltyHourly);
      movedOvertime += overtime;
      superOvertime += overtime * penaltyHourly;
    }
  }

  // 2. Public holidays not worked: permanent staff rostered that day are paid their ordinary hours.
  let holidayNotWorked = 0;
  if (kind === 'leave' && !salaried) {
    for (const date of periodDays) {
      if (!holidaySet.has(date) || (worked.get(date) ?? 0) > 0) continue;
      const rostered = input.roster
        .filter((s) => s.date === date && s.employeeIds.includes(employee.id))
        .reduce((t, s) => t + Math.max(0, toMinutes(s.end) - toMinutes(s.start)) / 60, 0);
      if (rostered <= 0) continue;
      const h = Math.min(rostered, input.dailyLimit);
      holidayNotWorked += h;
      addLine('publicHolidayNotWorked', h, 100, h * hourly);
      superOrdinary += h * hourly;
    }
  }

  // 3. Leave taken in this pay period (permanent staff only), at the normal rate (+ loading).
  const leaveTaken: PayExtras['leaveTaken'] = [];
  let annualTaken = 0;
  let sickTaken = 0;
  if (kind === 'leave') {
    for (const l of input.leave) {
      if (l.status !== 'booked' || l.employeeId !== employee.id) continue;
      const days = leaveDays(l, holidaySet).filter((d) => inPeriod.has(d));
      const h = days.length * l.hoursPerDay;
      if (h <= 0) continue;
      leaveTaken.push({ leaveId: l.id, type: l.type, hours: h });
      if (l.type === 'annual') annualTaken += h;
      else sickTaken += h;
    }
    const pay = (h: number) => (salaried ? 0 : h * hourly);
    if (annualTaken > 0) {
      addLine('annualLeave', annualTaken, 100, pay(annualTaken));
      superOrdinary += pay(annualTaken);
      if (settings.loadingOn && settings.loadingPercent > 0) addLine('leaveLoading', annualTaken, settings.loadingPercent, annualTaken * hourly * (settings.loadingPercent / 100));
    }
    if (sickTaken > 0) {
      addLine('sickLeave', sickTaken, 100, pay(sickTaken));
      superOrdinary += pay(sickTaken);
    }
  }

  // 4. Leave earned: on ordinary hours only (never overtime). Salary: on their standard week.
  const accrualHours = kind !== 'leave' ? 0 : salaried ? weeklyHours * input.weeks : ordinaryWorked + annualTaken + sickTaken + holidayNotWorked;
  const annualAccrued = kind === 'leave' ? accrualHours * annualRateFor(settings, override) : 0;
  const sickAccrued = kind === 'leave' ? accrualHours * sickRateFor(settings, override) : 0;

  const out = [...lines.values()].map((l) => ({ ...l, hours: hrs(l.hours), amount: money(l.amount) }));
  return {
    lines: out,
    amount: money(out.reduce((t, l) => t + l.amount, 0)),
    movedOrdinary: hrs(movedOrdinary),
    movedOvertime: hrs(movedOvertime),
    superOrdinary: money(superOrdinary),
    superOvertime: money(superOvertime),
    accrualHours: hrs(accrualHours),
    annualAccrued: round4(annualAccrued),
    sickAccrued: round4(sickAccrued),
    annualTaken: hrs(annualTaken),
    sickTaken: hrs(sickTaken),
    leaveTaken,
  };
}

// ---------------------------------------------------------------------------
// Balances and history (the same for the owner and the employee)
// ---------------------------------------------------------------------------

export type LedgerEntry = {
  id: string;
  employeeId: string;
  type: 'annual' | 'sick';
  kind: 'opening' | 'accrued' | 'taken' | 'adjustment';
  /** + earned, − taken. */
  hours: number;
  /** "YYYY-MM-DD" */
  date: string;
  note: string;
  createdAt: string;
  /** The recorded leave a "taken" row is for. */
  leaveId: string | null;
};

/** How many hours of each recorded leave have already been paid (taken rows in the ledger). */
export function takenByLeave(ledger: LedgerEntry[]) {
  const out = new Map<string, number>();
  for (const e of ledger) if (e.kind === 'taken' && e.leaveId) out.set(e.leaveId, (out.get(e.leaveId) ?? 0) - e.hours);
  return out;
}

export function balanceOf(ledger: LedgerEntry[], employeeId: string, type: 'annual' | 'sick') {
  return hrs(ledger.filter((e) => e.employeeId === employeeId && e.type === type).reduce((t, e) => t + e.hours, 0));
}

/** History, newest first, each with the running balance after it. */
export function historyOf(ledger: LedgerEntry[], employeeId: string) {
  const mine = ledger
    .filter((e) => e.employeeId === employeeId)
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  const running = { annual: 0, sick: 0 };
  return mine
    .map((e) => {
      running[e.type] += e.hours;
      return { ...e, balance: hrs(running[e.type]) };
    })
    .reverse();
}

export const KIND_LABEL: Record<LedgerEntry['kind'], string> = {
  opening: 'Opening balance',
  accrued: 'Earned',
  taken: 'Taken',
  adjustment: 'Adjustment',
};

/** Hours of leave booked but not paid yet (still to come off the balance). */
export function bookedHours(leave: LeaveRecord[], ledger: LedgerEntry[], employeeId: string, type: 'annual' | 'sick', holidays: Set<string>, takenByLeave: Map<string, number>) {
  return hrs(
    leave
      .filter((l) => l.employeeId === employeeId && l.type === type && l.status === 'booked')
      .reduce((t, l) => t + Math.max(0, leaveDays(l, holidays).length * l.hoursPerDay - (takenByLeave.get(l.id) ?? 0)), 0),
  );
}

// ---------------------------------------------------------------------------
// Hours worked summary (My Leave)
// ---------------------------------------------------------------------------

export type HoursSummary = { ordinary: number; overtime: number; saturday: number; sunday: number; publicHoliday: number };

/** Ordinary hours, and the Saturday / Sunday / public holiday hours, clocked in a period. */
export function hoursSummary(sessions: Session[], employeeId: string, period: { start: Date; end: Date }, dailyLimit: number, holidays: PublicHoliday[], timeZone: string | null, now = new Date()): HoursSummary {
  const holidaySet = new Set(holidays.map((h) => h.date));
  const out: HoursSummary = { ordinary: 0, overtime: 0, saturday: 0, sunday: 0, publicHoliday: 0 };
  for (const [date, h] of hoursByDay(sessions, employeeId, period, timeZone, now)) {
    out.ordinary += Math.min(h, dailyLimit);
    out.overtime += Math.max(0, h - dailyLimit);
    const type = dayTypeOf(date, holidaySet);
    if (type !== 'weekday') out[type] += h;
  }
  return { ordinary: hrs(out.ordinary), overtime: hrs(out.overtime), saturday: hrs(out.saturday), sunday: hrs(out.sunday), publicHoliday: hrs(out.publicHoliday) };
}
