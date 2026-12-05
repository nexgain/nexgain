import { useCallback, useState } from 'react';
import { useFocusEffect, type Href } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { NeedsReviewCard } from '@/components/owner/money-review';
import { Segmented } from '@/components/owner/invoices-ui';
import { Button, Card, EmptyState, Icon, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { formatShortDate } from '@/data/employee-roster';
import { useMoneyFeed } from '@/data/money-sorting';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';
import { loadCustomCategories } from '@/systems/hospitality/data/profit';
import { Line } from '@/systems/leisure/components/owner/leisure-ui';
import { leisureCategoryLabel } from '@/systems/leisure/data/labels';
import { leisureCategoryName, outgoingsByCategory } from '@/systems/leisure/data/money';
import type { RangeId } from '@/systems/leisure/data/sales';
import { useLeisureNumbers } from '@/systems/leisure/data/use-numbers';

type Period = Extract<RangeId, 'week' | 'month' | 'year'>;
const PERIODS: { value: Period; label: string }[] = [
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'year', label: 'Year' },
];

// The Money tab (NexGain Entertainment & Leisure): money in, money out, profit
// and profit margin; outgoings by category with their % of income; every
// outgoing (added by hand with a receipt photo, wages from payroll, paid
// contractor invoices); and the business bank account's recent payments,
// sorted by the AI (the same Transactions, bank linking and invoice matching
// as the other systems).
export default function LeisureMoneyScreen() {
  const [period, setPeriod] = useState<Period>('month');
  const n = useLeisureNumbers(period);
  const feed = useMoneyFeed();
  const categories = outgoingsByCategory(n.spent, n.income);
  const biggest = categories[0]?.amount ?? 0;
  const recent = [...n.spent].sort((a, b) => b.date.getTime() - a.date.getTime()).slice(0, 12);
  const bankOut = feed.transactions.filter((t) => t.amount < 0).slice(0, 8);

  useFocusEffect(
    useCallback(() => {
      loadCustomCategories();
    }, []),
  );

  return (
    <OwnerScreen>
      <PageHeader title="Money" subtitle="Money in, money out, and the profit you make." />
      <Button label="+ Add expense" onPress={() => router.push('/leisure/expenses/edit' as Href)} />
      <Segmented options={PERIODS} value={period} onChange={setPeriod} />

      <Card title={n.range.label} icon={OwnerIcons.money}>
        <Line label="Money in" value={formatMoney(n.income)} />
        <Line label="Money out" value={formatMoney(n.outgoings)} />
        <View style={styles.rule} />
        <Line label="Profit" value={formatMoney(n.profit)} tone={n.profit >= 0 ? 'good' : 'bad'} big />
        <Line label="Profit margin" value={n.margin === null ? '—' : `${n.margin}%`} tone={n.margin === null ? undefined : n.margin >= 0 ? 'good' : 'bad'} />
        <Line label="Wages as % of income" value={n.wagesPercent === null ? '—' : `${n.wagesPercent}%`} tone={n.wagesPercent !== null && n.wagesPercent > 35 ? 'warn' : undefined} />
        {n.income === 0 && <Text style={styles.muted}>No income recorded yet for this period, so there’s no margin to show.</Text>}
      </Card>

      <Card title="Outgoings by type">
        {categories.length === 0 ? (
          <Text style={styles.muted}>Nothing spent yet in this period.</Text>
        ) : (
          categories.map((c) => (
            <View key={c.category} style={styles.barRow} accessible accessibilityLabel={`${c.category}: ${formatMoney(c.amount)}${c.share !== null ? `, ${c.share}% of income` : ''}`}>
              <View style={styles.barHead}>
                <Text style={styles.barLabel}>{c.category}</Text>
                <Text style={styles.barAmount}>
                  {formatMoney(c.amount)}
                  {c.share !== null ? <Text style={styles.muted}> · {c.share}%</Text> : null}
                </Text>
              </View>
              <View style={styles.barTrack}>
                <View style={[styles.barFill, { width: `${biggest > 0 ? Math.max(3, (c.amount / biggest) * 100) : 0}%` }]} />
              </View>
            </View>
          ))
        )}
        <Text style={styles.muted}>% is each type’s share of your income. Add your own types when you add an expense.</Text>
      </Card>

      {/* "Needs review": anything the AI wasn't sure about (money in and out). */}
      <NeedsReviewCard feed={feed} />

      <Card title="Recent bank payments" icon={OwnerIcons.bank}>
        {!feed.connected ? (
          <>
            <Text style={styles.muted}>Link your business bank account on the Transactions page and NexGain sorts every payment for you (rent, power, repairs, prizes...).</Text>
            <Button label="Open Transactions" variant="secondary" onPress={() => router.navigate('/transactions')} />
          </>
        ) : bankOut.length === 0 ? (
          <Text style={styles.muted}>No payments out yet.</Text>
        ) : (
          <View>
            {bankOut.map((t, i) => (
              <Pressable
                key={t.id}
                onPress={() => router.push({ pathname: '/transaction/[id]', params: { id: t.id } } as Href)}
                accessibilityRole="button"
                style={({ pressed }) => [styles.row, i > 0 && styles.divider, pressed && styles.pressed]}>
                <View style={styles.flex}>
                  <Text style={styles.name} numberOfLines={1}>
                    {t.merchant || t.description}
                  </Text>
                  <Text style={styles.muted}>
                    {leisureCategoryLabel(leisureCategoryName(t.category))} · {formatShortDate(new Date(`${t.date}T12:00:00`))}
                  </Text>
                </View>
                <Text style={styles.amount}>{formatMoney(-t.amount)}</Text>
                <Icon name={OwnerIcons.chevron} color={C.textSecondary} size={12} />
              </Pressable>
            ))}
            <Pressable onPress={() => router.navigate('/transactions')} accessibilityRole="button" hitSlop={8}>
              <Text style={styles.link}>All transactions</Text>
            </Pressable>
          </View>
        )}
      </Card>

      <Card title="Outgoings this period" icon={OwnerIcons.receipt}>
        {recent.length === 0 ? (
          <EmptyState icon={OwnerIcons.receipt} message="No outgoings yet. Tap + Add expense to add one (you can snap the receipt too)." />
        ) : (
          <View>
            {recent.map((e, i) => {
              const editable = e.source === 'expense' && e.expense;
              const open = editable
                ? () => router.push({ pathname: '/leisure/expenses/edit', params: { id: e.id } } as Href)
                : e.source === 'payroll'
                  ? () => router.navigate('/payroll')
                  : e.source === 'contractor' && e.docId
                    ? () => router.push({ pathname: '/team-invoice/[id]', params: { id: e.docId! } })
                    : undefined;
              return (
                <Pressable
                  key={e.id}
                  onPress={open}
                  disabled={!open}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.row, i > 0 && styles.divider, pressed && styles.pressed]}>
                  <View style={styles.flex}>
                    <Text style={styles.name} numberOfLines={1}>
                      {e.expense?.payee || e.title}
                    </Text>
                    <Text style={styles.muted} numberOfLines={1}>
                      {[leisureCategoryName(e.category), formatShortDate(e.date), e.source === 'payroll' ? 'From payroll' : e.expense?.receiptPath ? 'Receipt saved' : null].filter(Boolean).join(' · ')}
                    </Text>
                  </View>
                  <Text style={styles.amount}>{formatMoney(e.amount)}</Text>
                  {open && <Icon name={OwnerIcons.chevron} color={C.textSecondary} size={12} />}
                </Pressable>
              );
            })}
          </View>
        )}
      </Card>
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  pressed: { opacity: 0.7 },
  muted: { color: C.textSecondary, fontSize: 13, lineHeight: 18 },
  rule: { height: 1, backgroundColor: C.border, marginVertical: 4 },
  link: { color: C.accent, fontSize: 14, fontWeight: '700', paddingTop: Spacing.two },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4, paddingVertical: Spacing.two, minHeight: 52 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  name: { color: C.text, fontSize: 15, fontWeight: '600' },
  amount: { color: C.text, fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  barRow: { gap: 6, paddingVertical: 4 },
  barHead: { flexDirection: 'row', justifyContent: 'space-between', gap: Spacing.two },
  barLabel: { flex: 1, color: C.text, fontSize: 15, fontWeight: '600' },
  barAmount: { color: C.text, fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  barTrack: { height: 10, borderRadius: Radius.small ?? 5, backgroundColor: C.background, overflow: 'hidden' },
  barFill: { height: '100%', backgroundColor: C.accent, borderRadius: 5 },
});
