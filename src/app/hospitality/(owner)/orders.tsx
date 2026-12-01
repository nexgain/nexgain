import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { Button, Card, EmptyState, goBack, Icon, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { formatShortDate } from '@/data/employee-roster';
import { router } from '@/lib/nav';
import { InvoiceBadge, OrderingIcons, OrderingOnly } from '@/systems/hospitality/components/owner/ordering-ui';
import { invoiceState, itemsText, useFoodOrders, useFoodSuppliers, useOrderingLoaded, type FoodOrder, type OrderStatus } from '@/systems/hospitality/data/ordering';

type Tab = Exclude<OrderStatus, 'draft'>;
const TABS: { id: Tab; label: string; empty: string }[] = [
  { id: 'pending', label: 'Pending', empty: 'No pending orders. Orders show here once they’re emailed to the supplier.' },
  { id: 'on_the_way', label: 'On the way', empty: 'Nothing on the way. Open a pending order and tap Mark as on the way.' },
  { id: 'received', label: 'Received', empty: 'Nothing received yet. Open an order and tap Mark as received when it arrives.' },
];

// Orders (restaurants and cafes), opened from the Dashboard's Orders tile or
// More: three tabs, Pending (emailed to the supplier), On the way and
// Received. Each order shows the supplier, date, number of items and its
// invoice (No invoice / Unpaid / Overdue / Paid). Orders not sent yet are
// listed above the tabs.
export default function OrdersScreen() {
  return (
    <OrderingOnly title="Orders">
      <Orders />
    </OrderingOnly>
  );
}

function Orders() {
  const { from, tab: startTab } = useLocalSearchParams<{ from?: string; tab?: Tab }>();
  const loaded = useOrderingLoaded();
  const orders = useFoodOrders();
  const suppliers = useFoodSuppliers();
  const [tab, setTab] = useState<Tab>(TABS.some((t) => t.id === startTab) ? startTab! : 'pending');
  const drafts = orders.filter((o) => o.status === 'draft');
  const shown = orders.filter((o) => o.status === tab);
  const count = (t: Tab) => orders.filter((o) => o.status === t).length;
  const current = TABS.find((t) => t.id === tab)!;

  const card = (o: FoodOrder, i: number) => (
    <Pressable
      key={o.id}
      onPress={() => router.push({ pathname: '/hospitality/order/[id]', params: { id: o.id } })}
      accessibilityRole="button"
      accessibilityLabel={`${o.supplierName}, ${o.number}`}
      style={({ pressed }) => [styles.row, i > 0 && styles.divider, pressed && styles.pressed]}>
      <View style={styles.flex}>
        <Text style={styles.name} numberOfLines={1}>
          {suppliers.find((s) => s.id === o.supplierId)?.name ?? o.supplierName}
        </Text>
        <Text style={styles.muted}>
          {formatShortDate(new Date(o.sentAt ?? o.createdAt))} · {itemsText(o.items.length)} · {o.number}
        </Text>
      </View>
      {o.status !== 'draft' && <InvoiceBadge state={invoiceState(o)} />}
      <Icon name={OwnerIcons.chevron} color={C.textSecondary} size={14} />
    </Pressable>
  );

  return (
    <OwnerScreen>
      <PageHeader
        title="Orders"
        subtitle="Orders to your suppliers."
        onBack={() => goBack(from === 'dashboard' ? '/hospitality/dashboard' : '/hospitality/menu')}
      />
      <Button label="New Order" icon={OrderingIcons.cart} onPress={() => router.push({ pathname: '/hospitality/order/[id]', params: { id: 'new' } })} />

      {!loaded ? (
        <ActivityIndicator color={C.accent} style={styles.loading} />
      ) : (
        <>
          {drafts.length > 0 && (
            <Card title={`Not sent yet (${drafts.length})`} icon={OrderingIcons.send}>
              <Text style={styles.muted}>Open one and tap Send Order.</Text>
              {drafts.map(card)}
            </Card>
          )}

          {/* The three tabs: big, easy to tap. */}
          <View style={styles.tabs} accessibilityRole="tablist">
            {TABS.map((t) => {
              const on = t.id === tab;
              return (
                <Pressable
                  key={t.id}
                  onPress={() => setTab(t.id)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                  style={({ pressed }) => [styles.tab, on && styles.tabOn, pressed && styles.pressed]}>
                  <Text style={[styles.tabText, on && styles.tabTextOn]} numberOfLines={1} adjustsFontSizeToFit>
                    {t.label}
                  </Text>
                  <Text style={[styles.tabCount, on && styles.tabTextOn]}>{count(t.id)}</Text>
                </Pressable>
              );
            })}
          </View>

          <Card>{shown.length === 0 ? <EmptyState icon={OrderingIcons.truck} message={current.empty} /> : shown.map(card)}</Card>
          <Button label="Suppliers" variant="secondary" icon={OrderingIcons.supplier} onPress={() => router.push('/hospitality/suppliers')} />
        </>
      )}
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  pressed: { opacity: 0.7 },
  loading: { marginTop: Spacing.five },
  tabs: { flexDirection: 'row', gap: Spacing.two },
  tab: {
    flex: 1,
    minHeight: 64,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingHorizontal: Spacing.one,
    borderRadius: Radius.medium,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  tabOn: { backgroundColor: C.accent, borderColor: C.accent },
  tabText: { color: C.text, fontSize: 16, fontWeight: '700' },
  tabCount: { color: C.textSecondary, fontSize: 15, fontWeight: '700' },
  tabTextOn: { color: C.onAccent },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.three - 2, minHeight: 64 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  name: { color: C.text, fontSize: 17, fontWeight: '700' },
  muted: { color: C.textSecondary, fontSize: 14 },
});
