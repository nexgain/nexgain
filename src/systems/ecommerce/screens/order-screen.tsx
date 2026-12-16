// NexGain E-commerce: one order (Orders › an order).
//   Status and actions (packing, packed, shipped, delivered, on hold, returned,
//   cancelled), express flag, fraud check ("Check first" with the reasons, and
//   "Looks fine"), items with variants and personalisation, gift note / gift
//   wrap / hide prices, shipping address and method, payment (and a payment
//   link for manual orders), discount codes, fees, the PROFIT on this order,
//   tracking (sent back to the channel), internal notes, who packed it and the
//   packing photo, and the timeline of everything that happened.
import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, Share, StyleSheet, Text, View } from 'react-native';

import { FormField, SwitchRow, TextField } from '@/components/owner/form';
import { Badge, Button, Card, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { formatMoney } from '@/data/payroll';
import { businessUsesGst } from '@/data/super-rules';
import { router } from '@/lib/nav';
import { sharePdf } from '@/lib/share-pdf';
import { supabase } from '@/lib/supabase';

import { ecStyles as s, StatusTag } from '../components/ec-ui';
import { InfoRow, NumberField } from '../components/ec-form';
import { channelName } from '../constants/ecommerce-types';
import { checkOrderPayment, orderPaymentLink, sendTrackingToChannel } from '../data/channels';
import { addressLines, loadSlipOrders, packingSlipsHtml } from '../data/documents';
import {
  isLate,
  needsCheck,
  orderFrom,
  orderStatusLabel,
  PAYMENT_STATUS_LABEL,
  setOrderStatus,
  useEcommerce,
  type EcOrder,
  type OrderStatus,
} from '../data/ecommerce';
import { orderProfit } from '../data/order-profit';

type Row = Record<string, unknown>;
type Item = { id: string; name: string; variantName: string; sku: string; quantity: number; refunded: number; unitPrice: number; total: number; unitCost: number | null; stockMode: string; backordered: number; properties: { name: string; value: string }[] };
export type OrderDetail = EcOrder & {
  customerPhone: string;
  address: Row | null;
  subtotal: number;
  discountTotal: number;
  shippingTotal: number;
  taxTotal: number;
  feesTotal: number;
  platformFees: number;
  costTotal: number;
  shippingCost: number;
  packagingCost: number;
  discountCodes: string[];
  notes: string;
  internalNotes: string;
  giftNote: string;
  giftWrap: boolean;
  hidePrices: boolean;
  riskReasons: string[];
  trackingUrl: string;
  carrier: string;
  packedAt: string | null;
  packingPhoto: string;
  paymentLinkUrl: string;
  externalId: string | null;
  items: Item[];
  events: { id: string; kind: string; message: string; actor: string; at: string }[];
};

const n = (v: unknown) => (v == null || v === '' ? 0 : Number(v) || 0);
const s2 = (v: unknown) => (typeof v === 'string' ? v : '');

export async function loadOrderDetail(id: string): Promise<OrderDetail | null> {
  const [{ data, error }, events] = await Promise.all([
    supabase
      .from('ec_orders')
      .select('*, ec_order_items (id, name, variant_name, sku, quantity, refunded_quantity, unit_price, total, unit_cost, stock_mode, backordered, properties, sort)')
      .eq('id', id)
      .maybeSingle(),
    supabase.from('ec_order_events').select('id, kind, message, actor_name, created_at').eq('order_id', id).order('created_at', { ascending: false }).limit(100),
  ]);
  if (error || !data) return null;
  const r = data as Row;
  return {
    ...orderFrom(r),
    customerPhone: s2(r.customer_phone),
    address: (r.shipping_address as Row | null) ?? null,
    subtotal: n(r.subtotal),
    discountTotal: n(r.discount_total),
    shippingTotal: n(r.shipping_total),
    taxTotal: n(r.tax_total),
    feesTotal: n(r.fees_total),
    platformFees: n(r.platform_fees),
    costTotal: n(r.cost_total),
    shippingCost: n(r.shipping_cost),
    packagingCost: n(r.packaging_cost),
    discountCodes: Array.isArray(r.discount_codes) ? (r.discount_codes as string[]) : [],
    notes: s2(r.notes),
    internalNotes: s2(r.internal_notes),
    giftNote: s2(r.gift_note),
    giftWrap: r.gift_wrap === true,
    hidePrices: r.hide_prices === true,
    riskReasons: Array.isArray(r.risk_reasons) ? (r.risk_reasons as string[]) : [],
    trackingUrl: s2(r.tracking_url),
    carrier: s2(r.carrier),
    packedAt: (r.packed_at as string | null) ?? null,
    packingPhoto: s2(r.packing_photo),
    paymentLinkUrl: s2(r.payment_link_url),
    externalId: (r.external_id as string | null) ?? null,
    items: ((r.ec_order_items ?? []) as Row[])
      .sort((a, b) => n(a.sort) - n(b.sort))
      .map((x) => ({
        id: s2(x.id),
        name: s2(x.name),
        variantName: s2(x.variant_name),
        sku: s2(x.sku),
        quantity: n(x.quantity),
        refunded: n(x.refunded_quantity),
        unitPrice: n(x.unit_price),
        total: n(x.total),
        unitCost: x.unit_cost == null ? null : n(x.unit_cost),
        stockMode: s2(x.stock_mode),
        backordered: n(x.backordered),
        properties: Array.isArray(x.properties) ? (x.properties as { name: string; value: string }[]) : [],
      })),
    events: ((events.data ?? []) as Row[]).map((e) => ({ id: s2(e.id), kind: s2(e.kind), message: s2(e.message), actor: s2(e.actor_name), at: s2(e.created_at) })),
  };
}

/** The order, its packing photo link, and (for payment links) whether the customer has now paid. */
async function fetchOrder(id: string): Promise<{ order: OrderDetail | null; photo: string | null }> {
  let o = await loadOrderDetail(id);
  if (o && o.paymentLinkUrl && o.paymentStatus === 'pending') {
    const r = await checkOrderPayment(o.id);
    if (r.data?.paid) o = await loadOrderDetail(o.id);
  }
  const photo = o?.packingPhoto ? ((await supabase.storage.from('business-files').createSignedUrl(o.packingPhoto, 3600)).data?.signedUrl ?? null) : null;
  return { order: o, photo };
}

const NEXT: Record<OrderStatus, OrderStatus[]> = {
  unfulfilled: ['packing', 'packed', 'shipped', 'on_hold', 'cancelled'],
  packing: ['packed', 'shipped', 'on_hold', 'cancelled'],
  packed: ['shipped', 'on_hold', 'cancelled'],
  shipped: ['delivered', 'returned'],
  delivered: ['returned'],
  returned: [],
  on_hold: ['unfulfilled', 'cancelled'],
  cancelled: ['unfulfilled'],
};
const ACTION: Record<OrderStatus, string> = {
  unfulfilled: 'Back to “to pack”',
  packing: 'Start packing',
  packed: 'Mark packed',
  shipped: 'Mark shipped',
  delivered: 'Mark delivered',
  returned: 'Mark returned',
  on_hold: 'Put on hold',
  cancelled: 'Cancel order',
};

export function EcommerceOrderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const ec = useEcommerce();
  const business = useBusiness();
  const usesGst = businessUsesGst(business);
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState('');
  const [tracking, setTracking] = useState({ number: '', url: '', carrier: '' });
  const [shippingCost, setShippingCost] = useState<number | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const load = useCallback(() => {
    if (!id) return;
    fetchOrder(id).then(({ order: o, photo }) => {
      setOrder(o);
      setLoading(false);
      setPhotoUrl(photo);
      if (o) {
        setNotes(o.internalNotes);
        setTracking({ number: o.trackingNumber, url: o.trackingUrl, carrier: o.carrier });
        setShippingCost(o.shippingCost || null);
      }
    });
  }, [id, setOrder, setLoading, setPhotoUrl, setNotes, setTracking, setShippingCost]);

  useFocusEffect(load);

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
  const isChannelOrder = !!order.externalId && channel?.kind === 'shopify';
  const profit = orderProfit(order, usesGst);

  async function update(cols: Row, success: string) {
    setBusy(true);
    const { error } = await supabase.from('ec_orders').update({ ...cols, updated_at: new Date().toISOString() }).eq('id', order!.id);
    setBusy(false);
    if (error) return setMessage({ text: 'Couldn’t save. Please try again.', error: true });
    setMessage({ text: success });
    load();
  }

  async function move(status: OrderStatus) {
    setConfirmCancel(false);
    setBusy(true);
    const e = await setOrderStatus(order!.id, status);
    setBusy(false);
    if (e) return setMessage({ text: e, error: true });
    setMessage({ text: `Order ${ACTION[status].toLowerCase().replace(/^mark |^start |^put |^back to /, '')}.` });
    load();
  }

  async function saveTracking() {
    setBusy(true);
    const { error } = await supabase
      .from('ec_orders')
      .update({ tracking_number: tracking.number.trim(), tracking_url: tracking.url.trim(), carrier: tracking.carrier.trim(), shipping_cost: shippingCost ?? 0 })
      .eq('id', order!.id);
    if (error) {
      setBusy(false);
      return setMessage({ text: 'Couldn’t save the tracking.', error: true });
    }
    if (isChannelOrder && tracking.number.trim()) {
      const r = await sendTrackingToChannel(order!.id, true);
      setMessage(r.error ? { text: `Saved, but not sent to ${channel?.name}: ${r.error}`, error: true } : { text: `Tracking saved and sent to ${channel?.name} (it emails the customer).` });
    } else setMessage({ text: 'Tracking saved.' });
    setBusy(false);
    load();
  }

  async function paymentLink() {
    setBusy(true);
    const r = await orderPaymentLink(order!.id);
    setBusy(false);
    if (r.error || !r.data?.url) return setMessage({ text: r.error ?? 'Couldn’t make the link.', error: true });
    await Share.share({ message: `Here’s the link to pay for your order ${order!.orderNumber}: ${r.data.url}` }).catch(() => {});
    load();
  }

  return (
    <OwnerScreen>
      <PageHeader
        title={order.orderNumber || 'Order'}
        subtitle={`${channel ? channel.name || channelName(channel.kind) : 'Manual'} · ${new Date(order.placedAt).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' })}`}
        onBack={back}
      />
      {message ? <Text style={message.error ? s.danger : styles.ok}>{message.text}</Text> : null}
      <View style={[s.row, styles.tags]}>
        <StatusTag status={order.status} late={isLate(order)} label={orderStatusLabel(order)} />
        <Badge label={PAYMENT_STATUS_LABEL[order.paymentStatus]} tone={order.paymentStatus === 'paid' ? 'success' : order.paymentStatus === 'pending' ? 'warning' : 'neutral'} />
        {order.priority ? <Badge label="Express" tone="warning" /> : null}
        {order.shipBy && ['unfulfilled', 'packing', 'packed'].includes(order.status) ? <Text style={s.small}>Ship by {order.shipBy}</Text> : null}
        {order.expectedShipDate ? <Text style={s.small}>Pre-order: ships {order.expectedShipDate}</Text> : null}
      </View>

      {needsCheck(order) ? (
        <Card>
          <Text style={[s.title, s.danger]}>Check this order before shipping</Text>
          <Text style={s.body}>{order.riskReasons.join(' · ') || 'Flagged as risky.'}</Text>
          <Text style={s.small}>Signs of fraud or a likely chargeback. Check the name, address and email match, or contact the customer. Cancel and refund if it doesn’t look right.</Text>
          <Button label="It looks fine" variant="secondary" onPress={() => update({ risk_cleared: true }, 'Marked as checked.')} />
        </Card>
      ) : null}

      <Card title="Next step">
        <View style={styles.actions}>
          {NEXT[order.status].filter((st) => st !== 'cancelled').map((st) => (
            <Pressable key={st} onPress={() => move(st)} disabled={busy} accessibilityRole="button" style={({ pressed }) => [styles.action, pressed && s.pressed]}>
              <Text style={styles.actionText}>{ACTION[st]}</Text>
            </Pressable>
          ))}
        </View>
        <SwitchRow label="Express / priority" hint="Shown first in the packing queue." value={order.priority} onChange={(v) => update({ priority: v }, v ? 'Marked express.' : 'No longer express.')} />
        <Pressable
          onPress={async () => {
            const slips = await loadSlipOrders([order.id]);
            await sharePdf(packingSlipsHtml(slips, business?.businessName ?? ''), `Packing slip ${order.orderNumber}.pdf`);
          }}
          accessibilityRole="button"
          hitSlop={6}>
          <Text style={styles.link}>Print packing slip</Text>
        </Pressable>
        {order.status === 'shipped' || order.status === 'delivered' ? (
          <Pressable onPress={() => router.push({ pathname: '/ecommerce/return/new', params: { order: order.id } } as never)} accessibilityRole="button" hitSlop={6}>
            <Text style={styles.link}>Start a return or exchange</Text>
          </Pressable>
        ) : null}
        {NEXT[order.status].includes('cancelled') ? (
          confirmCancel ? (
            <View style={styles.confirm}>
              <Text style={s.body}>Cancel this order? Its stock goes back on the shelf.{isChannelOrder ? ` Refund the customer in ${channel?.name} too.` : ''}</Text>
              <Button label="Yes, cancel it" onPress={() => move('cancelled')} />
              <Button label="Keep it" variant="secondary" onPress={() => setConfirmCancel(false)} />
            </View>
          ) : (
            <Pressable onPress={() => setConfirmCancel(true)} accessibilityRole="button" hitSlop={6}>
              <Text style={[styles.link, s.danger]}>Cancel order</Text>
            </Pressable>
          )
        ) : null}
      </Card>

      <Card title="Customer">
        <Text style={s.title}>{order.customerName || 'No name'}</Text>
        {order.customerEmail ? <Text style={s.muted}>{order.customerEmail}</Text> : null}
        {order.customerPhone ? <Text style={s.muted}>{order.customerPhone}</Text> : null}
        {addressLines(order.address).length ? <Text style={s.body}>{addressLines(order.address).join('\n')}</Text> : null}
        {order.shippingMethod ? <Text style={s.small}>Shipping: {order.shippingMethod}</Text> : null}
      </Card>

      <Card title="Items">
        {order.items.map((item, i) => (
          <View key={item.id} style={[styles.item, i > 0 && s.divider]}>
            <View style={s.flex}>
              <Text style={s.title}>
                {item.quantity} × {item.name}
              </Text>
              {item.variantName || item.sku ? <Text style={s.small}>{[item.variantName, item.sku].filter(Boolean).join(' · ')}</Text> : null}
              {item.properties.map((p) => (
                <Text key={p.name} style={s.body}>
                  {p.name}: <Text style={styles.bold}>{p.value}</Text>
                </Text>
              ))}
              {item.refunded ? <Text style={[s.small, s.warn]}>{item.refunded} refunded</Text> : null}
              {item.backordered ? <Text style={[s.small, s.danger]}>{item.backordered} not in stock (backordered)</Text> : null}
              {['supplier', 'print_on_demand', 'digital'].includes(item.stockMode) ? (
                <Text style={s.small}>{item.stockMode === 'digital' ? 'Digital: no shipping' : item.stockMode === 'supplier' ? 'Shipped by the supplier' : 'Made by the print partner'}</Text>
              ) : null}
            </View>
            <Text style={s.body}>{formatMoney(item.total)}</Text>
          </View>
        ))}
        {order.giftWrap || order.giftNote || order.hidePrices ? (
          <View style={styles.gift}>
            {order.giftWrap ? <Text style={s.title}>Gift wrap this order</Text> : null}
            {order.hidePrices ? <Text style={s.body}>Hide prices (packing slip has none)</Text> : null}
            {order.giftNote ? <Text style={s.body}>Gift note: “{order.giftNote}”</Text> : null}
          </View>
        ) : null}
        {order.notes ? <Text style={s.muted}>Customer note: {order.notes}</Text> : null}
      </Card>

      <Card title="Payment">
        <InfoRow label="Subtotal" value={formatMoney(order.subtotal)} />
        {order.discountTotal ? <InfoRow label={`Discount${order.discountCodes.length ? ` (${order.discountCodes.join(', ')})` : ''}`} value={`-${formatMoney(order.discountTotal)}`} /> : null}
        <InfoRow label="Shipping charged" value={formatMoney(order.shippingTotal)} />
        <InfoRow label={`Total${usesGst ? ' (incl. GST)' : ''}`} value={formatMoney(order.total)} strong />
        {order.taxTotal ? <Text style={s.small}>Includes {formatMoney(order.taxTotal)} GST</Text> : null}
        {order.refundedTotal ? <InfoRow label="Refunded" value={`-${formatMoney(order.refundedTotal)}`} tone="warn" /> : null}
        {order.paymentStatus === 'pending' && !isChannelOrder ? (
          <>
            <Button label={order.paymentLinkUrl ? 'Send the payment link again' : 'Request payment (link)'} variant="secondary" onPress={paymentLink} disabled={busy} />
            {order.paymentLinkUrl ? (
              <Pressable onPress={() => Clipboard.setStringAsync(order.paymentLinkUrl)} accessibilityRole="button" hitSlop={6}>
                <Text style={styles.link}>Copy payment link</Text>
              </Pressable>
            ) : null}
            <Button label="Mark as paid (cash / transfer)" variant="secondary" onPress={() => update({ payment_status: 'paid', paid_at: new Date().toISOString() }, 'Marked as paid.')} />
          </>
        ) : null}
      </Card>

      <Card title="Profit on this order">
        <InfoRow label={`Sale${usesGst ? ' (ex GST)' : ''}`} value={formatMoney(profit.sale)} />
        {profit.refunds ? <InfoRow label="Refunds" value={`-${formatMoney(profit.refunds)}`} /> : null}
        <InfoRow label="Product costs (landed)" value={`-${formatMoney(profit.goods)}`} />
        <InfoRow label="Shipping you paid" value={`-${formatMoney(profit.shipping)}`} />
        <InfoRow label="Packaging" value={`-${formatMoney(profit.packaging)}`} />
        <InfoRow label="Payment & platform fees" value={`-${formatMoney(profit.fees)}`} />
        <InfoRow label="Profit" value={formatMoney(profit.profit)} strong tone={profit.profit >= 0 ? 'good' : 'bad'} />
        <Text style={s.small}>
          {profit.margin}% margin{profit.missingCosts ? ' · some items have no cost yet, so this is higher than it really is' : ''}. Ad spend is counted in your overall profit.
        </Text>
      </Card>

      <Card title="Shipping & tracking">
        <FormField label="Courier">
          <TextField value={tracking.carrier} onChangeText={(carrier) => setTracking({ ...tracking, carrier })} placeholder="e.g. Australia Post" accessibilityLabel="Courier" />
        </FormField>
        <FormField label="Tracking number">
          <TextField value={tracking.number} onChangeText={(number) => setTracking({ ...tracking, number })} autoCapitalize="characters" accessibilityLabel="Tracking number" />
        </FormField>
        <FormField label="Tracking link (optional)">
          <TextField value={tracking.url} onChangeText={(url) => setTracking({ ...tracking, url })} autoCapitalize="none" keyboardType="url" accessibilityLabel="Tracking link" />
        </FormField>
        <NumberField label="What the shipping cost you ($)" value={shippingCost} onChange={setShippingCost} />
        <Button label={isChannelOrder ? `Save and send to ${channel?.name}` : 'Save tracking'} onPress={saveTracking} disabled={busy} />
      </Card>

      {order.packedByName || photoUrl ? (
        <Card title="Packing">
          {order.packedByName ? <Text style={s.body}>Packed by {order.packedByName}{order.packedAt ? ` · ${new Date(order.packedAt).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' })}` : ''}</Text> : null}
          {photoUrl ? <Image source={{ uri: photoUrl }} style={styles.photo} contentFit="cover" accessibilityLabel="Packing photo" /> : null}
        </Card>
      ) : null}

      <Card title="Internal notes (only your team sees these)">
        <TextField value={notes} onChangeText={setNotes} multiline maxLength={2000} placeholder="e.g. Customer asked for no plastic" accessibilityLabel="Internal notes" />
        <Button label="Save notes" variant="secondary" onPress={() => update({ internal_notes: notes.trim() }, 'Notes saved.')} disabled={busy || notes === order.internalNotes} />
      </Card>

      <Card title="Timeline">
        {order.events.length === 0 ? <Text style={s.muted}>Nothing yet.</Text> : null}
        {order.events.map((e, i) => (
          <View key={e.id} style={[styles.event, i > 0 && s.divider]}>
            <Text style={s.body}>{e.message}</Text>
            <Text style={s.small}>
              {new Date(e.at).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' })}
              {e.actor ? ` · ${e.actor}` : ''}
            </Text>
          </View>
        ))}
      </Card>
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  ok: { color: C.success, fontSize: 14, fontWeight: '600' },
  link: { color: C.accent, fontSize: 14, fontWeight: '700' },
  bold: { fontWeight: '800' },
  tags: { flexWrap: 'wrap' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  action: { minHeight: 40, paddingHorizontal: Spacing.three, borderRadius: Radius.pill, backgroundColor: C.accent, justifyContent: 'center' },
  actionText: { color: C.onAccent, fontSize: 14, fontWeight: '700' },
  confirm: { gap: Spacing.two, padding: Spacing.three - 4, borderRadius: Radius.medium, backgroundColor: C.dangerSoft },
  item: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.two, paddingVertical: Spacing.two },
  gift: { gap: 2, padding: Spacing.three - 4, borderRadius: Radius.medium, backgroundColor: C.warningSoft },
  photo: { width: '100%', height: 220, borderRadius: Radius.medium },
  event: { paddingVertical: Spacing.two, gap: 2 },
});
