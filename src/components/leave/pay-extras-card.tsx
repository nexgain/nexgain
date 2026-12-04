// Owner side, one employee's pay for a period (Employee Status, all five
// systems): the weekend, public holiday and leave lines, e.g.
// "Public holiday: 8 hrs @ 250% · $600.00". Nothing shows when there are none.
import { StyleSheet, Text, View } from 'react-native';

import { Card, OwnerIcons } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { hoursText, type ExtraLine } from '@/data/leave/rules';
import { formatMoney } from '@/data/payroll';

export function PayExtrasCard({ lines }: { lines: ExtraLine[] | undefined }) {
  if (!lines || lines.length === 0) return null;
  return (
    <Card title="Weekend, public holiday & leave pay" icon={OwnerIcons.calendar}>
      {lines.map((l, i) => (
        <View key={l.kind} style={[styles.row, i > 0 && styles.divider]}>
          <Text style={styles.label}>
            {l.label}: {hoursText(l.hours)}
            {l.percent !== null && l.percent !== 100 ? ` @ ${l.percent}%` : ''}
          </Text>
          <Text style={styles.value}>{formatMoney(l.amount)}</Text>
        </View>
      ))}
      <Text style={styles.muted}>Already included in the gross pay. Weekend and public holiday rates are never added on top of overtime: the higher one is paid.</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: Spacing.two, paddingVertical: Spacing.two },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  label: { flex: 1, color: C.text, fontSize: 15 },
  value: { color: C.text, fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  muted: { color: C.textSecondary, fontSize: 13, lineHeight: 19 },
});
