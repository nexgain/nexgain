// NexGain E-commerce: Money lists (part 7). Software & subscriptions the
// business pays for, monthly budgets, loans (incl. stock loans) and their
// repayments, tax registrations (GST / VAT / sales tax), goals, competitor
// prices, and payouts matched to bank deposits.
import { businessStore } from '@/data/business';
import { supabase } from '@/lib/supabase';

import type { Billing, GoalMetric } from './reports';
import { friendlyError, records } from './records';

export type Software = {
  id: string | null;
  name: string;
  category: string;
  cost: number;
  currency: string;
  billing: Billing;
  nextRenewal: string | null;
  active: boolean;
  url: string;
  notes: string;
};
export const software = records<Software>('ec_software', { numeric: ['cost'], order: 'name' });
export const blankSoftware = (): Software => ({ id: null, name: '', category: 'Software', cost: 0, currency: 'AUD', billing: 'monthly', nextRenewal: null, active: true, url: '', notes: '' });

export type Budget = { month: string; category: string; amount: number };
export const budgets = records<Budget & { id?: null }>('ec_budgets', { numeric: ['amount'], key: 'month' });
export async function saveBudget(b: Budget) {
  const biz = businessStore.get()?.id;
  if (!biz) return 'Please log in again.';
  if (b.amount <= 0) {
    const { error } = await supabase.from('ec_budgets').delete().eq('business_id', biz).eq('month', b.month).eq('category', b.category);
    return error ? friendlyError(error.message) : null;
  }
  const { error } = await supabase.from('ec_budgets').upsert({ business_id: biz, month: b.month, category: b.category, amount: b.amount });
  return error ? friendlyError(error.message) : null;
}

export type LoanKind = 'stock_loan' | 'business_loan' | 'credit_card' | 'line_of_credit' | 'bnpl' | 'other';
export const LOAN_KIND_LABEL: Record<LoanKind, string> = {
  stock_loan: 'Stock loan',
  business_loan: 'Business loan',
  credit_card: 'Credit card',
  line_of_credit: 'Line of credit',
  bnpl: 'Buy now pay later',
  other: 'Other',
};
export type LoanFrequency = 'daily' | 'weekly' | 'fortnightly' | 'monthly' | 'percent_of_sales';
export type Loan = {
  id: string | null;
  lender: string;
  kind: LoanKind;
  amountBorrowed: number;
  totalToRepay: number | null;
  interestRate: number | null;
  repayment: number;
  frequency: LoanFrequency;
  percentOfSales: number | null;
  startedOn: string | null;
  nextDue: string | null;
  purchaseOrderId: string | null;
  notes: string;
  closed: boolean;
};
export const loans = records<Loan>('ec_loans', { numeric: ['amountBorrowed', 'totalToRepay', 'interestRate', 'repayment', 'percentOfSales'], order: 'created_at' });
export const blankLoan = (): Loan => ({
  id: null,
  lender: '',
  kind: 'stock_loan',
  amountBorrowed: 0,
  totalToRepay: null,
  interestRate: null,
  repayment: 0,
  frequency: 'monthly',
  percentOfSales: null,
  startedOn: null,
  nextDue: null,
  purchaseOrderId: null,
  notes: '',
  closed: false,
});
export type LoanPayment = { id: string | null; loanId: string; paidOn: string; amount: number; notes: string };
export const loanPayments = records<LoanPayment>('ec_loan_payments', { numeric: ['amount'], order: 'paid_on', ascending: false });

/** What's left to pay on a loan (the total to repay, or the amount borrowed, less repayments). */
export const loanLeft = (l: Loan, paid: LoanPayment[]) => Math.max(0, Math.round(((l.totalToRepay ?? l.amountBorrowed) - paid.filter((p) => p.loanId === l.id).reduce((t, p) => t + p.amount, 0)) * 100) / 100);
/** A loan's repayments as a monthly amount (for break-even and cash flow). */
export function loanPerMonth(l: Loan) {
  if (l.closed) return 0;
  switch (l.frequency) {
    case 'daily':
      return (l.repayment * 365) / 12;
    case 'weekly':
      return (l.repayment * 52) / 12;
    case 'fortnightly':
      return (l.repayment * 26) / 12;
    case 'monthly':
      return l.repayment;
    default:
      return 0;
  }
}

export type TaxRegistration = {
  id: string | null;
  country: string;
  region: string;
  kind: 'gst' | 'vat' | 'sales_tax' | 'other';
  registered: boolean;
  number: string;
  rate: number | null;
  threshold: number | null;
  thresholdCurrency: string;
  notes: string;
};
export const taxRegistrations = records<TaxRegistration>('ec_tax_registrations', { numeric: ['rate', 'threshold'], order: 'country' });

export type Goal = { id: string | null; metric: GoalMetric; period: 'week' | 'month' | 'quarter' | 'year'; target: number; startsOn: string; notes: string };
export const goals = records<Goal>('ec_goals', { numeric: ['target'], order: 'created_at', ascending: false });

export type CompetitorPrice = { id: string | null; productId: string | null; competitor: string; url: string; price: number; shipping: number | null; checkedOn: string; notes: string };
export const competitorPrices = records<CompetitorPrice>('ec_competitor_prices', { numeric: ['price', 'shipping'], order: 'checked_on', ascending: false });

// ---------------------------------------------------------------------------
// Payouts matched to bank deposits
// ---------------------------------------------------------------------------

export type BankDeposit = { id: string; date: string; amount: number; description: string };

/** Money in to the bank (from the bank feed) around these dates, to match payouts to. */
export async function loadDeposits(from: string): Promise<BankDeposit[]> {
  const biz = businessStore.get()?.id;
  if (!biz) return [];
  const { data } = await supabase.from('bank_transactions').select('id, date, amount, description').eq('business_id', biz).gt('amount', 0).gte('date', from).order('date', { ascending: false }).limit(2000);
  return ((data ?? []) as { id: string; date: string; amount: number | string; description: string }[]).map((d) => ({ id: d.id, date: d.date, amount: Number(d.amount), description: d.description }));
}

/** Deposits that could be this payout: the same amount (to the cent) paid in 0–5 days after the payout date. */
export function depositMatches(payout: { net: number; paidOn: string | null }, deposits: BankDeposit[], taken: Set<string>) {
  if (!payout.paidOn) return [];
  const start = new Date(`${payout.paidOn}T12:00:00`).getTime();
  return deposits.filter((d) => {
    const days = (new Date(`${d.date}T12:00:00`).getTime() - start) / 86_400_000;
    return !taken.has(d.id) && Math.abs(d.amount - payout.net) < 0.01 && days >= -1 && days <= 5;
  });
}

export async function confirmPayout(payoutId: string, bankTransactionId: string | null) {
  const { error } = await supabase.rpc('ec_confirm_payout', { p_payout: payoutId, p_bank_transaction: bankTransactionId });
  return error ? friendlyError(error.message) : null;
}
