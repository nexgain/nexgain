// NexGain E-commerce: printable packing slips and pick lists (Orders bulk
// actions, the order page and the packing queue). Made as HTML and printed /
// saved as a PDF with the shared share-pdf helper.
import { escapeHtml } from '@/lib/share-pdf';
import { supabase } from '@/lib/supabase';

type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));
const num = (v: unknown) => (v == null || v === '' ? 0 : Number(v) || 0);
const money = (n: number) => `$${n.toFixed(2)}`;

export type SlipItem = { name: string; variantName: string; sku: string; quantity: number; unitPrice: number; total: number; properties: { name: string; value: string }[]; variantId: string | null };
export type SlipOrder = {
  id: string;
  orderNumber: string;
  placedAt: string;
  customerName: string;
  address: Row | null;
  shippingMethod: string;
  giftNote: string;
  giftWrap: boolean;
  hidePrices: boolean;
  priority: boolean;
  notes: string;
  subtotal: number;
  shipping: number;
  discount: number;
  total: number;
  items: SlipItem[];
};

export async function loadSlipOrders(ids: string[]): Promise<SlipOrder[]> {
  if (!ids.length) return [];
  const { data } = await supabase
    .from('ec_orders')
    .select('*, ec_order_items (name, variant_name, sku, quantity, unit_price, total, properties, variant_id, sort)')
    .in('id', ids);
  return ((data ?? []) as Row[]).map((r) => ({
    id: str(r.id),
    orderNumber: str(r.order_number),
    placedAt: str(r.placed_at),
    customerName: str(r.customer_name),
    address: (r.shipping_address as Row | null) ?? null,
    shippingMethod: str(r.shipping_method),
    giftNote: str(r.gift_note),
    giftWrap: r.gift_wrap === true,
    hidePrices: r.hide_prices === true,
    priority: r.priority === true,
    notes: str(r.notes),
    subtotal: num(r.subtotal),
    shipping: num(r.shipping_total),
    discount: num(r.discount_total),
    total: num(r.total),
    items: ((r.ec_order_items ?? []) as Row[])
      .sort((a, b) => num(a.sort) - num(b.sort))
      .map((i) => ({
        name: str(i.name),
        variantName: str(i.variant_name),
        sku: str(i.sku),
        quantity: num(i.quantity),
        unitPrice: num(i.unit_price),
        total: num(i.total),
        properties: Array.isArray(i.properties) ? (i.properties as { name: string; value: string }[]) : [],
        variantId: (i.variant_id as string | null) ?? null,
      })),
  }));
}

export const addressLines = (a: Row | null) =>
  a ? [str(a.name), str(a.address1), str(a.address2), [str(a.city), str(a.province), str(a.zip)].filter(Boolean).join(' '), str(a.country)].filter(Boolean) : [];

const STYLE = `<style>
  body { font-family: -apple-system, Helvetica, Arial, sans-serif; color: #0f172a; font-size: 12px; }
  .page { page-break-after: always; padding: 8px 4px; }
  .page:last-child { page-break-after: auto; }
  h1 { font-size: 20px; margin: 0 0 4px; } h2 { font-size: 14px; margin: 16px 0 6px; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th, td { text-align: left; padding: 6px 4px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
  .r { text-align: right; } .muted { color: #64748b; } .box { border: 2px solid #0f172a; padding: 8px; margin-top: 10px; }
  .tick { width: 18px; height: 18px; border: 1.5px solid #0f172a; display: inline-block; }
  .tag { display: inline-block; background: #fee2e2; color: #b91c1c; padding: 2px 6px; border-radius: 4px; font-weight: 700; }
</style>`;

/** One packing slip per order (prices hidden for gifts). */
export function packingSlipsHtml(orders: SlipOrder[], businessName: string) {
  const pages = orders.map((o) => {
    const rows = o.items
      .map(
        (i) => `<tr><td><span class="tick"></span></td><td><b>${escapeHtml(i.name)}</b>${i.variantName ? ` · ${escapeHtml(i.variantName)}` : ''}
          ${i.sku ? `<div class="muted">${escapeHtml(i.sku)}</div>` : ''}
          ${i.properties.map((p) => `<div>${escapeHtml(p.name)}: <b>${escapeHtml(p.value)}</b></div>`).join('')}</td>
          <td class="r">${i.quantity}</td>${o.hidePrices ? '' : `<td class="r">${money(i.total)}</td>`}</tr>`,
      )
      .join('');
    return `<div class="page">
      <h1>${escapeHtml(businessName)}</h1>
      <div>Order <b>${escapeHtml(o.orderNumber)}</b> · ${new Date(o.placedAt).toLocaleDateString('en-AU')} ${o.priority ? '<span class="tag">EXPRESS</span>' : ''}</div>
      <h2>Ship to</h2><div>${addressLines(o.address).map(escapeHtml).join('<br>') || escapeHtml(o.customerName)}</div>
      ${o.shippingMethod ? `<div class="muted">${escapeHtml(o.shippingMethod)}</div>` : ''}
      <table><tr><th></th><th>Item</th><th class="r">Qty</th>${o.hidePrices ? '' : '<th class="r">Total</th>'}</tr>${rows}</table>
      ${o.hidePrices ? '' : `<p class="r">Shipping ${money(o.shipping)}${o.discount ? ` · Discount -${money(o.discount)}` : ''} · <b>Total ${money(o.total)}</b></p>`}
      ${o.giftWrap ? '<div class="box"><b>Gift wrap this order</b></div>' : ''}
      ${o.giftNote ? `<div class="box"><b>Gift note:</b><br>${escapeHtml(o.giftNote)}</div>` : ''}
      ${o.notes ? `<p class="muted">Note: ${escapeHtml(o.notes)}</p>` : ''}
      <p class="muted">Thank you for your order!</p>
    </div>`;
  });
  return `<html><head><meta charset="utf-8">${STYLE}</head><body>${pages.join('')}</body></html>`;
}

export type PickLine = { name: string; variantName: string; sku: string; location: string; quantity: number; orders: string[] };

/** Everything to pick for these orders, added up per product and grouped by stock location. */
export function pickList(orders: SlipOrder[], locationOf: (variantId: string | null) => string): PickLine[] {
  const map = new Map<string, PickLine>();
  for (const o of orders) {
    for (const i of o.items) {
      const location = locationOf(i.variantId) || 'Not set';
      const key = `${location}|${i.variantId ?? i.sku ?? i.name}|${i.variantName}`;
      const line = map.get(key) ?? { name: i.name, variantName: i.variantName, sku: i.sku, location, quantity: 0, orders: [] };
      line.quantity += i.quantity;
      if (!line.orders.includes(o.orderNumber)) line.orders.push(o.orderNumber);
      map.set(key, line);
    }
  }
  return [...map.values()].sort((a, b) => a.location.localeCompare(b.location) || a.name.localeCompare(b.name) || a.variantName.localeCompare(b.variantName));
}

export function pickListHtml(lines: PickLine[], orderCount: number) {
  const groups = [...new Set(lines.map((l) => l.location))];
  const body = groups
    .map(
      (g) => `<h2>${escapeHtml(g)}</h2><table><tr><th></th><th>Item</th><th>SKU</th><th class="r">Qty</th><th>Orders</th></tr>
      ${lines
        .filter((l) => l.location === g)
        .map((l) => `<tr><td><span class="tick"></span></td><td><b>${escapeHtml(l.name)}</b>${l.variantName ? ` · ${escapeHtml(l.variantName)}` : ''}</td><td>${escapeHtml(l.sku)}</td><td class="r"><b>${l.quantity}</b></td><td class="muted">${escapeHtml(l.orders.join(', '))}</td></tr>`)
        .join('')}</table>`,
    )
    .join('');
  return `<html><head><meta charset="utf-8">${STYLE}</head><body><h1>Pick list</h1><div class="muted">${orderCount} order${orderCount === 1 ? '' : 's'} · ${new Date().toLocaleString('en-AU')}</div>${body}</body></html>`;
}
