// NexGain Real Estate agencies ONLY: an agent employee's pay for a pay period,
// for payroll (src/data/payroll.ts), the same way NexGain Bookings feeds in
// commission (src/systems/bookings/data/commission-pay.ts).
//
//   a) Salary / wage + commission (pay type 'retainer'): the weekly base x weeks
//      ("Retainer"), plus the commission the owner approved for this pay run.
//      "On top": both are paid. "Draw": the retainer is an advance against
//      commission, so only commission above the retainer is paid on top
//      (worked out per pay run).
//   b) Salary / wage only ('wage'): their usual pay (hourly, salary, overtime,
//      weekend rates, leave: unchanged), plus any property manager bonuses approved.
//   c) Commission-only employee ('commission'): only the commission approved
//      for this pay run (no hourly wage).
//   d) ABN contractor ('contractor'): never here: they invoice.
// Commission is approved on the Payroll page ("Commission due this pay run")
// or the Agents page once it's payable (on settlement). It counts towards super
// (ordinary time earnings) and goes through tax, STP and the bank file like any pay.
import type { ExtraLine } from '@/data/leave/rules';

import { realEstateStore, type Agent, type Commission, type Listing } from './realestate';

const round = (n: number) => Math.round(n * 100) / 100;
const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Pay types that are paid through payroll (everyone except ABN contractors). */
export const ON_PAYROLL = ['commission', 'retainer', 'salary_commission', 'wage', 'casual', 'trainee'] as const;
/** These are paid their retainer / salary and commission here, not an hourly wage as well. Staff keep their usual pay. */
const REPLACES_WAGE = ['commission', 'retainer', 'salary_commission'];

/** The agent record linked to this employee, if they're an agent paid through payroll. */
export function payrollAgentOf(employeeId: string, agents: Agent[] = realEstateStore.get().agents): Agent | null {
  return agents.find((a) => a.employeeId === employeeId && a.active && (ON_PAYROLL as readonly string[]).includes(a.payType)) ?? null;
}

/**
 * Agencies: is this staff member paid by invoice, not payroll? True for agents
 * set up as commission-only ABN contractors (even if their staff profile isn't
 * marked "Contractor"), so they never appear in payroll or super.
 */
export function paidByInvoice(employeeId: string): boolean {
  const st = realEstateStore.get();
  if (st.settings.mode !== 'agency') return false;
  return st.agents.some((a) => a.employeeId === employeeId && a.active && a.payType === 'contractor');
}

/** Commission (and bonuses) approved into the pay period [start, end) for this agent. */
export function commissionsInPeriod(agentId: string, period: { start: Date; end: Date }, commissions: Commission[]) {
  const from = key(period.start);
  const until = key(period.end); // exclusive
  return commissions.filter((c) => c.agentId === agentId && c.status === 'in_payroll' && c.payPeriodStart != null && c.payPeriodStart >= from && c.payPeriodStart < until);
}

/** The words for one commission line, e.g. "Commission – 12 Smith St". */
export function commissionLabel(c: Commission, addressOf: (c: Commission) => string) {
  if (c.kind === 'lease_bonus') return `New lease bonus – ${addressOf(c)}`;
  if (c.kind === 'management_bonus') return `New management bonus – ${addressOf(c)}`;
  return `Commission – ${addressOf(c)}${c.agentRole === 'selling' ? ' (selling agent)' : ''}`;
}

/** Pure maths (tested): an agent's retainer and commission for a pay period. */
export function agentPay(
  agent: Agent,
  period: { start: Date; end: Date },
  weeks: number,
  commissions: Commission[],
  addressOf: (c: Commission) => string = () => 'Sale',
) {
  const lines: ExtraLine[] = [];
  // Retainer: a weekly base. Salary + commission: their yearly salary, paid each week.
  const retainer =
    agent.payType === 'retainer' ? round(agent.retainerWeekly * weeks) : agent.payType === 'salary_commission' ? round((agent.baseSalaryAnnual / 52) * weeks) : 0;
  if (retainer > 0) {
    const what = agent.payType === 'salary_commission' ? 'Salary' : 'Retainer';
    lines.push({ kind: 'retainer', label: `${what} (${weeks === 1 ? '1 week' : `${weeks} weeks`})`, hours: 0, percent: null, amount: retainer });
  }
  const items = commissionsInPeriod(agent.id, period, commissions);
  for (const c of items) {
    lines.push({ kind: 'commission', label: commissionLabel(c, addressOf), hours: 0, percent: c.kind === 'sale' ? c.splitPercent : null, amount: round(c.agentAmount) });
  }
  const commission = round(items.reduce((t, c) => t + c.agentAmount, 0));
  // A draw: the retainer is an advance against commission, so it comes off the commission (never below $0).
  const offset = agent.payType === 'retainer' && agent.retainerMode === 'draw' ? Math.min(retainer, commission) : 0;
  if (offset > 0) lines.push({ kind: 'retainer', label: 'Less retainer drawn against commission', hours: 0, percent: null, amount: -offset });
  return {
    retainer,
    commission,
    offset,
    sales: items.filter((c) => c.kind === 'sale').length,
    total: round(retainer + commission - offset),
    lines,
    /** Agents on commission, a retainer or salary + commission aren't paid an hourly wage as well; staff keep their usual pay. */
    replacesWage: REPLACES_WAGE.includes(agent.payType),
  };
}

/** For payroll: null when this employee isn't a real estate agent paid through payroll. */
export function agentPayForEmployee(employeeId: string, period: { start: Date; end: Date }, weeks: number) {
  const st = realEstateStore.get();
  if (st.settings.mode !== 'agency') return null;
  const agent = payrollAgentOf(employeeId, st.agents);
  if (!agent) return null;
  const address = (c: Commission) =>
    (c.listingId ? st.listings.find((l) => l.id === c.listingId)?.address : st.rentals.find((r) => r.id === c.rentalId)?.address) || 'Sale';
  const pay = agentPay(agent, period, weeks, st.commissions, address);
  // Wage-only staff with nothing extra this pay run: payroll exactly as usual.
  if (!pay.replacesWage && pay.lines.length === 0) return null;
  return pay;
}

// ---------------------------------------------------------------------------
// Commission-only employees: the award's minimum earnings test
// ---------------------------------------------------------------------------

/**
 * Commission earned this financial year (payable or paid), and that rate over a
 * full year. "below" when the full-year rate is under the owner's threshold
 * (More › Real estate settings). null when no threshold is set.
 */
export function minimumEarningsCheck(agent: Agent, commissions: Commission[], fyStart: Date, threshold: number | null | undefined, today = new Date()) {
  if (agent.payType !== 'commission' || !threshold) return null;
  const from = key(fyStart);
  const earned = round(
    commissions
      .filter((c) => c.agentId === agent.id && c.status !== 'pending' && (c.payableOn ?? c.createdAt.slice(0, 10)) >= from)
      .reduce((t, c) => t + c.agentAmount, 0),
  );
  const days = Math.max(30, Math.round((today.getTime() - fyStart.getTime()) / 86_400_000));
  const yearRate = round((earned / days) * 365);
  return { earned, yearRate, threshold, below: yearRate < threshold };
}

/** Listings that count for an agent: theirs, or ones they're the second (selling) agent on. */
export const isAgentsListing = (l: Listing, agentId: string) => l.agentId === agentId || l.secondAgentId === agentId;

/**
 * Australia's national minimum wage per hour, for the "under the minimum"
 * warning (the same figure NexGain Bookings uses). TODO: update each 1 July.
 */
export { MINIMUM_HOURLY_WAGE_AUD } from '@/systems/bookings/data/commission-pay';
