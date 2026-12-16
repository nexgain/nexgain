// NexGain E-commerce: the maths behind Profit, Analytics and Cash Flow.
//
// The orders, ad spend, expenses and write-offs for a period are loaded once
// (with the owner's own login: Row Level Security keeps it to their business)
// and everything else is worked out here, on the phone, with small pure
// functions (tested in __tests__/part7.test.ts):
//   * real profit per order, product, channel and day / week / month
//   * best and worst sellers by units, revenue and profit
//   * average order, repeat rate, lifetime value, returns rate, sell-through
//   * sales by category, country / state, weekday and hour
//   * cash flow forecast, budget vs actual and break-even
//
// Real profit = sales − GST (when registered) − refunds − product costs −
// shipping − packaging − fees − stock written off − ad spend − other expenses.
// Ad spend comes from Meta (ec_ad_daily); the "Advertising" expense lines
// NexGain makes for it (source 'ads') aren't counted twice.
import { businessStore } from '@/data/business';
import { businessUsesGst } from '@/data/super-rules';
import { supabase } from '@/lib/supabase';

type Row = Record<string, unknown>;
const num = (v: unknown) => (v == null || v === '' ? 0 : Number(v) || 0);
const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));
const round = (n: number) => Math.round(n * 100) / 100;

export type ROrderItem = { productId: string | null; variantId: string | null; name: string; quantity: number; total: number };
export type ROrder = {
  id: string;
  number: string;
  placedAt: string;
  channelId: string | null;
  channel: string;
  status: string;
  paymentStatus: string;
  customerId: string | null;
  customerName: string;
  total: number;
  tax: number;
  refunded: number;
  shippingCost: number;
  packaging: number;
  fees: number;
  cost: number;
  country: string;
  region: string;
  wholesale: boolean;
  items: ROrderItem[];
};
export type RData = {
  usesGst: boolean;
  orders: ROrder[];
  ads: { day: string; spend: number }[];
  expenses: { date: string; amount: number; category: string; source: string }[];
  writeOffs: { date: string; total: number }[];
};
export type Range = { from: string; to: string };

/** "YYYY-MM-DD" in the phone's time zone. */
export const dayOf = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const dayKey = (d: Date) => dayOf(d.toISOString());
const addDays = (key: string, n: number) => {
  const d = new Date(`${key}T12:00:00`);
  d.setDate(d.getDate() + n);
  return dayKey(d);
};
const inRange = (key: string, r: Range) => key >= r.from && key <= r.to;
/** Orders that count as sales (not cancelled, not failed payments). */
export const isLive = (o: Pick<ROrder, 'status' | 'paymentStatus'>) => o.status !== 'cancelled' && o.paymentStatus !== 'failed';

export type Period = 'week' | 'month' | 'quarter' | 'year' | '30d' | '90d';
export const PERIOD_LABEL: Record<Period, string> = { week: 'This week', month: 'This month', quarter: 'This quarter', year: 'This year', '30d': 'Last 30 days', '90d': 'Last 90 days' };

/** The dates a period covers (weeks start Monday; the Australian year runs July–June). */
export function periodRange(p: Period, now = new Date()): Range {
  const today = dayKey(now);
  const y = now.getFullYear();
  const m = now.getMonth();
  switch (p) {
    case 'week': {
      const back = (now.getDay() + 6) % 7;
      return { from: addDays(today, -back), to: today };
    }
    case 'month':
      return { from: `${y}-${String(m + 1).padStart(2, '0')}-01`, to: today };
    case 'quarter': {
      const q = Math.floor(m / 3) * 3;
      return { from: `${y}-${String(q + 1).padStart(2, '0')}-01`, to: today };
    }
    case 'year':
      return { from: `${m >= 6 ? y : y - 1}-07-01`, to: today };
    case '30d':
      return { from: addDays(today, -29), to: today };
    case '90d':
      return { from: addDays(today, -89), to: today };
  }
}

/** The same length of time just before (to compare with). */
export function previousRange(r: Range): Range {
  const days = Math.round((new Date(`${r.to}T12:00:00`).getTime() - new Date(`${r.from}T12:00:00`).getTime()) / 86_400_000) + 1;
  return { from: addDays(r.from, -days), to: addDays(r.from, -1) };
}

// ---------------------------------------------------------------------------
// Profit
// ---------------------------------------------------------------------------

/** GST in what the customer kept paying (a refund takes its share of GST with it). */
const gstKept = (o: ROrder, usesGst: boolean) => (usesGst ? o.tax * (o.total > 0 ? 1 - Math.min(o.refunded / o.total, 1) : 1) : 0);

/** One order's profit before ad spend and overheads. */
export function orderProfit(o: ROrder, usesGst: boolean) {
  const net = o.total - o.refunded - gstKept(o, usesGst);
  return round(net - o.cost - o.shippingCost - o.packaging - o.fees);
}

export type ProfitTotals = {
  orders: number;
  sales: number;
  refunds: number;
  gst: number;
  goods: number;
  shipping: number;
  packaging: number;
  fees: number;
  grossProfit: number;
  writeOffs: number;
  ads: number;
  expenses: number;
  profit: number;
  margin: number | null;
};

export function profitTotals(d: RData, r: Range): ProfitTotals {
  const orders = d.orders.filter((o) => isLive(o) && inRange(dayOf(o.placedAt), r));
  const sum = (f: (o: ROrder) => number) => orders.reduce((t, o) => t + f(o), 0);
  const sales = sum((o) => o.total);
  const refunds = sum((o) => o.refunded);
  const gst = sum((o) => gstKept(o, d.usesGst));
  const goods = sum((o) => o.cost);
  const shipping = sum((o) => o.shippingCost);
  const packaging = sum((o) => o.packaging);
  const fees = sum((o) => o.fees);
  const grossProfit = sales - refunds - gst - goods - shipping - packaging - fees;
  const writeOffs = d.writeOffs.filter((w) => inRange(w.date, r)).reduce((t, w) => t + w.total, 0);
  const ads = d.ads.filter((a) => inRange(a.day, r)).reduce((t, a) => t + a.spend, 0);
  const expenses = d.expenses.filter((e) => e.source !== 'ads' && inRange(e.date, r)).reduce((t, e) => t + e.amount, 0);
  const profit = grossProfit - writeOffs - ads - expenses;
  const netSales = sales - refunds - gst;
  return {
    orders: orders.length,
    sales: round(sales),
    refunds: round(refunds),
    gst: round(gst),
    goods: round(goods),
    shipping: round(shipping),
    packaging: round(packaging),
    fees: round(fees),
    grossProfit: round(grossProfit),
    writeOffs: round(writeOffs),
    ads: round(ads),
    expenses: round(expenses),
    profit: round(profit),
    margin: netSales > 0 ? Math.round((profit / netSales) * 1000) / 10 : null,
  };
}

export type Grouping = 'day' | 'week' | 'month';
/** The start of the day / week (Monday) / month a date is in. */
export function bucketOf(key: string, g: Grouping) {
  if (g === 'day') return key;
  if (g === 'month') return `${key.slice(0, 7)}-01`;
  const d = new Date(`${key}T12:00:00`);
  return addDays(key, -((d.getDay() + 6) % 7));
}

/** Real profit per day, week or month (ads, expenses and write-offs on the day they happened). */
export function profitOverTime(d: RData, r: Range, g: Grouping) {
  const buckets = new Map<string, { sales: number; grossProfit: number; costs: number }>();
  const add = (key: string, c: Partial<{ sales: number; grossProfit: number; costs: number }>) => {
    const b = bucketOf(key, g);
    const x = buckets.get(b) ?? { sales: 0, grossProfit: 0, costs: 0 };
    buckets.set(b, { sales: x.sales + (c.sales ?? 0), grossProfit: x.grossProfit + (c.grossProfit ?? 0), costs: x.costs + (c.costs ?? 0) });
  };
  for (const o of d.orders) {
    const k = dayOf(o.placedAt);
    if (isLive(o) && inRange(k, r)) add(k, { sales: o.total - o.refunded, grossProfit: orderProfit(o, d.usesGst) });
  }
  for (const a of d.ads) if (inRange(a.day, r)) add(a.day, { costs: a.spend });
  for (const e of d.expenses) if (e.source !== 'ads' && inRange(e.date, r)) add(e.date, { costs: e.amount });
  for (const w of d.writeOffs) if (inRange(w.date, r)) add(w.date, { costs: w.total });
  return [...buckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, v]) => ({ key, sales: round(v.sales), grossProfit: round(v.grossProfit), costs: round(v.costs), profit: round(v.grossProfit - v.costs) }));
}

export type ProductRow = { productId: string; name: string; units: number; revenue: number; profit: number };

/**
 * Units, revenue and profit per product. Each order's costs (product costs,
 * shipping, packaging, fees, GST) are shared between its lines by value.
 */
export function byProduct(d: RData, r: Range): ProductRow[] {
  const m = new Map<string, ProductRow>();
  for (const o of d.orders) {
    if (!isLive(o) || !inRange(dayOf(o.placedAt), r)) continue;
    const lines = o.items.filter((i) => i.quantity > 0);
    const value = lines.reduce((t, i) => t + i.total, 0);
    const profit = orderProfit(o, d.usesGst);
    for (const i of lines) {
      const key = i.productId ?? `name:${i.name}`;
      const share = value > 0 ? i.total / value : 1 / lines.length;
      const x = m.get(key) ?? { productId: key, name: i.name, units: 0, revenue: 0, profit: 0 };
      x.units += i.quantity;
      x.revenue += i.total * (o.total > 0 ? 1 - Math.min(o.refunded / o.total, 1) : 1);
      x.profit += profit * share;
      m.set(key, x);
    }
  }
  return [...m.values()].map((x) => ({ ...x, revenue: round(x.revenue), profit: round(x.profit) }));
}

export type GroupRow = { key: string; orders: number; sales: number; profit: number };
function groupOrders(d: RData, r: Range, keyOf: (o: ROrder) => string): GroupRow[] {
  const m = new Map<string, GroupRow>();
  for (const o of d.orders) {
    if (!isLive(o) || !inRange(dayOf(o.placedAt), r)) continue;
    const key = keyOf(o);
    const x = m.get(key) ?? { key, orders: 0, sales: 0, profit: 0 };
    x.orders++;
    x.sales += o.total - o.refunded;
    x.profit += orderProfit(o, d.usesGst);
    m.set(key, x);
  }
  return [...m.values()].map((x) => ({ ...x, sales: round(x.sales), profit: round(x.profit) })).sort((a, b) => b.sales - a.sales);
}
export const byChannel = (d: RData, r: Range) => groupOrders(d, r, (o) => (o.wholesale ? 'Wholesale' : o.channel || 'Manual'));
export const byCountry = (d: RData, r: Range) => groupOrders(d, r, (o) => o.country || 'Unknown');
export const byRegion = (d: RData, r: Range, country = 'AU') => groupOrders({ ...d, orders: d.orders.filter((o) => o.country === country) }, r, (o) => o.region || 'Unknown');
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const byWeekday = (d: RData, r: Range) => {
  const rows = groupOrders(d, r, (o) => String(new Date(o.placedAt).getDay()));
  return [1, 2, 3, 4, 5, 6, 0].map((i) => ({ ...(rows.find((x) => x.key === String(i)) ?? { key: String(i), orders: 0, sales: 0, profit: 0 }), label: WEEKDAYS[i] }));
};
export const byHour = (d: RData, r: Range) => {
  const rows = groupOrders(d, r, (o) => String(new Date(o.placedAt).getHours()));
  return Array.from({ length: 24 }, (_, h) => ({ ...(rows.find((x) => x.key === String(h)) ?? { key: String(h), orders: 0, sales: 0, profit: 0 }), label: `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}` }));
};
export function byCategory(rows: ProductRow[], categoryOf: (productId: string) => string) {
  const m = new Map<string, { key: string; units: number; revenue: number; profit: number }>();
  for (const p of rows) {
    const key = categoryOf(p.productId) || 'No category';
    const x = m.get(key) ?? { key, units: 0, revenue: 0, profit: 0 };
    x.units += p.units;
    x.revenue += p.revenue;
    x.profit += p.profit;
    m.set(key, x);
  }
  return [...m.values()].map((x) => ({ ...x, revenue: round(x.revenue), profit: round(x.profit) })).sort((a, b) => b.revenue - a.revenue);
}

export type RankBy = 'units' | 'revenue' | 'profit';
/** Best and worst sellers (worst = the products that sold least, or lost money). */
export function rankProducts(rows: ProductRow[], by: RankBy, n = 5) {
  const sorted = [...rows].sort((a, b) => b[by] - a[by]);
  return { best: sorted.slice(0, n), worst: sorted.slice(-n).reverse().filter((x) => !sorted.slice(0, n).includes(x)) };
}

/** Average order, repeat rate, lifetime value and returns rate. */
export function customerMetrics(d: RData, r: Range) {
  const all = d.orders.filter(isLive);
  const inPeriod = all.filter((o) => inRange(dayOf(o.placedAt), r));
  const sales = inPeriod.reduce((t, o) => t + o.total - o.refunded, 0);
  const buyers = new Set(inPeriod.map((o) => o.customerId).filter(Boolean) as string[]);
  // Repeat: customers in the period who have bought more than once (ever, in the loaded history).
  const counts = new Map<string, number>();
  const spent = new Map<string, number>();
  for (const o of all) {
    if (!o.customerId) continue;
    counts.set(o.customerId, (counts.get(o.customerId) ?? 0) + 1);
    spent.set(o.customerId, (spent.get(o.customerId) ?? 0) + o.total - o.refunded);
  }
  const repeaters = [...buyers].filter((c) => (counts.get(c) ?? 0) > 1).length;
  const firstOrder = new Map<string, string>();
  for (const o of [...all].sort((a, b) => a.placedAt.localeCompare(b.placedAt))) if (o.customerId && !firstOrder.has(o.customerId)) firstOrder.set(o.customerId, dayOf(o.placedAt));
  const newCustomers = [...buyers].filter((c) => inRange(firstOrder.get(c) ?? '', r)).length;
  const returned = inPeriod.filter((o) => o.status === 'returned' || o.refunded > 0).length;
  return {
    orders: inPeriod.length,
    averageOrder: inPeriod.length ? round(sales / inPeriod.length) : 0,
    customers: buyers.size,
    newCustomers,
    repeatRate: buyers.size ? Math.round((repeaters / buyers.size) * 1000) / 10 : 0,
    lifetimeValue: spent.size ? round([...spent.values()].reduce((t, v) => t + v, 0) / spent.size) : 0,
    returnsRate: inPeriod.length ? Math.round((returned / inPeriod.length) * 1000) / 10 : 0,
  };
}

/** Sell-through: of the stock you had, how much sold (sold ÷ (sold + still on hand)). */
export const sellThrough = (sold: number, onHand: number) => (sold + onHand > 0 ? Math.round((sold / (sold + Math.max(onHand, 0))) * 1000) / 10 : null);

// ---------------------------------------------------------------------------
// Goals
// ---------------------------------------------------------------------------

export type GoalMetric = 'sales' | 'profit' | 'orders' | 'average_order' | 'new_customers' | 'repeat_rate';
export const GOAL_LABEL: Record<GoalMetric, string> = {
  sales: 'Sales',
  profit: 'Real profit',
  orders: 'Orders',
  average_order: 'Average order',
  new_customers: 'New customers',
  repeat_rate: 'Repeat customers %',
};
export function goalActual(d: RData, metric: GoalMetric, r: Range) {
  const t = profitTotals(d, r);
  const c = customerMetrics(d, r);
  switch (metric) {
    case 'sales':
      return round(t.sales - t.refunds);
    case 'profit':
      return t.profit;
    case 'orders':
      return t.orders;
    case 'average_order':
      return c.averageOrder;
    case 'new_customers':
      return c.newCustomers;
    case 'repeat_rate':
      return c.repeatRate;
  }
}
/** Progress toward a goal, and whether it's on track for the time gone so far (totals only). */
export function goalProgress(metric: GoalMetric, actual: number, target: number, r: Range, today: string) {
  const pct = target > 0 ? Math.round((actual / target) * 100) : 0;
  const total = Math.round((new Date(`${r.to}T12:00:00`).getTime() - new Date(`${r.from}T12:00:00`).getTime()) / 86_400_000) + 1;
  const gone = Math.min(total, Math.max(1, Math.round((new Date(`${today}T12:00:00`).getTime() - new Date(`${r.from}T12:00:00`).getTime()) / 86_400_000) + 1));
  const isTotal = metric === 'sales' || metric === 'profit' || metric === 'orders' || metric === 'new_customers';
  const expected = isTotal ? (target * gone) / total : target;
  return { pct, onTrack: actual >= expected * 0.95, expected: round(expected) };
}
/** The period a goal covers right now. */
export function goalRange(period: 'week' | 'month' | 'quarter' | 'year', now = new Date()): Range {
  const r = periodRange(period, now);
  const y = Number(r.from.slice(0, 4));
  const m = Number(r.from.slice(5, 7));
  const end =
    period === 'week'
      ? addDays(r.from, 6)
      : period === 'month'
        ? dayKey(new Date(y, m, 0))
        : period === 'quarter'
          ? dayKey(new Date(y, m + 2, 0))
          : `${y + 1}-06-30`;
  return { from: r.from, to: end };
}

// ---------------------------------------------------------------------------
// Cash flow, budget and break-even
// ---------------------------------------------------------------------------

export type CashItem = { date: string; label: string; amount: number };
export type Billing = 'weekly' | 'monthly' | 'quarterly' | 'yearly';
export const BILLING_MONTHS: Record<Billing, number> = { weekly: 12 / 52, monthly: 1, quarterly: 3, yearly: 12 };
/** What a repeating cost works out to per month. */
export const perMonth = (cost: number, billing: Billing) => cost / BILLING_MONTHS[billing];

/** Every date a repeating cost falls due between two dates. */
export function repeatDates(first: string, billing: Billing | 'daily' | 'fortnightly', until: string, from: string) {
  const out: string[] = [];
  let d = first;
  for (let i = 0; i < 400 && d <= until; i++) {
    if (d >= from) out.push(d);
    const x = new Date(`${d}T12:00:00`);
    if (billing === 'daily') x.setDate(x.getDate() + 1);
    else if (billing === 'weekly') x.setDate(x.getDate() + 7);
    else if (billing === 'fortnightly') x.setDate(x.getDate() + 14);
    else x.setMonth(x.getMonth() + (billing === 'monthly' ? 1 : billing === 'quarterly' ? 3 : 12));
    d = dayKey(x);
  }
  return out;
}

/**
 * Week-by-week cash forecast: money in = the average week of sales (after
 * fees) over the last 8 weeks; money out = the average week of other spending
 * plus known bills (supplier payments, software renewals, loan repayments).
 */
export function cashForecast(opts: { start: number; today: string; weeks: number; weeklyIn: number; weeklyOut: number; bills: CashItem[] }) {
  const rows: { from: string; to: string; moneyIn: number; moneyOut: number; bills: CashItem[]; balance: number }[] = [];
  let balance = opts.start;
  for (let w = 0; w < opts.weeks; w++) {
    const from = addDays(opts.today, w * 7);
    const to = addDays(from, 6);
    const bills = opts.bills.filter((b) => b.date >= from && b.date <= to);
    const moneyOut = opts.weeklyOut + bills.reduce((t, b) => t + b.amount, 0);
    balance += opts.weeklyIn - moneyOut;
    rows.push({ from, to, moneyIn: round(opts.weeklyIn), moneyOut: round(moneyOut), bills, balance: round(balance) });
  }
  return rows;
}

/** A week's average sales cash in (after fees and refunds) and other spending, from the last 8 weeks. */
export function weeklyAverages(d: RData, today: string) {
  const r = { from: addDays(today, -55), to: addDays(today, -1) };
  const t = profitTotals(d, r);
  const weeklyIn = (t.sales - t.refunds - t.fees) / 8;
  // Cash out each week, not counting supplier bills (they're added on their due dates).
  const weeklyOut = (t.shipping + t.packaging + t.ads + t.expenses) / 8;
  return { weeklyIn: round(weeklyIn), weeklyOut: round(weeklyOut), grossMargin: t.sales - t.refunds - t.gst > 0 ? (t.grossProfit + t.shipping + t.packaging) / (t.sales - t.refunds - t.gst) : null };
}

/** Budget vs actual for a month, per category ("Advertising" includes Meta ad spend). */
export function budgetVsActual(month: string, budgets: { category: string; amount: number }[], d: RData) {
  const r = { from: month, to: dayKey(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)) };
  const actual = new Map<string, number>();
  for (const e of d.expenses) if (e.source !== 'ads' && inRange(e.date, r)) actual.set(e.category, (actual.get(e.category) ?? 0) + e.amount);
  const ads = d.ads.filter((a) => inRange(a.day, r)).reduce((t, a) => t + a.spend, 0);
  if (ads > 0) actual.set('Advertising', (actual.get('Advertising') ?? 0) + ads);
  const cats = [...new Set([...budgets.map((b) => b.category), ...actual.keys()])];
  return cats
    .map((category) => {
      const budget = budgets.find((b) => b.category === category)?.amount ?? 0;
      const spent = round(actual.get(category) ?? 0);
      return { category, budget, spent, left: round(budget - spent), over: budget > 0 && spent > budget };
    })
    .sort((a, b) => b.budget - a.budget || b.spent - a.spent);
}

/**
 * Break-even: the sales a month needs to cover fixed costs, given how much of
 * each sale is left after product costs, shipping, packaging and fees.
 */
export function breakEven(fixedPerMonth: number, contributionMargin: number | null, averageOrder: number) {
  if (!contributionMargin || contributionMargin <= 0) return null;
  const sales = fixedPerMonth / contributionMargin;
  return { sales: round(sales), orders: averageOrder > 0 ? Math.ceil(sales / averageOrder) : null };
}

// ---------------------------------------------------------------------------
// Overseas sales (for GST / VAT / sales tax thresholds)
// ---------------------------------------------------------------------------

/** Sales per country (and US state) over the last 12 months. */
export function overseasSales(d: RData, today: string) {
  const r = { from: addDays(today, -364), to: today };
  return groupOrders(d, r, (o) => (o.country === 'US' && o.region ? `US-${o.region}` : o.country || 'Unknown'));
}

/** Reference rules (approximate; check with an accountant). */
export const TAX_GUIDE: { country: string; label: string; kind: 'gst' | 'vat' | 'sales_tax'; note: string }[] = [
  { country: 'AU', label: 'Australia GST', kind: 'gst', note: 'Register once your turnover reaches $75,000 a year. 10% on most goods.' },
  { country: 'NZ', label: 'New Zealand GST', kind: 'gst', note: 'Overseas sellers of goods up to NZ$1,000 register once NZ sales pass NZ$60,000 a year. 15%.' },
  { country: 'GB', label: 'UK VAT', kind: 'vat', note: 'Overseas sellers sending goods worth £135 or less straight to UK customers charge UK VAT from the first sale (register with HMRC). 20%.' },
  { country: 'EU', label: 'EU VAT (IOSS)', kind: 'vat', note: 'Goods up to €150 to EU customers: register for IOSS (through an EU intermediary) to collect VAT at checkout.' },
  { country: 'US', label: 'US sales tax', kind: 'sales_tax', note: 'Each state sets its own "economic nexus" threshold, often US$100,000 of sales (some states also 200 orders) a year. Register in the states you pass.' },
  { country: 'CA', label: 'Canada GST/HST', kind: 'gst', note: 'Non-resident sellers register once Canadian sales pass C$30,000 in 12 months.' },
];

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

const businessId = () => businessStore.get()?.id ?? null;

const COUNTRY_NAMES: Record<string, string> = {
  australia: 'AU', 'new zealand': 'NZ', 'united kingdom': 'GB', uk: 'GB', 'great britain': 'GB', 'united states': 'US', usa: 'US', 'united states of america': 'US', canada: 'CA',
  singapore: 'SG', ireland: 'IE', germany: 'DE', france: 'FR', japan: 'JP', 'hong kong': 'HK',
};
/** The 2-letter country of a shipping address ("" when there's none, e.g. picked up). */
export function countryCode(addr: Row | null) {
  if (!addr) return '';
  const code = str(addr.country_code).trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(code)) return code;
  const name = str(addr.country).trim();
  if (/^[A-Za-z]{2}$/.test(name)) return name.toUpperCase();
  return COUNTRY_NAMES[name.toLowerCase()] ?? (name ? name.slice(0, 20) : '');
}

/** Orders, ad spend, expenses and write-offs from `from` to today (up to 20,000 orders). */
export async function loadReportData(from: string): Promise<RData | { error: string }> {
  const biz = businessId();
  if (!biz) return { error: 'Please log in again.' };
  const since = new Date(`${from}T00:00:00`).toISOString();
  const [orders, channels, ads, expenses, writeOffs] = await Promise.all([
    supabase
      .from('ec_orders')
      .select('id, order_number, placed_at, channel_id, status, payment_status, customer_id, customer_name, total, tax_total, refunded_total, shipping_cost, packaging_cost, fees_total, platform_fees, cost_total, shipping_address, wholesale_account_id, ec_order_items (product_id, variant_id, name, quantity, total)')
      .eq('business_id', biz)
      .gte('placed_at', since)
      .order('placed_at', { ascending: false })
      .limit(20000),
    supabase.from('ec_channels').select('id, name').eq('business_id', biz),
    supabase.from('ec_ad_daily').select('day, spend').eq('business_id', biz).gte('day', from).limit(50000),
    supabase.from('expenses').select('date, amount, category, source').eq('business_id', biz).gte('date', from).limit(20000),
    supabase.from('ec_stock_costs').select('happened_on, total').eq('business_id', biz).gte('happened_on', from).limit(20000),
  ]);
  if (orders.error) {
    // Before the part 7 update there's no wholesale column: try again without it.
    if (/wholesale_account_id/.test(orders.error.message)) return { error: 'Run the latest database update (20270106000000_ec_money_planning.sql) to see this page.' };
    return { error: 'Couldn’t load your orders. Pull down to try again.' };
  }
  const names = new Map(((channels.data ?? []) as Row[]).map((c) => [str(c.id), str(c.name)]));
  return {
    usesGst: businessUsesGst(businessStore.get()),
    orders: ((orders.data ?? []) as Row[]).map((o) => {
      const addr = (o.shipping_address ?? null) as Row | null;
      return {
        id: str(o.id),
        number: str(o.order_number),
        placedAt: str(o.placed_at),
        channelId: (o.channel_id as string | null) ?? null,
        channel: names.get(str(o.channel_id)) ?? 'Manual',
        status: str(o.status),
        paymentStatus: str(o.payment_status),
        customerId: (o.customer_id as string | null) ?? null,
        customerName: str(o.customer_name),
        total: num(o.total),
        tax: num(o.tax_total),
        refunded: num(o.refunded_total),
        shippingCost: num(o.shipping_cost),
        packaging: num(o.packaging_cost),
        fees: num(o.fees_total) + num(o.platform_fees),
        cost: num(o.cost_total),
        country: countryCode(addr),
        region: str(addr?.province ?? addr?.state).toUpperCase().slice(0, 20),
        wholesale: o.wholesale_account_id != null,
        items: ((o.ec_order_items ?? []) as Row[]).map((i) => ({
          productId: (i.product_id as string | null) ?? null,
          variantId: (i.variant_id as string | null) ?? null,
          name: str(i.name),
          quantity: num(i.quantity),
          total: num(i.total),
        })),
      };
    }),
    ads: ((ads.data ?? []) as Row[]).map((a) => ({ day: str(a.day), spend: num(a.spend) })),
    expenses: ((expenses.data ?? []) as Row[]).map((e) => ({ date: str(e.date), amount: num(e.amount), category: str(e.category) || 'Other', source: str(e.source) })),
    writeOffs: ((writeOffs.data ?? []) as Row[]).map((w) => ({ date: str(w.happened_on), total: num(w.total) })),
  };
}
