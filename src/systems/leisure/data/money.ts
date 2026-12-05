// NexGain Entertainment & Leisure: the Money tab's outgoing categories.
//
// The same expenses, payroll and contractor-invoice data as every system
// (src/data/finance.ts), worked out with Hospitality's profit maths
// (src/systems/hospitality/data/profit.ts), but with venue categories. Owners
// can add their own categories (saved in hospitality_expense_categories, which
// every venue uses). Bank transactions are sorted with LEISURE_SCHEME
// (supabase/functions/_shared/ai/sorting.ts), which uses the same names.
import { CONTRACTORS_CATEGORY, WAGES_CATEGORY, type MoneyEntry } from '@/data/finance';

/** The venue categories, in the order they're offered. */
export const LEISURE_EXPENSE_CATEGORIES = [
  WAGES_CATEGORY,
  'Rent',
  'Food & drink stock',
  'Power & gas',
  'Machine repairs & servicing',
  'Arcade prizes',
  'Equipment leases',
  'Insurance & licences',
  'Marketing',
  'Other',
] as const;

/** Bank sorting calls wages "Wages"; payroll calls them "Wages & super". Shown as one. */
const SAME_AS: Record<string, string> = { Wages: WAGES_CATEGORY };
export const leisureCategoryName = (category: string) => SAME_AS[category] ?? category;

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * Outgoings by category, biggest first, each with its % of income
 * (null when there's no income to compare with). Contractors stay their own row.
 */
export function outgoingsByCategory(entries: MoneyEntry[], income: number) {
  const totals = new Map<string, number>();
  for (const e of entries) {
    const name = e.category === CONTRACTORS_CATEGORY ? CONTRACTORS_CATEGORY : leisureCategoryName(e.category);
    totals.set(name, (totals.get(name) ?? 0) + e.amount);
  }
  return [...totals.entries()]
    .map(([category, amount]) => ({ category, amount: round(amount), share: income > 0 ? Math.round((amount / income) * 100) : null }))
    .sort((a, b) => b.amount - a.amount);
}
