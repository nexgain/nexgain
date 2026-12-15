// The owner's business bank connection, accounts and transactions (Basiq for
// Australian banks). Connecting opens the bank-data company's page inside the
// app, where the owner picks their bank and allows NexGain to see it. NexGain
// never sees or stores bank login details. The Edge Functions bank-connect,
// bank-callback, bank-sync and bank-disconnect do the rest; the app only reads.
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';

import { functionError, takeOAuthReturn } from '@/data/connected-accounts';
import { EXPENSE_CATEGORIES, WAGES_CATEGORY, type Expense } from '@/data/finance';
import { fromDateKey } from '@/data/shifts';
import { createStore } from '@/data/store';
import { supabase } from '@/lib/supabase';

import { isHospitalityIncome } from '../../supabase/functions/_shared/ai/sorting';

export type BankConnection = {
  provider: 'basiq' | 'saltedge';
  /** pending: the bank login wasn't finished. active: connected. */
  status: 'pending' | 'active';
  lastSyncedAt: string | null;
  connectedAt: string;
};

export type BankAccount = {
  id: string;
  name: string;
  institution: string;
  /** e.g. "•••• 4321" */
  maskedNumber: string;
  balance: number | null;
  currency: string;
};

export type BankTransaction = {
  id: string;
  accountId: string;
  /** "YYYY-MM-DD" */
  date: string;
  description: string;
  /** Money in positive, money out negative. */
  amount: number;
  merchant: string | null;
  category: string;
  categorySource: 'auto' | 'owner';
  /** The bank's own label for the kind of spending (a clue for sorting). */
  bankCategory: string | null;
  /** How sure NexGain is about the category (0 to 1); null until sorted. */
  confidence: number | null;
  /** How it was sorted: rule, learned (the owner's earlier choice), ai (best guess) or owner. */
  /** 'ai' = NexGain's quick best guess; 'claude' = read by the AI (sort-transactions). */
  categoryMethod: 'rule' | 'learned' | 'ai' | 'claude' | 'owner' | null;
  /** The job it was for (when "Link expenses to jobs" is on). */
  jobId: string | null;
  /** Money in: the invoice it paid. */
  invoiceId: string | null;
  invoiceMatchedBy: 'auto' | 'owner' | null;
  /** The owner has answered (or skipped) these "Needs review" questions. */
  categoryReviewDone: boolean;
  jobReviewDone: boolean;
  invoiceReviewDone: boolean;
};

export const INCOME_CATEGORY = 'Income';
export const TRANSFERS_CATEGORY = 'Transfers';
/**
 * Money from a connected till / online shop / Stripe arriving in the bank. The
 * sales themselves are already counted as income (from Square etc.), so the
 * payout isn't counted again: like Transfers, it's neither income nor spending.
 */
export const PAYOUTS_CATEGORY = 'Payouts';

/** Transfers and payouts: money moving around, not income or spending. */
export const isMovedMoney = (category: string | null | undefined) => category === TRANSFERS_CATEGORY || category === PAYOUTS_CATEGORY;

/** Where sales money can come from (a connected till, online shop or Stripe). */
export type PayoutSource = 'square' | 'shopify' | 'stripe' | 'tyro' | 'lightspeed';

/** Which connected service paid this money into the bank, going by its description. */
export function payoutSourceOf(t: Pick<BankTransaction, 'amount' | 'merchant' | 'description'>): PayoutSource | null {
  if (t.amount <= 0) return null;
  const text = `${t.merchant ?? ''} ${t.description ?? ''}`.toLowerCase();
  if (/\bsquare\b|squareup|\bsq \*|sq settlement/.test(text)) return 'square';
  if (/shopify/.test(text)) return 'shopify';
  if (/stripe/.test(text)) return 'stripe';
  if (/\btyro\b/.test(text)) return 'tyro';
  // Lightspeed Payments: the till's card money paid into the bank (only a payout once Lightspeed is connected).
  if (/lightspeed/.test(text)) return 'lightspeed';
  return null;
}

/** Payouts from connected services become "Payouts" (so the money isn't counted twice). */
export function withPayouts<T extends BankTransaction>(txns: T[], connected: ReadonlySet<PayoutSource>): T[] {
  if (!connected.size) return txns;
  return txns.map((t) => {
    const from = payoutSourceOf(t);
    return from && connected.has(from) ? { ...t, category: PAYOUTS_CATEGORY } : t;
  });
}

/** Money-in categories: "Income", or NexGain Hospitality's (Card / till sales, Delivery apps...). */
export function isIncomeCategory(category: string | null | undefined) {
  return category === INCOME_CATEGORY || isHospitalityIncome(category);
}

/** Every category a transaction can have, in the order they're offered. Matches supabase/functions/_shared/banks.ts. */
export const TRANSACTION_CATEGORIES: string[] = [
  INCOME_CATEGORY,
  ...EXPENSE_CATEGORIES.filter((c) => c !== 'Other'),
  WAGES_CATEGORY,
  'Bank fees',
  'Tax',
  TRANSFERS_CATEGORY,
  'Other',
];

export const bankConnectionStore = createStore<BankConnection | null>(null);
export const bankAccountsStore = createStore<BankAccount[]>([]);
export const bankTransactionsStore = createStore<BankTransaction[]>([]);
/** True while the latest transactions are being fetched from the bank. */
export const bankSyncingStore = createStore(false);
/** Run after new bank transactions come in (e.g. receipts reload, as some may now be matched). */
export const bankSyncListeners = new Set<() => void>();

export const useBankConnection = () => bankConnectionStore.use();
export const useBankAccounts = () => bankAccountsStore.use();
export const useBankTransactions = () => bankTransactionsStore.use();
export const useBankSyncing = () => bankSyncingStore.use();

/** Connected and finished (not just started). */
export const isBankConnected = (c: BankConnection | null) => c?.status === 'active';

type ConnectionRow = { provider: BankConnection['provider']; status: BankConnection['status']; last_synced_at: string | null; created_at: string };
type AccountRow = { id: string; name: string; institution: string; masked_number: string; balance: number | string | null; currency: string };
type TxnRow = {
  id: string;
  account_id: string;
  date: string;
  description: string;
  amount: number | string;
  merchant: string | null;
  category: string;
  category_source: 'auto' | 'owner';
  bank_category?: string | null;
  confidence?: number | string | null;
  category_method?: BankTransaction['categoryMethod'];
  job_id?: string | null;
  invoice_id?: string | null;
  invoice_matched_by?: 'auto' | 'owner' | null;
  category_review_done?: boolean;
  job_review_done?: boolean;
  invoice_review_done?: boolean;
};

const TXN_COLUMNS = 'id, account_id, date, description, amount, merchant, category, category_source';
/** Added by the AI sorting (20261110000200_transaction_sorting.sql). */
const SORTING_COLUMNS =
  'bank_category, confidence, category_method, job_id, invoice_id, invoice_matched_by, category_review_done, job_review_done, invoice_review_done';

const txnFromRow = (r: TxnRow): BankTransaction => ({
  id: r.id,
  accountId: r.account_id,
  date: r.date,
  description: r.description,
  amount: Number(r.amount),
  merchant: r.merchant,
  category: r.category,
  categorySource: r.category_source,
  bankCategory: r.bank_category ?? null,
  confidence: r.confidence === null || r.confidence === undefined ? null : Number(r.confidence),
  categoryMethod: r.category_method ?? (r.category_source === 'owner' ? 'owner' : null),
  jobId: r.job_id ?? null,
  invoiceId: r.invoice_id ?? null,
  invoiceMatchedBy: r.invoice_matched_by ?? null,
  categoryReviewDone: r.category_review_done ?? false,
  jobReviewDone: r.job_review_done ?? false,
  invoiceReviewDone: r.invoice_review_done ?? false,
});

/** Loads the connection, accounts and transactions saved in NexGain. */
export async function loadBank() {
  const { data: connection, error } = await supabase.from('my_bank_connection').select('*').maybeSingle<ConnectionRow>();
  if (error) throw error;
  if (!connection) {
    clearBank();
    return;
  }
  bankConnectionStore.set({
    provider: connection.provider,
    status: connection.status,
    lastSyncedAt: connection.last_synced_at,
    connectedAt: connection.created_at,
  });

  const { data: accounts, error: accountError } = await supabase
    .from('bank_accounts')
    .select('id, name, institution, masked_number, balance, currency')
    .order('name');
  if (accountError) throw accountError;
  bankAccountsStore.set(
    (accounts as AccountRow[]).map((a) => ({
      id: a.id,
      name: a.name,
      institution: a.institution,
      maskedNumber: a.masked_number,
      balance: a.balance === null ? null : Number(a.balance),
      currency: a.currency,
    })),
  );

  // The database hands back at most 1,000 rows at a time, so read in pages.
  // (Without the AI sorting columns if that database file hasn't been run yet.)
  const page = (columns: string, from: number) =>
    supabase.from('bank_transactions').select(columns).order('date', { ascending: false }).order('id').range(from, from + 999);
  const all: BankTransaction[] = [];
  let columns = `${TXN_COLUMNS}, ${SORTING_COLUMNS}`;
  for (let from = 0; from < 20_000; from += 1000) {
    let { data, error: txnError } = await page(columns, from);
    if (txnError?.code === '42703' && columns !== TXN_COLUMNS) {
      columns = TXN_COLUMNS;
      ({ data, error: txnError } = await page(columns, from));
    }
    if (txnError) throw txnError;
    const rows = (data ?? []) as unknown as TxnRow[];
    all.push(...rows.map(txnFromRow));
    if (rows.length < 1000) break;
  }
  bankTransactionsStore.set(all);
}

export function clearBank() {
  bankConnectionStore.set(null);
  bankAccountsStore.set([]);
  bankTransactionsStore.set([]);
}

export type BankConnectResult = { status: 'connected' } | { status: 'cancelled' } | { status: 'error'; message: string };

/** Opens the bank login inside the app. Once the owner has allowed access, brings in their transactions. */
export async function connectBank(): Promise<BankConnectResult> {
  const redirect = Linking.createURL('oauth-return');
  const { data, error } = await supabase.functions.invoke<{ url: string }>('bank-connect', { body: { redirect } });
  if (error || !data?.url) {
    const failure = await functionError(error, 'Couldn’t open the bank login. Please try again.');
    return { status: 'error', message: failure.message };
  }

  const startedAt = Date.now();
  const result = await WebBrowser.openAuthSessionAsync(data.url, redirect);
  let status: string | undefined;
  let message: string | undefined;
  if (result.type === 'success') {
    const { queryParams } = Linking.parse(result.url);
    status = typeof queryParams?.status === 'string' ? queryParams.status : undefined;
    message = typeof queryParams?.message === 'string' ? queryParams.message : undefined;
  } else {
    // Finished in another browser (the link came back to the app), or just closed.
    const params = takeOAuthReturn(startedAt);
    status = params?.status;
    message = params?.message;
  }

  await loadBank().catch(() => {});
  if (status === 'error') return { status: 'error', message: message || 'Couldn’t connect your bank. Please try again.' };
  if (status === 'cancelled') return { status: 'cancelled' };
  // Closed without an answer: it may still have connected, so go by what the server says.
  if (status !== 'connected' && !isBankConnected(bankConnectionStore.get())) return { status: 'cancelled' };

  const synced = await syncBank();
  return synced.ok ? { status: 'connected' } : { status: 'error', message: synced.message };
}

let syncing: Promise<{ ok: true; added: number } | { ok: false; message: string }> | null = null;

/**
 * Brings the latest bank transactions into NexGain. `refresh` asks the bank for
 * brand-new data first (the Sync button); it can take up to a minute or two.
 */
export function syncBank({ refresh = false } = {}) {
  if (!syncing) {
    bankSyncingStore.set(true);
    syncing = runSync(refresh).finally(() => {
      syncing = null;
      bankSyncingStore.set(false);
    });
  }
  return syncing;
}

async function runSync(refresh: boolean): Promise<{ ok: true; added: number } | { ok: false; message: string }> {
  // The server waits up to 45 seconds a time for the bank; keep asking for a few minutes.
  for (let attempt = 0; attempt < 4; attempt++) {
    const { data, error } = await supabase.functions.invoke<{ status: 'synced' | 'still_loading'; added?: number }>('bank-sync', {
      body: { refresh: refresh && attempt === 0 },
    });
    if (error || !data) {
      const failure = await functionError(error, 'Couldn’t get your bank transactions. Please try again.');
      if (failure.code === 'not_connected') await loadBank().catch(() => {});
      return { ok: false, message: failure.message };
    }
    if (data.status === 'synced') {
      await loadBank().catch(() => {});
      bankSyncListeners.forEach((listener) => listener());
      return { ok: true, added: data.added ?? 0 };
    }
  }
  return { ok: false, message: 'Your bank is still sending your transactions. Check back in a few minutes.' };
}

const SIX_HOURS = 6 * 60 * 60 * 1000;

/** Gets the latest from the bank in the background if it's been a while (opening Transactions). */
export function syncBankIfStale() {
  const connection = bankConnectionStore.get();
  if (!isBankConnected(connection)) return;
  const last = connection?.lastSyncedAt ? Date.parse(connection.lastSyncedAt) : 0;
  if (Date.now() - last > SIX_HOURS) syncBank({ refresh: true }).catch(() => {});
}

/** Disconnects the bank. Its accounts and transactions are removed from NexGain. Returns an error message if it failed. */
export async function disconnectBank(): Promise<string | null> {
  const { error } = await supabase.functions.invoke('bank-disconnect', { body: {} });
  if (error) return (await functionError(error, 'Couldn’t disconnect your bank. Please try again.')).message;
  clearBank();
  return null;
}

/** The owner picks a different category for a bank transaction. Throws if it couldn't be saved. */
export async function setTransactionCategory(id: string, category: string) {
  const before = bankTransactionsStore.get();
  bankTransactionsStore.set((all) =>
    all.map((t) => (t.id === id ? { ...t, category, categorySource: 'owner', categoryMethod: 'owner', confidence: 1, categoryReviewDone: true } : t)),
  );
  let { error } = await supabase
    .from('bank_transactions')
    .update({ category, category_source: 'owner', category_method: 'owner', confidence: 1, category_review_done: true })
    .eq('id', id);
  // Before the AI sorting database file is run, only the category can be saved.
  if (error?.code === '42703' || error?.code === '42501') {
    ({ error } = await supabase.from('bank_transactions').update({ category, category_source: 'owner' }).eq('id', id));
  }
  if (error) {
    bankTransactionsStore.set(before);
    throw error;
  }
}

// ---------------------------------------------------------------------------
// One list for the Transactions tab: bank transactions plus expenses the owner typed in
// ---------------------------------------------------------------------------

export type TransactionItem = {
  id: string;
  date: Date;
  /** Money in positive, money out negative. */
  amount: number;
  title: string;
  subtitle: string;
  category: string;
  source: 'bank' | 'expense' | 'deposit' | 'sales';
  bank?: BankTransaction;
  expense?: Expense;
  /** source 'deposit': the booking whose card deposit this is (NexGain Bookings, paid through Stripe). */
  bookingId?: string;
};

/**
 * Money in that isn't a bank transaction: a booking deposit paid by card
 * (Stripe), or a day's sales from a connected till / online shop (Square...).
 */
export type ExtraIncome = {
  id: string;
  date: Date;
  amount: number;
  title: string;
  subtitle: string;
  source: 'deposit' | 'sales';
  bookingId?: string;
};

/**
 * Every transaction in one list, newest first. `extra`: deposits and till /
 * online sales (money in). `notes`: a different second line for some bank
 * transactions (e.g. what a payout covers).
 */
export function transactionItems(
  txns: BankTransaction[],
  accounts: BankAccount[],
  expenses: Expense[],
  extra: ExtraIncome[] = [],
  notes?: ReadonlyMap<string, string>,
): TransactionItem[] {
  const accountName = new Map(accounts.map((a) => [a.id, [a.institution, a.name].filter(Boolean).join(' ')]));
  const fromBank: TransactionItem[] = txns.map((t) => ({
    id: t.id,
    date: fromDateKey(t.date),
    amount: t.amount,
    title: t.merchant || t.description || 'Bank transaction',
    subtitle: notes?.get(t.id) ?? accountName.get(t.accountId) ?? '',
    category: t.category,
    source: 'bank',
    bank: t,
  }));
  const typedIn: TransactionItem[] = expenses.map((e) => ({
    id: `expense-${e.id}`,
    date: fromDateKey(e.date),
    amount: -e.amount,
    title: e.description || e.category,
    subtitle: 'Added by you',
    category: e.category,
    source: 'expense',
    expense: e,
  }));
  const extraIn: TransactionItem[] = extra
    .filter((d) => d.amount > 0)
    .map((d) => ({
      id: d.id,
      date: d.date,
      amount: d.amount,
      title: d.title,
      subtitle: d.subtitle,
      category: INCOME_CATEGORY,
      source: d.source,
      bookingId: d.bookingId,
    }));
  return [...fromBank, ...typedIn, ...extraIn].sort((a, b) => b.date.getTime() - a.date.getTime());
}

/** Groups transactions into sections by category: Income first, then the biggest spending, Transfers last. */
export function categorySections(items: TransactionItem[]) {
  const groups = new Map<string, TransactionItem[]>();
  for (const item of items) groups.set(item.category, [...(groups.get(item.category) ?? []), item]);
  const rank = (category: string, total: number) =>
    isIncomeCategory(category) ? -1e15 - Math.abs(total) : category === TRANSFERS_CATEGORY ? Infinity : category === PAYOUTS_CATEGORY ? 1e15 : category === 'Other' ? 1e12 : -Math.abs(total);
  return [...groups.entries()]
    .map(([category, list]) => ({
      category,
      items: list,
      total: Math.round(list.reduce((sum, i) => sum + i.amount, 0) * 100) / 100,
    }))
    .sort((a, b) => rank(a.category, a.total) - rank(b.category, b.total));
}
