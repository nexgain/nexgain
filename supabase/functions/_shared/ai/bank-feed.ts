// The whole bank account, for the AI: everything in and out, the same as the
// Transactions page shows it. Deposits and income, purchases, wages, refunds,
// transfers between the owner's own accounts, and expenses the owner typed in,
// each with its receipt status. The server loads the rows (snapshot.ts); this
// file turns them into BankItems and searches them. Pure functions (no
// database), shared with the app and the tests.
//
// The older `transactions` list in the snapshot (spending only, as positive
// amounts) is unchanged: the spending tools and the daily health check use it.
import { inRange, type DateRange } from './dates.ts';
import { matchesCategory, matchesSupplier } from './transactions.ts';
import type { BankAccountInfo, BankItem, DateKey } from './types.ts';

// ---------------------------------------------------------------------------
// Receipts (the same rule the Transactions page uses, see src/data/receipts.ts)
// ---------------------------------------------------------------------------

/** Australia: a tax invoice is needed to claim the GST on purchases over $82.50 (incl. GST). */
export const GST_RECEIPT_THRESHOLD = 82.5;

/** Categories that never need a receipt: money in, transfers, wages, tax, bank fees. */
export const NO_RECEIPT_NEEDED: ReadonlySet<string> = new Set([
  'Income',
  'Transfers',
  'Wages & super',
  'Tax',
  'Bank fees',
  // NexGain Hospitality: money in, and wages
  'Card / till sales',
  'Delivery apps',
  'Cash deposits',
  'Catering & functions',
  'Other income',
  'Wages',
]);

/** Money out that needs a receipt to claim its GST: over $82.50 and a purchase (not wages, tax, transfers...). */
export function needsReceipt(amount: number, category: string) {
  return amount < 0 && -amount > GST_RECEIPT_THRESHOLD && !NO_RECEIPT_NEEDED.has(category);
}

export const TRANSFERS = 'Transfers';

// ---------------------------------------------------------------------------
// Building the feed
// ---------------------------------------------------------------------------

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const textOrNull = (v: unknown) => text(v) || null;
const dateKey = (v: unknown): DateKey => text(v).slice(0, 10);

export type BankFeedRows = {
  transactions: Row[];
  accounts: Row[];
  /** The bank connection's last sync (null = never, or not connected). */
  lastSyncedAt: string | null;
  /** Expenses the owner typed in (id, date, amount (positive), category, description, receipt_path). */
  expenses: Row[];
  /** Receipts, for which transactions have one (bank_transaction_id, expense_id). */
  receipts: Row[];
};

/** The rows the server read, as the AI sees them: newest first. */
export function buildBankFeed(rows: BankFeedRows): { connected: boolean; accounts: BankAccountInfo[]; items: BankItem[] } {
  const accountName = new Map<string, string>();
  const accounts: BankAccountInfo[] = rows.accounts.map((a) => {
    const name = [text(a.institution), text(a.name)].filter(Boolean).join(' ') || 'Bank account';
    accountName.set(text(a.id), name);
    const balance = a.balance === null || a.balance === undefined ? null : Number(a.balance);
    return {
      id: text(a.id),
      name,
      number: text(a.masked_number),
      balance: Number.isFinite(balance) ? balance : null,
      currency: text(a.currency) || 'AUD',
      lastSynced: rows.lastSyncedAt,
    };
  });

  const withReceiptBank = new Set(rows.receipts.map((r) => text(r.bank_transaction_id)).filter(Boolean));
  const withReceiptExpense = new Set(rows.receipts.map((r) => text(r.expense_id)).filter(Boolean));
  const statusOf = (amount: number, category: string, attached: boolean): BankItem['receipt'] =>
    attached ? 'attached' : needsReceipt(amount, category) ? 'missing' : 'not_needed';

  const fromBank: BankItem[] = rows.transactions
    .filter((t) => text(t.id) && Number.isFinite(Number(t.amount)) && dateKey(t.date))
    .map((t) => {
      const amount = Number(t.amount);
      const category = text(t.category) || 'Other';
      return {
        id: text(t.id),
        date: dateKey(t.date),
        amount,
        description: text(t.description),
        merchant: textOrNull(t.merchant),
        category,
        account: accountName.get(text(t.account_id)) ?? 'Bank account',
        source: 'bank',
        receipt: statusOf(amount, category, withReceiptBank.has(text(t.id))),
        invoiceId: textOrNull(t.invoice_id),
        jobId: textOrNull(t.job_id),
      };
    });

  const typed: BankItem[] = rows.expenses
    .filter((e) => text(e.id) && Number.isFinite(Number(e.amount)) && dateKey(e.date))
    .map((e) => {
      const amount = -Math.abs(Number(e.amount));
      const category = text(e.category) || 'Other';
      return {
        id: `expense-${text(e.id)}`,
        date: dateKey(e.date),
        amount,
        description: text(e.description) || category,
        merchant: null,
        category,
        account: 'Added by you',
        source: 'typed',
        receipt: statusOf(amount, category, withReceiptExpense.has(text(e.id)) || !!text(e.receipt_path)),
        invoiceId: null,
        jobId: null,
      };
    });

  const items = [...fromBank, ...typed].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  // Connected once the bank has sent anything (or the connection has accounts).
  return { connected: fromBank.length > 0 || accounts.length > 0, accounts, items };
}

// ---------------------------------------------------------------------------
// Searching it (the AI's search_bank_account lookup)
// ---------------------------------------------------------------------------

export type BankSearch = {
  direction?: 'in' | 'out' | 'all';
  range?: Pick<DateRange, 'start' | 'end'> | null;
  supplier?: string | null;
  /** Words in the bank's description or supplier name. */
  query?: string | null;
  category?: string | null;
  /** Size of the amount, ignoring in/out. */
  minAmount?: number | null;
  maxAmount?: number | null;
  receipt?: BankItem['receipt'] | null;
  sort?: 'newest' | 'oldest' | 'biggest' | 'smallest';
  /** Transfers between the owner's own accounts are left out unless asked for. */
  includeTransfers?: boolean;
  limit?: number;
};

const round = (n: number) => Math.round(n * 100) / 100;

const supplierView = (i: BankItem) => ({ merchant: i.merchant, rawMerchant: i.description });

export function searchBank(items: BankItem[], f: BankSearch) {
  const direction = f.direction ?? 'all';
  const words = f.query?.trim().toLowerCase();
  const matching = items.filter(
    (i) =>
      (!f.range || inRange(i.date, f.range)) &&
      (direction === 'all' || (direction === 'in' ? i.amount > 0 : i.amount < 0)) &&
      (f.includeTransfers || i.category !== TRANSFERS || f.category?.toLowerCase() === 'transfers') &&
      (!f.supplier || matchesSupplier(supplierView(i), f.supplier)) &&
      (!f.category || matchesCategory(i, f.category)) &&
      (!words || `${i.merchant ?? ''} ${i.description} ${i.category}`.toLowerCase().includes(words)) &&
      (f.minAmount == null || Math.abs(i.amount) >= f.minAmount) &&
      (f.maxAmount == null || Math.abs(i.amount) <= f.maxAmount) &&
      (!f.receipt || i.receipt === f.receipt),
  );

  const sort = f.sort ?? 'newest';
  const sorted = [...matching].sort((a, b) => {
    if (sort === 'biggest') return Math.abs(b.amount) - Math.abs(a.amount) || b.date.localeCompare(a.date);
    if (sort === 'smallest') return Math.abs(a.amount) - Math.abs(b.amount) || b.date.localeCompare(a.date);
    if (sort === 'oldest') return a.date.localeCompare(b.date);
    return b.date.localeCompare(a.date);
  });

  // Totals never count transfers between the owner's own accounts (like the Transactions page).
  const counted = matching.filter((i) => i.category !== TRANSFERS);
  const moneyIn = counted.filter((i) => i.amount > 0);
  const moneyOut = counted.filter((i) => i.amount < 0);
  const totalIn = round(moneyIn.reduce((t, i) => t + i.amount, 0));
  const totalOut = round(-moneyOut.reduce((t, i) => t + i.amount, 0));
  const limit = Math.min(Math.max(Math.round(f.limit ?? 8), 1), 30);

  return {
    count: matching.length,
    money_in: totalIn,
    money_in_count: moneyIn.length,
    money_out: totalOut,
    money_out_count: moneyOut.length,
    net: round(totalIn - totalOut),
    missing_receipts: matching.filter((i) => i.receipt === 'missing').length,
    sorted_by: sort,
    showing: Math.min(limit, sorted.length),
    transactions: sorted.slice(0, limit).map(bankItemView),
  };
}

/** One transaction as the AI sees it (empty details left out, to keep the request small). */
export const bankItemView = (i: BankItem) => {
  const view: Record<string, string | number> = {
    id: i.id,
    date: i.date,
    direction: i.amount > 0 ? 'in' : 'out',
    amount: round(Math.abs(i.amount)),
    description: i.description,
    category: i.category,
    receipt: i.receipt,
  };
  if (i.merchant) view.supplier = i.merchant;
  if (i.source === 'typed') view.account = i.account;
  if (i.invoiceId) view.invoice_id = i.invoiceId;
  if (i.jobId) view.job_id = i.jobId;
  return view;
};
