// Leave & penalty rates: loading and saving (Supabase), shared by all five
// systems. The maths is in rules.ts; this file only reads and writes.
//
// Tables (supabase/migrations/20261210000000_leave.sql), all row-level secured:
//   leave_settings           the business's Leave & Pay Rates (owner edits; staff can read)
//   employee_leave_settings  per-employee overrides (owner edits; the employee can read their own)
//   employee_leave           leave the owner recorded (annual / sick)
//   leave_ledger             every change to a balance: opening balances and
//                            adjustments (owner), and leave earned / taken
//                            (added by the database when a pay run is marked paid)
//   payslip_extras           each payslip's weekend / public holiday / leave lines,
//                            leave earned and taken, and the balances after it
// Owners see their whole business; an employee only ever sees their own rows.
import { businessStore, overtimeRulesOf, useBusiness } from '@/data/business';
import type { Employee } from '@/data/employees';
import { shiftsStore } from '@/data/shifts';
import { createStore } from '@/data/store';
import { supabase } from '@/lib/supabase';

import { holidayList, type PublicHoliday } from './public-holidays';
import {
  balanceOf,
  computePayExtras,
  NO_OVERRIDE,
  readSettings,
  type EmployeeLeaveOverride,
  type ExtraLine,
  type LeaveRecord,
  type LeaveSettings,
  type LedgerEntry,
  type PayExtras,
  type Session,
} from './rules';

// ---------------------------------------------------------------------------
// Stores
// ---------------------------------------------------------------------------

/** The saved settings JSON (null = never saved) and whether it's loaded. */
export const leaveSettingsStore = createStore<{ saved: unknown; loaded: boolean }>({ saved: null, loaded: false });
export const leaveOverridesStore = createStore<Record<string, EmployeeLeaveOverride>>({});
export const leaveRecordsStore = createStore<LeaveRecord[]>([]);
export const leaveLedgerStore = createStore<LedgerEntry[]>([]);

/** What a payslip saved: its extra lines, leave and balances. */
export type StoredExtras = {
  payslipId: string;
  employeeId: string;
  lines: ExtraLine[];
  movedOrdinary: number;
  movedOvertime: number;
  annualAccrued: number;
  sickAccrued: number;
  annualTaken: number;
  sickTaken: number;
  annualBalance: number | null;
  sickBalance: number | null;
};
export const payslipExtrasStore = createStore<Record<string, StoredExtras>>({});

/** The business's settings (Australian or neutral defaults until the owner saves). */
export function currentLeaveSettings(): LeaveSettings {
  return readSettings(leaveSettingsStore.get().saved, businessStore.get()?.country);
}

export function useLeaveSettings(): LeaveSettings {
  const { saved } = leaveSettingsStore.use();
  const business = useBusiness();
  return readSettings(saved, business?.country);
}

export const useLeaveSettingsLoaded = () => leaveSettingsStore.use().loaded;
export const useLeaveOverride = (employeeId: string | null | undefined) => {
  const all = leaveOverridesStore.use();
  return (employeeId && all[employeeId]) || NO_OVERRIDE;
};
export const useLeaveRecords = () => leaveRecordsStore.use();
export const useLeaveLedger = () => leaveLedgerStore.use();
export const usePayslipExtras = (payslipId: string | null | undefined) => {
  const all = payslipExtrasStore.use();
  return payslipId ? (all[payslipId] ?? null) : null;
};

/** The public holiday list the business uses. */
export function holidaysOf(settings: LeaveSettings, now = new Date()): PublicHoliday[] {
  return holidayList(settings.state, settings.customHolidays, settings.removedHolidays, now);
}

// ---------------------------------------------------------------------------
// Loading (the same queries for owners and employees: RLS decides what comes back)
// ---------------------------------------------------------------------------

type OverrideRow = {
  employee_id: string;
  annual_rate: number | string | null;
  sick_rate: number | string | null;
  saturday_percent: number | string | null;
  sunday_percent: number | string | null;
  public_holiday_percent: number | string | null;
  shift_worker: boolean | null;
  weekly_hours: number | string | null;
};
type LeaveRow = { id: string; employee_id: string; leave_type: 'annual' | 'sick'; start_date: string; end_date: string; hours_per_day: number | string; note: string | null; status: 'booked' | 'cancelled' };
type LedgerRow = { id: string; employee_id: string; leave_type: 'annual' | 'sick'; kind: LedgerEntry['kind']; hours: number | string; entry_date: string; note: string | null; created_at: string; leave_id: string | null };
type ExtrasRow = {
  payslip_id: string;
  employee_id: string;
  lines: ExtraLine[] | null;
  moved_ordinary_hours: number | string;
  moved_overtime_hours: number | string;
  annual_accrued: number | string;
  sick_accrued: number | string;
  annual_taken: number | string;
  sick_taken: number | string;
  annual_balance: number | string | null;
  sick_balance: number | string | null;
};

const n = (v: number | string | null | undefined) => (v === null || v === undefined || v === '' ? null : Number(v));

/** Loads everything for the signed-in owner (their business) or employee (their own). Missing tables (before the migration) just mean none. */
export async function loadLeave(businessId?: string | null) {
  const settingsQuery = businessId
    ? supabase.from('leave_settings').select('settings').eq('business_id', businessId).maybeSingle()
    : supabase.from('leave_settings').select('settings').limit(1).maybeSingle();
  const [settings, overrides, leave, ledger, extras] = await Promise.all([
    settingsQuery,
    supabase.from('employee_leave_settings').select('*'),
    supabase.from('employee_leave').select('id, employee_id, leave_type, start_date, end_date, hours_per_day, note, status').order('start_date', { ascending: false }),
    supabase.from('leave_ledger').select('id, employee_id, leave_type, kind, hours, entry_date, note, created_at, leave_id').order('entry_date'),
    supabase.from('payslip_extras').select('*'),
  ]);
  leaveSettingsStore.set({ saved: settings.error ? null : ((settings.data as { settings: unknown } | null)?.settings ?? null), loaded: true });
  if (!overrides.error) {
    leaveOverridesStore.set(
      Object.fromEntries(
        (overrides.data as OverrideRow[]).map((r) => [
          r.employee_id,
          {
            annualRate: n(r.annual_rate),
            sickRate: n(r.sick_rate),
            saturday: n(r.saturday_percent),
            sunday: n(r.sunday_percent),
            publicHoliday: n(r.public_holiday_percent),
            shiftWorker: r.shift_worker === true,
            weeklyHours: n(r.weekly_hours),
          },
        ]),
      ),
    );
  }
  if (!leave.error) {
    leaveRecordsStore.set(
      (leave.data as LeaveRow[]).map((r) => ({
        id: r.id,
        employeeId: r.employee_id,
        type: r.leave_type,
        startDate: r.start_date,
        endDate: r.end_date,
        hoursPerDay: Number(r.hours_per_day),
        note: r.note ?? '',
        status: r.status,
      })),
    );
  }
  if (!ledger.error) {
    leaveLedgerStore.set(
      (ledger.data as LedgerRow[]).map((r) => ({
        id: r.id,
        employeeId: r.employee_id,
        type: r.leave_type,
        kind: r.kind,
        hours: Number(r.hours),
        date: r.entry_date,
        note: r.note ?? '',
        createdAt: r.created_at,
        leaveId: r.leave_id,
      })),
    );
  }
  if (!extras.error) {
    payslipExtrasStore.set(
      Object.fromEntries(
        (extras.data as ExtrasRow[]).map((r) => [
          r.payslip_id,
          {
            payslipId: r.payslip_id,
            employeeId: r.employee_id,
            lines: Array.isArray(r.lines) ? r.lines : [],
            movedOrdinary: Number(r.moved_ordinary_hours),
            movedOvertime: Number(r.moved_overtime_hours),
            annualAccrued: Number(r.annual_accrued),
            sickAccrued: Number(r.sick_accrued),
            annualTaken: Number(r.annual_taken),
            sickTaken: Number(r.sick_taken),
            annualBalance: n(r.annual_balance),
            sickBalance: n(r.sick_balance),
          },
        ]),
      ),
    );
  }
}

export function clearLeave() {
  leaveSettingsStore.set({ saved: null, loaded: false });
  leaveOverridesStore.set({});
  leaveRecordsStore.set([]);
  leaveLedgerStore.set([]);
  payslipExtrasStore.set({});
}

const notReady = (message: string) =>
  /does not exist|schema cache/i.test(message) ? 'Leave isn’t switched on yet: the database update (20261210000000_leave.sql) hasn’t been run.' : message;

// ---------------------------------------------------------------------------
// Saving (owner)
// ---------------------------------------------------------------------------

/** Saves Leave & Pay Rates. From now on they're used in payroll. Returns an error message, or null. */
export async function saveLeaveSettings(settings: LeaveSettings): Promise<string | null> {
  const businessId = businessStore.get()?.id;
  if (!businessId) return 'Your business hasn’t loaded yet.';
  const saved = { ...settings, enabled: true };
  const { error } = await supabase.from('leave_settings').upsert({ business_id: businessId, settings: saved, updated_at: new Date().toISOString() });
  if (error) return notReady(error.message);
  leaveSettingsStore.set({ saved, loaded: true });
  return null;
}

/** Saves one employee's overrides (blank = the business setting). */
export async function saveLeaveOverride(employeeId: string, o: EmployeeLeaveOverride): Promise<string | null> {
  const { error } = await supabase.from('employee_leave_settings').upsert({
    employee_id: employeeId,
    annual_rate: o.annualRate,
    sick_rate: o.sickRate,
    saturday_percent: o.saturday,
    sunday_percent: o.sunday,
    public_holiday_percent: o.publicHoliday,
    shift_worker: o.shiftWorker,
    weekly_hours: o.weeklyHours,
    updated_at: new Date().toISOString(),
  });
  if (error) return notReady(error.message);
  leaveOverridesStore.set((all) => ({ ...all, [employeeId]: o }));
  return null;
}

/** Sets an opening balance (replaces any earlier one for that leave type). */
export async function saveOpeningBalance(employeeId: string, type: 'annual' | 'sick', hours: number): Promise<string | null> {
  const old = leaveLedgerStore.get().filter((e) => e.employeeId === employeeId && e.type === type && e.kind === 'opening');
  if (old.length) {
    const { error } = await supabase.from('leave_ledger').delete().in('id', old.map((e) => e.id));
    if (error) return notReady(error.message);
  }
  if (hours !== 0) {
    const { error } = await supabase.from('leave_ledger').insert({
      employee_id: employeeId,
      leave_type: type,
      kind: 'opening',
      hours: Math.round(hours * 100) / 100,
      entry_date: new Date().toISOString().slice(0, 10),
      note: 'Leave built up before NexGain',
    });
    if (error) return notReady(error.message);
  }
  await loadLeave(businessStore.get()?.id).catch(() => {});
  return null;
}

/** Records leave (it's paid in the pay run for those dates and comes off the balance when that's marked paid). */
export async function recordLeave(r: Omit<LeaveRecord, 'id' | 'status'>): Promise<string | null> {
  const { error } = await supabase.from('employee_leave').insert({
    employee_id: r.employeeId,
    leave_type: r.type,
    start_date: r.startDate,
    end_date: r.endDate,
    hours_per_day: r.hoursPerDay,
    note: r.note.trim().slice(0, 300),
  });
  if (error) return notReady(error.message);
  await loadLeave(businessStore.get()?.id).catch(() => {});
  return null;
}

/** Cancels recorded leave that hasn't been paid yet. */
export async function cancelLeave(id: string): Promise<string | null> {
  const { error } = await supabase.from('employee_leave').update({ status: 'cancelled' }).eq('id', id);
  if (error) return notReady(error.message);
  leaveRecordsStore.set((all) => all.map((l) => (l.id === id ? { ...l, status: 'cancelled' } : l)));
  return null;
}

// ---------------------------------------------------------------------------
// Payroll
// ---------------------------------------------------------------------------

/**
 * One employee's weekend / public holiday / leave lines and leave earned for a
 * pay period, from the saved settings and today's data (null = nothing applies,
 * so pay is worked out exactly as before).
 */
export function extrasForPay(
  employee: Employee,
  sessions: Session[],
  period: { start: Date; end: Date },
  weeks: number,
  overtimeRate: number | null,
  now = new Date(),
): PayExtras | null {
  const settings = currentLeaveSettings();
  if (!settings.enabled) return null;
  const business = businessStore.get();
  return computePayExtras({
    employee,
    sessions,
    period,
    dailyLimit: overtimeRulesOf(business).dailyAfterHours,
    overtimeRate,
    weeks,
    settings,
    override: leaveOverridesStore.get()[employee.id] ?? NO_OVERRIDE,
    holidays: holidaysOf(settings, period.start),
    leave: leaveRecordsStore.get().filter((l) => l.employeeId === employee.id),
    roster: shiftsStore.get().filter((s) => s.employeeIds.includes(employee.id)),
    timeZone: business?.timezone ?? null,
    now,
  });
}

/**
 * Saves each payslip's extras right after a pay run is approved. Leave earned
 * and taken goes onto balances when the pay run is marked paid (the database
 * does that, once). Returns an error message, or null.
 */
export async function savePayRunExtras(payRunId: string, items: { payslipId: string; employeeId: string; extras: PayExtras }[]): Promise<string | null> {
  if (items.length === 0) return null;
  const ledger = leaveLedgerStore.get();
  const rows = items.map(({ payslipId, employeeId, extras }) => ({
    payslip_id: payslipId,
    lines: extras.lines,
    moved_ordinary_hours: extras.movedOrdinary,
    moved_overtime_hours: extras.movedOvertime,
    accrual_hours: extras.accrualHours,
    annual_accrued: extras.annualAccrued,
    sick_accrued: extras.sickAccrued,
    annual_taken: extras.annualTaken,
    sick_taken: extras.sickTaken,
    leave_taken: extras.leaveTaken.map((t) => ({ leave_id: t.leaveId, leave_type: t.type, hours: t.hours })),
    // The balances after this pay (shown at the bottom of the payslip).
    annual_balance: Math.round((balanceOf(ledger, employeeId, 'annual') + extras.annualAccrued - extras.annualTaken) * 100) / 100,
    sick_balance: Math.round((balanceOf(ledger, employeeId, 'sick') + extras.sickAccrued - extras.sickTaken) * 100) / 100,
  }));
  const { error } = await supabase.rpc('save_payslip_extras', { p_pay_run_id: payRunId, p_items: rows });
  if (error) return notReady(error.message);
  await loadLeave(businessStore.get()?.id).catch(() => {});
  return null;
}
