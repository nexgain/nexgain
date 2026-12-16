// NexGain E-commerce: Subscriptions (More › Subscriptions). Subscribers,
// monthly recurring revenue (MRR), churn, renewals coming up (boxes to pack),
// failed payments, cancellations and why. Subscriptions are added here; a
// subscription app connection (Shopify subscriptions, Stripe Billing) is
// coming soon.
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { FormField, TextField } from '@/components/owner/form';
import { Badge, Button, Card, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C } from '@/constants/theme';
import { formatMoney } from '@/data/payroll';
import { useProducts } from '@/systems/retail/data/stock';

import { Chips, InfoRow, NumberField, PickField } from '../components/ec-form';
import { ecStyles as s, Hero, Tile, Tiles } from '../components/ec-ui';
import { dayKey } from '../data/reports';
import { blankSubscription, churn, EVERY_LABEL, mrr, nextDate, SUB_STATUS_LABEL, subscriptions, type Every, type SubStatus, type Subscription } from '../data/wholesale';

const isDate = (t: string) => /^\d{4}-\d{2}-\d{2}$/.test(t);

export function EcommerceSubscriptionsScreen() {
  const products = useProducts();
  const [list, setList] = useState<Subscription[] | null>(null);
  const [edit, setEdit] = useState<Subscription | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const reload = useCallback(() => {
    subscriptions.load().then(setList);
  }, []);
  useFocusEffect(reload);
  const today = dayKey(new Date());
  const week = (() => {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    return dayKey(d);
  })();
  const all = list ?? [];
  const active = all.filter((x) => x.status === 'active');
  const failed = all.filter((x) => x.status === 'past_due');
  const renewing = active.filter((x) => x.nextRenewal && x.nextRenewal <= week).sort((a, b) => (a.nextRenewal ?? '').localeCompare(b.nextRenewal ?? ''));
  const reasons = new Map<string, number>();
  for (const x of all) if (x.status === 'cancelled' && x.cancelReason) reasons.set(x.cancelReason, (reasons.get(x.cancelReason) ?? 0) + 1);

  const save = async (x: Subscription) => {
    const r = await subscriptions.save(x);
    if ('error' in r) return setMsg(r.error);
    setMsg(null);
    reload();
  };

  return (
    <OwnerScreen>
      <PageHeader title="Subscriptions" subtitle="Repeat orders and subscription boxes." onBack={() => goBack('/ecommerce/menu' as never)} />
      {list === null ? <ActivityIndicator color={C.accent} /> : null}
      <Hero label="Monthly recurring revenue" value={formatMoney(mrr(all), { cents: false })} sub={`${active.length} active · ${formatMoney(mrr(all) * 12, { cents: false })} a year`} />
      <Tiles columns={3}>
        <Tile label="Renewing in 7 days" value={String(renewing.length)} />
        <Tile label="Payment failed" value={String(failed.length)} warn={failed.length > 0} />
        <Tile label="Churn (30 days)" value={`${churn(all, today)}%`} />
      </Tiles>
      {edit ? (
        <Card title={edit.id ? edit.customerName || 'Subscription' : 'New subscription'}>
          <FormField label="Customer name">
            <TextField value={edit.customerName} onChangeText={(customerName) => setEdit({ ...edit, customerName })} accessibilityLabel="Customer name" />
          </FormField>
          <FormField label="Email">
            <TextField value={edit.email} onChangeText={(email) => setEdit({ ...edit, email })} keyboardType="email-address" autoCapitalize="none" accessibilityLabel="Email" />
          </FormField>
          <FormField label="Plan (e.g. Monthly coffee box)">
            <TextField value={edit.plan} onChangeText={(plan) => setEdit({ ...edit, plan })} accessibilityLabel="Plan" />
          </FormField>
          <PickField label="Product (optional)" value={edit.productId} options={products.filter((p) => !p.archived).map((p) => ({ id: p.id, label: p.name }))} onChange={(productId) => setEdit({ ...edit, productId })} allowNone="None" />
          <NumberField label="Price each time" value={edit.price} onChange={(price) => setEdit({ ...edit, price: price ?? 0 })} />
          <Chips options={(Object.keys(EVERY_LABEL) as Every[]).map((id) => ({ id, label: EVERY_LABEL[id] }))} value={edit.every} onChange={(every) => setEdit({ ...edit, every: every as Every })} />
          <FormField label="Next renewal (YYYY-MM-DD)">
            <TextField value={edit.nextRenewal ?? ''} onChangeText={(t) => setEdit({ ...edit, nextRenewal: t || null })} accessibilityLabel="Next renewal" />
          </FormField>
          <Chips options={(Object.keys(SUB_STATUS_LABEL) as SubStatus[]).map((id) => ({ id, label: SUB_STATUS_LABEL[id] }))} value={edit.status} onChange={(status) => setEdit({ ...edit, status: status as SubStatus, cancelledOn: status === 'cancelled' ? (edit.cancelledOn ?? today) : null })} />
          {edit.status === 'cancelled' ? (
            <FormField label="Why they cancelled">
              <TextField value={edit.cancelReason} onChangeText={(cancelReason) => setEdit({ ...edit, cancelReason })} accessibilityLabel="Why they cancelled" />
            </FormField>
          ) : null}
          <FormField label="Notes">
            <TextField value={edit.notes} onChangeText={(notes) => setEdit({ ...edit, notes })} multiline accessibilityLabel="Notes" />
          </FormField>
          <Button
            label="Save"
            onPress={async () => {
              if (!edit.plan.trim()) return setMsg('Enter the plan name.');
              if (edit.nextRenewal && !isDate(edit.nextRenewal)) return setMsg('Enter the date as YYYY-MM-DD.');
              await save(edit);
              setEdit(null);
            }}
          />
          {edit.id ? (
            <Button
              label="Delete"
              variant="secondary"
              onPress={async () => {
                await subscriptions.remove(edit.id!);
                setEdit(null);
                reload();
              }}
            />
          ) : null}
          <Button label="Cancel" variant="secondary" onPress={() => setEdit(null)} />
        </Card>
      ) : (
        <Button label="Add a subscriber" onPress={() => setEdit(blankSubscription(today))} />
      )}
      {msg ? <Text style={s.danger}>{msg}</Text> : null}
      {failed.length ? (
        <Card title="Payment failed: contact them">
          {failed.map((x) => (
            <View key={x.id} style={s.row}>
              <View style={s.flex}>
                <Text style={s.title}>{x.customerName || x.email}</Text>
                <Text style={s.small}>
                  {x.plan} · failed {x.failedPayments} time{x.failedPayments === 1 ? '' : 's'}
                  {x.lastFailedOn ? `, last ${x.lastFailedOn}` : ''}
                </Text>
              </View>
              <Button label="Paid now" variant="secondary" onPress={() => save({ ...x, status: 'active', failedPayments: 0, nextRenewal: nextDate(x.nextRenewal ?? today, x.every) })} />
            </View>
          ))}
        </Card>
      ) : null}
      <Card title="Renewals coming up">
        {renewing.length === 0 ? <Text style={s.muted}>Nothing renews in the next 7 days.</Text> : null}
        {renewing.map((x) => (
          <View key={x.id} style={{ gap: 6 }}>
            <InfoRow label={`${x.nextRenewal} · ${x.customerName || x.email} · ${x.plan}`} value={formatMoney(x.price)} tone={x.nextRenewal! < today ? 'warn' : undefined} />
            <View style={s.row}>
              <View style={s.flex}>
                <Button label="Renewed (paid)" variant="secondary" onPress={() => save({ ...x, nextRenewal: nextDate(x.nextRenewal ?? today, x.every) })} />
              </View>
              <View style={s.flex}>
                <Button label="Payment failed" variant="secondary" onPress={() => save({ ...x, status: 'past_due', failedPayments: x.failedPayments + 1, lastFailedOn: today })} />
              </View>
            </View>
          </View>
        ))}
      </Card>
      <Card title="All subscribers">
        {all.length === 0 ? <Text style={s.muted}>No subscribers yet.</Text> : null}
        {all.map((x) => (
          <Pressable key={x.id} onPress={() => setEdit(x)} accessibilityRole="button" style={s.row}>
            <View style={s.flex}>
              <Text style={s.title}>{x.customerName || x.email || 'Subscriber'}</Text>
              <Text style={s.small}>
                {x.plan} · {formatMoney(x.price)} {EVERY_LABEL[x.every].toLowerCase()}
                {x.nextRenewal && x.status === 'active' ? ` · next ${x.nextRenewal}` : ''}
              </Text>
            </View>
            <Badge label={SUB_STATUS_LABEL[x.status]} tone={x.status === 'active' ? 'success' : x.status === 'past_due' ? 'danger' : 'neutral'} />
          </Pressable>
        ))}
      </Card>
      {reasons.size ? (
        <Card title="Why people cancel">
          {[...reasons.entries()]
            .sort((a, b) => b[1] - a[1])
            .map(([r, n]) => (
              <InfoRow key={r} label={r} value={String(n)} />
            ))}
        </Card>
      ) : null}
      <Text style={s.small}>Connecting Shopify subscription apps or Stripe Billing (so renewals and failed payments come in by themselves): coming soon.</Text>
    </OwnerScreen>
  );
}
