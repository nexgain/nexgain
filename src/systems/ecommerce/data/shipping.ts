// =============================================================================
//  NexGain E-commerce part 4: shipping, dropshipping, returns, warranty.
//  supabase/migrations/20270103000000_ec_shipping_returns.sql
//
//  Couriers (Australia Post, Sendle, StarTrack, Aramex, CouriersPlease,
//  ShipStation, Shippit) show "Coming soon" until their connections are
//  switched on. Until then the owner keeps their courier rates here (for the
//  cheapest / fastest comparison), prints an address label and customs form,
//  and types the courier's tracking number (sent to the channel and the customer).
// =============================================================================
import * as MailComposer from 'expo-mail-composer';
import { Linking } from 'react-native';

import { businessStore } from '@/data/business';
import { escapeHtml } from '@/lib/share-pdf';
import { supabase } from '@/lib/supabase';

type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));
const num = (v: unknown): number | null => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const businessId = () => businessStore.get()?.id ?? null;
const friendly = (m: string) => (/does not exist|schema cache/i.test(m) ? 'Shipping isn’t switched on yet (the database update hasn’t been run).' : 'Couldn’t save. Please try again.');

// ---------------------------------------------------------------------------
// Courier rates and the comparison
// ---------------------------------------------------------------------------

export type Zone = 'metro' | 'regional' | 'remote' | 'international';
export const ZONES: { id: Zone; label: string }[] = [
  { id: 'metro', label: 'Metro' },
  { id: 'regional', label: 'Regional' },
  { id: 'remote', label: 'Remote' },
  { id: 'international', label: 'International' },
];

export type ShippingRate = {
  id: string;
  carrier: string;
  service: string;
  zone: Zone;
  maxWeightG: number;
  maxLengthCm: number | null;
  price: number;
  daysMin: number;
  daysMax: number;
  express: boolean;
  active: boolean;
};

export async function loadRates(): Promise<ShippingRate[]> {
  const id = businessId();
  if (!id) return [];
  const { data } = await supabase.from('ec_shipping_rates').select('*').eq('business_id', id).order('carrier').order('max_weight_g');
  return ((data ?? []) as Row[]).map((r) => ({
    id: str(r.id),
    carrier: str(r.carrier),
    service: str(r.service),
    zone: (ZONES.some((z) => z.id === r.zone) ? r.zone : 'metro') as Zone,
    maxWeightG: num(r.max_weight_g) ?? 0,
    maxLengthCm: num(r.max_length_cm),
    price: num(r.price) ?? 0,
    daysMin: num(r.days_min) ?? 0,
    daysMax: num(r.days_max) ?? 0,
    express: r.express === true,
    active: r.active !== false,
  }));
}

export async function saveRate(r: Omit<ShippingRate, 'id'> & { id: string | null }) {
  const biz = businessId();
  if (!biz) return 'Please log in again.';
  if (!r.carrier.trim()) return 'Enter the courier.';
  if (!(r.maxWeightG > 0)) return 'Enter the most it can weigh (grams).';
  if (!(r.price >= 0)) return 'Enter the price.';
  const cols = {
    carrier: r.carrier.trim().slice(0, 60),
    service: r.service.trim().slice(0, 60),
    zone: r.zone,
    max_weight_g: Math.round(r.maxWeightG),
    max_length_cm: r.maxLengthCm,
    price: r.price,
    days_min: Math.max(0, Math.round(r.daysMin)),
    days_max: Math.max(Math.round(r.daysMin), Math.round(r.daysMax)),
    express: r.express,
    active: r.active,
  };
  const { error } = r.id ? await supabase.from('ec_shipping_rates').update(cols).eq('id', r.id) : await supabase.from('ec_shipping_rates').insert({ ...cols, business_id: biz });
  return error ? friendly(error.message) : null;
}

export async function deleteRate(id: string) {
  const { error } = await supabase.from('ec_shipping_rates').delete().eq('id', id);
  return error ? friendly(error.message) : null;
}

/** Australian postcodes' rough zone: capital-city metro ranges, else regional; NT / remote WA / far north QLD remote. */
export function zoneFor(country: string, postcode: string): Zone {
  const c = country.trim().toLowerCase();
  if (c && !['au', 'australia'].includes(c)) return 'international';
  const p = Number(postcode.trim());
  if (!Number.isFinite(p) || p <= 0) return 'metro';
  const metro = [
    [1000, 2234], // Sydney
    [3000, 3207], // Melbourne
    [4000, 4207], // Brisbane
    [5000, 5199], // Adelaide
    [6000, 6199], // Perth
    [7000, 7099], // Hobart
    [2600, 2620], // Canberra
    [800, 832], // Darwin
  ];
  if (metro.some(([a, b]) => p >= a && p <= b)) return 'metro';
  if ((p >= 833 && p <= 999) || (p >= 6400 && p <= 6799) || (p >= 4800 && p <= 4895)) return 'remote';
  return 'regional';
}

export type RateOption = ShippingRate & { fits: boolean };

/** The rates that fit a parcel, cheapest first (and the fastest marked). */
export function compareRates(rates: ShippingRate[], parcel: { weightG: number; lengthCm: number | null; zone: Zone }) {
  const fit = rates.filter(
    (r) => r.active && r.zone === parcel.zone && parcel.weightG <= r.maxWeightG && (r.maxLengthCm == null || parcel.lengthCm == null || parcel.lengthCm <= r.maxLengthCm),
  );
  // Per courier + service, only the smallest band it fits in.
  const best = new Map<string, ShippingRate>();
  for (const r of fit) {
    const k = `${r.carrier}|${r.service}`;
    const have = best.get(k);
    if (!have || r.maxWeightG < have.maxWeightG) best.set(k, r);
  }
  const list = [...best.values()].sort((a, b) => a.price - b.price || a.daysMax - b.daysMax);
  const cheapest = list[0]?.id ?? null;
  const fastest = [...list].sort((a, b) => a.daysMax - b.daysMax || a.price - b.price)[0]?.id ?? null;
  return { list, cheapest, fastest };
}

// ---------------------------------------------------------------------------
// Labels and customs forms (printed until courier connections are on)
// ---------------------------------------------------------------------------

export type Address = { name: string; address1: string; address2?: string; city: string; province: string; zip: string; country: string; phone?: string };

const lines = (a: Address) => [a.name, a.address1, a.address2, [a.city, a.province, a.zip].filter(Boolean).join(' '), a.country].filter(Boolean) as string[];

/** A 100 x 150 mm address label (paste beside the courier's own label or use for hand delivery). */
export function addressLabelHtml(o: { to: Address; from: Address | null; orderNumber: string; weightG: number | null; carrier: string; service: string; express: boolean }) {
  return `<html><head><meta charset="utf-8"><style>
    @page { size: 100mm 150mm; margin: 6mm; } body { font-family: Helvetica, Arial, sans-serif; color: #000; }
    .to { font-size: 18px; line-height: 1.35; border: 2px solid #000; padding: 10px; margin-top: 8px; } .from { font-size: 11px; margin-top: 10px; }
    .head { display: flex; justify-content: space-between; font-size: 12px; } .x { font-weight: 800; font-size: 20px; border: 2px solid #000; padding: 2px 8px; }
  </style></head><body>
    <div class="head"><div>${escapeHtml(o.carrier)} ${escapeHtml(o.service)}</div>${o.express ? '<div class="x">EXPRESS</div>' : ''}</div>
    <div class="to"><b>TO:</b><br>${lines(o.to).map(escapeHtml).join('<br>')}${o.to.phone ? `<br>${escapeHtml(o.to.phone)}` : ''}</div>
    ${o.from ? `<div class="from"><b>FROM:</b> ${lines(o.from).map(escapeHtml).join(', ')}</div>` : ''}
    <div class="from">Order ${escapeHtml(o.orderNumber)}${o.weightG ? ` · ${(o.weightG / 1000).toFixed(2)} kg` : ''}</div>
  </body></html>`;
}

export type CustomsLine = { description: string; quantity: number; valueEach: number; weightG: number; hsCode: string; origin: string };

/** A customs declaration (the details a CN22 / CN23 asks for) for international parcels. */
export function customsFormHtml(o: { to: Address; from: Address | null; orderNumber: string; currency: string; reason: 'sale' | 'gift' | 'return' | 'sample'; lines: CustomsLine[] }) {
  const total = o.lines.reduce((t, l) => t + l.quantity * l.valueEach, 0);
  const weight = o.lines.reduce((t, l) => t + l.quantity * l.weightG, 0);
  return `<html><head><meta charset="utf-8"><style>
    body { font-family: Helvetica, Arial, sans-serif; font-size: 12px; } table { width: 100%; border-collapse: collapse; } th, td { border: 1px solid #000; padding: 5px; text-align: left; }
    h1 { font-size: 16px; } .r { text-align: right; }
  </style></head><body>
    <h1>Customs declaration · Order ${escapeHtml(o.orderNumber)}</h1>
    <p><b>Sender:</b> ${o.from ? lines(o.from).map(escapeHtml).join(', ') : ''}<br><b>Recipient:</b> ${lines(o.to).map(escapeHtml).join(', ')}</p>
    <p><b>Type:</b> ${o.reason === 'sale' ? 'Sale of goods' : o.reason === 'gift' ? 'Gift' : o.reason === 'return' ? 'Returned goods' : 'Commercial sample'}</p>
    <table><tr><th>Description</th><th class="r">Qty</th><th class="r">Weight (kg)</th><th class="r">Value (${escapeHtml(o.currency)})</th><th>HS tariff no.</th><th>Origin</th></tr>
    ${o.lines.map((l) => `<tr><td>${escapeHtml(l.description)}</td><td class="r">${l.quantity}</td><td class="r">${((l.quantity * l.weightG) / 1000).toFixed(3)}</td><td class="r">${(l.quantity * l.valueEach).toFixed(2)}</td><td>${escapeHtml(l.hsCode)}</td><td>${escapeHtml(l.origin)}</td></tr>`).join('')}
    <tr><th>Total</th><th></th><th class="r">${(weight / 1000).toFixed(3)}</th><th class="r">${total.toFixed(2)}</th><th></th><th></th></tr></table>
    <p>I certify that the particulars given in this declaration are correct and that this item does not contain any dangerous or prohibited goods.</p>
    <p>Signature: ______________________ &nbsp; Date: ${new Date().toLocaleDateString('en-AU')}</p>
  </body></html>`;
}

/** Emails the customer their tracking from the owner's own email app (NexGain never sends it itself). */
export async function emailTracking(o: { to: string; customerName: string; orderNumber: string; carrier: string; trackingNumber: string; trackingUrl: string; pageUrl: string | null; businessName: string }) {
  const first = o.customerName.trim().split(' ')[0];
  const body = [
    `Hi${first ? ` ${first}` : ''},`,
    '',
    `Good news: your order ${o.orderNumber} is on its way${o.carrier ? ` with ${o.carrier}` : ''}.`,
    o.trackingNumber ? `Tracking number: ${o.trackingNumber}` : '',
    o.trackingUrl ? `Track it here: ${o.trackingUrl}` : o.pageUrl ? `Track it here: ${o.pageUrl}` : '',
    '',
    'Thank you for your order!',
    o.businessName,
  ]
    .filter((l, i, a) => l !== '' || a[i - 1] !== '')
    .join('\n');
  const subject = `Your order ${o.orderNumber} is on its way`;
  if (await MailComposer.isAvailableAsync()) {
    await MailComposer.composeAsync({ recipients: [o.to], subject, body });
    return;
  }
  await Linking.openURL(`mailto:${encodeURIComponent(o.to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`);
}

/** The branded tracking / returns page for an order (GitHub Pages, like the booking page). */
export function orderPageUrl(slug: string | null, orderNumber?: string, email?: string) {
  if (!slug) return null;
  const base = process.env.EXPO_PUBLIC_ORDER_PAGE_URL?.trim() || 'https://nexgain.github.io/nexgain/order/';
  const q = new URLSearchParams({ s: slug, ...(orderNumber ? { o: orderNumber } : {}), ...(email ? { e: email } : {}) });
  return `${base.replace(/\/?$/, '/')}?${q.toString()}`;
}

// ---------------------------------------------------------------------------
// Shipping profit
// ---------------------------------------------------------------------------

export type ShippingProfitRow = { charged: number; cost: number; packaging: number; orders: number };

/** What customers paid for shipping vs what shipping and packaging really cost. */
export function shippingProfit(rows: { shipping_total: unknown; shipping_cost: unknown; packaging_cost: unknown }[]) {
  const t = rows.reduce<ShippingProfitRow>(
    (a, r) => ({ charged: a.charged + (num(r.shipping_total) ?? 0), cost: a.cost + (num(r.shipping_cost) ?? 0), packaging: a.packaging + (num(r.packaging_cost) ?? 0), orders: a.orders + 1 }),
    { charged: 0, cost: 0, packaging: 0, orders: 0 },
  );
  const profit = Math.round((t.charged - t.cost - t.packaging) * 100) / 100;
  return { ...t, profit, perOrder: t.orders ? Math.round((profit / t.orders) * 100) / 100 : 0 };
}

export async function loadShippingProfit(days: number) {
  const id = businessId();
  if (!id) return shippingProfit([]);
  const { data } = await supabase
    .from('ec_orders')
    .select('shipping_total, shipping_cost, packaging_cost')
    .eq('business_id', id)
    .in('status', ['shipped', 'delivered', 'returned'])
    .gte('placed_at', new Date(Date.now() - days * 86_400_000).toISOString())
    .limit(5000);
  return shippingProfit((data ?? []) as never[]);
}

// ---------------------------------------------------------------------------
// Tables: claims, dropship orders, returns, warranty, page settings
// ---------------------------------------------------------------------------

export async function loadTable<T>(table: string, map: (r: Row) => T, order = 'created_at'): Promise<T[]> {
  const id = businessId();
  if (!id) return [];
  const { data } = await supabase.from(table).select('*').eq('business_id', id).order(order, { ascending: false }).limit(500);
  return ((data ?? []) as Row[]).map(map);
}

export async function saveRow(table: string, id: string | null, cols: Row): Promise<{ id: string } | { error: string }> {
  const biz = businessId();
  if (!biz) return { error: 'Please log in again.' };
  const res = id
    ? await supabase.from(table).update({ ...cols, updated_at: new Date().toISOString() }).eq('id', id).select('id').single()
    : await supabase.from(table).insert({ ...cols, business_id: biz }).select('id').single();
  if (res.error) return { error: friendly(res.error.message) };
  return { id: (res.data as Row).id as string };
}

export type Claim = { id: string; orderId: string | null; carrier: string; trackingNumber: string; kind: 'lost' | 'damaged' | 'late'; status: string; claimRef: string; amountClaimed: number | null; amountPaid: number | null; notes: string; lodgedOn: string | null };
export const claimFrom = (r: Row): Claim => ({
  id: str(r.id),
  orderId: (r.order_id as string | null) ?? null,
  carrier: str(r.carrier),
  trackingNumber: str(r.tracking_number),
  kind: (r.kind === 'damaged' || r.kind === 'late' ? r.kind : 'lost') as Claim['kind'],
  status: str(r.status) || 'open',
  claimRef: str(r.claim_ref),
  amountClaimed: num(r.amount_claimed),
  amountPaid: num(r.amount_paid),
  notes: str(r.notes),
  lodgedOn: (r.lodged_on as string | null) ?? null,
});

export type DropshipOrder = {
  id: string;
  orderId: string;
  supplierId: string | null;
  service: string;
  kind: 'dropship' | 'print_on_demand';
  status: string;
  items: { item_id: string; name: string; variant: string; sku: string; quantity: number; properties?: { name: string; value: string }[] }[];
  supplierOrderRef: string;
  supplierCost: number | null;
  trackingNumber: string;
  trackingUrl: string;
  carrier: string;
  createdAt: string;
};
export const dropshipFrom = (r: Row): DropshipOrder => ({
  id: str(r.id),
  orderId: str(r.order_id),
  supplierId: (r.supplier_id as string | null) ?? null,
  service: str(r.service),
  kind: r.kind === 'print_on_demand' ? 'print_on_demand' : 'dropship',
  status: str(r.status) || 'to_send',
  items: Array.isArray(r.items) ? (r.items as DropshipOrder['items']) : [],
  supplierOrderRef: str(r.supplier_order_ref),
  supplierCost: num(r.supplier_cost),
  trackingNumber: str(r.tracking_number),
  trackingUrl: str(r.tracking_url),
  carrier: str(r.carrier),
  createdAt: str(r.created_at),
});

export type ReturnReason = 'too_small' | 'too_big' | 'not_as_described' | 'damaged' | 'faulty' | 'wrong_item' | 'changed_mind' | 'late' | 'other';
export const RETURN_REASONS: { id: ReturnReason; label: string }[] = [
  { id: 'too_small', label: 'Too small' },
  { id: 'too_big', label: 'Too big' },
  { id: 'not_as_described', label: 'Not as described' },
  { id: 'damaged', label: 'Arrived damaged' },
  { id: 'faulty', label: 'Faulty' },
  { id: 'wrong_item', label: 'Wrong item' },
  { id: 'changed_mind', label: 'Changed mind' },
  { id: 'late', label: 'Arrived late' },
  { id: 'other', label: 'Other' },
];
export const reasonLabel = (r: string) => RETURN_REASONS.find((x) => x.id === r)?.label ?? r;

export type ReturnItem = { id: string; orderItemId: string | null; variantId: string | null; name: string; quantity: number; outcome: 'restock' | 'damaged' | 'write_off' | null };
export type EcReturn = {
  id: string;
  orderId: string | null;
  number: string;
  source: 'owner' | 'customer';
  status: string;
  reason: ReturnReason;
  details: string;
  resolution: 'refund' | 'exchange' | 'store_credit';
  customerName: string;
  customerEmail: string;
  refundAmount: number;
  returnShippingCost: number;
  returnCarrier: string;
  returnTracking: string;
  internalNotes: string;
  createdAt: string;
  items: ReturnItem[];
};
export const RETURN_STATUS_LABEL: Record<string, string> = {
  requested: 'Requested',
  approved: 'Approved',
  label_sent: 'Label sent',
  received: 'Received',
  inspected: 'Inspected',
  refunded: 'Refunded',
  exchanged: 'Exchanged',
  credited: 'Store credit',
  rejected: 'Rejected',
  closed: 'Closed',
};

export async function loadReturns(): Promise<EcReturn[]> {
  const id = businessId();
  if (!id) return [];
  const { data } = await supabase.from('ec_returns').select('*, ec_return_items (*)').eq('business_id', id).order('created_at', { ascending: false }).limit(300);
  return ((data ?? []) as Row[]).map((r) => ({
    id: str(r.id),
    orderId: (r.order_id as string | null) ?? null,
    number: str(r.number),
    source: r.source === 'customer' ? 'customer' : 'owner',
    status: str(r.status),
    reason: (RETURN_REASONS.some((x) => x.id === r.reason) ? r.reason : 'other') as ReturnReason,
    details: str(r.details),
    resolution: (r.resolution === 'exchange' || r.resolution === 'store_credit' ? r.resolution : 'refund') as EcReturn['resolution'],
    customerName: str(r.customer_name),
    customerEmail: str(r.customer_email),
    refundAmount: num(r.refund_amount) ?? 0,
    returnShippingCost: num(r.return_shipping_cost) ?? 0,
    returnCarrier: str(r.return_carrier),
    returnTracking: str(r.return_tracking),
    internalNotes: str(r.internal_notes),
    createdAt: str(r.created_at),
    items: ((r.ec_return_items ?? []) as Row[]).map((i) => ({
      id: str(i.id),
      orderItemId: (i.order_item_id as string | null) ?? null,
      variantId: (i.variant_id as string | null) ?? null,
      name: str(i.name),
      quantity: num(i.quantity) ?? 1,
      outcome: (['restock', 'damaged', 'write_off'].includes(str(i.outcome)) ? i.outcome : null) as ReturnItem['outcome'],
    })),
  }));
}

/** A return started by the owner from an order (choose items and how many). */
export async function createReturn(o: { orderId: string; customerName: string; customerEmail: string; reason: ReturnReason; details: string; resolution: EcReturn['resolution']; items: { orderItemId: string; variantId: string | null; productId: string | null; name: string; quantity: number }[] }) {
  const biz = businessId();
  if (!biz) return { error: 'Please log in again.' };
  if (!o.items.some((i) => i.quantity > 0)) return { error: 'Choose at least one item.' };
  const res = await supabase
    .from('ec_returns')
    .insert({ business_id: biz, order_id: o.orderId, source: 'owner', status: 'approved', reason: o.reason, details: o.details.slice(0, 2000), resolution: o.resolution, customer_name: o.customerName, customer_email: o.customerEmail })
    .select('id')
    .single();
  if (res.error) return { error: friendly(res.error.message) };
  const rid = (res.data as Row).id as string;
  const { error } = await supabase.from('ec_return_items').insert(
    o.items
      .filter((i) => i.quantity > 0)
      .map((i) => ({ business_id: biz, return_id: rid, order_item_id: i.orderItemId, variant_id: i.variantId, product_id: i.productId, name: i.name.slice(0, 300), quantity: i.quantity })),
  );
  if (error) return { error: friendly(error.message) };
  return { id: rid };
}

export async function inspectReturn(returnId: string, storeId: string | null, items: { item: string; outcome: 'restock' | 'damaged' | 'write_off' }[]) {
  const { error } = await supabase.rpc('ec_inspect_return', { p_return: returnId, p_store: storeId, p_items: items });
  return error ? (/can’t|choose/i.test(error.message) ? error.message.replace(/^.*?ERROR:\s*/i, '') : friendly(error.message)) : null;
}

export async function resolveReturn(returnId: string, resolution: EcReturn['resolution'], amount: number, exchangeOrderId: string | null = null) {
  const { error } = await supabase.rpc('ec_resolve_return', { p_return: returnId, p_resolution: resolution, p_amount: amount, p_exchange_order: exchangeOrderId });
  return error ? (/owner|email|choose/i.test(error.message) ? error.message.replace(/^.*?ERROR:\s*/i, '') : friendly(error.message)) : null;
}

export type ReturnsReportRow = { productId: string; sold: number; returned: number; rate: number | null; topReason: string | null };
export async function loadReturnsReport(days = 180): Promise<ReturnsReportRow[]> {
  const { data } = await supabase.rpc('ec_returns_report', { p_days: days });
  return ((data ?? []) as Row[]).map((r) => ({ productId: str(r.product_id), sold: num(r.sold) ?? 0, returned: num(r.returned) ?? 0, rate: num(r.rate), topReason: (r.top_reason as string | null) ?? null }));
}

export type Warranty = { id: string; orderId: string | null; productId: string | null; supplierId: string | null; customerName: string; customerEmail: string; issue: string; status: string; cost: number; supplierCredit: number; notes: string; createdAt: string };
export const warrantyFrom = (r: Row): Warranty => ({
  id: str(r.id),
  orderId: (r.order_id as string | null) ?? null,
  productId: (r.product_id as string | null) ?? null,
  supplierId: (r.supplier_id as string | null) ?? null,
  customerName: str(r.customer_name),
  customerEmail: str(r.customer_email),
  issue: str(r.issue),
  status: str(r.status) || 'open',
  cost: num(r.cost) ?? 0,
  supplierCredit: num(r.supplier_credit) ?? 0,
  notes: str(r.notes),
  createdAt: str(r.created_at),
});

export type PageSettings = { slug: string; brandColour: string; returnsEnabled: boolean; returnWindowDays: number; returnsPolicy: string; supportEmail: string };

export async function loadPageSettings(): Promise<PageSettings | null> {
  const id = businessId();
  if (!id) return null;
  const { data } = await supabase.from('ec_page_settings').select('*').eq('business_id', id).maybeSingle();
  if (!data) return null;
  const r = data as Row;
  return {
    slug: str(r.slug),
    brandColour: str(r.brand_colour) || '#0B63E5',
    returnsEnabled: r.returns_enabled !== false,
    returnWindowDays: num(r.return_window_days) ?? 30,
    returnsPolicy: str(r.returns_policy),
    supportEmail: str(r.support_email),
  };
}

export const slugify = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'my-store';

export async function savePageSettings(p: PageSettings) {
  const biz = businessId();
  if (!biz) return 'Please log in again.';
  if (!/^[a-z0-9][a-z0-9-]{2,40}$/.test(p.slug)) return 'The link name needs 3–41 lowercase letters, numbers or dashes.';
  if (!/^#[0-9A-Fa-f]{6}$/.test(p.brandColour)) return 'Enter the colour like #0B63E5.';
  const { error } = await supabase.from('ec_page_settings').upsert({
    business_id: biz,
    slug: p.slug,
    brand_colour: p.brandColour,
    returns_enabled: p.returnsEnabled,
    return_window_days: Math.max(0, Math.min(365, Math.round(p.returnWindowDays))),
    returns_policy: p.returnsPolicy.slice(0, 4000),
    support_email: p.supportEmail.trim().slice(0, 200),
    updated_at: new Date().toISOString(),
  });
  if (error) return /duplicate|unique/i.test(error.message) ? 'That link name is taken. Try another.' : friendly(error.message);
  return null;
}
