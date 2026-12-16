// NexGain E-commerce: Events & Markets (More › Events & Markets). Each market
// or pop-up: date, venue, stall fee and other costs; stock sent to (and back
// from) the "Market stall" stock location; sales on the day (in-person / market
// orders, or orders tagged to the event) and the profit after the stall fee.
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { FormField, TextField } from '@/components/owner/form';
import { Badge, Button, Card, EmptyState, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C } from '@/constants/theme';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';
import { useProducts, useStockLevels, variantStock } from '@/systems/retail/data/stock';

import { Chips, InfoRow, NumberField, PickField } from '../components/ec-form';
import { EcIcons, ecStyles as s, Tile, Tiles } from '../components/ec-ui';
import { useCatalog } from '../data/catalog';
import { ensureMarketLocation, loadMarketReport, marketEvents, moveStock, type MarketEvent, type MarketResult } from '../data/planning';
import { dayKey } from '../data/reports';
import { variantName } from './stock-screen';

const STATUS: { id: MarketEvent['status']; label: string }[] = [
  { id: 'planned', label: 'Planned' },
  { id: 'booked', label: 'Booked' },
  { id: 'done', label: 'Done' },
  { id: 'cancelled', label: 'Cancelled' },
];
const isDate = (t: string) => /^\d{4}-\d{2}-\d{2}$/.test(t);

export function EcommerceEventsScreen() {
  const [list, setList] = useState<MarketEvent[] | null>(null);
  const [report, setReport] = useState<Map<string, MarketResult>>(new Map());
  const [edit, setEdit] = useState<MarketEvent | null>(null);
  const [stockFor, setStockFor] = useState<MarketEvent | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const reload = useCallback(() => {
    marketEvents.load().then(setList);
    loadMarketReport().then(setReport);
  }, []);
  useFocusEffect(reload);
  const done = (list ?? []).filter((e) => e.status === 'done');
  const totalProfit = done.reduce((t, e) => t + (report.get(e.id!)?.profit ?? 0), 0);
  const today = dayKey(new Date());

  return (
    <OwnerScreen>
      <PageHeader title="Events & Markets" subtitle="Markets, pop-ups and in-person sales." onBack={() => goBack('/ecommerce/menu' as never)} />
      <Tiles columns={2}>
        <Tile label="Events done" value={String(done.length)} />
        <Tile label="Profit from events" value={formatMoney(totalProfit, { cents: false })} warn={totalProfit < 0} />
      </Tiles>
      {edit ? (
        <Card title={edit.id ? edit.name : 'New event'}>
          <FormField label="Name (e.g. Finders Keepers)">
            <TextField value={edit.name} onChangeText={(name) => setEdit({ ...edit, name })} accessibilityLabel="Name" />
          </FormField>
          <FormField label="Date (YYYY-MM-DD)">
            <TextField value={edit.startsOn} onChangeText={(startsOn) => setEdit({ ...edit, startsOn })} accessibilityLabel="Date" />
          </FormField>
          <FormField label="Last day (if more than one day)">
            <TextField value={edit.endsOn ?? ''} onChangeText={(t) => setEdit({ ...edit, endsOn: t || null })} accessibilityLabel="Last day" />
          </FormField>
          <FormField label="Venue">
            <TextField value={edit.venue} onChangeText={(venue) => setEdit({ ...edit, venue })} accessibilityLabel="Venue" />
          </FormField>
          <NumberField label="Stall fee" value={edit.stallFee} onChange={(n) => setEdit({ ...edit, stallFee: n ?? 0 })} />
          <NumberField label="Other costs (travel, parking, helpers)" value={edit.otherCosts} onChange={(n) => setEdit({ ...edit, otherCosts: n ?? 0 })} />
          <Chips options={STATUS} value={edit.status} onChange={(status) => setEdit({ ...edit, status: status as MarketEvent['status'] })} />
          <FormField label="Notes">
            <TextField value={edit.notes} onChangeText={(notes) => setEdit({ ...edit, notes })} multiline accessibilityLabel="Notes" />
          </FormField>
          <Button
            label="Save"
            onPress={async () => {
              if (!edit.name.trim()) return setMsg('Give the event a name.');
              if (!isDate(edit.startsOn) || (edit.endsOn && !isDate(edit.endsOn))) return setMsg('Enter dates as YYYY-MM-DD.');
              let ev = edit;
              if (!ev.locationId) {
                const loc = await ensureMarketLocation();
                if ('id' in loc) ev = { ...ev, locationId: loc.id };
              }
              const r = await marketEvents.save(ev);
              if ('error' in r) return setMsg(r.error);
              setEdit(null);
              setMsg(null);
              reload();
            }}
          />
          {edit.id ? (
            <Button
              label="Delete"
              variant="secondary"
              onPress={async () => {
                await marketEvents.remove(edit.id!);
                setEdit(null);
                reload();
              }}
            />
          ) : null}
          <Button label="Cancel" variant="secondary" onPress={() => setEdit(null)} />
        </Card>
      ) : (
        <Button label="Add a market or event" onPress={() => setEdit({ id: null, name: '', startsOn: today, endsOn: null, venue: '', stallFee: 0, otherCosts: 0, locationId: null, status: 'planned', notes: '' })} />
      )}
      {msg ? <Text style={s.danger}>{msg}</Text> : null}
      {stockFor ? <StockMover event={stockFor} onClose={() => setStockFor(null)} /> : null}
      {list === null ? <ActivityIndicator color={C.accent} /> : null}
      {list && list.length === 0 ? (
        <Card>
          <EmptyState icon={EcIcons.box} message="No markets yet. Add one, send stock to your market stall, then record sales on the day with New order › In person." />
        </Card>
      ) : null}
      {(list ?? []).map((e) => {
        const r = report.get(e.id!);
        return (
          <Card key={e.id}>
            <Pressable onPress={() => setEdit(e)} accessibilityRole="button" style={s.row}>
              <View style={s.flex}>
                <Text style={s.title}>{e.name}</Text>
                <Text style={s.small}>
                  {e.startsOn}
                  {e.endsOn ? ` – ${e.endsOn}` : ''}
                  {e.venue ? ` · ${e.venue}` : ''}
                </Text>
              </View>
              <Badge label={STATUS.find((x) => x.id === e.status)?.label ?? ''} tone={e.status === 'done' ? 'success' : e.status === 'cancelled' ? 'neutral' : 'info'} />
            </Pressable>
            <InfoRow label={`Sales (${r?.orders ?? 0} orders)`} value={formatMoney(r?.sales ?? 0)} />
            <InfoRow label="Product costs & fees" value={`−${formatMoney((r?.goods ?? 0) + (r?.fees ?? 0))}`} />
            <InfoRow label="Stall fee & costs" value={`−${formatMoney(e.stallFee + e.otherCosts)}`} />
            <InfoRow label="Profit" value={formatMoney(r?.profit ?? -(e.stallFee + e.otherCosts))} strong tone={(r?.profit ?? 0) < 0 ? 'bad' : 'good'} />
            <View style={s.row}>
              <View style={s.flex}>
                <Button label="Stock for the stall" variant="secondary" onPress={() => setStockFor(e)} />
              </View>
              <View style={s.flex}>
                <Button label="Record a sale" variant="secondary" onPress={() => router.navigate({ pathname: '/ecommerce/new-order', params: { channel: 'in_person' } } as never)} />
              </View>
            </View>
          </Card>
        );
      })}
      <Text style={s.small}>Sales count when they’re in-person or market orders on the event’s days. Card machine sales from Square come in by themselves once connected (Integrations).</Text>
    </OwnerScreen>
  );
}

function StockMover({ event, onClose }: { event: MarketEvent; onClose: () => void }) {
  const products = useProducts();
  const levels = useStockLevels();
  const catalog = useCatalog();
  const [variantId, setVariantId] = useState<string | null>(null);
  const [qty, setQty] = useState<number | null>(null);
  const [back, setBack] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const main = catalog.locations.find((l) => l.kind !== 'market')?.id ?? null;
  const stall = event.locationId;
  const options = products.filter((p) => !p.archived).flatMap((p) => p.variants.map((v) => ({ id: v.id, label: variantName(p, v.id), detail: `${variantStock(levels, v.id, main)} in stock · ${stall ? variantStock(levels, v.id, stall) : 0} at the stall` })));
  const atStall = stall ? options.filter((o) => variantStock(levels, o.id, stall) > 0) : [];
  return (
    <Card title={`Stock for ${event.name}`}>
      {!stall || !main ? <Text style={s.warn}>Save the event first (it sets up a “Market stall” stock location).</Text> : null}
      <Chips
        options={[
          { id: 'to', label: 'Send to the stall' },
          { id: 'back', label: 'Bring back' },
        ]}
        value={back ? 'back' : 'to'}
        onChange={(v) => setBack(v === 'back')}
      />
      <PickField label="Product" value={variantId} options={options} onChange={setVariantId} />
      <NumberField label="How many" value={qty} onChange={setQty} integer />
      <Button
        label={back ? 'Bring back to main stock' : 'Send to the stall'}
        onPress={async () => {
          if (!variantId || !qty || qty < 1 || !stall || !main) return setMsg('Choose a product and how many.');
          const e = await moveStock(variantId, back ? stall : main, back ? main : stall, qty, `${back ? 'Back from' : 'To'} ${event.name}`);
          setMsg(e ?? 'Done. Stock moved.');
          if (!e) setQty(null);
        }}
      />
      {atStall.length ? (
        <>
          <Text style={s.section}>At the stall now</Text>
          {atStall.map((o) => (
            <InfoRow key={o.id} label={o.label} value={String(variantStock(levels, o.id, stall))} />
          ))}
        </>
      ) : null}
      {msg ? <Text style={msg.startsWith('Done') ? s.body : s.danger}>{msg}</Text> : null}
      <Button label="Close" variant="secondary" onPress={onClose} />
    </Card>
  );
}
