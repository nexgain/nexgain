// NexGain E-commerce: start a return or exchange for an order
// (Orders › an order › Start a return). Choose the items and how many, the
// reason and what the customer wants; it's then inspected and finished in
// Shipping › Returns.
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { FormField, TextField } from '@/components/owner/form';
import { Button, Card, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { router } from '@/lib/nav';
import { supabase } from '@/lib/supabase';

import { ecStyles as s } from '../components/ec-ui';
import { Chips, NumberField } from '../components/ec-form';
import { createReturn, RETURN_REASONS, type EcReturn, type ReturnReason } from '../data/shipping';

type Line = { orderItemId: string; variantId: string | null; productId: string | null; name: string; max: number; quantity: number };

export function EcommerceNewReturnScreen() {
  const { order } = useLocalSearchParams<{ order: string }>();
  const [lines, setLines] = useState<Line[] | null>(null);
  const [customer, setCustomer] = useState({ name: '', email: '' });
  const [reason, setReason] = useState<ReturnReason>('too_small');
  const [resolution, setResolution] = useState<EcReturn['resolution']>('refund');
  const [details, setDetails] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!order) return;
    supabase
      .from('ec_orders')
      .select('customer_name, customer_email, ec_order_items (id, variant_id, product_id, name, variant_name, quantity, refunded_quantity)')
      .eq('id', order)
      .maybeSingle()
      .then(({ data }) => {
        const r = (data ?? {}) as Record<string, unknown>;
        setCustomer({ name: String(r.customer_name ?? ''), email: String(r.customer_email ?? '') });
        setLines(
          ((r.ec_order_items ?? []) as Record<string, unknown>[]).map((i) => ({
            orderItemId: String(i.id),
            variantId: (i.variant_id as string | null) ?? null,
            productId: (i.product_id as string | null) ?? null,
            name: [i.name, i.variant_name].filter(Boolean).join(' · '),
            max: Number(i.quantity ?? 0) - Number(i.refunded_quantity ?? 0),
            quantity: 0,
          })),
        );
      });
  }, [order]);

  async function save() {
    if (!order || !lines) return;
    setBusy(true);
    const r = await createReturn({ orderId: order, customerName: customer.name, customerEmail: customer.email, reason, details, resolution, items: lines });
    setBusy(false);
    if ('error' in r) return setError(r.error ?? 'Couldn’t save.');
    router.replace({ pathname: '/ecommerce/shipping', params: { tab: 'returns' } } as never);
  }

  return (
    <OwnerScreen>
      <PageHeader title="Start a return" subtitle={customer.name || undefined} onBack={() => goBack('/ecommerce/orders' as never)} />
      {!lines ? (
        <ActivityIndicator color={C.accent} />
      ) : (
        <>
          <Card title="What’s coming back">
            {lines.map((l, i) => (
              <View key={l.orderItemId} style={styles.row}>
                <Text style={[s.body, s.flex]}>
                  {l.name} <Text style={s.small}>(of {l.max})</Text>
                </Text>
                <View style={styles.qty}>
                  <NumberField label="Qty" value={l.quantity} integer onChange={(n) => setLines(lines.map((x, k) => (k === i ? { ...x, quantity: Math.max(0, Math.min(x.max, n ?? 0)) } : x)))} />
                </View>
              </View>
            ))}
          </Card>
          <Card title="Why">
            <Chips options={RETURN_REASONS} value={reason} onChange={setReason} />
            <FormField label="Details">
              <TextField value={details} onChangeText={setDetails} multiline maxLength={2000} accessibilityLabel="Details" />
            </FormField>
          </Card>
          <Card title="What they want">
            <Chips
              options={[
                { id: 'refund', label: 'Refund' },
                { id: 'exchange', label: 'Exchange' },
                { id: 'store_credit', label: 'Store credit' },
              ]}
              value={resolution}
              onChange={setResolution}
            />
          </Card>
          {error ? <Text style={s.danger}>{error}</Text> : null}
          <Button label={busy ? 'Saving…' : 'Start return'} onPress={save} disabled={busy} />
        </>
      )}
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  qty: { width: 90 },
});
