// NexGain Bookings ONLY: one commission worker's week, the same on both sides
// (the owner's commission page and the worker's My Earnings):
//   - total from their completed bookings, their share, the shop's share
//   - the box: "The shop owes you $X" / "You owe the shop $X" (owner: "You owe
//     Jake $X" / "Jake owes you $X"), "Paid through payroll" for commission
//     workers who aren't on an ABN, or "Settled" once the owner marked the week
//   - the week's bookings: date, client, service, price, their share
// Weeks start on payroll's start day; arrows look back at past weeks.
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import type { Employee } from '@/data/employees';
import { paySchedule } from '@/data/pay-schedule';
import { addDays, formatDayKey, todayIn, zonedParts } from '@/systems/bookings/data/booking-time';
import { formatPrice, useBookings, useBookingSettings, useBookingStaff, useBusinessTimeZone } from '@/systems/bookings/data/bookings';
import { commissionWeek, commissionWeekOf, loadSettlements, markWeekSettled, splitText, undoSettled, useSettlements, workerPercentFor } from '@/systems/bookings/data/commission';
import { arrangementOf, usePayArrangements } from '@/systems/bookings/data/pay-arrangements';

export function CommissionWeekView({ employee, viewer }: { employee: Employee; viewer: 'owner' | 'worker' }) {
  const business = useBusiness();
  const timeZone = useBusinessTimeZone();
  const settings = useBookingSettings();
  const staff = useBookingStaff().find((s) => s.employeeId === employee.id);
  const bookings = useBookings();
  const arr = arrangementOf(employee.id, usePayArrangements().list);
  const settlements = useSettlements();
  const startDay = paySchedule(business).startDay ?? 1;
  const thisWeek = commissionWeekOf(todayIn(timeZone), startDay);
  const [weekStart, setWeekStart] = useState(thisWeek.start);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  useEffect(() => {
    loadSettlements();
  }, []);

  const week = { start: weekStart, end: addDays(weekStart, 6) };
  const collector = settings?.paymentCollector ?? 'shop';
  const w = commissionWeek(bookings, staff?.id, week, timeZone, collector);
  const pct = workerPercentFor(arr?.commissionPercent, settings?.defaultCommissionPercent);
  const name = employee.firstName || 'They';
  const onPayroll = employee.hasAbn === false;
  const settled = settlements.find((s) => s.employeeId === employee.id && s.weekStart === week.start) ?? null;
  const you = viewer === 'worker';

  async function settle() {
    if (!business?.id) return;
    setBusy(true);
    const e = await markWeekSettled(employee.id, business.id, week, w.owes);
    setBusy(false);
    setMessage(e ? { text: e, error: true } : { text: `Marked as settled. ${name} has been told.` });
  }
  async function undo() {
    if (!settled) return;
    setBusy(true);
    const e = await undoSettled(settled.id);
    setBusy(false);
    setMessage(e ? { text: e, error: true } : { text: 'Settlement undone.' });
  }

  const owesText = w.owes.amount === 0
    ? 'Nothing owed either way this week'
    : you
      ? w.owes.from === 'shop' ? `The shop owes you ${formatPrice(w.owes.amount)}` : `You owe the shop ${formatPrice(w.owes.amount)}`
      : w.owes.from === 'shop' ? `You owe ${name} ${formatPrice(w.owes.amount)}` : `${name} owes you ${formatPrice(w.owes.amount)}`;

  return (
    <View style={styles.wrap}>
      <View style={styles.nav}>
        <Pressable onPress={() => setWeekStart(addDays(weekStart, -7))} accessibilityRole="button" accessibilityLabel="Previous week" hitSlop={8}>
          <Text style={styles.arrow}>‹</Text>
        </Pressable>
        <Text style={styles.range}>{weekStart === thisWeek.start ? 'This week' : `${formatDayKey(week.start)} – ${formatDayKey(week.end)}`}</Text>
        <Pressable onPress={() => setWeekStart(addDays(weekStart, 7))} accessibilityRole="button" accessibilityLabel="Next week" hitSlop={8} disabled={weekStart >= thisWeek.start}>
          <Text style={[styles.arrow, weekStart >= thisWeek.start && styles.faded]}>›</Text>
        </Pressable>
      </View>

      <View style={styles.card}>
        {pct == null ? (
          <Text style={styles.warn}>{you ? 'The shop owner hasn’t set your commission split yet.' : `Set ${name}’s split (or your default split in Bookings Settings) so commission can be worked out.`}</Text>
        ) : (
          <Text style={styles.muted}>Split: {splitText(pct, you ? 'you' : name)}</Text>
        )}
        <Figure label={you ? 'Total from my bookings' : `Total ${name} made from bookings`} value={formatPrice(w.sales)} />
        <Figure label={`${you ? 'My share' : `${name}’s share`}${pct != null ? ` (${pct}%)` : ''}`} value={formatPrice(w.share)} strong />
        <Figure label={`Shop’s share${pct != null ? ` (${Math.round((100 - pct) * 100) / 100}%)` : ''}`} value={formatPrice(w.shopShare)} />
        {w.tips > 0 ? <Figure label={`Tips (all ${you ? 'yours' : `${name}’s`})`} value={formatPrice(w.tips)} /> : null}
        {collector === 'worker' && w.depositsToShop > 0 ? <Figure label="Deposits the shop already took" value={formatPrice(w.depositsToShop)} /> : null}
      </View>

      {onPayroll ? (
        <View style={[styles.box, styles.boxInfo]}>
          <Text style={styles.boxTitle}>Paid through payroll</Text>
          <Text style={styles.boxText}>
            {you ? 'Your' : `${name}’s`} share{w.tips > 0 ? ' and tips' : ''} ({formatPrice(w.total)}) {you ? 'is paid as your wages' : 'is paid as their wages'} through payroll, with tax and super.
          </Text>
        </View>
      ) : settled ? (
        <View style={[styles.box, styles.boxDone]}>
          <Text style={styles.boxTitle}>Settled</Text>
          <Text style={styles.boxText}>
            {formatPrice(settled.amount)} {settled.direction === 'shop_paid_worker' ? (you ? 'paid to you' : `paid to ${name}`) : you ? 'paid to the shop' : 'paid to you'} · {formatDayKey(zonedParts(settled.settledAt, timeZone).date)}
          </Text>
          {!you ? (
            <Pressable onPress={undo} disabled={busy} accessibilityRole="button">
              <Text style={styles.link}>Undo</Text>
            </Pressable>
          ) : null}
        </View>
      ) : (
        <View style={[styles.box, w.owes.amount > 0 ? styles.boxOwe : styles.boxInfo]}>
          <Text style={styles.boxTitle}>{owesText}</Text>
          <Text style={styles.boxText}>
            {collector === 'shop' ? 'The shop takes the clients’ payments and pays the worker their share.' : 'The worker takes the clients’ payments and pays the shop its share.'}
          </Text>
          {!you && employee.hasAbn === true ? (
            <Pressable onPress={settle} disabled={busy} accessibilityRole="button" style={({ pressed }) => [styles.button, (pressed || busy) && styles.faded]}>
              <Text style={styles.buttonText}>{busy ? 'Saving…' : 'Mark as settled'}</Text>
            </Pressable>
          ) : null}
        </View>
      )}
      {message ? <Text style={message.error ? styles.error : styles.ok}>{message.text}</Text> : null}

      <Text style={styles.section}>Bookings</Text>
      <View style={styles.card}>
        {w.bookings.length === 0 ? <Text style={styles.muted}>No completed bookings this week.</Text> : null}
        {w.bookings.map((b, i) => (
          <Pressable
            key={b.id}
            disabled={you}
            onPress={() => router.push({ pathname: '/bookings/booking/[id]', params: { id: b.id } } as never)}
            style={[styles.row, i > 0 && styles.divider]}>
            <View style={styles.flex}>
              <Text style={styles.title}>{b.serviceName}</Text>
              <Text style={styles.muted}>{formatDayKey(zonedParts(b.startsAt, timeZone).date)} · {b.customerName}</Text>
            </View>
            <View style={styles.right}>
              <Text style={styles.muted}>{formatPrice(b.price ?? 0)}</Text>
              <Text style={styles.amount}>{formatPrice(b.workerShare ?? 0)}{b.tip ? ` + ${formatPrice(b.tip)}` : ''}</Text>
            </View>
          </Pressable>
        ))}
        {w.bookings.length > 0 ? <Text style={styles.small}>Price, then {you ? 'your' : 'their'} share (+ tip). Cancelled and no-show bookings don’t count.</Text> : null}
      </View>
    </View>
  );
}

function Figure({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={styles.figure}>
      <Text style={styles.figureLabel}>{label}</Text>
      <Text style={[styles.figureValue, strong && styles.strong]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.three },
  card: { gap: Spacing.two, padding: Spacing.three, borderRadius: Radius.large, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border },
  nav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Spacing.three },
  arrow: { color: C.accent, fontSize: 28, fontWeight: '600', paddingHorizontal: Spacing.two },
  range: { color: C.text, fontSize: 16, fontWeight: '700' },
  faded: { opacity: 0.4 },
  figure: { flexDirection: 'row', justifyContent: 'space-between', gap: Spacing.two },
  figureLabel: { color: C.textSecondary, fontSize: 15, flexShrink: 1 },
  figureValue: { color: C.text, fontSize: 15, fontWeight: '600' },
  strong: { fontSize: 18, fontWeight: '800' },
  box: { gap: Spacing.one + 2, padding: Spacing.three, borderRadius: Radius.large, borderWidth: 1 },
  boxOwe: { backgroundColor: C.warningSoft, borderColor: C.warningBorder },
  boxInfo: { backgroundColor: C.accentSoft, borderColor: C.infoBorder },
  boxDone: { backgroundColor: C.successSoft, borderColor: C.successBorder },
  boxTitle: { color: C.text, fontSize: 20, fontWeight: '800' },
  boxText: { color: C.text, fontSize: 14, lineHeight: 20 },
  button: { marginTop: Spacing.one, minHeight: 44, borderRadius: Radius.medium, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: C.onAccent, fontSize: 15, fontWeight: '700' },
  link: { color: C.accent, fontSize: 14, fontWeight: '600' },
  section: { color: C.textSecondary, fontSize: 13, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.one + 2 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  flex: { flex: 1 },
  right: { alignItems: 'flex-end' },
  title: { color: C.text, fontSize: 15, fontWeight: '600' },
  amount: { color: C.text, fontSize: 15, fontWeight: '700' },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  small: { color: C.textSecondary, fontSize: 12 },
  warn: { color: C.warning, fontSize: 14, fontWeight: '600' },
  ok: { color: C.success, fontSize: 14 },
  error: { color: C.danger, fontSize: 14 },
});
