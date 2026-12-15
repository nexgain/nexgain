// NexGain E-commerce: one order (from Orders). What was ordered, the customer,
// the money (incl. refunds and fees) and where it came from. Packing, labels,
// tracking and refunds are added in later updates.
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { Card, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { formatMoney } from '@/data/payroll';
import { supabase } from '@/lib/supabase';

import { ecStyles as s, StatusTag } from '../components/ec-ui';
import { channelName } from '../constants/ecommerce-types';
import { isLate, orderFrom, PAYMENT_STATUS_LABEL, useEcommerce, type EcOrder } from '../data/ecommerce';

type Item = { id: string; name: string; variantName: string; sku: string; quantity: number; total: number };
type Detail = EcOrder & { customerEmail: string; subtotal: number; discountTotal: number; shippingTotal: number; taxTotal: number; feesTotal: number; notes: string; items: Item[] };

async function loadOrder(id: string): Promise<Detail | null> {
  const { data, error } = await supabase
    .from('ec_orders')
    .select('*, ec_order_items (id, name, variant_name, sku, quantity, total, sort)')
    .eq('id', id)
    .maybeSingle();
  if (error || !data) return null;
  const r = data as Record<string, unknown>;
  const items = ((r.ec_order_items ?? []) as Record<string, unknown>[])
    .sort((a, b) => Number(a.sort ?? 0) - Number(b.sort ?? 0))
    .map((x) => ({
      id: String(x.id),
      name: String(x.name ?? ''),
      variantName: String(x.variant_name ?? ''),
      sku: String(x.sku ?? ''),
      quantity: Number(x.quantity ?? 0),
      total: Number(x.total ?? 0),
    }));
  return {
    ...orderFrom(r),
    customerEmail: String(r.customer_email ?? ''),
    subtotal: Number(r.subtotal ?? 0),
    discountTotal: Number(r.discount_total ?? 0),
    shippingTotal: Number(r.shipping_total ?? 0),
    taxTotal: Number(r.tax_total ?? 0),
    feesTotal: Number(r.fees_total ?? 0),
    notes: String(r.notes ?? ''),
    items,
  };
}

export function EcommerceOrderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const ec = useEcommerce();
  const [order, setOrder] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(true);

  useFocusEffect(
    useCallback(() => {
      if (!id) return;
      loadOrder(id).then((o) => {
        setOrder(o);
        setLoading(false);
      });
    }, [id]),
  );

  const back = () => goBack('/ecommerce/orders' as never);
  if (loading) {
    return (
      <OwnerScreen>
        <PageHeader title="Order" onBack={back} />
        <ActivityIndicator color={C.accent} />
      </OwnerScreen>
    );
  }
  if (!order) {
    return (
      <OwnerScreen>
        <PageHeader title="Order" onBack={back} />
        <Text style={s.muted}>This order couldn’t be found. It may have been deleted.</Text>
      </OwnerScreen>
    );
  }

  const channel = ec.channels.find((c) => c.id === order.channelId);
  const line = (label: string, value: number, bold?: boolean) => (
    <View style={styles.money}>
      <Text style={[s.body, s.flex, bold && styles.bold]}>{label}</Text>
      <Text style={[s.body, bold && styles.bold]}>{formatMoney(value)}</Text>
    </View>
  );

  return (
    <OwnerScreen>
      <PageHeader
        title={order.orderNumber || 'Order'}
        subtitle={`${channel ? channel.name || channelName(channel.kind) : 'Manual'} · ${new Date(order.placedAt).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' })}`}
        onBack={back}
      />
      <View style={s.row}>
        <StatusTag status={order.status} late={isLate(order)} />
        <Text style={s.muted}>{PAYMENT_STATUS_LABEL[order.paymentStatus]}</Text>
        {order.shipBy ? <Text style={s.muted}>· Ship by {new Date(`${order.shipBy}T00:00:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}</Text> : null}
      </View>
      <Card title="Customer">
        <Text style={s.title}>{order.customerName || 'No name'}</Text>
        {order.customerEmail ? <Text style={s.muted}>{order.customerEmail}</Text> : null}
      </Card>
      <Card title="Items">
        {order.items.length === 0 ? (
          <Text style={s.muted}>No items on this order.</Text>
        ) : (
          order.items.map((item, n) => (
            <View key={item.id} style={[styles.item, n > 0 && s.divider]}>
              <View style={s.flex}>
                <Text style={s.title}>
                  {item.quantity} × {item.name}
                </Text>
                {item.variantName || item.sku ? <Text style={s.small}>{[item.variantName, item.sku].filter(Boolean).join(' · ')}</Text> : null}
              </View>
              <Text style={s.body}>{formatMoney(item.total)}</Text>
            </View>
          ))
        )}
      </Card>
      <Card title="Money">
        {line('Subtotal', order.subtotal)}
        {order.discountTotal ? line('Discounts', -order.discountTotal) : null}
        {line('Shipping', order.shippingTotal)}
        {line('Total (incl. GST)', order.total, true)}
        {order.taxTotal ? <Text style={s.small}>Includes {formatMoney(order.taxTotal)} GST</Text> : null}
        {order.refundedTotal ? line('Refunded', -order.refundedTotal) : null}
        {order.feesTotal ? line('Fees', -order.feesTotal) : null}
      </Card>
      {order.notes ? (
        <Card title="Notes">
          <Text style={s.body}>{order.notes}</Text>
        </Card>
      ) : null}
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  money: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  bold: { fontWeight: '800' },
  item: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two },
});
