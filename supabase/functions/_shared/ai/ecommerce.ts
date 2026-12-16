// NexGain E-commerce (System 8): what the AI Assistant can look up, what it can
// offer to do (only after the owner taps Yes: add a product, create a
// discount code, start a purchase order), and the daily health checks.
//
//   Real profit = sales (ex GST) - refunds - landed cost - packaging - shipping
//                 - payment & platform fees - stock written off - ad spend
//                 - other business expenses.
// Pure functions (no database): ecommerce-data.ts loads the data.
import { addDays, dateKeyOf, inRange, previousPeriod, resolvePeriod, todayKey, type DateRange } from './dates.ts';
import type { ActionCard, ActionKind, DateKey, Insight } from './types.ts';

export type EcOrderRow = {
  id: string;
  number: string;
  placedAt: string;
  channel: string;
  status: string;
  paymentStatus: string;
  customerId: string | null;
  customerName: string;
  total: number;
  tax: number;
  refunded: number;
  shippingCharged: number;
  shippingCost: number;
  packaging: number;
  fees: number;
  cost: number;
  country: string;
  items: { productId: string | null; name: string; quantity: number; total: number }[];
};
export type EcProductRow = { id: string; name: string; sku: string; price: number | null; cost: number | null; status: string; stockMode: string; lowStock: number; supplierId: string | null; category: string; onHand: number; lastSoldAt: string | null };
export type EcData = {
  businessName: string;
  usesGst: boolean;
  orders: EcOrderRow[];
  products: EcProductRow[];
  customers: { id: string; name: string; email: string; spent: number; orders: number; lastOrderAt: string | null }[];
  adDaily: { day: DateKey; ad: string; name: string; spend: number; purchases: number; value: number }[];
  expenses: { date: DateKey; amount: number; category: string; source: string }[];
  writeOffs: { date: DateKey; total: number; reason: string }[];
  purchaseOrders: { id: string; number: string; supplier: string; status: string; expected: DateKey | null; total: number; currency: string }[];
  payments: { number: string; kind: string; amount: number; currency: string; due: DateKey | null }[];
  batches: { product: string; expiry: DateKey; quantity: number }[];
  priceRises: { supplier: string; product: string; from: number; to: number; at: string }[];
  suppliers: { id: string; name: string; leadTimeDays: number }[];
};

const round = (n: number) => Math.round(n * 100) / 100;
const money = (n: number) => `$${round(n).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const live = (o: EcOrderRow) => o.status !== 'cancelled' && o.paymentStatus !== 'failed';

/** Real profit for a period (see the header). */
export function ecMoney(d: EcData, r: Pick<DateRange, 'start' | 'end'>) {
  const orders = d.orders.filter((o) => live(o) && inRange(dateKeyOf(o.placedAt), r));
  const sales = orders.reduce((t, o) => t + o.total, 0);
  const tax = orders.reduce((t, o) => t + o.tax, 0);
  const refunds = orders.reduce((t, o) => t + (o.total > 0 ? o.refunded * ((o.total - o.tax) / o.total) : o.refunded), 0);
  const goods = orders.reduce((t, o) => t + o.cost, 0);
  const shipping = orders.reduce((t, o) => t + o.shippingCost, 0);
  const packaging = orders.reduce((t, o) => t + o.packaging, 0);
  const fees = orders.reduce((t, o) => t + o.fees, 0);
  const ads = d.adDaily.filter((a) => inRange(a.day, r)).reduce((t, a) => t + a.spend, 0);
  const writeOffs = d.writeOffs.filter((w) => inRange(w.date, r)).reduce((t, w) => t + w.total, 0);
  // Ad spend is already counted from Meta; the "Advertising" expense lines NexGain makes for it aren't counted twice.
  const expenses = d.expenses.filter((e) => inRange(e.date, r) && e.source !== 'ads').reduce((t, e) => t + e.amount, 0);
  const net = sales - (d.usesGst ? tax : 0) - refunds;
  const profitBeforeAds = net - goods - shipping - packaging - fees - writeOffs;
  return {
    orders: orders.length,
    sales: round(sales),
    sales_ex_gst: round(sales - (d.usesGst ? tax : 0)),
    refunds: round(refunds),
    product_costs: round(goods),
    shipping: round(shipping),
    packaging: round(packaging),
    fees: round(fees),
    stock_written_off: round(writeOffs),
    ad_spend: round(ads),
    other_expenses: round(expenses),
    profit_before_ads: round(profitBeforeAds),
    real_profit: round(profitBeforeAds - ads - expenses),
    average_order: orders.length ? round(sales / orders.length) : 0,
  };
}

/** Units, revenue and profit per product in a period. */
export function productSales(d: EcData, r: Pick<DateRange, 'start' | 'end'>) {
  const m = new Map<string, { name: string; units: number; revenue: number; profit: number }>();
  for (const o of d.orders.filter((x) => live(x) && inRange(dateKeyOf(x.placedAt), r))) {
    const itemsTotal = o.items.reduce((t, i) => t + i.total, 0) || 1;
    const overhead = o.shippingCost + o.packaging + o.fees;
    const costPerItem = o.cost;
    for (const i of o.items) {
      const k = i.productId ?? i.name;
      const share = i.total / itemsTotal;
      const x = m.get(k) ?? { name: i.name, units: 0, revenue: 0, profit: 0 };
      x.units += i.quantity;
      const net = i.total * (d.usesGst && o.total > 0 ? (o.total - o.tax) / o.total : 1);
      x.revenue += net;
      x.profit += net - costPerItem * share - overhead * share;
      m.set(k, x);
    }
  }
  return [...m.entries()].map(([id, x]) => ({ id, ...x, revenue: round(x.revenue), profit: round(x.profit) }));
}

// ---------------------------------------------------------------------------
// Prompt and tools
// ---------------------------------------------------------------------------

export const ECOMMERCE_PROMPT = `This business is an ONLINE STORE (NexGain E-commerce): it sells through Shopify and other channels, marketplaces, social shops, markets and by hand. It is not a trades business.
- Revenue is ORDERS (every channel), never only paid invoices. For revenue, profit, "how am I going", costs or margins use ecommerce_money (not get_revenue_and_profit). Real profit = sales ex GST - refunds - landed product cost - shipping - packaging - payment & platform fees - stock written off - ad spend - other expenses.
- Products, stock, low / dead stock and best or worst sellers: ecommerce_products. Orders (to ship, late, by channel, a customer's orders): ecommerce_orders. Customers (top, at risk, repeat rate): ecommerce_customers. Meta ad spend, ROAS and real profit per ad: ecommerce_ads (NexGain only READS ads; it never changes them). Suppliers, purchase orders, payments due, deliveries: ecommerce_suppliers.
- You can OFFER to: add a product (ecommerce_propose_add_product), create a discount code (ecommerce_propose_discount) and start a purchase order for items to reorder (ecommerce_propose_purchase_order). These show a Yes / No card; nothing changes until the owner taps Yes. Never say something was done until they have.
- You can write product descriptions, Instagram captions and customer replies straight in your answer when asked (the owner copies them). Use Australian English. No unprovable claims (ACCC) and no therapeutic claims (TGA).`;

const PERIOD = { type: 'string', description: 'A period: today, yesterday, this_week, last_week, this_month, last_month, last_30_days, this_financial_year, "month:YYYY-MM", "since:YYYY-MM-DD" or "YYYY-MM-DD..YYYY-MM-DD".' };

export const ECOMMERCE_TOOL_DEFINITIONS = [
  { name: 'ecommerce_money', description: 'Sales, refunds, product costs, shipping, packaging, fees, write-offs, ad spend, other expenses, real profit and average order for a period, compared with the period before, and by channel.', input_schema: { type: 'object', properties: { period: PERIOD }, additionalProperties: false } },
  { name: 'ecommerce_products', description: 'Products: best and worst sellers by units, revenue AND profit in a period, stock on hand, low stock, dead stock (no sale in 90 days), expiring batches. Optionally one product by name.', input_schema: { type: 'object', properties: { period: PERIOD, name: { type: 'string' } }, additionalProperties: false } },
  { name: 'ecommerce_orders', description: 'Orders: counts by status and channel, to ship, late (past ship-by), refunds; or find orders by number or customer name. Up to 30 listed.', input_schema: { type: 'object', properties: { period: PERIOD, search: { type: 'string' } }, additionalProperties: false } },
  { name: 'ecommerce_customers', description: 'Customers: top spenders, repeat customer rate, average lifetime spend, at-risk (no order in 90 days), top 10% share of revenue.', input_schema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'ecommerce_ads', description: 'Meta ads (read-only): spend, purchases, purchase value, ROAS and estimated real profit per ad and in total for a period.', input_schema: { type: 'object', properties: { period: PERIOD }, additionalProperties: false } },
  { name: 'ecommerce_suppliers', description: 'Suppliers: open purchase orders (status, expected date), deposit / balance payments due, supplier price rises in the last 90 days.', input_schema: { type: 'object', properties: {}, additionalProperties: false } },
  {
    name: 'ecommerce_propose_add_product',
    description: 'Offer to add a product (name, price incl. GST, optional cost, category, SKU, description). Shows a Yes / No card.',
    input_schema: { type: 'object', properties: { name: { type: 'string' }, price: { type: 'number' }, cost: { type: 'number' }, category: { type: 'string' }, sku: { type: 'string' }, description: { type: 'string' } }, required: ['name', 'price'], additionalProperties: false },
  },
  {
    name: 'ecommerce_propose_discount',
    description: 'Offer to create a discount code: percent or dollars off, optional end date (YYYY-MM-DD). Created on Shopify too when connected. Shows a Yes / No card.',
    input_schema: { type: 'object', properties: { code: { type: 'string' }, percent: { type: 'number' }, amount: { type: 'number' }, ends: { type: 'string' } }, required: ['code'], additionalProperties: false },
  },
  {
    name: 'ecommerce_propose_purchase_order',
    description: 'Offer to start a draft purchase order with a supplier for the products to reorder (or the listed product names and quantities). The owner then checks it and emails it. Shows a Yes / No card.',
    input_schema: { type: 'object', properties: { supplier: { type: 'string' }, items: { type: 'array', items: { type: 'object', properties: { product: { type: 'string' }, quantity: { type: 'number' } }, required: ['product', 'quantity'] } } }, additionalProperties: false },
  },
] as const;

/** General lookups an online store doesn't use (jobs; revenue comes from ecommerce_money). */
export const NOT_FOR_ECOMMERCE = new Set(['search_jobs', 'get_revenue_and_profit']);

let actionCount = 0;
function propose(kind: ActionKind, question: string, details: string[], payload: Record<string, string | number | null>) {
  const card: ActionCard = { id: `ec-${Date.now().toString(36)}-${actionCount++}`, kind, question, details, payload };
  return { result: { status: 'waiting_for_owner', shown_to_owner: question, note: 'Nothing is changed until the owner taps Yes on the card.' }, actions: [card] };
}

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const period = (v: unknown, now: Date) => resolvePeriod(typeof v === 'string' ? v : 'this_month', now) ?? resolvePeriod('this_month', now)!;

export function runEcommerceTool(d: EcData, name: string, input: Record<string, unknown>, now = new Date()): { result: unknown; actions?: ActionCard[] } {
  const today = todayKey(now);
  switch (name) {
    case 'ecommerce_money': {
      const r = period(input.period, now);
      const before = previousPeriod(r);
      const channels = new Map<string, { orders: number; sales: number; fees: number }>();
      for (const o of d.orders.filter((x) => live(x) && inRange(dateKeyOf(x.placedAt), r))) {
        const c = channels.get(o.channel) ?? { orders: 0, sales: 0, fees: 0 };
        c.orders++;
        c.sales += o.total;
        c.fees += o.fees;
        channels.set(o.channel, c);
      }
      return {
        result: {
          period: r.label,
          ...ecMoney(d, r),
          by_channel: [...channels.entries()].map(([channel, c]) => ({ channel, orders: c.orders, sales: round(c.sales), fees: round(c.fees), fee_percent: c.sales ? round((c.fees / c.sales) * 100) : 0 })),
          previous: { period: before.label, ...ecMoney(d, before) },
        },
      };
    }
    case 'ecommerce_products': {
      const r = period(input.period, now);
      const sales = productSales(d, r).sort((a, b) => b.revenue - a.revenue);
      const only = text(input.name)?.toLowerCase();
      const products = only ? d.products.filter((p) => p.name.toLowerCase().includes(only)) : d.products;
      const dead = d.products.filter((p) => p.onHand > 0 && (!p.lastSoldAt || dateKeyOf(p.lastSoldAt) < addDays(today, -90)));
      return {
        result: {
          period: r.label,
          best_by_revenue: sales.slice(0, 8),
          best_by_profit: [...sales].sort((a, b) => b.profit - a.profit).slice(0, 8),
          worst_by_profit: [...sales].sort((a, b) => a.profit - b.profit).slice(0, 5),
          best_by_units: [...sales].sort((a, b) => b.units - a.units).slice(0, 8),
          products: products.slice(0, 40).map((p) => ({ name: p.name, sku: p.sku, price: p.price, cost: p.cost, on_hand: p.stockMode === 'tracked' ? p.onHand : p.stockMode, low_stock_at: p.lowStock, status: p.status })),
          low_stock: d.products.filter((p) => p.stockMode === 'tracked' && p.status === 'active' && p.onHand <= p.lowStock).map((p) => ({ name: p.name, on_hand: p.onHand, alert_at: p.lowStock })),
          dead_stock: dead.slice(0, 15).map((p) => ({ name: p.name, on_hand: p.onHand, last_sold: p.lastSoldAt ? dateKeyOf(p.lastSoldAt) : 'never' })),
          expiring_soon: d.batches.filter((b) => b.expiry <= addDays(today, 60)).slice(0, 15),
        },
      };
    }
    case 'ecommerce_orders': {
      const r = period(input.period, now);
      const q = text(input.search)?.toLowerCase();
      const inPeriod = d.orders.filter((o) => inRange(dateKeyOf(o.placedAt), r));
      const open = d.orders.filter((o) => ['unfulfilled', 'packing', 'packed'].includes(o.status) && o.paymentStatus === 'paid');
      const found = q ? d.orders.filter((o) => o.number.toLowerCase().includes(q) || o.customerName.toLowerCase().includes(q)) : inPeriod;
      const byStatus = new Map<string, number>();
      for (const o of inPeriod) byStatus.set(o.status, (byStatus.get(o.status) ?? 0) + 1);
      return {
        result: {
          period: r.label,
          orders: inPeriod.length,
          by_status: Object.fromEntries(byStatus),
          to_ship_now: open.length,
          refunded: inPeriod.filter((o) => o.refunded > 0).length,
          list: found.slice(0, 30).map((o) => ({ number: o.number, date: dateKeyOf(o.placedAt), customer: o.customerName, channel: o.channel, total: o.total, status: o.status, payment: o.paymentStatus })),
        },
      };
    }
    case 'ecommerce_customers': {
      const withOrders = d.customers.filter((c) => c.orders > 0).sort((a, b) => b.spent - a.spent);
      const total = withOrders.reduce((t, c) => t + c.spent, 0);
      const top = withOrders.slice(0, Math.max(1, Math.ceil(withOrders.length * 0.1)));
      return {
        result: {
          customers: withOrders.length,
          repeat_rate: withOrders.length ? `${Math.round((withOrders.filter((c) => c.orders >= 2).length / withOrders.length) * 100)}%` : null,
          average_lifetime_spend: withOrders.length ? round(total / withOrders.length) : 0,
          top_10_percent_share_of_revenue: total ? `${Math.round((top.reduce((t, c) => t + c.spent, 0) / total) * 100)}%` : null,
          top_customers: withOrders.slice(0, 10).map((c) => ({ name: c.name || c.email, spent: round(c.spent), orders: c.orders })),
          at_risk: withOrders.filter((c) => c.lastOrderAt && dateKeyOf(c.lastOrderAt) < addDays(today, -90)).slice(0, 10).map((c) => ({ name: c.name || c.email, spent: round(c.spent), last_order: dateKeyOf(c.lastOrderAt!) })),
        },
      };
    }
    case 'ecommerce_ads': {
      const r = period(input.period, now);
      const rows = d.adDaily.filter((a) => inRange(a.day, r));
      const m = ecMoney(d, r);
      const profitPerOrder = m.orders ? m.profit_before_ads / m.orders : 0;
      const byAd = new Map<string, { name: string; spend: number; purchases: number; value: number }>();
      for (const a of rows) {
        const x = byAd.get(a.ad) ?? { name: a.name, spend: 0, purchases: 0, value: 0 };
        x.spend += a.spend;
        x.purchases += a.purchases;
        x.value += a.value;
        byAd.set(a.ad, x);
      }
      const ads = [...byAd.values()].map((x) => ({ name: x.name, spend: round(x.spend), purchases: x.purchases, purchase_value: round(x.value), roas: x.spend ? round(x.value / x.spend) : 0, est_real_profit: round(x.purchases * profitPerOrder - x.spend) }));
      const spend = rows.reduce((t, a) => t + a.spend, 0);
      const value = rows.reduce((t, a) => t + a.value, 0);
      return { result: { period: r.label, spend: round(spend), purchase_value: round(value), roas: spend ? round(value / spend) : 0, real_profit_after_ads: m.real_profit, ads: ads.sort((a, b) => b.spend - a.spend).slice(0, 20), note: 'NexGain only reads ads. Changes are made in Meta Ads Manager.' } };
    }
    case 'ecommerce_suppliers':
      return {
        result: {
          open_purchase_orders: d.purchaseOrders.filter((p) => !['draft', 'completed', 'cancelled'].includes(p.status)).slice(0, 20),
          payments_due: d.payments.filter((p) => p.due).sort((a, b) => (a.due ?? '').localeCompare(b.due ?? '')).slice(0, 10),
          price_rises_last_90_days: d.priceRises.slice(0, 15),
        },
      };
    case 'ecommerce_propose_add_product': {
      const nm = text(input.name);
      const price = Number(input.price);
      if (!nm || !(price >= 0)) return { result: { error: 'Need a name and a price.' } };
      const cost = Number.isFinite(Number(input.cost)) ? Number(input.cost) : null;
      return propose('ec_add_product', `Add “${nm}” at ${money(price)}?`, [cost != null ? `Cost ${money(cost)}` : 'No cost yet', text(input.category) ? `Category: ${text(input.category)}` : '', text(input.sku) ? `SKU ${text(input.sku)}` : ''].filter(Boolean), {
        name: nm,
        price,
        cost,
        category: text(input.category),
        sku: text(input.sku),
        description: text(input.description),
      });
    }
    case 'ecommerce_propose_discount': {
      const code = text(input.code)?.toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      const percent = Number(input.percent);
      const amount = Number(input.amount);
      if (!code || (!(percent > 0) && !(amount > 0))) return { result: { error: 'Need a code and a percent or dollar amount.' } };
      const ends = typeof input.ends === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.ends) ? input.ends : null;
      return propose('ec_create_discount', `Create discount code ${code} (${percent > 0 ? `${percent}% off` : `${money(amount)} off`})?`, [ends ? `Ends ${ends}` : 'No end date'], {
        code,
        percent: percent > 0 ? percent : null,
        amount: amount > 0 ? amount : null,
        ends,
      });
    }
    case 'ecommerce_propose_purchase_order': {
      const wanted = Array.isArray(input.items) ? (input.items as { product?: unknown; quantity?: unknown }[]) : [];
      const lines = (wanted.length
        ? wanted.map((w) => {
            const p = d.products.find((x) => x.name.toLowerCase() === String(w.product ?? '').toLowerCase()) ?? d.products.find((x) => x.name.toLowerCase().includes(String(w.product ?? '').toLowerCase()));
            return p ? { id: p.id, name: p.name, qty: Math.max(1, Math.round(Number(w.quantity) || 1)), supplierId: p.supplierId } : null;
          })
        : d.products.filter((p) => p.stockMode === 'tracked' && p.status === 'active' && p.onHand <= p.lowStock).map((p) => ({ id: p.id, name: p.name, qty: Math.max(p.lowStock * 2 - p.onHand, 1), supplierId: p.supplierId }))
      ).filter(Boolean) as { id: string; name: string; qty: number; supplierId: string | null }[];
      if (!lines.length) return { result: { error: 'Nothing to reorder found.' } };
      const sup = text(input.supplier)?.toLowerCase();
      const supplier = (sup ? d.suppliers.find((s) => s.name.toLowerCase().includes(sup)) : null) ?? d.suppliers.find((s) => s.id === lines[0].supplierId) ?? null;
      return propose('ec_create_po', `Start a purchase order${supplier ? ` with ${supplier.name}` : ''} for ${lines.length} product${lines.length === 1 ? '' : 's'}?`, lines.slice(0, 8).map((l) => `${l.qty} × ${l.name}`), {
        supplier_id: supplier?.id ?? null,
        product_ids: lines.map((l) => l.id).join(','),
        quantities: lines.map((l) => l.qty).join(','),
      });
    }
    default:
      return { result: { error: 'Unknown lookup.' } };
  }
}

// ---------------------------------------------------------------------------
// Daily health checks (AI Insights)
// ---------------------------------------------------------------------------

export const ECOMMERCE_GENERAL_CHECKS = new Set(['super_overdue', 'contractor_insurance_expiring', 'qualification_expiring', 'recurring_costs', 'unusual_spending', 'spending_category_increase', 'labour_cost_high']);

export function ecommerceInsights(d: EcData, now = new Date()): Insight[] {
  const out: Insight[] = [];
  const today = todayKey(now);
  const last30 = { start: addDays(today, -30), end: addDays(today, 1) };
  const prev30 = { start: addDays(today, -60), end: addDays(today, -30) };
  const add = (i: Omit<Insight, 'related' | 'placements' | 'estimatedSaving'> & Partial<Pick<Insight, 'placements' | 'estimatedSaving'>>) =>
    out.push({ related: [], placements: i.severity === 'high' ? ['attention', 'analytics', 'notification'] : ['attention', 'analytics'], estimatedSaving: null, ...i });

  // 1. Fast sellers running out (sold in the last 14 days vs stock left).
  const sold14 = productSales(d, { start: addDays(today, -14), end: addDays(today, 1) });
  for (const p of d.products.filter((x) => x.stockMode === 'tracked' && x.status === 'active')) {
    const s = sold14.find((x) => x.id === p.id);
    if (!s || s.units < 5) continue;
    const perDay = s.units / 14;
    const daysLeft = Math.floor(p.onHand / perDay);
    const lead = d.suppliers.find((x) => x.id === p.supplierId)?.leadTimeDays ?? 14;
    if (daysLeft <= lead + 3) {
      add({ key: `ec_fast:${p.id}`, check: 'ecommerce_fast_seller', area: 'jobs', severity: daysLeft <= lead ? 'high' : 'medium', title: `${p.name} will sell out in about ${daysLeft} day${daysLeft === 1 ? '' : 's'}`, summary: `Selling ${round(perDay)} a day with ${p.onHand} left; the supplier takes about ${lead} days.`, suggestion: 'Reorder now (Stock › Reorder suggestions, or ask me to start a purchase order).', metrics: { per_day: round(perDay), on_hand: p.onHand, lead_days: lead } });
    }
  }

  // 2. Low stock (at or below the alert level) not already covered above.
  const low = d.products.filter((p) => p.stockMode === 'tracked' && p.status === 'active' && p.onHand <= p.lowStock && !out.some((i) => i.key === `ec_fast:${p.id}`));
  if (low.length) add({ key: `ec_low:${today.slice(0, 7)}:${low.length}`, check: 'ecommerce_low_stock', area: 'jobs', severity: low.some((p) => p.onHand === 0) ? 'high' : 'medium', title: `${low.length} product${low.length === 1 ? ' is' : 's are'} low on stock`, summary: low.slice(0, 5).map((p) => `${p.name} (${p.onHand})`).join(', '), suggestion: 'Reorder, or set them to pre-order so you don’t lose sales.', metrics: { products: low.length } });

  // 3. Stock expiring in 30 days.
  const exp = d.batches.filter((b) => b.expiry <= addDays(today, 30) && b.quantity > 0);
  if (exp.length) add({ key: `ec_expiry:${exp.map((b) => b.expiry).sort()[0]}`, check: 'ecommerce_expiry', area: 'jobs', severity: exp.some((b) => b.expiry < today) ? 'high' : 'medium', title: `${exp.reduce((t, b) => t + b.quantity, 0)} units expire within 30 days`, summary: exp.slice(0, 4).map((b) => `${b.product}: ${b.quantity} on ${b.expiry}`).join('; '), suggestion: 'Sell them first: a bundle, a gift with purchase or a short sale.', metrics: { batches: exp.length } });

  // 4. Supplier price rises in the last 90 days.
  for (const pr of d.priceRises.filter((x) => x.to > x.from * 1.05).slice(0, 3)) {
    add({ key: `ec_price_rise:${pr.supplier}:${pr.product}:${pr.at.slice(0, 10)}`, check: 'ecommerce_supplier_price', area: 'spending', severity: 'medium', title: `${pr.supplier} raised ${pr.product} by ${Math.round(((pr.to - pr.from) / pr.from) * 100)}%`, summary: `From ${pr.from} to ${pr.to} (their currency).`, suggestion: 'Check your margin still works, ask for a better price, or compare other suppliers.', metrics: { from: pr.from, to: pr.to } });
  }

  // 5. Payment / platform fees rising as a share of sales.
  const m30 = ecMoney(d, last30);
  const mPrev = ecMoney(d, prev30);
  if (m30.sales > 500 && mPrev.sales > 500) {
    const a = m30.fees / m30.sales;
    const b = mPrev.fees / mPrev.sales;
    if (a > b * 1.2 && a - b > 0.005) add({ key: `ec_fees:${today.slice(0, 7)}`, check: 'ecommerce_fees', area: 'spending', severity: 'medium', title: 'Fees are taking a bigger cut', summary: `Payment and platform fees were ${round(a * 100)}% of sales in the last 30 days, up from ${round(b * 100)}%.`, suggestion: 'Check which channel’s fees went up (Analytics › By channel) and steer customers to the cheapest one.', estimatedSaving: round((a - b) * m30.sales), metrics: { now: round(a * 100), before: round(b * 100) } });
  }

  // 6. Shipping losing money.
  const shipped = d.orders.filter((o) => live(o) && inRange(dateKeyOf(o.placedAt), last30) && (o.shippingCost > 0 || o.packaging > 0));
  const charged = shipped.reduce((t, o) => t + o.shippingCharged, 0);
  const cost = shipped.reduce((t, o) => t + o.shippingCost + o.packaging, 0);
  if (shipped.length >= 10 && cost - charged > 50) add({ key: `ec_shipping:${today.slice(0, 7)}`, check: 'ecommerce_shipping_loss', area: 'spending', severity: cost - charged > 300 ? 'high' : 'medium', title: `Shipping lost you ${money(cost - charged)} in 30 days`, summary: `Customers paid ${money(charged)} for shipping on ${shipped.length} orders; shipping and packaging cost ${money(cost)}.`, suggestion: 'Raise shipping prices or the free-shipping threshold, or compare couriers (Shipping › To ship).', estimatedSaving: round(cost - charged), metrics: { charged: round(charged), cost: round(cost) } });

  // 7. Top customers' share of revenue.
  const cs = d.customers.filter((c) => c.orders > 0).sort((a, b) => b.spent - a.spent);
  const total = cs.reduce((t, c) => t + c.spent, 0);
  if (cs.length >= 20 && total > 0) {
    const top = cs.slice(0, Math.ceil(cs.length * 0.1));
    const share = top.reduce((t, c) => t + c.spent, 0) / total;
    if (share > 0.4) add({ key: `ec_top_customers:${today.slice(0, 7)}`, check: 'ecommerce_customer_concentration', area: 'finance', severity: 'low', title: `Your top 10% of customers bring in ${Math.round(share * 100)}% of sales`, summary: `${top.length} customers spent ${money(top.reduce((t, c) => t + c.spent, 0))}.`, suggestion: 'Look after them: a VIP early-access email or a thank-you gift keeps them buying.', metrics: { share: Math.round(share * 100) } });
  }

  // 8. Ads not paying for themselves.
  const ads30 = d.adDaily.filter((a) => inRange(a.day, last30));
  const spend = ads30.reduce((t, a) => t + a.spend, 0);
  if (spend > 100) {
    const profitPerOrder = m30.orders ? m30.profit_before_ads / m30.orders : 0;
    const purchases = ads30.reduce((t, a) => t + a.purchases, 0);
    const adProfit = purchases * profitPerOrder - spend;
    if (adProfit < 0) add({ key: `ec_ads_loss:${today.slice(0, 7)}`, check: 'ecommerce_ads', area: 'spending', severity: adProfit < -300 ? 'high' : 'medium', title: `Ads cost more than they made (${money(-adProfit)} in 30 days)`, summary: `${money(spend)} spent for ${Math.round(purchases)} purchases; each order makes about ${money(profitPerOrder)} before ads.`, suggestion: 'Pause the ads losing money and put the budget into the profitable ones (change them in Meta Ads Manager; see Ads).', estimatedSaving: round(-adProfit), metrics: { spend: round(spend), purchases } });
  }

  // 9. Dead stock tying up money.
  const dead = d.products.filter((p) => p.stockMode === 'tracked' && p.onHand > 0 && (!p.lastSoldAt || dateKeyOf(p.lastSoldAt) < addDays(today, -90)));
  const deadValue = dead.reduce((t, p) => t + p.onHand * (p.cost ?? 0), 0);
  if (dead.length && deadValue > 200) add({ key: `ec_dead:${today.slice(0, 7)}`, check: 'ecommerce_dead_stock', area: 'finance', severity: 'low', title: `${money(deadValue)} of stock hasn’t sold in 90 days`, summary: dead.slice(0, 5).map((p) => p.name).join(', '), suggestion: 'Clear it: bundle it with a best seller, a sale, or a free gift with orders over a set amount.', metrics: { products: dead.length, value: round(deadValue) } });

  return out;
}

/** The general checks that fit, plus the e-commerce ones. */
export function ecommerceHealthCheck(general: Insight[], d: EcData, now = new Date()) {
  return [...general.filter((i) => ECOMMERCE_GENERAL_CHECKS.has(i.check)), ...ecommerceInsights(d, now)];
}

/** The Monday summary (push + in-app): last week's numbers and the week's to-do list. */
export function weeklySummary(d: EcData, now = new Date()) {
  const today = todayKey(now);
  const week = { start: addDays(today, -7), end: today, label: 'last 7 days' };
  const m = ecMoney(d, week);
  const best = productSales(d, week).sort((a, b) => b.profit - a.profit)[0];
  const ads = d.adDaily.filter((a) => inRange(a.day, week));
  const adSpend = ads.reduce((t, a) => t + a.spend, 0);
  const adValue = ads.reduce((t, a) => t + a.value, 0);
  const low = d.products.filter((p) => p.stockMode === 'tracked' && p.status === 'active' && p.onHand <= p.lowStock);
  const due = d.purchaseOrders.filter((p) => p.expected && p.expected >= today && p.expected <= addDays(today, 7));
  const pay = d.payments.filter((p) => p.due && p.due <= addDays(today, 7));
  const todo = [
    low.length ? `Reorder ${low.length} low-stock product${low.length === 1 ? '' : 's'}` : null,
    due.length ? `${due.length} supplier deliver${due.length === 1 ? 'y' : 'ies'} due this week` : null,
    pay.length ? `${pay.length} supplier payment${pay.length === 1 ? '' : 's'} due` : null,
    adSpend > 0 && adValue < adSpend ? 'Check your ads: they sold less than they cost' : null,
  ].filter(Boolean) as string[];
  const lines = [
    `Sales ${money(m.sales)} from ${m.orders} order${m.orders === 1 ? '' : 's'} · real profit ${money(m.real_profit)}`,
    best ? `Best product: ${best.name} (${money(best.profit)} profit)` : null,
    adSpend > 0 ? `Ads: ${money(adSpend)} spent, ROAS ${adSpend ? round(adValue / adSpend) : 0}x` : null,
    low.length ? `Low stock: ${low.slice(0, 3).map((p) => p.name).join(', ')}${low.length > 3 ? '…' : ''}` : null,
  ].filter(Boolean) as string[];
  return { title: 'Your week', summary: lines[0], body: [...lines, '', todo.length ? 'This week:' : 'Nothing urgent this week.', ...todo.map((t) => `• ${t}`)].join('\n') };
}
