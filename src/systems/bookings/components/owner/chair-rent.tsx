// NexGain Bookings ONLY: chair rent, owner side.
//   RentDueCard      the dashboard's "Rent due" tile: each renter's next or
//                    overdue rent, with paid / unpaid / overdue.
//   ChairRentScreen  every rent charge, with Mark as paid.
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Badge, Button, Card, goBack, OwnerIcons, OwnerScreen, PageHeader } from '@/systems/bookings/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { employeeFullName, useEmployees } from '@/data/employees';
import { formatDayKey, todayIn } from '@/systems/bookings/data/booking-time';
import { formatPrice, useBusinessTimeZone } from '@/systems/bookings/data/bookings';
import { isChairRenter } from '@/systems/bookings/data/pay-arrangements';
import { loadRent, RENT_STATE_LABEL, RENT_STATE_TONE, rentState, setRentPaid, useRent, type RentCharge } from '@/systems/bookings/data/rent';

const periodText = (c: RentCharge) => (c.periodStart === c.periodEnd ? formatDayKey(c.periodStart) : `${formatDayKey(c.periodStart)} – ${formatDayKey(c.periodEnd)}`);

export function RentDueCard() {
  const renters = useEmployees().filter((e) => isChairRenter(e) && !e.deletedAt);
  const rent = useRent();
  const timeZone = useBusinessTimeZone();
  const today = todayIn(timeZone);
  useEffect(() => {
    if (renters.length > 0) loadRent();
  }, [renters.length]);
  if (renters.length === 0 || !rent.loaded || rent.notReady) return null;

  // Each renter: overdue rent first, otherwise their next rent.
  const rows = renters.map((e) => {
    const mine = rent.list.filter((c) => c.employeeId === e.id && c.status === 'unpaid').sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    const overdue = mine.filter((c) => c.dueDate < today);
    const next = mine.find((c) => c.dueDate >= today) ?? null;
    const lastPaid = rent.list.filter((c) => c.employeeId === e.id && c.status === 'paid').sort((a, b) => b.dueDate.localeCompare(a.dueDate))[0] ?? null;
    return { employee: e, overdue, next, lastPaid };
  });
  const overdueTotal = rows.reduce((t, r) => t + r.overdue.reduce((s, c) => s + c.amount, 0), 0);

  return (
    <Card title="Rent due" icon={OwnerIcons.wallet} right={<Pressable onPress={() => router.push('/bookings/chair-rent' as never)} accessibilityRole="button"><Text style={styles.link}>See all</Text></Pressable>}>
      {overdueTotal > 0 ? <Text style={styles.overdue}>{formatPrice(overdueTotal)} overdue</Text> : null}
      {rows.map(({ employee, overdue, next, lastPaid }, i) => {
        const show = overdue[0] ?? next;
        const state = show ? rentState(show, today) : 'paid';
        return (
          <View key={employee.id} style={[styles.row, i > 0 && styles.divider]}>
            <View style={styles.flex}>
              <Text style={styles.title}>{employeeFullName(employee)}</Text>
              <Text style={styles.muted}>
                {overdue.length > 1
                  ? `${overdue.length} rent payments overdue (${formatPrice(overdue.reduce((t, c) => t + c.amount, 0))})`
                  : show
                    ? `${formatPrice(show.amount)} due ${formatDayKey(show.dueDate)}`
                    : lastPaid
                      ? `All paid (last ${formatDayKey(lastPaid.dueDate)})`
                      : 'Set their rent on their profile'}
              </Text>
            </View>
            <Badge label={show ? RENT_STATE_LABEL[state] : 'Paid'} tone={show ? RENT_STATE_TONE[state] : 'success'} />
          </View>
        );
      })}
    </Card>
  );
}

export function ChairRentScreen() {
  const renters = useEmployees().filter((e) => isChairRenter(e));
  const rent = useRent();
  const timeZone = useBusinessTimeZone();
  const today = todayIn(timeZone);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [showPaid, setShowPaid] = useState(false);

  useEffect(() => {
    loadRent();
  }, []);

  async function mark(c: RentCharge, paid: boolean) {
    setBusy(c.id);
    const e = await setRentPaid(c.id, paid);
    setBusy(null);
    setMessage(e ? { text: e, error: true } : { text: paid ? 'Marked as paid. They’ve been told.' : 'Marked as unpaid.' });
  }

  const name = (id: string) => {
    const e = renters.find((x) => x.id === id);
    return e ? employeeFullName(e) : 'Former renter';
  };
  const unpaid = rent.list.filter((c) => c.status === 'unpaid').sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const paid = rent.list.filter((c) => c.status === 'paid');

  const renderCharge = (c: RentCharge, i: number) => {
    const state = rentState(c, today);
    return (
      <View key={c.id} style={[styles.charge, i > 0 && styles.divider]}>
        <View style={styles.row}>
          <View style={styles.flex}>
            <Text style={styles.title}>{name(c.employeeId)} · {formatPrice(c.amount)}</Text>
            <Text style={styles.muted}>
              {periodText(c)} · due {formatDayKey(c.dueDate)}
              {c.status === 'paid' && c.paidMethod ? ` · ${c.paidMethod === 'stripe' ? 'paid in the app' : 'marked paid'}` : ''}
            </Text>
          </View>
          <Badge label={RENT_STATE_LABEL[state]} tone={RENT_STATE_TONE[state]} />
        </View>
        {c.status === 'unpaid' ? (
          <Button label={busy === c.id ? 'Saving…' : 'Mark as paid'} icon={OwnerIcons.check} variant="secondary" onPress={() => mark(c, true)} disabled={busy === c.id} />
        ) : c.paidMethod === 'manual' ? (
          <Pressable onPress={() => mark(c, false)} accessibilityRole="button" disabled={busy === c.id}>
            <Text style={styles.link}>Mark as unpaid</Text>
          </Pressable>
        ) : null}
      </View>
    );
  };

  return (
    <OwnerScreen>
      <PageHeader title="Chair Rent" subtitle="Rent from your chair renters." onBack={() => goBack('/bookings/menu')} />
      {rent.notReady ? <Text style={styles.overdue}>Chair rent isn’t switched on yet (the database update hasn’t been run).</Text> : null}
      {message ? <Text style={[styles.ok, message.error && styles.error]}>{message.text}</Text> : null}
      {renters.length === 0 ? (
        <Card>
          <Text style={styles.muted}>No chair renters yet. Set a worker’s type to Chair renter on their profile, then set their rent.</Text>
        </Card>
      ) : (
        <>
          <Card title="To be paid" icon={OwnerIcons.wallet}>
            {unpaid.length === 0 ? <Text style={styles.muted}>Nothing owed right now.</Text> : unpaid.map(renderCharge)}
          </Card>
          <Card title="Paid" icon={OwnerIcons.check}>
            {paid.length === 0 ? <Text style={styles.muted}>No rent paid yet.</Text> : (showPaid ? paid : paid.slice(0, 5)).map(renderCharge)}
            {paid.length > 5 ? <Button label={showPaid ? 'Show fewer' : `See all ${paid.length}`} variant="secondary" onPress={() => setShowPaid(!showPaid)} /> : null}
          </Card>
          <Text style={styles.muted}>Renters get a reminder before rent is due, and can pay in the app with a card (to your Stripe account) once you’ve connected Stripe.</Text>
        </>
      )}
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  title: { color: C.text, fontSize: 15, fontWeight: '600' },
  link: { color: C.accent, fontSize: 14, fontWeight: '600' },
  overdue: { color: C.danger, fontSize: 15, fontWeight: '700' },
  ok: { color: C.success, fontSize: 14 },
  error: { color: C.danger },
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.one + 2 },
  charge: { gap: Spacing.two, paddingVertical: Spacing.two, borderRadius: Radius.small },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
});
