// NexGain Hospitality: money in, money out and profit, in ONE place.
//
//   Revenue  = getRevenue(): every sale in menu_sales (recorded in the app now;
//              card machine / POS / Stripe / online ordering sales later, which
//              are written into the same menu_sales table) plus paid invoices
//              (catering & functions). The Dashboard, Expenses page, Insights
//              and the AI all read revenue the same way, so when the Stripe /
//              POS link is finished, every number updates by itself.
//   Expenses = expenses the owner adds, supplier invoices marked paid, wages
//              from payroll, and (later) business bank / card payments.
//   Profit   = Revenue − Expenses.
import { WAGES_CATEGORY, expenseEntries, type Expense, type MoneyEntry } from '@/data/finance';
import type { ContractorInvoice } from '@/data/contractor-invoices';
import type { Employee } from '@/data/employees';
import type { SalesDoc } from '@/data/invoices';
import type { PayslipRecord } from '@/data/payroll';
import type { BankTransaction } from '@/data/bank';
import { createStore } from '@/data/store';
import { businessStore } from '@/data/business';
import { supabase } from '@/lib/supabase';
import { invoiceAmounts, paidInvoicesIn } from '@/systems/hospitality/data/invoice-status';
import type { Sale } from '@/systems/hospitality/data/menu';
import { salesIn, salesTotals } from '@/systems/hospitality/data/sales-stats';

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

/** The hospitality expense categories (owners can add their own as well). */
export const EXPENSE_CATEGORIES = [
  'Ingredients/Food',
  'Drinks',
  'Packaging',
  'Cleaning & Supplies',
  'Equipment',
  'Rent',
  'Utilities',
  WAGES_CATEGORY,
  'Other',
] as const;

/** Older category names (bank sorting, earlier invoices) shown under today's ones. */
const OLD_NAMES: Record<string, string> = {
  'Food & Supplies': 'Ingredients/Food',
  Cleaning: 'Cleaning & Supplies',
  'Materials & supplies': 'Ingredients/Food',
};
export const categoryName = (category: string) => OLD_NAMES[category] ?? category;

/** The category a paid supplier invoice is recorded under. */
export const SUPPLIER_EXPENSE_CATEGORY = 'Ingredients/Food';

export const PAYMENT_METHODS = [
  { id: 'card', label: 'Business card' },
  { id: 'bank_transfer', label: 'Bank transfer' },
  { id: 'cash', label: 'Cash' },
  { id: 'invoice', label: 'Paid invoice' },
] as const;

// The owner's own categories (hospitality_expense_categories).
export const customCategoriesStore = createStore<string[]>([]);
export const useCustomCategories = () => customCategoriesStore.use();

export async function loadCustomCategories() {
  const { data, error } = await supabase.from('hospitality_expense_categories').select('name').order('name');
  if (!error) customCategoriesStore.set((data as { name: string }[]).map((r) => r.name));
}

/** Adds the owner's own category. Returns an error message, or null. */
export async function addCustomCategory(name: string): Promise<string | null> {
  const clean = name.trim().replace(/\s+/g, ' ').slice(0, 40);
  if (!clean) return 'Type the category’s name.';
  const all = [...EXPENSE_CATEGORIES, ...customCategoriesStore.get()];
  if (all.some((c) => c.toLowerCase() === clean.toLowerCase())) return null;
  const businessId = businessStore.get()?.id;
  if (!businessId) return 'Your business hasn’t loaded yet.';
  const { error } = await supabase.from('hospitality_expense_categories').insert({ business_id: businessId, name: clean });
  if (error) return /does not exist|schema cache/i.test(error.message) ? 'Custom categories aren’t switched on yet (the database update hasn’t been run).' : 'Couldn’t add the category. Please try again.';
  customCategoriesStore.set((list) => [...list, clean].sort((a, b) => a.localeCompare(b)));
  return null;
}

// ---------------------------------------------------------------------------
// Periods
// ---------------------------------------------------------------------------

export type Period = 'week' | 'month' | 'year';
export const PERIOD_LABELS: Record<Period, string> = { week: 'This week', month: 'This month', year: 'This year' };

/** [start, end) of this week (Monday first), month or calendar year. */
export function periodRange(period: Period, now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (period === 'week') {
    const start = new Date(today);
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    const end = new Date(start);
    end.setDate(end.getDate() + 7);
    return { start, end };
  }
  if (period === 'month') return { start: new Date(now.getFullYear(), now.getMonth(), 1), end: new Date(now.getFullYear(), now.getMonth() + 1, 1) };
  return { start: new Date(now.getFullYear(), 0, 1), end: new Date(now.getFullYear() + 1, 0, 1) };
}

// ---------------------------------------------------------------------------
// Revenue, expenses, profit (pure, tested)
// ---------------------------------------------------------------------------

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * THE revenue between start and end: sales (menu_sales: recorded, POS, Stripe,
 * online) plus paid invoices. Everything that shows revenue uses this.
 */
export function getRevenue(range: { start: Date; end: Date }, data: { sales: Sale[]; docs: SalesDoc[] }) {
  const fromSales = salesTotals(salesIn(data.sales, range.start, range.end)).revenue;
  const invoiced = paidInvoicesIn(data.docs, range.start, range.end).reduce((s, d) => s + invoiceAmounts(d).total, 0);
  return round(fromSales + invoiced);
}

/** Every expense between start and end: entered / invoices / bank, wages from payroll, and paid contractor invoices ("Contractors"). */
export function expensesIn(
  range: { start: Date; end: Date },
  data: { expenses: Expense[]; payslips: PayslipRecord[]; employees: Employee[]; contractorInvoices?: ContractorInvoice[] },
): MoneyEntry[] {
  return expenseEntries(data.expenses, data.payslips, data.employees, data.contractorInvoices).filter((e) => e.date >= range.start && e.date < range.end);
}

export type MoneySummary = { revenue: number; expenses: number; profit: number; /** null with no revenue. */ margin: number | null };

export function moneySummary(revenue: number, expenses: MoneyEntry[]): MoneySummary {
  const spent = round(expenses.reduce((s, e) => s + e.amount, 0));
  const profit = round(revenue - spent);
  return { revenue, expenses: spent, profit, margin: revenue > 0 ? Math.round((profit / revenue) * 1000) / 10 : null };
}

/** Spending by category, biggest first (older names shown under today's). */
export function spendingByCategory(entries: MoneyEntry[]) {
  const totals = new Map<string, number>();
  for (const e of entries) totals.set(categoryName(e.category), (totals.get(categoryName(e.category)) ?? 0) + e.amount);
  return [...totals.entries()].map(([category, amount]) => ({ category, amount: round(amount) })).sort((a, b) => b.amount - a.amount);
}

/** The GST part of an amount that includes GST (1/11). */
export const gstOf = (amount: number) => round(amount / 11);

// ---------------------------------------------------------------------------
// LATER: business bank / card payments become expenses automatically
// ---------------------------------------------------------------------------

/**
 * TODO(bank feed): once the bank-data provider is approved and business bank /
 * card transactions arrive on the Transactions page, call this with them and
 * save each draft with saveExpense (source 'bank', transactionId set). The
 * database allows each transaction to be one expense only (expenses_unique_transaction),
 * and transactions already matched to an expense (an invoice marked paid, or
 * one typed in) are skipped here, so nothing is ever counted twice. The
 * category comes from the transaction's AI sorting (see categoryName for the
 * older names). Not connected yet: nothing calls this.
 */
export function expensesFromBank(transactions: BankTransaction[], expenses: Expense[]) {
  const linked = new Set(expenses.map((e) => e.transactionId).filter(Boolean));
  return transactions
    .filter((t) => t.amount < 0 && !linked.has(t.id))
    .map((t) => ({
      date: t.date,
      amount: round(-t.amount),
      category: categoryName(t.category || 'Other'),
      description: t.merchant || t.description || 'Bank payment',
      payee: t.merchant || '',
      paymentMethod: 'card' as const,
      source: 'bank' as const,
      transactionId: t.id,
    }));
}
