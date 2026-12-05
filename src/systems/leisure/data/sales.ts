// NexGain Entertainment & Leisure: recording sales, and the numbers on the Home
// and Sales tabs (income by sales type, guests, spend per guest, card vs cash,
// busiest times, wages vs income).
//
// Sales live in the same tables as NexGain Hospitality's (see
// src/systems/hospitality/data/menu.ts): a leisure sale is one menu_sales row
// with one line per SALES TYPE (the venue's sales types are its
// menu_categories). Each line keeps the sales type's name, so renaming or
// deleting a sales type later never changes old sales. Guests and card / cash
// are saved on the sale (columns added by 20261209000000_leisure.sql).
//
// Everything below the "Numbers" line is pure (no database) and tested in
// __tests__/leisure-sales.test.ts.
import { businessStore } from '@/data/business';
import type { Employee } from '@/data/employees';
import type { RosterShift } from '@/data/shifts';
import { toMinutes } from '@/data/time';
import { supabase } from '@/lib/supabase';
import { SALE_SELECT, saleFromRow, salesStore, type Sale, type SalePayment, type SaleRow, type SaleSource } from '@/systems/hospitality/data/menu';
import { addDays, dateKey, salesIn, startOfDay } from '@/systems/hospitality/data/sales-stats';

export { addDays, dateKey, salesIn, startOfDay };

const round = (n: number) => Math.round(n * 100) / 100;

export const PAYMENT_LABEL: Record<SalePayment, string> = { card: 'Card', cash: 'Cash', mixed: 'Card & cash', other: 'Other' };

/** One sales type and its amount, as typed on Record sale or End of day. */
export type TypeAmount = { type: string; amount: number };

export type RecordOptions = {
  soldAt?: Date;
  source?: SaleSource;
  note?: string;
  guests?: number | null;
  payment?: SalePayment | null;
};

/** The amounts to save: only real, positive amounts. Throws with a plain message when there's nothing to save. */
export function cleanAmounts(amounts: TypeAmount[]) {
  const lines = amounts.filter((a) => a.type.trim() && Number.isFinite(a.amount) && a.amount > 0).map((a) => ({ type: a.type.trim().slice(0, 100), amount: round(a.amount) }));
  if (lines.length === 0) throw new Error('Type an amount for at least one sales type.');
  const big = lines.find((l) => l.amount > 1_000_000);
  if (big) throw new Error(`Check the amount for ${big.type}.`);
  return lines;
}

/**
 * Saves a sale (or a whole day's totals) split by sales type. Returns the saved
 * sale. Guests and card / cash are optional. Throws with a plain message.
 */
export async function recordLeisureSale(amounts: TypeAmount[], options: RecordOptions = {}): Promise<Sale> {
  const lines = cleanAmounts(amounts);
  const businessId = businessStore.get()?.id;
  if (!businessId) throw new Error('Your business hasn’t loaded yet. Please try again.');
  const guests = options.guests === null || options.guests === undefined || !Number.isFinite(options.guests) ? null : Math.max(0, Math.round(options.guests));
  const base = {
    business_id: businessId,
    sold_at: (options.soldAt ?? new Date()).toISOString(),
    source: options.source ?? 'sale',
    note: (options.note ?? '').trim().slice(0, 500),
  };
  const extra = { ...(guests !== null ? { guests } : {}), ...(options.payment ? { payment_method: options.payment } : {}) };
  let inserted = await supabase.from('menu_sales').insert({ ...base, ...extra }).select('id').single();
  // Before the leisure database update is run there are no guests / payment columns: save the sale anyway.
  if (inserted.error && Object.keys(extra).length > 0 && /guests|payment_method|schema cache|column/i.test(inserted.error.message)) {
    console.warn('Guests and card / cash weren’t saved: run supabase/migrations/20261209000000_leisure.sql.');
    inserted = await supabase.from('menu_sales').insert(base).select('id').single();
  }
  if (inserted.error) throw inserted.error;
  const saleId = (inserted.data as { id: string }).id;
  const { error: itemsError } = await supabase.from('menu_sale_items').insert(
    lines.map((l) => ({
      sale_id: saleId,
      business_id: businessId,
      menu_item_id: null,
      item_name: l.type,
      category_name: l.type,
      quantity: 1,
      unit_price: l.amount,
      unit_cost: null,
    })),
  );
  if (itemsError) {
    // Don't leave an empty sale behind.
    await supabase.from('menu_sales').delete().eq('id', saleId);
    throw itemsError;
  }
  const { data, error } = await supabase.from('menu_sales').select(SALE_SELECT).eq('id', saleId).single();
  if (error) throw error;
  const fresh = saleFromRow(data as unknown as SaleRow);
  salesStore.set((all) => [fresh, ...all].sort((a, b) => b.soldAt.localeCompare(a.soldAt)));
  return fresh;
}

// ---------------------------------------------------------------------------
// Numbers (pure)
// ---------------------------------------------------------------------------

export type RangeId = 'today' | 'week' | 'month' | 'year';
export const RANGE_LABELS: Record<RangeId, string> = { today: 'Today', week: 'Week', month: 'Month', year: 'Year' };

export type Range = { id: RangeId; label: string; start: Date; end: Date; previous: { start: Date; end: Date }; previousLabel: string };

/** Today / this week (Monday first) / this month / this year, each with the period before it to compare. */
export function rangeFor(id: RangeId, now = new Date()): Range {
  const today = startOfDay(now);
  if (id === 'today') {
    return { id, label: 'Today', start: today, end: addDays(today, 1), previous: { start: addDays(today, -7), end: addDays(today, -6) }, previousLabel: 'same day last week' };
  }
  if (id === 'week') {
    const monday = addDays(today, -((today.getDay() + 6) % 7));
    return { id, label: 'This week', start: monday, end: addDays(monday, 7), previous: { start: addDays(monday, -7), end: monday }, previousLabel: 'last week' };
  }
  if (id === 'month') {
    const start = new Date(today.getFullYear(), today.getMonth(), 1);
    return {
      id,
      label: 'This month',
      start,
      end: new Date(today.getFullYear(), today.getMonth() + 1, 1),
      previous: { start: new Date(today.getFullYear(), today.getMonth() - 1, 1), end: start },
      previousLabel: 'last month',
    };
  }
  const start = new Date(today.getFullYear(), 0, 1);
  return { id, label: 'This year', start, end: new Date(today.getFullYear() + 1, 0, 1), previous: { start: new Date(today.getFullYear() - 1, 0, 1), end: start }, previousLabel: 'last year' };
}

/** "+12%" against the period before (null when there's nothing to compare). */
export function changeText(now: number, before: number) {
  if (before <= 0) return null;
  const pct = Math.round(((now - before) / before) * 100);
  return `${pct >= 0 ? '+' : ''}${pct}%`;
}

export const incomeOf = (sales: Sale[]) => round(sales.reduce((s, x) => s + x.total, 0));

/** Guests recorded on these sales, and how much income came with a guest count (for spend per guest). */
export function guestsOf(sales: Sale[]) {
  let guests = 0;
  let incomeWithGuests = 0;
  for (const s of sales) {
    if (s.guests === null || s.guests === undefined) continue;
    guests += s.guests;
    incomeWithGuests += s.total;
  }
  return { guests, spendPerGuest: guests > 0 ? round(incomeWithGuests / guests) : null };
}

/** Card vs cash (sales where it wasn't recorded are "not recorded"). */
export function paymentSplit(sales: Sale[]) {
  const out = { card: 0, cash: 0, other: 0, unknown: 0 };
  for (const s of sales) {
    if (s.payment === 'card') out.card += s.total;
    else if (s.payment === 'cash') out.cash += s.total;
    else if (s.payment === 'mixed' || s.payment === 'other') out.other += s.total;
    else out.unknown += s.total;
  }
  return { card: round(out.card), cash: round(out.cash), other: round(out.other), unknown: round(out.unknown) };
}

export type TypeRow = {
  name: string;
  amount: number;
  /** % of income (0–100, whole number). */
  share: number;
  /** How many sales included it. */
  count: number;
  /** Guests on the sales that included it. */
  guests: number;
  /** The hour most of it sold (null when it was only entered as end-of-day totals). */
  busiestHour: number | null;
};

/**
 * Income by sales type, biggest first. Every sales type the venue has is listed
 * (0 when nothing sold), plus any old ones that still have sales. Paid party /
 * group invoices are their own row.
 */
export function incomeByType(sales: Sale[], typeNames: string[], invoiceIncome = 0): TypeRow[] {
  const rows = new Map<string, { amount: number; count: number; guests: number; hours: number[] }>();
  const keyOf = (name: string) => name.trim().toLowerCase();
  const labelOf = new Map<string, string>();
  for (const name of typeNames) {
    rows.set(keyOf(name), { amount: 0, count: 0, guests: 0, hours: Array(24).fill(0) });
    labelOf.set(keyOf(name), name);
  }
  for (const s of sales) {
    const seen = new Set<string>();
    const hour = s.source === 'day' ? null : new Date(s.soldAt).getHours();
    for (const l of s.lines) {
      const name = l.category || l.name;
      const k = keyOf(name);
      if (!rows.has(k)) {
        rows.set(k, { amount: 0, count: 0, guests: 0, hours: Array(24).fill(0) });
        labelOf.set(k, name);
      }
      const r = rows.get(k)!;
      const amount = l.quantity * l.unitPrice;
      r.amount += amount;
      if (hour !== null) r.hours[hour] += amount;
      if (!seen.has(k)) {
        r.count += 1;
        r.guests += s.guests ?? 0;
        seen.add(k);
      }
    }
  }
  const list = [...rows.entries()].map(([k, r]) => ({ name: labelOf.get(k)!, amount: round(r.amount), count: r.count, guests: r.guests, hours: r.hours }));
  if (invoiceIncome > 0) list.push({ name: 'Party & group invoices', amount: round(invoiceIncome), count: 0, guests: 0, hours: Array(24).fill(0) });
  const total = list.reduce((s, r) => s + r.amount, 0);
  return list
    .map((r) => {
      const peak = r.hours.reduce((best, v, h) => (v > (best === null ? 0 : r.hours[best]) ? h : best), null as number | null);
      return { name: r.name, amount: r.amount, share: total > 0 ? Math.round((r.amount / total) * 100) : 0, count: r.count, guests: r.guests, busiestHour: peak };
    })
    .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
}

/** "7 pm", "12 pm". */
export function hourLabel(hour: number) {
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h} ${hour < 12 ? 'am' : 'pm'}`;
}

/** A short line under a sales type: "12 sales · avg $34 · busiest 7 pm", or "3 parties" for party types. */
export function typeDetail(row: TypeRow) {
  if (row.name === 'Party & group invoices') return 'Paid invoices for parties, groups and corporate packages';
  if (row.amount === 0) return 'Nothing yet in this period';
  const party = /part(y|ies)|group|corporate|function|event|team building/i.test(row.name);
  const parts = [
    party ? `${row.count} ${row.count === 1 ? 'booking' : 'bookings'}` : `${row.count} ${row.count === 1 ? 'sale' : 'sales'}`,
    row.count > 0 ? `avg ${formatShortMoney(row.amount / row.count)}` : null,
    row.guests > 0 ? `${row.guests} guests` : null,
    row.busiestHour !== null ? `busiest ${hourLabel(row.busiestHour)}` : null,
  ];
  return parts.filter(Boolean).join(' · ');
}

const formatShortMoney = (n: number) => `$${Math.round(n).toLocaleString('en-AU')}`;

/** Income by hour of the day (0–23). End-of-day totals have no time, so they're left out. */
export function incomeByHour(sales: Sale[]) {
  const hours: number[] = Array(24).fill(0);
  for (const s of sales) if (s.source !== 'day') hours[new Date(s.soldAt).getHours()] += s.total;
  return hours.map(round);
}

/** The busiest hour (null when no timed sales). */
export function peakHour(hours: number[]) {
  let best: number | null = null;
  hours.forEach((v, h) => {
    if (v > 0 && (best === null || v > hours[best])) best = h;
  });
  return best;
}

/** How many staff are rostered on at that hour of that day. */
export function staffOnAt(shifts: Pick<RosterShift, 'date' | 'start' | 'end' | 'employeeIds'>[], day: string, hour: number) {
  const at = hour * 60 + 30;
  const people = new Set<string>();
  for (const s of shifts) {
    if (s.date !== day) continue;
    if (toMinutes(s.start) <= at && toMinutes(s.end) > at) s.employeeIds.forEach((id) => people.add(id));
  }
  return people.size;
}

/**
 * Estimated wages for some shifts: each hour at the person's hourly rate, and
 * a week of salary for each salaried person rostered. Contractors are left out
 * (they invoice). Staff with no rate are counted in `unknownRate`.
 */
export function rosterCost(shifts: Pick<RosterShift, 'start' | 'end' | 'employeeIds'>[], employees: Pick<Employee, 'id' | 'payRate' | 'payType' | 'employmentType'>[]) {
  let hours = 0;
  let cost = 0;
  const salaried = new Set<string>();
  const unknownRate = new Set<string>();
  for (const s of shifts) {
    const h = Math.max(0, toMinutes(s.end) - toMinutes(s.start)) / 60;
    for (const id of s.employeeIds) {
      hours += h;
      const e = employees.find((x) => x.id === id);
      if (!e || e.employmentType === 'Contractor') continue;
      if (e.payRate === null) unknownRate.add(id);
      else if (e.payType === 'salary') salaried.add(id);
      else cost += h * e.payRate;
    }
  }
  for (const id of salaried) cost += (employees.find((x) => x.id === id)?.payRate ?? 0) / 52;
  return { hours: Math.round(hours * 10) / 10, cost: round(cost), unknownRate: unknownRate.size };
}

/** The average weekly income of the last four full weeks (what a week usually brings in). */
export function expectedWeeklyIncome(sales: Sale[], now = new Date()) {
  const today = startOfDay(now);
  const monday = addDays(today, -((today.getDay() + 6) % 7));
  const start = addDays(monday, -28);
  const weeks = salesIn(sales, start, monday);
  return weeks.length === 0 ? null : round(incomeOf(weeks) / 4);
}

/** Wages as a % of income (null with no income). */
export const wagesShare = (wages: number, income: number) => (income > 0 ? Math.round((wages / income) * 100) : null);
