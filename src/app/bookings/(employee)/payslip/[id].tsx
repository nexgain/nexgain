import { useState } from 'react';
import { Image } from 'expo-image';
import { Stack, useLocalSearchParams } from 'expo-router';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { downloadPayslip } from '@/systems/bookings/components/employee/payslip-pdf';
import { Card, Icon, IconBadge, Icons } from '@/systems/bookings/components/employee/ui';
import { EmployeeColors as C } from '@/constants/employee-theme';
import { Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { useCurrentEmployee } from '@/data/current-employee';
import { formatShortDate } from '@/data/employee-roster';
import { financialYearStart } from '@/data/contractor-invoices';
import { formatCurrency as money, formatHrs, usePayslipViews, type PayslipView } from '@/data/employee-payslips';
import { fromDateKey } from '@/data/shifts';
import { SUPER_STATUS_LABEL, superFor, superPaidDateKey, useSuperPayments } from '@/data/super-payments';
import { TAX_ESTIMATE_NOTE } from '@/data/tax';
import { businessUsesSuper } from '@/data/super-rules';
import { isUkBusiness, UK_TAX_NOTE } from '@/data/uk/wording';
import { useDesktopPageStyle } from '@/hooks/use-desktop';
import { balancesOf, extraRows, ordinaryHoursShown, overtimeHoursShown } from '@/components/leave/payslip-leave';
import { daysText, hoursText } from '@/data/leave/rules';
import { usePayslipExtras } from '@/data/leave/store';

// One payslip, exactly as it was approved. Download saves it as a PDF.
export default function PayslipScreen() {
  const desktopPage = useDesktopPageStyle('form');
  const { id } = useLocalSearchParams<{ id: string }>();
  const payslips = usePayslipViews();
  const payslip = payslips.find((p) => p.id === id);
  // Weekend / public holiday / leave lines and leave balances (only on payslips that have them).
  const extras = usePayslipExtras(payslip?.id);
  const balances = balancesOf(extras);
  const business = useBusiness();
  const superRecords = useSuperPayments();
  const me = useCurrentEmployee();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download() {
    if (!payslip || busy) return;
    setBusy(true);
    setError(null);
    try {
      await downloadPayslip(payslip, business, {
        name: me ? `${me.firstName} ${me.lastName}`.trim() : '',
        position: me?.role ?? '',
        employeeId: me?.employeeId ?? '',
      });
    } catch {
      setError('Sorry, the PDF couldn’t be made. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const header = (
    <Stack.Screen
      options={{
        title: 'Payslip',
        headerRight: () =>
          busy ? (
            <ActivityIndicator color={C.primary} />
          ) : (
            <Pressable
              onPress={download}
              disabled={!payslip}
              accessibilityRole="button"
              accessibilityLabel="Download payslip PDF"
              hitSlop={10}>
              <Icon name={{ ios: 'arrow.down.circle', android: 'download', web: 'download' }} color={C.primary} size={24} />
            </Pressable>
          ),
      }}
    />
  );

  if (!payslip) {
    return (
      <View style={[styles.screen, styles.centered]}>
        {header}
        <Text style={styles.muted}>This payslip couldn&apos;t be found.</Text>
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={[styles.content, desktopPage]}>
      {header}

      {busy && (
        <View style={styles.notice}>
          <ActivityIndicator color={C.primary} />
          <Text style={styles.noticeText}>Making your PDF…</Text>
        </View>
      )}
      {error && (
        <View style={[styles.notice, styles.noticeError]} accessibilityRole="alert">
          <Text style={[styles.noticeText, { color: C.danger }]}>{error}</Text>
        </View>
      )}

      <Card style={styles.periodCard}>
        <IconBadge name={Icons.calendar} />
        <View style={styles.flex}>
          <Text style={styles.periodRange}>{payslip.rangeLabel}</Text>
          <Text style={styles.muted}>
            {payslip.frequency} pay period{payslip.payrollLabel ? ` · ${payslip.payrollLabel}` : ''}
          </Text>
        </View>
        <View style={styles.paidCol}>
          <View style={[styles.paidBadge, !payslip.paid && { backgroundColor: C.primarySoft }]}>
            <Text style={[styles.paidText, !payslip.paid && { color: C.primary }]}>{payslip.paid ? 'Paid' : 'Processing'}</Text>
          </View>
          <Text style={styles.smallMuted}>{formatShortDate(payslip.paidAt)}</Text>
        </View>
      </Card>

      <Card style={styles.partiesCard}>
        <View style={styles.biz}>
          {business?.logo ? (
            <Image source={{ uri: business.logo }} style={styles.logo} contentFit="contain" accessibilityLabel="Business logo" />
          ) : (
            <View style={[styles.logo, styles.logoBlank]}>
              <Text style={styles.logoLetter}>{(business?.businessName ?? 'N').trim().charAt(0).toUpperCase()}</Text>
            </View>
          )}
          <Text style={styles.bizName} numberOfLines={2}>
            {business?.businessName ?? ''}
          </Text>
        </View>
        <View style={styles.person}>
          <Text style={styles.personName}>{me ? `${me.firstName} ${me.lastName}` : ''}</Text>
          <Text style={styles.smallMuted}>{me?.role || '—'}</Text>
          <Text style={styles.smallMuted}>ID: {me?.employeeId ?? '—'}</Text>
        </View>
      </Card>

      <View style={styles.summary}>
        <Summary label="Total Pay" value={money(payslip.totalEarnings)} />
        <Summary
          label="Total Hours"
          value={formatHrs(payslip.totalHours)}
          sub={`${formatHrs(payslip.overtimeHours)} hrs overtime`}
        />
        <Summary label="Avg. Hourly Rate" value={payslip.avgHourlyRate === null ? '—' : money(payslip.avgHourlyRate)} />
      </View>

      <Text style={styles.sectionTitle}>Earnings</Text>
      <Card style={styles.tableCard}>
        <Row cells={['Description', 'Hours', 'Rate', 'Amount']} head />
        <Row cells={['Ordinary Hours', formatHrs(ordinaryHoursShown(payslip.ordinaryHours, extras)), rate(payslip, payslip.ordinaryRate), money(payslip.ordinaryPay)]} />
        <Row
          cells={[
            'Overtime',
            formatHrs(overtimeHoursShown(payslip.overtimeHours, extras)),
            payslip.salaried ? '—' : rate(payslip, payslip.overtimeRate),
            money(payslip.overtimePay),
          ]}
        />
        {extraRows(extras).map((r) => (
          <Row key={r.label} cells={[r.label, r.hours, r.rate, money(r.amount)]} />
        ))}
        <Row cells={['Allowances', '—', '—', money(payslip.allowances)]} />
        <Row cells={['Total Earnings', formatHrs(payslip.totalHours), '', money(payslip.totalEarnings)]} total />
      </Card>

      <Text style={styles.sectionTitle}>Deductions</Text>
      <Card style={styles.tableCard}>
        <Row cells={['Description', 'Amount']} head />
        {isUkBusiness(business) ? (
          // United Kingdom: PAYE income tax and employee National Insurance on separate lines.
          <>
            <Row cells={[`Income tax (PAYE${payslip.record.taxCode ? `, ${payslip.record.taxCode}` : ''}${payslip.record.taxPeriod ? ` ${payslip.record.taxPeriod}` : ''})`, money(payslip.tax)]} />
            <Row cells={['Employee National Insurance', money(payslip.record.employeeNi)]} />
          </>
        ) : (
          <Row cells={['PAYG Tax', money(payslip.tax)]} />
        )}
        <Row cells={['Other Deductions', money(payslip.otherDeductions)]} />
        <Row cells={['Total Deductions', money(payslip.totalDeductions)]} total />
        {isUkBusiness(business) && (
          <Text style={[styles.smallMuted, styles.superNote]}>
            Employer National Insurance: {money(payslip.record.employerNi)} (paid by your employer on top of your pay, not taken from it).
          </Text>
        )}
        <Text style={[styles.smallMuted, styles.superNote]}>{isUkBusiness(business) ? UK_TAX_NOTE : TAX_ESTIMATE_NOTE}</Text>
      </Card>

      {businessUsesSuper(business) && <SuperSection payslip={payslip} payslips={payslips} records={superRecords} fyStartMonth={business?.financialYearStartMonth ?? 7} fund={me?.superFund ?? ''} />}

      {balances && (
        <>
          <Text style={styles.sectionTitle}>Leave balances</Text>
          <Card style={styles.tableCard}>
            <Row cells={['Leave', 'Balance']} head />
            <Row cells={['Annual leave', `${hoursText(balances.annual)} (${daysText(balances.annual)})`]} />
            <Row cells={['Sick & carer’s leave', `${hoursText(balances.sick)} (${daysText(balances.sick)})`]} />
            <Text style={[styles.smallMuted, styles.superNote]}>After this pay, once it’s marked as paid.</Text>
          </Card>
        </>
      )}

      <View style={styles.netBox}>
        <Text style={styles.netLabel}>Net Pay</Text>
        <Text style={styles.netValue}>{money(payslip.net)}</Text>
      </View>
    </ScrollView>
  );
}

/**
 * Super for this pay period: how much, whether it's been paid into the fund
 * yet, and the total paid so far this financial year (up to this payslip).
 */
function SuperSection({
  payslip,
  payslips,
  records,
  fyStartMonth,
  fund,
}: {
  payslip: PayslipView;
  payslips: PayslipView[];
  records: ReturnType<typeof useSuperPayments>;
  fyStartMonth: number;
  fund: string;
}) {
  const own = superFor(records, payslip.record.payRunId, payslip.record.employeeId);
  const payDateKey = payslip.record.payDate ?? payslip.record.periodEnd;
  const fyStart = financialYearStart(fromDateKey(payDateKey), fyStartMonth);
  const paidYtd = payslips
    .filter((p) => (p.record.payDate ?? p.record.periodEnd) >= fyStart && p.record.periodStart <= payslip.record.periodStart)
    .map((p) => superFor(records, p.record.payRunId, p.record.employeeId))
    .reduce((sum, s) => sum + (s?.status === 'paid' ? s.superAmount : 0), 0);
  const paidDate = own ? superPaidDateKey(own) : null;
  const status = own ? SUPER_STATUS_LABEL[own.status] : payslip.super > 0 ? 'Unpaid' : '—';
  const percent = own ? `${Math.round(own.superRate * 10000) / 100}%` : null;

  const rows: [string, string][] = [
    [`Super for this period${percent ? ` (${percent})` : ''}`, money(payslip.super)],
    ['Super paid this period', money(own?.status === 'paid' ? own.superAmount : 0)],
    ['Super paid year to date', money(Math.round(paidYtd * 100) / 100)],
    ['Super fund', fund || 'Not added yet'],
    [
      'Status',
      own?.status === 'paid' && paidDate
        ? `Paid ${formatShortDate(fromDateKey(paidDate))}`
        : own && own.status !== 'paid'
          ? `${status} · due ${formatShortDate(fromDateKey(own.dueDate))}`
          : status,
    ],
  ];

  return (
    <>
      <Text style={styles.sectionTitle}>Superannuation</Text>
      <Card style={styles.tableCard}>
        {rows.map(([label, value], i) => (
          <View key={label} style={[styles.row, i === rows.length - 1 && styles.lastRow]}>
            <Text style={[styles.cell, styles.descCol]}>{label}</Text>
            <Text style={[styles.cell, i < 3 && styles.bold, styles.superValue]} numberOfLines={2}>
              {value}
            </Text>
          </View>
        ))}
        <Text style={[styles.smallMuted, styles.superNote]}>
          Paid by your employer into your super fund, on top of your pay. It isn&apos;t taken out of your net pay.
          {!fund ? ' Add your super fund in My Profile.' : ''}
        </Text>
      </Card>
    </>
  );
}

function rate(p: PayslipView, value: number) {
  return p.salaried ? `${money(value)}/yr` : `${money(value)}/hr`;
}

function Summary({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <View style={styles.summaryItem}>
      <Text style={styles.summaryLabel}>{label}</Text>
      <Text style={styles.summaryValue} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      {sub ? <Text style={styles.summarySub}>{sub}</Text> : null}
    </View>
  );
}

function Row({ cells, head, total }: { cells: string[]; head?: boolean; total?: boolean }) {
  const wide = cells.length === 4;
  return (
    <View style={[styles.row, total && styles.totalRow]}>
      {cells.map((c, i) => (
        <Text
          key={i}
          style={[
            head ? styles.headCell : styles.cell,
            total && styles.bold,
            i === 0 ? styles.descCol : !wide ? styles.amountCol : i === 1 ? styles.hoursCol : styles.numCol,
          ]}
          numberOfLines={i === 0 ? 2 : 1}>
          {c}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: C.background,
  },
  centered: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    padding: Spacing.four - 4,
    gap: Spacing.three,
    paddingBottom: Spacing.five,
  },
  flex: {
    flex: 1,
  },
  bold: {
    fontWeight: '700',
  },
  muted: {
    color: C.textSecondary,
    fontSize: 14,
  },
  smallMuted: {
    color: C.textSecondary,
    fontSize: 12,
  },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    padding: Spacing.three - 4,
    borderRadius: Radius.medium,
    backgroundColor: C.primarySoft,
  },
  noticeError: {
    backgroundColor: C.dangerSoft,
  },
  noticeText: {
    flex: 1,
    color: C.text,
    fontSize: 14,
  },
  periodCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three - 4,
    padding: Spacing.three,
  },
  periodRange: {
    color: C.text,
    fontSize: 16,
    fontWeight: '700',
  },
  paidCol: {
    alignItems: 'flex-end',
    gap: 4,
  },
  paidBadge: {
    paddingHorizontal: Spacing.two,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: C.successSoft,
  },
  paidText: {
    color: C.success,
    fontSize: 12,
    fontWeight: '700',
  },
  partiesCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    padding: Spacing.three,
  },
  biz: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two + 2,
  },
  logo: {
    width: 44,
    height: 44,
    borderRadius: 10,
  },
  logoBlank: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.primarySoft,
  },
  logoLetter: {
    color: C.primary,
    fontSize: 20,
    fontWeight: '700',
  },
  bizName: {
    flex: 1,
    color: C.text,
    fontSize: 15,
    fontWeight: '700',
  },
  person: {
    flex: 1,
    alignItems: 'flex-end',
    gap: 2,
  },
  personName: {
    color: C.text,
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'right',
  },
  summary: {
    flexDirection: 'row',
    gap: Spacing.two,
    padding: Spacing.three,
    borderRadius: 16,
    backgroundColor: C.successSoft,
  },
  summaryItem: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  summaryLabel: {
    color: C.success,
    fontSize: 12,
    textAlign: 'center',
  },
  summaryValue: {
    color: C.success,
    fontSize: 19,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  summarySub: {
    color: C.success,
    fontSize: 11,
    textAlign: 'center',
  },
  sectionTitle: {
    color: C.text,
    fontSize: 16,
    fontWeight: '700',
    marginBottom: -Spacing.two,
  },
  tableCard: {
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingVertical: Spacing.two + 2,
    borderBottomWidth: 1,
    borderBottomColor: C.divider,
  },
  totalRow: {
    borderBottomWidth: 0,
    borderTopWidth: 1,
    borderTopColor: C.border,
  },
  headCell: {
    color: C.textSecondary,
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  cell: {
    color: C.text,
    fontSize: 14,
    fontVariant: ['tabular-nums'],
  },
  descCol: {
    flex: 1,
  },
  hoursCol: {
    width: 44,
    textAlign: 'right',
  },
  numCol: {
    width: 86,
    textAlign: 'right',
  },
  amountCol: {
    width: 110,
    textAlign: 'right',
  },
  lastRow: {
    borderBottomWidth: 0,
  },
  superValue: {
    flexShrink: 1,
    textAlign: 'right',
  },
  superNote: {
    paddingTop: Spacing.one,
    paddingBottom: Spacing.two,
  },
  netBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: Spacing.three + 4,
    borderRadius: 16,
    backgroundColor: C.success,
  },
  netLabel: {
    color: C.onPrimary,
    fontSize: 16,
    fontWeight: '600',
  },
  netValue: {
    color: C.onPrimary,
    fontSize: 28,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
});
