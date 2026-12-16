// NexGain E-commerce: Wholesale (stockists, price lists with minimum order
// quantities, wholesale orders and invoices with payment terms) and
// Subscriptions (subscribers, renewals, failed payments, MRR). Part 7.
import { businessStore } from '@/data/business';
import { formatMoney } from '@/data/payroll';
import { supabase } from '@/lib/supabase';

import { createManualOrder } from './ecommerce';
import { friendlyError, records } from './records';

export type PriceList = { id: string | null; name: string; percentOff: number; minOrderValue: number; notes: string };
export const priceLists = records<PriceList>('ec_price_lists', { numeric: ['percentOff', 'minOrderValue'], order: 'name' });

export type PriceListItem = { priceListId: string; variantId: string; price: number; moq: number };
export async function loadPriceListItems(): Promise<PriceListItem[]> {
  const biz = businessStore.get()?.id;
  if (!biz) return [];
  const { data } = await supabase.from('ec_price_list_items').select('price_list_id, variant_id, price, moq').eq('business_id', biz).limit(20000);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({ priceListId: String(r.price_list_id), variantId: String(r.variant_id), price: Number(r.price), moq: Number(r.moq) || 1 }));
}
export async function savePriceListItem(i: PriceListItem | { priceListId: string; variantId: string; remove: true }) {
  const biz = businessStore.get()?.id;
  if (!biz) return 'Please log in again.';
  const res =
    'remove' in i
      ? await supabase.from('ec_price_list_items').delete().eq('price_list_id', i.priceListId).eq('variant_id', i.variantId)
      : await supabase.from('ec_price_list_items').upsert({ business_id: biz, price_list_id: i.priceListId, variant_id: i.variantId, price: i.price, moq: Math.max(1, Math.round(i.moq)) });
  return res.error ? friendlyError(res.error.message) : null;
}

export type Stockist = {
  id: string | null;
  businessName: string;
  contactName: string;
  email: string;
  phone: string;
  abn: string;
  address: string;
  priceListId: string | null;
  termsDays: number;
  creditLimit: number | null;
  active: boolean;
  notes: string;
};
export const stockists = records<Stockist>('ec_wholesale_accounts', { numeric: ['termsDays', 'creditLimit'], order: 'business_name' });
export const blankStockist = (): Stockist => ({ id: null, businessName: '', contactName: '', email: '', phone: '', abn: '', address: '', priceListId: null, termsDays: 30, creditLimit: null, active: true, notes: '' });

/** A stockist's price for a variant: its price list's own price, else retail less the list's % off. */
export function wholesalePrice(retail: number, variantId: string, list: PriceList | null, items: PriceListItem[]) {
  const own = list ? items.find((i) => i.priceListId === list.id && i.variantId === variantId) : null;
  if (own) return { price: own.price, moq: own.moq };
  return { price: Math.round(retail * (1 - (list?.percentOff ?? 0) / 100) * 100) / 100, moq: 1 };
}

export type WholesaleLine = { variantId: string; name: string; quantity: number; unitPrice: number; moq: number };
/** What's stopping a wholesale order (minimum quantities, minimum order value, credit limit). */
export function wholesaleProblem(lines: WholesaleLine[], list: PriceList | null, owing: number, creditLimit: number | null) {
  if (lines.length === 0) return 'Add at least one product.';
  const short = lines.find((l) => l.quantity < l.moq);
  if (short) return `${short.name}: the minimum order is ${short.moq}.`;
  const total = lines.reduce((t, l) => t + l.quantity * l.unitPrice, 0);
  if (list && list.minOrderValue > 0 && total < list.minOrderValue) return `The minimum wholesale order is ${formatMoney(list.minOrderValue)} (this one is ${formatMoney(total)}).`;
  if (creditLimit != null && owing + total > creditLimit) return `This would take them over their credit limit of ${formatMoney(creditLimit)} (they owe ${formatMoney(owing)}).`;
  return null;
}

/** Creates the order (stock comes off), then makes it a wholesale order with an invoice number and due date. */
export async function createWholesaleOrder(s: Stockist, lines: WholesaleLine[], opts: { shipping: number; paid: boolean; note: string }) {
  const made = await createManualOrder({
    customerName: s.businessName,
    customerEmail: s.email,
    customerPhone: s.phone,
    address: null,
    channel: 'manual',
    paid: opts.paid,
    shipping: opts.shipping,
    discount: 0,
    note: opts.note,
    giftNote: '',
    giftWrap: false,
    hidePrices: false,
    priority: false,
    items: lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity, unitPrice: l.unitPrice })),
  });
  if ('error' in made) return made;
  const { data, error } = await supabase.rpc('ec_make_wholesale', { p_order: made.id, p_account: s.id, p_paid: opts.paid });
  if (error) return { error: friendlyError(error.message) };
  return { id: made.id, invoiceNumber: String(data ?? '') };
}

export type WholesaleOrder = {
  id: string;
  accountId: string;
  invoiceNumber: string;
  placedAt: string;
  due: string | null;
  total: number;
  refunded: number;
  tax: number;
  shipping: number;
  status: string;
  sentAt: string | null;
  paidAt: string | null;
  remindedAt: string | null;
  items: { name: string; variantName: string; sku: string; quantity: number; unitPrice: number; total: number }[];
};
export async function loadWholesaleOrders(): Promise<WholesaleOrder[]> {
  const biz = businessStore.get()?.id;
  if (!biz) return [];
  const { data } = await supabase
    .from('ec_orders')
    .select('id, wholesale_account_id, invoice_number, placed_at, invoice_due, total, refunded_total, tax_total, shipping_total, status, invoice_sent_at, invoice_paid_at, invoice_reminded_at, ec_order_items (name, variant_name, sku, quantity, unit_price, total)')
    .eq('business_id', biz)
    .not('wholesale_account_id', 'is', null)
    .order('placed_at', { ascending: false })
    .limit(1000);
  return ((data ?? []) as Record<string, unknown>[]).map((o) => ({
    id: String(o.id),
    accountId: String(o.wholesale_account_id),
    invoiceNumber: String(o.invoice_number ?? ''),
    placedAt: String(o.placed_at),
    due: (o.invoice_due as string | null) ?? null,
    total: Number(o.total) || 0,
    refunded: Number(o.refunded_total) || 0,
    tax: Number(o.tax_total) || 0,
    shipping: Number(o.shipping_total) || 0,
    status: String(o.status),
    sentAt: (o.invoice_sent_at as string | null) ?? null,
    paidAt: (o.invoice_paid_at as string | null) ?? null,
    remindedAt: (o.invoice_reminded_at as string | null) ?? null,
    items: ((o.ec_order_items ?? []) as Record<string, unknown>[]).map((i) => ({
      name: String(i.name ?? ''),
      variantName: String(i.variant_name ?? ''),
      sku: String(i.sku ?? ''),
      quantity: Number(i.quantity) || 0,
      unitPrice: Number(i.unit_price) || 0,
      total: Number(i.total) || 0,
    })),
  }));
}
export const isOverdue = (o: WholesaleOrder, today: string) => !o.paidAt && o.status !== 'cancelled' && !!o.due && o.due < today;
export async function setInvoice(orderId: string, action: 'paid' | 'unpaid' | 'sent' | 'reminded') {
  const { error } = await supabase.rpc('ec_wholesale_invoice', { p_order: orderId, p_action: action });
  return error ? friendlyError(error.message) : null;
}

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);

/** The tax invoice as a printable page (saved as a PDF and emailed from the owner's own email). */
export function invoiceHtml(o: WholesaleOrder, s: Stockist, from: { name: string; abn: string; email: string; phone: string; address: string; usesGst: boolean; bank: string }) {
  const rows = o.items
    .map((i) => `<tr><td>${esc(i.name)}${i.variantName ? ` – ${esc(i.variantName)}` : ''}<div class="sku">${esc(i.sku)}</div></td><td class="n">${i.quantity}</td><td class="n">${formatMoney(i.unitPrice)}</td><td class="n">${formatMoney(i.total)}</td></tr>`)
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8"><style>
body{font-family:-apple-system,Helvetica,Arial,sans-serif;color:#0f172a;padding:32px;font-size:13px}h1{font-size:24px;margin:0}
.top{display:flex;justify-content:space-between;gap:24px;margin-bottom:24px}.muted{color:#64748b}table{width:100%;border-collapse:collapse;margin-top:16px}
th,td{padding:8px 6px;border-bottom:1px solid #e2e8f0;text-align:left;vertical-align:top}.n{text-align:right}.sku{color:#94a3b8;font-size:11px}
.tot td{border:none}.big{font-size:16px;font-weight:700}.box{background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;margin-top:20px}
</style></head><body>
<div class="top"><div><h1>${from.usesGst ? 'Tax invoice' : 'Invoice'}</h1><div class="muted">${esc(o.invoiceNumber)}</div></div>
<div style="text-align:right"><b>${esc(from.name)}</b><br>${from.abn ? `ABN ${esc(from.abn)}<br>` : ''}${esc(from.address)}<br>${esc(from.email)} ${esc(from.phone)}</div></div>
<div class="top"><div><div class="muted">Bill to</div><b>${esc(s.businessName)}</b><br>${s.abn ? `ABN ${esc(s.abn)}<br>` : ''}${esc(s.contactName)}<br>${esc(s.address)}</div>
<div style="text-align:right"><div class="muted">Date</div>${o.placedAt.slice(0, 10)}<div class="muted" style="margin-top:6px">Due</div><b>${o.due ?? 'On receipt'}</b> (${s.termsDays} days)</div></div>
<table><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Price</th><th class="n">Amount</th></tr></thead><tbody>${rows}
${o.shipping ? `<tr><td>Shipping</td><td></td><td></td><td class="n">${formatMoney(o.shipping)}</td></tr>` : ''}</tbody>
<tbody class="tot">${from.usesGst ? `<tr><td colspan="3" class="n">GST included</td><td class="n">${formatMoney(o.tax)}</td></tr>` : ''}
${o.refunded ? `<tr><td colspan="3" class="n">Credited</td><td class="n">−${formatMoney(o.refunded)}</td></tr>` : ''}
<tr><td colspan="3" class="n big">${o.paidAt ? 'Paid' : 'Amount due'}</td><td class="n big">${formatMoney(o.paidAt ? 0 : o.total - o.refunded)}</td></tr></tbody></table>
${from.bank ? `<div class="box"><b>How to pay</b><br>${esc(from.bank).replace(/\n/g, '<br>')}<br>Reference: ${esc(o.invoiceNumber)}</div>` : ''}
</body></html>`;
}

// ---------------------------------------------------------------------------
// Subscriptions
// ---------------------------------------------------------------------------

export type Every = 'week' | 'fortnight' | 'month' | 'quarter' | 'year';
export const EVERY_LABEL: Record<Every, string> = { week: 'Weekly', fortnight: 'Fortnightly', month: 'Monthly', quarter: 'Quarterly', year: 'Yearly' };
const PER_MONTH: Record<Every, number> = { week: 52 / 12, fortnight: 26 / 12, month: 1, quarter: 1 / 3, year: 1 / 12 };
export type SubStatus = 'active' | 'paused' | 'past_due' | 'cancelled';
export const SUB_STATUS_LABEL: Record<SubStatus, string> = { active: 'Active', paused: 'Paused', past_due: 'Payment failed', cancelled: 'Cancelled' };
export type Subscription = {
  id: string | null;
  customerId: string | null;
  customerName: string;
  email: string;
  plan: string;
  productId: string | null;
  price: number;
  every: Every;
  status: SubStatus;
  startedOn: string;
  nextRenewal: string | null;
  cancelledOn: string | null;
  cancelReason: string;
  failedPayments: number;
  lastFailedOn: string | null;
  source: 'manual' | 'shopify' | 'stripe' | 'other';
  notes: string;
};
export const subscriptions = records<Subscription>('ec_subscriptions', { numeric: ['price', 'failedPayments'], order: 'next_renewal' });
export const blankSubscription = (today: string): Subscription => ({
  id: null,
  customerId: null,
  customerName: '',
  email: '',
  plan: '',
  productId: null,
  price: 0,
  every: 'month',
  status: 'active',
  startedOn: today,
  nextRenewal: today,
  cancelledOn: null,
  cancelReason: '',
  failedPayments: 0,
  lastFailedOn: null,
  source: 'manual',
  notes: '',
});

/** Monthly recurring revenue: every active (and failed-payment) subscription as a monthly amount. */
export const mrr = (list: Subscription[]) => Math.round(list.filter((x) => x.status === 'active' || x.status === 'past_due').reduce((t, x) => t + x.price * PER_MONTH[x.every], 0) * 100) / 100;

/** The renewal after this one. */
export function nextDate(from: string, every: Every) {
  const d = new Date(`${from}T12:00:00`);
  if (every === 'week') d.setDate(d.getDate() + 7);
  else if (every === 'fortnight') d.setDate(d.getDate() + 14);
  else d.setMonth(d.getMonth() + (every === 'month' ? 1 : every === 'quarter' ? 3 : 12));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Churn: subscriptions cancelled in the last 30 days as a % of those active 30 days ago. */
export function churn(list: Subscription[], today: string) {
  const d = new Date(`${today}T12:00:00`);
  d.setDate(d.getDate() - 30);
  const since = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const cancelled = list.filter((x) => x.status === 'cancelled' && x.cancelledOn && x.cancelledOn >= since).length;
  const base = list.filter((x) => x.startedOn < since && (!x.cancelledOn || x.cancelledOn >= since)).length;
  return base ? Math.round((cancelled / base) * 1000) / 10 : 0;
}
