import { useLocalSearchParams, type Href } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Badge, Card, EmptyState, goBack, Icon, OwnerIcons, OwnerScreen, PageHeader, StatCard, StatGrid } from '@/systems/bookings/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { formatShortDate } from '@/data/employee-roster';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';
import { formatTimeIn } from '@/systems/bookings/data/booking-time';
import { useBookings, useBookingStaff, useBusinessTimeZone } from '@/systems/bookings/data/bookings';
import { customerKeyOf, useBookingCustomers } from '@/systems/bookings/data/customers';

const STATUS: Record<string, string> = { confirmed: 'Booked', completed: 'Completed', no_show: 'No-show', cancelled: 'Cancelled' };

// More › Customers › a customer (NexGain Bookings): their details, whether they
// ticked "Happy to receive reminders and offers", and every booking.
export default function BookingCustomerScreen() {
  const { key } = useLocalSearchParams<{ key: string }>();
  const customer = useBookingCustomers()?.find((c) => c.key === key) ?? null;
  const timeZone = useBusinessTimeZone();
  const staff = useBookingStaff();
  const bookings = useBookings()
    .filter((b) => customerKeyOf(b) === key)
    .sort((a, b) => b.startsAt.localeCompare(a.startsAt));

  if (!customer) {
    return (
      <OwnerScreen>
        <PageHeader onBack={() => goBack('/bookings/customers' as Href)} title="Customer" />
        <Card>
          <EmptyState icon={OwnerIcons.people} message="This customer can’t be found." />
        </Card>
      </OwnerScreen>
    );
  }

  return (
    <OwnerScreen>
      <PageHeader
        onBack={() => goBack('/bookings/customers' as Href)}
        title={customer.name || customer.email || 'Customer'}
        right={customer.marketingConsent ? <Badge label="Offers: yes" tone="success" /> : undefined}
      />
      <StatGrid columns={2}>
        <StatCard icon={OwnerIcons.calendar} label="Visits" value={String(customer.visits)} change={null} changeLabel={customer.upcoming ? `${customer.upcoming} coming up` : 'so far'} />
        <StatCard icon={OwnerIcons.money} label="Total spent" value={formatMoney(customer.totalSpent)} change={null} changeLabel={customer.noShows ? `${customer.noShows} no-show${customer.noShows === 1 ? '' : 's'}` : 'no no-shows'} />
      </StatGrid>

      <Card title="Details" icon={OwnerIcons.people}>
        <Detail label="Email" value={customer.email} />
        <Detail label="Mobile" value={customer.phone} />
        <Text style={styles.muted}>
          {customer.marketingConsent
            ? 'Ticked “Happy to receive reminders and offers” on their latest booking.'
            : 'Hasn’t ticked “Happy to receive reminders and offers”, so they won’t be sent any.'}
        </Text>
      </Card>

      <Card title="Bookings" icon={OwnerIcons.calendar}>
        {bookings.length === 0 ? (
          <Text style={styles.muted}>No bookings loaded (only the last 13 months are shown).</Text>
        ) : (
          bookings.map((b, i) => (
            <Pressable
              key={b.id}
              onPress={() => router.push({ pathname: '/bookings/booking/[id]', params: { id: b.id } } as Href)}
              accessibilityRole="button"
              style={({ pressed }) => [styles.row, i > 0 && styles.divider, pressed && styles.pressed]}>
              <View style={styles.flex}>
                <Text style={styles.title}>{b.serviceName}</Text>
                <Text style={styles.muted}>
                  {formatShortDate(new Date(b.startsAt))} · {formatTimeIn(b.startsAt, timeZone)} · {staff.find((s) => s.id === b.staffId)?.name ?? ''}
                </Text>
                {b.notes ? <Text style={styles.muted}>Notes: {b.notes}</Text> : null}
              </View>
              <View style={styles.right}>
                <Text style={styles.title}>{b.price !== null ? formatMoney(b.price) : '—'}</Text>
                <Text style={[styles.small, b.status === 'no_show' || b.status === 'cancelled' ? styles.bad : styles.muted]}>{STATUS[b.status] ?? b.status}</Text>
              </View>
              <Icon name={OwnerIcons.chevron} color={C.textSecondary} size={12} />
            </Pressable>
          ))
        )}
      </Card>
    </OwnerScreen>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.detail}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value}>{value || '—'}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  small: { fontSize: 13 },
  bad: { color: C.danger },
  label: { color: C.textSecondary, fontSize: 13, fontWeight: '600' },
  value: { color: C.text, fontSize: 16 },
  detail: { gap: 2, paddingVertical: Spacing.one },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.three },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  pressed: { opacity: 0.6 },
  flex: { flex: 1 },
  right: { alignItems: 'flex-end', gap: 2 },
  title: { color: C.text, fontSize: 16, fontWeight: '600' },
});
