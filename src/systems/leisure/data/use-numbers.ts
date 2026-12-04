// NexGain Entertainment & Leisure: the key numbers for a period, worked out the
// same way everywhere (Home, Sales, Money):
//   income         = sales recorded (all sources) + party / group invoices paid
//   outgoings      = expenses entered, wages + super from payroll, and paid
//                    contractor invoices (see expensesIn in hospitality/data/profit.ts)
//   profit, margin = income − outgoings, and profit as a % of income
//   wages %        = wages + super as a % of income
//   spend per guest, card vs cash, income by sales type, busiest times
import { useContractorInvoices } from '@/data/contractor-invoices';
import { useEmployees } from '@/data/employees';
import { useExpenses, WAGES_CATEGORY } from '@/data/finance';
import { useDocs } from '@/data/invoices';
import { usePayslipRecords } from '@/data/payroll';
import { hospitalityInvoices, invoiceAmounts, paidInvoicesIn } from '@/systems/hospitality/data/invoice-status';
import { useMenuCategories, useSales } from '@/systems/hospitality/data/menu';
import { expensesIn, moneySummary } from '@/systems/hospitality/data/profit';
import {
  guestsOf,
  incomeByHour,
  incomeByType,
  incomeOf,
  paymentSplit,
  peakHour,
  rangeFor,
  salesIn,
  wagesShare,
  type RangeId,
} from '@/systems/leisure/data/sales';

const round = (n: number) => Math.round(n * 100) / 100;

/** The venue's sales types, in their saved order. */
export function useSalesTypeNames() {
  return [...useMenuCategories()].sort((a, b) => a.sort - b.sort).map((c) => c.name);
}

export function useLeisureNumbers(rangeId: RangeId, now = new Date()) {
  const sales = useSales();
  const docs = hospitalityInvoices(useDocs());
  const typeNames = useSalesTypeNames();
  const expenses = useExpenses();
  const payslips = usePayslipRecords();
  const employees = useEmployees();
  const contractorInvoices = useContractorInvoices();
  const range = rangeFor(rangeId, now);

  const invoiceIncome = (start: Date, end: Date) => round(paidInvoicesIn(docs, start, end).reduce((s, d) => s + invoiceAmounts(d).total, 0));
  const inRange = salesIn(sales, range.start, range.end);
  const before = salesIn(sales, range.previous.start, range.previous.end);
  const invoices = invoiceIncome(range.start, range.end);
  const income = round(incomeOf(inRange) + invoices);
  const previousIncome = round(incomeOf(before) + invoiceIncome(range.previous.start, range.previous.end));

  const spent = expensesIn(range, { expenses, payslips, employees, contractorInvoices });
  const summary = moneySummary(income, spent);
  const wages = round(spent.filter((e) => e.category === WAGES_CATEGORY).reduce((s, e) => s + e.amount, 0));
  const hours = incomeByHour(inRange);

  return {
    range,
    sales: inRange,
    income,
    previousIncome,
    invoiceIncome: invoices,
    ...guestsOf(inRange),
    payments: paymentSplit(inRange),
    types: incomeByType(inRange, typeNames, invoices),
    hours,
    peak: peakHour(hours),
    outgoings: summary.expenses,
    spent,
    profit: summary.profit,
    margin: summary.margin,
    wages,
    wagesPercent: wagesShare(wages, income),
  };
}
