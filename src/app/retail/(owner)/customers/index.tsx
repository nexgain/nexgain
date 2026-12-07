import { useCallback } from 'react';
import { useFocusEffect, type Href } from 'expo-router';

import { PeopleList } from '@/components/owner/people-list';
import { goBack, OwnerScreen, PageHeader } from '@/systems/retail/components/owner/ui';
import { formatShortDate } from '@/data/employee-roster';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';
import { loadCustomers, useCustomers } from '@/systems/retail/data/customers';

// More › Customers (NexGain Retail): people who bought online, or gave their email
// or phone at the till. Anonymous sales stay anonymous. Tap one for every order.
export default function CustomersScreen() {
  const customers = useCustomers();
  useFocusEffect(
    useCallback(() => {
      loadCustomers().catch(() => {});
    }, []),
  );
  return (
    <OwnerScreen>
      <PageHeader
        onBack={() => goBack()}
        title="Customers"
        subtitle="From online orders, and till sales where the customer gave their email or phone. Anonymous sales aren’t listed."
      />
      <PeopleList
        loading={customers === null}
        empty="No customers yet. They’re added when an online order (or a till sale with an email or phone) comes in from Square or Stripe."
        rows={(customers ?? []).map((c) => ({
          id: c.id,
          name: c.name,
          email: c.email,
          phone: c.phone,
          amount: formatMoney(c.totalSpent),
          when: c.lastOrderAt ? `Last order ${formatShortDate(new Date(c.lastOrderAt))}` : 'No orders',
          tag: c.unsubscribedAt ? 'Unsubscribed' : c.marketingConsent ? 'Offers: yes' : null,
        }))}
        onOpen={(id) => router.push({ pathname: '/retail/customers/[id]', params: { id } } as Href)}
      />
    </OwnerScreen>
  );
}
