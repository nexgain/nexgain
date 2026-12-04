// NexGain Entertainment & Leisure (System 5): what the AI Assistant can look up
// and do for a leisure venue (bowling, arcade, golf, escape rooms, cinemas...),
// and the venue's own daily Insights.
//
//   Income   = every sale in menu_sales (recorded in the app, end of day, and
//              later the card machine / POS / online tickets, all in the same
//              table), split by SALES TYPE (Lane hire, Shoe hire, Parties...),
//              plus party / group invoices that were paid.
//   Outgoings= expenses entered, wages + super from payroll, and contractor
//              invoices paid (their own "Contractors" cost, never wages).
//   Profit   = income − outgoings.
// Changes (adding a sales type or an expense) are only ever PROPOSED: the
// owner taps Yes on the card and the app saves it (src/systems/hospitality/data/ai-actions.ts).
// Pure functions (no database), shared with the app's tests.
import { addDays, addMonths, dateKeyOf, formatDate, inRange, previousPeriod, resolvePeriod, startOfMonth, todayKey, type DateRange } from './dates.ts';
import { upcomingHolidays } from './holidays.ts';
import type { ActionCard, ActionKind, BusinessSnapshot, DateKey, Insight } from './types.ts';

// ---------------------------------------------------------------------------
// The data (loaded by leisure-data.ts)
// ---------------------------------------------------------------------------

export type LSale = {
  id: string;
  day: DateKey;
  /** Business-time hour of day (null for end-of-day totals, which have no time). */
  hour: number | null;
  total: number;
  source: string;
  guests: number | null;
  payment: string | null;
  lines: { type: string; amount: number }[];
};
export type LExpense = { id: string; day: DateKey; amount: number; category: string; payee: string; description: string };

export type LeisureData = {
  businessId: string;
  country: string | null;
  gstRegistered: boolean;
  /** The venue's sales types, in order. */
  salesTypes: string[];
  sales: LSale[];
  /** Paid party / group invoices (income). */
  invoices: { day: DateKey; total: number }[];
  expenses: LExpense[];
};

// ---------------------------------------------------------------------------
// Prompt and tools
// ---------------------------------------------------------------------------

/** The venue categories for outgoings (the same as the app's Money tab). */
export const LEISURE_EXPENSE_CATEGORIES = [
  'Rent',
  'Food & drink stock',
  'Power & gas',
  'Machine repairs & servicing',
  'Arcade prizes',
  'Equipment leases',
  'Insurance & licences',
  'Marketing',
  'Other',
];

export const LEISURE_PROMPT = `This business is an entertainment and leisure venue (NexGain Entertainment & Leisure), e.g. a bowling alley, arcade, golf range, escape room, trampoline park, cinema or nightclub. It is not a service business and not a cafe.
- Income = its SALES, split by SALES TYPE (e.g. Lane hire, Shoe hire, Arcade cards, Food & drinks, Parties & groups), plus party / group / corporate invoices that were paid. NEVER say income is $0 because there are no paid invoices. For income, takings, profit, margin, outgoings or "how am I going", ALWAYS use leisure_money (not get_revenue_and_profit). For which sales types do best or worst use leisure_sales_types. For guests, spend per guest and card vs cash use leisure_guests. For the busiest hours or days use leisure_busiest_times. For wages compared with income (e.g. quiet days with too many staff) use leisure_wages_vs_income. Staff, the roster and payroll use the usual team and payroll tools.
- Wages as a % of income, spend per guest, busiest times, income by sales type, profit margin and GST set aside are the key numbers for a venue.
- There are no jobs, quotes, menus, ingredients, bookings or supplier orders in this business. Never mention them, and never use food-business words like menu, dishes or ingredients.
- Making changes: you can only PROPOSE them with the leisure_propose_* tools (add a sales type, add an expense). Each proposal shows the owner a Yes / No card. Nothing is saved until they tap Yes. After proposing, say in one short sentence that they can tap Yes to save it or No to cancel. Never say a change has been made. If something needed is missing (like an expense's amount), ask for it first instead of guessing.
- Keep answers short and in plain words: many owners aren't tech-savvy.`;

const PERIOD = { type: 'string', description: 'A period: today, this_week, last_week, this_month, last_month, this_year, last_year, last_30_days, this_financial_year, "month:YYYY-MM", "since:YYYY-MM-DD" or "YYYY-MM-DD..YYYY-MM-DD".' };

export const LEISURE_TOOL_DEFINITIONS = [
  {
    name: 'leisure_money',
    description:
      'Income (sales of every sales type + paid party / group invoices), outgoings by category (expenses, wages + super from payroll, contractors), profit, profit margin and wages as a % of income for a period, compared with the period before.',
    input_schema: { type: 'object', properties: { period: PERIOD }, additionalProperties: false },
  },
  {
    name: 'leisure_sales_types',
    description: 'Income by sales type for a period: amount, % of income, number of sales and guests, best and worst, compared with the period before.',
    input_schema: { type: 'object', properties: { period: PERIOD }, additionalProperties: false },
  },
  {
    name: 'leisure_guests',
    description: 'Guests, spend per guest, and card vs cash for a period, compared with the period before.',
    input_schema: { type: 'object', properties: { period: PERIOD }, additionalProperties: false },
  },
  {
    name: 'leisure_busiest_times',
    description: 'Income by hour of the day and by day of the week for a period, the busiest hour and day, and how many staff are usually rostered at the busiest hour.',
    input_schema: { type: 'object', properties: { period: PERIOD }, additionalProperties: false },
  },
  {
    name: 'leisure_wages_vs_income',
    description: 'For each day in a period: income, rostered staff hours and estimated wages (from pay rates), and wages as a % of income. Use it to find quiet days with too many staff.',
    input_schema: { type: 'object', properties: { period: PERIOD }, additionalProperties: false },
  },
  {
    name: 'leisure_propose_add_sales_type',
    description: 'Propose adding a new sales type (e.g. "School holiday passes"). Shows a Yes / No card; nothing is saved until they tap Yes.',
    input_schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'], additionalProperties: false },
  },
  {
    name: 'leisure_propose_add_expense',
    description: 'Propose adding an expense (outgoing). Shows a Yes / No card; nothing is saved until they tap Yes.',
    input_schema: {
      type: 'object',
      properties: {
        amount: { type: 'number' },
        payee: { type: 'string', description: 'Who was paid, e.g. "Origin Energy".' },
        category: { type: 'string', description: `One of: ${LEISURE_EXPENSE_CATEGORIES.join(', ')}.` },
        date: { type: 'string', description: 'YYYY-MM-DD (today if not said).' },
        payment_method: { type: 'string', enum: ['card', 'bank_transfer', 'cash', 'invoice'] },
        note: { type: 'string' },
      },
      required: ['amount', 'payee'],
      additionalProperties: false,
    },
  },
] as const;

/** General tools a leisure venue doesn't use (no jobs; its income is its sales: leisure_money instead). */
export const NOT_FOR_LEISURE = new Set(['search_jobs', 'get_revenue_and_profit']);

// ---------------------------------------------------------------------------
// The numbers (shared by the tools and the insights)
// ---------------------------------------------------------------------------

type Range = Pick<DateRange, 'start' | 'end'>;

const round = (n: number) => Math.round(n * 100) / 100;
const money = (n: number) => `$${round(n).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const numIn = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v.replace(/[$,\s]/g, '')) : NaN);
const pctChange = (now: number, before: number) => (before > 0 ? Math.round(((now - before) / before) * 100) : null);
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const weekdayOf = (day: DateKey) => WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()];
const hourText = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'am' : 'pm'}`;
const toMinutes = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + (m || 0);
};

export const salesIn = (d: LeisureData, r: Range) => d.sales.filter((s) => inRange(s.day, r));
const invoiceIncome = (d: LeisureData, r: Range) => round(d.invoices.filter((i) => inRange(i.day, r)).reduce((t, i) => t + i.total, 0));

export function incomeIn(d: LeisureData, r: Range) {
  return round(salesIn(d, r).reduce((t, s) => t + s.total, 0) + invoiceIncome(d, r));
}

/** Wages + super from approved payroll in the period. */
export function wagesIn(s: BusinessSnapshot, r: Range) {
  return round(s.payslips.filter((p) => inRange(p.payDate ?? p.periodEnd, r)).reduce((t, p) => t + p.gross + p.super, 0));
}

/** Contractor invoices marked paid: their own "Contractors" cost, never wages. */
export function contractorsIn(s: BusinessSnapshot, r: Range) {
  return round(s.contractorInvoices.filter((i) => i.status === 'paid' && i.paidAt && inRange(dateKeyOf(i.paidAt), r)).reduce((t, i) => t + i.total, 0));
}

export function moneyFor(d: LeisureData, s: BusinessSnapshot, r: Range) {
  const income = incomeIn(d, r);
  const spent = d.expenses.filter((e) => inRange(e.day, r));
  const wages = wagesIn(s, r);
  const contractors = contractorsIn(s, r);
  const byCategory = new Map<string, number>();
  for (const e of spent) {
    // Bank sorting calls wages "Wages"; payroll calls them "Wages & super". Shown as one.
    const key = e.category === 'Wages' ? 'Wages & super' : e.category;
    byCategory.set(key, (byCategory.get(key) ?? 0) + e.amount);
  }
  if (wages > 0) byCategory.set('Wages & super', (byCategory.get('Wages & super') ?? 0) + wages);
  if (contractors > 0) byCategory.set('Contractors', (byCategory.get('Contractors') ?? 0) + contractors);
  const outgoings = round(spent.reduce((t, e) => t + e.amount, 0) + wages + contractors);
  const profit = round(income - outgoings);
  return {
    income,
    income_from_sales: round(income - invoiceIncome(d, r)),
    income_from_party_invoices: invoiceIncome(d, r),
    outgoings,
    profit,
    profit_margin_percent: income > 0 ? Math.round((profit / income) * 1000) / 10 : null,
    wages_and_super: wages,
    wages_percent_of_income: income > 0 ? Math.round((wages / income) * 100) : null,
    contractors,
    outgoings_by_category: [...byCategory.entries()]
      .map(([category, amount]) => ({ category, amount: round(amount), percent_of_income: income > 0 ? Math.round((amount / income) * 100) : null }))
      .sort((a, b) => b.amount - a.amount),
  };
}

/** Income by sales type, biggest first (every saved sales type is listed). */
export function typeSales(d: LeisureData, r: Range) {
  const rows = new Map<string, { name: string; amount: number; sales: number; guests: number }>();
  for (const name of d.salesTypes) rows.set(name.toLowerCase(), { name, amount: 0, sales: 0, guests: 0 });
  for (const s of salesIn(d, r)) {
    const seen = new Set<string>();
    for (const l of s.lines) {
      const k = l.type.toLowerCase();
      const row = rows.get(k) ?? { name: l.type, amount: 0, sales: 0, guests: 0 };
      row.amount += l.amount;
      if (!seen.has(k)) {
        row.sales += 1;
        row.guests += s.guests ?? 0;
        seen.add(k);
      }
      rows.set(k, row);
    }
  }
  const total = [...rows.values()].reduce((t, x) => t + x.amount, 0);
  return [...rows.values()]
    .map((x) => ({ ...x, amount: round(x.amount), percent_of_sales: total > 0 ? Math.round((x.amount / total) * 100) : 0 }))
    .sort((a, b) => b.amount - a.amount);
}

export function guestsFor(d: LeisureData, r: Range) {
  const sales = salesIn(d, r);
  let guests = 0;
  let withGuests = 0;
  const pay = { card: 0, cash: 0, other: 0, not_recorded: 0 };
  for (const s of sales) {
    if (s.guests !== null) {
      guests += s.guests;
      withGuests += s.total;
    }
    if (s.payment === 'card') pay.card += s.total;
    else if (s.payment === 'cash') pay.cash += s.total;
    else if (s.payment) pay.other += s.total;
    else pay.not_recorded += s.total;
  }
  return {
    guests,
    spend_per_guest: guests > 0 ? round(withGuests / guests) : null,
    card: round(pay.card),
    cash: round(pay.cash),
    card_and_cash_or_other: round(pay.other),
    payment_not_recorded: round(pay.not_recorded),
  };
}

/** How many staff are rostered at that hour of that day. */
function staffAt(s: BusinessSnapshot, day: DateKey, hour: number) {
  const at = hour * 60 + 30;
  const ids = new Set<string>();
  for (const sh of s.shifts) if (sh.date === day && toMinutes(sh.start) <= at && toMinutes(sh.end) > at) sh.employeeIds.forEach((id) => ids.add(id));
  return ids.size;
}

export function busiestTimes(d: LeisureData, s: BusinessSnapshot, r: Range) {
  const hours: number[] = Array(24).fill(0);
  const days = new Map<string, number>();
  const sales = salesIn(d, r);
  for (const x of sales) {
    if (x.hour !== null) hours[x.hour] += x.total;
    days.set(weekdayOf(x.day), (days.get(weekdayOf(x.day)) ?? 0) + x.total);
  }
  const peak = hours.reduce((best, v, h) => (v > 0 && (best === null || v > hours[best]) ? h : best), null as number | null);
  // Staff rostered at the busiest hour, on the days that had sales.
  const saleDays = [...new Set(sales.map((x) => x.day))];
  const staffAtPeak = peak === null || saleDays.length === 0 ? null : Math.round((saleDays.reduce((t, day) => t + staffAt(s, day, peak), 0) / saleDays.length) * 10) / 10;
  return {
    busiest_hour: peak === null ? null : hourText(peak),
    average_staff_rostered_at_busiest_hour: staffAtPeak,
    by_hour: hours.map((v, h) => ({ hour: hourText(h), income: round(v) })).filter((x) => x.income > 0),
    by_weekday: [...days.entries()].map(([day, income]) => ({ day, income: round(income) })).sort((a, b) => b.income - a.income),
    note: 'End-of-day totals have no time, so they count in the weekdays but not the hours.',
  };
}

/** Estimated wages for one day's shifts (hourly rate × hours; a day of salary for salaried staff). */
function rosteredWages(s: BusinessSnapshot, day: DateKey) {
  let hours = 0;
  let cost = 0;
  for (const sh of s.shifts.filter((x) => x.date === day)) {
    const h = Math.max(0, toMinutes(sh.end) - toMinutes(sh.start)) / 60;
    for (const id of sh.employeeIds) {
      const e = s.employees.find((x) => x.id === id);
      hours += h;
      if (!e || e.employmentType === 'Contractor' || e.payRate === null) continue;
      cost += e.payType === 'salary' ? e.payRate / 260 : h * e.payRate;
    }
  }
  return { hours: Math.round(hours * 10) / 10, cost: round(cost) };
}

export function wagesByDay(d: LeisureData, s: BusinessSnapshot, r: Range) {
  const days: { day: DateKey; weekday: string; income: number; staff_hours: number; estimated_wages: number; wages_percent: number | null }[] = [];
  for (let day = r.start; day < r.end && days.length < 62; day = addDays(day, 1)) {
    const income = incomeIn(d, { start: day, end: addDays(day, 1) });
    const w = rosteredWages(s, day);
    if (income === 0 && w.hours === 0) continue;
    days.push({ day, weekday: weekdayOf(day), income, staff_hours: w.hours, estimated_wages: w.cost, wages_percent: income > 0 ? Math.round((w.cost / income) * 100) : null });
  }
  return days;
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

export function runLeisureTool(d: LeisureData, s: BusinessSnapshot, name: string, input: Record<string, unknown>, now = new Date()): { result: unknown; actions?: ActionCard[] } {
  switch (name) {
    case 'leisure_money': {
      const range = periodOf(input.period, now, 'this_month');
      if ('error' in range) return { result: range };
      const before = previousPeriod(range);
      return { result: { period: range.label, ...moneyFor(d, s, range), before: { period: before.label, ...moneyFor(d, s, before) } } };
    }
    case 'leisure_sales_types': {
      const range = periodOf(input.period, now, 'this_month');
      if ('error' in range) return { result: range };
      const before = previousPeriod(range);
      const now_ = typeSales(d, range);
      const prev = new Map(typeSales(d, before).map((x) => [x.name.toLowerCase(), x.amount]));
      const rows = now_.map((x) => ({ ...x, before: prev.get(x.name.toLowerCase()) ?? 0, change_percent: pctChange(x.amount, prev.get(x.name.toLowerCase()) ?? 0) }));
      const withSales = rows.filter((x) => x.amount > 0);
      return {
        result: {
          period: range.label,
          compared_with: before.label,
          sales_types: rows,
          best: withSales[0]?.name ?? null,
          worst: withSales.length > 1 ? withSales[withSales.length - 1].name : null,
          party_invoices_paid: invoiceIncome(d, range),
        },
      };
    }
    case 'leisure_guests': {
      const range = periodOf(input.period, now, 'this_month');
      if ('error' in range) return { result: range };
      const before = previousPeriod(range);
      const g = guestsFor(d, range);
      const b = guestsFor(d, before);
      return {
        result: {
          period: range.label,
          ...g,
          before: { period: before.label, ...b },
          spend_per_guest_change_percent: g.spend_per_guest !== null && b.spend_per_guest !== null ? pctChange(g.spend_per_guest, b.spend_per_guest) : null,
          note: g.guests === 0 ? 'No guest numbers recorded in this period. The owner can add guests when recording sales.' : undefined,
        },
      };
    }
    case 'leisure_busiest_times': {
      const range = periodOf(input.period, now, 'last_30_days');
      if ('error' in range) return { result: range };
      return { result: { period: range.label, ...busiestTimes(d, s, range) } };
    }
    case 'leisure_wages_vs_income': {
      const range = periodOf(input.period, now, 'this_week');
      if ('error' in range) return { result: range };
      const days = wagesByDay(d, s, range);
      return {
        result: {
          period: range.label,
          days,
          high_wage_days: days.filter((x) => x.wages_percent !== null && x.wages_percent > 40).map((x) => `${x.weekday} ${formatDate(x.day)}`),
          note: 'Wages are estimated from the roster and each person’s pay rate (contractors and people without a rate are left out). Under about 30–35% of income is healthy for most venues.',
        },
      };
    }
    case 'leisure_propose_add_sales_type': {
      const typeName = str(input.name)?.slice(0, 60);
      if (!typeName) return { result: { error: 'Ask what the new sales type is called.' } };
      if (d.salesTypes.some((x) => x.toLowerCase() === typeName.toLowerCase())) return { result: { error: `They already have a sales type called ${typeName}.` } };
      return propose('add_sales_type', `Add “${typeName}” as a sales type?`, ['It shows on Record sale, End of day, Sales and Home.'], { name: typeName });
    }
    case 'leisure_propose_add_expense': {
      const amount = numIn(input.amount);
      if (!Number.isFinite(amount) || amount <= 0) return { result: { error: 'Ask how much it was.' } };
      const payee = str(input.payee);
      if (!payee) return { result: { error: 'Ask who was paid.' } };
      const date = str(input.date) && /^\d{4}-\d{2}-\d{2}$/.test(str(input.date)!) ? str(input.date)! : todayKey(now);
      const said = str(input.category);
      const category = (said && LEISURE_EXPENSE_CATEGORIES.find((c) => c.toLowerCase() === said.toLowerCase())) || 'Other';
      const method = ['card', 'bank_transfer', 'cash', 'invoice'].includes(String(input.payment_method)) ? String(input.payment_method) : null;
      return propose('add_expense', `Add a ${money(amount)} expense for ${payee}?`, [`Category: ${category}`, `Date: ${formatDate(date)}`, ...(str(input.note) ? [`Note: ${str(input.note)}`] : [])], {
        amount: round(amount),
        payee: payee.slice(0, 120),
        category,
        date,
        payment_method: method,
        note: str(input.note)?.slice(0, 200) ?? null,
        supplier_id: null,
      });
    }
    default:
      return { result: { error: `Unknown tool ${name}.` } };
  }
}

// ---------------------------------------------------------------------------
// The daily Insights
// ---------------------------------------------------------------------------

/**
 * The general (System 1) checks that make sense for a leisure venue: no jobs,
 * quotes or invoice-based revenue drops (a venue's income is its sales).
 * Supplier price rises come from receipts and the bank (product_price_increase,
 * same_item_costs_more, supplier_costs_more).
 */
export const LEISURE_CHECKS = new Set([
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

function insight(i: Omit<Insight, 'related'>): Insight {
  return { ...i, related: [] };
}

/** The same days of last month as this month so far, for fair comparisons. */
function monthSoFar(now: Date) {
  const today = todayKey(now);
  const start = startOfMonth(today);
  const end = addDays(today, 1);
  const lastStart = addMonths(start, -1);
  const length = Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000);
  return { now: { start, end }, before: { start: lastStart, end: addDays(lastStart, length) }, day: Number(today.slice(8, 10)) };
}

/** The AI's "health check" for a venue: the general checks that fit, plus the venue's own. */
export function leisureHealthCheck(general: Insight[], d: LeisureData, s: BusinessSnapshot, now = new Date()): Insight[] {
  return [...general.filter((i) => LEISURE_CHECKS.has(i.check)), ...leisureInsights(d, s, now)];
}

export function leisureInsights(d: LeisureData, s: BusinessSnapshot, now = new Date()): Insight[] {
  const out: Insight[] = [];
  const today = todayKey(now);
  const m = monthSoFar(now);

  // 1. Quiet days where wages were a high % of income (last 14 days, up to 3).
  const recent = wagesByDay(d, s, { start: addDays(today, -14), end: today });
  const avgIncome = recent.length ? recent.reduce((t, x) => t + x.income, 0) / recent.length : 0;
  recent
    .filter((x) => x.income > 0 && x.wages_percent !== null && x.wages_percent >= 45 && x.income < avgIncome)
    .sort((a, b) => (b.wages_percent ?? 0) - (a.wages_percent ?? 0))
    .slice(0, 3)
    .forEach((x) =>
      out.push(
        insight({
          key: `leisure_quiet_day:${x.day}`,
          check: 'leisure_quiet_day_wages',
          area: 'team',
          severity: (x.wages_percent ?? 0) >= 70 ? 'high' : 'medium',
          placements: ['attention', 'analytics'],
          title: `Quiet ${x.weekday}: wages were ${x.wages_percent}% of income`,
          summary: `On ${x.weekday} ${formatDate(x.day)} you took ${money(x.income)} but rostered about ${money(x.estimated_wages)} of wages (${x.staff_hours} staff hours).`,
          suggestion: `Look at rostering fewer staff, or shorter shifts, on quiet ${x.weekday}s.`,
          estimatedSaving: round(Math.max(0, x.estimated_wages - x.income * 0.35)),
          metrics: { day: x.day, income: x.income, wages: x.estimated_wages, wages_percent: x.wages_percent },
        }),
      ),
    );

  // 2. Best and worst sales types this month so far vs the same days last month.
  if (m.day >= 7) {
    const nowRows = typeSales(d, m.now);
    const before = new Map(typeSales(d, m.before).map((x) => [x.name.toLowerCase(), x.amount]));
    const changes = nowRows
      .map((x) => ({ ...x, before: before.get(x.name.toLowerCase()) ?? 0 }))
      .filter((x) => x.before >= 200)
      .map((x) => ({ ...x, change: pctChange(x.amount, x.before)! }));
    const best = [...changes].sort((a, b) => b.change - a.change)[0];
    const worst = [...changes].sort((a, b) => a.change - b.change)[0];
    if (best && best.change >= 15) {
      out.push(
        insight({
          key: `leisure_type_up:${best.name.toLowerCase()}:${m.now.start}`,
          check: 'leisure_sales_type_change',
          area: 'finance',
          severity: 'low',
          placements: ['other', 'analytics'],
          title: `${best.name} is up ${best.change}% this month`,
          summary: `${best.name} has brought in ${money(best.amount)} so far this month, up from ${money(best.before)} over the same days last month.`,
          suggestion: `Keep doing what's working: promote ${best.name} on your busiest days.`,
          estimatedSaving: null,
          metrics: { sales_type: best.name, now: best.amount, before: best.before, change_percent: best.change },
        }),
      );
    }
    if (worst && worst.change <= -15 && worst !== best) {
      out.push(
        insight({
          key: `leisure_type_down:${worst.name.toLowerCase()}:${m.now.start}`,
          check: 'leisure_sales_type_change',
          area: 'finance',
          severity: worst.change <= -30 ? 'medium' : 'low',
          placements: [worst.change <= -30 ? 'attention' : 'other', 'analytics'],
          title: `${worst.name} is down ${Math.abs(worst.change)}% this month`,
          summary: `${worst.name} has brought in ${money(worst.amount)} so far this month, down from ${money(worst.before)} over the same days last month.`,
          suggestion: `Check what changed (prices, a machine out of order, fewer groups) and think about a promotion for ${worst.name}.`,
          estimatedSaving: null,
          metrics: { sales_type: worst.name, now: worst.amount, before: worst.before, change_percent: worst.change },
        }),
      );
    }

    // 3. Spend per guest up or down.
    const g = guestsFor(d, m.now);
    const b = guestsFor(d, m.before);
    if (g.spend_per_guest !== null && b.spend_per_guest !== null && g.guests >= 30 && b.guests >= 30) {
      const c = pctChange(g.spend_per_guest, b.spend_per_guest)!;
      if (Math.abs(c) >= 10) {
        out.push(
          insight({
            key: `leisure_spend_per_guest:${c > 0 ? 'up' : 'down'}:${m.now.start}`,
            check: 'leisure_spend_per_guest',
            area: 'finance',
            severity: c <= -15 ? 'medium' : 'low',
            placements: [c <= -15 ? 'attention' : 'other', 'analytics'],
            title: `Spend per guest is ${c > 0 ? 'up' : 'down'} ${Math.abs(c)}%`,
            summary: `Guests are spending ${money(g.spend_per_guest)} each this month, compared with ${money(b.spend_per_guest)} over the same days last month.`,
            suggestion: c > 0 ? 'Nice. Keep offering add-ons like food, drinks and game cards.' : 'Try offering add-ons at the counter (game cards, shoe hire bundles, food and drink deals).',
            estimatedSaving: null,
            metrics: { now: g.spend_per_guest, before: b.spend_per_guest, change_percent: c },
          }),
        );
      }
    }
  }

  // 4. School and public holidays coming up (Australia): plan the roster.
  for (const h of upcomingHolidays(now, 14, d.country).slice(0, 3)) {
    out.push(
      insight({
        key: `leisure_holiday:${h.start}:${h.name}`,
        check: 'leisure_holiday_coming',
        area: 'team',
        severity: 'low',
        placements: ['attention'],
        title: h.daysAway === 0 ? `${h.name}: on now` : `${h.name} in ${h.daysAway} day${h.daysAway === 1 ? '' : 's'}`,
        summary: `${h.name}${h.approximate ? ' (about' : ' ('}${formatDate(h.start)}${h.start !== h.end ? ` to ${formatDate(h.end)}` : ''}). Holidays are usually your busiest days.${h.approximate ? ' School holiday dates differ by state.' : ''}`,
        suggestion: h.kind === 'public' ? 'Check your roster has enough staff, and remember some staff may expect public holiday rates.' : 'Roster extra staff for the holidays and think about holiday passes or deals.',
        estimatedSaving: null,
        metrics: { start: h.start, end: h.end, kind: h.kind },
      }),
    );
  }

  return out;
}
