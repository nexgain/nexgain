// NexGain Real Estate: Money.
//   This financial year: fees earned (settled sales; agencies: the agency's
//   share), expenses (the linked bank account and expenses typed in, the same
//   as the Transactions page) and profit.
//   GST owed this quarter with the BAS due date (the existing GST feature).
//   Expenses by type, sorted by NexGain from the bank account into the real
//   estate categories (property advertising, car and fuel, licence and
//   insurance, photos and signboards, phone and software, other).
//   "+ Receipt" (the existing receipt capture).
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { GstTile } from '@/components/owner/gst-tile';
import { useAddReceipt } from '@/components/owner/receipt-ui';
import { ActionRow, Card, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { transactionItems, useBankAccounts, useBankTransactions } from '@/data/bank';
import { useExpenses } from '@/data/finance';
import { spendingByGroup } from '@/data/money-sorting';
import { formatMoney, usePayslipRecords } from '@/data/payroll';
import { router } from '@/lib/nav';

import { reStyles as s } from '../components/re-ui';
import { agencyShareIn, feesIn, financialYearRange } from '../data/numbers';
import { useRealEstate } from '../data/realestate';

export function RealEstateMoneyScreen() {
  const business = useBusiness();
  const re = useRealEstate();
  const agency = re.settings.mode === 'agency';
  const fy = financialYearRange(new Date(), business?.financialYearStartMonth ?? 7);
  const items = transactionItems(useBankTransactions(), useBankAccounts(), useExpenses());
  const payslips = usePayslipRecords();
  const { add: addReceipt, busy: addingReceipt, error: receiptError } = useAddReceipt();

  // Wages paid through payroll this year (agencies), for when there's no bank feed to see them.
  const bankHasWages = items.some((i) => i.amount < 0 && /wages/i.test(i.category ?? ''));
  const payrollWages = !agency || bankHasWages
    ? 0
    : Math.round(payslips.filter((p) => (p.payDate ?? p.periodEnd) >= fy.start && (p.payDate ?? p.periodEnd) < fy.end).reduce((t, p) => t + p.gross + p.super, 0) * 100) / 100;
  const groups = spendingByGroup(items, fy.startDate, fy.endDate, payrollWages);
  const expenses = Math.round(groups.reduce((t, g) => t + g.total, 0) * 100) / 100;
  const fees = agency ? agencyShareIn(re.listings, re.commissions, fy.start, fy.end) : { ...feesIn(re.listings, fy.start, fy.end), fees: 0 };
  const profit = Math.round((fees.total - expenses) * 100) / 100;

  return (
    <OwnerScreen>
      <PageHeader title="Money" subtitle={`This financial year (from ${new Date(fy.startDate).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })})`} />

      <View style={s.card}>
        <Line label={agency ? 'Agency commission (your share)' : 'Fees earned'} value={formatMoney(fees.total)} />
        {agency ? <Text style={s.small}>From {formatMoney(fees.fees)} in agency fees on {fees.sales} settled sale{fees.sales === 1 ? '' : 's'}.</Text> : <Text style={s.small}>{fees.sales} settled sale{fees.sales === 1 ? '' : 's'}.</Text>}
        <Line label="Expenses" value={`−${formatMoney(expenses)}`} warn />
        <View style={s.divider} />
        <Line label="Profit" value={formatMoney(profit)} strong />
      </View>

      <GstTile />

      <View style={[s.row, styles.sectionRow]}>
        <Text style={[s.section, s.flex]}>Expenses by type</Text>
        <Pressable onPress={() => addReceipt()} disabled={addingReceipt} accessibilityRole="button" style={({ pressed }) => [styles.receipt, pressed && s.pressed]}>
          <Text style={styles.receiptText}>{addingReceipt ? 'Adding…' : '+ Receipt'}</Text>
        </Pressable>
      </View>
      {receiptError ? <Text style={s.danger}>{receiptError}</Text> : null}
      <View style={s.listCard}>
        {groups.length === 0 ? (
          <Text style={[s.muted, styles.empty]}>No expenses yet this year. Link your bank account (More › Integrations) and NexGain sorts your spending into these types.</Text>
        ) : (
          groups.map((g, i) => (
            <Pressable
              key={g.group.id}
              onPress={() => router.navigate({ pathname: '/spending/[group]', params: { group: g.group.id } } as never)}
              accessibilityRole="button"
              style={({ pressed }) => [styles.group, i > 0 && s.divider, pressed && s.pressed]}>
              <Text style={[s.body, s.flex]}>{g.group.name}</Text>
              <Text style={s.title}>{formatMoney(g.total, { cents: false })}</Text>
            </Pressable>
          ))
        )}
      </View>
      <Text style={s.muted}>Fees come straight from your settled sales. Expenses come from your linked bank account and the expenses you add.</Text>

      <Card>
        <ActionRow icon={OwnerIcons.card} label="Transactions" onPress={() => router.navigate('/transactions')} />
        <ActionRow icon={OwnerIcons.receipt} label="Add an expense" onPress={() => router.navigate('/expenses/edit' as never)} showDivider />
      </Card>
    </OwnerScreen>
  );
}

function Line({ label, value, warn, strong }: { label: string; value: string; warn?: boolean; strong?: boolean }) {
  return (
    <View style={s.row}>
      <Text style={[strong ? styles.strong : s.body, s.flex]}>{label}</Text>
      <Text style={[strong ? styles.strong : s.title, warn && s.warn]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  sectionRow: { marginTop: Spacing.one },
  strong: { color: C.text, fontSize: 17, fontWeight: '800' },
  receipt: { minHeight: 36, paddingHorizontal: Spacing.three - 4, borderRadius: 18, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, justifyContent: 'center' },
  receiptText: { color: C.text, fontSize: 13, fontWeight: '600' },
  group: { flexDirection: 'row', alignItems: 'center', paddingVertical: Spacing.three - 4, minHeight: 44 },
  empty: { paddingVertical: Spacing.three },
});
