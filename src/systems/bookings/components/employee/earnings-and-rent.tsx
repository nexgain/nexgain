// NexGain Bookings ONLY, worker side.
//   MyEarningsScreen  chair renters and contractors on commission (instead of
//                     payslips): completed bookings, totals per week / month, tips,
//                     and (contractors on commission) payouts received.
//   MyRentScreen      chair renters: what they owe, due dates, past payments, Pay rent.
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Card, EmployeeScreen, employeeStyles } from '@/systems/bookings/components/employee/ui';
import { EmployeeColors as C } from '@/constants/employee-theme';
import { Radius, Spacing } from '@/constants/theme';
import { useCurrentEmployee } from '@/data/current-employee';
import { addDays, format12h, formatDayKey, todayIn, zonedParts } from '@/systems/bookings/data/booking-time';
import { formatPrice, myStaff, useBookings, useBookingStaff, useBusinessTimeZone } from '@/systems/bookings/data/bookings';
import { earningsFor, loadPayouts, monthOf, usePayouts, weekOf } from '@/systems/bookings/data/commission';
import { arrangementOf, connectMyStripe, isChairRenter, isCommission, refreshMySplit, RENT_PERIOD_LABEL, usePayArrangements } from '@/systems/bookings/data/pay-arrangements';
import { CommissionWeekView } from '@/systems/bookings/components/commission-week';
import { loadRent, payRent, RENT_STATE_LABEL, rentState, useRent, type RentCharge } from '@/systems/bookings/data/rent';

const STATE_COLOR = { paid: C.success, unpaid: C.warning, overdue: C.danger, upcoming: C.textSecondary } as const;

export function MyEarningsScreen() {
  const me = useCurrentEmployee();
  // Commission workers (on an ABN or not): their commission week.
  if (me && isCommission(me)) return <CommissionEarnings />;
  return <RenterEarnings />;
}

/** Commission workers: totals, my share, the shop's share, who owes who (or "Paid through payroll"), and the week's bookings. */
function CommissionEarnings() {
  const me = useCurrentEmployee()!;
  // The owner may have changed the split: reload it each time the page opens.
  useFocusEffect(
    useCallback(() => {
      refreshMySplit();
    }, []),
  );
  return (
    <EmployeeScreen title="My Earnings">
      <CommissionWeekView employee={me} viewer="worker" />
    </EmployeeScreen>
  );
}

function RenterEarnings() {
  const me = useCurrentEmployee();
  const staff = myStaff(useBookingStaff(), me?.id);
  const bookings = useBookings();
  const timeZone = useBusinessTimeZone();
  const today = todayIn(timeZone);
  const arr = arrangementOf(me?.id, usePayArrangements().list);
  const renter = isChairRenter(me);
  const payouts = usePayouts();
  const [range, setRange] = useState<'week' | 'month'>('week');
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    if (!renter) loadPayouts();
  }, [renter]);

  const base = range === 'week' ? weekOf(addDays(today, offset * 7)) : monthOf(shiftMonth(today, offset));
  const e = earningsFor(bookings, staff?.id, base, timeZone);
  const label = range === 'week' ? `${formatDayKey(base.start)} – ${formatDayKey(base.end)}` : monthName(base.start);

  return (
    <EmployeeScreen title="My earnings">
      {renter ? (
        <Pressable onPress={() => router.push('/bookings/rent' as never)} accessibilityRole="button">
          <Card style={styles.card}>
            <Text style={styles.title}>Rent</Text>
            <Text style={styles.muted}>
              {arr?.rentAmount != null && arr.rentPeriod ? `${formatPrice(arr.rentAmount)} ${RENT_PERIOD_LABEL[arr.rentPeriod]}. ` : ''}See what you owe and pay it.
            </Text>
          </Card>
        </Pressable>
      ) : null}

      {renter ? <ConnectStripeCard connected={!!arr?.stripeConnected} ready={!!arr?.stripeChargesEnabled} /> : null}

      <View style={styles.switch}>
        {(['week', 'month'] as const).map((r) => (
          <Pressable key={r} onPress={() => { setRange(r); setOffset(0); }} accessibilityRole="button" accessibilityState={{ selected: range === r }} style={[styles.pill, range === r && styles.pillOn]}>
            <Text style={[styles.pillText, range === r && styles.pillTextOn]}>{r === 'week' ? 'Week' : 'Month'}</Text>
          </Pressable>
        ))}
      </View>
      <View style={styles.nav}>
        <Pressable onPress={() => setOffset(offset - 1)} accessibilityRole="button" accessibilityLabel="Earlier" hitSlop={8}>
          <Text style={styles.arrow}>‹</Text>
        </Pressable>
        <Text style={styles.range}>{label}</Text>
        <Pressable onPress={() => setOffset(Math.min(0, offset + 1))} accessibilityRole="button" accessibilityLabel="Later" hitSlop={8} disabled={offset >= 0}>
          <Text style={[styles.arrow, offset >= 0 && styles.faded]}>›</Text>
        </Pressable>
      </View>

      <Card style={styles.card}>
        <Text style={styles.big}>{formatPrice(e.total)}</Text>
        <Text style={styles.muted}>
          {renter ? 'From your services' : `Your ${arr?.commissionPercent ?? ''}% commission`} {formatPrice(e.share)} · tips {formatPrice(e.tips)}
        </Text>
        <Text style={styles.muted}>{e.bookings.length} completed booking{e.bookings.length === 1 ? '' : 's'}</Text>
        {renter ? <Text style={styles.small}>Your clients pay you directly. Rent is separate (see Rent).</Text> : null}
      </Card>

      <Text style={employeeStyles.sectionLabel}>Completed bookings</Text>
      <Card style={styles.card}>
        {e.bookings.length === 0 ? <Text style={styles.muted}>No completed bookings in this {range}.</Text> : null}
        {e.bookings.map((b, i) => {
          const p = zonedParts(b.startsAt, timeZone);
          return (
            <View key={b.id} style={[styles.row, i > 0 && styles.divider]}>
              <View style={styles.flex}>
                <Text style={styles.title}>{b.serviceName}</Text>
                <Text style={styles.muted}>{formatDayKey(p.date)} {format12h(p.time)} · {b.customerName}</Text>
              </View>
              <View style={styles.right}>
                <Text style={styles.amount}>{formatPrice(b.workerShare ?? 0)}</Text>
                {b.tip ? <Text style={styles.small}>+ {formatPrice(b.tip)} tip</Text> : null}
              </View>
            </View>
          );
        })}
      </Card>

      {!renter && (
        <>
          <Text style={employeeStyles.sectionLabel}>Payments from the shop</Text>
          <Card style={styles.card}>
            {payouts.list.length === 0 ? <Text style={styles.muted}>No payments yet. The shop pays out your commission and tips.</Text> : null}
            {payouts.list.slice(0, 12).map((p, i) => (
              <View key={p.id} style={[styles.row, i > 0 && styles.divider]}>
                <View style={styles.flex}>
                  <Text style={styles.title}>{formatPrice(p.total)}</Text>
                  <Text style={styles.muted}>{formatDayKey(p.periodStart)} – {formatDayKey(p.periodEnd)} · incl. {formatPrice(p.tipsTotal)} tips</Text>
                </View>
                <Text style={[styles.status, { color: p.status === 'paid' ? C.success : C.warning }]}>{p.status === 'paid' ? 'Paid' : 'On its way'}</Text>
              </View>
            ))}
          </Card>
        </>
      )}
    </EmployeeScreen>
  );
}

export function MyRentScreen() {
  const me = useCurrentEmployee();
  const rent = useRent();
  const timeZone = useBusinessTimeZone();
  const today = todayIn(timeZone);
  const arr = arrangementOf(me?.id, usePayArrangements().list);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  useEffect(() => {
    loadRent();
  }, []);

  if (!isChairRenter(me)) {
    return (
      <EmployeeScreen>
        <Card style={styles.card}>
          <Text style={styles.muted}>Rent is only for chair renters.</Text>
        </Card>
      </EmployeeScreen>
    );
  }

  const mine = rent.list.filter((c) => c.employeeId === me?.id);
  const owing = mine.filter((c) => c.status === 'unpaid' && c.dueDate <= addDays(today, 7)).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const past = mine.filter((c) => c.status === 'paid').slice(0, 24);
  const owedNow = owing.filter((c) => c.dueDate <= today).reduce((t, c) => t + c.amount, 0);

  async function pay(c: RentCharge) {
    setBusy(c.id);
    setMessage(null);
    const r = await payRent(c.id);
    setBusy(null);
    if (r.error) setMessage({ text: r.error, error: true });
    else setMessage(r.paid ? { text: 'Paid. Thank you!' } : { text: 'Not paid yet. If you paid, it may take a moment to show.' });
  }

  return (
    <EmployeeScreen>
      {rent.notReady ? <Text style={styles.error}>Rent isn’t switched on yet (the database update hasn’t been run).</Text> : null}
      <Card style={styles.card}>
        <Text style={styles.muted}>Your rent</Text>
        <Text style={styles.big}>{arr?.rentAmount != null && arr.rentPeriod ? `${formatPrice(arr.rentAmount)} ${RENT_PERIOD_LABEL[arr.rentPeriod]}` : 'Not set yet'}</Text>
        {owedNow > 0 ? <Text style={[styles.title, { color: C.danger }]}>{formatPrice(owedNow)} due now</Text> : <Text style={styles.muted}>Nothing due right now.</Text>}
      </Card>
      {message ? <Text style={message.error ? styles.error : styles.ok}>{message.text}</Text> : null}

      <Text style={employeeStyles.sectionLabel}>To pay</Text>
      <Card style={styles.card}>
        {owing.length === 0 ? <Text style={styles.muted}>Nothing to pay in the next week.</Text> : null}
        {owing.map((c, i) => {
          const state = rentState(c, today);
          return (
            <View key={c.id} style={[styles.charge, i > 0 && styles.divider]}>
              <View style={styles.row}>
                <View style={styles.flex}>
                  <Text style={styles.title}>{formatPrice(c.amount)}</Text>
                  <Text style={styles.muted}>
                    {c.periodStart === c.periodEnd ? formatDayKey(c.periodStart) : `${formatDayKey(c.periodStart)} – ${formatDayKey(c.periodEnd)}`} · due {formatDayKey(c.dueDate)}
                  </Text>
                </View>
                <Text style={[styles.status, { color: STATE_COLOR[state] }]}>{RENT_STATE_LABEL[state]}</Text>
              </View>
              <Pressable onPress={() => pay(c)} disabled={busy !== null} accessibilityRole="button" style={({ pressed }) => [styles.payButton, pressed && styles.pressed, busy !== null && styles.faded]}>
                <Text style={styles.payText}>{busy === c.id ? 'Opening…' : `Pay rent ${formatPrice(c.amount)}`}</Text>
              </Pressable>
            </View>
          );
        })}
        <Text style={styles.small}>You’ll get a reminder before rent is due. Paid another way? Ask the shop to mark it as paid.</Text>
      </Card>

      <Text style={employeeStyles.sectionLabel}>Past payments</Text>
      <Card style={styles.card}>
        {past.length === 0 ? <Text style={styles.muted}>No payments yet.</Text> : null}
        {past.map((c, i) => (
          <View key={c.id} style={[styles.row, i > 0 && styles.divider]}>
            <View style={styles.flex}>
              <Text style={styles.title}>{formatPrice(c.amount)}</Text>
              <Text style={styles.muted}>Due {formatDayKey(c.dueDate)}{c.paidAt ? ` · paid ${formatDayKey(zonedParts(c.paidAt, timeZone).date)}` : ''}</Text>
            </View>
            <Text style={[styles.status, { color: C.success }]}>Paid</Text>
          </View>
        ))}
      </Card>
    </EmployeeScreen>
  );
}

/** Chair renters: deposits for their bookings go to their own Stripe account. */
function ConnectStripeCard({ connected, ready }: { connected: boolean; ready: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function connect() {
    setBusy(true);
    setError(null);
    const e = await connectMyStripe();
    setBusy(false);
    if (e) setError(e);
  }
  return (
    <Card style={styles.card}>
      <Text style={styles.title}>Deposits: {ready ? 'Stripe connected' : connected ? 'Finish setting up Stripe' : 'Connect Stripe'}</Text>
      <Text style={styles.muted}>
        {ready
          ? 'Booking deposits from your clients go straight to your own Stripe account.'
          : 'To take booking deposits, connect your own Stripe account. Deposits for your bookings then go straight to you, not the shop. Until then, your clients book without a deposit.'}
      </Text>
      {!ready ? (
        <Pressable onPress={connect} disabled={busy} accessibilityRole="button" style={({ pressed }) => [styles.payButton, pressed && styles.pressed, busy && styles.faded]}>
          <Text style={styles.payText}>{busy ? 'Opening Stripe…' : connected ? 'Continue Stripe setup' : 'Connect Stripe'}</Text>
        </Pressable>
      ) : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </Card>
  );
}

function shiftMonth(dateKey: string, by: number) {
  const [y, m] = dateKey.split('-').map(Number);
  const d = new Date(y, m - 1 + by, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}
const monthName = (key: string) => {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-AU', { month: 'long', year: 'numeric' });
};

const styles = StyleSheet.create({
  card: { padding: Spacing.three, gap: Spacing.one + 2 },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  small: { color: C.textSecondary, fontSize: 12, lineHeight: 17 },
  title: { color: C.text, fontSize: 15, fontWeight: '600' },
  big: { color: C.text, fontSize: 26, fontWeight: '800' },
  amount: { color: C.text, fontSize: 15, fontWeight: '700' },
  status: { fontSize: 13, fontWeight: '700' },
  ok: { color: C.success, fontSize: 14 },
  error: { color: C.danger, fontSize: 14 },
  flex: { flex: 1 },
  right: { alignItems: 'flex-end' },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.one + 2 },
  charge: { gap: Spacing.two, paddingVertical: Spacing.two },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  switch: { flexDirection: 'row', gap: Spacing.two, alignSelf: 'center' },
  pill: { paddingHorizontal: Spacing.three, minHeight: 36, borderRadius: Radius.pill, borderWidth: 1, borderColor: C.border, justifyContent: 'center', backgroundColor: C.card },
  pillOn: { backgroundColor: C.primary, borderColor: C.primary },
  pillText: { color: C.text, fontSize: 14, fontWeight: '600' },
  pillTextOn: { color: C.onPrimary },
  nav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Spacing.three },
  arrow: { color: C.primary, fontSize: 28, fontWeight: '600', paddingHorizontal: Spacing.two },
  range: { color: C.text, fontSize: 15, fontWeight: '700' },
  faded: { opacity: 0.4 },
  payButton: { minHeight: 44, borderRadius: Radius.medium, backgroundColor: C.primary, alignItems: 'center', justifyContent: 'center' },
  payText: { color: C.onPrimary, fontSize: 15, fontWeight: '700' },
  pressed: { opacity: 0.8 },
});
