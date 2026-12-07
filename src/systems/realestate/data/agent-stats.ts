// NexGain Real Estate agencies: one agent's numbers, used by the agent's Home
// (their own) and the owner's Agents page (each agent). Pure functions (tested).
//   Active        For sale + Under offer + Under contract
//   Sold          by the date it sold (the contract date; else when it was marked Sold)
//   Lease         For lease and Leased
//   Commission    Owed: sold but not settled yet ("pending settlement"), or
//                 payable / approved but not paid yet. Paid: paid this
//                 financial year (in a pay run that's been approved, or a paid invoice).
import { dayKey } from './numbers';
import type { Commission, Listing } from './realestate';

const round = (n: number) => Math.round(n * 100) / 100;

/** The day a listing sold: the contract date, else the day it was marked Sold. */
export function soldDay(l: Listing): string | null {
  if (l.stage !== 'settled') return null;
  return l.contractDate ?? (l.settledAt ? dayKey(new Date(l.settledAt)) : l.settlementDate);
}

export const mineOrShared = (l: Listing, agentId: string) => l.agentId === agentId || l.secondAgentId === agentId;

export type CommissionState = 'pending' | 'owed' | 'paid';

/**
 * Where a commission is up to. `approved(c)` says whether a commission that's
 * in payroll has been paid in an approved pay run.
 */
export function commissionState(c: Commission, approved: (c: Commission) => boolean): CommissionState {
  if (c.status === 'pending') return 'pending';
  if (c.status === 'paid' || (c.status === 'in_payroll' && approved(c))) return 'paid';
  return 'owed';
}

export function agentStats(
  data: { listings: Listing[]; commissions: Commission[] },
  agentId: string,
  opts: { today?: Date; fyStart: Date; approved: (c: Commission) => boolean },
) {
  const today = opts.today ?? new Date();
  const monthStart = dayKey(new Date(today.getFullYear(), today.getMonth(), 1));
  const fyStart = dayKey(opts.fyStart);
  const mine = data.listings.filter((l) => mineOrShared(l, agentId));
  const sold = mine.filter((l) => l.stage === 'settled');
  const soldMonth = sold.filter((l) => (soldDay(l) ?? '') >= monthStart);
  const soldYear = sold.filter((l) => (soldDay(l) ?? '') >= fyStart);
  const comms = data.commissions.filter((c) => c.agentId === agentId);
  const pending = comms.filter((c) => commissionState(c, opts.approved) === 'pending');
  const owed = comms.filter((c) => commissionState(c, opts.approved) === 'owed');
  const paidYear = comms.filter((c) => commissionState(c, opts.approved) === 'paid' && (c.payableOn ?? c.createdAt.slice(0, 10)) >= fyStart);
  const sum = (list: Commission[]) => round(list.reduce((t, c) => t + c.agentAmount, 0));
  return {
    active: mine.filter((l) => l.listingType === 'sale' && (l.stage === 'listed' || l.stage === 'under_offer' || l.stage === 'settling')),
    soldMonth,
    soldYear,
    forLease: mine.filter((l) => l.stage === 'for_lease'),
    leased: mine.filter((l) => l.stage === 'leased'),
    /** Sold, waiting for settlement. */
    pending,
    pendingTotal: sum(pending),
    /** Payable or approved, not paid yet. */
    owed,
    owedTotal: sum(owed),
    /** Everything not paid yet (pending + owed). */
    owedAllTotal: round(sum(pending) + sum(owed)),
    paidYear,
    paidYearTotal: sum(paidYear),
  };
}
