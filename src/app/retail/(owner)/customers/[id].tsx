import { useEffect, useState } from 'react';
import { useLocalSearchParams, type Href } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { Badge, Card, EmptyState, goBack, OwnerIcons, OwnerScreen, PageHeader, StatCard, StatGrid } from '@/systems/retail/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { formatShortDate } from '@/data/employee-roster';
import { formatMoney } from '@/data/payroll';
import { CHANNEL_NAME, SOURCE_NAME, type Channel, type SalesSource } from '@/data/sales-connections';
import { loadCustomerOrders, useCustomers, type CustomerOrder } from '@/systems/retail/data/customers';

// More › Customers › a customer (NexGain Retail): their details, whether they
// agreed to offers, and every order: items (sizes / colours), amounts, refunds,
// and where it was shipped.
export default function CustomerScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const customer = useCustomers()?.find((c) => c.id === id) ?? null;
  const [orders, setOrders] = useState<CustomerOrder[] | null>(null);

  useEffect(() => {
    if (id) loadCustomerOrders(id).then(setOrders).catch(() => setOrders([]));
  }, [id]);

  if (!customer) {
    return (
      <OwnerScreen>
        <PageHeader onBack={() => goBack('/retail/customers' as Href)} title="Customer" />
        <Card>
          <EmptyState icon={OwnerIcons.people} message="This customer can’t be found." />
        </Card>
      </OwnerScreen>
    );
  }

  return (
    <OwnerScreen>
      <PageHeader
        onBack={() => goBack('/retail/customers' as Href)}
        title={customer.name || customer.email || 'Customer'}
        right={customer.unsubscribedAt ? <Badge label="Unsubscribed" tone="neutral" /> : customer.marketingConsent ? <Badge label="Offers: yes" tone="success" /> : undefined}
      />
      <StatGrid columns={2}>
        <StatCard icon={OwnerIcons.receipt} label="Orders" value={String(customer.orders)} change={null} changeLabel="in total" />
        <StatCard icon={OwnerIcons.money} label="Total spent" value={formatMoney(customer.totalSpent)} change={null} changeLabel="less refunds" />
      </StatGrid>

      <Card title="Details" icon={OwnerIcons.people}>
        <Detail label="Email" value={customer.email} />
        <Detail label="Phone" value={customer.phone} />
        <Detail label="Shipping address" value={customer.address} />
        <Text style={styles.muted}>
          {customer.unsubscribedAt
            ? `Unsubscribed on ${formatShortDate(new Date(customer.unsubscribedAt))}: never sent offers again.`
            : customer.marketingConsent
              ? 'Ticked “send me offers” at checkout.'
              : 'Hasn’t agreed to offers, so they won’t be sent any.'}
        </Text>
      </Card>

      <Card title="Orders" icon={OwnerIcons.receipt}>
        {orders === null ? (
          <Text style={styles.muted}>Loading…</Text>
        ) : orders.length === 0 ? (
          <Text style={styles.muted}>No orders.</Text>
        ) : (
          orders.map((o, i) => (
            <View key={o.id} style={[styles.order, i > 0 && styles.divider]}>
              <View style={styles.top}>
                <View style={styles.flex}>
                  <Text style={styles.title}>{formatShortDate(new Date(o.soldAt))}</Text>
                  <Text style={styles.muted}>
                    {[SOURCE_NAME[o.source as SalesSource] ?? o.source, CHANNEL_NAME[o.channel as Channel] ?? null, o.paymentDetail || null].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                <View style={styles.right}>
                  <Text style={styles.title}>{formatMoney(o.total)}</Text>
                  {o.refunded > 0 ? <Text style={styles.refund}>{formatMoney(o.refunded)} refunded</Text> : null}
                </View>
              </View>
              {o.items.map((it, k) => (
                <Text key={k} style={styles.item}>
                  {Number(it.quantity.toFixed(2))} × {it.name}
                  {it.variation ? ` (${it.variation})` : ''} · {formatMoney(it.total)}
                </Text>
              ))}
              {o.shippingAddress ? <Text style={styles.muted}>Shipped to {o.shippingAddress}</Text> : null}
            </View>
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
  label: { color: C.textSecondary, fontSize: 13, fontWeight: '600' },
  value: { color: C.text, fontSize: 16 },
  detail: { gap: 2, paddingVertical: Spacing.one },
  order: { gap: Spacing.one, paddingVertical: Spacing.three },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.two },
  flex: { flex: 1 },
  right: { alignItems: 'flex-end' },
  title: { color: C.text, fontSize: 16, fontWeight: '600' },
  refund: { color: C.danger, fontSize: 13 },
  item: { color: C.text, fontSize: 15, lineHeight: 21 },
});
