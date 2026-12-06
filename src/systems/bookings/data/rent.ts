// NexGain Bookings ONLY: chair rent. The database makes each rent charge from
// the renter's rent and how often (see 20261217000000_booking_pay_arrangements.sql)
// and reminds the renter before it's due.
//   Owner: "Rent due" (dashboard tile + Chair Rent page), Mark as paid.
//   Renter: Rent page with what they owe, due dates, past payments, Pay rent (Stripe).
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';

import { functionError } from '@/data/connected-accounts';
import { createStore } from '@/data/store';
import { supabase } from '@/lib/supabase';

export type RentCharge = {
  id: string;
  employeeId: string;
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  amount: number;
  status: 'unpaid' | 'paid' | 'waived';
  paidAt: string | null;
  paidMethod: 'manual' | 'stripe' | null;
};

type Row = {
  id: string; employee_id: string; period_start: string; period_end: string; due_date: string; amount: number | string;
  status: 'unpaid' | 'paid' | 'waived'; paid_at: string | null; paid_method: 'manual' | 'stripe' | null;
};

const fromRow = (r: Row): RentCharge => ({
  id: r.id,
  employeeId: r.employee_id,
  periodStart: r.period_start,
  periodEnd: r.period_end,
  dueDate: r.due_date,
  amount: Number(r.amount),
  status: r.status,
  paidAt: r.paid_at,
  paidMethod: r.paid_method,
});

export const rentStore = createStore<{ loaded: boolean; notReady: boolean; list: RentCharge[] }>({ loaded: false, notReady: false, list: [] });
export const useRent = () => rentStore.use();

/** Owner: every renter's; renter: their own (row level security decides). Last 6 months and what's coming up. */
export async function loadRent() {
  const since = new Date(Date.now() - 183 * 86_400_000).toISOString().slice(0, 10);
  const { data, error } = await supabase.from('rent_charges').select('*').gte('due_date', since).order('due_date', { ascending: false }).limit(1000);
  if (error) {
    rentStore.set({ loaded: true, notReady: /could not find|does not exist|schema cache/i.test(error.message), list: [] });
    return;
  }
  rentStore.set({ loaded: true, notReady: false, list: ((data ?? []) as Row[]).map(fromRow) });
}

export type RentState = 'paid' | 'unpaid' | 'overdue' | 'upcoming';

/** Paid; overdue (past its due date); unpaid (due today); upcoming (due later). */
export function rentState(c: RentCharge, today: string): RentState {
  if (c.status !== 'unpaid') return 'paid';
  if (c.dueDate < today) return 'overdue';
  if (c.dueDate === today) return 'unpaid';
  return 'upcoming';
}

export const RENT_STATE_LABEL: Record<RentState, string> = { paid: 'Paid', unpaid: 'Due today', overdue: 'Overdue', upcoming: 'Upcoming' };
export const RENT_STATE_TONE: Record<RentState, 'success' | 'warning' | 'danger' | 'neutral'> = { paid: 'success', unpaid: 'warning', overdue: 'danger', upcoming: 'neutral' };

/** What a renter owes now (due today or overdue). */
export function owedNow(list: RentCharge[], today: string, employeeId?: string) {
  return list.filter((c) => c.status === 'unpaid' && c.dueDate <= today && (!employeeId || c.employeeId === employeeId));
}

export async function setRentPaid(id: string, paid: boolean): Promise<string | null> {
  const { data, error } = await supabase.rpc('set_rent_paid', { p_charge: id, p_paid: paid });
  if (error) return /already/i.test(error.message) ? 'That’s already done.' : 'Couldn’t save. Please try again.';
  const c = fromRow(data as Row);
  rentStore.set((s) => ({ ...s, list: s.list.map((x) => (x.id === c.id ? c : x)) }));
  return null;
}

/** Renter: pays one rent charge on Stripe's page (the money goes to the shop's Stripe account). */
export async function payRent(id: string): Promise<{ paid: boolean; error: string | null }> {
  const redirect = Linking.createURL('oauth-return');
  const { data, error } = await supabase.functions.invoke<{ url: string }>('rent-pay', { body: { action: 'start', chargeId: id, redirect } });
  if (error || !data?.url) return { paid: false, error: (await functionError(error, 'Couldn’t open the payment page. Please try again.')).message };
  await WebBrowser.openAuthSessionAsync(data.url, redirect);
  // Back in the app: ask Stripe whether it was paid.
  const check = await supabase.functions.invoke<{ paid: boolean }>('rent-pay', { body: { action: 'check', chargeId: id } });
  await loadRent();
  if (check.error) return { paid: false, error: null };
  return { paid: !!check.data?.paid, error: null };
}
