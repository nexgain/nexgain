// NexGain E-commerce: a manual order (Home's "New order", Orders › New):
// a phone, DM or market sale. Choose the products (or scan them), the
// customer, shipping and discount, gift options, express, and whether it's
// paid. Stock comes off straight away. Unpaid orders get a "Request payment"
// link on the order page (Stripe, the business's own account).
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { FormField, SwitchRow, TextField } from '@/components/owner/form';
import { Button, Card, goBack, Icon, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';
import { BarcodeScanner } from '@/systems/retail/components/barcode-scanner';
import { lookupBarcode, useProducts, useStockLevels } from '@/systems/retail/data/stock';

import { ecStyles as s } from '../components/ec-ui';
import { Chips, InfoRow, NumberField, PickField } from '../components/ec-form';
import { productExtra, sellable, useCatalog, variantPrice } from '../data/catalog';
import { createManualOrder, type ManualOrder } from '../data/ecommerce';
import { variantName } from './stock-screen';

type Line = { variantId: string; label: string; quantity: number; unitPrice: number; available: number | null };

export function EcommerceNewOrderScreen() {
  const params = useLocalSearchParams<{ channel?: string }>();
  const products = useProducts();
  const catalog = useCatalog();
  const levels = useStockLevels();
  const [lines, setLines] = useState<Line[]>([]);
  const [o, setO] = useState<Omit<ManualOrder, 'items'>>({
    customerName: '',
    customerEmail: '',
    customerPhone: '',
    address: null,
    channel: params.channel === 'in_person' ? 'in_person' : 'manual',
    paid: false,
    shipping: 0,
    discount: 0,
    note: '',
    giftNote: '',
    giftWrap: false,
    hidePrices: false,
    priority: false,
  });
  const [ship, setShip] = useState(false);
  const [addr, setAddr] = useState({ address1: '', city: '', province: '', zip: '', country: 'Australia' });
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (c: Partial<typeof o>) => setO((x) => ({ ...x, ...c }));

  const options = products
    .filter((p) => !p.archived && productExtra(catalog, p.id).status !== 'archived')
    .flatMap((p) =>
      p.variants.map((v) => {
        const q = sellable(catalog, levels, p, v.id);
        return { id: v.id, label: variantName(p, v.id), detail: `${formatMoney(variantPrice(catalog, p, v.id) ?? 0)}${q === null ? '' : ` · ${q} in stock`}` };
      }),
    );

  function add(variantId: string | null) {
    if (!variantId) return;
    const p = products.find((x) => x.variants.some((v) => v.id === variantId));
    if (!p) return;
    setLines((ls) => {
      const have = ls.find((l) => l.variantId === variantId);
      if (have) return ls.map((l) => (l.variantId === variantId ? { ...l, quantity: l.quantity + 1 } : l));
      return [...ls, { variantId, label: variantName(p, variantId), quantity: 1, unitPrice: variantPrice(catalog, p, variantId) ?? 0, available: sellable(catalog, levels, p, variantId) }];
    });
  }

  const subtotal = lines.reduce((t, l) => t + l.quantity * l.unitPrice, 0);
  const total = Math.max(0, subtotal - o.discount + o.shipping);

  async function save() {
    setError(null);
    if (!lines.length) return setError('Add at least one product.');
    setBusy(true);
    const r = await createManualOrder({
      ...o,
      address: ship && addr.address1.trim() ? addr : null,
      items: lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity, unitPrice: l.unitPrice })),
    });
    setBusy(false);
    if ('error' in r) return setError(r.error);
    router.replace({ pathname: '/ecommerce/order/[id]', params: { id: r.id } } as never);
  }

  return (
    <OwnerScreen>
      <PageHeader title="New order" subtitle="A phone, DM or market sale." onBack={() => goBack('/ecommerce/orders' as never)} />
      <Card title="Products">
        {lines.map((l, i) => (
          <View key={l.variantId} style={[styles.line, i > 0 && s.divider]}>
            <View style={s.row}>
              <Text style={[s.title, s.flex]}>{l.label}</Text>
              <Pressable onPress={() => setLines(lines.filter((x) => x.variantId !== l.variantId))} accessibilityRole="button" accessibilityLabel="Remove" hitSlop={8}>
                <Icon name={{ ios: 'trash', android: 'delete', web: 'delete' }} color={C.danger} size={16} />
              </Pressable>
            </View>
            <View style={styles.two}>
              <View style={s.flex}>
                <NumberField label="Qty" value={l.quantity} integer onChange={(q) => setLines(lines.map((x) => (x.variantId === l.variantId ? { ...x, quantity: Math.max(1, q ?? 1) } : x)))} />
              </View>
              <View style={s.flex}>
                <NumberField label="Price each ($)" value={l.unitPrice} onChange={(p) => setLines(lines.map((x) => (x.variantId === l.variantId ? { ...x, unitPrice: p ?? 0 } : x)))} />
              </View>
            </View>
            {l.available !== null && l.quantity > l.available ? <Text style={[s.small, s.warn]}>Only {l.available} in stock: the rest will be backordered.</Text> : null}
          </View>
        ))}
        <PickField label="Add a product" value={null} options={options} onChange={add} placeholder="Choose a product…" />
        <Button label="Scan products" variant="secondary" onPress={() => setScanning(true)} />
      </Card>

      <Card title="Customer">
        <FormField label="Name">
          <TextField value={o.customerName} onChangeText={(customerName) => set({ customerName })} maxLength={200} accessibilityLabel="Customer name" />
        </FormField>
        <FormField label="Email (for the receipt and payment link)">
          <TextField value={o.customerEmail} onChangeText={(customerEmail) => set({ customerEmail })} keyboardType="email-address" autoCapitalize="none" maxLength={200} accessibilityLabel="Customer email" />
        </FormField>
        <FormField label="Phone">
          <TextField value={o.customerPhone} onChangeText={(customerPhone) => set({ customerPhone })} keyboardType="phone-pad" maxLength={40} accessibilityLabel="Customer phone" />
        </FormField>
        <Chips
          options={[
            { id: 'manual', label: 'Phone / DM order' },
            { id: 'in_person', label: 'In person (market)' },
          ]}
          value={o.channel}
          onChange={(channel) => {
            set({ channel });
            if (channel === 'in_person') setShip(false);
          }}
        />
        {o.channel === 'manual' ? <SwitchRow label="Ship it to them" value={ship} onChange={setShip} /> : null}
        {ship ? (
          <>
            <FormField label="Street address">
              <TextField value={addr.address1} onChangeText={(address1) => setAddr({ ...addr, address1 })} accessibilityLabel="Street address" />
            </FormField>
            <View style={styles.two}>
              <View style={s.flex}>
                <FormField label="Suburb / city">
                  <TextField value={addr.city} onChangeText={(city) => setAddr({ ...addr, city })} accessibilityLabel="Suburb" />
                </FormField>
              </View>
              <View style={styles.small}>
                <FormField label="State">
                  <TextField value={addr.province} onChangeText={(province) => setAddr({ ...addr, province })} autoCapitalize="characters" accessibilityLabel="State" />
                </FormField>
              </View>
              <View style={styles.small}>
                <FormField label="Postcode">
                  <TextField value={addr.zip} onChangeText={(zip) => setAddr({ ...addr, zip })} keyboardType="number-pad" accessibilityLabel="Postcode" />
                </FormField>
              </View>
            </View>
            <NumberField label="Shipping charged ($)" value={o.shipping} onChange={(n) => set({ shipping: n ?? 0 })} />
            <SwitchRow label="Express" value={o.priority} onChange={(priority) => set({ priority })} />
          </>
        ) : null}
      </Card>

      <Card title="Extras">
        <NumberField label="Discount ($)" value={o.discount} onChange={(n) => set({ discount: n ?? 0 })} />
        <SwitchRow label="Gift wrap" value={o.giftWrap} onChange={(giftWrap) => set({ giftWrap })} />
        <SwitchRow label="Hide prices on the packing slip" value={o.hidePrices} onChange={(hidePrices) => set({ hidePrices })} />
        <FormField label="Gift note">
          <TextField value={o.giftNote} onChangeText={(giftNote) => set({ giftNote })} multiline maxLength={1000} accessibilityLabel="Gift note" />
        </FormField>
        <FormField label="Note / personalisation">
          <TextField value={o.note} onChangeText={(note) => set({ note })} multiline maxLength={2000} accessibilityLabel="Note" />
        </FormField>
      </Card>

      <Card title="Payment">
        <InfoRow label="Products" value={formatMoney(subtotal)} />
        {o.discount ? <InfoRow label="Discount" value={`-${formatMoney(o.discount)}`} /> : null}
        {o.shipping ? <InfoRow label="Shipping" value={formatMoney(o.shipping)} /> : null}
        <InfoRow label="Total (incl. GST)" value={formatMoney(total)} strong />
        <SwitchRow label="Already paid (cash, card or transfer)" hint="Not paid yet? Send a payment link from the order next." value={o.paid} onChange={(paid) => set({ paid })} />
      </Card>
      {error ? <Text style={s.danger}>{error}</Text> : null}
      <Button label={busy ? 'Saving…' : 'Save order'} onPress={save} disabled={busy} />

      <BarcodeScanner
        visible={scanning}
        title="Scan products"
        keepOpen
        onScan={(code) => {
          const hit = lookupBarcode(products, code);
          const v = hit ? (hit.variant ?? (hit.product.variants.length === 1 ? hit.product.variants[0] : null)) : null;
          if (v) add(v.id);
        }}
        onClose={() => setScanning(false)}
      />
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  line: { gap: Spacing.two, paddingVertical: Spacing.two },
  two: { flexDirection: 'row', gap: Spacing.two },
  small: { width: 90 },
});
