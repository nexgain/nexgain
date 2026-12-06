// NexGain Bookings ONLY: how each worker is paid.
//
//   Wages (Full-time / Part-time / Casual / Salary)  rostered, payroll + super (as before)
//   Contractor                                       invoices (as before)
//   Commission     keeps a % of each service. The owner picks:
//                    "employee"   -> payroll + super, paid their commission share
//                    "contractor" -> NOT in payroll or super; paid out by bank file
//   Chair renter   pays the shop rent, keeps everything, sets their own hours
//
// The worker type is employees.employment_type; the settings are in
// worker_pay_arrangements (only the owner can change them; the worker can see
// their own). The split on each booking is worked out by the database when the
// booking is marked complete (see 20261217000000_booking_pay_arrangements.sql).
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';

import { functionError } from '@/data/connected-accounts';
import { createStore } from '@/data/store';
import type { Employee } from '@/data/employees';
import { supabase } from '@/lib/supabase';
import { bookingSettingsStore, bookingStaffStore, settingsFromRow, type StaffDay } from '@/systems/bookings/data/bookings';

export type RentPeriod = 'daily' | 'weekly' | 'monthly';
export type CommissionKind = 'employee' | 'contractor';
export type AvailabilityMode = 'rostered' | 'own_hours';

export type PayArrangement = {
  employeeId: string;
  commissionPercent: number | null;
  commissionKind: CommissionKind | null;
  /** Employee on commission: F / P / C (for Single Touch Payroll). */
  commissionBasis: 'F' | 'P' | 'C' | null;
  rentAmount: number | null;
  rentPeriod: RentPeriod | null;
  rentStartDate: string | null;
  availabilityMode: AvailabilityMode;
  /** Chair renters: their own Stripe account for booking deposits (set by the server only). */
  stripeConnected: boolean;
  stripeChargesEnabled: boolean;
};

type Row = {
  employee_id: string;
  commission_percent: number | string | null;
  commission_kind: CommissionKind | null;
  commission_basis: 'F' | 'P' | 'C' | null;
  rent_amount: number | string | null;
  rent_period: RentPeriod | null;
  rent_start_date: string | null;
  availability_mode: AvailabilityMode;
  stripe_account_id?: string | null;
  stripe_charges_enabled?: boolean | null;
};

const num = (v: number | string | null) => (v === null || v === undefined ? null : Number(v));
const fromRow = (r: Row): PayArrangement => ({
  employeeId: r.employee_id,
  commissionPercent: num(r.commission_percent),
  commissionKind: r.commission_kind,
  commissionBasis: r.commission_basis,
  rentAmount: num(r.rent_amount),
  rentPeriod: r.rent_period,
  rentStartDate: r.rent_start_date,
  availabilityMode: r.availability_mode,
  stripeConnected: !!r.stripe_account_id,
  stripeChargesEnabled: !!r.stripe_charges_enabled,
});

export const RENT_PERIOD_LABEL: Record<RentPeriod, string> = { daily: 'per day', weekly: 'per week', monthly: 'per month' };

export const payArrangementsStore = createStore<{ loaded: boolean; notReady: boolean; list: PayArrangement[] }>({ loaded: false, notReady: false, list: [] });
export const usePayArrangements = () => payArrangementsStore.use();

const notReadyError = (m: string) => /could not find|does not exist|schema cache/i.test(m);

/** Owner: everyone's; worker: their own (row level security decides). */
export async function loadPayArrangements() {
  const { data, error } = await supabase.from('worker_pay_arrangements').select('*');
  if (error) {
    payArrangementsStore.set({ loaded: true, notReady: notReadyError(error.message), list: [] });
    if (!notReadyError(error.message)) console.warn('Could not load pay arrangements:', error.message);
    return;
  }
  payArrangementsStore.set({ loaded: true, notReady: false, list: ((data ?? []) as Row[]).map(fromRow) });
}

export function arrangementOf(employeeId: string | null | undefined, list = payArrangementsStore.get().list) {
  return list.find((a) => a.employeeId === employeeId) ?? null;
}

export async function savePayArrangement(employeeId: string, changes: Partial<Omit<PayArrangement, 'employeeId' | 'stripeConnected' | 'stripeChargesEnabled'>>): Promise<string | null> {
  const cols: Record<string, unknown> = { employee_id: employeeId };
  if (changes.commissionPercent !== undefined) cols.commission_percent = changes.commissionPercent;
  if (changes.commissionKind !== undefined) cols.commission_kind = changes.commissionKind;
  if (changes.commissionBasis !== undefined) cols.commission_basis = changes.commissionBasis;
  if (changes.rentAmount !== undefined) cols.rent_amount = changes.rentAmount;
  if (changes.rentPeriod !== undefined) cols.rent_period = changes.rentPeriod;
  if (changes.rentStartDate !== undefined) cols.rent_start_date = changes.rentStartDate;
  if (changes.availabilityMode !== undefined) cols.availability_mode = changes.availabilityMode;
  const { data, error } = await supabase.from('worker_pay_arrangements').upsert(cols, { onConflict: 'employee_id' }).select('*').single<Row>();
  if (error) {
    console.warn('Could not save pay arrangement:', error.message);
    return notReadyError(error.message) ? 'Pay arrangements aren’t switched on yet (the database update hasn’t been run).' : 'Couldn’t save. Please try again.';
  }
  const saved = fromRow(data);
  payArrangementsStore.set((s) => ({ ...s, list: [saved, ...s.list.filter((a) => a.employeeId !== employeeId)] }));
  return null;
}

// ---------------------------------------------------------------------------
// Who's who (used by payroll, super, STP, availability and the worker's pages)
// ---------------------------------------------------------------------------

export const isCommission = (e: Pick<Employee, 'employmentType'> | null | undefined) => e?.employmentType === 'Commission';
export const isChairRenter = (e: Pick<Employee, 'employmentType'> | null | undefined) => e?.employmentType === 'Chair renter';

/** Who the ABN rules look at: the worker type and their "working under an ABN?" answer. */
type Worker = Pick<Employee, 'employmentType'> & { id?: string; hasAbn?: boolean | null };

/** Chair renter or commission worker whose ABN answer is still missing (workers from before the question existed). */
export const abnUnconfirmed = (e: Worker | null | undefined) => (isCommission(e) || isChairRenter(e)) && (e?.hasAbn ?? null) === null;

/** Commission worker on their own ABN: paid out from Commission Payouts, not payroll. */
export function isContractorOnCommission(e: Worker | null | undefined, _list?: PayArrangement[]) {
  return isCommission(e) && e?.hasAbn === true;
}

/** Commission worker who isn't on an ABN: an employee (payroll + super, paid their commission). */
export function isEmployeeOnCommission(e: Worker | null | undefined, _list?: PayArrangement[]) {
  return isCommission(e) && e?.hasAbn === false;
}

/**
 * Left out of the Employees page, payroll, super, Single Touch Payroll and
 * payslips (they show on "Chair Renters & Commission" instead): chair renters,
 * commission workers on an ABN, and commission workers whose ABN answer hasn't
 * been confirmed yet (until the owner answers).
 */
export function isOffPayrollWorker(e: Worker | null | undefined, _list?: PayArrangement[]) {
  return isChairRenter(e) || (isCommission(e) && e?.hasAbn !== false);
}

/** Sets their own hours (the owner doesn't roster them): chair renters, and commission workers switched to "Sets own hours". */
export function setsOwnHours(e: Worker | null | undefined, list = payArrangementsStore.get().list) {
  if (isChairRenter(e)) return true;
  return isCommission(e) && arrangementOf(e?.id, list)?.availabilityMode === 'own_hours';
}

/** Gets "My earnings" instead of payslips: chair renters and contractors on commission. */
export const getsEarningsPage = isOffPayrollWorker;

// ---------------------------------------------------------------------------
// Workers who set their own hours (chair renters, commission "Sets own hours")
// ---------------------------------------------------------------------------

/** Saves the signed-in worker's weekly hours (7 days, Monday first). Customers can book them in these straight away. */
export async function saveMyOwnHours(staffId: string, hours: StaffDay[]): Promise<string | null> {
  const { error } = await supabase.rpc('booking_set_own_hours', { p_hours: hours });
  if (error) {
    console.warn('Could not save hours:', error.message);
    return /could not find|does not exist|schema cache/i.test(error.message)
      ? 'This isn’t switched on yet (the database update hasn’t been run).'
      : /roster/i.test(error.message)
        ? 'Your hours are set by your manager’s roster.'
        : /start time/i.test(error.message)
          ? 'Each working day needs a start time before its end time.'
          : 'Couldn’t save. Please try again.';
  }
  bookingStaffStore.set((list) => list.map((s) => (s.id === staffId ? { ...s, hours } : s)));
  return null;
}

// ---------------------------------------------------------------------------
// Chair renters: their own Stripe account (booking deposits go to them)
// ---------------------------------------------------------------------------

/** Opens Stripe's own sign-up pages; then asks Stripe where it's up to. Returns an error message, or null. */
export async function connectMyStripe(): Promise<string | null> {
  const redirect = Linking.createURL('oauth-return');
  const { data, error } = await supabase.functions.invoke<{ url: string }>('renter-stripe-connect', { body: { action: 'start', redirect } });
  if (error || !data?.url) return (await functionError(error, 'Couldn’t open Stripe. Please try again.')).message;
  await WebBrowser.openAuthSessionAsync(data.url, redirect);
  await refreshMyStripe();
  return null;
}

export async function refreshMyStripe() {
  await supabase.functions.invoke('renter-stripe-connect', { body: { action: 'status' } }).catch(() => null);
  await loadPayArrangements();
}

/**
 * Commission workers: reloads their split and the shop's settings (default
 * split, who collects payments), so a change the owner made shows straight
 * away when they open My Earnings.
 */
export async function refreshMySplit() {
  await loadPayArrangements();
  const { data } = await supabase.from('booking_settings').select('*').maybeSingle();
  if (data) bookingSettingsStore.set(settingsFromRow(data as Parameters<typeof settingsFromRow>[0]));
}
