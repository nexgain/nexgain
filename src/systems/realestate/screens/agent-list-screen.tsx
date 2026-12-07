// NexGain Real Estate, agent side: the lists behind the Home tiles
// (/realestate/agent-list?kind=active|sold|for_lease|leased|commission&range=month|year).
//   sold        address, sale price, sold date, settlement date, their commission
//   for_lease / leased   rent per week and the lease dates
//   commission  per property: owed – pending settlement, payable / being paid, paid this year
import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Card, EmployeeScreen } from '@/components/employee/ui';
import { EmployeeColors as E } from '@/constants/employee-theme';
import { Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { formatMoney, usePayslipRecords } from '@/data/payroll';
import { router } from '@/lib/nav';

import { commissionLabel } from '../data/agent-pay';
import { agentStats, commissionState, soldDay } from '../data/agent-stats';
import { financialYearRange, fromDayKey, priceLine } from '../data/numbers';
import { commissionApproved } from '../data/pay-period';
import { STAGE_LABEL, useRealEstate, type Commission, type Listing } from '../data/realestate';
import { agentMissingText, useMyAgent } from './listing-edit-screen';

type Kind = 'active' | 'sold' | 'for_lease' | 'leased' | 'commission';
const TITLE: Record<Kind, string> = { active: 'Active listings', sold: 'Sold', for_lease: 'For lease', leased: 'Leased', commission: 'Commission' };
const day = (k: string | null) => (k ? fromDayKey(k).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

export function AgentListScreen() {
  const params = useLocalSearchParams<{ kind?: string; range?: string }>();
  const kind: Kind = (Object.keys(TITLE) as Kind[]).includes(params.kind as Kind) ? (params.kind as Kind) : 'active';
  const [range, setRange] = useState<'month' | 'year'>(params.range === 'year' ? 'year' : 'month');
  const re = useRealEstate();
  const agent = useMyAgent();
  const business = useBusiness();
  usePayslipRecords();
  if (!agent) {
    return (
      <EmployeeScreen>
        <Stack.Screen options={{ title: TITLE[kind] }} />
        <Text style={styles.muted}>{agentMissingText(re)}</Text>
      </EmployeeScreen>
    );
  }
  const fy = financialYearRange(new Date(), business?.financialYearStartMonth ?? 7);
  const approved = commissionApproved(re.agents);
  const stats = agentStats(re, agent.id, { fyStart: fy.startDate, approved });
  const mineFor = (l: Listing) => re.commissions.filter((c) => c.listingId === l.id && c.agentId === agent.id && c.kind === 'sale').reduce((t, c) => t + c.agentAmount, 0);
  const open = (l: Listing) => router.push({ pathname: '/realestate/my-listing/[id]', params: { id: l.id } } as never);

  if (kind === 'commission') {
    const all = re.commissions.filter((c) => c.agentId === agent.id);
    const groups: { title: string; list: Commission[] }[] = [
      { title: 'Owed – pending settlement', list: all.filter((c) => commissionState(c, approved) === 'pending') },
      { title: 'Owed – payable, not paid yet', list: all.filter((c) => commissionState(c, approved) === 'owed') },
      { title: 'Paid this year', list: stats.paidYear },
    ];
    const address = (c: Commission) => (c.listingId ? re.listings.find((l) => l.id === c.listingId)?.address : re.rentals.find((r) => r.id === c.rentalId)?.address) || 'Sale';
    return (
      <EmployeeScreen>
        <Stack.Screen options={{ title: 'Commission' }} />
        <Card style={styles.pad}>
          <Row label="Owed" value={formatMoney(stats.owedAllTotal)} strong />
          <Row label="Paid this year" value={formatMoney(stats.paidYearTotal)} />
          <Text style={styles.muted}>Commission is payable on settlement. {agent.payType === 'contractor' ? 'Add payable commission to an invoice (Invoices tab).' : 'Your agency approves it into a pay run; it then shows on your payslip.'}</Text>
        </Card>
        {groups.map((g) => (
          <View key={g.title} style={styles.group}>
            <Text style={styles.section}>
              {g.title} ({formatMoney(g.list.reduce((t, c) => t + c.agentAmount, 0), { cents: false })})
            </Text>
            <Card style={styles.pad}>
              {g.list.length === 0 ? <Text style={styles.muted}>None.</Text> : null}
              {g.list.map((c, i) => (
                <View key={c.id} style={[styles.item, i > 0 && styles.divider]}>
                  <View style={styles.flex}>
                    <Text style={styles.itemTitle}>{commissionLabel(c, address).replace(/^Commission – /, '')}</Text>
                    <Text style={styles.muted}>
                      {c.kind === 'sale' ? `Sold ${formatMoney(c.salePrice, { cents: false })} · fee ${formatMoney(c.feeAmount, { cents: false })} · ${c.agentRole === 'selling' ? 'selling agent' : `${c.splitPercent}%`}` : 'Bonus'}
                      {c.payableOn ? ` · ${c.status === 'pending' ? 'payable' : 'settled'} ${day(c.payableOn)}` : ''}
                      {c.status === 'in_payroll' && !approved(c) ? ' · in the next pay run' : c.status === 'invoiced' ? ' · invoiced' : ''}
                    </Text>
                  </View>
                  <Text style={styles.amount}>{formatMoney(c.agentAmount)}</Text>
                </View>
              ))}
            </Card>
          </View>
        ))}
      </EmployeeScreen>
    );
  }

  const list = kind === 'active' ? stats.active : kind === 'sold' ? (range === 'month' ? stats.soldMonth : stats.soldYear) : kind === 'for_lease' ? stats.forLease : stats.leased;

  return (
    <EmployeeScreen>
      <Stack.Screen options={{ title: TITLE[kind] }} />
      {kind === 'sold' ? (
        <View style={styles.toggle}>
          {(['month', 'year'] as const).map((r) => (
            <Pressable key={r} onPress={() => setRange(r)} accessibilityRole="tab" accessibilityState={{ selected: range === r }} style={[styles.toggleItem, range === r && styles.toggleOn]}>
              <Text style={[styles.toggleText, range === r && styles.toggleTextOn]}>{r === 'month' ? 'This month' : 'This financial year'}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {kind === 'sold' ? <Text style={styles.muted}>Total commission: {formatMoney(list.reduce((t, l) => t + mineFor(l), 0))}</Text> : null}
      {list.length === 0 ? (
        <Card style={styles.pad}>
          <Text style={styles.muted}>Nothing here yet.</Text>
        </Card>
      ) : (
        list.map((l) => (
          <Pressable key={l.id} onPress={() => open(l)} accessibilityRole="button" style={({ pressed }) => pressed && styles.pressed}>
            <Card style={styles.pad}>
              <View style={styles.item}>
                <View style={styles.flex}>
                  <Text style={styles.itemTitle}>{l.address}</Text>
                  <Text style={styles.muted}>{[l.suburb, STAGE_LABEL[l.stage]].filter(Boolean).join(' · ')}</Text>
                </View>
                <Text style={styles.amount}>{kind === 'sold' ? formatMoney(l.salePrice ?? 0, { cents: false }) : priceLine(l)}</Text>
              </View>
              {kind === 'sold' ? (
                <>
                  <Row label="Sold" value={day(soldDay(l))} />
                  <Row label="Settlement" value={day(l.settlementDate)} />
                  <Row label="Your commission" value={formatMoney(mineFor(l))} strong />
                </>
              ) : kind === 'leased' ? (
                <>
                  <Row label="Rent" value={l.weeklyRent ? `${formatMoney(l.weeklyRent)} per week` : '—'} />
                  <Row label="Lease" value={`${day(l.leaseStart)} to ${day(l.leaseEnd)}`} />
                </>
              ) : kind === 'for_lease' ? (
                <Row label="Asking rent" value={l.weeklyRent ? `${formatMoney(l.weeklyRent)} per week` : '—'} />
              ) : null}
            </Card>
          </Pressable>
        ))
      )}
    </EmployeeScreen>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={styles.item}>
      <Text style={[styles.flex, styles.label]}>{label}</Text>
      <Text style={strong ? styles.amount : styles.label}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pad: { padding: Spacing.three, gap: Spacing.two },
  group: { gap: Spacing.two },
  section: { color: E.text, fontSize: 16, fontWeight: '700', marginTop: Spacing.one },
  item: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: 2 },
  itemTitle: { color: E.text, fontSize: 15, fontWeight: '700' },
  label: { color: E.text, fontSize: 14 },
  amount: { color: E.text, fontSize: 15, fontWeight: '800' },
  muted: { color: E.textSecondary, fontSize: 13, lineHeight: 18 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: E.divider, paddingTop: Spacing.two },
  toggle: { flexDirection: 'row', borderRadius: 999, backgroundColor: E.card, borderWidth: 1, borderColor: E.border, padding: 3 },
  toggleItem: { flex: 1, minHeight: 36, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  toggleOn: { backgroundColor: E.primary },
  toggleText: { color: E.textSecondary, fontSize: 13, fontWeight: '700' },
  toggleTextOn: { color: E.onPrimary },
  pressed: { opacity: 0.7 },
});
