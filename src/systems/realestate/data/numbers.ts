// NexGain Real Estate: the numbers on the screens (pure functions, tested in
// src/systems/realestate/__tests__/realestate.test.ts).
//   - The agency fee: sale price x fee % (GST included; GST = fee / 11 when
//     GST-registered). Worked out by the database too, the same way.
//   - Commission: the agent's split of the fee; the agency keeps the rest.
//     e.g. $1,120,000 x 2.2% = $24,640; 40% = $9,856; agency keeps $14,784.
//   - Leads due a follow-up, rent arrears, the day's schedule, simple insights.
import type { Agent, Commission, Lead, Listing, ReEvent, Rental, Stage } from './realestate';

const round = (x: number) => Math.round(x * 100) / 100;
export const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const fromDayKey = (k: string) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};

// ---------------------------------------------------------------------------
// Fees and commission
// ---------------------------------------------------------------------------

/** The fee on a sale (GST included). */
export function feeFor(salePrice: number, feePercent: number) {
  return round((salePrice * feePercent) / 100);
}

/** The GST inside a GST-inclusive fee (0 when not GST-registered). */
export function gstInFee(fee: number, gstRegistered: boolean) {
  return gstRegistered ? round(fee / 11) : 0;
}

/** The agent's split and what the agency keeps. */
export function splitFee(fee: number, splitPercent: number) {
  const agent = round((fee * splitPercent) / 100);
  return { agent, agency: round(fee - agent) };
}

/** The settlement day of a settled listing ("YYYY-MM-DD"). */
export function settledDay(l: Listing) {
  return l.settlementDate ?? (l.settledAt ? dayKey(new Date(l.settledAt)) : null);
}

/** Settled sales between two days ([start, end) "YYYY-MM-DD"). */
export function settledIn(listings: Listing[], start: string, end: string) {
  return listings.filter((l) => {
    if (l.stage !== 'settled' || l.feeAmount == null) return false;
    const day = settledDay(l);
    return !!day && day >= start && day < end;
  });
}

/** Fees earned in a period: the whole fee (solo agents keep 100%). */
export function feesIn(listings: Listing[], start: string, end: string) {
  const sales = settledIn(listings, start, end);
  return { total: round(sales.reduce((t, l) => t + (l.feeAmount ?? 0), 0)), sales: sales.length };
}

/**
 * Agencies: the agency's share of each settled sale in a period (the fee less
 * the agent's split; the whole fee when no agent was on it).
 */
export function agencyShareIn(listings: Listing[], commissions: Commission[], start: string, end: string) {
  const sales = settledIn(listings, start, end);
  // The agents' commission on each sale (the listing agent and any second agent); the agency keeps the rest.
  const agentsShare = (id: string) => commissions.filter((c) => c.listingId === id && c.kind === 'sale').reduce((t, c) => t + c.agentAmount, 0);
  return {
    total: round(sales.reduce((t, l) => t + (l.feeAmount ?? 0) - agentsShare(l.id), 0)),
    fees: round(sales.reduce((t, l) => t + (l.feeAmount ?? 0), 0)),
    sales: sales.length,
  };
}

/** The month and the financial year (1 July to 30 June) a day is in. */
export function monthRange(today: Date) {
  const start = new Date(today.getFullYear(), today.getMonth(), 1);
  const end = new Date(today.getFullYear(), today.getMonth() + 1, 1);
  return { start: dayKey(start), end: dayKey(end) };
}
export function financialYearRange(today: Date, startMonth = 7) {
  const m0 = startMonth - 1;
  const y = today.getMonth() >= m0 ? today.getFullYear() : today.getFullYear() - 1;
  return { start: dayKey(new Date(y, m0, 1)), end: dayKey(new Date(y + 1, m0, 1)), startDate: new Date(y, m0, 1), endDate: new Date(y + 1, m0, 1) };
}

// ---------------------------------------------------------------------------
// Listings
// ---------------------------------------------------------------------------

export const ACTIVE_STAGES: Stage[] = ['appraisal', 'listed', 'under_offer', 'settling'];
/** Live and on the market: approved by the owner, and for sale, under offer or under contract. */
export const isActive = (l: Listing) => l.approvalStatus !== 'pending' && l.approvalStatus !== 'changes_needed' && (l.stage === 'listed' || l.stage === 'under_offer' || l.stage === 'settling');

/** "$1,450,000" -> "$1.45m"; "$720,000" -> "$720,000". */
export function shortMoney(x: number) {
  if (x >= 1_000_000) return `$${(Math.round(x / 10_000) / 100).toString()}m`;
  return `$${Math.round(x).toLocaleString('en-AU')}`;
}

/** How the price shows on a card. */
export function priceLine(l: Listing) {
  if (l.listingType === 'lease') {
    if (l.weeklyRent) return `$${Math.round(l.weeklyRent).toLocaleString('en-AU')} per week`;
    return l.priceText || 'Rent to come';
  }
  if (l.stage === 'settled' || ((l.stage === 'settling' || l.stage === 'under_offer') && l.salePrice)) {
    return l.salePrice ? `Sold ${shortMoney(l.salePrice)}` : l.priceText || 'Sold';
  }
  if (l.priceText) return l.priceText;
  if (l.priceLow && l.priceHigh) return `${shortMoney(l.priceLow)} – ${shortMoney(l.priceHigh)}`;
  if (l.priceLow) return `From ${shortMoney(l.priceLow)}`;
  return l.stage === 'appraisal' ? 'Appraisal' : 'Price to come';
}

const shortDate = (k: string) => fromDayKey(k).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });

/** The short note on a card: the owner's own note, else what matters at this stage. */
export function noteLine(l: Listing) {
  if (l.note.trim()) return l.note.trim();
  if (l.stage === 'listed') return `${l.enquiries} enquir${l.enquiries === 1 ? 'y' : 'ies'}`;
  if (l.stage === 'under_offer') return l.financeDate ? `Finance due ${shortDate(l.financeDate)}` : `${l.offers} offer${l.offers === 1 ? '' : 's'}`;
  if (l.stage === 'settling') return l.settlementDate ? `Settles ${shortDate(l.settlementDate)}` : 'Settlement date to come';
  if (l.stage === 'settled') return l.settlementDate ? `Settles ${shortDate(l.settlementDate)}` : l.feeAmount != null ? `Fee ${shortMoney(l.feeAmount)}` : 'Sold';
  if (l.stage === 'leased') return l.leaseEnd ? `Lease ends ${shortDate(l.leaseEnd)}` : 'Leased';
  return '';
}

export function bedsLine(l: Listing) {
  const parts = [l.beds != null ? `${l.beds} bed` : null, l.baths != null ? `${l.baths} bath` : null, l.cars != null ? `${l.cars} car` : null].filter(Boolean);
  return parts.join(' · ');
}

/** Search + stage filter + (agencies) agent filter. */
export function filterListings(listings: Listing[], q: string, stage: Stage | 'all' | 'active', agentId: string | 'all' = 'all', agents: Agent[] = []) {
  const text = q.trim().toLowerCase();
  return listings
    .filter((l) => (stage === 'all' ? l.stage !== 'withdrawn' : stage === 'active' ? isActive(l) : l.stage === stage))
    .filter((l) => agentId === 'all' || l.agentId === agentId)
    .filter((l) => {
      if (!text) return true;
      const agent = agents.find((a) => a.id === l.agentId)?.name ?? '';
      return [l.address, l.suburb, l.vendorName, agent].some((v) => v.toLowerCase().includes(text));
    });
}

// ---------------------------------------------------------------------------
// Leads, schedule, rentals
// ---------------------------------------------------------------------------

/** Leads to call: still open and due today or earlier. */
export function leadsToCall(leads: Lead[], today: string) {
  return leads
    .filter((l) => l.status !== 'won' && l.status !== 'lost' && !!l.nextFollowUp && l.nextFollowUp <= today)
    .sort((a, b) => (a.nextFollowUp ?? '').localeCompare(b.nextFollowUp ?? ''));
}

/** The day's appointments, earliest first. */
export function eventsOn(events: ReEvent[], day: string) {
  return events.filter((e) => dayKey(new Date(e.startsAt)) === day).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

/** Rent arrears: paid up to before today = behind. Whole weeks behind x weekly rent (at least one week once behind). */
export function rentStatus(r: Rental, today: string) {
  if (r.vacant) return { state: 'vacant' as const, daysBehind: 0, owing: 0 };
  if (!r.paidTo || r.paidTo >= today) return { state: 'paid' as const, daysBehind: 0, owing: 0 };
  const days = Math.round((fromDayKey(today).getTime() - fromDayKey(r.paidTo).getTime()) / 86_400_000);
  const weeks = Math.max(1, Math.ceil(days / 7));
  return { state: 'arrears' as const, daysBehind: days, owing: round(weeks * r.weeklyRent) };
}

/** Leases ending within `days` days. */
export function leasesEnding(rentals: Rental[], today: string, days = 60) {
  const until = dayKey(new Date(fromDayKey(today).getTime() + days * 86_400_000));
  return rentals.filter((r) => !r.vacant && r.leaseEnd && r.leaseEnd >= today && r.leaseEnd <= until).sort((a, b) => (a.leaseEnd ?? '').localeCompare(b.leaseEnd ?? ''));
}

// ---------------------------------------------------------------------------
// Insights for the Home screen (no AI call: worked out from the data)
// ---------------------------------------------------------------------------

export type HomeInsight = { id: string; text: string };

export function homeInsights(opts: {
  listings: Listing[];
  leads: Lead[];
  rentals?: Rental[];
  today: string;
  gstToSetAside: number | null;
  quarterEnd: string | null;
}): HomeInsight[] {
  const out: HomeInsight[] = [];
  const listedFor = (l: Listing) => (l.listedOn ? Math.round((fromDayKey(opts.today).getTime() - fromDayKey(l.listedOn).getTime()) / 86_400_000) : null);
  for (const l of opts.listings.filter((x) => x.stage === 'listed' && x.enquiries >= 15 && x.offers === 0)) {
    const days = listedFor(l);
    out.push({
      id: `price-${l.id}`,
      text: `${l.address} has had ${l.enquiries} enquiries but no offers${days !== null && days >= 7 ? ` in ${Math.round(days / 7)} week${Math.round(days / 7) === 1 ? '' : 's'}` : ''}. Suggest a price review with the vendor.`,
    });
  }
  if (opts.gstToSetAside !== null && opts.gstToSetAside > 0) {
    out.push({ id: 'gst', text: `Put $${Math.round(opts.gstToSetAside).toLocaleString('en-AU')} aside for GST.${opts.quarterEnd ? ` Your quarter ends ${opts.quarterEnd}.` : ''}` });
  }
  const ending = leasesEnding(opts.rentals ?? [], opts.today, 45);
  if (ending.length > 0) out.push({ id: 'leases', text: `${ending.length} lease${ending.length === 1 ? ' ends' : 's end'} in the next 6 weeks. Send renewal offers to the tenants now.` });
  const due = leadsToCall(opts.leads, opts.today);
  const late = due.filter((l) => (l.nextFollowUp ?? '') < opts.today);
  if (late.length > 0) out.push({ id: 'leads', text: `${late.length} lead${late.length === 1 ? ' is' : 's are'} overdue for a follow-up call.` });
  return out.slice(0, 4);
}
