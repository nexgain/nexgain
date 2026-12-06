// NexGain Bookings ONLY: commission money.
//   - Each completed booking for a commission worker has its split saved by the
//     database (worker share + shop share, at the % they had then). Tips are
//     100% the worker's.
//   - Owner: "Commission Payouts" shows what's owed to each commission worker
//     for a pay period. Contractors on commission are paid out here (bank
//     payment file + Mark as paid, and the worker is told). Employees on
//     commission are paid through payroll and super.
import { businessStore } from '@/data/business';
import { employeeFullName, employeesStore } from '@/data/employees';
import { createStore } from '@/data/store';
import {
  bankFieldSetFor,
  buildPaymentFile,
  getPayrollFileFormat,
  payeeBankFromSaved,
  PaymentFileError,
  paymentFileName,
  validatePayer,
  type SavedBankRow,
} from '@/lib/payment-files';
import { loadPayrollBank, todayKey } from '@/data/pay-runs';
import { shareTextFile } from '@/lib/share-file';
import { supabase } from '@/lib/supabase';
import { zonedParts } from '@/systems/bookings/data/booking-time';
import { bookingsStore, type Booking } from '@/systems/bookings/data/bookings';

const round = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------------------
// Earnings from bookings
// ---------------------------------------------------------------------------

export type EarningsSummary = {
  bookings: Booking[];
  /** Their share of the services (commission %, or everything for chair renters). */
  share: number;
  tips: number;
  /** share + tips */
  total: number;
  /** What clients paid for these services. */
  sales: number;
  shopShare: number;
};

/** Completed bookings with a saved split for this booking-staff person, in [start, end] (business-local dates). */
export function earningsFor(bookings: Booking[], staffId: string | null | undefined, range: { start: string; end: string }, timeZone: string, opts: { unpaidOnly?: boolean } = {}): EarningsSummary {
  const list = bookings.filter((b) => {
    if (b.staffId !== staffId || b.status !== 'completed' || b.workerShare == null) return false;
    if (opts.unpaidOnly && b.commissionPayoutId) return false;
    const day = zonedParts(b.startsAt, timeZone).date;
    return day >= range.start && day <= range.end;
  });
  const share = round(list.reduce((t, b) => t + (b.workerShare ?? 0), 0));
  const tips = round(list.reduce((t, b) => t + (b.tip ?? 0), 0));
  return {
    bookings: list.sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
    share,
    tips,
    total: round(share + tips),
    sales: round(list.reduce((t, b) => t + (b.price ?? 0), 0)),
    shopShare: round(list.reduce((t, b) => t + (b.shopShare ?? 0), 0)),
  };
}

/** The Monday-to-Sunday week a date is in ("YYYY-MM-DD"). */
export function weekOf(dateKey: string) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  const key = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  const end = new Date(date);
  end.setDate(end.getDate() + 6);
  return { start: key(date), end: key(end) };
}

export const monthOf = (dateKey: string) => {
  const [y, m] = dateKey.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  return { start: `${y}-${String(m).padStart(2, '0')}-01`, end: `${y}-${String(m).padStart(2, '0')}-${String(last).padStart(2, '0')}` };
};

// ---------------------------------------------------------------------------
// Tips
// ---------------------------------------------------------------------------

/** Saves the tip on a completed booking (owner: any booking; staff: their own). Tips go 100% to the worker. */
export async function setBookingTip(bookingId: string, tip: number, asStaff: boolean): Promise<string | null> {
  if (!Number.isFinite(tip) || tip < 0) return 'Check the tip amount.';
  const value = round(tip);
  const { error } = asStaff
    ? await supabase.rpc('booking_staff_set_tip', { p_booking: bookingId, p_tip: value })
    : await supabase.from('bookings').update({ tip: value, updated_at: new Date().toISOString() }).eq('id', bookingId);
  if (error) {
    console.warn('Could not save tip:', error.message);
    if (/paid out/i.test(error.message)) return 'This booking has already been paid out, so the tip can’t change.';
    if (/could not find|does not exist|schema cache|column/i.test(error.message)) return 'Tips aren’t switched on yet (the database update hasn’t been run).';
    return 'Couldn’t save the tip. Please try again.';
  }
  bookingsStore.set((list) => list.map((b) => (b.id === bookingId ? { ...b, tip: value } : b)));
  return null;
}

// ---------------------------------------------------------------------------
// Payouts (contractors on commission)
// ---------------------------------------------------------------------------

export type CommissionPayout = {
  id: string;
  employeeId: string;
  payoutNumber: number;
  periodStart: string;
  periodEnd: string;
  commissionTotal: number;
  tipsTotal: number;
  total: number;
  bookingCount: number;
  status: 'approved' | 'paid';
  fileDownloadedAt: string | null;
  paidAt: string | null;
  createdAt: string;
};

type PayoutRow = {
  id: string; employee_id: string; payout_number: number | null; period_start: string; period_end: string;
  commission_total: number | string; tips_total: number | string; total: number | string; booking_count: number;
  status: 'approved' | 'paid'; file_downloaded_at: string | null; paid_at: string | null; created_at: string;
};

const payoutFrom = (r: PayoutRow): CommissionPayout => ({
  id: r.id,
  employeeId: r.employee_id,
  payoutNumber: r.payout_number ?? 0,
  periodStart: r.period_start,
  periodEnd: r.period_end,
  commissionTotal: Number(r.commission_total),
  tipsTotal: Number(r.tips_total),
  total: Number(r.total),
  bookingCount: r.booking_count,
  status: r.status,
  fileDownloadedAt: r.file_downloaded_at,
  paidAt: r.paid_at,
  createdAt: r.created_at,
});

export const payoutsStore = createStore<{ loaded: boolean; list: CommissionPayout[] }>({ loaded: false, list: [] });
export const usePayouts = () => payoutsStore.use();

export async function loadPayouts() {
  const { data, error } = await supabase.from('commission_payouts').select('*').order('created_at', { ascending: false }).limit(500);
  if (error) {
    payoutsStore.set({ loaded: true, list: [] });
    return;
  }
  payoutsStore.set({ loaded: true, list: ((data ?? []) as PayoutRow[]).map(payoutFrom) });
}

const replace = (row: PayoutRow) => {
  const po = payoutFrom(row);
  payoutsStore.set((s) => ({ ...s, list: [po, ...s.list.filter((x) => x.id !== po.id)].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) }));
  return po;
};

const payoutError = (m: string) =>
  /no completed bookings/i.test(m)
    ? 'There are no completed bookings to pay out in that period.'
    : /payroll/i.test(m)
      ? 'Employees on commission are paid through payroll, not here.'
      : /could not find|does not exist|schema cache/i.test(m)
        ? 'Commission payouts aren’t switched on yet (the database update hasn’t been run).'
        : 'Couldn’t do that. Please try again.';

/** Approves a payout for a contractor on commission: their unpaid completed bookings in the period. */
export async function createPayout(employeeId: string, range: { start: string; end: string }): Promise<{ payout: CommissionPayout | null; error: string | null }> {
  const { data, error } = await supabase.rpc('create_commission_payout', { p_employee: employeeId, p_start: range.start, p_end: range.end });
  if (error) return { payout: null, error: payoutError(error.message) };
  const po = replace(data as PayoutRow);
  // The bookings now point at the payout.
  bookingsStore.set((list) => list);
  return { payout: po, error: null };
}

export async function markPayoutPaid(id: string): Promise<string | null> {
  const { data, error } = await supabase.rpc('mark_commission_payout_paid', { p_payout: id });
  if (error) return payoutError(error.message);
  replace(data as PayoutRow);
  return null;
}

export type PayoutFileResult =
  | { ok: true; fileName: string }
  | { ok: false; reason: 'setup' }
  | { ok: false; reason: 'bank'; message: string }
  | { ok: false; reason: 'error'; message: string };

/** The bank payment file for a payout (the same file formats as payroll). */
export async function downloadPayoutFile(po: CommissionPayout): Promise<PayoutFileResult> {
  const business = businessStore.get();
  const country = business?.country ?? null;
  try {
    const payer = await loadPayrollBank();
    const format = getPayrollFileFormat(business, payer.bankName);
    if (!format.ok) return format.reason === 'needs-bank' ? { ok: false, reason: 'setup' } : { ok: false, reason: 'error', message: format.message };
    if (Object.keys(validatePayer(format.type, payer)).length > 0) return { ok: false, reason: 'setup' };

    const { data, error } = await supabase.rpc('commission_payout_bank_details', { p_payout: po.id });
    if (error) return { ok: false, reason: 'error', message: 'Couldn’t get the bank details. Please try again.' };
    const saved = ((data ?? []) as (SavedBankRow & { employee_id: string })[])[0] ?? null;
    const employee = employeesStore.get().find((e) => e.id === po.employeeId);
    const name = employee ? employeeFullName(employee) : 'Former worker';
    const bank = payeeBankFromSaved(bankFieldSetFor(country), saved);
    if (bank.problem !== null) return { ok: false, reason: 'bank', message: `${name} needs to add or fix their bank details in their NexGain profile: ${bank.problem}` };
    const amountCents = Math.round(po.total * 100);
    if (amountCents <= 0) return { ok: false, reason: 'error', message: 'There’s nothing to pay in this payout.' };

    const payDate = todayKey();
    const file = buildPaymentFile(
      format.type,
      {
        payrollNumber: po.payoutNumber,
        payDate,
        createdAt: new Date(),
        businessName: business?.businessName ?? '',
        lines: [{ employeeId: po.employeeId, employeeName: name, amountCents, bank: bank.bank }],
      },
      payer,
    );
    const fileName = paymentFileName(format.code, po.payoutNumber, payDate, file.extension).replace(/^/, 'commission-');
    await shareTextFile(file.content, fileName, file.mimeType);
    const { data: updated } = await supabase.rpc('record_commission_payout_file', { p_payout: po.id });
    if (updated) replace(updated as PayoutRow);
    return { ok: true, fileName };
  } catch (e) {
    return { ok: false, reason: 'error', message: e instanceof PaymentFileError ? e.message : 'The file couldn’t be made. Check your internet connection and try again.' };
  }
}

// ---------------------------------------------------------------------------
// The commission split and the weekly "who owes who"
// ---------------------------------------------------------------------------

/** A worker's split: their own % if the owner set one, otherwise the business default (null = neither set). */
export function workerPercentFor(own: number | null | undefined, defaultPercent: number | null | undefined) {
  return own ?? defaultPercent ?? null;
}

/** "70% to you, 30% to the shop" / "70% to Jake, 30% to the shop". */
export function splitText(workerPercent: number, who = 'you') {
  const shop = Math.round((100 - workerPercent) * 100) / 100;
  return `${workerPercent}% to ${who}, ${shop}% to the shop`;
}

/** The week commission is worked out on: 7 days starting on payroll's start day (Monday unless the owner chose another). */
export function commissionWeekOf(dateKey: string, startDay = 1) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() - ((date.getDay() - startDay + 7) % 7));
  const key = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  const end = new Date(date);
  end.setDate(end.getDate() + 6);
  return { start: key(date), end: key(end) };
}

export type CommissionWeek = EarningsSummary & {
  /** Deposits the shop collected on these bookings (when the worker collects, these count towards what they owe). */
  depositsToShop: number;
  /** Who owes who at the end of the week, and how much (never negative). */
  owes: { from: 'shop' | 'worker'; amount: number };
};

/**
 * A commission worker's week. Only completed bookings count (cancelled and
 * no-show bookings don't; any fee or deposit the shop keeps is the shop's).
 *   The shop collects:   the shop owes the worker their share + tips.
 *   The worker collects: the worker owes the shop its share, less any
 *                        deposits the shop already took on those bookings.
 */
export function commissionWeek(bookings: Booking[], staffId: string | null | undefined, range: { start: string; end: string }, timeZone: string, collector: 'shop' | 'worker'): CommissionWeek {
  const e = earningsFor(bookings, staffId, range, timeZone);
  const depositsToShop = round(e.bookings.reduce((t, b) => t + (b.paymentStatus === 'paid' ? b.depositAmount - (b.depositRefunded ?? 0) : 0), 0));
  let owes: CommissionWeek['owes'];
  if (collector === 'shop') owes = { from: 'shop', amount: e.total };
  else {
    const net = round(e.shopShare - depositsToShop);
    owes = net >= 0 ? { from: 'worker', amount: net } : { from: 'shop', amount: round(-net) };
  }
  return { ...e, depositsToShop, owes };
}

// ---------------------------------------------------------------------------
// Settled weeks (ABN commission workers)
// ---------------------------------------------------------------------------

export type Settlement = { id: string; employeeId: string; weekStart: string; weekEnd: string; direction: 'shop_paid_worker' | 'worker_paid_shop'; amount: number; settledAt: string };
type SettlementRow = { id: string; employee_id: string; week_start: string; week_end: string; direction: Settlement['direction']; amount: number | string; settled_at: string };
const settlementFrom = (r: SettlementRow): Settlement => ({ id: r.id, employeeId: r.employee_id, weekStart: r.week_start, weekEnd: r.week_end, direction: r.direction, amount: Number(r.amount), settledAt: r.settled_at });

export const settlementsStore = createStore<Settlement[]>([]);
export const useSettlements = () => settlementsStore.use();

/** Owner: everyone's; worker: their own (row level security decides). */
export async function loadSettlements() {
  const { data, error } = await supabase.from('commission_settlements').select('*').order('week_start', { ascending: false }).limit(500);
  if (!error) settlementsStore.set(((data ?? []) as SettlementRow[]).map(settlementFrom));
}

export async function markWeekSettled(employeeId: string, businessId: string, week: { start: string; end: string }, owes: CommissionWeek['owes']): Promise<string | null> {
  const { data, error } = await supabase
    .from('commission_settlements')
    .insert({ employee_id: employeeId, business_id: businessId, week_start: week.start, week_end: week.end, direction: owes.from === 'shop' ? 'shop_paid_worker' : 'worker_paid_shop', amount: owes.amount })
    .select('*')
    .single<SettlementRow>();
  if (error) return /duplicate/i.test(error.message) ? 'This week is already settled.' : /could not find|does not exist|schema cache/i.test(error.message) ? 'Settling isn’t switched on yet (the database update hasn’t been run).' : 'Couldn’t save. Please try again.';
  settlementsStore.set((list) => [settlementFrom(data), ...list]);
  return null;
}

export async function undoSettled(id: string): Promise<string | null> {
  const { error } = await supabase.from('commission_settlements').delete().eq('id', id);
  if (error) return 'Couldn’t undo. Please try again.';
  settlementsStore.set((list) => list.filter((s) => s.id !== id));
  return null;
}
