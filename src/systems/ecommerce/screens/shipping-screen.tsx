// NexGain E-commerce: Shipping (More › Shipping).
//   To ship:   orders waiting, each with the cheapest / fastest courier for its
//              weight and destination, an address label and customs form to
//              print, tracking (sent to the channel) and "email the customer".
//   Rates:     your courier rates (until the courier connections are on).
//   Dropship:  orders for dropship / print-on-demand products, per supplier:
//              send, supplier order number, supplier cost (for profit), tracking.
//   Returns:   requests (yours and from the customer returns page), inspection
//              (restock / damaged / write off), refund / exchange / store credit;
//              returns rate per product.
//   Claims:    lost / damaged parcel claims.  Warranty: warranty claims.
//   Settings:  3PL, sender address, default weight, the branded tracking &
//              returns page, and shipping profit.
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, Share, StyleSheet, Text, View } from 'react-native';

import { FormField, SwitchRow, TextField } from '@/components/owner/form';
import { Badge, Button, Card, EmptyState, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';
import { sharePdf } from '@/lib/share-pdf';
import { supabase } from '@/lib/supabase';
import { useProducts, useSuppliers } from '@/systems/retail/data/stock';

import { EcIcons, ecStyles as s, Pills, Tile, Tiles } from '../components/ec-ui';
import { Chips, InfoRow, NumberField, PickField } from '../components/ec-form';
import { useCatalog } from '../data/catalog';
import { sendTrackingToChannel } from '../data/channels';
import { loadSlipOrders } from '../data/documents';
import { loadOrdersPage, useEcommerce, type EcOrder } from '../data/ecommerce';
import {
  addressLabelHtml,
  claimFrom,
  compareRates,
  customsFormHtml,
  deleteRate,
  dropshipFrom,
  emailTracking,
  inspectReturn,
  loadPageSettings,
  loadRates,
  loadReturns,
  loadReturnsReport,
  loadShippingProfit,
  loadTable,
  orderPageUrl,
  reasonLabel,
  resolveReturn,
  RETURN_STATUS_LABEL,
  saveRate,
  saveRow,
  savePageSettings,
  slugify,
  warrantyFrom,
  zoneFor,
  ZONES,
  type Address,
  type Claim,
  type DropshipOrder,
  type EcReturn,
  type PageSettings,
  type ReturnsReportRow,
  type ShippingRate,
  type Warranty,
} from '../data/shipping';
import { loadOrderDetail } from './order-screen';

/** "YYYY-MM-DD" this many days from today. */
const daysFromToday = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

type Tab = 'ship' | 'rates' | 'dropship' | 'returns' | 'claims' | 'warranty' | 'settings';
const TABS: { id: Tab; label: string }[] = [
  { id: 'ship', label: 'To ship' },
  { id: 'rates', label: 'Courier rates' },
  { id: 'dropship', label: 'Dropship' },
  { id: 'returns', label: 'Returns' },
  { id: 'claims', label: 'Claims' },
  { id: 'warranty', label: 'Warranty' },
  { id: 'settings', label: 'Settings' },
];

export function EcommerceShippingScreen() {
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>(TABS.some((t) => t.id === params.tab) ? (params.tab as Tab) : 'ship');
  return (
    <OwnerScreen>
      <PageHeader title="Shipping" subtitle="Couriers, labels, tracking, dropshipping and returns." onBack={() => goBack('/ecommerce/menu' as never)} />
      <Text style={s.small}>Australia Post, Sendle, StarTrack, Aramex, CouriersPlease, ShipStation and Shippit connections: coming soon. Until then, keep your rates here and type the courier’s tracking number.</Text>
      <Pills options={TABS} value={tab} onChange={setTab} />
      {tab === 'ship' ? <ToShip /> : null}
      {tab === 'rates' ? <Rates /> : null}
      {tab === 'dropship' ? <Dropship /> : null}
      {tab === 'returns' ? <Returns /> : null}
      {tab === 'claims' ? <Claims /> : null}
      {tab === 'warranty' ? <WarrantyTab /> : null}
      {tab === 'settings' ? <Settings /> : null}
    </OwnerScreen>
  );
}

function useSender(): { sender: Address | null; defaultWeight: number; pageSlug: string | null } {
  const ec = useEcommerce();
  const [extra, setExtra] = useState<{ sender: Address | null; defaultWeight: number; pageSlug: string | null }>({ sender: null, defaultWeight: 500, pageSlug: null });
  useFocusEffect(
    useCallback(() => {
      let live = true;
      Promise.all([supabase.from('ec_settings').select('sender_address, default_weight_g').maybeSingle(), loadPageSettings()]).then(([st, page]) => {
        if (!live) return;
        const r = (st.data ?? {}) as Record<string, unknown>;
        setExtra({ sender: (r.sender_address as Address | null) ?? null, defaultWeight: Number(r.default_weight_g ?? 500) || 500, pageSlug: page?.slug ?? null });
      });
      return () => {
        live = false;
      };
    }, []),
  );
  void ec;
  return extra;
}

// ---------------------------------------------------------------------------

function ToShip() {
  const business = useBusiness();
  const ec = useEcommerce();
  const { sender, defaultWeight, pageSlug } = useSender();
  const [orders, setOrders] = useState<EcOrder[] | null>(null);
  const [rates, setRates] = useState<ShippingRate[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  useFocusEffect(
    useCallback(() => {
      let live = true;
      Promise.all([loadOrdersPage('to_ship', 0), loadRates()]).then(([o, r]) => {
        if (!live) return;
        setOrders(o.orders);
        setRates(r);
      });
      return () => {
        live = false;
      };
    }, []),
  );
  if (!orders) return <ActivityIndicator color={C.accent} />;
  if (orders.length === 0) {
    return (
      <Card>
        <EmptyState icon={EcIcons.truck} message="Nothing waiting to ship." />
      </Card>
    );
  }
  return (
    <>
      {orders.map((o) => (
        <ShipCard
          key={o.id}
          order={o}
          open={open === o.id}
          onToggle={() => setOpen(open === o.id ? null : o.id)}
          rates={rates}
          sender={sender}
          defaultWeight={defaultWeight}
          pageSlug={pageSlug}
          businessName={business?.businessName ?? ''}
          channelKind={ec.channels.find((c) => c.id === o.channelId)?.kind ?? 'manual'}
        />
      ))}
    </>
  );
}

function ShipCard({
  order,
  open,
  onToggle,
  rates,
  sender,
  defaultWeight,
  pageSlug,
  businessName,
  channelKind,
}: {
  order: EcOrder;
  open: boolean;
  onToggle: () => void;
  rates: ShippingRate[];
  sender: Address | null;
  defaultWeight: number;
  pageSlug: string | null;
  businessName: string;
  channelKind: string;
}) {
  const catalog = useCatalog();
  const products = useProducts();
  const [detail, setDetail] = useState<Awaited<ReturnType<typeof loadOrderDetail>>>(null);
  const [weight, setWeight] = useState<number | null>(null);
  const [length, setLength] = useState<number | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [tracking, setTracking] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  async function expand() {
    onToggle();
    if (detail) return;
    const d = await loadOrderDetail(order.id);
    setDetail(d);
    // Parcel weight: the items' weights (variant, else product), else the default.
    const slips = await loadSlipOrders([order.id]);
    let grams = 0;
    for (const i of slips[0]?.items ?? []) {
      const p = products.find((x) => x.variants.some((v) => v.id === i.variantId));
      const w = (i.variantId ? catalog.variants.get(i.variantId)?.weightGrams : null) ?? (p ? catalog.products.get(p.id)?.weightGrams : null) ?? 0;
      grams += w * i.quantity;
    }
    setWeight(grams > 0 ? grams + 50 : defaultWeight);
    setTracking(d?.trackingNumber ?? '');
  }

  const a = (detail?.address ?? null) as Record<string, string> | null;
  const to: Address | null = a ? { name: a.name ?? order.customerName, address1: a.address1 ?? '', address2: a.address2, city: a.city ?? '', province: a.province ?? '', zip: a.zip ?? '', country: a.country ?? 'Australia', phone: a.phone } : null;
  const zone = to ? zoneFor(a?.country_code || to.country, to.zip) : 'metro';
  const cmp = compareRates(rates, { weightG: weight ?? defaultWeight, lengthCm: length, zone });
  const pick = cmp.list.find((r) => r.id === (chosen ?? (order.priority ? cmp.fastest : cmp.cheapest)));

  async function save() {
    setMessage(null);
    const { error } = await supabase
      .from('ec_orders')
      .update({
        tracking_number: tracking.trim(),
        carrier: pick ? pick.carrier : detail?.carrier ?? '',
        shipping_cost: pick?.price ?? detail?.shippingCost ?? 0,
        parcel_weight_g: weight,
        estimated_delivery: pick ? daysFromToday(pick.daysMax) : null,
      })
      .eq('id', order.id);
    if (error) return setMessage('Couldn’t save.');
    const r = await supabase.rpc('ec_set_order_status', { p_order: order.id, p_status: 'shipped', p_photo: null });
    if (r.error) return setMessage(r.error.message.replace(/^.*?ERROR:\s*/i, ''));
    if (channelKind === 'shopify') {
      const t = await sendTrackingToChannel(order.id, true);
      setMessage(t.error ? `Shipped. Tracking not sent to Shopify: ${t.error}` : 'Shipped. Shopify emails the customer their tracking.');
    } else setMessage('Shipped.');
  }

  return (
    <Card>
      <Pressable onPress={expand} accessibilityRole="button" style={s.row}>
        <View style={s.flex}>
          <Text style={s.title}>
            {order.orderNumber} · {order.customerName || 'No name'}
          </Text>
          <Text style={s.small}>{[order.shippingMethod, formatMoney(order.total)].filter(Boolean).join(' · ')}</Text>
        </View>
        {order.priority ? <Badge label="Express" tone="warning" /> : null}
      </Pressable>
      {open ? (
        !detail ? (
          <ActivityIndicator color={C.accent} />
        ) : (
          <View style={styles.form}>
            <Text style={s.small}>To: {to ? [to.address1, to.city, to.province, to.zip, to.country].filter(Boolean).join(', ') : 'No address on this order'} · {ZONES.find((z) => z.id === zone)?.label}</Text>
            <View style={styles.two}>
              <View style={s.flex}>
                <NumberField label="Parcel weight (g)" value={weight} integer onChange={setWeight} />
              </View>
              <View style={s.flex}>
                <NumberField label="Longest side (cm)" value={length} integer onChange={setLength} />
              </View>
            </View>
            {cmp.list.length === 0 ? (
              <Text style={s.muted}>No courier rates fit this parcel. Add your rates in the Courier rates tab.</Text>
            ) : (
              cmp.list.map((r) => (
                <Pressable key={r.id} onPress={() => setChosen(r.id)} accessibilityRole="radio" accessibilityState={{ selected: pick?.id === r.id }} style={[styles.rate, pick?.id === r.id && styles.rateOn]}>
                  <View style={s.flex}>
                    <Text style={s.title}>
                      {r.carrier} {r.service}
                    </Text>
                    <Text style={s.small}>
                      {r.daysMin}–{r.daysMax} days{r.express ? ' · express' : ''}
                    </Text>
                  </View>
                  <Text style={s.title}>{formatMoney(r.price)}</Text>
                  {r.id === cmp.cheapest ? <Badge label="Cheapest" tone="success" /> : null}
                  {r.id === cmp.fastest && r.id !== cmp.cheapest ? <Badge label="Fastest" tone="info" /> : null}
                </Pressable>
              ))
            )}
            {pick && detail.shippingTotal ? (
              <Text style={[s.small, detail.shippingTotal - pick.price - detail.packagingCost < 0 ? s.danger : null]}>
                Customer paid {formatMoney(detail.shippingTotal)} for shipping: you {detail.shippingTotal - pick.price >= 0 ? 'make' : 'lose'} {formatMoney(Math.abs(detail.shippingTotal - pick.price))} on it.
              </Text>
            ) : null}
            <View style={styles.links}>
              {to ? (
                <Pressable
                  onPress={() =>
                    sharePdf(
                      addressLabelHtml({ to, from: sender, orderNumber: order.orderNumber, weightG: weight, carrier: pick?.carrier ?? '', service: pick?.service ?? '', express: order.priority }),
                      `Label ${order.orderNumber}.pdf`,
                    )
                  }
                  accessibilityRole="button">
                  <Text style={styles.link}>Print address label</Text>
                </Pressable>
              ) : null}
              {to && zone === 'international' ? (
                <Pressable
                  onPress={() =>
                    sharePdf(
                      customsFormHtml({
                        to,
                        from: sender,
                        orderNumber: order.orderNumber,
                        currency: 'AUD',
                        reason: 'sale',
                        lines: detail.items.map((i) => ({ description: [i.name, i.variantName].filter(Boolean).join(' '), quantity: i.quantity, valueEach: i.unitPrice, weightG: Math.round((weight ?? defaultWeight) / Math.max(1, detail.items.reduce((t, x) => t + x.quantity, 0))), hsCode: '', origin: 'Australia' })),
                      }),
                      `Customs ${order.orderNumber}.pdf`,
                    )
                  }
                  accessibilityRole="button">
                  <Text style={styles.link}>Print customs form</Text>
                </Pressable>
              ) : null}
            </View>
            <FormField label="Courier tracking number">
              <TextField value={tracking} onChangeText={setTracking} autoCapitalize="characters" accessibilityLabel="Tracking number" />
            </FormField>
            <Button label="Mark shipped" onPress={save} />
            {order.customerEmail && channelKind !== 'shopify' ? (
              <Button
                label="Email the customer their tracking"
                variant="secondary"
                onPress={() =>
                  emailTracking({
                    to: order.customerEmail,
                    customerName: order.customerName,
                    orderNumber: order.orderNumber,
                    carrier: pick?.carrier ?? '',
                    trackingNumber: tracking,
                    trackingUrl: detail.trackingUrl,
                    pageUrl: orderPageUrl(pageSlug, order.orderNumber, order.customerEmail),
                    businessName,
                  })
                }
              />
            ) : null}
            {message ? <Text style={s.muted}>{message}</Text> : null}
          </View>
        )
      ) : null}
    </Card>
  );
}

// ---------------------------------------------------------------------------

function Rates() {
  const [list, setList] = useState<ShippingRate[]>([]);
  const [edit, setEdit] = useState<(Omit<ShippingRate, 'id'> & { id: string | null }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    loadRates().then(setList);
  }, []);
  useFocusEffect(reload);
  return (
    <Card title="Courier rates">
      <Text style={s.small}>Add each service’s price for a weight band and zone, e.g. Australia Post Parcel Post, up to 500 g, metro, $10.95, 2–4 days.</Text>
      {list.map((r, i) => (
        <Pressable key={r.id} onPress={() => setEdit({ ...r })} accessibilityRole="button" style={[styles.item, i > 0 && s.divider]}>
          <View style={s.flex}>
            <Text style={s.title}>
              {r.carrier} {r.service}
            </Text>
            <Text style={s.small}>
              Up to {r.maxWeightG} g · {ZONES.find((z) => z.id === r.zone)?.label} · {r.daysMin}–{r.daysMax} days{r.active ? '' : ' · off'}
            </Text>
          </View>
          <Text style={s.title}>{formatMoney(r.price)}</Text>
        </Pressable>
      ))}
      {edit ? (
        <View style={styles.form}>
          <FormField label="Courier">
            <TextField value={edit.carrier} onChangeText={(carrier) => setEdit({ ...edit, carrier })} placeholder="e.g. Sendle" accessibilityLabel="Courier" />
          </FormField>
          <FormField label="Service">
            <TextField value={edit.service} onChangeText={(service) => setEdit({ ...edit, service })} placeholder="e.g. Standard, Express" accessibilityLabel="Service" />
          </FormField>
          <Chips options={ZONES} value={edit.zone} onChange={(zone) => setEdit({ ...edit, zone })} />
          <View style={styles.two}>
            <View style={s.flex}>
              <NumberField label="Up to (grams)" value={edit.maxWeightG} integer onChange={(n) => setEdit({ ...edit, maxWeightG: n ?? 0 })} />
            </View>
            <View style={s.flex}>
              <NumberField label="Price ($)" value={edit.price} onChange={(n) => setEdit({ ...edit, price: n ?? 0 })} />
            </View>
          </View>
          <View style={styles.two}>
            <View style={s.flex}>
              <NumberField label="Days (from)" value={edit.daysMin} integer onChange={(n) => setEdit({ ...edit, daysMin: n ?? 0 })} />
            </View>
            <View style={s.flex}>
              <NumberField label="Days (to)" value={edit.daysMax} integer onChange={(n) => setEdit({ ...edit, daysMax: n ?? 0 })} />
            </View>
          </View>
          <NumberField label="Longest side allowed (cm, optional)" value={edit.maxLengthCm} integer onChange={(maxLengthCm) => setEdit({ ...edit, maxLengthCm })} />
          <SwitchRow label="Express" value={edit.express} onChange={(express) => setEdit({ ...edit, express })} />
          <SwitchRow label="Use this rate" value={edit.active} onChange={(active) => setEdit({ ...edit, active })} />
          {error ? <Text style={s.danger}>{error}</Text> : null}
          <Button
            label="Save rate"
            onPress={async () => {
              const e = await saveRate(edit);
              setError(e);
              if (!e) {
                setEdit(null);
                reload();
              }
            }}
          />
          {edit.id ? (
            <Button
              label="Delete rate"
              variant="secondary"
              onPress={async () => {
                await deleteRate(edit.id!);
                setEdit(null);
                reload();
              }}
            />
          ) : null}
          <Button label="Cancel" variant="secondary" onPress={() => setEdit(null)} />
        </View>
      ) : (
        <Button
          label="Add rate"
          variant="secondary"
          onPress={() => setEdit({ id: null, carrier: '', service: '', zone: 'metro', maxWeightG: 500, maxLengthCm: null, price: 0, daysMin: 2, daysMax: 5, express: false, active: true })}
        />
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------

function Dropship() {
  const suppliers = useSuppliers();
  const [list, setList] = useState<DropshipOrder[] | null>(null);
  const [edit, setEdit] = useState<DropshipOrder | null>(null);
  const reload = useCallback(() => {
    loadTable('ec_dropship_orders', dropshipFrom).then(setList);
  }, []);
  useFocusEffect(reload);
  if (!list) return <ActivityIndicator color={C.accent} />;
  return (
    <>
      <Text style={s.small}>CJ Dropshipping, AliExpress, Printful and Printify: coming soon (then these are sent and tracked automatically). Until then, place them with your supplier and record them here.</Text>
      {list.length === 0 ? (
        <Card>
          <EmptyState icon={EcIcons.box} message="No dropship or print-on-demand orders yet. Orders for those products appear here." />
        </Card>
      ) : null}
      {list.map((d) => (
        <Card key={d.id}>
          <Pressable onPress={() => setEdit(edit?.id === d.id ? null : { ...d })} accessibilityRole="button" style={s.row}>
            <View style={s.flex}>
              <Text style={s.title}>
                {suppliers.find((x) => x.id === d.supplierId)?.name ?? 'No supplier set'} · {d.kind === 'print_on_demand' ? 'print-on-demand' : 'dropship'}
              </Text>
              <Text style={s.small}>{d.items.map((i) => `${i.quantity} × ${i.name}${i.variant ? ` (${i.variant})` : ''}`).join(', ')}</Text>
            </View>
            <Badge label={d.status.replace('_', ' ')} tone={d.status === 'to_send' ? 'warning' : d.status === 'shipped' || d.status === 'delivered' ? 'success' : 'info'} />
          </Pressable>
          {edit?.id === d.id ? (
            <View style={styles.form}>
              <Chips
                options={['to_send', 'sent', 'in_production', 'shipped', 'delivered', 'problem', 'cancelled'].map((id) => ({ id, label: id.replace('_', ' ') }))}
                value={edit.status}
                onChange={(status) => setEdit({ ...edit, status })}
              />
              <FormField label="Supplier’s order number">
                <TextField value={edit.supplierOrderRef} onChangeText={(supplierOrderRef) => setEdit({ ...edit, supplierOrderRef })} accessibilityLabel="Supplier order number" />
              </FormField>
              <NumberField label="What the supplier charged you ($, for profit)" value={edit.supplierCost} onChange={(supplierCost) => setEdit({ ...edit, supplierCost })} />
              <FormField label="Tracking number (goes on the order)">
                <TextField value={edit.trackingNumber} onChangeText={(trackingNumber) => setEdit({ ...edit, trackingNumber })} autoCapitalize="characters" accessibilityLabel="Tracking number" />
              </FormField>
              <FormField label="Courier">
                <TextField value={edit.carrier} onChangeText={(carrier) => setEdit({ ...edit, carrier })} accessibilityLabel="Courier" />
              </FormField>
              <Button
                label="Save"
                onPress={async () => {
                  await saveRow('ec_dropship_orders', edit.id, {
                    status: edit.status,
                    supplier_order_ref: edit.supplierOrderRef.trim(),
                    supplier_cost: edit.supplierCost,
                    tracking_number: edit.trackingNumber.trim(),
                    carrier: edit.carrier.trim(),
                    sent_at: edit.status !== 'to_send' ? new Date().toISOString() : null,
                  });
                  setEdit(null);
                  reload();
                }}
              />
              <Pressable onPress={() => router.push({ pathname: '/ecommerce/order/[id]', params: { id: d.orderId } } as never)} accessibilityRole="button">
                <Text style={styles.link}>Open the order</Text>
              </Pressable>
            </View>
          ) : null}
        </Card>
      ))}
    </>
  );
}

// ---------------------------------------------------------------------------

function Returns() {
  const catalog = useCatalog();
  const products = useProducts();
  const [list, setList] = useState<EcReturn[] | null>(null);
  const [report, setReport] = useState<ReturnsReportRow[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const reload = useCallback(() => {
    loadReturns().then(setList);
    loadReturnsReport().then(setReport);
  }, []);
  useFocusEffect(reload);
  if (!list) return <ActivityIndicator color={C.accent} />;
  const nameOf = (productId: string) => products.find((p) => p.id === productId)?.name ?? 'Product';
  const worst = report.filter((r) => r.rate != null && r.returned > 0).sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0)).slice(0, 8);
  return (
    <>
      <Text style={s.small}>Start a return from an order (Orders › an order › Return). Customers can ask on your returns page (Settings tab).</Text>
      {list.length === 0 ? (
        <Card>
          <EmptyState icon={EcIcons.box} message="No returns yet." />
        </Card>
      ) : null}
      {list.map((r) => (
        <ReturnCard key={r.id} r={r} open={open === r.id} onToggle={() => setOpen(open === r.id ? null : r.id)} onChanged={reload} locations={catalog.locations} />
      ))}
      {worst.length ? (
        <Card title="Returns rate by product (180 days)">
          {worst.map((w) => (
            <InfoRow key={w.productId} label={nameOf(w.productId)} value={`${w.rate}% · ${w.returned} of ${w.sold}${w.topReason ? ` · ${reasonLabel(w.topReason)}` : ''}`} tone={(w.rate ?? 0) >= 10 ? 'bad' : 'warn'} />
          ))}
        </Card>
      ) : null}
    </>
  );
}

function ReturnCard({ r, open, onToggle, onChanged, locations }: { r: EcReturn; open: boolean; onToggle: () => void; onChanged: () => void; locations: { id: string; name: string }[] }) {
  const [outcomes, setOutcomes] = useState<Record<string, 'restock' | 'damaged' | 'write_off'>>({});
  const [store, setStore] = useState<string | null>(locations[0]?.id ?? null);
  const [amount, setAmount] = useState<number | null>(null);
  const [resolution, setResolution] = useState(r.resolution);
  const [cost, setCost] = useState<number | null>(r.returnShippingCost || null);
  const [error, setError] = useState<string | null>(null);
  const done = ['refunded', 'exchanged', 'credited', 'rejected', 'closed'].includes(r.status);
  return (
    <Card>
      <Pressable onPress={onToggle} accessibilityRole="button" style={s.row}>
        <View style={s.flex}>
          <Text style={s.title}>
            {r.number} · {r.customerName || 'Customer'}
          </Text>
          <Text style={s.small}>
            {reasonLabel(r.reason)} · wants {r.resolution.replace('_', ' ')} · {r.source === 'customer' ? 'from returns page' : 'added by you'} · {new Date(r.createdAt).toLocaleDateString('en-AU')}
          </Text>
        </View>
        <Badge label={RETURN_STATUS_LABEL[r.status] ?? r.status} tone={done ? 'neutral' : r.status === 'requested' ? 'warning' : 'info'} />
      </Pressable>
      {open ? (
        <View style={styles.form}>
          {r.details ? <Text style={s.body}>“{r.details}”</Text> : null}
          {r.status === 'requested' ? (
            <View style={styles.two}>
              <Button label="Approve" onPress={() => saveRow('ec_returns', r.id, { status: 'approved' }).then(onChanged)} fill />
              <Button label="Reject" variant="secondary" onPress={() => saveRow('ec_returns', r.id, { status: 'rejected' }).then(onChanged)} fill />
            </View>
          ) : null}
          {!done ? <NumberField label="Return shipping cost you paid ($)" value={cost} onChange={setCost} /> : null}
          {!done && cost !== r.returnShippingCost ? <Button label="Save cost" variant="secondary" onPress={() => saveRow('ec_returns', r.id, { return_shipping_cost: cost ?? 0 }).then(onChanged)} /> : null}
          <Text style={s.title}>Items</Text>
          {r.items.map((i) => (
            <View key={i.id} style={styles.item}>
              <Text style={[s.body, s.flex]}>
                {i.quantity} × {i.name}
              </Text>
              {i.outcome ? (
                <Badge label={i.outcome.replace('_', ' ')} tone={i.outcome === 'restock' ? 'success' : 'danger'} />
              ) : !done && r.status !== 'requested' ? (
                <Chips
                  options={[
                    { id: 'restock', label: 'Restock' },
                    { id: 'damaged', label: 'Damaged' },
                    { id: 'write_off', label: 'Write off' },
                  ]}
                  value={outcomes[i.id] ?? null}
                  onChange={(o) => setOutcomes({ ...outcomes, [i.id]: o })}
                />
              ) : null}
            </View>
          ))}
          {Object.keys(outcomes).length ? (
            <>
              {locations.length ? <PickField label="Restock into" value={store} options={locations.map((l) => ({ id: l.id, label: l.name }))} onChange={setStore} /> : null}
              <Button
                label="Save inspection"
                onPress={async () => {
                  const e = await inspectReturn(r.id, store, Object.entries(outcomes).map(([item, outcome]) => ({ item, outcome })));
                  setError(e);
                  if (!e) {
                    setOutcomes({});
                    onChanged();
                  }
                }}
              />
            </>
          ) : null}
          {!done && r.status !== 'requested' ? (
            <>
              <Chips
                options={[
                  { id: 'refund', label: 'Refund' },
                  { id: 'exchange', label: 'Exchange' },
                  { id: 'store_credit', label: 'Store credit' },
                ]}
                value={resolution}
                onChange={setResolution}
              />
              {resolution !== 'exchange' ? <NumberField label={resolution === 'refund' ? 'Refund amount ($)' : 'Store credit ($)'} value={amount} onChange={setAmount} /> : null}
              <Text style={s.small}>
                {resolution === 'refund'
                  ? 'Shopify orders: refund in Shopify too (it updates NexGain). Manual orders: refund the customer the way they paid.'
                  : resolution === 'exchange'
                    ? 'Make a new order for the replacement (Orders › New) and send it.'
                    : 'Store credit is saved against the customer’s email.'}
              </Text>
              <Button
                label="Finish return"
                onPress={async () => {
                  const e = await resolveReturn(r.id, resolution, amount ?? 0);
                  setError(e);
                  if (!e) onChanged();
                }}
              />
            </>
          ) : null}
          {error ? <Text style={s.danger}>{error}</Text> : null}
        </View>
      ) : null}
    </Card>
  );
}

// ---------------------------------------------------------------------------

function Claims() {
  const [list, setList] = useState<Claim[]>([]);
  const [edit, setEdit] = useState<(Omit<Claim, 'id'> & { id: string | null }) | null>(null);
  const reload = useCallback(() => {
    loadTable('ec_parcel_claims', claimFrom).then(setList);
  }, []);
  useFocusEffect(reload);
  return (
    <Card title="Lost & damaged parcel claims">
      {list.length === 0 && !edit ? <Text style={s.muted}>No claims. Parcels that stop moving for 5 days show in Notifications.</Text> : null}
      {list.map((c, i) => (
        <Pressable key={c.id} onPress={() => setEdit({ ...c })} accessibilityRole="button" style={[styles.item, i > 0 && s.divider]}>
          <View style={s.flex}>
            <Text style={s.title}>
              {c.carrier || 'Courier'} · {c.trackingNumber || 'no tracking'}
            </Text>
            <Text style={s.small}>
              {c.kind} · {c.claimRef ? `claim ${c.claimRef} · ` : ''}
              {c.amountClaimed != null ? `claimed ${formatMoney(c.amountClaimed)}` : ''}
              {c.amountPaid != null ? ` · paid ${formatMoney(c.amountPaid)}` : ''}
            </Text>
          </View>
          <Badge label={c.status} tone={c.status === 'paid' ? 'success' : c.status === 'rejected' ? 'danger' : 'info'} />
        </Pressable>
      ))}
      {edit ? (
        <View style={styles.form}>
          <FormField label="Courier">
            <TextField value={edit.carrier} onChangeText={(carrier) => setEdit({ ...edit, carrier })} accessibilityLabel="Courier" />
          </FormField>
          <FormField label="Tracking number">
            <TextField value={edit.trackingNumber} onChangeText={(trackingNumber) => setEdit({ ...edit, trackingNumber })} accessibilityLabel="Tracking number" />
          </FormField>
          <Chips options={(['lost', 'damaged', 'late'] as const).map((id) => ({ id, label: id }))} value={edit.kind} onChange={(kind) => setEdit({ ...edit, kind })} />
          <Chips options={['open', 'lodged', 'approved', 'paid', 'rejected', 'closed'].map((id) => ({ id, label: id }))} value={edit.status} onChange={(status) => setEdit({ ...edit, status })} />
          <FormField label="Claim reference">
            <TextField value={edit.claimRef} onChangeText={(claimRef) => setEdit({ ...edit, claimRef })} accessibilityLabel="Claim reference" />
          </FormField>
          <NumberField label="Amount claimed ($)" value={edit.amountClaimed} onChange={(amountClaimed) => setEdit({ ...edit, amountClaimed })} />
          <NumberField label="Amount paid ($)" value={edit.amountPaid} onChange={(amountPaid) => setEdit({ ...edit, amountPaid })} />
          <FormField label="Notes">
            <TextField value={edit.notes} onChangeText={(notes) => setEdit({ ...edit, notes })} multiline accessibilityLabel="Notes" />
          </FormField>
          <Button
            label="Save claim"
            onPress={async () => {
              await saveRow('ec_parcel_claims', edit.id, {
                carrier: edit.carrier.trim(),
                tracking_number: edit.trackingNumber.trim(),
                kind: edit.kind,
                status: edit.status,
                claim_ref: edit.claimRef.trim(),
                amount_claimed: edit.amountClaimed,
                amount_paid: edit.amountPaid,
                notes: edit.notes,
                lodged_on: edit.status !== 'open' ? (edit.lodgedOn ?? new Date().toISOString().slice(0, 10)) : null,
              });
              setEdit(null);
              reload();
            }}
          />
          <Button label="Cancel" variant="secondary" onPress={() => setEdit(null)} />
        </View>
      ) : (
        <Button label="Add claim" variant="secondary" onPress={() => setEdit({ id: null, orderId: null, carrier: '', trackingNumber: '', kind: 'lost', status: 'open', claimRef: '', amountClaimed: null, amountPaid: null, notes: '', lodgedOn: null })} />
      )}
    </Card>
  );
}

function WarrantyTab() {
  const products = useProducts();
  const suppliers = useSuppliers();
  const [list, setList] = useState<Warranty[]>([]);
  const [edit, setEdit] = useState<(Omit<Warranty, 'id' | 'createdAt'> & { id: string | null }) | null>(null);
  const reload = useCallback(() => {
    loadTable('ec_warranty_claims', warrantyFrom).then(setList);
  }, []);
  useFocusEffect(reload);
  return (
    <Card title="Warranty claims">
      {list.length === 0 && !edit ? <Text style={s.muted}>No warranty claims.</Text> : null}
      {list.map((w, i) => (
        <Pressable key={w.id} onPress={() => setEdit({ ...w })} accessibilityRole="button" style={[styles.item, i > 0 && s.divider]}>
          <View style={s.flex}>
            <Text style={s.title}>
              {products.find((p) => p.id === w.productId)?.name ?? 'Product'} · {w.customerName || 'Customer'}
            </Text>
            <Text style={s.small} numberOfLines={2}>
              {w.issue}
            </Text>
          </View>
          <Badge label={w.status.replace('_', ' ')} tone={['replaced', 'refunded', 'closed'].includes(w.status) ? 'success' : w.status === 'rejected' ? 'danger' : 'info'} />
        </Pressable>
      ))}
      {edit ? (
        <View style={styles.form}>
          <PickField label="Product" value={edit.productId} options={products.map((p) => ({ id: p.id, label: p.name }))} onChange={(productId) => setEdit({ ...edit, productId })} />
          <PickField label="Supplier (if they cover it)" value={edit.supplierId} options={suppliers.map((x) => ({ id: x.id, label: x.name }))} onChange={(supplierId) => setEdit({ ...edit, supplierId })} allowNone="None" />
          <FormField label="Customer name">
            <TextField value={edit.customerName} onChangeText={(customerName) => setEdit({ ...edit, customerName })} accessibilityLabel="Customer name" />
          </FormField>
          <FormField label="Customer email">
            <TextField value={edit.customerEmail} onChangeText={(customerEmail) => setEdit({ ...edit, customerEmail })} keyboardType="email-address" autoCapitalize="none" accessibilityLabel="Customer email" />
          </FormField>
          <FormField label="What’s wrong">
            <TextField value={edit.issue} onChangeText={(issue) => setEdit({ ...edit, issue })} multiline accessibilityLabel="Issue" />
          </FormField>
          <Chips options={['open', 'with_supplier', 'repair', 'replaced', 'refunded', 'rejected', 'closed'].map((id) => ({ id, label: id.replace('_', ' ') }))} value={edit.status} onChange={(status) => setEdit({ ...edit, status })} />
          <NumberField label="What it cost you ($)" value={edit.cost} onChange={(n) => setEdit({ ...edit, cost: n ?? 0 })} />
          <NumberField label="Credit from the supplier ($)" value={edit.supplierCredit} onChange={(n) => setEdit({ ...edit, supplierCredit: n ?? 0 })} />
          <Button
            label="Save"
            onPress={async () => {
              await saveRow('ec_warranty_claims', edit.id, {
                product_id: edit.productId,
                supplier_id: edit.supplierId,
                customer_name: edit.customerName.trim(),
                customer_email: edit.customerEmail.trim(),
                issue: edit.issue,
                status: edit.status,
                cost: edit.cost,
                supplier_credit: edit.supplierCredit,
                notes: edit.notes,
              });
              setEdit(null);
              reload();
            }}
          />
          <Button label="Cancel" variant="secondary" onPress={() => setEdit(null)} />
        </View>
      ) : (
        <Button
          label="Add warranty claim"
          variant="secondary"
          onPress={() => setEdit({ id: null, orderId: null, productId: null, supplierId: null, customerName: '', customerEmail: '', issue: '', status: 'open', cost: 0, supplierCredit: 0, notes: '' })}
        />
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------

function Settings() {
  const business = useBusiness();
  const catalog = useCatalog();
  const [loaded, setLoaded] = useState(false);
  const [tpl, setTpl] = useState<string | null>(null);
  const [sender, setSender] = useState<Address>({ name: '', address1: '', city: '', province: '', zip: '', country: 'Australia' });
  const [weight, setWeight] = useState<number | null>(500);
  const [page, setPage] = useState<PageSettings | null>(null);
  const [profit, setProfit] = useState<Awaited<ReturnType<typeof loadShippingProfit>> | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  useFocusEffect(
    useCallback(() => {
      Promise.all([supabase.from('ec_settings').select('default_3pl_location_id, sender_address, default_weight_g').maybeSingle(), loadPageSettings(), loadShippingProfit(30)]).then(([st, pg, pr]) => {
        const r = (st.data ?? {}) as Record<string, unknown>;
        setTpl((r.default_3pl_location_id as string | null) ?? null);
        if (r.sender_address) setSender(r.sender_address as Address);
        setWeight(Number(r.default_weight_g ?? 500) || 500);
        setPage(pg ?? { slug: slugify(business?.businessName ?? ''), brandColour: '#0B63E5', returnsEnabled: true, returnWindowDays: 30, returnsPolicy: '', supportEmail: business?.businessEmail ?? '' });
        setProfit(pr);
        setLoaded(true);
      });
    }, [business]),
  );
  if (!loaded || !page) return <ActivityIndicator color={C.accent} />;
  const url = orderPageUrl(page.slug);

  async function save() {
    setMessage(null);
    const biz = business?.id;
    if (!biz) return;
    const { error } = await supabase.from('ec_settings').update({ default_3pl_location_id: tpl, sender_address: sender.address1.trim() ? sender : null, default_weight_g: weight ?? 500 }).eq('business_id', biz);
    if (error) return setMessage({ text: 'Couldn’t save the shipping settings.', error: true });
    const e = await savePageSettings(page!);
    setMessage(e ? { text: e, error: true } : { text: 'Saved.' });
  }

  return (
    <>
      {profit ? (
        <Card title="Shipping profit (last 30 days)">
          <Tiles columns={2}>
            <Tile label="Customers paid for shipping" value={formatMoney(profit.charged, { cents: false })} />
            <Tile label="Shipping + packaging cost" value={formatMoney(profit.cost + profit.packaging, { cents: false })} />
            <Tile label="Profit on shipping" value={formatMoney(profit.profit, { cents: false })} warn={profit.profit < 0} />
            <Tile label="Per order" value={formatMoney(profit.perOrder)} warn={profit.perOrder < 0} />
          </Tiles>
          {profit.profit < 0 ? <Text style={s.small}>You’re paying more for shipping than customers pay. Raise shipping prices, lift the free-shipping threshold, or try a cheaper courier.</Text> : null}
        </Card>
      ) : null}
      <Card title="Who ships your orders">
        <PickField
          label="3PL warehouse (orders are fulfilled there and stock comes from it)"
          value={tpl}
          options={catalog.locations.map((l) => ({ id: l.id, label: l.name }))}
          onChange={setTpl}
          allowNone="I pack them myself"
        />
        <NumberField label="Usual parcel weight (g)" value={weight} integer onChange={setWeight} />
      </Card>
      <Card title="Sender address (on labels)">
        <FormField label="Name">
          <TextField value={sender.name} onChangeText={(name) => setSender({ ...sender, name })} accessibilityLabel="Sender name" />
        </FormField>
        <FormField label="Street address">
          <TextField value={sender.address1} onChangeText={(address1) => setSender({ ...sender, address1 })} accessibilityLabel="Sender street" />
        </FormField>
        <View style={styles.two}>
          <View style={s.flex}>
            <FormField label="Suburb">
              <TextField value={sender.city} onChangeText={(city) => setSender({ ...sender, city })} accessibilityLabel="Sender suburb" />
            </FormField>
          </View>
          <View style={styles.small}>
            <FormField label="State">
              <TextField value={sender.province} onChangeText={(province) => setSender({ ...sender, province })} accessibilityLabel="Sender state" />
            </FormField>
          </View>
          <View style={styles.small}>
            <FormField label="Postcode">
              <TextField value={sender.zip} onChangeText={(zip) => setSender({ ...sender, zip })} accessibilityLabel="Sender postcode" />
            </FormField>
          </View>
        </View>
      </Card>
      <Card title="Your tracking & returns page">
        <Text style={s.small}>Customers enter their order number and email to see their tracking and ask for a return.</Text>
        <FormField label="Link name">
          <TextField value={page.slug} onChangeText={(slug) => setPage({ ...page, slug: slug.toLowerCase().replace(/[^a-z0-9-]/g, '') })} autoCapitalize="none" accessibilityLabel="Page link name" />
        </FormField>
        {url ? (
          <Pressable onPress={() => Share.share({ message: url })} accessibilityRole="button">
            <Text style={styles.link}>{url}</Text>
          </Pressable>
        ) : null}
        <FormField label="Brand colour">
          <TextField value={page.brandColour} onChangeText={(brandColour) => setPage({ ...page, brandColour })} autoCapitalize="characters" accessibilityLabel="Brand colour" />
        </FormField>
        <SwitchRow label="Customers can ask for returns" value={page.returnsEnabled} onChange={(returnsEnabled) => setPage({ ...page, returnsEnabled })} />
        <NumberField label="Return window (days after delivery)" value={page.returnWindowDays} integer onChange={(n) => setPage({ ...page, returnWindowDays: n ?? 30 })} />
        <FormField label="Returns policy (shown on the page)">
          <TextField value={page.returnsPolicy} onChangeText={(returnsPolicy) => setPage({ ...page, returnsPolicy })} multiline maxLength={4000} accessibilityLabel="Returns policy" />
        </FormField>
        <FormField label="Support email">
          <TextField value={page.supportEmail} onChangeText={(supportEmail) => setPage({ ...page, supportEmail })} keyboardType="email-address" autoCapitalize="none" accessibilityLabel="Support email" />
        </FormField>
      </Card>
      {message ? <Text style={message.error ? s.danger : styles.ok}>{message.text}</Text> : null}
      <Button label="Save settings" onPress={save} />
    </>
  );
}

const styles = StyleSheet.create({
  ok: { color: C.success, fontSize: 14, fontWeight: '600' },
  link: { color: C.accent, fontSize: 14, fontWeight: '700' },
  form: { gap: Spacing.two, paddingTop: Spacing.two },
  two: { flexDirection: 'row', gap: Spacing.two },
  small: { width: 90 },
  item: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two + 2, flexWrap: 'wrap' },
  links: { flexDirection: 'row', gap: Spacing.four, flexWrap: 'wrap' },
  rate: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, padding: Spacing.three - 4, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border },
  rateOn: { borderColor: C.accent, backgroundColor: C.accentSoft },
});
