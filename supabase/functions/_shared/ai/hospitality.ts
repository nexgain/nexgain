// NexGain Hospitality (cafes and restaurants): what the shared AI adds for a
// food business, used by the same AI Assistant (Groq) and the same daily
// Insights check as the other systems.
//
//   HOSPITALITY_PROMPT            extra instructions for the AI
//   HOSPITALITY_TOOL_DEFINITIONS  lookups: revenue & profit, best / worst
//                                 sellers, spending, supplier spend, the menu,
//                                 supplier prices; and "propose" tools for
//                                 changes (add a menu item, change a price, add
//                                 an expense, add a supplier). A proposal only
//                                 shows a Yes / No card: the app makes the
//                                 change, with the owner's own login, on Yes.
//   runHospitalityTool            runs one of them
//   hospitalityInsights           the daily Insights (supplier price rises,
//                                 spending vs sales, best / slow sellers,
//                                 profit margin, wages vs revenue)
//
// Revenue = menu_sales (recorded now; POS / Stripe / online later, same table)
// + paid invoices. Expenses = expenses (typed in, supplier invoices paid,
// later the bank) + wages from payroll + contractor invoices paid (Contractors,
// not wages). Profit = revenue − expenses.
import { addDays, addMonths, dateKeyOf, formatDate, inRange, monthName, previousPeriod, resolvePeriod, startOfMonth, startOfWeek, todayKey, type DateRange } from './dates.ts';
import type { HospitalityData } from './hospitality-types.ts';
import type { ActionCard, ActionKind, BusinessSnapshot, Insight, ResultCard } from './types.ts';

const round = (n: number) => Math.round(n * 100) / 100;
const pct = (n: number) => `${Math.round(n)}%`;
const money = (n: number) => `$${round(n).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const numIn = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v.replace(/[$,\s]/g, '')) : NaN);

/** The categories ingredients are spent under (today's name and older ones). */
const INGREDIENT_CATEGORIES = new Set(['Ingredients/Food', 'Food & Supplies', 'Materials & supplies', 'Drinks']);
const EXPENSE_CATEGORIES = ['Ingredients/Food', 'Drinks', 'Packaging', 'Cleaning & Supplies', 'Equipment', 'Rent', 'Utilities', 'Other'];
const OLD_NAMES: Record<string, string> = { 'Food & Supplies': 'Ingredients/Food', Cleaning: 'Cleaning & Supplies', 'Materials & supplies': 'Ingredients/Food' };
const categoryName = (c: string) => OLD_NAMES[c] ?? c;

export const HOSPITALITY_PROMPT = `This business is a cafe or restaurant (NexGain Hospitality), not a service business.
- Revenue is their sales (recorded in the app, and later from the card machine, POS, Stripe and online ordering, all in the same place) plus paid invoices for catering and functions. Profit = revenue minus expenses (everything on the Expenses page, supplier invoices marked paid, wages from payroll, and contractor invoices marked paid, which are a separate "Contractors" cost, not wages).
- Revenue = SALES. A cafe doesn't send invoices for its normal trade, so NEVER say revenue is $0 because there are no paid invoices. For revenue, sales, takings, profit, margins or "how am I going", ALWAYS use hospitality_money (not get_revenue_and_profit). It counts every sale: recorded in the app, end of day totals, card machine / POS, card payments and online orders (revenue_by_source shows how much came from each). For best or worst sellers use hospitality_menu_sellers. For spending, ingredient costs or "what did I spend on X" use hospitality_spending. For "which supplier have I spent the most with" use hospitality_supplier_spend. For menu items and prices use hospitality_menu; for what suppliers charge and price rises use hospitality_supplier_prices. Staff, hours, roster and payroll questions use the usual team and payroll tools.
- There are no jobs, quotes or stock levels in this business. Never talk about stock levels.
- Making changes: you can only PROPOSE them with the hospitality_propose_* tools (add a menu item, change a menu item's price, add an expense, add a supplier). Each proposal shows the owner a Yes / No card. Nothing is saved until they tap Yes. After proposing, say in one short sentence that they can tap Yes to save it or No to cancel. Never say a change has been made. If something needed is missing (like the price of a new menu item, or a supplier's email), ask for it first instead of guessing.
- Keep answers short and in plain words: many owners aren't tech-savvy.`;

const PERIOD = { type: 'string', description: 'A period: this_week, last_week, this_month, last_month, this_year, last_year, last_30_days, this_financial_year, "month:YYYY-MM", "since:YYYY-MM-DD" or "YYYY-MM-DD..YYYY-MM-DD".' };

export const HOSPITALITY_TOOL_DEFINITIONS = [
  {
    name: 'hospitality_money',
    description:
      'Revenue (sales + paid invoices), expenses (by category), wages from payroll, profit and profit margin for a period, compared with the period before.',
    input_schema: { type: 'object', properties: { period: PERIOD }, additionalProperties: false },
  },
  {
    name: 'hospitality_menu_sellers',
    description: 'Best or worst selling menu items in a period: how many sold and the revenue from each. "worst" includes items on the menu that sold nothing.',
    input_schema: {
      type: 'object',
      properties: { period: PERIOD, order: { type: 'string', enum: ['best', 'worst'] }, limit: { type: 'number' } },
      additionalProperties: false,
    },
  },
  {
    name: 'hospitality_spending',
    description:
      'Money spent in a period (from the Expenses page, supplier invoices paid, and wages), by category and by who was paid. Filter by category (e.g. "ingredients", "drinks", "rent") or by supplier / payee name.',
    input_schema: {
      type: 'object',
      properties: { period: PERIOD, category: { type: 'string' }, payee: { type: 'string' } },
      additionalProperties: false,
    },
  },
  {
    name: 'hospitality_supplier_spend',
    description: 'How much was spent with each supplier in a period (paid invoices and expenses), and unpaid supplier invoices still owed.',
    input_schema: { type: 'object', properties: { period: PERIOD }, additionalProperties: false },
  },
  {
    name: 'hospitality_menu',
    description: 'The menu: items, categories, sell prices, cost to make and whether each is on sale. Optional search words.',
    input_schema: { type: 'object', properties: { search: { type: 'string' } }, additionalProperties: false },
  },
  {
    name: 'hospitality_supplier_prices',
    description: 'What suppliers charge for their products, and recent price changes (rises and drops). Optional search words.',
    input_schema: { type: 'object', properties: { search: { type: 'string' } }, additionalProperties: false },
  },
  {
    name: 'hospitality_propose_add_menu_item',
    description: 'Propose adding a menu item. Shows the owner a Yes / No card; nothing is saved until they tap Yes.',
    input_schema: {
      type: 'object',
      properties: { name: { type: 'string' }, price: { type: 'number' }, category: { type: 'string', description: 'An existing menu category, if the owner said one.' } },
      required: ['name', 'price'],
      additionalProperties: false,
    },
  },
  {
    name: 'hospitality_propose_change_price',
    description: "Propose changing a menu item's sell price. Shows a Yes / No card; nothing is saved until they tap Yes.",
    input_schema: {
      type: 'object',
      properties: { item: { type: 'string', description: 'The menu item as the owner said it, e.g. "flat white".' }, new_price: { type: 'number' } },
      required: ['item', 'new_price'],
      additionalProperties: false,
    },
  },
  {
    name: 'hospitality_propose_add_expense',
    description: 'Propose adding an expense. Shows a Yes / No card; nothing is saved until they tap Yes.',
    input_schema: {
      type: 'object',
      properties: {
        amount: { type: 'number' },
        payee: { type: 'string', description: 'Who was paid, e.g. "Bidfood".' },
        category: { type: 'string', description: `One of: ${EXPENSE_CATEGORIES.join(', ')}.` },
        date: { type: 'string', description: 'YYYY-MM-DD (today if not said).' },
        payment_method: { type: 'string', enum: ['card', 'bank_transfer', 'cash', 'invoice'] },
        note: { type: 'string' },
      },
      required: ['amount', 'payee'],
      additionalProperties: false,
    },
  },
  {
    name: 'hospitality_propose_add_supplier',
    description: 'Propose adding a supplier. Their email is required (orders are emailed there). Shows a Yes / No card; nothing is saved until they tap Yes.',
    input_schema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        email: { type: 'string' },
        contact_name: { type: 'string' },
        phone: { type: 'string' },
        notes: { type: 'string' },
      },
      required: ['name', 'email'],
      additionalProperties: false,
    },
  },
] as const;

// ---------------------------------------------------------------------------
// The numbers (shared by the tools and the insights)
// ---------------------------------------------------------------------------

type Range = Pick<DateRange, 'start' | 'end'>;

/**
 * Where a sale came from, in plain words. Every kind of sale is saved in the
 * same menu_sales table, so card machine / Stripe / online sales count here
 * the moment they're saved there (source 'pos', 'stripe' or 'online').
 */
export const SALE_SOURCE_LABELS: Record<string, string> = {
  sale: 'Recorded in the app',
  day: 'End of day totals',
  import: 'Imported sales',
  pos: 'Card machine / POS',
  stripe: 'Card payments',
  online: 'Online orders',
};

export function revenueIn(d: HospitalityData, r: Range) {
  const inside = d.sales.filter((s) => inRange(s.day, r));
  const sales = inside.reduce((t, s) => t + s.total, 0);
  const invoices = d.invoices.filter((i) => inRange(i.day, r)).reduce((t, i) => t + i.total, 0);
  const bySource = new Map<string, { amount: number; count: number }>();
  for (const s of inside) {
    const label = SALE_SOURCE_LABELS[s.source] ?? 'Other sales';
    const sum = bySource.get(label) ?? { amount: 0, count: 0 };
    bySource.set(label, { amount: sum.amount + s.total, count: sum.count + 1 });
  }
  return {
    sales: round(sales),
    invoices: round(invoices),
    total: round(sales + invoices),
    count: inside.length,
    bySource: [...bySource.entries()].map(([source, v]) => ({ source, amount: round(v.amount), sales: v.count })).sort((a, b) => b.amount - a.amount),
  };
}

export function wagesIn(s: BusinessSnapshot, r: Range) {
  return round(s.payslips.filter((p) => inRange(p.payDate ?? p.periodEnd, r)).reduce((t, p) => t + p.gross + p.super, 0));
}

/** Contractor invoices marked paid: their own "Contractors" cost, never wages. */
export function contractorsIn(s: BusinessSnapshot, r: Range) {
  return round(
    s.contractorInvoices.filter((i) => i.status === 'paid' && i.paidAt && inRange(dateKeyOf(i.paidAt), r)).reduce((t, i) => t + i.total, 0),
  );
}

export function spendIn(d: HospitalityData, r: Range) {
  return d.expenses.filter((e) => inRange(e.day, r));
}

export function moneyIn(d: HospitalityData, s: BusinessSnapshot, r: Range) {
  const revenue = revenueIn(d, r);
  const spent = spendIn(d, r);
  const expenses = round(spent.reduce((t, e) => t + e.amount, 0));
  const wages = wagesIn(s, r);
  const contractors = contractorsIn(s, r);
  const costs = round(expenses + wages + contractors);
  const profit = round(revenue.total - costs);
  const byCategory = new Map<string, number>();
  for (const e of spent) byCategory.set(categoryName(e.category), (byCategory.get(categoryName(e.category)) ?? 0) + e.amount);
  if (wages > 0) byCategory.set('Wages', (byCategory.get('Wages') ?? 0) + wages);
  if (contractors > 0) byCategory.set('Contractors', (byCategory.get('Contractors') ?? 0) + contractors);
  return {
    revenue: revenue.total,
    revenue_from_sales: revenue.sales,
    revenue_from_invoices: revenue.invoices,
    number_of_sales: revenue.count,
    revenue_by_source: revenue.bySource,
    expenses_excluding_wages: expenses,
    wages_and_super: wages,
    contractors,
    total_expenses: costs,
    profit,
    profit_margin_percent: revenue.total > 0 ? Math.round((profit / revenue.total) * 1000) / 10 : null,
    by_category: [...byCategory.entries()].map(([category, amount]) => ({ category, amount: round(amount) })).sort((a, b) => b.amount - a.amount),
  };
}

/** Each menu item's sales in a range: quantity and revenue (items on the menu that sold nothing included). */
export function itemSales(d: HospitalityData, r: Range) {
  const totals = new Map<string, { name: string; quantity: number; revenue: number; onMenu: boolean }>();
  for (const m of d.menu.filter((m) => m.active)) totals.set(m.id, { name: m.name, quantity: 0, revenue: 0, onMenu: true });
  for (const s of d.sales.filter((x) => inRange(x.day, r))) {
    for (const l of s.lines) {
      const key = l.menuItemId ?? `name:${l.name.toLowerCase()}`;
      const t = totals.get(key) ?? { name: l.name, quantity: 0, revenue: 0, onMenu: false };
      t.quantity += l.quantity;
      t.revenue += l.total;
      totals.set(key, t);
    }
  }
  return [...totals.values()].map((t) => ({ ...t, quantity: round(t.quantity), revenue: round(t.revenue) }));
}

const supplierName = (d: HospitalityData, id: string | null) => d.suppliers.find((s) => s.id === id)?.name ?? null;

/** Spending with each supplier: expenses linked to them (or paid to the same name). */
export function supplierSpend(d: HospitalityData, r: Range) {
  const totals = new Map<string, { supplier: string; spent: number; payments: number }>();
  for (const e of spendIn(d, r)) {
    const linked = supplierName(d, e.supplierId) ?? d.suppliers.find((s) => s.name.trim().toLowerCase() === e.payee.trim().toLowerCase())?.name ?? null;
    const name = linked ?? (INGREDIENT_CATEGORIES.has(e.category) && e.payee ? e.payee : null);
    if (!name) continue;
    const t = totals.get(name) ?? { supplier: name, spent: 0, payments: 0 };
    t.spent += e.amount;
    t.payments += 1;
    totals.set(name, t);
  }
  return [...totals.values()].map((t) => ({ ...t, spent: round(t.spent) })).sort((a, b) => b.spent - a.spent);
}

// ---------------------------------------------------------------------------
// Running a tool
// ---------------------------------------------------------------------------

function periodOf(value: unknown, now: Date, fallback: string): DateRange | { error: string } {
  const p = str(value) ?? fallback;
  return resolvePeriod(p, now) ?? { error: `I couldn't understand the period "${p}".` };
}

let actionCounter = 0;
const actionId = () => `action-${Date.now().toString(36)}-${(actionCounter++).toString(36)}`;

function propose(kind: ActionKind, question: string, details: string[], payload: Record<string, string | number | null>) {
  const card: ActionCard = { id: actionId(), kind, question, details, payload };
  return { result: { status: 'waiting_for_owner', shown_to_owner: question, note: 'Nothing is saved until the owner taps Yes on the card.' }, actions: [card] };
}

/** Finds a menu item by what the owner said ("flat white"): exact, then all words, then any. */
function findMenuItem(d: HospitalityData, said: string) {
  const s = said.trim().toLowerCase();
  const exact = d.menu.filter((m) => m.name.toLowerCase() === s);
  if (exact.length) return exact;
  const words = s.split(/\s+/).filter(Boolean);
  return d.menu.filter((m) => words.every((w) => m.name.toLowerCase().includes(w)));
}

export function runHospitalityTool(
  d: HospitalityData,
  s: BusinessSnapshot,
  name: string,
  input: Record<string, unknown>,
  now = new Date(),
): { result: unknown; cards?: ResultCard[]; actions?: ActionCard[] } {
  switch (name) {
    case 'hospitality_money': {
      const range = periodOf(input.period, now, 'this_month');
      if ('error' in range) return { result: range };
      const before = previousPeriod(range);
      return { result: { period: range.label, ...moneyIn(d, s, range), before: { period: before.label, ...moneyIn(d, s, before) } } };
    }
    case 'hospitality_menu_sellers': {
      const range = periodOf(input.period, now, 'this_week');
      if ('error' in range) return { result: range };
      const limit = Math.min(20, Math.max(1, Number(input.limit) || 5));
      const all = itemSales(d, range);
      const sorted = input.order === 'worst' ? all.filter((i) => i.onMenu).sort((a, b) => a.quantity - b.quantity || a.revenue - b.revenue) : all.sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue);
      return { result: { period: range.label, order: input.order === 'worst' ? 'worst' : 'best', items: sorted.slice(0, limit).map(({ name, quantity, revenue }) => ({ name, sold: quantity, revenue })) } };
    }
    case 'hospitality_spending': {
      const range = periodOf(input.period, now, 'this_month');
      if ('error' in range) return { result: range };
      const cat = str(input.category)?.toLowerCase();
      const payee = str(input.payee)?.toLowerCase();
      let spent = spendIn(d, range);
      if (cat) {
        const ingredients = /ingredient|food|produce|grocer/.test(cat);
        spent = spent.filter((e) => (ingredients ? INGREDIENT_CATEGORIES.has(e.category) && e.category !== 'Drinks' : categoryName(e.category).toLowerCase().includes(cat)));
      }
      if (payee) spent = spent.filter((e) => `${e.payee} ${e.description} ${supplierName(d, e.supplierId) ?? ''}`.toLowerCase().includes(payee));
      const wages = !cat || /wage|staff|payroll/.test(cat) ? wagesIn(s, range) : 0;
      // Contractors are paid by invoice: a separate cost from wages.
      const contractors = !cat || /contractor/.test(cat) ? contractorsIn(s, range) : 0;
      const byCategory = new Map<string, number>();
      for (const e of spent) byCategory.set(categoryName(e.category), (byCategory.get(categoryName(e.category)) ?? 0) + e.amount);
      return {
        result: {
          period: range.label,
          total: round(spent.reduce((t, e) => t + e.amount, 0) + (payee ? 0 : wages + contractors)),
          ...(wages && !payee ? { wages_and_super: wages } : {}),
          ...(contractors && !payee ? { contractors } : {}),
          by_category: [...byCategory.entries()].map(([category, amount]) => ({ category, amount: round(amount) })).sort((a, b) => b.amount - a.amount),
          biggest: [...spent]
            .sort((a, b) => b.amount - a.amount)
            .slice(0, 15)
            .map((e) => ({ date: e.day, amount: e.amount, paid_to: e.payee || supplierName(d, e.supplierId) || e.description, category: categoryName(e.category) })),
        },
      };
    }
    case 'hospitality_supplier_spend': {
      const range = periodOf(input.period, now, 'this_month');
      if ('error' in range) return { result: range };
      const owed = d.orders
        .filter((o) => o.invoiceAmount !== null && !o.invoicePaid)
        .map((o) => ({ supplier: supplierName(d, o.supplierId) ?? o.supplierName, order: o.number, amount: o.invoiceAmount }));
      return { result: { period: range.label, suppliers: supplierSpend(d, range), unpaid_invoices: owed } };
    }
    case 'hospitality_menu': {
      const words = (str(input.search) ?? '').toLowerCase().split(/\s+/).filter(Boolean);
      const items = d.menu.filter((m) => words.every((w) => `${m.name} ${m.category}`.toLowerCase().includes(w)));
      return { result: { items: items.slice(0, 60).map((m) => ({ name: m.name, category: m.category, price: m.price, cost_to_make: m.cost, on_sale: m.active })) } };
    }
    case 'hospitality_supplier_prices': {
      const words = (str(input.search) ?? '').toLowerCase().split(/\s+/).filter(Boolean);
      const products = d.products.filter((p) => words.every((w) => `${p.name} ${supplierName(d, p.supplierId) ?? ''}`.toLowerCase().includes(w)));
      return {
        result: {
          products: products.slice(0, 60).map((p) => ({ product: p.name, supplier: supplierName(d, p.supplierId), unit: p.unit, price: p.price })),
          recent_changes: d.priceChanges
            .filter((c) => c.oldPrice !== null && c.newPrice !== null && products.some((p) => p.id === c.productId))
            .slice(-20)
            .map((c) => ({ product: d.products.find((p) => p.id === c.productId)?.name, supplier: supplierName(d, c.supplierId), from: c.oldPrice, to: c.newPrice, on: c.day })),
        },
      };
    }
    case 'hospitality_propose_add_menu_item': {
      const itemName = str(input.name);
      const price = numIn(input.price);
      if (!itemName) return { result: { error: 'Ask the owner for the name of the menu item.' } };
      if (!Number.isFinite(price) || price < 0) return { result: { error: 'Ask the owner for the price.' } };
      if (d.menu.some((m) => m.name.toLowerCase() === itemName.toLowerCase())) return { result: { error: `${itemName} is already on the menu. Offer to change its price instead.` } };
      const category = str(input.category);
      return propose('add_menu_item', `Add ${itemName} – ${money(price)}?`, [category ? `Category: ${category}` : 'Category: the first one on your menu'], {
        name: itemName.slice(0, 100),
        price: round(price),
        category,
      });
    }
    case 'hospitality_propose_change_price': {
      const said = str(input.item);
      const price = numIn(input.new_price);
      if (!said) return { result: { error: 'Ask which menu item.' } };
      if (!Number.isFinite(price) || price < 0) return { result: { error: 'Ask for the new price.' } };
      const found = findMenuItem(d, said);
      if (found.length === 0) return { result: { error: `There's no "${said}" on the menu. Check the name with the owner.` } };
      if (found.length > 1) return { result: { error: 'More than one menu item matches. Ask which one.', matches: found.map((m) => m.name) } };
      const item = found[0];
      return propose('change_price', `Change ${item.name} from ${money(item.price)} to ${money(price)}?`, [], { menu_item_id: item.id, name: item.name, old_price: item.price, price: round(price) });
    }
    case 'hospitality_propose_add_expense': {
      const amount = numIn(input.amount);
      const payee = str(input.payee);
      if (!Number.isFinite(amount) || amount <= 0) return { result: { error: 'Ask the owner for the amount.' } };
      if (!payee) return { result: { error: 'Ask who was paid.' } };
      const date = str(input.date) && /^\d{4}-\d{2}-\d{2}$/.test(str(input.date)!) ? str(input.date)! : todayKey(now);
      const said = str(input.category);
      const category = (said && EXPENSE_CATEGORIES.find((c) => c.toLowerCase() === said.toLowerCase())) || (said && /ingredient|food|produce/i.test(said) ? 'Ingredients/Food' : null) || 'Other';
      const supplier = d.suppliers.find((s2) => s2.name.toLowerCase() === payee.toLowerCase()) ?? null;
      const method = ['card', 'bank_transfer', 'cash', 'invoice'].includes(String(input.payment_method)) ? String(input.payment_method) : null;
      return propose('add_expense', `Add a ${money(amount)} expense for ${payee}?`, [`Category: ${category}`, `Date: ${formatDate(date)}`, ...(str(input.note) ? [`Note: ${str(input.note)}`] : [])], {
        amount: round(amount),
        payee: payee.slice(0, 120),
        category,
        date,
        payment_method: method,
        note: str(input.note)?.slice(0, 200) ?? null,
        supplier_id: supplier?.id ?? null,
      });
    }
    case 'hospitality_propose_add_supplier': {
      const supplier = str(input.name);
      const email = str(input.email);
      if (!supplier) return { result: { error: 'Ask for the supplier’s business name.' } };
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { result: { error: 'Ask for the supplier’s email address (orders are sent there).' } };
      if (d.suppliers.some((x) => x.name.toLowerCase() === supplier.toLowerCase())) return { result: { error: `${supplier} is already one of their suppliers.` } };
      return propose('add_supplier', `Add ${supplier} as a supplier?`, [`Email: ${email}`, ...(str(input.contact_name) ? [`Contact: ${str(input.contact_name)}`] : []), ...(str(input.phone) ? [`Phone: ${str(input.phone)}`] : [])], {
        name: supplier.slice(0, 100),
        email: email.slice(0, 200),
        contact_name: str(input.contact_name)?.slice(0, 100) ?? null,
        phone: str(input.phone)?.slice(0, 40) ?? null,
        notes: str(input.notes)?.slice(0, 1000) ?? null,
      });
    }
    default:
      return { result: { error: `Unknown tool ${name}.` } };
  }
}

// ---------------------------------------------------------------------------
// The daily Insights
// ---------------------------------------------------------------------------

function insight(i: Omit<Insight, 'related'>): Insight {
  return { ...i, related: [] };
}

/** The same days of last month as this month so far (1st..today), for fair comparisons. */
function monthSoFar(now: Date) {
  const today = todayKey(now);
  const start = startOfMonth(today);
  const end = addDays(today, 1);
  const lastStart = addMonths(start, -1);
  const length = Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000);
  return { now: { start, end }, before: { start: lastStart, end: addDays(lastStart, length) }, day: Number(today.slice(8, 10)) };
}

const change = (now: number, before: number) => (before > 0 ? ((now - before) / before) * 100 : null);

/**
 * The general (System 1) health checks that make sense for a cafe or
 * restaurant: no jobs, quotes or "update your quote prices", and no
 * invoice-based revenue drops (a cafe's revenue is its sales).
 */
export const HOSPITALITY_CHECKS = new Set([
  'overdue_invoices',
  'super_overdue',
  'qualification_expiring',
  'contractor_insurance_expiring',
  'schedule_clash',
  'staff_overbooked',
  'product_price_increase',
  'same_item_costs_more',
  'supplier_costs_more',
  'recurring_costs',
  'unusual_spending',
]);

/** The AI's "health check" for a cafe: the general checks that fit, plus the cafe's own. */
export function hospitalityHealthCheck(general: Insight[], d: HospitalityData, s: BusinessSnapshot, now = new Date()): Insight[] {
  return [...general.filter((i) => HOSPITALITY_CHECKS.has(i.check)), ...hospitalityInsights(d, s, now)];
}

export function hospitalityInsights(d: HospitalityData, s: BusinessSnapshot, now = new Date()): Insight[] {
  const out: Insight[] = [];
  const today = todayKey(now);
  const m = monthSoFar(now);

  // 1. Supplier price rises: a product's price went up (in the last 60 days).
  const recentRises = d.priceChanges
    .filter((c) => c.oldPrice !== null && c.newPrice !== null && c.oldPrice > 0 && c.newPrice > c.oldPrice && c.day >= addDays(today, -60))
    .map((c) => ({ ...c, rise: ((c.newPrice! - c.oldPrice!) / c.oldPrice!) * 100 }))
    .filter((c) => c.rise >= 3)
    .sort((a, b) => b.rise - a.rise);
  const seen = new Set<string>();
  for (const c of recentRises) {
    if (seen.has(c.productId) || seen.size >= 3) continue;
    seen.add(c.productId);
    const product = d.products.find((p) => p.id === c.productId);
    const supplier = supplierName(d, c.supplierId) ?? 'A supplier';
    if (!product) continue;
    out.push(
      insight({
        key: `hosp_price_rise:${c.productId}`,
        check: 'hospitality_price_rise',
        area: 'spending',
        severity: c.rise >= 10 ? 'high' : 'medium',
        placements: ['attention', 'analytics'],
        title: `${supplier} raised the price of ${product.name}`,
        summary: `Your supplier ${supplier} has raised the price of ${product.name} by ${pct(c.rise)} (${money(c.oldPrice!)} to ${money(c.newPrice!)}) since ${formatDate(c.day)}.`,
        suggestion: `Check the price with ${supplier} or compare another supplier, and think about your menu prices.`,
        estimatedSaving: null,
        metrics: { supplier, product: product.name, from: c.oldPrice, to: c.newPrice, rise_percent: Math.round(c.rise) },
      }),
    );
  }

  // 1b. The same items cost more on a supplier's invoice than last time (per unit ordered).
  const bySupplier = new Map<string, typeof d.orders>();
  for (const o of d.orders.filter((x) => x.supplierId && x.invoiceAmount !== null && x.invoiceAmount > 0 && x.items.length)) {
    bySupplier.set(o.supplierId!, [...(bySupplier.get(o.supplierId!) ?? []), o]);
  }
  for (const [supplierId, orders] of bySupplier) {
    const sorted = [...orders].sort((a, b) => a.day.localeCompare(b.day));
    const last = sorted[sorted.length - 1];
    const sig = (o: (typeof orders)[number]) => o.items.map((i) => `${i.name.toLowerCase()}|${i.unit}`).sort().join(',');
    const prev = [...sorted.slice(0, -1)].reverse().find((o) => sig(o) === sig(last));
    if (!last || !prev) continue;
    const per = (o: (typeof orders)[number]) => o.invoiceAmount! / o.items.reduce((t, i) => t + i.quantity, 0);
    const rise = change(per(last), per(prev));
    if (rise === null || rise < 5) continue;
    const supplier = supplierName(d, supplierId) ?? last.supplierName;
    const what = last.items.length === 1 ? last.items[0].name : 'the same items';
    out.push(
      insight({
        key: `hosp_order_cost_rise:${supplierId}`,
        check: 'hospitality_price_rise',
        area: 'spending',
        severity: rise >= 10 ? 'high' : 'medium',
        placements: ['attention', 'analytics'],
        title: `${supplier} is charging more`,
        summary: `Your supplier ${supplier} has raised the price of ${what} by ${pct(rise)} since your order on ${formatDate(prev.day)} (comparing ${prev.number} and ${last.number}).`,
        suggestion: `Ask ${supplier} about the rise, or compare prices with another supplier.`,
        estimatedSaving: null,
        metrics: { supplier, rise_percent: Math.round(rise) },
      }),
    );
  }

  // 2. Ingredient spending up more than sales (this month so far vs the same days last month).
  if (m.day >= 7) {
    const ing = (r: Range) => round(spendIn(d, r).filter((e) => INGREDIENT_CATEGORIES.has(e.category)).reduce((t, e) => t + e.amount, 0));
    const spendNow = ing(m.now);
    const spendBefore = ing(m.before);
    const salesNow = revenueIn(d, m.now).total;
    const salesBefore = revenueIn(d, m.before).total;
    const spendUp = change(spendNow, spendBefore);
    const salesUp = change(salesNow, salesBefore);
    if (spendUp !== null && salesUp !== null && spendNow >= 200 && spendUp >= 10 && spendUp - salesUp >= 8) {
      out.push(
        insight({
          key: 'hosp_ingredients_vs_sales',
          check: 'hospitality_ingredients_vs_sales',
          area: 'spending',
          severity: spendUp - salesUp >= 20 ? 'high' : 'medium',
          placements: ['attention', 'analytics'],
          title: 'Ingredient spending is rising faster than sales',
          summary: `Ingredient spending is up ${pct(spendUp)} this month (${money(spendNow)}), but sales are only ${salesUp >= 0 ? 'up' : 'down'} ${pct(Math.abs(salesUp))}.`,
          suggestion: 'Check for waste, over-ordering or supplier price rises, and review your menu prices.',
          estimatedSaving: null,
          metrics: { ingredient_spend: spendNow, spend_change_percent: Math.round(spendUp), sales_change_percent: Math.round(salesUp) },
        }),
      );
    }
  }

  // 3. Best seller this month, and a dish that has barely sold in 4 weeks.
  const month = itemSales(d, m.now).filter((i) => i.quantity > 0).sort((a, b) => b.quantity - a.quantity);
  const fourWeeks = { start: addDays(today, -27), end: addDays(today, 1) };
  const recent = itemSales(d, fourWeeks);
  const linesSold = recent.reduce((t, i) => t + i.quantity, 0);
  const slow = recent.filter((i) => i.onMenu && i.quantity <= 1).sort((a, b) => a.quantity - b.quantity)[0];
  if (month[0] && month[0].quantity >= 3) {
    const best = month[0];
    const showSlow = slow && linesSold >= 30 && slow.name !== best.name;
    out.push(
      insight({
        key: 'hosp_menu_mix',
        check: 'hospitality_menu_mix',
        area: 'finance',
        severity: 'low',
        placements: ['attention', 'analytics'],
        title: showSlow ? `${best.name} is selling well; ${slow.name} isn’t` : `${best.name} is your best seller`,
        summary: `${best.name} is your best seller this month (${best.quantity} sold).${showSlow ? ` ${slow.name} has barely sold in 4 weeks (${slow.quantity} sold). Consider removing it.` : ''}`,
        suggestion: showSlow ? `Keep ${best.name} front and centre, and think about taking ${slow.name} off the menu or changing it.` : `Keep ${best.name} front and centre on your menu.`,
        estimatedSaving: null,
        metrics: { best: best.name, best_sold: best.quantity, slow: showSlow ? slow.name : null, slow_sold: showSlow ? slow.quantity : null },
      }),
    );
  }

  // 4. Profit margin dropped (this month so far vs last month).
  if (m.day >= 7) {
    const lastMonth = { start: addMonths(startOfMonth(today), -1), end: startOfMonth(today) };
    const nowM = moneyIn(d, s, m.now);
    const beforeM = moneyIn(d, s, lastMonth);
    if (nowM.profit_margin_percent !== null && beforeM.profit_margin_percent !== null && nowM.revenue >= 500 && beforeM.revenue >= 500) {
      const drop = beforeM.profit_margin_percent - nowM.profit_margin_percent;
      if (drop >= 5) {
        out.push(
          insight({
            key: 'hosp_margin_drop',
            check: 'hospitality_margin_drop',
            area: 'finance',
            severity: drop >= 10 ? 'high' : 'medium',
            placements: ['attention', 'analytics'],
            title: 'Your profit margin has dropped',
            summary: `Your profit margin dropped from ${pct(beforeM.profit_margin_percent)} in ${monthName(lastMonth.start)} to ${pct(nowM.profit_margin_percent)} this month.`,
            suggestion: 'Look at what you’re spending more on (Expenses page) and whether any menu prices need to go up.',
            estimatedSaving: null,
            metrics: { margin_before: beforeM.profit_margin_percent, margin_now: nowM.profit_margin_percent },
          }),
        );
      }
    }
  }

  // 5. Wages as a share of revenue last week.
  const thisWeek = startOfWeek(today);
  const lastWeek = { start: addDays(thisWeek, -7), end: thisWeek };
  const wages = wagesIn(s, lastWeek);
  const revenue = revenueIn(d, lastWeek).total;
  if (wages > 0 && revenue >= 500) {
    const share = (wages / revenue) * 100;
    if (share >= 30) {
      out.push(
        insight({
          key: 'hosp_wages_share',
          check: 'hospitality_wages_share',
          area: 'team',
          severity: share >= 40 ? 'high' : 'medium',
          placements: ['attention', 'analytics'],
          title: `Wages were ${pct(share)} of revenue last week`,
          summary: `Wages were ${pct(share)} of revenue last week (${money(wages)} of ${money(revenue)}).`,
          suggestion: 'Check the roster against your busy and quiet times; many cafes aim for around 25–35%.',
          estimatedSaving: null,
          metrics: { wages, revenue, share_percent: Math.round(share) },
        }),
      );
    }
  }

  return out;
}

/** For tests and the app: today's date key from an ISO time. */
export const dayOf = (iso: string) => dateKeyOf(iso);
