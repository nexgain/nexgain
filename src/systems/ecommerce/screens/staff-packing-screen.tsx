// NexGain E-commerce: the team's Packing tab. Orders to pack (express /
// priority first, then oldest), the pick list by stock location, and one
// order at a time: scan each item (wrong items and too many are warned and
// counted), notes, a packing photo, mark packed, print the address label,
// mark shipped with tracking. A packed-today counter at the top. No money is
// shown (the database leaves it out).
import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { FormField, TextField } from '@/components/owner/form';
import { Badge, Button, Card, EmptyState, Icon, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useCurrentEmployee } from '@/data/current-employee';
import { sharePdf } from '@/lib/share-pdf';
import { supabase } from '@/lib/supabase';
import { BarcodeScanner } from '@/systems/retail/components/barcode-scanner';

import { EcIcons, ecStyles as s, Pills, Tile, Tiles } from '../components/ec-ui';
import { addressLabelHtml, type Address } from '../data/shipping';
import { checkScan, loadPackQueue, packStep, pickByLocation, savePackingPhoto, type PackOrder, type PackQueue } from '../data/team';

type View2 = 'orders' | 'pick';

export function StaffPackingScreen() {
  const me = useCurrentEmployee();
  const [queue, setQueue] = useState<PackQueue | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View2>('orders');
  const [open, setOpen] = useState<PackOrder | null>(null);
  const reload = useCallback(() => {
    loadPackQueue().then((q) => {
      if ('error' in q) setError(q.error);
      else {
        setError(null);
        setQueue(q);
        setOpen((o) => (o ? (q.orders.find((x) => x.id === o.id) ?? null) : null));
      }
    });
  }, []);
  useFocusEffect(reload);

  if (open) return <PackOrderView order={open} businessId={me?.businessId ?? ''} onDone={() => (setOpen(null), reload())} onChanged={reload} />;
  const toPack = (queue?.orders ?? []).filter((o) => o.status !== 'packed');
  const packed = (queue?.orders ?? []).filter((o) => o.status === 'packed');
  return (
    <OwnerScreen>
      <PageHeader title="Packing" subtitle="Express orders first, then oldest." />
      <Tiles columns={3}>
        <Tile label="To pack" value={String(toPack.length)} />
        <Tile label="Packed today" value={String(queue?.packedToday ?? 0)} />
        <Tile label="By you" value={String(queue?.packedTodayByMe ?? 0)} />
      </Tiles>
      <Pills
        options={[
          { id: 'orders', label: 'Orders' },
          { id: 'pick', label: 'Pick list' },
        ]}
        value={view}
        onChange={setView}
      />
      {error ? <Text style={s.danger}>{error}</Text> : null}
      {!queue && !error ? <ActivityIndicator color={C.accent} /> : null}
      {queue && view === 'orders' ? (
        <>
          {toPack.length === 0 ? (
            <Card>
              <EmptyState icon={EcIcons.orders} message="Nothing to pack right now." />
            </Card>
          ) : null}
          {toPack.map((o) => (
            <OrderRow key={o.id} o={o} onPress={() => setOpen(o)} />
          ))}
          {packed.length ? <Text style={s.section}>Packed, waiting to ship</Text> : null}
          {packed.map((o) => (
            <OrderRow key={o.id} o={o} onPress={() => setOpen(o)} />
          ))}
        </>
      ) : null}
      {queue && view === 'pick' ? <PickList orders={toPack} /> : null}
    </OwnerScreen>
  );
}

function OrderRow({ o, onPress }: { o: PackOrder; onPress: () => void }) {
  const units = o.items.reduce((t, i) => t + i.quantity, 0);
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [s.card, pressed && s.pressed]}>
      <View style={s.row}>
        <View style={s.flex}>
          <Text style={s.title}>
            {o.number} · {o.customerName || 'Customer'}
          </Text>
          <Text style={s.small}>
            {units} item{units === 1 ? '' : 's'} · {o.channel}
            {o.shippingMethod ? ` · ${o.shippingMethod}` : ''}
            {o.shipBy ? ` · ship by ${o.shipBy}` : ''}
          </Text>
        </View>
        {o.priority ? <Badge label="Express" tone="danger" /> : null}
        {o.status === 'packing' ? <Badge label="Packing" tone="info" /> : null}
        {o.status === 'packed' ? <Badge label="Packed" tone="success" /> : null}
      </View>
      {o.giftNote || o.giftWrap ? <Text style={s.warn}>🎁 Gift{o.giftWrap ? ' wrap' : ''}{o.giftNote ? ' + note' : ''}</Text> : null}
      {o.risky ? <Text style={s.danger}>Flagged as risky: the owner has to check it first.</Text> : null}
    </Pressable>
  );
}

function PickList({ orders }: { orders: PackOrder[] }) {
  const lines = pickByLocation(orders);
  const locations = [...new Set(lines.map((l) => l.location))];
  if (!lines.length) return <Text style={s.muted}>Nothing to pick.</Text>;
  return (
    <>
      {locations.map((loc) => (
        <Card key={loc} title={loc}>
          {lines
            .filter((l) => l.location === loc)
            .map((l) => (
              <View key={`${l.name}${l.sku}`} style={s.row}>
                <Text style={styles.qty}>{l.quantity}×</Text>
                <View style={s.flex}>
                  <Text style={s.title}>{l.name}</Text>
                  <Text style={s.small}>
                    {l.sku ? `${l.sku} · ` : ''}
                    {l.orders.join(', ')}
                  </Text>
                </View>
              </View>
            ))}
        </Card>
      ))}
    </>
  );
}

function PackOrderView({ order: o, businessId, onDone, onChanged }: { order: PackOrder; businessId: string; onDone: () => void; onChanged: () => void }) {
  const [scanned, setScanned] = useState<Record<string, number>>({});
  const [scanning, setScanning] = useState(false);
  const [lastScan, setLastScan] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [tracking, setTracking] = useState({ number: o.trackingNumber, carrier: o.carrier });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const allScanned = o.items.every((i) => (scanned[i.id] ?? 0) >= i.quantity);
  const run = async (f: () => Promise<string | null>, ok?: string) => {
    setBusy(true);
    const e = await f();
    setBusy(false);
    setMsg(e ?? ok ?? null);
    if (!e) onChanged();
    return e;
  };
  const start = () => (o.status === 'unfulfilled' ? packStep(o.id, 'start') : Promise.resolve(null));
  const onScan = (code: string) => {
    const r = checkScan(o.items, scanned, code);
    if (!r.ok) {
      setWarning(r.reason);
      setLastScan(`✗ ${r.reason}`);
      packStep(o.id, 'wrong_item');
      return;
    }
    setWarning(null);
    const item = o.items.find((i) => i.id === r.itemId)!;
    setScanned((x) => ({ ...x, [r.itemId]: (x[r.itemId] ?? 0) + 1 }));
    setLastScan(`✓ ${item.name}${r.done ? ' (all done)' : ''}`);
  };
  const a = o.address as Record<string, string> | null;
  const to: Address | null = a ? { name: a.name ?? o.customerName, address1: a.address1 ?? '', address2: a.address2, city: a.city ?? '', province: a.province ?? '', zip: a.zip ?? '', country: a.country ?? 'Australia', phone: a.phone } : null;

  return (
    <OwnerScreen>
      <PageHeader title={`Pack ${o.number}`} subtitle={`${o.customerName || 'Customer'} · ${o.channel}`} onBack={onDone} />
      {o.priority ? <Badge label={`Express${o.shippingMethod ? `: ${o.shippingMethod}` : ''}`} tone="danger" /> : null}
      {o.risky ? <Text style={s.danger}>This order was flagged as risky. Don’t pack it until the owner has checked it.</Text> : null}
      {o.notes ? (
        <Card title="Notes">
          <Text style={s.body}>{o.notes}</Text>
        </Card>
      ) : null}
      {o.giftNote || o.giftWrap ? (
        <Card title={o.giftWrap ? 'Gift wrap' : 'Gift'}>
          {o.giftNote ? <Text style={s.body}>Gift message: “{o.giftNote}”</Text> : <Text style={s.body}>Wrap this order as a gift.</Text>}
        </Card>
      ) : null}
      <Card title="Items">
        {o.items.map((i) => {
          const n = scanned[i.id] ?? 0;
          const done = n >= i.quantity;
          return (
            <Pressable
              key={i.id}
              onPress={() => setScanned((x) => ({ ...x, [i.id]: done ? 0 : i.quantity }))}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: done }}
              accessibilityLabel={`${i.quantity} ${i.name}`}
              style={s.row}>
              <Icon name={done ? OwnerIcons.check : { ios: 'circle', android: 'radio_button_unchecked', web: 'radio_button_unchecked' }} color={done ? C.success : C.textSecondary} size={22} />
              <View style={s.flex}>
                <Text style={[s.title, done && styles.done]}>
                  {i.quantity}× {i.name}
                  {i.variantName ? ` – ${i.variantName}` : ''}
                </Text>
                <Text style={s.small}>
                  {i.sku ? `${i.sku} · ` : ''}
                  {i.locations.length ? i.locations.map((l) => `${l.name} (${l.quantity})`).join(', ') : 'No stock recorded'}
                  {i.quantity > 1 ? ` · scanned ${n}/${i.quantity}` : ''}
                </Text>
              </View>
            </Pressable>
          );
        })}
        {warning ? <Text style={[s.danger, styles.warning]}>⚠ {warning}</Text> : null}
        <Button
          label="Scan items"
          icon={{ ios: 'barcode.viewfinder', android: 'barcode_scanner', web: 'barcode_scanner' }}
          onPress={async () => {
            await start();
            setScanning(true);
          }}
        />
        <Text style={s.small}>Scan each item (or tap it once you’ve checked it). Wrong items are warned and counted.</Text>
      </Card>
      <Card title="Packing note & photo">
        <FormField label="Note (e.g. swapped the box)">
          <TextField value={note} onChangeText={setNote} accessibilityLabel="Packing note" />
        </FormField>
        <Button
          label="Save note"
          variant="secondary"
          disabled={!note.trim() || busy}
          onPress={() => run(() => packStep(o.id, 'note', note), 'Note saved.').then((e) => !e && setNote(''))}
        />
        <Button
          label={o.packingPhoto ? 'Retake packing photo' : 'Take packing photo'}
          variant="secondary"
          disabled={busy}
          onPress={async () => {
            const perm = await ImagePicker.requestCameraPermissionsAsync();
            const r = perm.granted ? await ImagePicker.launchCameraAsync({ quality: 0.6 }) : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.6 });
            if (r.canceled || !r.assets[0]) return;
            await run(() => savePackingPhoto(o.id, businessId, r.assets[0].uri), 'Photo saved.');
          }}
        />
        {o.packingPhoto ? <Text style={s.small}>Photo saved ✓</Text> : null}
      </Card>
      {o.status !== 'packed' ? (
        <Button
          label={busy ? 'Saving…' : allScanned ? 'Mark packed' : 'Mark packed (not all scanned)'}
          disabled={busy || o.risky}
          onPress={async () => {
            await start();
            await run(() => packStep(o.id, 'packed'), 'Packed ✓');
          }}
        />
      ) : null}
      {to ? (
        <Button
          label="Print address label"
          variant="secondary"
          onPress={async () => {
            const { data } = await supabase.from('ec_settings').select('sender_address').maybeSingle();
            sharePdf(addressLabelHtml({ to, from: ((data as { sender_address?: Address | null } | null)?.sender_address ?? null) as Address | null, orderNumber: o.number, weightG: null, carrier: tracking.carrier, service: o.shippingMethod, express: o.priority }), `Label ${o.number}.pdf`);
          }}
        />
      ) : null}
      <Card title="Ship it">
        <FormField label="Courier">
          <TextField value={tracking.carrier} onChangeText={(carrier) => setTracking({ ...tracking, carrier })} placeholder="Australia Post" accessibilityLabel="Courier" />
        </FormField>
        <FormField label="Tracking number">
          <TextField value={tracking.number} onChangeText={(number) => setTracking({ ...tracking, number })} autoCapitalize="characters" accessibilityLabel="Tracking number" />
        </FormField>
        <Button
          label="Mark shipped"
          disabled={busy || o.risky}
          onPress={async () => {
            const e = await run(() => packStep(o.id, 'shipped', tracking.number, tracking.carrier), 'Shipped ✓');
            if (!e) {
              // Shopify orders: tracking goes to Shopify (which emails the customer).
              if (tracking.number) supabase.functions.invoke('ec-channel-connect', { body: { action: 'tracking', orderId: o.id } }).catch(() => undefined);
              onDone();
            }
          }}
        />
      </Card>
      {msg ? <Text style={msg.endsWith('✓') || msg.endsWith('.') ? s.body : s.danger}>{msg}</Text> : null}
      <BarcodeScanner visible={scanning} title={`Pack ${o.number}`} hint="Scan each item as you pack it." keepOpen lastScan={lastScan} onScan={onScan} onClose={() => setScanning(false)} />
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  qty: { color: C.accent, fontSize: 18, fontWeight: '800', minWidth: 40 },
  done: { textDecorationLine: 'line-through', color: C.textSecondary },
  warning: { backgroundColor: C.dangerSoft, borderRadius: Radius.medium, padding: Spacing.two, fontWeight: '700' },
});
