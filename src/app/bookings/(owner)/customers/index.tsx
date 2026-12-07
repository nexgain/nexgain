import { useCallback } from 'react';
import { useFocusEffect, type Href } from 'expo-router';

import { PeopleList } from '@/components/owner/people-list';
import { goBack, OwnerScreen, PageHeader } from '@/systems/bookings/components/owner/ui';
import { formatShortDate } from '@/data/employee-roster';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';
import { loadBookingCustomers, useBookingCustomers } from '@/systems/bookings/data/customers';

// More › Customers (NexGain Bookings): everyone who's booked (from the bookings
// themselves), most recent first. Tap one for every visit.
export default function BookingCustomersScreen() {
  const customers = useBookingCustomers();
  useFocusEffect(
    useCallback(() => {
      loadBookingCustomers().catch(() => {});
    }, []),
  );
  return (
    <OwnerScreen>
      <PageHeader onBack={() => goBack()} title="Customers" subtitle="Everyone who’s booked with you, from your bookings." />
      <PeopleList
        loading={customers === null}
        empty="No customers yet. Everyone who books is listed here."
        rows={(customers ?? []).map((c) => ({
          id: c.key,
          name: c.name,
          email: c.email,
          phone: c.phone,
          amount: formatMoney(c.totalSpent),
          when: c.nextVisit
            ? `Next ${formatShortDate(new Date(c.nextVisit))}`
            : c.lastVisit
              ? `Last visit ${formatShortDate(new Date(c.lastVisit))}`
              : 'No visits yet',
          tag: c.marketingConsent ? 'Offers: yes' : null,
        }))}
        onOpen={(key) => router.push({ pathname: '/bookings/customers/[key]', params: { key } } as Href)}
      />
    </OwnerScreen>
  );
}
