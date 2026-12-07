// NexGain Real Estate agencies: "this week's payroll", the pay period that the
// owner's next pay run covers (the one today is in, or the next one if it's
// already been approved early), from the business's pay schedule.
import { payRunsStore } from '@/data/pay-runs';
import { paySchedule, schedulePeriods, spanText, toKey, type SchedulePeriod } from '@/data/pay-schedule';
import { payslipsStore } from '@/data/payroll';

export function currentPayPeriod(now = new Date()): SchedulePeriod | null {
  const past = payRunsStore.get().map((r) => ({ periodStart: r.periodStart, periodEnd: r.periodEnd }));
  return schedulePeriods(paySchedule(), now, 1, past)[0] ?? null;
}

export const periodKey = (p: SchedulePeriod) => toKey(p.start);
export const periodText = (p: SchedulePeriod) => spanText(p);

/** Has commission in payroll been paid (its pay run approved)? For agentStats. */
export function commissionApproved(agents: { id: string; employeeId: string | null }[]) {
  return (c: { agentId: string | null; payPeriodStart: string | null }) =>
    periodApproved(agents.find((a) => a.id === c.agentId)?.employeeId ?? null, c.payPeriodStart);
}

/** Has a payslip already been approved for this employee in the pay period that starts on `periodStart`? */
export function periodApproved(employeeId: string | null, periodStart: string | null) {
  if (!employeeId || !periodStart) return false;
  return payslipsStore.get().some((p) => p.employeeId === employeeId && p.periodStart <= periodStart && periodStart <= p.periodEnd);
}
