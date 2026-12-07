// Tyro sales: what customers paid on the business's Tyro EFTPOS machines
// becomes a sale in NexGain (see import.ts), the same way Square and Stripe
// sales do, with ONE difference: Tyro's machines only know the amount, not the
// items, so each sale is a one-off "EFTPOS sale" (no stock or best sellers).
//
// Tyro doesn't send these sales to NexGain by itself: they're read from Tyro's
// Reporting API (GET /reporting/merchants/{mid}/transactions, one day at a
// time) when the owner taps "Sync now" and whenever the app is opened.
//
// Only sales from the EFTPOS machines the owner paired (tyro_terminals) come in.
// Amounts from Tyro are in cents. transactionLocalDateTime is the business's
// local time (no time zone), e.g. "2025-05-26T14:30:15".
import type { adminDb } from '../connections.ts';
import { tyro } from '../tyro.ts';
import { saveSale, type SaleIn } from './import.ts';

type Db = ReturnType<typeof adminDb>;

export type TyroTransaction = {
  transactionId: string | number;
  transactionLocalDateTime: string;
  transactionStatus: 'APPROVED' | 'DECLINED' | 'CANCELLED' | 'TIMED_OUT' | 'VOIDED' | 'PRE_AUTHORISED' | string;
  paymentType: 'GOODS_AND_SERVICES' | 'REFUND_GOODS_AND_SERVICES' | 'GOODS_AND_SERVICES_WITH_CASH' | 'CASH_WITHDRAWAL' | 'CREDIT_ADJUSTMENT' | string;
  tid?: string | number | null;
  card?: { type?: string | null; cardEntryMode?: string | null } | null;
  amountDetails?: {
    saleAmount?: number | null;
    refundAmount?: number | null;
    tipAmount?: number | null;
    cashOutAmount?: number | null;
    surchargeAmount?: number | null;
  } | null;
  totalAmount?: number | null;
  merchantAcquiringFee?: number | null;
  /** Set when a till (POS) started the payment on the machine. */
  integratedTransactionId?: string | null;
};

export type TransactionsPage = {
  transactions?: TyroTransaction[];
  pagination?: { page?: number; size?: number; limit?: number; total?: number };
};

const dollars = (cents: number | null | undefined) => Math.abs(Number(cents ?? 0)) / 100;

const CARD: Record<string, string> = {
  VISA: 'Visa',
  MASTERCARD: 'Mastercard',
  EFTPOS: 'EFTPOS',
  UNION_PAY: 'UnionPay',
  AMEX: 'Amex',
  JCB: 'JCB',
  DINERS: 'Diners',
};

/** "Visa (tap)", "EFTPOS (chip)", "Card". */
export function cardText(card: TyroTransaction['card']) {
  const name = (card?.type && CARD[card.type]) || 'Card';
  const mode = card?.cardEntryMode ?? '';
  const how = mode.startsWith('CONTACTLESS') ? 'tap' : mode === 'CHIP' ? 'chip' : mode === 'MANUAL' ? 'keyed' : mode.includes('MAG_STRIPE') ? 'swipe' : '';
  return how ? `${name} (${how})` : name;
}

/** How far ahead of UTC a time zone is at a moment, in ms (e.g. Brisbane +10h). */
function zoneOffset(utcMs: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(utcMs));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) - utcMs;
}

/** "2025-05-26T14:30:15" in the business's time zone -> an ISO time (UTC). */
export function localToIso(local: string, timeZone: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(local ?? '');
  if (!m) return null;
  const asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0));
  let utc = asUtc - zoneOffset(asUtc, timeZone);
  // Around a daylight-saving change the offset can differ: check once more.
  utc = asUtc - zoneOffset(utc, timeZone);
  return new Date(utc).toISOString();
}

/** Today's date ("YYYY-MM-DD") in a time zone. */
export function todayIn(timeZone: string, now = Date.now()) {
  return new Date(now + zoneOffset(now, timeZone)).toISOString().slice(0, 10);
}

/**
 * One Tyro transaction as a NexGain sale (null = not a sale: declined,
 * cancelled, cash withdrawals...). A refund on the machine is its own record
 * (Tyro doesn't say which sale it was for): total 0, refunded = the amount, so
 * the day's income goes down by it. A voided sale stays, fully refunded.
 */
export function toSale(t: TyroTransaction, timeZone: string, terminalName = ''): SaleIn | null {
  const status = t.transactionStatus;
  if (status !== 'APPROVED' && status !== 'VOIDED') return null;
  const refund = t.paymentType === 'REFUND_GOODS_AND_SERVICES';
  if (!refund && t.paymentType !== 'GOODS_AND_SERVICES' && t.paymentType !== 'GOODS_AND_SERVICES_WITH_CASH') return null;
  const soldAt = localToIso(t.transactionLocalDateTime, timeZone);
  if (!soldAt) return null;
  const a = t.amountDetails ?? {};
  // What the customer paid for the goods (with any card surcharge), not tips or cash out.
  const goods = refund ? 0 : dollars(a.saleAmount) + dollars(a.surchargeAmount);
  const refunded = refund ? dollars(a.refundAmount ?? t.totalAmount) : status === 'VOIDED' ? goods : 0;
  const tid = t.tid === null || t.tid === undefined ? '' : String(t.tid);
  const name = refund ? 'EFTPOS refund' : 'EFTPOS sale';
  return {
    source: 'tyro',
    externalId: String(t.transactionId),
    channel: 'in_person',
    paymentMethod: 'card',
    paymentDetail: cardText(t.card),
    total: goods,
    gst: 0,
    tip: refund ? 0 : dollars(a.tipAmount),
    fees: dollars(t.merchantAcquiringFee),
    refunded,
    staffName: '',
    locationName: terminalName || (tid ? `Terminal ${tid}` : ''),
    soldAt,
    description: `Tyro ${name}${tid ? ` (terminal ${tid})` : ''}`,
    // A refund's line has quantity 0, so it isn't listed as an item sold.
    lines: [{ itemKey: 'tyro:one-off', name, variation: '', sku: '', quantity: refund ? 0 : 1, total: refund ? 0 : goods, gst: 0, oneOff: true }],
  };
}

const PAGE_SIZE = 100;

/** One page of one day's transactions for a MID. */
export async function transactionsPage(db: Db, mid: string, day: string, page: number) {
  const q = new URLSearchParams({ transactionDate: day, limit: String(PAGE_SIZE), page: String(page) });
  const r = await tyro<TransactionsPage>(db, 'reporting', 'GET', `/reporting/merchants/${encodeURIComponent(mid)}/transactions?${q}`);
  const list = r.transactions ?? [];
  const total = Number(r.pagination?.total ?? list.length);
  return { transactions: list, more: list.length > 0 && page * PAGE_SIZE < total };
}

/** The next day ("YYYY-MM-DD"). */
export const nextDay = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/**
 * Saves a page of transactions for a business: only from its paired machines
 * (tids). Returns how many were saved.
 */
export async function importTransactions(db: Db, businessId: string, list: TyroTransaction[], timeZone: string, terminals: Map<string, string>) {
  let saved = 0;
  for (const t of list) {
    const tid = t.tid === null || t.tid === undefined ? '' : String(t.tid);
    if (!terminals.has(tid)) continue;
    const sale = toSale(t, timeZone, terminals.get(tid));
    if (!sale) continue;
    await saveSale(db, businessId, sale);
    saved++;
  }
  return saved;
}
