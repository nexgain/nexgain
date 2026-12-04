// Leave & penalty rates: the shared maths every NexGain system uses.
// Includes the two worked examples (a full-time employee who works a Saturday,
// and a casual who works a public holiday) through the real payroll
// calculation. FAKE people and dates only: nothing touches the database.
import { describe, expect, it, jest } from '@jest/globals';

import { businessStore, type BusinessProfile } from '@/data/business';
import type { Employee } from '@/data/employees';
import { calculatePayLine, splitHours } from '@/data/payroll';
import { holidayList, stateHolidays } from '@/data/leave/public-holidays';
import {
  AU_DEFAULTS,
  annualRateFor,
  balanceOf,
  buildsUpText,
  computePayExtras,
  daysText,
  historyOf,
  hoursByDay,
  hoursSummary,
  leaveKindOf,
  NEUTRAL_DEFAULTS,
  NO_OVERRIDE,
  penaltyRatesFor,
  readSettings,
  sickRateFor,
  type ExtrasInput,
  type LedgerEntry,
  type LeaveSettings,
} from '@/data/leave/rules';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));

const ON: LeaveSettings = { ...AU_DEFAULTS, enabled: true, state: 'QLD' };
const TZ = 'Australia/Brisbane';
// Week of Mon 7 Dec – Sun 13 Dec 2026 (Brisbane time, UTC+10, no daylight saving).
const at = (day: number, hour: number) => new Date(Date.UTC(2026, 11, day, hour - 10, 0, 0));
const week = { start: at(7, 0), end: at(14, 0) };

const person = (changes: Partial<Employee> = {}): Employee =>
  ({
    id: 'e1',
    firstName: 'Fake',
    lastName: 'Person',
    employmentType: 'Full-time',
    payType: 'hourly',
    payRate: 30,
    overtimeRate: null,
    status: 'active',
    taxFreeThreshold: true,
    ...changes,
  }) as Employee;

const input = (employee: Employee, sessions: ExtrasInput['sessions'], extra: Partial<ExtrasInput> = {}): ExtrasInput => ({
  employee,
  sessions,
  period: week,
  dailyLimit: 8,
  overtimeRate: employee.payType === 'salary' ? null : 45,
  weeks: 1,
  settings: ON,
  override: NO_OVERRIDE,
  holidays: holidayList('QLD', [], [], new Date(2026, 11, 1)),
  leave: [],
  roster: [],
  timeZone: TZ,
  ...extra,
});

/** 7.6 hours a day Monday to Friday (9 am – 4:36 pm). */
const weekdays = [7, 8, 9, 10, 11].map((d) => ({ employeeId: 'e1', start: at(d, 9), end: new Date(at(d, 9).getTime() + 7.6 * 3_600_000) }));

describe('settings', () => {
  it('starts with the Australian defaults (switched off), and blank outside Australia', () => {
    expect(readSettings(null, 'AU')).toEqual(AU_DEFAULTS);
    expect(readSettings(null, 'NZ')).toEqual(NEUTRAL_DEFAULTS);
    expect(annualRateFor(AU_DEFAULTS)).toBeCloseTo(0.0769231, 7);
    expect(sickRateFor(AU_DEFAULTS)).toBeCloseTo(0.0384615, 7);
    expect(annualRateFor(AU_DEFAULTS, { ...NO_OVERRIDE, shiftWorker: true })).toBeCloseTo(5 / 52, 7);
    expect(buildsUpText(annualRateFor(AU_DEFAULTS), 'annual leave')).toBe('You earn about 2.9 hrs of annual leave for every 38 hrs you work.');
    expect(daysText(45.6)).toBe('≈ 6 days');
  });

  it('gives leave to full-time, part-time and salary; penalty rates only to casuals; nothing to contractors', () => {
    expect(leaveKindOf({ employmentType: 'Full-time' })).toBe('leave');
    expect(leaveKindOf({ employmentType: 'Salary' })).toBe('leave');
    expect(leaveKindOf({ employmentType: 'Casual' })).toBe('casual');
    expect(leaveKindOf({ employmentType: 'Contractor' })).toBe('none');
    expect(penaltyRatesFor({ employmentType: 'Casual', payType: 'hourly' }, ON).publicHoliday).toBe(275);
    expect(penaltyRatesFor({ employmentType: 'Salary', payType: 'salary' }, ON).saturday).toBeNull();
    expect(penaltyRatesFor({ employmentType: 'Salary', payType: 'salary' }, { ...ON, penaltiesForSalary: true }).saturday).toBe(125);
    expect(penaltyRatesFor({ employmentType: 'Contractor', payType: 'hourly' }, ON).saturday).toBeNull();
  });
});

describe('public holidays', () => {
  it('knows each state’s days, with weekend substitutes', () => {
    const qld = stateHolidays('QLD', 2026).map((h) => `${h.date} ${h.name}`);
    expect(qld).toContain('2026-05-04 Labour Day');
    expect(qld).toContain('2026-10-05 King’s Birthday');
    expect(stateHolidays('VIC', 2026).map((h) => h.date)).toEqual(expect.arrayContaining(['2026-03-09', '2026-06-08', '2026-11-03']));
    // 2027: Christmas is a Saturday, so Mon 27 and Tue 28 Dec are holidays too.
    expect(stateHolidays('NSW', 2027).filter((h) => h.date >= '2027-12-25').map((h) => h.date)).toEqual(['2027-12-25', '2027-12-26', '2027-12-27', '2027-12-28']);
  });

  it('lets the owner add their own days and remove built-in ones', () => {
    const list = holidayList('QLD', [{ date: '2026-08-12', name: 'Ekka (Brisbane)' }], ['2026-10-05'], new Date(2026, 0, 1));
    expect(list.some((h) => h.date === '2026-08-12')).toBe(true);
    expect(list.some((h) => h.date === '2026-10-05')).toBe(false);
  });
});

describe('the worked examples', () => {
  it('full-time $30/hr: 38 ordinary hours Mon–Fri plus 5 hours on Saturday', () => {
    const sessions = [...weekdays, { employeeId: 'e1', start: at(12, 10), end: at(12, 15) }];
    const extras = computePayExtras(input(person(), sessions))!;
    expect(extras.lines).toEqual([{ kind: 'saturday', label: 'Saturday', hours: 5, percent: 125, amount: 187.5 }]);
    // Leave on all 43 ordinary hours (none of it overtime).
    expect(extras.accrualHours).toBe(43);
    expect(extras.annualAccrued).toBeCloseTo(3.3077, 4);
    expect(extras.sickAccrued).toBeCloseTo(1.6538, 4);

    businessStore.set({ id: 'b1', country: 'AU' } as BusinessProfile);
    const line = calculatePayLine(person(), { total: 43, ordinary: 43, overtime: 0 }, 'Pending', 1, undefined, extras);
    expect(line).toMatchObject({ ordinaryPay: 1140, overtimePay: 0, gross: 1327.5 });
    // Super is on all of it (Saturday hours are ordinary hours): 12% of $1,327.50.
    expect(line.super).toBe(159.3);
  });

  it('casual $30/hr: 8 hours on a public holiday (Christmas Day 2026)', () => {
    const christmas = { start: at(21, 0), end: at(28, 0) };
    const casual = person({ employmentType: 'Casual' });
    const extras = computePayExtras(input(casual, [{ employeeId: 'e1', start: at(25, 9), end: at(25, 17) }], { period: christmas }))!;
    expect(extras.lines).toEqual([{ kind: 'publicHoliday', label: 'Public holiday', hours: 8, percent: 275, amount: 660 }]);
    expect(extras.annualAccrued).toBe(0);
    expect(extras.sickAccrued).toBe(0);
    businessStore.set({ id: 'b1', country: 'AU' } as BusinessProfile);
    const line = calculatePayLine(casual, { total: 8, ordinary: 8, overtime: 0 }, 'Pending', 1, undefined, extras);
    expect(line).toMatchObject({ ordinaryPay: 0, gross: 660 });
  });
});

describe('payroll rules', () => {
  it('changes nothing until Leave & Pay Rates are saved, and nothing for contractors', () => {
    expect(computePayExtras(input(person(), weekdays, { settings: { ...ON, enabled: false } }))).toBeNull();
    expect(computePayExtras(input(person({ employmentType: 'Contractor' }), weekdays))).toBeNull();
    businessStore.set({ id: 'b1', country: 'AU' } as BusinessProfile);
    // Exactly the same as before when there are no extras.
    expect(calculatePayLine(person(), { total: 40, ordinary: 38, overtime: 2 }, 'Pending', 1).gross).toBe(1230);
  });

  it('pays overtime OR the weekend rate (the higher one), never both', () => {
    // 10 hours on Sunday: 8 ordinary at 150%, 2 over the daily limit. 150% ($45) = overtime ($45): stays overtime.
    const sunday = computePayExtras(input(person(), [{ employeeId: 'e1', start: at(13, 8), end: at(13, 18) }]))!;
    expect(sunday.lines[0]).toMatchObject({ kind: 'sunday', hours: 8, amount: 360 });
    expect(sunday.movedOvertime).toBe(0);
    // 10 hours on a public holiday (Christmas): 250% beats overtime, so all 10 hours are at 250%.
    const ph = computePayExtras(input(person(), [{ employeeId: 'e1', start: at(25, 8), end: at(25, 18) }], { period: { start: at(21, 0), end: at(28, 0) } }))!;
    expect(ph.lines[0]).toMatchObject({ kind: 'publicHoliday', hours: 10, amount: 750 });
    expect(ph.movedOvertime).toBe(2);
    // Leave is only earned on the 8 ordinary hours.
    expect(ph.accrualHours).toBe(8);
  });

  it('splits a shift that crosses midnight between the two days', () => {
    // Friday 8 pm to Saturday 2 am: 4 hours Friday, 2 hours Saturday.
    const days = hoursByDay([{ employeeId: 'e1', start: at(11, 20), end: at(12, 2) }], 'e1', week, TZ);
    expect([...days.entries()]).toEqual([
      ['2026-12-11', 4],
      ['2026-12-12', 2],
    ]);
    expect(computePayExtras(input(person(), [{ employeeId: 'e1', start: at(11, 20), end: at(12, 2) }]))!.lines).toEqual([
      { kind: 'saturday', label: 'Saturday', hours: 2, percent: 125, amount: 75 },
    ]);
  });

  it('pays a public holiday not worked when rostered, and leave taken (with loading if on)', () => {
    const period = { start: at(21, 0), end: at(28, 0) };
    const extras = computePayExtras(
      input(person(), [], {
        period,
        settings: { ...ON, loadingOn: true },
        roster: [{ date: '2026-12-25', start: '09:00', end: '16:36', employeeIds: ['e1'] }],
        leave: [{ id: 'l1', employeeId: 'e1', type: 'annual', startDate: '2026-12-21', endDate: '2026-12-24', hoursPerDay: 7.6, note: '', status: 'booked' }],
      }),
    )!;
    expect(extras.lines.map((l) => [l.kind, l.hours, l.amount])).toEqual([
      ['publicHolidayNotWorked', 7.6, 228],
      ['annualLeave', 30.4, 912],
      ['leaveLoading', 30.4, 159.6],
    ]);
    expect(extras.leaveTaken).toEqual([{ leaveId: 'l1', type: 'annual', hours: 30.4 }]);
    // Leave is earned on the leave and the public holiday too (38 ordinary hours).
    expect(extras.accrualHours).toBe(38);
  });

  it('salary workers earn leave on their standard week', () => {
    const salary = person({ employmentType: 'Salary', payType: 'salary', payRate: 78_000 });
    const extras = computePayExtras(input(salary, weekdays))!;
    expect(extras.accrualHours).toBe(38);
    expect(extras.lines).toEqual([]);
  });

  it('uses the same day split as the existing overtime rule', () => {
    const split = splitHours(weekdays as never, 'e1', week, { dailyAfterHours: 8 } as never);
    expect(split).toEqual({ total: 38, ordinary: 38, overtime: 0 });
  });
});

describe('balances and history', () => {
  const ledger: LedgerEntry[] = [
    { id: '1', employeeId: 'e1', type: 'annual', kind: 'opening', hours: 40, date: '2026-11-01', note: '', createdAt: '1', leaveId: null },
    { id: '2', employeeId: 'e1', type: 'annual', kind: 'accrued', hours: 2.9231, date: '2026-11-08', note: '', createdAt: '2', leaveId: null },
    { id: '3', employeeId: 'e1', type: 'annual', kind: 'taken', hours: -7.6, date: '2026-11-15', note: '', createdAt: '3', leaveId: 'l1' },
    { id: '4', employeeId: 'e2', type: 'annual', kind: 'opening', hours: 99, date: '2026-11-01', note: '', createdAt: '4', leaveId: null },
  ];

  it('adds up only that person’s entries, newest first with the running balance', () => {
    expect(balanceOf(ledger, 'e1', 'annual')).toBe(35.32);
    expect(historyOf(ledger, 'e1').map((e) => [e.kind, e.balance])).toEqual([
      ['taken', 35.32],
      ['accrued', 42.92],
      ['opening', 40],
    ]);
  });

  it('shows Saturday, Sunday and public holiday hours separately', () => {
    const sessions = [...weekdays, { employeeId: 'e1', start: at(12, 10), end: at(12, 15) }];
    expect(hoursSummary(sessions, 'e1', week, 8, [], TZ)).toEqual({ ordinary: 43, overtime: 0, saturday: 5, sunday: 0, publicHoliday: 0 });
  });
});
