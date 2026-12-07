// NexGain Real Estate agencies (owner): Payroll & Super (/realestate/payroll-super,
// a tab). One page for paying the team, using the same payroll and super as the
// other systems:
//   This pay run   gross, tax, super and take-home for everyone on payroll, and
//                  "Open payroll" (the shared payroll page: approve, bank file, STP).
//   Commission due this pay run  settled sales to approve into this pay run.
//   On payroll     only the people paid through payroll, with how they're paid:
//                    Salary / wage only (hourly, part-time, casual, salary)
//                    Salary / wage + commission (retainer: wage AND commission)
//                    Commission-only employee (an employee under the award,
//                      so payroll, super and leave on their commission)
//                  and what they get this pay run (pay and super).
//   Paid by invoice  ABN contractors (commission-only contractors): never payroll
//                  or super; they're on the Contractors page and invoice you.
//   Super          super this pay run and this quarter, and "Open Super"
//                  (pay it through the clearing house, as in the other systems).
import { StyleSheet, Text, View } from 'react-native';

import { Badge, Button, Card, EmptyState, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { useClockSessions } from '@/data/clock-records';
import { isContractor, useEmployees, type Employee } from '@/data/employees';
import { quarterOf } from '@/data/gst';
import { usePayRuns } from '@/data/pay-runs';
import { calculatePayLines, formatMoney, getSchedulePayPeriods, payTotals, usePayslipRecords, usePayStatuses, type PayLine } from '@/data/payroll';
import { router } from '@/lib/nav';
import { StpBanner } from '@/modules/stp';

import { CommissionDueCard } from '../components/commission-due-card';
import { reStyles as s } from '../components/re-ui';
import { PAY_TYPE_LABEL, useRealEstate, type Agent } from '../data/realestate';

type Person = { employee: Employee; agent: Agent | null; line: PayLine | null };

const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fullName = (e: Employee) => `${e.firstName} ${e.lastName}`.trim();

/** How someone on payroll is paid, in a few words. */
function payText(p: Person) {
  if (p.agent && p.agent.payType !== 'wage') {
    return p.agent.payType === 'retainer' ? `${PAY_TYPE_LABEL.retainer} (${formatMoney(p.agent.retainerWeekly, { cents: false })}/wk)` : PAY_TYPE_LABEL[p.agent.payType];
  }
  const basis = p.employee.payType === 'salary' ? 'Salary' : `${p.employee.employmentType || 'Hourly'} wage`;
  return p.agent ? `${PAY_TYPE_LABEL.wage}: ${basis.toLowerCase()}` : basis;
}

export function PayrollSuperScreen() {
  const re = useRealEstate();
  const employees = useEmployees();
  const sessions = useClockSessions();
  usePayRuns();
  const payslips = usePayslipRecords();
  const now = new Date();
  const period = getSchedulePayPeriods(now, 1)[0]!;
  const statuses = usePayStatuses(period.id);
  // The same pay as the Payroll page (wages, retainers, approved commission, leave, penalty rates).
  const lines = calculatePayLines(employees, sessions, period, statuses, now, payslips);
  const totals = payTotals(lines);
  const lineOf = (id: string) => lines.find((l) => l.employee.id === id) ?? null;

  const staff = employees.filter((e) => e.status !== 'inactive');
  const agentOf = (id: string) => re.agents.find((a) => a.employeeId === id && a.active) ?? null;
  const people: Person[] = staff.map((e) => ({ employee: e, agent: agentOf(e.id), line: lineOf(e.id) }));
  const byInvoice = people.filter((p) => isContractor(p.employee) || p.agent?.payType === 'contractor');
  const onPayroll = people.filter((p) => !byInvoice.includes(p));
  const unlinked = re.agents.filter((a) => a.active && !a.employeeId && a.payType !== 'contractor');
  const approved = onPayroll.filter((p) => p.line && p.line.status !== 'Pending').length;

  // Super this quarter, from approved payslips.
  const q = quarterOf(now);
  const qStart = key(q.start);
  const qEnd = key(q.end);
  const superQuarter = Math.round(payslips.filter((p) => (p.payDate ?? p.periodEnd) >= qStart && (p.payDate ?? p.periodEnd) < qEnd).reduce((t, p) => t + p.super, 0) * 100) / 100;

  return (
    <OwnerScreen>
      <PageHeader title="Payroll & Super" subtitle={`${period.label} · only the people paid through payroll`} />
      {/* Single Touch Payroll reminders (Australia only). */}
      <StpBanner />

      <Card title="This pay run" icon={OwnerIcons.money}>
        <View style={styles.grid}>
          <Stat label="Gross pay" value={formatMoney(totals.gross, { cents: false })} />
          <Stat label="Tax" value={formatMoney(totals.tax, { cents: false })} />
          <Stat label="Super" value={formatMoney(totals.super, { cents: false })} />
          <Stat label="Take-home" value={formatMoney(totals.net, { cents: false })} />
        </View>
        <Text style={s.muted}>
          {onPayroll.length === 0 ? 'No one is on payroll yet.' : `${approved} of ${onPayroll.length} approved. Approve pay, download the bank file and send Single Touch Payroll on the Payroll page.`}
        </Text>
        <Button label="Open payroll" onPress={() => router.navigate('/realestate/payroll' as never)} />
      </Card>

      <CommissionDueCard period={period} locked={lines.length > 0 && lines.every((l) => l.status !== 'Pending')} />

      <Text style={s.section}>On payroll ({onPayroll.length})</Text>
      {onPayroll.length === 0 ? (
        <EmptyState icon={OwnerIcons.people} message="No one is paid through payroll yet. Staff on a wage, salary + commission, or commission-only employees appear here." />
      ) : (
        <View style={s.listCard}>
          {onPayroll.map((p, i) => (
            <View key={p.employee.id} style={[styles.row, i > 0 && s.divider]}>
              <View style={s.flex}>
                <Text style={s.title}>{fullName(p.employee)}</Text>
                <Text style={s.small}>
                  {[p.agent?.role ?? p.employee.role, payText(p)].filter(Boolean).join(' · ')}
                </Text>
                {p.line?.extraLines?.some((x) => x.kind === 'commission') ? (
                  <Text style={s.small}>
                    Includes commission {formatMoney(p.line.extraLines.filter((x) => x.kind === 'commission').reduce((t, x) => t + x.amount, 0))}
                  </Text>
                ) : null}
              </View>
              <View style={styles.right}>
                <Text style={s.title}>{p.line?.gross != null ? formatMoney(p.line.gross) : 'Rate not set'}</Text>
                <Text style={s.small}>{p.line?.super != null ? `+ ${formatMoney(p.line.super)} super` : ''}</Text>
                {p.line && p.line.status !== 'Pending' ? <Badge label="Approved" tone="success" /> : null}
              </View>
            </View>
          ))}
        </View>
      )}
      {unlinked.length > 0 ? (
        <Text style={s.warn}>
          {unlinked.map((a) => a.name).join(', ')} {unlinked.length === 1 ? 'isn’t' : 'aren’t'} linked to a staff record yet, so can’t be paid through payroll. Link them on the Agents page.
        </Text>
      ) : null}

      <Text style={s.section}>Paid by invoice ({byInvoice.length})</Text>
      <View style={s.listCard}>
        {byInvoice.length === 0 ? (
          <Text style={[s.muted, styles.pad]}>No ABN contractors. Commission-only contractors invoice you and are never in payroll or super.</Text>
        ) : (
          byInvoice.map((p, i) => (
            <View key={p.employee.id} style={[styles.row, i > 0 && s.divider]}>
              <View style={s.flex}>
                <Text style={s.title}>{fullName(p.employee)}</Text>
                <Text style={s.small}>{[p.agent?.role ?? p.employee.role, PAY_TYPE_LABEL.contractor].filter(Boolean).join(' · ')}</Text>
              </View>
              <Text style={s.small}>No payroll or super</Text>
            </View>
          ))
        )}
      </View>
      {byInvoice.length > 0 ? <Button label="Contractor invoices" variant="secondary" onPress={() => router.navigate('/contractor-invoices' as never)} /> : null}

      <Card title="Super" icon={OwnerIcons.bank}>
        <View style={styles.grid}>
          <Stat label="This pay run" value={formatMoney(totals.super, { cents: false })} />
          <Stat label="This quarter so far" value={formatMoney(superQuarter, { cents: false })} />
        </View>
        <Text style={s.muted}>
          Super is worked out on wages, retainers and commission (ordinary time earnings) for everyone on payroll, at the current super rate. ABN contractors get none. Pay it through the clearing house on the Super page.
        </Text>
        <Button label="Open Super" variant="secondary" onPress={() => router.navigate('/realestate/super' as never)} />
      </Card>
    </OwnerScreen>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <Text style={s.small}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  stat: { flexBasis: '46%', flexGrow: 1, gap: 2 },
  statValue: { color: C.text, fontSize: 20, fontWeight: '800' },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.three - 4 },
  right: { alignItems: 'flex-end', gap: 2 },
  pad: { paddingVertical: Spacing.three },
});
