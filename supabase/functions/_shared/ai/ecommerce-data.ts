// NexGain E-commerce: the data the AI Assistant, the daily health check and
// the Monday summary read (last 120 days of orders). Loaded with the owner's
// own login in the chat (Row Level Security limits it to their business), or
// with the service key by the timers. Returns null for any business that isn't
// an online store (or before the database updates have been run).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import type { EcData } from './ecommerce.ts';

type Row = Record<string, unknown>;
const n = (v: unknown) => (v == null || v === '' ? 0 : Number(v) || 0);
const s = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));

export async function loadEcommerceData(db: SupabaseClient, businessId: string): Promise<EcData | null> {
  const { data: business } = await db.from('businesses').select('system_type, name, gst_registered').eq('id', businessId).maybeSingle();
  if (business?.system_type !== 'ecommerce') return null;
  const since = new Date(Date.now() - 120 * 86_400_000).toISOString();
  const sinceDay = since.slice(0, 10);
  const [orders, channels, products, variants, levels, categories, customers, ads, adNames, expenses, writeOffs, pos, payments, batches, rises, suppliers, lastSold] = await Promise.all([
    db
      .from('ec_orders')
      .select('id, order_number, placed_at, channel_id, status, payment_status, customer_id, customer_name, total, tax_total, refunded_total, shipping_total, shipping_cost, packaging_cost, fees_total, platform_fees, cost_total, shipping_address, ec_order_items (product_id, name, quantity, total)')
      .eq('business_id', businessId)
      .gte('placed_at', since)
      .limit(20000),
    db.from('ec_channels').select('id, name').eq('business_id', businessId),
    db.from('products').select('id, name, sku, sell_price, cost_price, landed_cost, ec_status, stock_mode, low_stock_level, supplier_id, category_id').eq('business_id', businessId).limit(5000),
    db.from('product_variants').select('id, product_id').eq('business_id', businessId).limit(20000),
    db.from('stock_levels').select('variant_id, quantity').eq('business_id', businessId).limit(50000),
    db.from('product_categories').select('id, name').eq('business_id', businessId),
    db.from('pos_customers').select('id, name, email, total_spent, orders_count, last_order_at').eq('business_id', businessId).gt('orders_count', 0).limit(20000),
    db.from('ec_ad_daily').select('day, ad_external_id, spend, purchases, purchase_value').eq('business_id', businessId).gte('day', sinceDay).limit(50000),
    db.from('ec_ads').select('external_id, name').eq('business_id', businessId).limit(5000),
    db.from('expenses').select('date, amount, category, source').eq('business_id', businessId).gte('date', sinceDay).limit(10000),
    db.from('ec_stock_costs').select('happened_on, total, reason').eq('business_id', businessId).gte('happened_on', sinceDay).limit(10000),
    db.from('ec_purchase_orders').select('id, number, status, expected_date, currency, supplier_id, ec_po_lines (quantity, unit_cost)').eq('business_id', businessId).limit(500),
    db.from('ec_po_payments').select('kind, amount, due_date, paid_at, ec_purchase_orders (number, currency)').eq('business_id', businessId).is('paid_at', null).limit(500),
    db.from('ec_batches').select('variant_id, expiry_date, quantity').eq('business_id', businessId).gt('quantity', 0).not('expiry_date', 'is', null).limit(2000),
    db.from('ec_supplier_price_history').select('supplier_id, variant_id, old_price, new_price, changed_at').eq('business_id', businessId).gte('changed_at', new Date(Date.now() - 90 * 86_400_000).toISOString()).limit(500),
    db.from('suppliers').select('id, name, lead_time_days').eq('business_id', businessId),
    db.from('stock_movements').select('variant_id, created_at').eq('business_id', businessId).eq('kind', 'sold').order('created_at', { ascending: false }).limit(20000),
  ]);
  const rows = (r: { data: unknown }) => ((r.data ?? []) as Row[]);
  const channelName = new Map(rows(channels).map((c) => [s(c.id), s(c.name)]));
  const variantProduct = new Map(rows(variants).map((v) => [s(v.id), s(v.product_id)]));
  const onHand = new Map<string, number>();
  for (const l of rows(levels)) {
    const p = variantProduct.get(s(l.variant_id));
    if (p) onHand.set(p, (onHand.get(p) ?? 0) + n(l.quantity));
  }
  const lastSale = new Map<string, string>();
  for (const m of rows(lastSold)) {
    const p = variantProduct.get(s(m.variant_id));
    if (p && !lastSale.has(p)) lastSale.set(p, s(m.created_at));
  }
  const productName = new Map(rows(products).map((p) => [s(p.id), s(p.name)]));
  const supplierName = new Map(rows(suppliers).map((x) => [s(x.id), s(x.name)]));
  const adName = new Map(rows(adNames).map((a) => [s(a.external_id), s(a.name)]));
  const catName = new Map(rows(categories).map((c) => [s(c.id), s(c.name)]));

  return {
    businessName: s(business.name),
    usesGst: business.gst_registered === true,
    orders: rows(orders).map((o) => ({
      id: s(o.id),
      number: s(o.order_number),
      placedAt: s(o.placed_at),
      channel: channelName.get(s(o.channel_id)) ?? 'Manual',
      status: s(o.status),
      paymentStatus: s(o.payment_status),
      customerId: (o.customer_id as string | null) ?? null,
      customerName: s(o.customer_name),
      total: n(o.total),
      tax: n(o.tax_total),
      refunded: n(o.refunded_total),
      shippingCharged: n(o.shipping_total),
      shippingCost: n(o.shipping_cost),
      packaging: n(o.packaging_cost),
      fees: n(o.fees_total) + n(o.platform_fees),
      cost: n(o.cost_total),
      country: s((o.shipping_address as Row | null)?.country_code ?? (o.shipping_address as Row | null)?.country),
      items: ((o.ec_order_items ?? []) as Row[]).map((i) => ({ productId: (i.product_id as string | null) ?? null, name: s(i.name), quantity: n(i.quantity), total: n(i.total) })),
    })),
    products: rows(products).map((p) => ({
      id: s(p.id),
      name: s(p.name),
      sku: s(p.sku),
      price: p.sell_price == null ? null : n(p.sell_price),
      cost: p.landed_cost != null ? n(p.landed_cost) : p.cost_price != null ? n(p.cost_price) : null,
      status: s(p.ec_status) || 'active',
      stockMode: s(p.stock_mode) || 'tracked',
      lowStock: n(p.low_stock_level),
      supplierId: (p.supplier_id as string | null) ?? null,
      category: catName.get(s(p.category_id)) ?? '',
      onHand: onHand.get(s(p.id)) ?? 0,
      lastSoldAt: lastSale.get(s(p.id)) ?? null,
    })),
    customers: rows(customers).map((c) => ({ id: s(c.id), name: s(c.name), email: s(c.email), spent: n(c.total_spent), orders: n(c.orders_count), lastOrderAt: (c.last_order_at as string | null) ?? null })),
    adDaily: rows(ads).map((a) => ({ day: s(a.day), ad: s(a.ad_external_id), name: adName.get(s(a.ad_external_id)) ?? 'Ad', spend: n(a.spend), purchases: n(a.purchases), value: n(a.purchase_value) })),
    expenses: rows(expenses).map((e) => ({ date: s(e.date), amount: n(e.amount), category: s(e.category), source: s(e.source) })),
    writeOffs: rows(writeOffs).map((w) => ({ date: s(w.happened_on), total: n(w.total), reason: s(w.reason) })),
    purchaseOrders: rows(pos).map((p) => ({
      id: s(p.id),
      number: s(p.number),
      supplier: supplierName.get(s(p.supplier_id)) ?? '',
      status: s(p.status),
      expected: (p.expected_date as string | null) ?? null,
      total: ((p.ec_po_lines ?? []) as Row[]).reduce((t, l) => t + n(l.quantity) * n(l.unit_cost), 0),
      currency: s(p.currency) || 'AUD',
    })),
    payments: rows(payments).map((p) => ({
      number: s((p.ec_purchase_orders as Row | null)?.number),
      kind: s(p.kind),
      amount: n(p.amount),
      currency: s((p.ec_purchase_orders as Row | null)?.currency) || 'AUD',
      due: (p.due_date as string | null) ?? null,
    })),
    batches: rows(batches).map((b) => ({ product: productName.get(variantProduct.get(s(b.variant_id)) ?? '') ?? 'Product', expiry: s(b.expiry_date), quantity: n(b.quantity) })),
    priceRises: rows(rises).map((r) => ({ supplier: supplierName.get(s(r.supplier_id)) ?? 'A supplier', product: productName.get(variantProduct.get(s(r.variant_id)) ?? '') ?? 'a product', from: n(r.old_price), to: n(r.new_price), at: s(r.changed_at) })),
    suppliers: rows(suppliers).map((x) => ({ id: s(x.id), name: s(x.name), leadTimeDays: n(x.lead_time_days) || 14 })),
  };
}
