// NexGain Retail: invoices from suppliers and manufacturers (the Invoices
// section of Notifications).
//
// Found in the owner's connected email by the retail-invoices Edge Function
// (emails from a supplier saved in the app, read by the AI), linked to the
// stock order they're for where possible. Each shows the supplier, invoice
// number, amount, due date and Unpaid / Paid / Overdue. "Pay invoice" only
// shows how to pay (NexGain never pays anything). "Mark as paid" records an
// expense under Stock purchases (it shows in Transactions).
// Reminders: 3 days before an unpaid invoice is due, and once when it's
// overdue (retail_invoice_reminders() in the database).
// See supabase/migrations/20261202000100_retail_supplier_invoices.sql.
import { useEffect } from 'react';

import { businessStore, useBusiness } from '@/data/business';
import { connectedAccountsStore, emailAccounts, functionError } from '@/data/connected-accounts';
import { loadExpenses } from '@/data/finance';
import { createStore } from '@/data/store';
import { systemOf } from '@/data/systems';
import { supabase } from '@/lib/supabase';

/** How to pay, as printed on the invoice (only what was found). */
export type InvoicePayment = {
  accountName?: string;
  bankName?: string;
  bsb?: string;
  accountNumber?: string;
  payId?: string;
  bpayBiller?: string;
  bpayRef?: string;
  iban?: string;
  swift?: string;
  reference?: string;
  /** A https link to pay online. */
  link?: string;
  other?: string;
};

export type SupplierInvoice = {
  id: string;
  supplierId: string | null;
  orderId: string | null;
  fromEmail: string;
  subject: string;
  receivedAt: string;
  supplierName: string;
  invoiceNumber: string;
  amount: number | null;
  currency: string;
  /** "YYYY-MM-DD" */
  invoiceDate: string | null;
  /** "YYYY-MM-DD" */
  dueDate: string | null;
  payment: InvoicePayment;
  filePath: string | null;
  fileType: 'pdf' | 'image' | null;
  status: 'unpaid' | 'paid';
  paidAt: string | null;
  expenseId: string | null;
  /** false = new (not opened yet). */
  seen: boolean;
};

/** What the owner sees: Unpaid, Paid, or Overdue (unpaid and past its due date). */
export type InvoiceState = 'unpaid' | 'paid' | 'overdue';

export const INVOICE_STATE_LABELS: Record<InvoiceState, string> = { unpaid: 'Unpaid', paid: 'Paid', overdue: 'Overdue' };

/** The category "Mark as paid" records the expense under (Stock / Materials for a shop). */
export const INVOICE_EXPENSE_CATEGORY = 'Stock purchases';

const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function invoiceState(i: Pick<SupplierInvoice, 'status' | 'dueDate'>, today = new Date()): InvoiceState {
  if (i.status === 'paid') return 'paid';
  return i.dueDate && i.dueDate < dayKey(today) ? 'overdue' : 'unpaid';
}

/** Whole days until it's due (negative = overdue), or null with no due date. */
export function daysUntilDue(i: Pick<SupplierInvoice, 'dueDate'>, today = new Date()) {
  if (!i.dueDate) return null;
  const [y, m, d] = i.dueDate.split('-').map(Number);
  const due = new Date(y, m - 1, d).getTime();
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  return Math.round((due - start) / 86_400_000);
}

/** "Due in 3 days", "Due today", "4 days overdue", "Paid 12 Dec 2026". */
export function dueText(i: SupplierInvoice, today = new Date()) {
  if (i.status === 'paid') return i.paidAt ? `Paid ${dateText(i.paidAt.slice(0, 10))}` : 'Paid';
  const days = daysUntilDue(i, today);
  if (days === null) return 'No due date';
  if (days < 0) return `${-days} day${days === -1 ? '' : 's'} overdue`;
  if (days === 0) return 'Due today';
  if (days === 1) return 'Due tomorrow';
  return days <= 14 ? `Due in ${days} days` : `Due ${dateText(i.dueDate)}`;
}

/** "15 Dec 2026" for "2026-12-15". */
export function dateText(key: string | null) {
  if (!key) return '—';
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
}

/** The payment details as label / value pairs, in a sensible order (only those found). */
export function paymentLines(p: InvoicePayment): { label: string; value: string }[] {
  const lines: [string, string | undefined][] = [
    ['Account name', p.accountName],
    ['Bank', p.bankName],
    ['BSB', p.bsb],
    ['Account number', p.accountNumber],
    ['PayID', p.payId],
    ['BPAY biller code', p.bpayBiller],
    ['BPAY reference', p.bpayRef],
    ['IBAN', p.iban],
    ['SWIFT / BIC', p.swift],
    ['Payment reference', p.reference],
  ];
  return lines.filter((l): l is [string, string] => !!l[1]).map(([label, value]) => ({ label, value }));
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

type Row = {
  id: string;
  supplier_id: string | null;
  order_id: string | null;
  from_email: string;
  subject: string;
  received_at: string;
  supplier_name: string;
  invoice_number: string;
  amount: number | string | null;
  currency: string;
  invoice_date: string | null;
  due_date: string | null;
  payment: InvoicePayment | null;
  file_path: string | null;
  file_type: 'pdf' | 'image' | null;
  status: 'unpaid' | 'paid';
  paid_at: string | null;
  expense_id: string | null;
  seen: boolean;
};

const COLUMNS =
  'id, supplier_id, order_id, from_email, subject, received_at, supplier_name, invoice_number, amount, currency, invoice_date, due_date, payment, file_path, file_type, status, paid_at, expense_id, seen';

const fromRow = (r: Row): SupplierInvoice => ({
  id: r.id,
  supplierId: r.supplier_id,
  orderId: r.order_id,
  fromEmail: r.from_email,
  subject: r.subject,
  receivedAt: r.received_at,
  supplierName: r.supplier_name,
  invoiceNumber: r.invoice_number,
  amount: r.amount === null ? null : Number(r.amount),
  currency: r.currency,
  invoiceDate: r.invoice_date,
  dueDate: r.due_date,
  payment: r.payment ?? {},
  filePath: r.file_path,
  fileType: r.file_type,
  status: r.status,
  paidAt: r.paid_at,
  expenseId: r.expense_id,
  seen: r.seen,
});

export const supplierInvoicesStore = createStore<SupplierInvoice[]>([]);
export const useSupplierInvoices = () => supplierInvoicesStore.use();

/** The email check: what happened last time (for the Invoices section). */
export type CheckState =
  | { status: 'idle' | 'checking' }
  | { status: 'ok'; found: number; at: number }
  | { status: 'not_connected' | 'needs_permission' | 'no_suppliers'; email?: string }
  | { status: 'error'; message: string };
export const invoiceCheckStore = createStore<CheckState>({ status: 'idle' });
export const useInvoiceCheck = () => invoiceCheckStore.use();

export async function loadSupplierInvoices() {
  const id = businessStore.get()?.id;
  if (!id) return;
  const { data, error } = await supabase
    .from('supplier_invoices')
    .select(COLUMNS)
    .eq('business_id', id)
    .eq('is_invoice', true)
    .order('received_at', { ascending: false });
  // Before the database update is run there are none.
  if (error) return;
  supplierInvoicesStore.set((data as Row[]).map(fromRow));
}

/** Due-soon and overdue reminders (each sent once, in Notifications). */
export async function sendInvoiceReminders() {
  await supabase.rpc('retail_invoice_reminders').then(
    () => undefined,
    () => undefined,
  );
}

/** How often the email is checked on its own (opening the app or Notifications); "Check email" checks straight away. */
const CHECK_EVERY_MS = 15 * 60_000;
let lastCheck = 0;

/** Looks in the connected email for new invoices from suppliers. */
export async function checkEmailForInvoices({ force = false } = {}): Promise<CheckState> {
  if (!force && Date.now() - lastCheck < CHECK_EVERY_MS) return invoiceCheckStore.get();
  if (invoiceCheckStore.get().status === 'checking') return invoiceCheckStore.get();
  // No Gmail / Outlook connected: nothing to check (the card offers to connect one).
  if (emailAccounts(connectedAccountsStore.get()).length === 0) {
    const state: CheckState = { status: 'not_connected' };
    invoiceCheckStore.set(state);
    return state;
  }
  lastCheck = Date.now();
  invoiceCheckStore.set({ status: 'checking' });
  const { data, error } = await supabase.functions.invoke<{ status: string; found?: number; email?: string }>('retail-invoices', { body: {} });
  let state: CheckState;
  if (error || !data) {
    const failure = await functionError(error, 'Couldn’t check your email for invoices. Please try again.');
    // The retail-invoices function isn't deployed yet (404), or its AI key isn't set (not_set_up).
    const notDeployed = /not.?found|404/i.test(`${failure.code ?? ''} ${failure.message}`);
    if (notDeployed || failure.code === 'not_set_up') {
      if (__DEV__) {
        console.warn(
          notDeployed
            ? 'retail-invoices: the Edge Function isn’t deployed. Run: npx supabase functions deploy retail-invoices'
            : 'retail-invoices: ANTHROPIC_API_KEY isn’t set. Run: npx supabase secrets set ANTHROPIC_API_KEY=...',
        );
      }
      state = { status: 'error', message: 'Finding invoices is still being switched on. Please try again later.' };
    } else {
      state = { status: 'error', message: failure.message };
    }
  } else if (data.status === 'ok') {
    state = { status: 'ok', found: data.found ?? 0, at: Date.now() };
  } else if (data.status === 'not_connected' || data.status === 'needs_permission' || data.status === 'no_suppliers') {
    state = { status: data.status, email: data.email };
  } else {
    state = { status: 'error', message: 'Couldn’t check your email for invoices. Please try again.' };
  }
  invoiceCheckStore.set(state);
  await loadSupplierInvoices();
  await sendInvoiceReminders();
  return state;
}

/** Loads the invoices for a NexGain Retail owner, keeps them up to date, and checks the email now and then. */
export function useSupplierInvoicesSync() {
  const business = useBusiness();
  const id = business?.id ?? null;
  const retail = systemOf(business) === 'retail';
  useEffect(() => {
    if (!id || !retail) return;
    loadSupplierInvoices().then(sendInvoiceReminders);
    checkEmailForInvoices();
    const channel = supabase
      .channel(`supplier-invoices-${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'supplier_invoices', filter: `business_id=eq.${id}` }, () => loadSupplierInvoices())
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
      supplierInvoicesStore.set([]);
    };
  }, [id, retail]);
}

// ---------------------------------------------------------------------------
// Changing
// ---------------------------------------------------------------------------

const patch = (id: string, changes: Partial<SupplierInvoice>) =>
  supplierInvoicesStore.set((all) => all.map((i) => (i.id === id ? { ...i, ...changes } : i)));

/** Opened: no longer counted as new. */
export async function markInvoiceSeen(id: string) {
  patch(id, { seen: true });
  await supabase.from('supplier_invoices').update({ seen: true }).eq('id', id);
}

/** The owner corrects what the AI read. Returns an error message, or null. */
export async function updateInvoiceDetails(
  id: string,
  d: { invoiceNumber: string; amount: number | null; dueDate: string | null; supplierId: string | null; orderId: string | null },
): Promise<string | null> {
  if (d.amount !== null && (!Number.isFinite(d.amount) || d.amount < 0)) return 'Enter the amount as a number, e.g. 1250.00.';
  if (d.dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(d.dueDate)) return 'Choose a due date.';
  const { error } = await supabase
    .from('supplier_invoices')
    .update({
      invoice_number: d.invoiceNumber.trim().slice(0, 60),
      amount: d.amount === null ? null : Math.round(d.amount * 100) / 100,
      due_date: d.dueDate,
      supplier_id: d.supplierId,
      order_id: d.orderId,
      // A new due date: remind again.
      due_reminded_at: null,
      overdue_notified_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id);
  if (error) return 'Couldn’t save the changes. Please try again.';
  patch(id, { invoiceNumber: d.invoiceNumber.trim(), amount: d.amount, dueDate: d.dueDate, supplierId: d.supplierId, orderId: d.orderId });
  await sendInvoiceReminders();
  return null;
}

/**
 * "Mark as paid": records the payment as an expense (Stock purchases, dated
 * today, with the invoice attached as its receipt) so it shows in
 * Transactions, and marks the invoice Paid. Returns an error message, or null.
 */
export async function markInvoicePaid(invoice: SupplierInvoice, supplierName: string): Promise<string | null> {
  const businessId = businessStore.get()?.id;
  if (!businessId) return 'Your business hasn’t loaded yet.';
  if (invoice.amount === null) return 'Add the invoice amount first (Edit details), so the expense is recorded correctly.';
  // "Invoice INV-1042 – Apparel Co."
  const description = [invoice.invoiceNumber ? `Invoice ${invoice.invoiceNumber}` : 'Supplier invoice', supplierName].filter(Boolean).join(' – ');
  const { data: expense, error } = await supabase
    .from('expenses')
    .insert({
      business_id: businessId,
      date: dayKey(new Date()),
      amount: invoice.amount,
      category: INVOICE_EXPENSE_CATEGORY,
      description: description.slice(0, 200),
      receipt_path: invoice.filePath,
      updated_at: new Date().toISOString(),
    })
    .select('id')
    .single<{ id: string }>();
  if (error) return 'Couldn’t record the payment. Please try again.';
  const paidAt = new Date().toISOString();
  const { error: updateError } = await supabase
    .from('supplier_invoices')
    .update({ status: 'paid', paid_at: paidAt, expense_id: expense.id, seen: true, updated_at: paidAt })
    .eq('id', invoice.id);
  if (updateError) {
    await supabase.from('expenses').delete().eq('id', expense.id);
    return 'Couldn’t mark it as paid. Please try again.';
  }
  patch(invoice.id, { status: 'paid', paidAt, expenseId: expense.id, seen: true });
  await loadExpenses().catch(() => {});
  return null;
}

/** Undo "Mark as paid": the expense it recorded is removed. Returns an error message, or null. */
export async function markInvoiceUnpaid(invoice: SupplierInvoice): Promise<string | null> {
  if (invoice.expenseId) {
    const { error } = await supabase.from('expenses').delete().eq('id', invoice.expenseId);
    if (error) return 'Couldn’t remove the expense. Please try again.';
  }
  const { error } = await supabase
    .from('supplier_invoices')
    .update({ status: 'unpaid', paid_at: null, expense_id: null, updated_at: new Date().toISOString() })
    .eq('id', invoice.id);
  if (error) return 'Couldn’t change it back to unpaid. Please try again.';
  patch(invoice.id, { status: 'unpaid', paidAt: null, expenseId: null });
  await loadExpenses().catch(() => {});
  return null;
}

/** "Not an invoice": hidden from the list (the email isn't read again). Returns an error message, or null. */
export async function hideInvoice(id: string): Promise<string | null> {
  const { error } = await supabase.from('supplier_invoices').update({ is_invoice: false, seen: true }).eq('id', id);
  if (error) return 'Couldn’t remove it. Please try again.';
  supplierInvoicesStore.set((all) => all.filter((i) => i.id !== id));
  return null;
}

/** A private link to the invoice file (works for 10 minutes). */
export async function invoiceFileUrl(path: string) {
  const { data, error } = await supabase.storage.from('business-files').createSignedUrl(path, 600);
  if (error) throw error;
  return data.signedUrl;
}
