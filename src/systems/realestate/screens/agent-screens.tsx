// NexGain Real Estate agencies (owner side): one agent.
//   AgentDetailScreen  their numbers (active listings, sold this month / year,
//                      leased, commission owed / paid), pay type, alerts, their
//                      listings and their schedule (read-only).  /realestate/agent/<id>
//   AgentEditScreen    add or edit an agent and how they're paid.  /realestate/agent-edit/new or /<id>
//
// Pay types (Australian real estate):
//   a) Salary / wage + commission: payroll; commission on top of the retainer or a draw.
//   b) Salary / wage only (property managers, admin): payroll, the usual rules.
//   c) Commission-only employee: payroll, super and leave; the owner confirms the
//      award checklist (licence, experience, written agreement); an alert if
//      earnings drop under the minimum earnings test (More › Real estate settings).
//   d) Commission-only contractor (ABN): not on payroll; Contractors page; invoices.
// Commission settings: split %, optional tiers (a higher % once their agency
// fees this financial year pass a target), property manager bonuses.
import * as DocumentPicker from 'expo-document-picker';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { SelectBox } from '@/components/owner/employee-ui';
import { Checkbox, FormField, SwitchRow, TextField } from '@/components/owner/form';
import { Button, Card, goBack, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { overtimeRulesOf, useBusiness } from '@/data/business';
import { useClockSessions } from '@/data/clock-records';
import { isContractor, useEmployees } from '@/data/employees';
import { formatMoney, splitHours, usePayslipRecords } from '@/data/payroll';
import { uploadDocument } from '@/data/qualifications';
import { router } from '@/lib/nav';

import { ListingCard, reStyles as s, ScheduleRow } from '../components/re-ui';
import { agentPay, minimumEarningsCheck, MINIMUM_HOURLY_WAGE_AUD } from '../data/agent-pay';
import { agentStats, soldDay } from '../data/agent-stats';
import { dayKey, financialYearRange, fromDayKey } from '../data/numbers';
import { commissionApproved, currentPayPeriod, periodText } from '../data/pay-period';
import {
  AGENT_ROLES,
  EVENT_KIND_LABEL,
  PAY_TYPE_HELP,
  PAY_TYPE_LABEL,
  AGENT_PAY_TYPES,
  commissionOnlyProblem,
  PAY_TYPE_PAYROLL,
  saveAgent,
  STAFF_PAY_TYPES,
  workerGroupOf,
  useRealEstate,
  type Agent,
  type AgentDraft,
  type ReEvent,
  type SplitTier,
} from '../data/realestate';

/** An agent's deal in a few words, e.g. "Commission-only employee · 40%". */
export function dealText(a: Agent) {
  const split = a.workerGroup === 'staff' ? '' : ` · ${a.splitPercent}% split${a.tiers.length ? '+' : ''}`;
  return a.payType === 'retainer'
    ? `${formatMoney(a.retainerWeekly, { cents: false })}/wk + commission${a.retainerMode === 'draw' ? ' (draw)' : ''}${split}`
    : `${PAY_TYPE_LABEL[a.payType]}${split}`;
}

const niceDay = (k: string | null) => (k ? fromDayKey(k).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

/** The agent's upcoming appointments plus settlement dates from their sold listings (read-only view). */
export function agentSchedule(events: ReEvent[], listings: { id: string; address: string; agentId: string | null; secondAgentId: string | null; stage: string; settlementDate: string | null }[], agentId: string, fromDay: string) {
  const own = events.filter((e) => e.agentId === agentId && dayKey(new Date(e.startsAt)) >= fromDay).map((e) => ({ id: e.id, day: dayKey(new Date(e.startsAt)), at: e.startsAt, title: e.title || EVENT_KIND_LABEL[e.kind], kind: EVENT_KIND_LABEL[e.kind], listingId: e.listingId, virtual: false }));
  const settlements = listings
    .filter((l) => (l.agentId === agentId || l.secondAgentId === agentId) && l.stage === 'settled' && l.settlementDate && l.settlementDate >= fromDay)
    .map((l) => ({ id: `settle-${l.id}`, day: l.settlementDate!, at: `${l.settlementDate}T09:00:00`, title: `Settlement – ${l.address}`, kind: 'Settlement', listingId: l.id, virtual: true }));
  return [...own, ...settlements].sort((a, b) => a.at.localeCompare(b.at));
}

// ---------------------------------------------------------------------------
// Detail
// ---------------------------------------------------------------------------

export function AgentDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const re = useRealEstate();
  const business = useBusiness();
  const sessions = useClockSessions();
  usePayslipRecords();
  const [tab, setTab] = useState<'listings' | 'schedule'>('listings');
  const agent = re.agents.find((a) => a.id === id);
  if (!agent) {
    return (
      <OwnerScreen>
        <PageHeader title="Agent" onBack={() => goBack('/realestate/agents' as never)} />
        <Text style={s.muted}>{re.loaded ? 'This agent wasn’t found.' : 'Loading…'}</Text>
      </OwnerScreen>
    );
  }
  const today = dayKey(new Date());
  const fy = financialYearRange(new Date(), business?.financialYearStartMonth ?? 7);
  const stats = agentStats(re, agent.id, { fyStart: fy.startDate, approved: commissionApproved(re.agents) });
  const current = re.listings.filter((l) => (l.agentId === agent.id || l.secondAgentId === agent.id) && !['settled', 'leased', 'withdrawn'].includes(l.stage));
  const schedule = agentSchedule(re.events, re.listings, agent.id, today).slice(0, 30);
  const minEarnings = minimumEarningsCheck(agent, re.commissions, fy.startDate, re.settings.coMinAnnual);
  const checklistDone = agent.coLicenceOk && agent.coExperienceOk && agent.coAgreementOk;

  // Commission-only employees: under the minimum wage for the hours clocked this pay period?
  const period = currentPayPeriod();
  const hours = period && agent.employeeId ? splitHours(sessions, agent.employeeId, period, overtimeRulesOf(business)).total : 0;
  const weeks = period ? Math.max(1, Math.round((period.end.getTime() - period.start.getTime()) / (7 * 86_400_000))) : 1;
  const pay = period ? agentPay(agent, period, weeks, re.commissions) : null;
  const underMinimum = agent.payType === 'commission' && !!agent.employeeId && hours > 0 && !!pay && pay.total < hours * MINIMUM_HOURLY_WAGE_AUD;

  return (
    <OwnerScreen>
      <PageHeader
        title={agent.name}
        subtitle={[agent.role, dealText(agent)].filter(Boolean).join(' · ')}
        onBack={() => goBack('/realestate/agents' as never)}
        right={
          <Pressable onPress={() => router.push({ pathname: '/realestate/agent-edit/[id]', params: { id: agent.id } } as never)} accessibilityRole="button" style={({ pressed }) => [s.addButton, pressed && s.pressed]}>
            <Text style={s.addText}>Edit</Text>
          </Pressable>
        }
      />

      {agent.needsReview ? (
        <Alert text={`${agent.name.split(' ')[0]} set this up when they signed up. Check their pay type and commission split, then tap Save.`} action="Check pay setup" onPress={() => router.push({ pathname: '/realestate/agent-edit/[id]', params: { id: agent.id } } as never)} />
      ) : null}
      {agent.payType === 'commission' && !checklistDone ? (
        <Alert text="Commission-only employee: confirm their licence, experience and signed commission-only agreement." action="Confirm" onPress={() => router.push({ pathname: '/realestate/agent-edit/[id]', params: { id: agent.id } } as never)} />
      ) : null}
      {minEarnings?.below ? (
        <Alert
          text={`${agent.name.split(' ')[0]} is on track to earn ${formatMoney(minEarnings.yearRate, { cents: false })} this year (${formatMoney(minEarnings.earned, { cents: false })} so far), under the minimum earnings test of ${formatMoney(minEarnings.threshold, { cents: false })}. Under the award, a commission-only employee who falls below it may need to move to a wage. Check with your accountant or Fair Work.`}
        />
      ) : null}
      {underMinimum && period && pay ? (
        <Alert
          text={`${agent.name.split(' ')[0]} clocked ${Math.round(hours * 10) / 10} hours this pay period (${periodText(period)}) but has ${formatMoney(pay.total)} approved, under the minimum wage for those hours (${formatMoney(hours * MINIMUM_HOURLY_WAGE_AUD)}).`}
        />
      ) : null}
      {agent.payType !== 'contractor' && !agent.employeeId ? <Text style={s.warn}>Not linked to a staff member yet, so they can’t be paid through payroll. Tap Edit to link them.</Text> : null}

      <View style={styles.grid}>
        <Stat label="Active listings" value={String(stats.active.length)} />
        <Stat label="Sold this month" value={String(stats.soldMonth.length)} />
        <Stat label="Sold this year" value={String(stats.soldYear.length)} />
        <Stat label="Leased" value={String(stats.leased.length)} />
        <Stat label="Commission owed" value={formatMoney(stats.owedAllTotal, { cents: false })} sub={stats.pendingTotal ? `${formatMoney(stats.pendingTotal, { cents: false })} pending settlement` : undefined} />
        <Stat label="Paid this year" value={formatMoney(stats.paidYearTotal, { cents: false })} />
      </View>

      <Card title="Pay" icon={OwnerIcons.money}>
        <Text style={s.title}>{PAY_TYPE_LABEL[agent.payType]}</Text>
        <Text style={s.muted}>{PAY_TYPE_HELP[agent.payType]}</Text>
        {agent.payType === 'retainer' ? (
          <Text style={s.body}>
            Retainer {formatMoney(agent.retainerWeekly)}/week · {agent.retainerMode === 'draw' ? 'a draw against commission' : 'commission paid on top'}
          </Text>
        ) : null}
        {agent.payType !== 'wage' ? <Text style={s.body}>Split {agent.splitPercent}% of the agency fee{agent.tiers.map((t) => `, ${t.percent}% after ${formatMoney(t.from, { cents: false })} in fees`).join('')}</Text> : null}
        {agent.leaseBonus || agent.managementBonus ? (
          <Text style={s.body}>
            Bonuses: {[agent.leaseBonus ? `${formatMoney(agent.leaseBonus)} per new lease` : null, agent.managementBonus ? `${formatMoney(agent.managementBonus)} per new management` : null].filter(Boolean).join(', ')}
          </Text>
        ) : null}
      </Card>

      <View style={styles.tabs}>
        {(['listings', 'schedule'] as const).map((t) => (
          <Pressable key={t} onPress={() => setTab(t)} accessibilityRole="tab" accessibilityState={{ selected: tab === t }} style={[styles.tab, tab === t && styles.tabOn]}>
            <Text style={[styles.tabText, tab === t && styles.tabTextOn]}>{t === 'listings' ? `Listings (${current.length})` : 'Schedule (read-only)'}</Text>
          </Pressable>
        ))}
      </View>

      {tab === 'listings' ? (
        <>
          {current.length === 0 ? <Text style={s.muted}>No current listings.</Text> : null}
          {current.map((l) => (
            <ListingCard key={l.id} listing={l} who={l.secondAgentId === agent.id ? 'Second agent' : ''} onPress={() => router.push({ pathname: '/realestate/listing/[id]', params: { id: l.id } } as never)} />
          ))}
          <Text style={s.section}>Sold this year</Text>
          <View style={s.listCard}>
            {stats.soldYear.length === 0 ? (
              <Text style={[s.muted, styles.pad]}>No sales yet this financial year.</Text>
            ) : (
              stats.soldYear.map((l, i) => {
                const c = re.commissions.find((x) => x.listingId === l.id && x.agentId === agent.id && x.kind === 'sale');
                return (
                  <Pressable key={l.id} onPress={() => router.push({ pathname: '/realestate/listing/[id]', params: { id: l.id } } as never)} style={[styles.row, i > 0 && s.divider]}>
                    <View style={s.flex}>
                      <Text style={s.title}>{l.address}</Text>
                      <Text style={s.small}>
                        {formatMoney(l.salePrice ?? 0, { cents: false })} · sold {niceDay(soldDay(l))} · settles {niceDay(l.settlementDate)}
                      </Text>
                    </View>
                    <Text style={s.title}>{c ? formatMoney(c.agentAmount, { cents: false }) : '—'}</Text>
                  </Pressable>
                );
              })
            )}
          </View>
        </>
      ) : (
        <View style={s.listCard}>
          {schedule.length === 0 ? (
            <Text style={[s.muted, styles.pad]}>Nothing booked.</Text>
          ) : (
            schedule.map((e, i) => (
              <ScheduleRow
                key={e.id}
                first={i === 0}
                time={new Date(e.at).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })}
                title={e.title}
                detail={[e.virtual ? null : new Date(e.at).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }), e.kind, e.virtual ? null : re.listings.find((l) => l.id === e.listingId)?.address].filter(Boolean).join(' · ')}
              />
            ))
          )}
        </View>
      )}
    </OwnerScreen>
  );
}

function Alert({ text, action, onPress }: { text: string; action?: string; onPress?: () => void }) {
  return (
    <View style={[s.card, styles.warnCard]}>
      <Text style={[s.body, s.warn]}>{text}</Text>
      {action && onPress ? <Button label={action} variant="secondary" onPress={onPress} /> : null}
    </View>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <View style={styles.stat}>
      <Text style={s.small}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
      {sub ? <Text style={s.small}>{sub}</Text> : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Add / edit
// ---------------------------------------------------------------------------

export function AgentEditScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const re = useRealEstate();
  const existing = re.agents.find((a) => a.id === id) ?? null;
  if (id !== 'new' && !existing) {
    return (
      <OwnerScreen>
        <PageHeader title="Agent" onBack={() => goBack('/realestate/agents' as never)} />
        <Text style={s.muted}>{re.loaded ? 'This agent wasn’t found.' : 'Loading…'}</Text>
      </OwnerScreen>
    );
  }
  return <AgentForm key={existing?.id ?? 'new'} existing={existing} />;
}

const money = (t: string) => (t.trim() === '' ? 0 : Number(t.replace(/[$,\s]/g, '')));

function AgentForm({ existing }: { existing: Agent | null }) {
  const re = useRealEstate();
  const employees = useEmployees();
  const [d, setD] = useState<AgentDraft>(
    existing
      ? { ...existing }
      : {
          id: null,
          employeeId: null,
          name: '',
          email: '',
          phone: '',
          role: 'Sales Agent',
          payType: 'retainer',
          splitPercent: re.settings.defaultSplitPercent,
          retainerWeekly: 0,
          retainerMode: 'on_top',
          tiers: [],
          leaseBonus: 0,
          managementBonus: 0,
          coLicenceOk: false,
          coExperienceOk: false,
          coAgreementOk: false,
          coAgreementPath: null,
          licenceNumber: '',
          experienceMonths: null,
          baseSalaryAnnual: 0,
          needsReview: false,
          active: true,
        },
  );
  const [text, setText] = useState({
    split: String(d.splitPercent),
    retainer: d.retainerWeekly ? String(d.retainerWeekly) : '',
    leaseBonus: d.leaseBonus ? String(d.leaseBonus) : '',
    managementBonus: d.managementBonus ? String(d.managementBonus) : '',
    experience: d.experienceMonths != null ? String(d.experienceMonths) : '',
    salary: d.baseSalaryAnnual ? String(d.baseSalaryAnnual) : '',
  });
  const [tiers, setTiers] = useState(d.tiers.map((t) => ({ from: String(t.from), percent: String(t.percent) })));
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (changes: Partial<AgentDraft>) => setD((x) => ({ ...x, ...changes }));
  const setT = (k: keyof typeof text, v: string) => setText((x) => ({ ...x, [k]: v }));

  const taken = new Set(re.agents.filter((a) => a.id !== existing?.id && a.employeeId).map((a) => a.employeeId));
  const linkable = employees.filter((e) => !taken.has(e.id) && (d.payType === 'contractor' ? isContractor(e) : !isContractor(e)));
  const linked = employees.find((e) => e.id === d.employeeId) ?? null;
  const employeeName = (eid: string) => {
    const e = employees.find((x) => x.id === eid);
    return e ? `${e.firstName} ${e.lastName}`.trim() : 'Staff member';
  };
  // Agents (Group A) have a commission split; staff (Group B) don't.
  const commissionPaid = workerGroupOf(d.payType) === 'agent';
  const wasAgent = existing ? existing.workerGroup === 'agent' : null;

  async function uploadAgreement() {
    setError(null);
    if (!linked) return setError('Link them to their staff record first, then upload the agreement.');
    const picked = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/*'], copyToCacheDirectory: true });
    if (picked.canceled) return;
    const file = picked.assets[0]!;
    setUploading(true);
    try {
      const path = await uploadDocument({ id: linked.id, businessId: linked.businessId }, { uri: file.uri, name: file.name, mimeType: file.mimeType ?? 'application/pdf', size: file.size ?? 0 }, 'agreements');
      set({ coAgreementPath: path, coAgreementOk: true });
    } catch {
      setError('Couldn’t upload the agreement. Please try again.');
    }
    setUploading(false);
  }

  async function save() {
    setError(null);
    if (!d.name.trim()) return setError('Enter the agent’s name.');
    const sp = Number(text.split.replace(/[%\s]/g, ''));
    if (commissionPaid && (!text.split.trim() || !Number.isFinite(sp) || sp < 0 || sp > 100)) return setError('The commission split is a % from 0 to 100.');
    const r = d.payType === 'retainer' ? money(text.retainer) : 0;
    if (d.payType === 'retainer' && (!Number.isFinite(r) || r <= 0)) return setError('Enter the weekly retainer (their base pay).');
    const salary = d.payType === 'salary_commission' ? money(text.salary) : 0;
    if (d.payType === 'salary_commission' && (!Number.isFinite(salary) || salary <= 0)) return setError('Enter their yearly base salary.');
    const exp = text.experience.trim() === '' ? null : Number(text.experience);
    if (exp !== null && (!Number.isInteger(exp) || exp < 0 || exp > 1200)) return setError('Check the months of sales experience (a whole number).');
    if (commissionPaid && !d.licenceNumber.trim()) return setError('Enter their licence or registration number (agents need one).');
    if (d.payType === 'commission') {
      const linkedDob = employees.find((e) => e.id === d.employeeId)?.dateOfBirth ?? null;
      const problem = commissionOnlyProblem({ dateOfBirth: linkedDob ? new Date(`${linkedDob}T00:00:00`) : null, experienceMonths: exp, licenceNumber: d.licenceNumber });
      if (problem) return setError(problem.replace('Choose Retainer + commission instead.', 'Choose Retainer + commission for them instead.'));
    }
    const lb = money(text.leaseBonus);
    const mb = money(text.managementBonus);
    if (!Number.isFinite(lb) || lb < 0 || !Number.isFinite(mb) || mb < 0) return setError('Check the bonus amounts.');
    const cleanTiers: SplitTier[] = [];
    for (const t of tiers) {
      if (!t.from.trim() && !t.percent.trim()) continue;
      const from = money(t.from);
      const percent = Number(t.percent.replace(/[%\s]/g, ''));
      if (!Number.isFinite(from) || from <= 0 || !Number.isFinite(percent) || percent < 0 || percent > 100) return setError('Check the tiers: an amount of agency fees and a % for each.');
      cleanTiers.push({ from, percent });
    }
    if (d.payType === 'commission' && !(d.coLicenceOk && d.coExperienceOk && d.coAgreementOk)) {
      return setError('A commission-only employee needs all three boxes ticked (licence, experience, signed agreement).');
    }
    setBusy(true);
    const res = await saveAgent({
      ...d,
      splitPercent: commissionPaid ? Math.round(sp * 100) / 100 : d.splitPercent,
      retainerWeekly: Math.round(r * 100) / 100,
      baseSalaryAnnual: Math.round(salary * 100) / 100,
      experienceMonths: exp,
      leaseBonus: Math.round(lb * 100) / 100,
      managementBonus: Math.round(mb * 100) / 100,
      tiers: cleanTiers.sort((a, b) => a.from - b.from),
      employeeId: d.employeeId || null,
    });
    setBusy(false);
    if (res.error) return setError(res.error);
    if (existing) goBack('/realestate/agents' as never);
    else router.replace({ pathname: '/realestate/agent/[id]', params: { id: res.agent!.id } } as never);
  }

  return (
    <OwnerScreen>
      <PageHeader title={existing ? `Edit ${existing.name}` : 'Add agent'} onBack={() => goBack('/realestate/agents' as never)} />
      <Card title="Who" icon={OwnerIcons.people}>
        <FormField label="Name">
          <TextField value={d.name} onChangeText={(t) => set({ name: t })} accessibilityLabel="Name" />
        </FormField>
        <Text style={styles.label}>Role</Text>
        <View style={styles.chips}>
          {AGENT_ROLES.map((r) => (
            <Chip key={r} label={r} on={d.role === r} onPress={() => set({ role: r })} />
          ))}
        </View>
        <View style={styles.pair}>
          <FormField label="Phone" style={s.flex}>
            <TextField value={d.phone} onChangeText={(t) => set({ phone: t })} keyboardType="phone-pad" accessibilityLabel="Phone" />
          </FormField>
          <FormField label="Email" style={s.flex}>
            <TextField value={d.email} onChangeText={(t) => set({ email: t })} keyboardType="email-address" autoCapitalize="none" accessibilityLabel="Email" />
          </FormField>
        </View>
      </Card>

      <Card title="How they work with the agency" icon={OwnerIcons.money}>
        {[
          { title: 'Agents: list and sell their own properties', types: AGENT_PAY_TYPES },
          { title: 'Staff: work for the agency, no listings (shifts instead)', types: STAFF_PAY_TYPES },
        ].map((g) => (
          <View key={g.title} style={styles.options}>
            <Text style={styles.label}>{g.title}</Text>
            {g.types.map((p) => (
              <Pressable key={p} onPress={() => set({ payType: p })} accessibilityRole="radio" accessibilityState={{ selected: d.payType === p }} style={[styles.option, d.payType === p && styles.optionOn]}>
                <Text style={s.title}>{PAY_TYPE_LABEL[p]}</Text>
                <Text style={s.small}>{PAY_TYPE_PAYROLL[p]}</Text>
              </Pressable>
            ))}
          </View>
        ))}
        {wasAgent !== null && wasAgent !== commissionPaid ? (
          <Text style={s.warn}>
            {commissionPaid
              ? 'Moving them to an agent: when you save they can add and manage listings in their app (instead of shifts).'
              : 'Moving them to staff: when you save they can’t add listings any more and get My Schedule (shifts) instead. Their current listings stay with the agency and show as “Needs agent” for you to reassign.'}
          </Text>
        ) : null}
        <View style={styles.pair}>
          <FormField label={commissionPaid ? 'Licence / registration no.' : 'Licence no. (optional)'} style={s.flex}>
            <TextField value={d.licenceNumber} onChangeText={(v) => set({ licenceNumber: v })} autoCapitalize="characters" accessibilityLabel="Licence or registration number" />
          </FormField>
          <FormField label="Months of sales experience" style={s.flex}>
            <TextField value={text.experience} onChangeText={(v) => setT('experience', v.replace(/D/g, ''))} keyboardType="number-pad" accessibilityLabel="Months of sales experience" />
          </FormField>
        </View>
        {d.payType === 'salary_commission' ? (
          <FormField label="Yearly base salary ($)">
            <TextField value={text.salary} onChangeText={(v) => setT('salary', v)} keyboardType="decimal-pad" placeholder="e.g. 65000" accessibilityLabel="Yearly base salary" />
          </FormField>
        ) : null}
        {!commissionPaid ? <Text style={s.small}>Staff are paid through payroll at the pay rate on their staff record (More › Employees).</Text> : null}
        {d.payType === 'retainer' ? (
          <>
            <FormField label="Weekly base / retainer ($)">
              <TextField value={text.retainer} onChangeText={(t) => setT('retainer', t)} keyboardType="decimal-pad" placeholder="e.g. 1000" accessibilityLabel="Weekly retainer" />
            </FormField>
            <View style={styles.chips}>
              <Chip label="Commission on top" on={d.retainerMode === 'on_top'} onPress={() => set({ retainerMode: 'on_top' })} />
              <Chip label="Retainer is a draw" on={d.retainerMode === 'draw'} onPress={() => set({ retainerMode: 'draw' })} />
            </View>
            <Text style={s.small}>
              {d.retainerMode === 'draw'
                ? 'A draw: the retainer is an advance on commission, so each pay run only commission above the retainer is paid on top.'
                : 'On top: they get the retainer every pay, plus all their commission when it’s due.'}
            </Text>
          </>
        ) : null}
        {d.payType === 'commission' ? (
          <View style={styles.checklist}>
            <Text style={s.title}>Commission-only checklist (Real Estate Industry Award)</Text>
            <Check label="Holds the correct real estate licence / registration" on={d.coLicenceOk} onPress={() => set({ coLicenceOk: !d.coLicenceOk })} />
            <Check label="Meets the experience and classification requirements" on={d.coExperienceOk} onPress={() => set({ coExperienceOk: !d.coExperienceOk })} />
            <Check label="Has a signed, written commission-only agreement" on={d.coAgreementOk} onPress={() => set({ coAgreementOk: !d.coAgreementOk })} />
            <Button label={uploading ? 'Uploading…' : d.coAgreementPath ? 'Replace the signed agreement' : 'Upload the signed agreement'} variant="secondary" onPress={uploadAgreement} disabled={uploading} />
            {d.coAgreementPath ? <Text style={s.ok}>Agreement uploaded (in their staff documents).</Text> : null}
          </View>
        ) : null}
        {d.payType === 'contractor' ? <Text style={s.muted}>They show on the Contractors page and invoice you. Their invoice can fill in commission from a settled sale.</Text> : null}
        <FormField label={d.payType === 'contractor' ? 'Their contractor record' : 'Their staff record (for payroll)'}>
          <SelectBox
            label="Staff member"
            value={d.employeeId ?? ''}
            options={['', ...linkable.map((e) => e.id), ...(d.employeeId && !linkable.some((e) => e.id === d.employeeId) ? [d.employeeId] : [])]}
            display={(v) => (v ? employeeName(v) : 'Not linked yet')}
            onChange={(v) => set({ employeeId: v || null, name: d.name.trim() || !v ? d.name : employeeName(v) })}
          />
        </FormField>
      </Card>

      {commissionPaid ? (
        <Card title="Commission" icon={OwnerIcons.percent}>
          <FormField label="Commission split (their % of the agency fee)">
            <TextField value={text.split} onChangeText={(t) => setT('split', t)} keyboardType="decimal-pad" placeholder={String(re.settings.defaultSplitPercent)} accessibilityLabel="Commission split percent" />
          </FormField>
          <Text style={styles.label}>Tiers (optional)</Text>
          <Text style={s.small}>A higher split once their agency fees this financial year pass a target, e.g. 50% after $300,000.</Text>
          {tiers.map((t, i) => (
            <View key={i} style={styles.pair}>
              <FormField label="After fees of ($)" style={s.flex}>
                <TextField value={t.from} onChangeText={(v) => setTiers((x) => x.map((y, j) => (j === i ? { ...y, from: v } : y)))} keyboardType="decimal-pad" accessibilityLabel="Tier target" />
              </FormField>
              <FormField label="Split %" style={s.flex}>
                <TextField value={t.percent} onChangeText={(v) => setTiers((x) => x.map((y, j) => (j === i ? { ...y, percent: v } : y)))} keyboardType="decimal-pad" accessibilityLabel="Tier percent" />
              </FormField>
              <Pressable onPress={() => setTiers((x) => x.filter((_, j) => j !== i))} accessibilityRole="button" accessibilityLabel="Remove tier" style={styles.remove}>
                <Text style={s.danger}>Remove</Text>
              </Pressable>
            </View>
          ))}
          <Pressable onPress={() => setTiers((x) => [...x, { from: '', percent: '' }])} accessibilityRole="button" style={styles.linkRow}>
            <Text style={styles.link}>+ Add a tier</Text>
          </Pressable>
        </Card>
      ) : null}

      <Card title="Property manager bonuses (optional)" icon={OwnerIcons.check}>
        <View style={styles.pair}>
          <FormField label="Per new lease ($)" style={s.flex}>
            <TextField value={text.leaseBonus} onChangeText={(t) => setT('leaseBonus', t)} keyboardType="decimal-pad" placeholder="0" accessibilityLabel="Bonus per new lease" />
          </FormField>
          <FormField label="Per new management ($)" style={s.flex}>
            <TextField value={text.managementBonus} onChangeText={(t) => setT('managementBonus', t)} keyboardType="decimal-pad" placeholder="0" accessibilityLabel="Bonus per new management" />
          </FormField>
        </View>
        <Text style={s.small}>Added when a lease listing of theirs is marked Leased, or a rental is added with them as property manager.</Text>
        {existing ? <SwitchRow label="Still with the agency" value={d.active} onChange={(active) => set({ active })} /> : null}
      </Card>

      {error ? <Text style={s.danger}>{error}</Text> : null}
      <Button label={busy ? 'Saving…' : existing ? 'Save' : 'Add agent'} onPress={save} disabled={busy} />
      {d.payType !== 'contractor' && !d.employeeId ? <Button label="Add a staff member" variant="secondary" onPress={() => router.push('/employees/add' as never)} /> : null}
      {d.payType === 'contractor' ? <Button label="Open Contractors" variant="secondary" onPress={() => router.push('/contractors' as never)} /> : null}
    </OwnerScreen>
  );
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="radio" accessibilityState={{ selected: on }} style={[styles.chip, on && styles.chipOn]}>
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

function Check({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="checkbox" accessibilityState={{ checked: on }} style={styles.check}>
      <Checkbox checked={on} />
      <Text style={[s.body, s.flex]}>{label}</Text>
    </Pressable>
  );
}


const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  stat: { flexBasis: '31%', flexGrow: 1, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: Radius.large, padding: Spacing.three - 4, gap: 2 },
  statValue: { color: C.text, fontSize: 18, fontWeight: '800' },
  warnCard: { borderColor: C.warning, backgroundColor: C.warningSoft },
  pad: { paddingVertical: Spacing.three },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.three - 4 },
  tabs: { flexDirection: 'row', borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, overflow: 'hidden' },
  tab: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', backgroundColor: C.surface },
  tabOn: { backgroundColor: C.text },
  tabText: { color: C.text, fontSize: 14, fontWeight: '600' },
  tabTextOn: { color: C.surface },
  pair: { flexDirection: 'row', gap: Spacing.two, alignItems: 'flex-end' },
  label: { color: C.text, fontSize: 14, fontWeight: '600' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  chip: { minHeight: 38, paddingHorizontal: Spacing.three - 4, borderRadius: Radius.pill, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, justifyContent: 'center' },
  chipOn: { backgroundColor: C.accent, borderColor: C.accent },
  chipText: { color: C.text, fontSize: 13, fontWeight: '600' },
  chipTextOn: { color: C.onAccent },
  options: { gap: Spacing.two },
  option: { padding: Spacing.three - 4, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, gap: 2 },
  optionOn: { borderColor: C.accent, backgroundColor: C.accentSoft },
  checklist: { gap: Spacing.two, padding: Spacing.three - 4, borderRadius: Radius.medium, backgroundColor: C.warningSoft },
  check: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, minHeight: 40 },
  remove: { minHeight: 44, justifyContent: 'center' },
  linkRow: { minHeight: 40, justifyContent: 'center' },
  link: { color: C.accent, fontSize: 14, fontWeight: '600' },
});
