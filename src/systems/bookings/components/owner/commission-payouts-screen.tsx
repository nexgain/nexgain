// NexGain Bookings ONLY: Commission Payouts (owner). For a week (Monday to
// Sunday), what each commission worker earned from their completed bookings:
//   "You owe Jake $1,240 this week", with every booking listed.
// Contractors on commission: Approve payout -> Download payment file -> Mark
// as paid (they're told they've been paid), like payroll. Employees on
// commission: shown for information; they're paid through payroll and super.
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Badge, Button, Card, goBack, Icon, OwnerIcons, OwnerScreen, PageHeader } from '@/systems/bookings/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { employeeFullName, useEmployees, type Employee } from '@/data/employees';
import { router } from 'expo-router';
import { addDays, format12h, formatDayKey, todayIn, zonedParts } from '@/systems/bookings/data/booking-time';
import { formatPrice, useBookings, useBookingSettings, useBookingStaff, useBusinessTimeZone } from '@/systems/bookings/data/bookings';
import { createPayout, downloadPayoutFile, earningsFor, workerPercentFor, loadPayouts, markPayoutPaid, usePayouts, weekOf, type CommissionPayout } from '@/systems/bookings/data/commission';
import { useBusiness, overtimeRulesOf } from '@/data/business';
import { useClockSessions } from '@/data/clock-records';
import { splitHours } from '@/data/payroll';
import { MINIMUM_HOURLY_WAGE_AUD } from '@/systems/bookings/data/commission-pay';
import { arrangementOf, isCommission, usePayArrangements } from '@/systems/bookings/data/pay-arrangements';

export function CommissionPayoutsScreen() {
  const timeZone = useBusinessTimeZone();
  const today = todayIn(timeZone);
  const [weekStart, setWeekStart] = useState(weekOf(today).start);
  const week = { start: weekStart, end: addDays(weekStart, 6) };
  const employees = useEmployees().filter((e) => isCommission(e) && !e.deletedAt);
  const arrangements = usePayArrangements();
  const payouts = usePayouts();
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  useEffect(() => {
    loadPayouts();
  }, []);

  const unpaidPayouts = payouts.list.filter((p) => p.status === 'approved');
  const paid = payouts.list.filter((p) => p.status === 'paid').slice(0, 20);

  return (
    <OwnerScreen>
      <PageHeader title="Commission Payouts" subtitle="What your commission workers earned from completed bookings." onBack={() => goBack('/bookings/menu')} />
      {arrangements.notReady ? <Text style={styles.warning}>Commission isn’t switched on yet (the database update hasn’t been run).</Text> : null}
      {message ? <Text style={[styles.message, message.error && styles.error]}>{message.text}</Text> : null}

      <View style={styles.weekRow}>
        <Pressable onPress={() => setWeekStart(addDays(weekStart, -7))} accessibilityRole="button" accessibilityLabel="Previous week" hitSlop={8} style={styles.arrow}>
          <Icon name={{ ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left' }} color={C.text} size={16} />
        </Pressable>
        <Text style={styles.weekText}>{`${formatDayKey(week.start)} – ${formatDayKey(week.end)}`}</Text>
        <Pressable onPress={() => setWeekStart(addDays(weekStart, 7))} accessibilityRole="button" accessibilityLabel="Next week" hitSlop={8} style={styles.arrow}>
          <Icon name={OwnerIcons.chevron} color={C.text} size={16} />
        </Pressable>
      </View>

      {employees.length === 0 ? (
        <Card>
          <Text style={styles.muted}>No commission workers yet. Set a worker’s type to Commission on their profile.</Text>
        </Card>
      ) : (
        employees.map((e) => <WorkerWeek key={e.id} employee={e} week={week} timeZone={timeZone} onMessage={setMessage} />)
      )}

      {unpaidPayouts.length > 0 && (
        <Card title="Payouts to pay" icon={OwnerIcons.wallet}>
          {unpaidPayouts.map((p, i) => (
            <PayoutRow key={p.id} payout={p} first={i === 0} onMessage={setMessage} />
          ))}
        </Card>
      )}
      {paid.length > 0 && (
        <Card title="Paid" icon={OwnerIcons.check}>
          {paid.map((p, i) => (
            <PayoutRow key={p.id} payout={p} first={i === 0} onMessage={setMessage} />
          ))}
        </Card>
      )}
    </OwnerScreen>
  );
}

function WorkerWeek({ employee, week, timeZone, onMessage }: { employee: Employee; week: { start: string; end: string }; timeZone: string; onMessage: (m: { text: string; error?: boolean }) => void }) {
  const staff = useBookingStaff().find((s) => s.employeeId === employee.id);
  const bookings = useBookings();
  const arr = arrangementOf(employee.id, usePayArrangements().list);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // On their own ABN: paid out here. Not on an ABN: an employee, paid through payroll.
  const contractor = employee.hasAbn === true;
  // Their own split, or the business default.
  const pct = workerPercentFor(arr?.commissionPercent, useBookingSettings()?.defaultCommissionPercent);
  const onPayroll = employee.hasAbn === false;
  const all = earningsFor(bookings, staff?.id, week, timeZone);
  const owed = contractor ? earningsFor(bookings, staff?.id, week, timeZone, { unpaidOnly: true }) : all;
  const name = employee.firstName || employeeFullName(employee);
  const sessions = useClockSessions();
  const business = useBusiness();
  const [y, m, d] = week.start.split('-').map(Number);
  const hours = splitHours(sessions, employee.id, { start: new Date(y, m - 1, d), end: new Date(y, m - 1, d + 7) }, overtimeRulesOf(business)).total;

  async function approve() {
    setBusy(true);
    const r = await createPayout(employee.id, week);
    setBusy(false);
    onMessage(r.error ? { text: r.error, error: true } : { text: `Payout approved for ${name}. Download the payment file below, pay it at your bank, then mark it as paid.` });
  }

  return (
    <Card
      title={employeeFullName(employee)}
      icon={OwnerIcons.people}
      right={<Badge label={contractor ? 'On an ABN' : onPayroll ? 'Employee' : 'Confirm ABN'} tone={contractor || onPayroll ? 'info' : 'warning'} />}>
      {pct == null ? (
        <Text style={styles.warning}>Set {name}’s commission % on their profile. Until then, completed bookings don’t record a split.</Text>
      ) : null}
      <Text style={styles.big}>
        {contractor
          ? owed.total > 0
            ? `You owe ${name} ${formatPrice(owed.total)}`
            : `Nothing owed to ${name} for this week`
          : `${name} earned ${formatPrice(all.total)}`}
      </Text>
      <Text style={styles.muted}>
        {all.bookings.length} completed booking{all.bookings.length === 1 ? '' : 's'} · {formatPrice(all.share)} commission ({pct ?? '—'}%) · {formatPrice(all.tips)} tips · shop keeps {formatPrice(all.shopShare)}
      </Text>
      {!contractor && !onPayroll ? <Text style={styles.warning}>Confirm whether {name} is on an ABN (on their profile) before paying them.</Text> : null}
      {onPayroll ? <Text style={styles.muted}>Paid through payroll and super (not paid out here).</Text> : null}
      {onPayroll && hours > 0 && all.share < hours * MINIMUM_HOURLY_WAGE_AUD ? (
        <Text style={styles.warning}>
          {name} clocked {Math.round(hours * 10) / 10} hours but earned {formatPrice(all.share)} in commission, under the minimum wage ({formatPrice(hours * MINIMUM_HOURLY_WAGE_AUD)}). Employees usually can’t be paid less than the minimum or their award. Check with your accountant.
        </Text>
      ) : null}
      {contractor && owed.total > 0 ? <Button label={busy ? 'Approving…' : `Approve payout of ${formatPrice(owed.total)}`} onPress={approve} disabled={busy} /> : null}

      {all.bookings.length > 0 && (
        <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }} style={styles.toggle}>
          <Text style={styles.link}>{open ? 'Hide bookings' : 'Show bookings'}</Text>
          <View style={open && styles.flip}>
            <Icon name={OwnerIcons.chevronDown} color={C.accent} size={12} />
          </View>
        </Pressable>
      )}
      {open &&
        all.bookings.map((b) => {
          const p = zonedParts(b.startsAt, timeZone);
          return (
            <Pressable key={b.id} onPress={() => router.push({ pathname: '/bookings/booking/[id]', params: { id: b.id } } as never)} style={styles.line} accessibilityRole="button">
              <View style={styles.flex}>
                <Text style={styles.title}>{b.serviceName}</Text>
                <Text style={styles.muted}>
                  {formatDayKey(p.date)} {format12h(p.time)} · {b.customerName}
                  {b.commissionPayoutId ? ' · paid out' : ''}
                </Text>
              </View>
              <Text style={styles.amount}>
                {formatPrice(b.workerShare ?? 0)}
                {b.tip ? ` + ${formatPrice(b.tip)} tip` : ''}
              </Text>
            </Pressable>
          );
        })}
    </Card>
  );
}

function PayoutRow({ payout, first, onMessage }: { payout: CommissionPayout; first: boolean; onMessage: (m: { text: string; error?: boolean }) => void }) {
  const employee = useEmployees().find((e) => e.id === payout.employeeId);
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    const r = await downloadPayoutFile(payout);
    setBusy(false);
    if (r.ok) onMessage({ text: `${r.fileName} is ready. Upload it to your bank, then come back and tap Mark as paid.` });
    else if (r.reason === 'setup') router.navigate({ pathname: '/bookings/payroll-bank', params: { from: 'payroll' } } as never);
    else onMessage({ text: r.message, error: true });
  }

  async function paid() {
    setBusy(true);
    const e = await markPayoutPaid(payout.id);
    setBusy(false);
    onMessage(e ? { text: e, error: true } : { text: 'Marked as paid. They’ve been told.' });
  }

  return (
    <View style={[styles.payout, !first && styles.divider]}>
      <View style={styles.line}>
        <View style={styles.flex}>
          <Text style={styles.title}>{employee ? employeeFullName(employee) : 'Former worker'} · {formatPrice(payout.total)}</Text>
          <Text style={styles.muted}>
            {formatDayKey(payout.periodStart)} – {formatDayKey(payout.periodEnd)} · {payout.bookingCount} booking{payout.bookingCount === 1 ? '' : 's'} · incl. {formatPrice(payout.tipsTotal)} tips
          </Text>
        </View>
        <Badge label={payout.status === 'paid' ? 'Paid' : payout.fileDownloadedAt ? 'Downloaded' : 'Approved'} tone={payout.status === 'paid' ? 'success' : 'info'} />
      </View>
      {payout.status === 'approved' && (
        <View style={styles.buttons}>
          <Button label={busy ? 'Working…' : 'Download payment file'} icon={OwnerIcons.download} onPress={download} disabled={busy} />
          <Button label="Mark as paid" icon={OwnerIcons.check} variant="secondary" onPress={paid} disabled={busy} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  warning: { color: C.warning, fontSize: 14, lineHeight: 20 },
  message: { color: C.success, fontSize: 14, lineHeight: 20 },
  error: { color: C.danger },
  big: { color: C.text, fontSize: 18, fontWeight: '700' },
  title: { color: C.text, fontSize: 15, fontWeight: '600' },
  amount: { color: C.text, fontSize: 14, fontWeight: '600' },
  link: { color: C.accent, fontSize: 14, fontWeight: '600' },
  flex: { flex: 1 },
  flip: { transform: [{ rotate: '180deg' }] },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: Spacing.one, minHeight: 36 },
  line: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.one + 2 },
  payout: { gap: Spacing.two, paddingVertical: Spacing.two },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  weekRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Spacing.three },
  weekText: { color: C.text, fontSize: 16, fontWeight: '700' },
  arrow: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: C.border, alignItems: 'center', justifyContent: 'center', backgroundColor: C.surface },
});
