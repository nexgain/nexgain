// NexGain Real Estate (System 6): what the AI Assistant can look up for a real
// estate business: a solo agent ("It's just me") or an agency with staff.
//
//   Fees     = the agency fee on each SETTLED sale (sale price × fee %, GST
//              included; GST in it = fee ÷ 11 when registered for GST).
//              Solo agents keep the whole fee. Agencies split it: the agent's
//              share (their commission split) and the agency's share.
//   Expenses = the bank account and typed-in expenses (sorted into the real
//              estate categories), plus wages + super from payroll (agencies,
//              when the bank feed doesn't show them) and contractor invoices paid.
//   Profit   = the business's fees (solo: all; agency: its share) − expenses.
// Read-only: nothing is changed from the AI. Pure functions (no database).
import { addDays, addMonths, dateKeyOf, formatDate, inRange, previousPeriod, resolvePeriod, startOfMonth, todayKey, type DateRange } from './dates.ts';
import type { BusinessSnapshot, DateKey, Insight } from './types.ts';

// ---------------------------------------------------------------------------
// The data (loaded by realestate-data.ts)
// ---------------------------------------------------------------------------

export type ReListing = {
  id: string;
  agentId: string | null;
  address: string;
  suburb: string;
  propertyType: string;
  beds: number | null;
  baths: number | null;
  stage: string;
  priceText: string;
  priceLow: number | null;
  priceHigh: number | null;
  vendorName: string;
  enquiries: number;
  offers: number;
  note: string;
  listedOn: DateKey | null;
  settlementDate: DateKey | null;
  salePrice: number | null;
  feePercent: number | null;
  feeAmount: number | null;
  gstAmount: number | null;
  settledAt: string | null;
  listingType?: string;
  weeklyRent?: number | null;
  contractDate?: DateKey | null;
  secondAgentId?: string | null;
  photoCount?: number;
  financeDate?: DateKey | null;
  createdAt?: string;
};
export type ReLead = { id: string; agentId: string | null; name: string; kind: string; wants: string; status: string; nextFollowUp: DateKey | null; lastContactedAt: string | null };
export type ReEventInfo = { id: string; agentId: string | null; listingId: string | null; kind: string; title: string; startsAt: string; done: boolean };
export type ReRental = { id: string; agentId: string | null; address: string; suburb: string; tenantName: string; weeklyRent: number; leaseEnd: DateKey | null; paidTo: DateKey | null; vacant: boolean };
export type ReAgent = { id: string; employeeId: string | null; name: string; role: string; payType: string; splitPercent: number; retainerWeekly: number; active: boolean };
export type ReCommission = { id: string; listingId: string; kind?: string; agentId: string | null; salePrice: number; feeAmount: number; splitPercent: number; agentAmount: number; agencyAmount: number; status: string; payPeriodStart: DateKey | null };

export type RealEstateData = {
  businessId: string;
  gstRegistered: boolean;
  mode: 'solo' | 'agency';
  defaultFeePercent: number;
  defaultSplitPercent: number;
  listings: ReListing[];
  leads: ReLead[];
  events: ReEventInfo[];
  rentals: ReRental[];
  agents: ReAgent[];
  commissions: ReCommission[];
};

// ---------------------------------------------------------------------------
// Prompt and tools
// ---------------------------------------------------------------------------

export function realEstatePrompt(d: Pick<RealEstateData, 'mode' | 'defaultFeePercent' | 'defaultSplitPercent'>) {
  const agency = d.mode === 'agency';
  return `This business is a real estate ${agency ? 'agency with staff' : 'business run by a solo agent ("It\'s just me")'} (NexGain Real Estate). It is not a trades business and not a shop.
- Income is the agency FEE on each SETTLED sale: sale price × fee % (usually ${d.defaultFeePercent}%, GST included; the GST in a fee is fee ÷ 11). ${agency ? `Each fee is split: the agent gets their commission split (usually ${d.defaultSplitPercent}%) and the agency keeps the rest. The agency's income is its share.` : 'A solo agent keeps the whole fee.'} NEVER say income is $0 because there are no paid invoices.
- For fees, income, expenses, profit, GST or "how am I going", ALWAYS use realestate_money (not get_revenue_and_profit). For listings, stages, days on market, enquiries and offers use realestate_listings. For settled sales and fees per sale use realestate_sales. For buyers, sellers and who to call use realestate_leads. For open homes and appraisals use realestate_schedule.${agency ? ' For agents, their deals, sales and commission (ready to pay, in payroll) use realestate_agents. For the rent roll, arrears, vacancies and leases ending use realestate_rentals. Agents who are employees are paid their commission (and any retainer) through payroll with 12% super; ABN contractors invoice and get no super. Staff and payroll otherwise use the usual team and payroll tools.' : ' This business has NO employees, payroll, super, STP, agents, contractors or commission splits: never suggest them.'}
- Commission is payable on SETTLEMENT: before the settlement date it is "owed – pending settlement"; after, the owner approves it into a pay run (employees) or the agent invoices it (ABN contractors). Agents can be paid salary / wage + commission (retainer, on top or as a draw), salary / wage only, commission-only as an employee (payroll, super and leave) or commission-only as an ABN contractor (invoices, no super). Two agents can share a sale (the listing agent and a selling agent).
- Agents list and sell (commission only, retainer + commission, salary + commission, or ABN contractor); staff (salary only, casual, trainee) work shifts and have no listings. Agents' new listings wait for the owner's approval ("pending approval" or "changes needed") before they're live; listings without an agent "need an agent".
- Listing statuses: Appraisal, For sale, Under offer, Under contract (stage "settling"), Sold (stage "settled"), Withdrawn. "Active" means listed, under offer or under contract. Agents add and update their own listings from their app.
- There are no jobs, quotes, menus or stock in this business. Never mention them.
- You can only look things up here: you can't change listings, leads or pay. Tell the owner where in the app to do it (Listings, Leads, Agents, Rentals, More).
- Keep answers short and in plain words: many owners aren't tech-savvy.`;
}

const PERIOD = { type: 'string', description: 'A period: today, this_week, last_week, this_month, last_month, this_year, last_year, last_30_days, this_financial_year, "month:YYYY-MM", "since:YYYY-MM-DD" or "YYYY-MM-DD..YYYY-MM-DD".' };

const BASE_TOOLS = [
  {
    name: 'realestate_money',
    description:
      'Fees earned on settled sales (and for agencies the agency share and agents’ commission), GST in the fees, expenses by category (bank + typed in, wages + super, contractors), profit and profit margin for a period, compared with the period before.',
    input_schema: { type: 'object', properties: { period: PERIOD }, additionalProperties: false },
  },
  {
    name: 'realestate_listings',
    description: 'Listings with stage, price guide, vendor, agent, days on market, enquiries, offers and the latest note; counts by stage. Optional filters: stage, agent name, search text.',
    input_schema: {
      type: 'object',
      properties: {
        stage: { type: 'string', enum: ['all', 'active', 'appraisal', 'listed', 'under_offer', 'settling', 'settled', 'withdrawn'] },
        agent: { type: 'string', description: 'Part of an agent’s name.' },
        search: { type: 'string', description: 'Part of an address, suburb or vendor name.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'realestate_sales',
    description: 'Settled sales in a period: address, sale price, fee %, fee, GST, agent, agent’s commission and agency share; totals and average fee %.',
    input_schema: { type: 'object', properties: { period: PERIOD }, additionalProperties: false },
  },
  {
    name: 'realestate_leads',
    description: 'Buyer and seller leads: who to call today or is overdue, hot leads, new leads, and counts by status.',
    input_schema: { type: 'object', properties: { filter: { type: 'string', enum: ['to_call', 'open', 'all'] } }, additionalProperties: false },
  },
  {
    name: 'realestate_schedule',
    description: 'Open homes, appraisals, inspections, auctions and calls coming up (default the next 7 days).',
    input_schema: { type: 'object', properties: { days: { type: 'number', description: 'How many days ahead (1 to 60).' } }, additionalProperties: false },
  },
] as const;

const AGENCY_TOOLS = [
  {
    name: 'realestate_agents',
    description: 'Each agent: role, how they are paid (commission only, retainer + commission, ABN contractor), split %, active listings, settled sales and commission earned in a period, plus commission ready to pay or in payroll.',
    input_schema: { type: 'object', properties: { period: PERIOD }, additionalProperties: false },
  },
  {
    name: 'realestate_rentals',
    description: 'The rent roll: homes managed, weekly rent total, rentals in arrears (days behind, amount owing), vacancies and leases ending in the next 60 days.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
] as const;

export const realEstateTools = (mode: 'solo' | 'agency') => (mode === 'agency' ? [...BASE_TOOLS, ...AGENCY_TOOLS] : [...BASE_TOOLS]);

/** General tools a real estate business doesn't use (no jobs; income is fees: realestate_money instead). */
export const NOT_FOR_REAL_ESTATE = new Set(['search_jobs', 'get_revenue_and_profit']);

// ---------------------------------------------------------------------------
// The numbers
// ---------------------------------------------------------------------------

type Range = Pick<DateRange, 'start' | 'end'>;
const round = (n: number) => Math.round(n * 100) / 100;
const money = (n: number) => `$${round(n).toLocaleString('en-AU', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const pctChange = (now: number, before: number) => (before > 0 ? Math.round(((now - before) / before) * 100) : null);
const daysBetween = (a: DateKey, b: DateKey) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const STAGE_LABEL: Record<string, string> = { appraisal: 'Appraisal', listed: 'For sale', under_offer: 'Under offer', settling: 'Under contract', settled: 'Sold', for_lease: 'For lease', leased: 'Leased', withdrawn: 'Withdrawn' };

export const settledDayOf = (l: ReListing) => l.settlementDate ?? (l.settledAt ? dateKeyOf(l.settledAt) : null);

/** Settled sales (with a fee) in a period. */
export function salesIn(d: RealEstateData, r: Range) {
  return d.listings.filter((l) => {
    const day = settledDayOf(l);
    return l.stage === 'settled' && l.feeAmount != null && !!day && inRange(day, r);
  });
}

/** Fees in a period: total fees, the agents' commission and the business's own share. */
export function feesFor(d: RealEstateData, r: Range) {
  const sales = salesIn(d, r);
  const fees = round(sales.reduce((t, l) => t + (l.feeAmount ?? 0), 0));
  const gst = round(sales.reduce((t, l) => t + (l.gstAmount ?? 0), 0));
  // Every agent on the sale (the listing agent and any second / selling agent).
  const commission = d.mode === 'agency' ? round(sales.reduce((t, l) => t + d.commissions.filter((c) => c.listingId === l.id && c.kind !== 'lease_bonus').reduce((s, c) => s + c.agentAmount, 0), 0)) : 0;
  return { sales: sales.length, fees, gst, agent_commission: commission, business_share: round(fees - commission) };
}

/** Money out from the bank account and typed-in expenses, by category (bank items are negative). */
function spendingIn(s: BusinessSnapshot, r: Range) {
  const byCategory = new Map<string, number>();
  for (const i of s.bank.items) {
    if (i.amount >= 0 || !inRange(i.date, r)) continue;
    if (/^(transfer|owner|drawings)/i.test(i.category)) continue;
    byCategory.set(i.category || 'Other', (byCategory.get(i.category || 'Other') ?? 0) - i.amount);
  }
  return byCategory;
}

export function moneyFor(d: RealEstateData, s: BusinessSnapshot, r: Range) {
  const fees = feesFor(d, r);
  const byCategory = spendingIn(s, r);
  // Agencies: wages + super from payroll, unless the bank already shows wages.
  const bankWages = [...byCategory.keys()].some((k) => /wages/i.test(k));
  const wages =
    d.mode === 'agency' && !bankWages ? round(s.payslips.filter((p) => inRange(p.payDate ?? p.periodEnd, r)).reduce((t, p) => t + p.gross + p.super, 0)) : 0;
  if (wages > 0) byCategory.set('Wages & super', wages);
  const contractors =
    d.mode === 'agency' ? round(s.contractorInvoices.filter((i) => i.status === 'paid' && i.paidAt && inRange(dateKeyOf(i.paidAt), r)).reduce((t, i) => t + i.total, 0)) : 0;
  if (contractors > 0) byCategory.set('Contractors (ABN agents)', contractors);
  const expenses = round([...byCategory.values()].reduce((t, x) => t + x, 0));
  const income = fees.business_share;
  const profit = round(income - expenses);
  return {
    settled_sales: fees.sales,
    total_fees_incl_gst: fees.fees,
    gst_in_fees: d.gstRegistered ? fees.gst : null,
    ...(d.mode === 'agency' ? { agents_commission: fees.agent_commission, agency_share: fees.business_share } : {}),
    income,
    expenses,
    profit,
    profit_margin_percent: income > 0 ? Math.round((profit / income) * 1000) / 10 : null,
    expenses_by_category: [...byCategory.entries()].map(([category, amount]) => ({ category, amount: round(amount) })).sort((a, b) => b.amount - a.amount),
    bank_connected: s.bank.connected,
  };
}

const agentName = (d: RealEstateData, id: string | null) => (id ? (d.agents.find((a) => a.id === id)?.name ?? null) : null);

export function listingRow(d: RealEstateData, l: ReListing, today: DateKey) {
  return {
    address: [l.address, l.suburb].filter(Boolean).join(', '),
    stage: STAGE_LABEL[l.stage] ?? l.stage,
    price: l.salePrice != null ? money(l.salePrice) : l.priceText || (l.priceLow ? `${money(l.priceLow)}${l.priceHigh ? `–${money(l.priceHigh)}` : '+'}` : null),
    vendor: l.vendorName || null,
    agent: d.mode === 'agency' ? (agentName(d, l.agentId) ?? 'Unassigned') : undefined,
    beds: l.beds,
    baths: l.baths,
    rent_per_week: l.listingType === 'lease' ? (l.weeklyRent ?? null) : undefined,
    days_on_market: l.listedOn && l.stage !== 'settled' && l.stage !== 'withdrawn' ? daysBetween(l.listedOn, today) : null,
    enquiries: l.enquiries,
    offers: l.offers,
    note: l.note || null,
  };
}

export function rentStatusOf(r: ReRental, today: DateKey) {
  if (r.vacant) return { state: 'vacant', days_behind: 0, owing: 0 };
  if (!r.paidTo || r.paidTo >= today) return { state: 'paid', days_behind: 0, owing: 0 };
  const days = daysBetween(r.paidTo, today);
  return { state: 'arrears', days_behind: days, owing: round(Math.max(1, Math.ceil(days / 7)) * r.weeklyRent) };
}

function periodOf(value: unknown, now: Date, fallback: string): DateRange | { error: string } {
  const p = str(value) ?? fallback;
  return resolvePeriod(p, now) ?? { error: `I couldn't understand the period "${p}".` };
}

export function runRealEstateTool(d: RealEstateData, s: BusinessSnapshot, name: string, input: Record<string, unknown>, now = new Date()): { result: unknown } {
  const today = todayKey(now);
  switch (name) {
    case 'realestate_money': {
      const range = periodOf(input.period, now, 'this_month');
      if ('error' in range) return { result: range };
      const before = previousPeriod(range);
      const a = moneyFor(d, s, range);
      const b = moneyFor(d, s, before);
      return { result: { period: range.label, ...a, change_in_income_percent: pctChange(a.income, b.income), before: { period: before.label, ...b } } };
    }
    case 'realestate_listings': {
      const stage = str(input.stage) ?? 'all';
      const agent = str(input.agent)?.toLowerCase() ?? null;
      const q = str(input.search)?.toLowerCase() ?? null;
      const list = d.listings.filter((l) => {
        if (stage === 'active' ? !(l.stage === 'listed' || l.stage === 'under_offer' || l.stage === 'settling') : stage !== 'all' && l.stage !== stage) return false;
        if (agent && !(agentName(d, l.agentId) ?? '').toLowerCase().includes(agent)) return false;
        if (q && ![l.address, l.suburb, l.vendorName].some((x) => x.toLowerCase().includes(q))) return false;
        return true;
      });
      const counts: Record<string, number> = {};
      for (const l of d.listings) counts[STAGE_LABEL[l.stage] ?? l.stage] = (counts[STAGE_LABEL[l.stage] ?? l.stage] ?? 0) + 1;
      return { result: { count: list.length, by_stage: counts, listings: list.slice(0, 40).map((l) => listingRow(d, l, today)), more: Math.max(0, list.length - 40) } };
    }
    case 'realestate_sales': {
      const range = periodOf(input.period, now, 'this_financial_year');
      if ('error' in range) return { result: range };
      const sales = salesIn(d, range);
      const rows = sales.map((l) => {
        const c = d.commissions.find((x) => x.listingId === l.id);
        return {
          address: [l.address, l.suburb].filter(Boolean).join(', '),
          settled: formatDate(settledDayOf(l)!),
          sale_price: l.salePrice,
          fee_percent: l.feePercent,
          fee_incl_gst: l.feeAmount,
          gst_in_fee: d.gstRegistered ? l.gstAmount : null,
          ...(d.mode === 'agency'
            ? { agent: agentName(d, l.agentId) ?? 'Unassigned', agent_split_percent: c?.splitPercent ?? null, agent_commission: c?.agentAmount ?? 0, agency_share: c ? c.agencyAmount : l.feeAmount }
            : {}),
        };
      });
      const prices = sales.reduce((t, l) => t + (l.salePrice ?? 0), 0);
      const fees = feesFor(d, range);
      return {
        result: {
          period: range.label,
          settled_sales: sales.length,
          total_sale_prices: round(prices),
          ...fees,
          average_fee_percent: prices > 0 ? Math.round((fees.fees / prices) * 10000) / 100 : null,
          sales: rows,
        },
      };
    }
    case 'realestate_leads': {
      const filter = str(input.filter) ?? 'to_call';
      const open = d.leads.filter((l) => l.status !== 'won' && l.status !== 'lost');
      const toCall = open.filter((l) => l.nextFollowUp && l.nextFollowUp <= today).sort((a, b) => (a.nextFollowUp ?? '').localeCompare(b.nextFollowUp ?? ''));
      const list = filter === 'to_call' ? toCall : filter === 'open' ? open : d.leads;
      const counts: Record<string, number> = {};
      for (const l of d.leads) counts[l.status] = (counts[l.status] ?? 0) + 1;
      return {
        result: {
          to_call_today: toCall.length,
          overdue: toCall.filter((l) => (l.nextFollowUp ?? today) < today).length,
          hot: open.filter((l) => l.status === 'hot').length,
          by_status: counts,
          leads: list.slice(0, 40).map((l) => ({
            name: l.name,
            type: l.kind,
            wants: l.wants || null,
            status: l.status,
            next_follow_up: l.nextFollowUp ? formatDate(l.nextFollowUp) : null,
            last_contacted: l.lastContactedAt ? formatDate(dateKeyOf(l.lastContactedAt)) : 'never',
            agent: d.mode === 'agency' ? agentName(d, l.agentId) : undefined,
          })),
        },
      };
    }
    case 'realestate_schedule': {
      const days = Math.min(60, Math.max(1, Math.round(Number(input.days) || 7)));
      const until = addDays(today, days);
      const list = d.events.filter((e) => {
        const day = dateKeyOf(e.startsAt);
        return !e.done && day >= today && day < until;
      });
      return {
        result: {
          from: formatDate(today),
          days,
          count: list.length,
          appointments: list.map((e) => ({
            when: e.startsAt,
            type: e.kind.replace('_', ' '),
            title: e.title || null,
            property: d.listings.find((l) => l.id === e.listingId)?.address ?? null,
            agent: d.mode === 'agency' ? agentName(d, e.agentId) : undefined,
          })),
        },
      };
    }
    case 'realestate_agents': {
      if (d.mode !== 'agency') return { result: { error: 'This is a solo agent: there are no other agents.' } };
      const range = periodOf(input.period, now, 'this_month');
      if ('error' in range) return { result: range };
      const sales = salesIn(d, range);
      return {
        result: {
          period: range.label,
          agents: d.agents.map((a) => {
            const mine = sales.filter((l) => l.agentId === a.id);
            const comm = d.commissions.filter((c) => c.agentId === a.id);
            return {
              name: a.name,
              role: a.role,
              active: a.active,
              group: ['commission', 'retainer', 'salary_commission', 'contractor'].includes(a.payType) ? 'agent (lists and sells)' : 'staff (shifts, no listings)',
              paid_as: ({ commission: 'commission only (employee)', retainer: `retainer ${money(a.retainerWeekly)}/week + commission`, salary_commission: 'salary + commission / bonus', contractor: 'independent contractor, own ABN (invoices, no super)', wage: 'salary only', casual: 'casual (hourly)', trainee: 'trainee / junior' } as Record<string, string>)[a.payType] ?? a.payType,
              split_percent: a.splitPercent,
              on_payroll: a.payType !== 'contractor' && !!a.employeeId,
              active_listings: d.listings.filter((l) => l.agentId === a.id && (l.stage === 'listed' || l.stage === 'under_offer' || l.stage === 'settling')).length,
              settled_sales: mine.length,
              commission_earned: round(mine.reduce((t, l) => t + (comm.find((c) => c.listingId === l.id)?.agentAmount ?? 0), 0)),
              sales_as_second_agent: sales.filter((l) => l.secondAgentId === a.id).length,
              for_lease: d.listings.filter((l) => l.agentId === a.id && l.stage === 'for_lease').length,
              leased: d.listings.filter((l) => l.agentId === a.id && l.stage === 'leased').length,
              commission_pending_settlement: round(comm.filter((c) => c.status === 'pending').reduce((t, c) => t + c.agentAmount, 0)),
              commission_ready_to_pay: round(comm.filter((c) => c.status === 'ready').reduce((t, c) => t + c.agentAmount, 0)),
              commission_in_payroll: round(comm.filter((c) => c.status === 'in_payroll').reduce((t, c) => t + c.agentAmount, 0)),
            };
          }),
        },
      };
    }
    case 'realestate_rentals': {
      if (d.mode !== 'agency') return { result: { error: 'Rentals are part of the agency option.' } };
      const let_ = d.rentals.filter((r) => !r.vacant);
      const arrears = d.rentals.map((r) => ({ r, st: rentStatusOf(r, today) })).filter((x) => x.st.state === 'arrears');
      const until = addDays(today, 60);
      return {
        result: {
          homes_managed: d.rentals.length,
          let: let_.length,
          vacant: d.rentals.filter((r) => r.vacant).map((r) => r.address),
          weekly_rent_total: round(let_.reduce((t, r) => t + r.weeklyRent, 0)),
          in_arrears: arrears.map(({ r, st }) => ({ address: r.address, tenant: r.tenantName || null, days_behind: st.days_behind, owing: st.owing })),
          total_owing: round(arrears.reduce((t, x) => t + x.st.owing, 0)),
          leases_ending_60_days: let_.filter((r) => r.leaseEnd && r.leaseEnd >= today && r.leaseEnd <= until).map((r) => ({ address: r.address, tenant: r.tenantName || null, lease_end: formatDate(r.leaseEnd!) })),
        },
      };
    }
    default:
      return { result: { error: `Unknown lookup: ${name}` } };
  }
}

// ---------------------------------------------------------------------------
// Health check (get_business_insights)
// ---------------------------------------------------------------------------

/** The general checks that fit a real estate business. */
export const REAL_ESTATE_CHECKS = new Set([
  'super_overdue',
  'contractor_insurance_expiring',
  'qualification_expiring',
  'recurring_costs',
  'unusual_spending',
  'supplier_costs_more',
]);

function insight(i: Omit<Insight, 'related' | 'placements'>): Insight {
  return { ...i, placements: ['attention', 'analytics'], related: [] };
}

export function realEstateInsights(d: RealEstateData, now = new Date(), s?: BusinessSnapshot): Insight[] {
  const out: Insight[] = [];
  const today = todayKey(now);
  const open = d.leads.filter((l) => l.status !== 'won' && l.status !== 'lost');
  const overdue = open.filter((l) => l.nextFollowUp && l.nextFollowUp < today);
  if (overdue.length > 0) {
    out.push(insight({
      key: `re_leads_overdue:${today}`, check: 're_leads_overdue', area: 'jobs', severity: overdue.length >= 5 ? 'high' : 'medium',
      title: `${overdue.length} lead${overdue.length === 1 ? '' : 's'} overdue for a call`,
      summary: `${overdue.slice(0, 3).map((l) => l.name).join(', ')}${overdue.length > 3 ? ' and others' : ''} were due for a follow-up and haven’t been called.`,
      suggestion: 'Open Leads › To call and work through them, oldest first.', estimatedSaving: null, metrics: { overdue: overdue.length },
    }));
  }
  for (const l of d.listings.filter((x) => x.stage === 'listed' && x.listedOn && daysBetween(x.listedOn, today) >= 45 && x.offers === 0).slice(0, 3)) {
    out.push(insight({
      key: `re_stale_listing:${l.id}`, check: 're_stale_listing', area: 'jobs', severity: 'medium',
      title: `${l.address} has been listed ${daysBetween(l.listedOn!, today)} days with no offers`,
      summary: `${l.enquiries} enquir${l.enquiries === 1 ? 'y' : 'ies'} and no offers so far.`,
      suggestion: 'Talk to the vendor about the price guide, new photos or another open home.', estimatedSaving: null, metrics: { enquiries: l.enquiries },
    }));
  }
  if (d.mode === 'agency') {
    const arrears = d.rentals.map((r) => ({ r, st: rentStatusOf(r, today) })).filter((x) => x.st.state === 'arrears' && x.st.days_behind >= 7);
    if (arrears.length > 0) {
      const owing = round(arrears.reduce((t, x) => t + x.st.owing, 0));
      out.push(insight({
        key: `re_arrears:${today}`, check: 're_rent_arrears', area: 'finance', severity: arrears.some((x) => x.st.days_behind >= 14) ? 'high' : 'medium',
        title: `${arrears.length} rental${arrears.length === 1 ? '' : 's'} a week or more behind (${money(owing)})`,
        summary: arrears.slice(0, 3).map((x) => `${x.r.address}: ${x.st.days_behind} days`).join('; '),
        suggestion: 'Contact the tenants today and follow your state’s arrears notice steps if it continues.', estimatedSaving: owing, metrics: { rentals: arrears.length, owing },
      }));
    }
    const ready = d.commissions.filter((c) => c.status === 'ready');
    if (ready.length > 0) {
      out.push(insight({
        key: `re_commission_ready:${today}`, check: 're_commission_ready', area: 'team', severity: 'low',
        title: `${ready.length} commission${ready.length === 1 ? '' : 's'} ready to pay (${money(ready.reduce((t, c) => t + c.agentAmount, 0))})`,
        summary: 'Sales have settled and the agents’ commission hasn’t been added to payroll or invoiced yet.',
        suggestion: 'Open Agents and tap “Add to this week’s payroll” (employees) or “Mark as invoiced” (contractors).', estimatedSaving: null, metrics: { count: ready.length },
      }));
    }
    const until = addDays(today, 30);
    const ending = d.rentals.filter((r) => !r.vacant && r.leaseEnd && r.leaseEnd >= today && r.leaseEnd <= until);
    if (ending.length > 0) {
      out.push(insight({
        key: `re_leases_ending:${today}`, check: 're_leases_ending', area: 'jobs', severity: 'low',
        title: `${ending.length} lease${ending.length === 1 ? '' : 's'} ending in the next 30 days`,
        summary: ending.slice(0, 3).map((r) => `${r.address} (${formatDate(r.leaseEnd!)})`).join('; '),
        suggestion: 'Ask the landlords about renewing and the tenants whether they’re staying.', estimatedSaving: null, metrics: { count: ending.length },
      }));
    }
  }

  // --- The business overview: fees, settlements, contracts, appraisals, listings, spending ---
  const monthStart = startOfMonth(today);
  const dayOfMonth = Number(today.slice(8, 10));
  // Fees this month so far vs the same days last month (once the month is a third through).
  if (dayOfMonth >= 10) {
    const lastStart = addMonths(monthStart, -1);
    const nowFees = feesFor(d, { start: monthStart, end: addDays(today, 1) });
    const beforeFees = feesFor(d, { start: lastStart, end: addDays(lastStart, dayOfMonth) });
    const nowIncome = d.mode === 'agency' ? nowFees.business_share : nowFees.fees;
    const beforeIncome = d.mode === 'agency' ? beforeFees.business_share : beforeFees.fees;
    const change = pctChange(nowIncome, beforeIncome);
    if (beforeIncome >= 2_000 && change !== null && change <= -30) {
      out.push(insight({
        key: `re_fees_down:${monthStart}`, check: 're_fees_down', area: 'finance', severity: change <= -60 ? 'high' : 'medium',
        title: `${d.mode === 'agency' ? 'Agency commission' : 'Fees'} are down ${Math.abs(change)}% on last month`,
        summary: `${money(nowIncome)} so far this month, compared with ${money(beforeIncome)} by the same day last month.`,
        suggestion: 'Check the listings that are close to selling, and follow up hot leads and recent appraisals.', estimatedSaving: null,
        metrics: { now: nowIncome, before: beforeIncome, change_percent: change },
      }));
    }
  }
  // Settlements in the next 7 days: fees (and agents' commission) coming.
  const week = addDays(today, 7);
  const settling = d.listings.filter((l) => l.stage === 'settled' && l.settlementDate && l.settlementDate >= today && l.settlementDate <= week);
  if (settling.length > 0) {
    const fees = round(settling.reduce((t, l) => t + (l.feeAmount ?? 0), 0));
    out.push(insight({
      key: `re_settling_soon:${today}`, check: 're_settling_soon', area: 'finance', severity: 'low',
      title: `${settling.length} sale${settling.length === 1 ? '' : 's'} settle${settling.length === 1 ? 's' : ''} this week (${money(fees)} in fees)`,
      summary: settling.slice(0, 3).map((l) => `${l.address} (${formatDate(l.settlementDate!)})`).join('; '),
      suggestion: d.mode === 'agency' ? 'The agents’ commission becomes payable on settlement: approve it on the Payroll page.' : 'Check the settlement dates with the conveyancers.',
      estimatedSaving: null, metrics: { count: settling.length, fees },
    }));
  }
  // Under contract with the finance date passed.
  const financeDue = d.listings.filter((l) => l.stage === 'settling' && l.financeDate && l.financeDate < today);
  if (financeDue.length > 0) {
    out.push(insight({
      key: `re_finance_due:${today}`, check: 're_finance_due', area: 'jobs', severity: 'medium',
      title: `${financeDue.length} contract${financeDue.length === 1 ? '' : 's'} past the finance date`,
      summary: financeDue.slice(0, 3).map((l) => `${l.address} (finance due ${formatDate(l.financeDate!)})`).join('; '),
      suggestion: 'Check finance has been approved, then mark the property Sold with the sale price and settlement date.',
      estimatedSaving: null, metrics: { count: financeDue.length },
    }));
  }
  // Appraisals over 30 days old that haven't been listed.
  const staleAppraisals = d.listings.filter((l) => l.stage === 'appraisal' && !!l.createdAt && daysBetween(dateKeyOf(l.createdAt), today) >= 30);
  if (staleAppraisals.length >= 2) {
    out.push(insight({
      key: `re_appraisals:${monthStart}`, check: 're_appraisals', area: 'jobs', severity: 'low',
      title: `${staleAppraisals.length} appraisals haven’t turned into listings`,
      summary: `Including ${staleAppraisals.slice(0, 3).map((l) => l.address).join(', ')}.`,
      suggestion: 'Call these owners back: a follow-up a month after an appraisal often wins the listing.',
      estimatedSaving: null, metrics: { count: staleAppraisals.length },
    }));
  }
  // Listings on the market without photos.
  const noPhotos = d.listings.filter((l) => (l.stage === 'listed' || l.stage === 'for_lease') && (l.photoCount ?? 1) === 0);
  if (noPhotos.length > 0) {
    out.push(insight({
      key: `re_no_photos:${today}`, check: 're_no_photos', area: 'jobs', severity: 'low',
      title: `${noPhotos.length} listing${noPhotos.length === 1 ? ' has' : 's have'} no photos`,
      summary: noPhotos.slice(0, 3).map((l) => l.address).join(', '),
      suggestion: 'Add photos: listings with photos get more enquiries.',
      estimatedSaving: null, metrics: { count: noPhotos.length },
    }));
  }
  // Spending this month vs last month (from the bank and expenses typed in).
  if (s && dayOfMonth >= 10) {
    const lastStart = addMonths(monthStart, -1);
    const spentIn = (r: Range) => round(s.bank.items.filter((i) => i.amount < 0 && inRange(i.date, r) && !/^(transfer|owner|drawings)/i.test(i.category)).reduce((t, i) => t - i.amount, 0));
    const nowSpent = spentIn({ start: monthStart, end: addDays(today, 1) });
    const beforeSpent = spentIn({ start: lastStart, end: addDays(lastStart, dayOfMonth) });
    const change = pctChange(nowSpent, beforeSpent);
    if (beforeSpent >= 500 && change !== null && change >= 40) {
      out.push(insight({
        key: `re_spending_up:${monthStart}`, check: 're_spending_up', area: 'spending', severity: change >= 80 ? 'medium' : 'low',
        title: `Spending is up ${change}% on last month`,
        summary: `${money(nowSpent)} spent so far this month, compared with ${money(beforeSpent)} by the same day last month.`,
        suggestion: 'Look at Money › Expenses by type to see what went up (advertising, car and fuel, photos and signboards...).',
        estimatedSaving: round(nowSpent - beforeSpent), metrics: { now: nowSpent, before: beforeSpent, change_percent: change },
      }));
    }
  }
  return out;
}

export function realEstateHealthCheck(general: Insight[], d: RealEstateData, now = new Date(), s?: BusinessSnapshot): Insight[] {
  return [...general.filter((i) => REAL_ESTATE_CHECKS.has(i.check) && (d.mode === 'agency' || i.area !== 'team')), ...realEstateInsights(d, now, s)];
}
