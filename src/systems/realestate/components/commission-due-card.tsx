// NexGain Real Estate agencies: "Commission due this pay run" on the owner's
// Payroll page (the shared System 1 payroll screen shows it only for real
// estate agencies). Payable commission (the sale has settled) for agents on
// payroll: the owner approves each one (or all) before it's added to this pay
// run as its own line ("Commission – 12 Smith St"). ABN contractors never
// appear here: they invoice. Commission still waiting for settlement is listed
// as "Owed – pending settlement" so nothing is a surprise.
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Button, Card, OwnerIcons } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';

import { commissionLabel, ON_PAYROLL } from '../data/agent-pay';
import { fromDayKey } from '../data/numbers';
import { setCommissionStatus, useRealEstate, type Commission } from '../data/realestate';
import { reStyles as s } from './re-ui';

const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function CommissionDueCard({ period, locked }: { period: { start: Date; end: Date }; locked?: boolean }) {
  const re = useRealEstate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (re.settings.mode !== 'agency') return null;
  const from = key(period.start);
  const until = key(period.end);
  const onPayroll = (c: Commission) => {
    const a = re.agents.find((x) => x.id === c.agentId);
    return !!a && !!a.employeeId && (ON_PAYROLL as readonly string[]).includes(a.payType);
  };
  const due = re.commissions.filter((c) => c.status === 'ready' && onPayroll(c));
  const added = re.commissions.filter((c) => c.status === 'in_payroll' && c.payPeriodStart != null && c.payPeriodStart >= from && c.payPeriodStart < until && onPayroll(c));
  const pending = re.commissions.filter((c) => c.status === 'pending' && onPayroll(c));
  if (due.length === 0 && added.length === 0 && pending.length === 0) return null;

  const address = (c: Commission) => (c.listingId ? re.listings.find((l) => l.id === c.listingId)?.address : re.rentals.find((r) => r.id === c.rentalId)?.address) || 'Sale';
  const agentName = (c: Commission) => re.agents.find((a) => a.id === c.agentId)?.name ?? 'Agent';
  const total = (list: Commission[]) => list.reduce((t, c) => t + c.agentAmount, 0);

  async function approve(list: Commission[]) {
    setBusy(true);
    setError(null);
    for (const c of list) {
      const e = await setCommissionStatus(c, 'in_payroll', from);
      if (e) {
        setError(e);
        break;
      }
    }
    setBusy(false);
  }

  async function remove(c: Commission) {
    setBusy(true);
    const e = await setCommissionStatus(c, 'ready');
    setBusy(false);
    if (e) setError(e);
  }

  return (
    <Card title="Commission due this pay run" icon={OwnerIcons.money}>
      {due.length > 0 ? (
        <>
          <Text style={s.muted}>Settled sales: approve them to add them to this pay run (tax and super are worked out).</Text>
          {due.map((c, i) => (
            <Row key={c.id} first={i === 0} title={`${agentName(c)} · ${commissionLabel(c, address)}`} amount={c.agentAmount}>
              {!locked ? (
                <Pressable onPress={() => approve([c])} disabled={busy} accessibilityRole="button" hitSlop={6}>
                  <Text style={styles.link}>Approve</Text>
                </Pressable>
              ) : null}
            </Row>
          ))}
          {!locked && due.length > 1 ? <Button label={busy ? 'Adding…' : `Approve all (${formatMoney(total(due))})`} onPress={() => approve(due)} disabled={busy} /> : null}
        </>
      ) : null}
      {added.length > 0 ? (
        <>
          <Text style={[s.small, styles.heading]}>In this pay run</Text>
          {added.map((c, i) => (
            <Row key={c.id} first={i === 0} title={`${agentName(c)} · ${commissionLabel(c, address)}`} amount={c.agentAmount}>
              {!locked ? (
                <Pressable onPress={() => remove(c)} disabled={busy} accessibilityRole="button" hitSlop={6}>
                  <Text style={styles.remove}>Remove</Text>
                </Pressable>
              ) : null}
            </Row>
          ))}
        </>
      ) : null}
      {pending.length > 0 ? (
        <Pressable onPress={() => router.navigate('/realestate/agents' as never)} accessibilityRole="button">
          <Text style={s.small}>
            Owed – pending settlement: {pending.length} ({formatMoney(total(pending), { cents: false })}), payable from{' '}
            {pending
              .map((c) => c.payableOn)
              .filter(Boolean)
              .sort()[0]
              ? fromDayKey(pending.map((c) => c.payableOn).filter(Boolean).sort()[0]!).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })
              : 'settlement'}
            .
          </Text>
        </Pressable>
      ) : null}
      {error ? <Text style={s.danger}>{error}</Text> : null}
    </Card>
  );
}

function Row({ title, amount, first, children }: { title: string; amount: number; first: boolean; children?: React.ReactNode }) {
  return (
    <View style={[styles.row, !first && s.divider]}>
      <Text style={[s.body, s.flex]}>{title}</Text>
      <Text style={s.title}>{formatMoney(amount)}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two },
  heading: { marginTop: Spacing.one, fontWeight: '700' },
  link: { color: C.accent, fontSize: 14, fontWeight: '700' },
  remove: { color: C.danger, fontSize: 14, fontWeight: '600' },
});
