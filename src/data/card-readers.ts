// =============================================================================
//  Card readers & tills (Integrations › Card readers & tills), for Retail,
//  Café / restaurant, Booking, Entertainment & Leisure and E-commerce.
//
//  Readers: Zeller, Bank EFTPOS (via Linkly: CommBank, NAB, Westpac, ANZ...),
//  Windcave, Shift4 (Smartpay), Quest, Tyro. Tills: FPOS (its sales come in from
//  its CSV export). Connecting, payments and refunds go through the server
//  (supabase/functions/card-readers, card-reader-pay): passwords, keys and
//  pairing codes are encrypted there and never come back to the app.
//
//  The built-in till: an order (till_create_order) is paid by card on a reader
//  (card-reader-pay start, then check every 2 seconds) and / or cash
//  (till_cash). Only an approved payment pays it. The paid order is saved as a
//  sale like Square's: stock, best sellers, GST, profit and AI all see it.
//  supabase/migrations/20270108000000_card_readers.sql
// =============================================================================
import { businessStore } from '@/data/business';
import { functionError } from '@/data/connected-accounts';
import { supabase } from '@/lib/supabase';

export type ReaderProvider = 'zeller' | 'linkly' | 'windcave' | 'smartpay' | 'quest' | 'tyro';
export type ProviderKey = ReaderProvider | 'fpos';
export type LiveState = 'live' | 'test' | 'waiting';

/** Where the code or ID is on the machine (for the picture). */
export type Spot = 'screen' | 'sticker' | 'receipt' | 'app';

export type ProviderField = { key: string; label: string; hint?: string; secret?: boolean; placeholder?: string; keyboard?: 'default' | 'number-pad' };

export type ProviderInfo = {
  id: ProviderKey;
  name: string;
  /** One line under the name. */
  sub: string;
  /** Other names owners know it by (searchable). */
  aka: string[];
  spot: Spot;
  spotLabel: string;
  steps: string[];
  fields: ProviderField[];
  /** Payments from NexGain's till can be sent to it (once approved). */
  tillPayments: boolean;
};

export const BANKS = ['CommBank', 'NAB', 'Westpac', 'ANZ', 'Bendigo Bank', 'Suncorp', 'BOQ', 'St.George', 'Bank of Melbourne', 'BankSA', 'Bankwest', 'Other bank'];

export const PROVIDERS: ProviderInfo[] = [
  {
    id: 'zeller',
    name: 'Zeller',
    sub: 'Zeller Terminal',
    aka: ['zeller terminal', 'zeller pos'],
    spot: 'screen',
    spotLabel: 'Settings › About shows the serial number',
    steps: ['On the Zeller Terminal, open Settings › About.', 'Copy the serial number below.', 'Give the terminal a name, e.g. “Front counter”, and tap Connect.'],
    fields: [
      { key: 'terminalId', label: 'Terminal serial number', placeholder: 'e.g. ZT1234567' },
      { key: 'site', label: 'Site name in Zeller (optional)' },
    ],
    tillPayments: true,
  },
  {
    id: 'linkly',
    name: 'Bank EFTPOS machine (via Linkly)',
    sub: 'CommBank, NAB, Westpac, ANZ and other bank machines',
    aka: ['linkly', 'pc-eftpos', 'pceftpos', 'commbank', 'nab', 'westpac', 'anz', 'bendigo', 'suncorp', 'boq', 'st george', 'bankwest', 'albert'],
    spot: 'screen',
    spotLabel: 'The machine shows a pairing code',
    steps: [
      'Ask your bank to switch on “Linkly Cloud” for your EFTPOS machine. They give you a Linkly Cloud username and password.',
      'On the machine, choose Menu › Linkly / POS › Pair (your bank’s menu may say “Integrate” or “Cloud pairing”). It shows a pairing code.',
      'Type the username, password and the code below, then tap Connect.',
    ],
    fields: [
      { key: 'bank', label: 'Your bank' },
      { key: 'username', label: 'Linkly Cloud username' },
      { key: 'password', label: 'Linkly Cloud password', secret: true },
      { key: 'pairCode', label: 'Pairing code on the machine', keyboard: 'number-pad' },
    ],
    tillPayments: true,
  },
  {
    id: 'windcave',
    name: 'Windcave',
    sub: 'Windcave terminals (HIT cloud)',
    aka: ['payment express', 'paymark', 'windcave hit'],
    spot: 'sticker',
    spotLabel: 'The Station ID is on the sticker (or Settings › Terminal info)',
    steps: [
      'Ask Windcave support to switch on “HIT” for your terminal. They email you a HIT username and HIT key.',
      'Find the terminal’s Station ID on the sticker underneath (or in the terminal’s settings).',
      'Type them below and tap Connect.',
    ],
    fields: [
      { key: 'username', label: 'HIT username' },
      { key: 'key', label: 'HIT key', secret: true },
      { key: 'stationId', label: 'Station ID' },
    ],
    tillPayments: true,
  },
  {
    id: 'smartpay',
    name: 'Shift4 (Smartpay)',
    sub: 'Smartpay terminals in Australia & NZ (SmartConnect)',
    aka: ['smartpay', 'shift4', 'smart connect', 'smartconnect'],
    spot: 'screen',
    spotLabel: 'Menu › Config › POS Integrations › Authorise POS shows the code',
    steps: [
      'On the terminal press MENU, choose CONFIG, enter the config code, then POS INTEGRATIONS › AUTHORISE POS.',
      'It shows an 8-digit pairing code.',
      'Type the code below and tap Connect (within a few minutes, before it runs out).',
    ],
    fields: [
      { key: 'pairCode', label: 'Pairing code', keyboard: 'number-pad', placeholder: '8 digits' },
      { key: 'terminalId', label: 'Terminal ID (optional, from a receipt)' },
    ],
    tillPayments: true,
  },
  {
    id: 'quest',
    name: 'Quest',
    sub: 'Quest terminals (Quest Cloud EFTPOS)',
    aka: ['quest payment systems', 'qt850', 'eftpos air'],
    spot: 'receipt',
    spotLabel: 'The terminal ID (TID) is printed on every receipt',
    steps: ['Find the terminal ID (TID) on a receipt from the machine, or on its sticker.', 'Type it below and tap Connect.'],
    fields: [
      { key: 'terminalId', label: 'Terminal ID (TID)' },
      { key: 'merchantId', label: 'Merchant ID (optional)' },
    ],
    tillPayments: true,
  },
  {
    id: 'tyro',
    name: 'Tyro',
    sub: 'Your Tyro machines, for payments from the NexGain till',
    aka: ['tyro pro', 'tyro eftpos'],
    spot: 'app',
    spotLabel: 'Uses the Tyro machines you paired in Integrations › Tyro',
    steps: [
      'Connect Tyro and pair your machine in Integrations › Sales & payments › Tyro (if you haven’t yet).',
      'On the Tyro machine: Settings › POS Pairing › Mode › Integrated.',
      'Choose the machine below and tap Connect.',
    ],
    fields: [{ key: 'tid', label: 'Tyro machine (TID)' }],
    tillPayments: true,
  },
  {
    id: 'fpos',
    name: 'FPOS (Future POS)',
    sub: 'Your FPOS till: upload its sales, matched to your card payments',
    aka: ['future pos', 'fpos till'],
    spot: 'app',
    spotLabel: 'FPOS › Reports › Sales › Export (CSV)',
    steps: [
      'FPOS has no connection for other apps, so its sales come in from its sales export.',
      'Choose which card reader your FPOS uses (connect it here first if it’s Linkly, Windcave, Smartpay, Tyro, Zeller or Quest).',
      'In FPOS: Reports › Sales (by item) › Export as CSV. Upload the file below whenever you like (uploading it again never doubles anything).',
    ],
    fields: [],
    tillPayments: false,
  },
];

export const providerInfo = (id: string) => PROVIDERS.find((p) => p.id === id);

/** Search: by name, bank or other names. */
export function searchProviders(q: string) {
  const w = q.trim().toLowerCase();
  if (!w) return PROVIDERS;
  return PROVIDERS.filter((p) => `${p.name} ${p.sub} ${p.aka.join(' ')}`.toLowerCase().includes(w));
}

export const STATE_LABEL: Record<LiveState, string> = { live: 'Live', test: 'Test mode', waiting: 'Waiting on approval' };

// ---------------------------------------------------------------------------
// Readers
// ---------------------------------------------------------------------------

export type CardReader = {
  id: string;
  provider: ProviderKey;
  name: string;
  status: 'connected' | 'waiting_approval' | 'error' | 'disconnected';
  terminalId: string;
  details: Record<string, unknown>;
  lastTestedAt: string | null;
  lastError: string;
};

type Row = Record<string, unknown>;
const readerFrom = (r: Row): CardReader => ({
  id: String(r.id),
  provider: r.provider as ProviderKey,
  name: String(r.name ?? ''),
  status: r.status as CardReader['status'],
  terminalId: String(r.terminal_id ?? ''),
  details: (r.details ?? {}) as Record<string, unknown>,
  lastTestedAt: (r.last_tested_at as string | null) ?? null,
  lastError: String(r.last_error ?? ''),
});

export async function loadReaders(): Promise<CardReader[]> {
  const biz = businessStore.get()?.id;
  if (!biz) return [];
  const { data } = await supabase.from('card_readers').select('*').eq('business_id', biz).neq('status', 'disconnected').order('created_at');
  return ((data ?? []) as Row[]).map(readerFrom);
}

async function fn<T>(name: string, body: Record<string, unknown>): Promise<{ data: T | null; error: string | null }> {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) return { data: null, error: (await functionError(error, 'Something went wrong. Please try again.')).message };
  return { data: data as T, error: null };
}

export const loadProviderStates = () => fn<{ states: Record<ProviderKey, LiveState> }>('card-readers', { action: 'status' });
export const connectReader = (provider: ReaderProvider, name: string, fields: Record<string, string>) => fn<{ reader: Row; message: string }>('card-readers', { action: 'connect', provider, name, fields });
export const addFposTill = (name: string, cardReaderId: string | null, cardProvider: string) => fn<{ reader: Row }>('card-readers', { action: 'fpos', name, cardReaderId, cardProvider });
export const testReader = (readerId: string) => fn<{ ok: boolean; waiting?: boolean; message: string }>('card-readers', { action: 'test', readerId });
export const renameReader = (readerId: string, name: string) => fn<{ ok: boolean }>('card-readers', { action: 'rename', readerId, name });
export const disconnectReader = (readerId: string) => fn<{ ok: boolean }>('card-readers', { action: 'disconnect', readerId });
export const requestReader = (name: string) => fn<{ ok: boolean }>('card-readers', { action: 'request', name });

/** The Tyro machines paired in Integrations › Tyro (to add to the till). */
export async function loadTyroTerminals() {
  const biz = businessStore.get()?.id;
  if (!biz) return [];
  const { data } = await supabase.from('tyro_terminals').select('tid, name').eq('business_id', biz);
  return ((data ?? []) as { tid: string; name: string }[]).map((t) => ({ tid: t.tid, name: t.name || `Tyro ${t.tid}` }));
}

// ---------------------------------------------------------------------------
// The till
// ---------------------------------------------------------------------------

export type TillLine = { key: string; menuItemId?: string | null; variantId?: string | null; name: string; variation: string; sku: string; quantity: number; unitPrice: number };
export const lineTotal = (l: Pick<TillLine, 'quantity' | 'unitPrice'>) => Math.round(l.quantity * l.unitPrice * 100) / 100;
export const cartTotal = (lines: Pick<TillLine, 'quantity' | 'unitPrice'>[]) => Math.round(lines.reduce((t, l) => t + lineTotal(l), 0) * 100) / 100;

/** Adds one of an item (or one more if it's already in the cart). */
export function addToCart(lines: TillLine[], item: Omit<TillLine, 'quantity'>): TillLine[] {
  const found = lines.find((l) => l.key === item.key);
  if (found) return lines.map((l) => (l.key === item.key ? { ...l, quantity: l.quantity + 1 } : l));
  return [...lines, { ...item, quantity: 1 }];
}

export type TillOrder = { id: string; number: number; total: number };
export async function createTillOrder(lines: TillLine[], opts: { note?: string; bookingId?: string | null } = {}): Promise<TillOrder | { error: string }> {
  if (!lines.length) return { error: 'Add at least one item.' };
  const { data, error } = await supabase.rpc('till_create_order', {
    p: {
      note: opts.note ?? '',
      booking_id: opts.bookingId ?? null,
      lines: lines.map((l) => ({ menu_item_id: l.menuItemId ?? null, variant_id: l.variantId ?? null, name: l.name, variation: l.variation, sku: l.sku, quantity: l.quantity, unit_price: l.unitPrice })),
    },
  });
  if (error) return { error: friendly(error.message) };
  const r = data as Row;
  return { id: String(r.id), number: Number(r.number), total: Number(r.total) };
}

export type Payment = {
  id: string;
  tillOrderId: string;
  provider: ReaderProvider | 'cash';
  kind: 'purchase' | 'refund';
  amount: number;
  surcharge: number;
  tip: number;
  status: 'pending' | 'approved' | 'declined' | 'cancelled' | 'unknown' | 'error';
  cardType: string;
  last4: string;
  approvalCode: string;
  terminalId: string;
  message: string;
  question: { id: string; text: string; options: string[] } | null;
  createdAt: string;
};
export const paymentFrom = (r: Row): Payment => ({
  id: String(r.id),
  tillOrderId: String(r.till_order_id),
  provider: r.provider as Payment['provider'],
  kind: r.kind as Payment['kind'],
  amount: Number(r.amount) || 0,
  surcharge: Number(r.surcharge) || 0,
  tip: Number(r.tip) || 0,
  status: r.status as Payment['status'],
  cardType: String(r.card_type ?? ''),
  last4: String(r.last4 ?? ''),
  approvalCode: String(r.approval_code ?? ''),
  terminalId: String(r.terminal_id ?? ''),
  message: String(r.message ?? ''),
  question: ((r.raw as Row | null)?.question as Payment['question']) ?? null,
  createdAt: String(r.created_at ?? ''),
});
export const isWaiting = (p: Pick<Payment, 'status'>) => p.status === 'pending' || p.status === 'unknown';

export type OrderState = { status: 'open' | 'paid' | 'cancelled' | 'refunded' | 'part_refunded'; paidAmount: number; refunded: number; total: number };
const orderState = (r: Row | null | undefined): OrderState | null =>
  r ? { status: r.status as OrderState['status'], paidAmount: Number(r.paid_amount) || 0, refunded: Number(r.refunded) || 0, total: Number(r.total) || 0 } : null;

export async function startCardPayment(orderId: string, readerId: string, amount: number) {
  const r = await fn<{ payment: Row | null; error?: string; waiting?: boolean; paymentId?: string }>('card-reader-pay', { action: 'start', orderId, readerId, amount });
  return { payment: r.data?.payment ? paymentFrom(r.data.payment) : null, error: r.error ?? r.data?.error ?? null };
}
export async function checkCardPayment(paymentId: string) {
  const r = await fn<{ payment: Row; order: Row }>('card-reader-pay', { action: 'check', paymentId });
  return { payment: r.data?.payment ? paymentFrom(r.data.payment) : null, order: orderState(r.data?.order), error: r.error };
}
export const cancelCardPayment = (paymentId: string) => fn<{ payment: Row; error?: string }>('card-reader-pay', { action: 'cancel', paymentId });
export const answerCardPrompt = (paymentId: string, decisionId: string, answer: string) => fn<{ payment: Row }>('card-reader-pay', { action: 'answer', paymentId, decisionId, answer });
export async function refundCardPayment(paymentId: string, amount: number) {
  const r = await fn<{ payment: Row | null; error?: string }>('card-reader-pay', { action: 'refund', paymentId, amount });
  return { payment: r.data?.payment ? paymentFrom(r.data.payment) : null, error: r.error ?? r.data?.error ?? null };
}

export async function payCash(orderId: string, amount: number, refund = false): Promise<OrderState | { error: string }> {
  const { data, error } = await supabase.rpc('till_cash', { p_order: orderId, p_amount: amount, p_refund: refund });
  if (error) return { error: friendly(error.message) };
  return orderState(data as Row) ?? { error: 'Couldn’t save it.' };
}
export async function cancelTillOrder(orderId: string) {
  const { error } = await supabase.rpc('till_cancel_order', { p_order: orderId });
  return error ? friendly(error.message) : null;
}

export type TillOrderDetail = { id: string; number: number; status: OrderState['status']; total: number; paidAmount: number; refunded: number; createdAt: string; lines: { name: string; quantity: number; total: number }[]; payments: Payment[] };
export async function loadTillOrders(limit = 30): Promise<TillOrderDetail[]> {
  const biz = businessStore.get()?.id;
  if (!biz) return [];
  const { data } = await supabase
    .from('till_orders')
    .select('id, number, status, total, paid_amount, refunded, created_at, till_order_lines (name, quantity, total, sort), card_payments (*)')
    .eq('business_id', biz)
    .order('created_at', { ascending: false })
    .limit(limit);
  return ((data ?? []) as Row[]).map((o) => ({
    id: String(o.id),
    number: Number(o.number),
    status: o.status as OrderState['status'],
    total: Number(o.total),
    paidAmount: Number(o.paid_amount),
    refunded: Number(o.refunded),
    createdAt: String(o.created_at),
    lines: ((o.till_order_lines ?? []) as Row[]).map((l) => ({ name: String(l.name), quantity: Number(l.quantity), total: Number(l.total) })),
    payments: ((o.card_payments ?? []) as Row[]).map(paymentFrom).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
  }));
}

/** How much of an approved card payment can still be refunded. */
export const refundableOf = (p: Payment, all: Payment[]) =>
  Math.max(0, Math.round((p.amount - all.filter((x) => x.kind === 'refund' && x.status === 'approved' && x.provider === p.provider).reduce((t, x) => t + x.amount, 0)) * 100) / 100);

/** "Visa ••4242 · approval 123456" */
export const paymentLine = (p: Payment) =>
  p.provider === 'cash' ? 'Cash' : [`${p.cardType || 'Card'}${p.last4 ? ` ••${p.last4}` : ''}`, p.approvalCode ? `approval ${p.approvalCode}` : '', p.terminalId ? `terminal ${p.terminalId}` : ''].filter(Boolean).join(' · ');

// ---------------------------------------------------------------------------
// Unmatched payments (another till + a card reader)
// ---------------------------------------------------------------------------

export type Unmatched = { id: string; source: string; total: number; soldAt: string; terminalId: string; paymentDetail: string; state: 'ambiguous' | 'unmatched'; candidates: { id: string; source: string; total: number; soldAt: string; summary: string; terminalId: string }[] };
export async function loadUnmatchedPayments(): Promise<Unmatched[]> {
  const { data, error } = await supabase.rpc('pos_unmatched_payments');
  if (error) return [];
  return ((data ?? []) as Row[]).map((r) => ({
    id: String(r.id),
    source: String(r.source),
    total: Number(r.total),
    soldAt: String(r.soldAt),
    terminalId: String(r.terminalId ?? ''),
    paymentDetail: String(r.paymentDetail ?? ''),
    state: r.state as Unmatched['state'],
    candidates: ((r.candidates ?? []) as Row[]).map((c) => ({ id: String(c.id), source: String(c.source), total: Number(c.total), soldAt: String(c.soldAt), summary: String(c.summary ?? ''), terminalId: String(c.terminalId ?? '') })),
  }));
}
export async function linkPayment(paymentId: string, tillSaleId: string | null) {
  const { error } = await supabase.rpc('pos_link_payment', { p_payment: paymentId, p_till: tillSaleId });
  return error ? friendly(error.message) : null;
}

// ---------------------------------------------------------------------------
// CSV uploads (FPOS sales export, or a card reader's transaction report)
// ---------------------------------------------------------------------------

/** Splits CSV text into rows (quotes, commas and new lines inside quotes handled). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const t = text.replace(/^﻿/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) {
      if (c === '"' && t[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',' || c === ';' || c === '\t') {
      row.push(cell.trim());
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((x) => x !== '')) rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  row.push(cell.trim());
  if (row.some((x) => x !== '')) rows.push(row);
  return rows;
}

export type CsvField = 'date' | 'time' | 'reference' | 'item' | 'quantity' | 'amount' | 'gst' | 'tip' | 'payment' | 'card' | 'terminal' | 'staff' | 'sku';
export const CSV_FIELD_LABEL: Record<CsvField, string> = {
  date: 'Date (or date & time)',
  time: 'Time',
  reference: 'Receipt / transaction number',
  item: 'Item name',
  quantity: 'Quantity',
  amount: 'Amount',
  gst: 'GST',
  tip: 'Tip',
  payment: 'Payment type (card / cash)',
  card: 'Card type',
  terminal: 'Terminal / register',
  staff: 'Staff',
  sku: 'SKU / PLU',
};
const GUESS: Record<CsvField, RegExp> = {
  date: /^(date|date ?time|transaction ?date|sale ?date|created|timestamp)$/i,
  time: /^(time|transaction ?time|sale ?time)$/i,
  reference: /(receipt|invoice|docket|transaction|txn|order|sale) ?(no|number|#|id|ref)|^(reference|ref|rrn|stan)$/i,
  item: /^(item|item ?name|product|product ?name|description|plu ?name)$/i,
  quantity: /^(qty|quantity|units|count)$/i,
  amount: /^(amount|total|sale ?total|line ?total|value|net|gross|price ?inc|amount ?\(inc|purchase ?amount|transaction ?amount)/i,
  gst: /^(gst|tax|gst ?amount|tax ?amount)$/i,
  tip: /^(tip|tips|gratuity)$/i,
  payment: /^(payment|payment ?type|tender|tender ?type|media|method)$/i,
  card: /^(card|card ?type|scheme|card ?scheme)$/i,
  terminal: /(terminal|register|tid|station|device|lane)/i,
  staff: /^(staff|clerk|user|operator|server|cashier)$/i,
  sku: /^(sku|plu|barcode|item ?code|product ?code)$/i,
};

/** Guesses which column is which from the header row (the owner confirms or changes it). */
export function guessColumns(header: string[]): Partial<Record<CsvField, number>> {
  const out: Partial<Record<CsvField, number>> = {};
  (Object.keys(GUESS) as CsvField[]).forEach((f) => {
    const i = header.findIndex((h, n) => GUESS[f].test(h.trim()) && !Object.values(out).includes(n));
    if (i >= 0) out[f] = i;
  });
  return out;
}

const money = (v: string | undefined) => {
  const n = Number(String(v ?? '').replace(/[$,\s]/g, '').replace(/^\((.*)\)$/, '-$1'));
  return Number.isFinite(n) ? n : 0;
};

/** "27/12/2026 1:05 PM", "2026-12-27 13:05", "27-12-2026" + "13:05" -> ISO (Australian day/month order). */
export function parseWhen(date: string, time = ''): string | null {
  const t = `${date} ${time}`.trim();
  const iso = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  const au = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:,?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]\.?m\.?)?)?/i);
  let y: number, mo: number, d: number, h = 12, mi = 0, s = 0;
  if (iso) {
    [y, mo, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    if (iso[4]) [h, mi, s] = [Number(iso[4]), Number(iso[5]), Number(iso[6] ?? 0)];
  } else if (au) {
    [d, mo, y] = [Number(au[1]), Number(au[2]), Number(au[3])];
    if (y < 100) y += 2000;
    if (au[4]) {
      [h, mi, s] = [Number(au[4]), Number(au[5]), Number(au[6] ?? 0)];
      const ap = (au[7] ?? '').toLowerCase();
      if (ap.startsWith('p') && h < 12) h += 12;
      if (ap.startsWith('a') && h === 12) h = 0;
    }
  } else return null;
  const when = new Date(y, mo - 1, d, h, mi, s);
  return Number.isNaN(when.getTime()) || mo > 12 || d > 31 ? null : when.toISOString();
}

export type ImportSale = { external_id: string; sold_at: string; total: number; gst: number | null; tip: number; payment_method: string; payment_detail: string; terminal_id: string; staff_name: string; lines: { name: string; sku: string; quantity: number; total: number }[] };

/**
 * Turns the CSV rows into sales. FPOS (items): rows with the same receipt number
 * are one sale. Card reports: one row per payment (amount only).
 */
export function rowsToSales(rows: string[][], map: Partial<Record<CsvField, number>>, kind: 'till' | 'card'): { sales: ImportSale[]; skipped: number } {
  const get = (r: string[], f: CsvField) => (map[f] === undefined ? '' : (r[map[f]!] ?? '').trim());
  const groups = new Map<string, ImportSale>();
  let skipped = 0;
  rows.forEach((r, i) => {
    const when = parseWhen(get(r, 'date'), get(r, 'time'));
    const amount = money(get(r, 'amount'));
    if (!when || amount === 0) {
      skipped++;
      return;
    }
    const ref = get(r, 'reference') || (kind === 'card' ? `${when}|${amount}|${get(r, 'terminal')}|${i}` : `${when}|${get(r, 'terminal')}`);
    const pay = get(r, 'payment').toLowerCase();
    const sale =
      groups.get(ref) ??
      ({
        external_id: ref.slice(0, 200),
        sold_at: when,
        total: 0,
        gst: map.gst === undefined ? null : 0,
        tip: 0,
        payment_method: /cash/.test(pay) ? 'cash' : pay && !/card|eftpos|visa|master|amex|credit|debit|tap/.test(pay) ? 'other' : 'card',
        payment_detail: get(r, 'card').slice(0, 100),
        terminal_id: get(r, 'terminal').slice(0, 64),
        staff_name: get(r, 'staff').slice(0, 100),
        lines: [],
      } as ImportSale);
    sale.total = Math.round((sale.total + amount) * 100) / 100;
    if (sale.gst !== null) sale.gst = Math.round((sale.gst + money(get(r, 'gst'))) * 100) / 100;
    sale.tip = Math.round((sale.tip + money(get(r, 'tip'))) * 100) / 100;
    if (kind === 'till' && get(r, 'item')) sale.lines.push({ name: get(r, 'item').slice(0, 200), sku: get(r, 'sku').slice(0, 100), quantity: money(get(r, 'quantity')) || 1, total: amount });
    groups.set(ref, sale);
  });
  return { sales: [...groups.values()].filter((s) => s.total !== 0), skipped };
}

export async function importSales(source: 'fpos' | ReaderProvider, sales: ImportSale[]): Promise<{ added: number } | { error: string }> {
  let added = 0;
  for (let i = 0; i < sales.length; i += 500) {
    const { data, error } = await supabase.rpc('pos_import_rows', { p_source: source, p_sales: sales.slice(i, i + 500) });
    if (error) return { error: friendly(error.message) };
    added += Number(data) || 0;
  }
  return { added };
}

function friendly(m: string) {
  if (/does not exist|schema cache|Could not find the function/i.test(m)) return 'Run the latest database update (20270108000000_card_readers.sql) first.';
  return m.replace(/^.*?ERROR:\s*/i, '').slice(0, 200);
}
