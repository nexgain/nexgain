// NexGain Entertainment & Leisure: small building blocks for the Home and
// Sales tabs, in the same white-and-blue look as the other systems.
//   <SplitBar>     one coloured bar split by sales type ("Where today's money came from")
//   <TypeRows>     the sales types under it: colour, name, short detail, amount and % of income
//   <HourChart>    income by hour of the day, with the busiest hour and the staff rostered then
//   <RangeSwitch>  Today / Week / Month / Year
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { IconName } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { formatMoney } from '@/data/payroll';
import { hourLabel, RANGE_LABELS, typeDetail, type RangeId, type TypeRow } from '@/systems/leisure/data/sales';

/** Colours for the sales types, in order (blues first, to match the app). */
export const TYPE_COLORS = ['#0B63E5', '#16A34A', '#F59E0B', '#7C3AED', '#0891B2', '#DB2777', '#65A30D', '#EA580C', '#64748B', '#0EA5E9'];
export const colorFor = (i: number) => TYPE_COLORS[i % TYPE_COLORS.length];

export const LeisureIcons: Record<'sale' | 'day' | 'plus' | 'guests' | 'types' | 'clock' | 'roster' | 'card' | 'gst' | 'holiday', IconName> = {
  sale: { ios: 'plus.circle.fill', android: 'add_circle', web: 'add_circle' },
  day: { ios: 'moon.stars.fill', android: 'nightlight', web: 'nightlight' },
  plus: { ios: 'plus', android: 'add', web: 'add' },
  guests: { ios: 'person.3.fill', android: 'groups', web: 'groups' },
  types: { ios: 'tag.fill', android: 'sell', web: 'sell' },
  clock: { ios: 'clock.fill', android: 'schedule', web: 'schedule' },
  roster: { ios: 'calendar.badge.clock', android: 'event_note', web: 'event_note' },
  card: { ios: 'creditcard.fill', android: 'credit_card', web: 'credit_card' },
  gst: { ios: 'doc.text.fill', android: 'receipt_long', web: 'receipt_long' },
  holiday: { ios: 'sun.max.fill', android: 'beach_access', web: 'beach_access' },
};

/** One bar split by sales type (only those with money). */
export function SplitBar({ rows }: { rows: TypeRow[] }) {
  const withMoney = rows.filter((r) => r.amount > 0);
  const total = withMoney.reduce((s, r) => s + r.amount, 0);
  if (total <= 0) return <View style={[styles.bar, styles.barEmpty]} />;
  return (
    <View style={styles.bar} accessible accessibilityLabel={withMoney.map((r) => `${r.name} ${r.share}%`).join(', ')}>
      {withMoney.map((r) => (
        <View key={r.name} style={{ flex: r.amount, backgroundColor: colorFor(rows.indexOf(r)) }} />
      ))}
    </View>
  );
}

/** The sales types: colour, name, a short detail line, amount and % of income. */
export function TypeRows({ rows, showZero = true }: { rows: TypeRow[]; showZero?: boolean }) {
  const shown = showZero ? rows : rows.filter((r) => r.amount > 0);
  return (
    <View>
      {shown.map((r, i) => (
        <View key={r.name} style={[styles.typeRow, i > 0 && styles.divider]} accessible accessibilityLabel={`${r.name}: ${formatMoney(r.amount)}, ${r.share}% of income. ${typeDetail(r)}`}>
          <View style={[styles.swatch, { backgroundColor: colorFor(rows.indexOf(r)) }]} />
          <View style={styles.flex}>
            <Text style={styles.typeName} numberOfLines={1}>
              {r.name}
            </Text>
            <Text style={styles.muted} numberOfLines={2}>
              {typeDetail(r)}
            </Text>
          </View>
          <View style={styles.right}>
            <Text style={styles.amount}>{formatMoney(r.amount)}</Text>
            <Text style={styles.muted}>{r.share}%</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

/**
 * Income by hour. Shows the hours from the first to the last with sales (at
 * least 10 am – 10 pm), with the busiest hour highlighted.
 */
export function HourChart({ hours, peak, staffAtPeak }: { hours: number[]; peak: number | null; staffAtPeak: number | null }) {
  const used = hours.map((v, h) => (v > 0 ? h : -1)).filter((h) => h >= 0);
  const from = Math.min(10, ...(used.length ? used : [10]));
  const to = Math.max(22, ...(used.length ? used : [22]));
  const span = hours.slice(from, to + 1);
  const max = Math.max(...span, 0);
  return (
    <View style={styles.chartWrap}>
      <View style={styles.chart} accessible accessibilityLabel={peak === null ? 'No sales with a time yet' : `Busiest at ${hourLabel(peak)}`}>
        {span.map((v, i) => {
          const h = from + i;
          const on = h === peak;
          return (
            <View key={h} style={styles.col}>
              <View style={styles.colTrack}>
                <View style={[styles.colFill, { height: `${max > 0 ? Math.max(v > 0 ? 4 : 0, (v / max) * 100) : 0}%` }, on && styles.colPeak]} />
              </View>
              <Text style={[styles.colLabel, on && styles.colLabelOn]}>{h % 3 === 0 || on ? hourLabel(h).replace(' ', '') : ''}</Text>
            </View>
          );
        })}
      </View>
      {peak !== null ? (
        <Text style={styles.value}>
          Busiest at {hourLabel(peak)} ({formatMoney(hours[peak])})
          {staffAtPeak !== null ? ` · ${staffAtPeak} staff rostered then` : ''}
        </Text>
      ) : (
        <Text style={styles.muted}>Record sales during the day (not only at end of day) to see your busiest times.</Text>
      )}
    </View>
  );
}

/** Today / Week / Month / Year. */
export function RangeSwitch({ value, onChange }: { value: RangeId; onChange: (id: RangeId) => void }) {
  return (
    <View style={styles.switch} accessibilityRole="tablist">
      {(Object.keys(RANGE_LABELS) as RangeId[]).map((id) => {
        const on = id === value;
        return (
          <Pressable
            key={id}
            onPress={() => onChange(id)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            style={({ pressed }) => [styles.switchItem, on && styles.switchOn, pressed && styles.pressed]}>
            <Text style={[styles.switchText, on && styles.switchTextOn]}>{RANGE_LABELS[id]}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A label and value on one line (big = the headline number). */
export function Line({ label, value, tone, big }: { label: string; value: string; tone?: 'good' | 'bad' | 'warn'; big?: boolean }) {
  return (
    <View style={styles.line}>
      <Text style={[styles.lineLabel, big && styles.lineLabelBig]}>{label}</Text>
      <Text style={[styles.lineValue, big && styles.lineValueBig, tone === 'good' && { color: C.success }, tone === 'bad' && { color: C.danger }, tone === 'warn' && { color: C.warning }]}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  pressed: { opacity: 0.7 },
  muted: { color: C.textSecondary, fontSize: 13, lineHeight: 18 },
  value: { color: C.text, fontSize: 14, fontWeight: '600' },
  bar: { flexDirection: 'row', height: 14, borderRadius: 7, overflow: 'hidden', gap: 2 },
  barEmpty: { backgroundColor: C.border },
  typeRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4, paddingVertical: Spacing.two, minHeight: 52 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  swatch: { width: 12, height: 12, borderRadius: 6 },
  typeName: { color: C.text, fontSize: 15, fontWeight: '600' },
  right: { alignItems: 'flex-end', gap: 2 },
  amount: { color: C.text, fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  chartWrap: { gap: Spacing.two },
  chart: { flexDirection: 'row', alignItems: 'flex-end', height: 120, gap: 3 },
  col: { flex: 1, alignItems: 'center', gap: 4 },
  colTrack: { width: '100%', height: 100, justifyContent: 'flex-end', borderRadius: 4, backgroundColor: C.background },
  colFill: { width: '100%', borderRadius: 4, backgroundColor: C.accentSoft },
  colPeak: { backgroundColor: C.accent },
  colLabel: { color: C.textSecondary, fontSize: 9, height: 12 },
  colLabelOn: { color: C.accent, fontWeight: '700' },
  switch: { flexDirection: 'row', gap: Spacing.two },
  switchItem: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Radius.medium,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  switchOn: { backgroundColor: C.accent, borderColor: C.accent },
  switchText: { color: C.text, fontSize: 15, fontWeight: '600' },
  switchTextOn: { color: C.onAccent },
  line: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: Spacing.two, paddingVertical: 4 },
  lineLabel: { flex: 1, color: C.textSecondary, fontSize: 15 },
  lineLabelBig: { color: C.text, fontWeight: '700' },
  lineValue: { color: C.text, fontSize: 16, fontWeight: '700', fontVariant: ['tabular-nums'] },
  lineValueBig: { fontSize: 22 },
});
