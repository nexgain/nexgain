// NexGain E-commerce: Stock (Products › Stock, More, Home's low stock card).
//   Overview:   stock value, low stock, reorder suggestions (sales speed +
//               supplier lead time), dead stock, sell-through.
//   Locations:  home / office, warehouse, 3PL, market; move stock between them.
//   Adjust:     write stock off with a reason (damaged, lost, influencer gift,
//               sample, expired) or correct it; write-offs count as costs.
//   Batches:    batch numbers and expiry dates, expiring soon first.
//   Stocktake:  count with the barcode scanner, then apply the differences.
//   Materials:  raw materials for made-to-order products, with reorder levels.
//   Packaging:  mailers, boxes, tissue, stickers, labels; per-order cost.
import { useLocalSearchParams, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { FormField, SwitchRow, TextField } from '@/components/owner/form';
import { Badge, Button, Card, EmptyState, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { todayKey } from '@/data/business-time';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';
import { BarcodeScanner } from '@/systems/retail/components/barcode-scanner';
import { lookupBarcode, transferStock, useProducts, useStockLevels, useSuppliers, type Product } from '@/systems/retail/data/stock';

import { EcIcons, ecStyles as s, Pills, Tile, Tiles } from '../components/ec-ui';
import { Chips, InfoRow, NumberField, PickField } from '../components/ec-form';
import {
  ADJUST_REASONS,
  adjustStock,
  changeMaterial,
  changePackaging,
  deadStock,
  expiringBatches,
  LOCATION_KINDS,
  loadStockReport,
  onHand,
  PACKAGING_KINDS,
  packagingPerOrder,
  productExtra,
  reorderSuggestions,
  saveBatch,
  saveLocation,
  saveMaterial,
  savePackaging,
  useCatalog,
  usesOwnStock,
  variantMode,
  type AdjustReason,
  type LocationKind,
  type Material,
  type Packaging,
  type PackagingKind,
  type ReportRow,
} from '../data/catalog';

type Tab = 'overview' | 'locations' | 'adjust' | 'batches' | 'stocktake' | 'materials' | 'packaging';
const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'locations', label: 'Locations' },
  { id: 'adjust', label: 'Adjust' },
  { id: 'batches', label: 'Batches & expiry' },
  { id: 'stocktake', label: 'Stocktake' },
  { id: 'materials', label: 'Materials' },
  { id: 'packaging', label: 'Packaging' },
];

/** Every variant of every tracked product, as pick options. */
function useVariantOptions() {
  const products = useProducts();
  const catalog = useCatalog();
  return useMemo(
    () =>
      products
        .filter((p) => !p.archived && !productExtra(catalog, p.id).isBundle)
        .flatMap((p) =>
          p.variants
            .filter((v) => usesOwnStock(variantMode(catalog, p.id, v.id)))
            .map((v) => ({ id: v.id, label: variantName(p, v.id), detail: v.sku || p.sku || v.barcode || p.barcode })),
        ),
    [products, catalog],
  );
}

export function variantName(p: Pick<Product, 'name' | 'variants'>, variantId: string) {
  const v = p.variants.find((x) => x.id === variantId);
  const opt = v ? [v.size, v.colour].filter(Boolean).join(' / ') : '';
  return opt ? `${p.name} · ${opt}` : p.name;
}

export function EcommerceStockScreen() {
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>(TABS.some((t) => t.id === params.tab) ? (params.tab as Tab) : 'overview');
  return (
    <OwnerScreen>
      <PageHeader title="Stock" subtitle="What you have, where it is, and what to reorder." onBack={() => goBack('/ecommerce/products' as never)} />
      <Pills options={TABS} value={tab} onChange={setTab} />
      {tab === 'overview' ? <Overview /> : null}
      {tab === 'locations' ? <Locations /> : null}
      {tab === 'adjust' ? <Adjust /> : null}
      {tab === 'batches' ? <Batches /> : null}
      {tab === 'stocktake' ? <Stocktake /> : null}
      {tab === 'materials' ? <Materials /> : null}
      {tab === 'packaging' ? <PackagingTab /> : null}
    </OwnerScreen>
  );
}

// ---------------------------------------------------------------------------

function Overview() {
  const products = useProducts();
  const suppliers = useSuppliers();
  const [days, setDays] = useState(90);
  const [rows, setRows] = useState<ReportRow[] | null>(null);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      loadStockReport(days).then((r) => live && setRows(r));
      return () => {
        live = false;
      };
    }, [days]),
  );

  if (!rows) return <ActivityIndicator color={C.accent} />;
  const value = rows.reduce((t, r) => t + r.stockValue, 0);
  const units = rows.reduce((t, r) => t + r.onHand, 0);
  const sold = rows.reduce((t, r) => t + r.sold, 0);
  const dead = deadStock(rows, days);
  const reorder = reorderSuggestions(rows, products, suppliers, days);
  const name = (r: { productId: string; variantId: string }) => {
    const p = products.find((x) => x.id === r.productId);
    return p ? variantName(p, r.variantId) : 'Product';
  };
  const sellThrough = sold + units > 0 ? Math.round((sold / (sold + units)) * 1000) / 10 : 0;

  return (
    <>
      <Chips
        options={[
          { id: '30', label: 'Last 30 days' },
          { id: '90', label: 'Last 90 days' },
          { id: '180', label: 'Last 180 days' },
        ]}
        value={String(days)}
        onChange={(v) => setDays(Number(v))}
      />
      <Tiles columns={2}>
        <Tile label="Stock value (at cost)" value={formatMoney(value, { cents: false })} />
        <Tile label="Units on hand" value={String(units)} />
        <Tile label={`Sold (${days} days)`} value={String(sold)} />
        <Tile label="Sell-through" value={`${sellThrough}%`} sub="Sold ÷ (sold + on hand)" />
      </Tiles>

      <Card title={`Reorder suggestions (${reorder.length})`}>
        <Text style={s.small}>From how fast each item sells and how long its supplier takes to deliver.</Text>
        {reorder.length === 0 ? (
          <Text style={s.muted}>Nothing needs reordering right now.</Text>
        ) : (
          reorder.slice(0, 20).map((r, i) => (
            <View key={r.variantId} style={[styles.item, i > 0 && s.divider]}>
              <View style={s.flex}>
                <Text style={s.title}>{name(r)}</Text>
                <Text style={s.small}>
                  {r.onHand} left · sells {r.perDay}/day · {r.daysLeft === null ? 'not selling lately' : `about ${r.daysLeft} days left`} · supplier takes {r.leadTimeDays} days
                </Text>
              </View>
              <Badge label={`Order ${r.orderQty}`} tone={r.urgent ? 'danger' : 'warning'} />
            </View>
          ))
        )}
        {reorder.length ? (
          <Button label="Start a purchase order" variant="secondary" onPress={() => router.push({ pathname: '/ecommerce/purchase-order/[id]', params: { id: 'new', reorder: '1' } } as never)} />
        ) : null}
      </Card>

      <Card title={`Dead stock: not sold in ${days} days (${dead.length})`}>
        {dead.length === 0 ? (
          <Text style={s.muted}>Everything in stock has sold recently.</Text>
        ) : (
          dead.slice(0, 20).map((r, i) => (
            <View key={r.variantId} style={[styles.item, i > 0 && s.divider]}>
              <View style={s.flex}>
                <Text style={s.title}>{name(r)}</Text>
                <Text style={s.small}>
                  {r.onHand} on hand · last sold {r.lastSoldAt ? new Date(r.lastSoldAt).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) : 'never'}
                </Text>
              </View>
              <Text style={s.title}>{formatMoney(r.stockValue, { cents: false })}</Text>
            </View>
          ))
        )}
        {dead.length ? <Text style={s.small}>Ideas: bundle it with a best seller, run a sale, or use it as a free gift.</Text> : null}
      </Card>

      <Card title="Sell-through by product">
        {rows
          .filter((r) => r.sold + r.onHand > 0)
          .sort((a, b) => b.sellThrough - a.sellThrough)
          .slice(0, 15)
          .map((r, i) => (
            <InfoRow key={r.variantId} label={`${i + 1}. ${name(r)}`} value={`${r.sellThrough}% · ${r.sold} sold`} />
          ))}
      </Card>
    </>
  );
}

// ---------------------------------------------------------------------------

function Locations() {
  const catalog = useCatalog();
  const levels = useStockLevels();
  const products = useProducts();
  const options = useVariantOptions();
  const [edit, setEdit] = useState<{ id: string | null; name: string; address: string; kind: LocationKind } | null>(null);
  const [move, setMove] = useState<{ variantId: string | null; from: string | null; to: string | null; qty: number | null }>({ variantId: null, from: null, to: null, qty: null });
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  const unitsAt = (id: string) => products.reduce((t, p) => t + p.variants.reduce((u, v) => u + onHand(levels, v.id, id), 0), 0);

  async function saveIt() {
    if (!edit) return;
    const e = await saveLocation(edit);
    if (e) setMessage({ text: e, error: true });
    else {
      setEdit(null);
      setMessage({ text: 'Saved.' });
    }
  }

  async function transfer() {
    setMessage(null);
    if (!move.variantId || !move.qty || move.qty <= 0) return setMessage({ text: 'Choose the product and how many to move.', error: true });
    if (move.from === move.to) return setMessage({ text: 'Choose two different locations.', error: true });
    const e = await transferStock(move.variantId, move.from, move.to, move.qty);
    if (e) setMessage({ text: e, error: true });
    else {
      setMove({ ...move, qty: null });
      setMessage({ text: 'Stock moved.' });
    }
  }

  const locOptions = catalog.locations.map((l) => ({ id: l.id, label: l.name }));
  return (
    <>
      <Card title="Your stock locations">
        {catalog.locations.length === 0 ? <Text style={s.muted}>No locations yet: all your stock is in one place. Add locations if you keep stock in more than one.</Text> : null}
        {catalog.locations.map((l, i) => (
          <Pressable key={l.id} onPress={() => setEdit({ id: l.id, name: l.name, address: l.address, kind: l.kind })} accessibilityRole="button" style={({ pressed }) => [styles.item, i > 0 && s.divider, pressed && s.pressed]}>
            <View style={s.flex}>
              <Text style={s.title}>{l.name}</Text>
              <Text style={s.small}>{[LOCATION_KINDS.find((k) => k.id === l.kind)?.label, l.address].filter(Boolean).join(' · ')}</Text>
            </View>
            <Text style={s.title}>{unitsAt(l.id)} units</Text>
          </Pressable>
        ))}
        {!edit ? <Button label="Add location" variant="secondary" onPress={() => setEdit({ id: null, name: '', address: '', kind: 'own' })} /> : null}
        {edit ? (
          <View style={styles.form}>
            <FormField label="Name">
              <TextField value={edit.name} onChangeText={(name) => setEdit({ ...edit, name })} placeholder="e.g. Home garage, ShipBob Melbourne" maxLength={80} accessibilityLabel="Location name" />
            </FormField>
            <Chips options={LOCATION_KINDS} value={edit.kind} onChange={(kind) => setEdit({ ...edit, kind })} />
            <FormField label="Address (optional)">
              <TextField value={edit.address} onChangeText={(address) => setEdit({ ...edit, address })} maxLength={200} accessibilityLabel="Address" />
            </FormField>
            <Button label="Save location" onPress={saveIt} />
            <Button label="Cancel" variant="secondary" onPress={() => setEdit(null)} />
          </View>
        ) : null}
      </Card>
      {catalog.locations.length > 1 ? (
        <Card title="Move stock between locations">
          <PickField label="Product" value={move.variantId} options={options} onChange={(variantId) => setMove({ ...move, variantId })} />
          <PickField label="From" value={move.from} options={locOptions} onChange={(from) => setMove({ ...move, from })} />
          {move.variantId ? <Text style={s.small}>{onHand(levels, move.variantId, move.from)} there now</Text> : null}
          <PickField label="To" value={move.to} options={locOptions} onChange={(to) => setMove({ ...move, to })} />
          <NumberField label="How many" value={move.qty} integer onChange={(qty) => setMove({ ...move, qty })} />
          <Button label="Move stock" onPress={transfer} />
        </Card>
      ) : null}
      {message ? <Text style={message.error ? s.danger : styles.ok}>{message.text}</Text> : null}
    </>
  );
}

// ---------------------------------------------------------------------------

function Adjust() {
  const catalog = useCatalog();
  const levels = useStockLevels();
  const options = useVariantOptions();
  const [variantId, setVariantId] = useState<string | null>(null);
  const [store, setStore] = useState<string | null>(catalog.locations[0]?.id ?? null);
  const [reason, setReason] = useState<AdjustReason>('damaged');
  const [qty, setQty] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  async function apply() {
    setMessage(null);
    if (!variantId || !qty) return setMessage({ text: 'Choose the product and how many.', error: true });
    // Write-offs take stock away; a stocktake correction is the number found (+ or -).
    const change = reason === 'stocktake' ? qty : -Math.abs(qty);
    const e = await adjustStock(variantId, store, reason, change, note);
    if (e) setMessage({ text: e, error: true });
    else {
      setQty(null);
      setNote('');
      setMessage({ text: reason === 'stocktake' ? 'Stock corrected.' : 'Written off. It’s counted as a cost in your profit.' });
    }
  }

  return (
    <Card title="Adjust stock">
      <PickField label="Product" value={variantId} options={options} onChange={setVariantId} />
      {catalog.locations.length ? <PickField label="Location" value={store} options={catalog.locations.map((l) => ({ id: l.id, label: l.name }))} onChange={setStore} /> : null}
      {variantId ? <Text style={s.small}>{onHand(levels, variantId, catalog.locations.length ? store : undefined)} in stock here</Text> : null}
      <FormField label="Reason">
        <Chips options={ADJUST_REASONS} value={reason} onChange={setReason} />
      </FormField>
      <NumberField label={reason === 'stocktake' ? 'Change (+ found more, - found fewer)' : 'How many'} value={qty} integer onChange={setQty} />
      <FormField label="Note (optional)">
        <TextField value={note} onChangeText={setNote} maxLength={300} placeholder={reason === 'gift' ? 'e.g. @influencer name' : ''} accessibilityLabel="Note" />
      </FormField>
      {message ? <Text style={message.error ? s.danger : styles.ok}>{message.text}</Text> : null}
      <Button label="Save adjustment" onPress={apply} />
    </Card>
  );
}

// ---------------------------------------------------------------------------

function Batches() {
  const catalog = useCatalog();
  const products = useProducts();
  const options = useVariantOptions();
  const [draft, setDraft] = useState<{ variantId: string | null; batch: string; expiry: string; qty: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const today = todayKey();
  const soon = expiringBatches(catalog.batches, 30, today);
  const nameOf = (variantId: string) => {
    const p = products.find((x) => x.variants.some((v) => v.id === variantId));
    return p ? variantName(p, variantId) : 'Product';
  };

  async function save() {
    if (!draft?.variantId) return setError('Choose the product.');
    const e = await saveBatch({ id: null, variantId: draft.variantId, storeId: null, batchNumber: draft.batch, expiryDate: draft.expiry.trim() || null, quantity: draft.qty ?? 0 });
    if (e) setError(e);
    else {
      setDraft(null);
      setError(null);
    }
  }

  return (
    <>
      {soon.length ? (
        <Card title={`Expiring in the next 30 days (${soon.length})`}>
          {soon.map((b, i) => (
            <View key={b.id} style={[styles.item, i > 0 && s.divider]}>
              <View style={s.flex}>
                <Text style={s.title}>{nameOf(b.variantId)}</Text>
                <Text style={s.small}>Batch {b.batchNumber || '–'} · {b.quantity} units</Text>
              </View>
              <Badge label={b.expiryDate! < today ? 'Expired' : `Exp ${b.expiryDate}`} tone={b.expiryDate! < today ? 'danger' : 'warning'} />
            </View>
          ))}
        </Card>
      ) : null}
      <Card title="All batches">
        {catalog.batches.length === 0 ? (
          <EmptyState icon={EcIcons.stock} message="No batches yet. Batches are added when you receive a purchase order, or add one here." />
        ) : (
          catalog.batches.slice(0, 100).map((b, i) => (
            <View key={b.id} style={[styles.item, i > 0 && s.divider]}>
              <View style={s.flex}>
                <Text style={s.title}>{nameOf(b.variantId)}</Text>
                <Text style={s.small}>Batch {b.batchNumber || '–'} · expires {b.expiryDate ?? 'not set'}</Text>
              </View>
              <Text style={s.title}>{b.quantity}</Text>
            </View>
          ))
        )}
        {draft ? (
          <View style={styles.form}>
            <PickField label="Product" value={draft.variantId} options={options} onChange={(variantId) => setDraft({ ...draft, variantId })} />
            <FormField label="Batch number">
              <TextField value={draft.batch} onChangeText={(batch) => setDraft({ ...draft, batch })} maxLength={60} accessibilityLabel="Batch number" />
            </FormField>
            <FormField label="Expiry date (YYYY-MM-DD)">
              <TextField value={draft.expiry} onChangeText={(expiry) => setDraft({ ...draft, expiry })} placeholder="2027-06-30" accessibilityLabel="Expiry date" />
            </FormField>
            <NumberField label="Units in this batch" value={draft.qty} integer onChange={(qty) => setDraft({ ...draft, qty })} />
            {error ? <Text style={s.danger}>{error}</Text> : null}
            <Button label="Save batch" onPress={save} />
            <Button label="Cancel" variant="secondary" onPress={() => setDraft(null)} />
          </View>
        ) : (
          <Button label="Add batch" variant="secondary" onPress={() => setDraft({ variantId: null, batch: '', expiry: '', qty: null })} />
        )}
      </Card>
    </>
  );
}

// ---------------------------------------------------------------------------

function Stocktake() {
  const catalog = useCatalog();
  const products = useProducts();
  const levels = useStockLevels();
  const [store, setStore] = useState<string | null>(catalog.locations[0]?.id ?? null);
  const [counts, setCounts] = useState<Map<string, number>>(new Map());
  const [scanning, setScanning] = useState(false);
  const [last, setLast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const where = catalog.locations.length ? store : undefined;

  function scanned(code: string) {
    const hit = lookupBarcode(products, code);
    if (!hit) return setLast(`Not found: ${code}`);
    const variant = hit.variant ?? (hit.product.variants.length === 1 ? hit.product.variants[0] : null);
    if (!variant) return setLast(`${hit.product.name}: scan the size’s own barcode, or type the count below.`);
    setCounts((m) => new Map(m).set(variant.id, (m.get(variant.id) ?? 0) + 1));
    setLast(`${variantName(hit.product, variant.id)} (${(counts.get(variant.id) ?? 0) + 1})`);
  }

  const differences = [...counts.entries()].map(([variantId, counted]) => ({ variantId, counted, expected: onHand(levels, variantId, where), diff: counted - onHand(levels, variantId, where) }));

  async function apply() {
    setBusy(true);
    setMessage(null);
    let done = 0;
    for (const d of differences.filter((x) => x.diff !== 0)) {
      const e = await adjustStock(d.variantId, where === undefined ? null : where, 'stocktake', d.diff, 'Stocktake');
      if (e) {
        setBusy(false);
        return setMessage({ text: e, error: true });
      }
      done++;
    }
    setBusy(false);
    setCounts(new Map());
    setMessage({ text: done ? `Stocktake applied: ${done} item${done === 1 ? '' : 's'} corrected. Shortfalls count as costs.` : 'Everything matched. Nothing to change.' });
  }

  const nameOf = (variantId: string) => {
    const p = products.find((x) => x.variants.some((v) => v.id === variantId));
    return p ? variantName(p, variantId) : 'Product';
  };

  return (
    <Card title="Stocktake">
      <Text style={s.small}>Scan every item (or type counts). Items you don’t count aren’t changed.</Text>
      {catalog.locations.length ? <PickField label="Location" value={store} options={catalog.locations.map((l) => ({ id: l.id, label: l.name }))} onChange={setStore} /> : null}
      <Button label="Scan items" onPress={() => setScanning(true)} />
      {differences.map((d, i) => (
        <View key={d.variantId} style={[styles.item, i > 0 && s.divider]}>
          <View style={s.flex}>
            <Text style={s.title}>{nameOf(d.variantId)}</Text>
            <Text style={[s.small, d.diff < 0 ? s.danger : d.diff > 0 ? s.warn : null]}>
              Expected {d.expected} · {d.diff === 0 ? 'matches' : d.diff > 0 ? `${d.diff} more` : `${-d.diff} missing`}
            </Text>
          </View>
          <View style={styles.qty}>
            <NumberField label="Counted" value={d.counted} integer onChange={(n) => setCounts((m) => new Map(m).set(d.variantId, Math.max(0, n ?? 0)))} />
          </View>
        </View>
      ))}
      {message ? <Text style={message.error ? s.danger : styles.ok}>{message.text}</Text> : null}
      {counts.size ? <Button label={busy ? 'Applying…' : 'Apply stocktake'} onPress={apply} disabled={busy} /> : null}
      {counts.size ? <Button label="Start again" variant="secondary" onPress={() => setCounts(new Map())} /> : null}
      <BarcodeScanner visible={scanning} title="Stocktake" hint="Scan each item. Every scan counts one." keepOpen lastScan={last} onScan={scanned} onClose={() => setScanning(false)} />
    </Card>
  );
}

// ---------------------------------------------------------------------------

function Materials() {
  const catalog = useCatalog();
  const suppliers = useSuppliers();
  const [edit, setEdit] = useState<(Omit<Material, 'id' | 'quantity'> & { id: string | null; quantity: number }) | null>(null);
  const [change, setChange] = useState<{ id: string; reason: 'received' | 'used' | 'damaged' | 'adjusted'; qty: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const list = catalog.materials.filter((m) => !m.archived);

  return (
    <Card title="Raw materials">
      <Text style={s.small}>For made-to-order products: each sale uses the materials set on the product.</Text>
      {list.length === 0 ? <Text style={s.muted}>No materials yet, e.g. soy wax (kg), wicks (each), jars (each).</Text> : null}
      {list.map((m, i) => (
        <View key={m.id} style={[styles.item, i > 0 && s.divider]}>
          <Pressable style={s.flex} onPress={() => setEdit({ ...m })} accessibilityRole="button">
            <Text style={s.title}>{m.name}</Text>
            <Text style={[s.small, m.quantity <= m.reorderLevel && m.reorderLevel > 0 ? s.warn : null]}>
              {m.quantity} {m.unit} · reorder at {m.reorderLevel}
              {m.unitCost != null ? ` · ${formatMoney(m.unitCost)} per ${m.unit}` : ''}
            </Text>
          </Pressable>
          <Pressable onPress={() => setChange({ id: m.id, reason: 'received', qty: null })} accessibilityRole="button" hitSlop={8}>
            <Text style={styles.link}>Change</Text>
          </Pressable>
        </View>
      ))}
      {change ? (
        <View style={styles.form}>
          <Chips
            options={[
              { id: 'received', label: 'Received' },
              { id: 'used', label: 'Used' },
              { id: 'damaged', label: 'Damaged' },
              { id: 'adjusted', label: 'Correct (+/-)' },
            ]}
            value={change.reason}
            onChange={(reason) => setChange({ ...change, reason })}
          />
          <NumberField label="Amount" value={change.qty} onChange={(qty) => setChange({ ...change, qty })} />
          {error ? <Text style={s.danger}>{error}</Text> : null}
          <Button
            label="Save"
            onPress={async () => {
              if (!change.qty) return setError('Enter an amount.');
              const signed = change.reason === 'received' ? Math.abs(change.qty) : change.reason === 'adjusted' ? change.qty : -Math.abs(change.qty);
              const e = await changeMaterial(change.id, change.reason, signed);
              if (e) setError(e);
              else {
                setChange(null);
                setError(null);
              }
            }}
          />
          <Button label="Cancel" variant="secondary" onPress={() => setChange(null)} />
        </View>
      ) : null}
      {edit ? (
        <View style={styles.form}>
          <FormField label="Name">
            <TextField value={edit.name} onChangeText={(name) => setEdit({ ...edit, name })} maxLength={100} accessibilityLabel="Material name" />
          </FormField>
          <FormField label="Unit (kg, g, ml, each…)">
            <TextField value={edit.unit} onChangeText={(unit) => setEdit({ ...edit, unit })} maxLength={20} accessibilityLabel="Unit" />
          </FormField>
          {!edit.id ? <NumberField label="Starting amount" value={edit.quantity} onChange={(n) => setEdit({ ...edit, quantity: n ?? 0 })} /> : null}
          <NumberField label="Reorder when down to" value={edit.reorderLevel} onChange={(n) => setEdit({ ...edit, reorderLevel: n ?? 0 })} />
          <NumberField label="Cost per unit ($)" value={edit.unitCost} onChange={(unitCost) => setEdit({ ...edit, unitCost })} />
          <PickField label="Supplier" value={edit.supplierId} options={suppliers.map((x) => ({ id: x.id, label: x.name }))} onChange={(supplierId) => setEdit({ ...edit, supplierId })} allowNone="None" />
          {edit.id ? <SwitchRow label="Archived (not used any more)" value={edit.archived} onChange={(archived) => setEdit({ ...edit, archived })} /> : null}
          {error ? <Text style={s.danger}>{error}</Text> : null}
          <Button
            label="Save material"
            onPress={async () => {
              const e = await saveMaterial(edit);
              if (e) setError(e);
              else {
                setEdit(null);
                setError(null);
              }
            }}
          />
          <Button label="Cancel" variant="secondary" onPress={() => setEdit(null)} />
        </View>
      ) : (
        <Button
          label="Add material"
          variant="secondary"
          onPress={() => setEdit({ id: null, name: '', unit: 'each', quantity: 0, reorderLevel: 0, unitCost: null, supplierId: null, notes: '', archived: false })}
        />
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------

function PackagingTab() {
  const catalog = useCatalog();
  const suppliers = useSuppliers();
  const [edit, setEdit] = useState<(Omit<Packaging, 'id' | 'quantity'> & { id: string | null; quantity: number }) | null>(null);
  const [change, setChange] = useState<{ id: string; reason: 'received' | 'used' | 'damaged' | 'adjusted'; qty: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const list = catalog.packaging.filter((k) => !k.archived);
  const perOrder = packagingPerOrder(catalog.packaging);

  return (
    <Card title="Packaging supplies">
      <Text style={s.small}>Items marked “per order” are taken off automatically when an order is packed, and their cost goes into each order’s profit.</Text>
      <InfoRow label="Packaging cost per order" value={formatMoney(perOrder)} strong />
      {list.length === 0 ? <Text style={s.muted}>No packaging yet, e.g. A4 mailers, tissue paper, thank-you cards, stickers.</Text> : null}
      {list.map((k, i) => (
        <View key={k.id} style={[styles.item, i > 0 && s.divider]}>
          <Pressable style={s.flex} onPress={() => setEdit({ ...k })} accessibilityRole="button">
            <Text style={s.title}>{k.name}</Text>
            <Text style={[s.small, k.quantity <= k.reorderLevel && k.reorderLevel > 0 ? s.warn : null]}>
              {k.quantity} left · reorder at {k.reorderLevel}
              {k.perOrder ? ` · ${k.perOrder} per order` : ''}
              {k.unitCost != null ? ` · ${formatMoney(k.unitCost)} each` : ''}
            </Text>
          </Pressable>
          <Pressable onPress={() => setChange({ id: k.id, reason: 'received', qty: null })} accessibilityRole="button" hitSlop={8}>
            <Text style={styles.link}>Change</Text>
          </Pressable>
        </View>
      ))}
      {change ? (
        <View style={styles.form}>
          <Chips
            options={[
              { id: 'received', label: 'Received' },
              { id: 'used', label: 'Used' },
              { id: 'damaged', label: 'Damaged' },
              { id: 'adjusted', label: 'Correct (+/-)' },
            ]}
            value={change.reason}
            onChange={(reason) => setChange({ ...change, reason })}
          />
          <NumberField label="How many" value={change.qty} integer onChange={(qty) => setChange({ ...change, qty })} />
          {error ? <Text style={s.danger}>{error}</Text> : null}
          <Button
            label="Save"
            onPress={async () => {
              if (!change.qty) return setError('Enter how many.');
              const signed = change.reason === 'received' ? Math.abs(change.qty) : change.reason === 'adjusted' ? change.qty : -Math.abs(change.qty);
              const e = await changePackaging(change.id, change.reason, signed);
              if (e) setError(e);
              else {
                setChange(null);
                setError(null);
              }
            }}
          />
          <Button label="Cancel" variant="secondary" onPress={() => setChange(null)} />
        </View>
      ) : null}
      {edit ? (
        <View style={styles.form}>
          <FormField label="Name">
            <TextField value={edit.name} onChangeText={(name) => setEdit({ ...edit, name })} maxLength={100} accessibilityLabel="Packaging name" />
          </FormField>
          <Chips options={PACKAGING_KINDS.map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1) }))} value={edit.kind} onChange={(kind: PackagingKind) => setEdit({ ...edit, kind })} />
          {!edit.id ? <NumberField label="How many you have" value={edit.quantity} integer onChange={(n) => setEdit({ ...edit, quantity: n ?? 0 })} /> : null}
          <NumberField label="Reorder when down to" value={edit.reorderLevel} integer onChange={(n) => setEdit({ ...edit, reorderLevel: n ?? 0 })} />
          <NumberField label="Cost each ($)" value={edit.unitCost} onChange={(unitCost) => setEdit({ ...edit, unitCost })} />
          <NumberField label="Used in every order (how many)" value={edit.perOrder} integer onChange={(n) => setEdit({ ...edit, perOrder: n ?? 0 })} />
          <PickField label="Supplier" value={edit.supplierId} options={suppliers.map((x) => ({ id: x.id, label: x.name }))} onChange={(supplierId) => setEdit({ ...edit, supplierId })} allowNone="None" />
          {edit.id ? <SwitchRow label="Archived (not used any more)" value={edit.archived} onChange={(archived) => setEdit({ ...edit, archived })} /> : null}
          {error ? <Text style={s.danger}>{error}</Text> : null}
          <Button
            label="Save packaging"
            onPress={async () => {
              const e = await savePackaging(edit);
              if (e) setError(e);
              else {
                setEdit(null);
                setError(null);
              }
            }}
          />
          <Button label="Cancel" variant="secondary" onPress={() => setEdit(null)} />
        </View>
      ) : (
        <Button
          label="Add packaging"
          variant="secondary"
          onPress={() => setEdit({ id: null, name: '', kind: 'mailer', quantity: 0, reorderLevel: 0, unitCost: null, perOrder: 0, supplierId: null, archived: false })}
        />
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  item: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two + 2 },
  form: { gap: Spacing.two, padding: Spacing.three - 4, borderRadius: Radius.medium, backgroundColor: C.background },
  ok: { color: C.success, fontSize: 14, fontWeight: '600' },
  link: { color: C.accent, fontSize: 14, fontWeight: '700' },
  qty: { width: 100 },
});
