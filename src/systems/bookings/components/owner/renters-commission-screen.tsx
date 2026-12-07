// NexGain Bookings ONLY: "Chair Renters & Commission" (owner). The workers who
// aren't on the Employees page or in payroll:
//   Chair Renters tab: name, phone, email, ABN, their rent, and what they owe
//                      the shop this week.
//   Commission tab:    commission workers on their own ABN: name, phone, email,
//                      ABN, their split (e.g. 70% to them, 30% to the shop) and
//                      their share of this week's bookings.
// Tapping someone opens their profile. Commission workers who AREN'T on an ABN
// are employees: they're on the Employees page and in payroll instead.
// Workers whose ABN answer is missing (from before the question existed) are
// listed in a banner with a quick Yes / No; until then they stay out of payroll.
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Badge, Button, Card, EmptyState, goBack, Icon, OwnerIcons, OwnerScreen, PageHeader, TabRow } from '@/systems/bookings/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { employeeFullName, formatAbn, updateEmployee, useEmployees, type Employee } from '@/data/employees';
import { addDays, todayIn } from '@/systems/bookings/data/booking-time';
import { formatPrice, useBookings, useBookingSettings, useBookingStaff, useBusinessTimeZone } from '@/systems/bookings/data/bookings';
import { commissionWeek, commissionWeekOf, weekOf, workerPercentFor } from '@/systems/bookings/data/commission';
import { useBusiness } from '@/data/business';
import { paySchedule } from '@/data/pay-schedule';
import { abnUnconfirmed, arrangementOf, isChairRenter, isCommission, RENT_PERIOD_LABEL, usePayArrangements } from '@/systems/bookings/data/pay-arrangements';
import { loadRent, useRent } from '@/systems/bookings/data/rent';

const TABS = ['Chair Renters', 'Commission'] as const;
type Tab = (typeof TABS)[number];

const openProfile = (id: string) => router.push({ pathname: '/bookings/employee/[id]', params: { id } } as never);

export function RentersCommissionScreen() {
  const people = useEmployees().filter((e) => !e.deletedAt);
  const [tab, setTab] = useState<Tab>('Chair Renters');
  const timeZone = useBusinessTimeZone();
  const week = weekOf(todayIn(timeZone));

  useEffect(() => {
    loadRent();
  }, []);

  const renters = people.filter((e) => isChairRenter(e));
  const commission = people.filter((e) => isCommission(e) && e.hasAbn === true);
  const unconfirmed = people.filter((e) => abnUnconfirmed(e));

  return (
    <OwnerScreen>
      <PageHeader title="Chair Renters & Commission" subtitle="Workers on their own ABN. They’re not in payroll, super or Single Touch Payroll." onBack={() => goBack('/bookings/menu')} />
      <AbnBanner people={unconfirmed} />
      <TabRow<Tab> tabs={TABS} active={tab} onChange={setTab} />
      {tab === 'Chair Renters' ? (
        renters.length === 0 ? (
          <EmptyState icon={OwnerIcons.people} message="No chair renters yet. Workers who choose Chair renter when they sign up appear here." />
        ) : (
          renters.map((e) => <RenterCard key={e.id} employee={e} week={week} />)
        )
      ) : commission.length === 0 ? (
        <EmptyState icon={OwnerIcons.people} message="No commission workers on an ABN. Commission workers who aren’t on an ABN are employees: see the Employees page." />
      ) : (
        commission.map((e) => <CommissionCard key={e.id} employee={e} week={week} timeZone={timeZone} />)
      )}
    </OwnerScreen>
  );
}

/** "Confirm whether these workers are on an ABN" with a quick Yes / No for each (also on the Employees page). */
export function AbnBanner({ people }: { people: Employee[] }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (people.length === 0) return null;

  async function answer(e: Employee, hasAbn: boolean) {
    setBusy(e.id);
    setError(null);
    const ok = await updateEmployee(e.id, { hasAbn });
    setBusy(null);
    if (!ok) setError('Couldn’t save. Please try again.');
  }

  return (
    <View style={styles.banner} accessibilityRole="alert">
      <Text style={styles.bannerTitle}>Confirm whether these workers are on an ABN</Text>
      <Text style={styles.bannerText}>Until you answer, they’re left out of payroll. Yes = they run their own business (not in payroll or super). No = an employee (payroll, tax and super).</Text>
      {people.map((e) => (
        <View key={e.id} style={styles.bannerRow}>
          <View style={styles.flex}>
            <Text style={styles.name}>{employeeFullName(e)}</Text>
            <Text style={styles.muted}>{e.employmentType}</Text>
          </View>
          <Button label="Yes" variant="secondary" onPress={() => answer(e, true)} disabled={busy === e.id} />
          <Button label="No" variant="secondary" onPress={() => answer(e, false)} disabled={busy === e.id} />
        </View>
      ))}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

function Contact({ e }: { e: Employee }) {
  return (
    <>
      <Text style={styles.muted}>{[e.phone, e.email].filter(Boolean).join(' · ') || 'No contact details'}</Text>
      <Text style={styles.muted}>ABN {e.hasAbn === true ? (e.abn ? formatAbn(e.abn) : 'not entered yet') : e.hasAbn === false ? 'none (not on an ABN)' : 'not confirmed'}</Text>
    </>
  );
}

function RenterCard({ employee: e, week }: { employee: Employee; week: { start: string; end: string } }) {
  const arr = arrangementOf(e.id, usePayArrangements().list);
  const rent = useRent();
  const owed = rent.list.filter((c) => c.employeeId === e.id && c.status === 'unpaid' && c.dueDate <= week.end && c.dueDate >= addDays(week.start, -60));
  const owedTotal = owed.reduce((t, c) => t + c.amount, 0);
  return (
    <Pressable onPress={() => openProfile(e.id)} accessibilityRole="button" accessibilityLabel={`Open ${employeeFullName(e)}`}>
      <Card>
        <View style={styles.row}>
          <View style={styles.flex}>
            <Text style={styles.name}>{employeeFullName(e)}</Text>
            <Contact e={e} />
          </View>
          {e.hasAbn === false ? <Badge label="No ABN" tone="warning" /> : null}
          <Icon name={OwnerIcons.chevron} color={C.textSecondary} size={14} />
        </View>
        <View style={styles.money}>
          <Text style={styles.figure}>{arr?.rentAmount != null && arr.rentPeriod ? `${formatPrice(arr.rentAmount)} ${RENT_PERIOD_LABEL[arr.rentPeriod]}` : 'Rent not set'}</Text>
          <Text style={[styles.owed, owedTotal > 0 && styles.owedDue]}>{owedTotal > 0 ? `Owes ${formatPrice(owedTotal)} this week` : 'Nothing owed this week'}</Text>
        </View>
      </Card>
    </Pressable>
  );
}

function CommissionCard({ employee: e, timeZone }: { employee: Employee; week: { start: string; end: string }; timeZone: string }) {
  const arr = arrangementOf(e.id, usePayArrangements().list);
  const settings = useBookingSettings();
  const business = useBusiness();
  const staff = useBookingStaff().find((s) => s.employeeId === e.id);
  // The same week as payroll (and the commission page).
  const week = commissionWeekOf(todayIn(timeZone), paySchedule(business).startDay ?? 1);
  const w = commissionWeek(useBookings(), staff?.id, week, timeZone, settings?.paymentCollector ?? 'shop');
  const pct = workerPercentFor(arr?.commissionPercent, settings?.defaultCommissionPercent);
  const first = e.firstName || 'They';
  return (
    <Pressable onPress={() => router.push({ pathname: '/bookings/commission/[id]', params: { id: e.id } } as never)} accessibilityRole="button" accessibilityLabel={`Open ${employeeFullName(e)}`}>
      <Card>
        <View style={styles.row}>
          <View style={styles.flex}>
            <Text style={styles.name}>{employeeFullName(e)}</Text>
            <Contact e={e} />
          </View>
          <Icon name={OwnerIcons.chevron} color={C.textSecondary} size={14} />
        </View>
        <View style={styles.money}>
          <Text style={styles.figure}>{pct != null ? `${pct}% to them, ${Math.round((100 - pct) * 100) / 100}% to the shop` : 'Commission % not set'}</Text>
          <Text style={styles.owed}>
            This week: {formatPrice(w.sales)} of bookings ({w.bookings.length}) · their share {formatPrice(w.share)}
          </Text>
          {w.owes.amount > 0 ? (
            <Text style={[styles.owed, styles.owedDue]}>{w.owes.from === 'shop' ? `You owe ${first} ${formatPrice(w.owes.amount)}` : `${first} owes you ${formatPrice(w.owes.amount)}`}</Text>
          ) : null}
        </View>
      </Card>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  name: { color: C.text, fontSize: 16, fontWeight: '700' },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  money: { gap: 2, paddingTop: Spacing.two, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  figure: { color: C.text, fontSize: 15, fontWeight: '600' },
  owed: { color: C.textSecondary, fontSize: 14 },
  owedDue: { color: C.danger, fontWeight: '600' },
  error: { color: C.danger, fontSize: 14 },
  banner: { gap: Spacing.two, padding: Spacing.three, borderRadius: Radius.medium, backgroundColor: C.warningSoft, borderWidth: 1, borderColor: C.warningBorder },
  bannerTitle: { color: C.text, fontSize: 16, fontWeight: '700' },
  bannerText: { color: C.text, fontSize: 14, lineHeight: 20 },
  bannerRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingTop: Spacing.two, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.warningBorder },
});
