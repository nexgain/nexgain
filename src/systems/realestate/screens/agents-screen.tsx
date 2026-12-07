// NexGain Real Estate agencies: the owner's Agents tab.
//   "+ Add agent".
//   Commission, per sale (address, sale price, agency fee, the agent's split
//   and what the agency keeps):
//     Payable now          settled: employees "Add to this week's payroll"
//                          (or approve them on the Payroll page); ABN
//                          contractors "Mark as invoiced", then "Mark as paid".
//     Owed – pending settlement   sold, payable on the settlement date.
//     Being paid           in a pay run not approved yet, or invoiced.
//   The agents: pay type, active listings, sold this month / year, leased and
//   commission owed / paid. Tap one for their profile.
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Badge, Button, EmptyState, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { usePayRuns } from '@/data/pay-runs';
import { formatMoney, usePayslipRecords } from '@/data/payroll';
import { router } from '@/lib/nav';

import { ReIcons, reStyles as s } from '../components/re-ui';
import { commissionLabel } from '../data/agent-pay';
import { agentStats } from '../data/agent-stats';
import { financialYearRange, fromDayKey, monthRange, settledDay } from '../data/numbers';
import { commissionApproved, currentPayPeriod, periodApproved, periodKey, periodText } from '../data/pay-period';
import { useEmployees } from '@/data/employees';
import { toDateKey, useShifts } from '@/data/shifts';

import { PAY_TYPE_LABEL, setCommissionStatus, useRealEstate, type Agent, type Commission, type RealEstateState } from '../data/realestate';
import { shiftsOf, shiftTimes } from './shift-screens';
import { dealText } from './agent-screens';

export { dealText };

const niceDay = (k: string | null) => (k ? fromDayKey(k).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }) : '');

/** An agent's commission on sales that settled this month (all kinds). */
export function earnedThisMonth(re: Pick<RealEstateState, 'listings' | 'commissions'>, agentId: string, today = new Date()) {
  const { start, end } = monthRange(today);
  const mine = re.commissions.filter((c) => {
    if (c.agentId !== agentId || c.status === 'pending') return false;
    const l = re.listings.find((x) => x.id === c.listingId);
    const day = c.payableOn ?? (l ? settledDay(l) : c.createdAt.slice(0, 10));
    return !!day && day >= start && day < end;
  });
  return { sales: mine.filter((c) => c.kind === 'sale').length, earned: Math.round(mine.reduce((t, c) => t + c.agentAmount, 0) * 100) / 100 };
}

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';

/** Approves payable commission into the current pay run (employees on payroll). */
export async function approveForPayroll(c: Commission) {
  const period = currentPayPeriod();
  if (!period) return 'There’s no pay period set up yet (Payroll › pay schedule).';
  return setCommissionStatus(c, 'in_payroll', periodKey(period));
}

export function AgentsScreen() {
  const re = useRealEstate();
  usePayRuns();
  usePayslipRecords();
  const approved = commissionApproved(re.agents);
  const ready = re.commissions.filter((c) => c.status === 'ready');
  const pending = re.commissions.filter((c) => c.status === 'pending');
  const beingPaid = re.commissions.filter((c) => c.status === 'invoiced' || (c.status === 'in_payroll' && !approved(c))).slice(0, 20);
  // Group A (list and sell) and Group B (staff: shifts, no listings).
  const active = re.agents.filter((a) => a.active && a.workerGroup === 'agent');
  const staff = re.agents.filter((a) => a.active && a.workerGroup === 'staff');
  const inactive = re.agents.filter((a) => !a.active);
  const needsThreshold = re.agents.some((a) => a.active && a.payType === 'commission') && !re.settings.coMinAnnual;

  return (
    <OwnerScreen>
      <PageHeader
        title="Agents"
        subtitle="Your agents and employees, their commission and pay"
        right={
          <Pressable onPress={() => router.push({ pathname: '/realestate/agent-edit/[id]', params: { id: 'new' } } as never)} accessibilityRole="button" style={({ pressed }) => [s.addButton, pressed && s.pressed]}>
            <Text style={s.addText}>+ Add agent</Text>
          </Pressable>
        }
      />

      {needsThreshold ? (
        <Pressable onPress={() => router.push('/realestate/settings' as never)} accessibilityRole="button" style={[s.card, styles.warnCard]}>
          <Text style={[s.body, s.warn]}>You have a commission-only employee. Set the award’s minimum earnings test amount in Real estate settings so NexGain can warn you if they fall below it.</Text>
        </Pressable>
      ) : null}

      <Text style={s.section}>Agents ({active.length})</Text>
      <Text style={s.small}>They list and sell their own properties.</Text>
      {active.length === 0 ? (
        <EmptyState icon={ReIcons.person} message="No agents yet. Tap “+ Add agent”, or give your team the invite code (More): they choose how they work with you when they sign up." />
      ) : (
        <View style={s.listCard}>
          {active.map((a, i) => (
            <AgentRow key={a.id} agent={a} first={i === 0} />
          ))}
        </View>
      )}

      <Text style={s.section}>Employees ({staff.length})</Text>
      <Text style={s.small}>Staff who work for the agency without their own listings. Give them shifts; they see them on My Schedule.</Text>
      {staff.length === 0 ? (
        <Text style={s.muted}>No staff yet. Salary-only, casual and trainee staff show here.</Text>
      ) : (
        <View style={s.listCard}>
          {staff.map((a, i) => (
            <StaffRow key={a.id} agent={a} first={i === 0} />
          ))}
        </View>
      )}

      {ready.length > 0 ? <Text style={s.section}>Payable now ({ready.length})</Text> : null}
      {ready.map((c) => (
        <CommissionCard key={c.id} commission={c} />
      ))}

      {pending.length > 0 ? <Text style={s.section}>Owed – pending settlement ({pending.length})</Text> : null}
      {pending.map((c) => (
        <CommissionCard key={c.id} commission={c} />
      ))}

      {beingPaid.length > 0 ? <Text style={s.section}>Being paid</Text> : null}
      {beingPaid.map((c) => (
        <CommissionCard key={c.id} commission={c} />
      ))}

      {inactive.length > 0 ? (
        <>
          <Text style={s.muted}>No longer with you</Text>
          <View style={s.listCard}>
            {inactive.map((a, i) => (
              <AgentRow key={a.id} agent={a} first={i === 0} />
            ))}
          </View>
        </>
      ) : null}
    </OwnerScreen>
  );
}

function AgentRow({ agent: a, first }: { agent: Agent; first: boolean }) {
  const re = useRealEstate();
  const business = useBusiness();
  const fy = financialYearRange(new Date(), business?.financialYearStartMonth ?? 7);
  const st = agentStats(re, a.id, { fyStart: fy.startDate, approved: commissionApproved(re.agents) });
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/realestate/agent/[id]', params: { id: a.id } } as never)}
      accessibilityRole="button"
      style={({ pressed }) => [styles.agentRow, !first && s.divider, pressed && s.pressed]}>
      <View style={s.circle}>
        <Text style={styles.initials}>{initials(a.name)}</Text>
      </View>
      <View style={s.flex}>
        <View style={s.row}>
          <Text style={[s.title, s.flex]}>{a.name}</Text>
          {a.needsReview ? <Badge label="Check pay" tone="warning" /> : null}
        </View>
        <Text style={s.small}>{[a.role, dealText(a)].filter(Boolean).join(' · ')}</Text>
        <Text style={s.small}>
          {st.active.length} active · {st.soldMonth.length} sold this month · {st.soldYear.length} this year · {st.leased.length} leased
        </Text>
        <Text style={s.small}>
          Owed {formatMoney(st.owedAllTotal, { cents: false })} · paid this year {formatMoney(st.paidYearTotal, { cents: false })}
        </Text>
      </View>
    </Pressable>
  );
}

/** A staff member (Group B): name, email, how they're paid, date joined, and Assign shift. */
function StaffRow({ agent: a, first }: { agent: Agent; first: boolean }) {
  const employees = useEmployees();
  const shifts = useShifts();
  const person = employees.find((e) => e.id === a.employeeId);
  const today = toDateKey(new Date());
  const next = a.employeeId ? shiftsOf(shifts, a.employeeId, today).upcoming[0] : undefined;
  const joined = person?.startDate ?? null;
  return (
    <View style={[styles.agentRow, !first && s.divider]}>
      <Pressable onPress={() => router.push({ pathname: '/realestate/agent/[id]', params: { id: a.id } } as never)} accessibilityRole="button" style={[s.row, s.flex]}>
        <View style={s.circle}>
          <Text style={styles.initials}>{initials(a.name)}</Text>
        </View>
        <View style={s.flex}>
          <View style={s.row}>
            <Text style={[s.title, s.flex]}>{a.name}</Text>
            {a.needsReview ? <Badge label="Check pay" tone="warning" /> : null}
          </View>
          <Text style={s.small}>{[person?.email || a.email, PAY_TYPE_LABEL[a.payType]].filter(Boolean).join(' · ')}</Text>
          <Text style={s.small}>
            {joined ? `Joined ${fromDayKey(joined).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })}` : 'Joined date not set'}
            {next ? ` · next shift ${next.date === today ? 'today' : niceDay(next.date)} ${shiftTimes(next)}` : ' · no shifts booked'}
          </Text>
        </View>
      </Pressable>
      {a.employeeId ? (
        <Pressable
          onPress={() => router.push({ pathname: '/realestate/staff-shifts/[id]', params: { id: a.employeeId! } } as never)}
          accessibilityRole="button"
          accessibilityLabel={`Assign a shift to ${a.name}`}
          style={({ pressed }) => [styles.shiftButton, pressed && s.pressed]}>
          <Text style={styles.shiftText}>Assign shift</Text>
        </Pressable>
      ) : (
        <Text style={s.small}>Not linked</Text>
      )}
    </View>
  );
}

/** One commission (a sale's split or a bonus) and what to do with it. */
export function CommissionCard({ commission: c }: { commission: Commission }) {
  const re = useRealEstate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listing = re.listings.find((l) => l.id === c.listingId);
  const rental = re.rentals.find((r) => r.id === c.rentalId);
  const agent = re.agents.find((a) => a.id === c.agentId) ?? null;
  const name = agent?.name ?? 'Agent';
  const contractor = agent?.payType === 'contractor';
  const period = currentPayPeriod();
  const approved = c.status === 'in_payroll' && periodApproved(agent?.employeeId ?? null, c.payPeriodStart);
  const title = commissionLabel(c, () => listing?.address || rental?.address || 'Sale').replace(/^Commission – /, '');

  async function run(fn: () => Promise<string | null>) {
    setBusy(true);
    setError(null);
    const e = await fn();
    setBusy(false);
    if (e) setError(e);
  }

  return (
    <View style={s.card}>
      <View style={s.row}>
        <View style={s.flex}>
          <Text style={s.title}>{title}</Text>
          <Text style={s.small}>
            {[name, c.kind === 'sale' && listing?.settlementDate ? `settles ${niceDay(listing.settlementDate)}` : null].filter(Boolean).join(' · ')}
          </Text>
        </View>
        {c.status === 'pending' ? (
          <Badge label="Pending settlement" tone="neutral" />
        ) : c.status === 'in_payroll' ? (
          <Badge label={approved ? 'Paid in payroll' : 'In payroll'} tone={approved ? 'success' : 'info'} />
        ) : c.status === 'invoiced' ? (
          <Badge label="Invoiced" tone="warning" />
        ) : c.status === 'paid' ? (
          <Badge label="Paid" tone="success" />
        ) : (
          <Badge label="Payable" tone="success" />
        )}
      </View>
      {c.kind === 'sale' ? (
        <>
          <Line label="Sale price" value={formatMoney(c.salePrice, { cents: false })} />
          <Line label="Agency fee (incl. GST)" value={formatMoney(c.feeAmount)} />
          <Line label={`${name}’s ${c.agentRole === 'selling' ? 'share as selling agent' : `split (${c.splitPercent}%)`}`} value={formatMoney(c.agentAmount)} strong />
          {c.agentRole === 'listing' ? <Line label="Agency keeps" value={formatMoney(c.agencyAmount)} /> : null}
        </>
      ) : (
        <Line label="Bonus" value={formatMoney(c.agentAmount)} strong />
      )}

      {c.status === 'pending' ? (
        <Text style={s.small}>Owed – payable on settlement{c.payableOn ? ` (${niceDay(c.payableOn)})` : ''}. NexGain moves it to “Payable now” that morning.</Text>
      ) : c.status === 'ready' && !agent ? (
        <Text style={s.warn}>No agent on this sale. Choose the agent on the listing.</Text>
      ) : c.status === 'ready' && contractor ? (
        <>
          <Text style={s.small}>{name} is an ABN contractor: not on payroll or super. They invoice you for {formatMoney(c.agentAmount)} (their invoice can fill it in).</Text>
          <Button label={busy ? 'Saving…' : 'Mark as invoiced'} onPress={() => run(() => setCommissionStatus(c, 'invoiced'))} disabled={busy} />
        </>
      ) : c.status === 'ready' && agent && !agent.employeeId ? (
        <>
          <Text style={s.warn}>{name} isn’t linked to a staff member yet, so they can’t be paid through payroll.</Text>
          <Button label="Link to a staff member" variant="secondary" onPress={() => router.push({ pathname: '/realestate/agent-edit/[id]', params: { id: agent.id } } as never)} />
        </>
      ) : c.status === 'ready' ? (
        <>
          <Text style={s.small}>Paid in the next pay run{period ? ` (${periodText(period)})` : ''}, with tax and super worked out.</Text>
          <Button label={busy ? 'Saving…' : 'Add to this week’s payroll'} onPress={() => run(() => approveForPayroll(c))} disabled={busy || !period} />
        </>
      ) : c.status === 'in_payroll' ? (
        <>
          <Text style={s.small}>{approved ? 'Paid through payroll.' : `In the pay run for the week of ${niceDay(c.payPeriodStart)}.`}</Text>
          {!approved ? <Button label="Take out of payroll" variant="secondary" onPress={() => run(() => setCommissionStatus(c, 'ready'))} disabled={busy} /> : null}
        </>
      ) : c.status === 'invoiced' ? (
        <View style={styles.pair}>
          <View style={s.flex}>
            <Button label={busy ? 'Saving…' : 'Mark as paid'} onPress={() => run(() => setCommissionStatus(c, 'paid'))} disabled={busy} />
          </View>
          <View style={s.flex}>
            <Button label="Undo" variant="secondary" onPress={() => run(() => setCommissionStatus(c, 'ready'))} disabled={busy} />
          </View>
        </View>
      ) : null}
      {error ? <Text style={s.danger}>{error}</Text> : null}
    </View>
  );
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={s.row}>
      <Text style={[s.body, s.flex]}>{label}</Text>
      <Text style={strong ? styles.strong : s.body}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  agentRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4, paddingVertical: Spacing.three - 4, minHeight: 60 },
  initials: { color: C.accent, fontSize: 15, fontWeight: '800' },
  strong: { color: C.text, fontSize: 15, fontWeight: '800' },
  pair: { flexDirection: 'row', gap: Spacing.two },
  warnCard: { borderColor: C.warning, backgroundColor: C.warningSoft },
  shiftButton: { minHeight: 38, paddingHorizontal: Spacing.three - 4, borderRadius: 19, borderWidth: 1, borderColor: C.accent, backgroundColor: C.accentSoft, justifyContent: 'center' },
  shiftText: { color: C.accent, fontSize: 13, fontWeight: '700' },
});
