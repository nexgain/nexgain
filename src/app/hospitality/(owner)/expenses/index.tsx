import { useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Button, Card, EmptyState, goBack, Icon, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useContractorInvoices } from '@/data/contractor-invoices';
import { formatShortDate } from '@/data/employee-roster';
import { useEmployees } from '@/data/employees';
import { useExpenses } from '@/data/finance';
import { useDocs } from '@/data/invoices';
import { formatMoney, usePayslipRecords } from '@/data/payroll';
import { router } from '@/lib/nav';
import { useSales } from '@/systems/hospitality/data/menu';
import {
  categoryName,
  expensesIn,
  getRevenue,
  loadCustomCategories,
  moneySummary,
  PAYMENT_METHODS,
  PERIOD_LABELS,
  periodRange,
  spendingByCategory,
  type Period,
} from '@/systems/hospitality/data/profit';

const PERIODS: Period[] = ['week', 'month', 'year'];

// Expenses (NexGain Hospitality): everything the business pays for, so profit
// can be worked out. At the top: Revenue, Expenses, Profit (green or red) and
// the profit margin for This Week / This Month / This Year, and spending by
// category. Then every expense: added by hand ("+ Add Expense"), supplier
// invoices marked paid, wages from payroll, and later the business bank / card.
export default function HospitalityExpensesScreen() {
  const { from } = useLocalSearchParams<{ from?: string }>();
  const expenses = useExpenses();
  const payslips = usePayslipRecords();
  const employees = useEmployees();
  const sales = useSales();
  const docs = useDocs();
  const [period, setPeriod] = useState<Period>('month');

  useFocusEffect(
    useCallback(() => {
      loadCustomCategories();
    }, []),
  );

  const range = periodRange(period);
  const revenue = getRevenue(range, { sales, docs });
  const contractorInvoices = useContractorInvoices();
  const spent = expensesIn(range, { expenses, payslips, employees, contractorInvoices }).sort((a, b) => b.date.getTime() - a.date.getTime());
  const summary = moneySummary(revenue, spent);
  const categories = spendingByCategory(spent);
  const biggest = categories[0]?.amount ?? 0;
  const method = (id: string | null | undefined) => PAYMENT_METHODS.find((m) => m.id === id)?.label;

  return (
    <OwnerScreen>
      <PageHeader title="Expenses" subtitle="What the business pays for, and the profit it makes." onBack={() => goBack(from === 'dashboard' ? '/hospitality/dashboard' : '/hospitality/menu')} />
      <Button label="+ Add Expense" onPress={() => router.push('/hospitality/expenses/edit' as Href)} />

      {/* This Week / This Month / This Year: big, easy buttons. */}
      <View style={styles.periods} accessibilityRole="tablist">
        {PERIODS.map((p) => {
          const on = p === period;
          return (
            <Pressable
              key={p}
              onPress={() => setPeriod(p)}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              style={({ pressed }) => [styles.period, on && styles.periodOn, pressed && styles.pressed]}>
              <Text style={[styles.periodText, on && styles.periodTextOn]}>{PERIOD_LABELS[p]}</Text>
            </Pressable>
          );
        })}
      </View>

      <Card title={PERIOD_LABELS[period]} icon={OwnerIcons.money}>
        <Line label="Revenue (money coming in)" value={formatMoney(summary.revenue)} />
        <Line label="Expenses (money going out)" value={formatMoney(summary.expenses)} />
        <View style={styles.divider} />
        <Line label="Profit" value={formatMoney(summary.profit)} tone={summary.profit >= 0 ? 'good' : 'bad'} big />
        <Line
          label="Profit margin"
          value={summary.margin === null ? '—' : `${summary.margin}%`}
          tone={summary.margin === null ? undefined : summary.margin >= 0 ? 'good' : 'bad'}
        />
        {summary.revenue === 0 && <Text style={styles.muted}>No sales recorded yet for this period, so there’s no margin to show.</Text>}
      </Card>

      <Card title="Spending by category">
        {categories.length === 0 ? (
          <Text style={styles.muted}>Nothing spent yet in this period.</Text>
        ) : (
          categories.map((c) => (
            <View key={c.category} style={styles.barRow} accessible accessibilityLabel={`${c.category}: ${formatMoney(c.amount)}`}>
              <View style={styles.barHead}>
                <Text style={styles.barLabel}>{c.category}</Text>
                <Text style={styles.barAmount}>{formatMoney(c.amount)}</Text>
              </View>
              <View style={styles.barTrack}>
                <View style={[styles.barFill, { width: `${biggest > 0 ? Math.max(3, (c.amount / biggest) * 100) : 0}%` }]} />
              </View>
            </View>
          ))
        )}
      </Card>

      <Card title={`Expenses (${spent.length})`}>
        {spent.length === 0 ? (
          <EmptyState icon={OwnerIcons.receipt} message="No expenses in this period. Tap + Add Expense to add one." />
        ) : (
          spent.map((e, i) => {
            const editable = e.source === 'expense' && e.expense;
            const body = (
              <>
                <View style={styles.flex}>
                  <Text style={styles.name} numberOfLines={1}>
                    {e.expense?.payee || e.title}
                  </Text>
                  <Text style={styles.muted} numberOfLines={1}>
                    {[categoryName(e.category), formatShortDate(e.date), e.source === 'payroll' ? 'From payroll' : e.source === 'contractor' ? 'Contractor invoice' : method(e.expense?.paymentMethod)].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                <Text style={styles.amount}>{formatMoney(e.amount)}</Text>
                {editable && <Icon name={OwnerIcons.chevron} color={C.textSecondary} size={14} />}
              </>
            );
            return editable ? (
              <Pressable
                key={e.id}
                onPress={() => router.push({ pathname: '/hospitality/expenses/edit', params: { id: e.expense!.id } } as Href)}
                accessibilityRole="button"
                style={({ pressed }) => [styles.row, i > 0 && styles.rowDivider, pressed && styles.pressed]}>
                {body}
              </Pressable>
            ) : (
              <View key={e.id} style={[styles.row, i > 0 && styles.rowDivider]}>
                {body}
              </View>
            );
          })
        )}
      </Card>
    </OwnerScreen>
  );
}

function Line({ label, value, tone, big }: { label: string; value: string; tone?: 'good' | 'bad'; big?: boolean }) {
  return (
    <View style={styles.line}>
      <Text style={[styles.lineLabel, big && styles.lineLabelBig]}>{label}</Text>
      <Text style={[styles.lineValue, big && styles.lineValueBig, tone === 'good' && styles.good, tone === 'bad' && styles.bad]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  pressed: { opacity: 0.7 },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  periods: { flexDirection: 'row', gap: Spacing.two },
  period: { flex: 1, minHeight: 52, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  periodOn: { backgroundColor: C.accent, borderColor: C.accent },
  periodText: { color: C.text, fontSize: 16, fontWeight: '700' },
  periodTextOn: { color: C.onAccent },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two, paddingVertical: 4 },
  lineLabel: { color: C.textSecondary, fontSize: 16, flex: 1 },
  lineLabelBig: { color: C.text, fontWeight: '700', fontSize: 18 },
  lineValue: { color: C.text, fontSize: 17, fontWeight: '700', fontVariant: ['tabular-nums'] },
  lineValueBig: { fontSize: 24, fontWeight: '800' },
  good: { color: C.success },
  bad: { color: C.danger },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: C.border, marginVertical: Spacing.one },
  barRow: { gap: 6, paddingVertical: 4 },
  barHead: { flexDirection: 'row', justifyContent: 'space-between', gap: Spacing.two },
  barLabel: { color: C.text, fontSize: 15, fontWeight: '600', flex: 1 },
  barAmount: { color: C.text, fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  barTrack: { height: 14, borderRadius: 7, backgroundColor: C.accentSoft, overflow: 'hidden' },
  barFill: { height: 14, borderRadius: 7, backgroundColor: C.accent },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two + 2, minHeight: 60 },
  rowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  name: { color: C.text, fontSize: 16, fontWeight: '700' },
  amount: { color: C.text, fontSize: 16, fontWeight: '800', fontVariant: ['tabular-nums'] },
});
