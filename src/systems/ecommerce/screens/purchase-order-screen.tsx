// NexGain E-commerce: one purchase order (/ecommerce/purchase-order/[id],
// "new" for a new one: Home's "New purchase order", Stock's reorder
// suggestions, a supplier's page).
//   Supplier, their currency and the rate used, expected date, where it's
//   received into; lines (products, materials or packaging) with the
//   supplier's price; landed costs (freight, duty, import GST, insurance,
//   other) spread over the units; deposit / balance payments with due dates;
//   status (draft -> sent -> confirmed -> deposit paid -> in production ->
//   shipped -> in transit -> arrived -> partially received / completed);
//   email the PDF to the supplier (the shared purchase order layout); and
//   receiving: count or scan items into a location, flag damaged ones,
//   batch numbers and expiry dates.
import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { purchaseOrderDocumentHtml, purchaseOrderEmail, sendPurchaseOrder } from '@/components/purchase-order/purchase-order';
import { FormField, SwitchRow, TextField } from '@/components/owner/form';
import { Badge, Button, Card, goBack, Icon, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { todayKey } from '@/data/business-time';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';
import { BarcodeScanner } from '@/systems/retail/components/barcode-scanner';
import { lookupBarcode, useProducts, useSuppliers } from '@/systems/retail/data/stock';

import { ecStyles as s } from '../components/ec-ui';
import { Chips, InfoRow, NumberField, PickField } from '../components/ec-form';
import { loadStockReport, reorderSuggestions, useCatalog } from '../data/catalog';
import {
  deletePurchaseOrder,
  depositSplit,
  landedUnitCosts,
  MANUAL_NEXT,
  markPaymentPaid,
  poExtras,
  poGoodsTotal,
  poLandedTotal,
  poLineLabel,
  poStatusLabel,
  receivePurchaseOrder,
  savePurchaseOrder,
  setPoStatus,
  supplierExtra,
  usePurchasing,
  CURRENCIES,
  type PoDraft,
  type PoLine,
  type PoPayment,
  type PurchaseOrder,
} from '../data/purchasing';
import { variantName } from './stock-screen';

const blankLine = (): PoLine => ({ id: null, variantId: null, materialId: null, packagingId: null, description: '', quantity: 1, unitCost: 0, receivedQty: 0, damagedQty: 0, landedUnitCost: null });

export function EcommercePurchaseOrderScreen() {
  const { id, supplier, reorder } = useLocalSearchParams<{ id: string; supplier?: string; reorder?: string }>();
  const purchasing = usePurchasing();
  const isNew = !id || id === 'new';
  const order = isNew ? null : purchasing.orders.find((o) => o.id === id) ?? null;
  if (!isNew && !order) {
    return (
      <OwnerScreen>
        <PageHeader title="Purchase order" onBack={() => goBack('/ecommerce/suppliers' as never)} />
        <Text style={s.muted}>{purchasing.loaded ? 'This order couldn’t be found.' : 'Loading…'}</Text>
      </OwnerScreen>
    );
  }
  return <Form key={order?.id ?? 'new'} order={order} supplierParam={supplier ?? null} fromReorder={reorder === '1'} />;
}

function Form({ order, supplierParam, fromReorder }: { order: PurchaseOrder | null; supplierParam: string | null; fromReorder: boolean }) {
  const business = useBusiness();
  const purchasing = usePurchasing();
  const products = useProducts();
  const suppliers = useSuppliers();
  const catalog = useCatalog();
  const today = todayKey();

  const [d, setD] = useState<PoDraft>(() => {
    if (order) return { ...order };
    const sup = supplierParam ? suppliers.find((x) => x.id === supplierParam) : null;
    const cur = supplierExtra(purchasing, sup?.id ?? null).currency;
    return {
      id: null,
      supplierId: sup?.id ?? null,
      currency: cur,
      fxRate: 1,
      orderDate: today,
      expectedDate: null,
      storeId: catalog.locations[0]?.id ?? null,
      freight: 0,
      duty: 0,
      importGst: 0,
      insurance: 0,
      otherFees: 0,
      importGstClaimable: true,
      depositPercent: 0,
      notes: '',
      tracking: '',
      lines: [],
      payments: [],
    };
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [receiving, setReceiving] = useState(false);
  const [counts, setCounts] = useState<Record<string, { received: number; damaged: number; batch: string; expiry: string }>>({});
  const [scanning, setScanning] = useState(false);
  const [lastScan, setLastScan] = useState<string | null>(null);
  const [askSent, setAskSent] = useState(false);
  const set = (c: Partial<PoDraft>) => setD((x) => ({ ...x, ...c }));
  const setLine = (i: number, c: Partial<PoLine>) => setD((x) => ({ ...x, lines: x.lines.map((l, n) => (n === i ? { ...l, ...c } : l)) }));
  const status = order?.status ?? 'draft';
  const editable = !order || ['draft', 'sent', 'confirmed', 'deposit_paid', 'in_production'].includes(status);
  const supplier = suppliers.find((x) => x.id === d.supplierId) ?? null;
  const priceFor = (variantId: string) => purchasing.supplierProducts.find((p) => p.supplierId === d.supplierId && p.variantId === variantId)?.supplierPrice ?? null;

  const itemOptions = useMemo(
    () => [
      ...products.filter((p) => !p.archived).flatMap((p) => p.variants.map((v) => ({ id: `v:${v.id}`, label: variantName(p, v.id), detail: v.sku || p.sku }))),
      ...catalog.materials.filter((m) => !m.archived).map((m) => ({ id: `m:${m.id}`, label: `${m.name} (material, ${m.unit})` })),
      ...catalog.packaging.filter((k) => !k.archived).map((k) => ({ id: `k:${k.id}`, label: `${k.name} (packaging)` })),
    ],
    [products, catalog],
  );

  function addItem(key: string | null) {
    if (!key) return;
    const [kind, itemId] = key.split(':');
    const line: PoLine = {
      ...blankLine(),
      variantId: kind === 'v' ? itemId : null,
      materialId: kind === 'm' ? itemId : null,
      packagingId: kind === 'k' ? itemId : null,
      description: itemOptions.find((o) => o.id === key)?.label ?? '',
      unitCost: kind === 'v' ? (priceFor(itemId) ?? 0) : kind === 'm' ? (catalog.materials.find((m) => m.id === itemId)?.unitCost ?? 0) : (catalog.packaging.find((k) => k.id === itemId)?.unitCost ?? 0),
    };
    set({ lines: [...d.lines, line] });
  }

  async function fillFromReorder() {
    const rows = await loadStockReport(90);
    const list = reorderSuggestions(rows, products, suppliers, 90).filter((r) => !d.supplierId || products.find((p) => p.id === r.productId)?.supplierId === d.supplierId);
    if (list.length === 0) return setMessage({ text: 'No reorder suggestions for this supplier right now.' });
    set({
      lines: [
        ...d.lines,
        ...list
          .filter((r) => !d.lines.some((l) => l.variantId === r.variantId))
          .map((r) => ({ ...blankLine(), variantId: r.variantId, quantity: r.orderQty, unitCost: priceFor(r.variantId) ?? 0, description: '' })),
      ],
    });
  }

  const goods = poGoodsTotal(d.lines);
  const landed = landedUnitCosts(d);
  const split = depositSplit(goods, d.depositPercent);

  function makePayments(): PoPayment[] {
    const paid = d.payments.filter((p) => p.paidAt);
    if (d.depositPercent <= 0) return [...paid, ...d.payments.filter((p) => !p.paidAt && p.kind === 'other')];
    const dep = d.payments.find((p) => p.kind === 'deposit');
    const bal = d.payments.find((p) => p.kind === 'balance');
    return [
      dep?.paidAt ? dep : { id: null, kind: 'deposit', amount: split.deposit, dueDate: dep?.dueDate ?? today, paidAt: null },
      bal?.paidAt ? bal : { id: null, kind: 'balance', amount: split.balance, dueDate: bal?.dueDate ?? d.expectedDate, paidAt: null },
      ...d.payments.filter((p) => p.kind === 'other'),
    ];
  }

  async function save(nextStatus?: PurchaseOrder['status']) {
    setBusy(true);
    setMessage(null);
    const r = await savePurchaseOrder({ ...d, payments: makePayments(), status: nextStatus });
    setBusy(false);
    if ('error' in r) {
      setMessage({ text: r.error, error: true });
      return null;
    }
    if (!order) router.replace({ pathname: '/ecommerce/purchase-order/[id]', params: { id: r.id } } as never);
    else setMessage({ text: 'Saved.' });
    return r.id;
  }

  async function email() {
    if (!supplier?.email.trim()) return setMessage({ text: 'Add the supplier’s email address on their page first.', error: true });
    const id = await save();
    if (!id) return;
    const saved = { ...d, number: order?.number || 'Purchase order' };
    const html = purchaseOrderDocumentHtml(
      {
        number: saved.number,
        date: d.orderDate || today,
        requestedDate: d.expectedDate,
        deliveryAddress: catalog.locations.find((l) => l.id === d.storeId)?.address ?? '',
        notes: d.notes,
        supplier: { name: supplier.name, contactName: supplier.contactName, address: supplier.address, phone: supplier.phone, email: supplier.email },
        columns: [{ label: 'Item' }, { label: 'Their SKU' }, { label: 'Qty', qty: true }, { label: `Price (${d.currency})` }, { label: `Total (${d.currency})` }],
        rows: d.lines.map((l) => {
          const theirs = l.variantId ? purchasing.supplierProducts.find((p) => p.supplierId === d.supplierId && p.variantId === l.variantId)?.supplierSku ?? '' : '';
          return [poLineLabel(l, products), theirs, String(l.quantity), l.unitCost.toFixed(2), (l.quantity * l.unitCost).toFixed(2)];
        }),
        total: { label: `Total (${d.currency})`, value: goods.toFixed(2) },
      },
      {
        businessName: business?.businessName || 'NexGain',
        ownerName: business?.ownerName ?? '',
        logo: business?.logo ?? null,
        abn: business?.abn ?? '',
        phone: business?.phone ?? '',
        email: business?.businessEmail || business?.email || '',
        invoiceEmail: business?.email || business?.businessEmail || '',
        address: catalog.locations.find((l) => l.id === d.storeId)?.address ?? '',
      },
    );
    const units = d.lines.reduce((t, l) => t + l.quantity, 0);
    const mail = purchaseOrderEmail({
      to: supplier.email,
      number: saved.number,
      contactName: supplier.contactName,
      itemsText: `${units} unit${units === 1 ? '' : 's'}`,
      requestedDate: d.expectedDate,
      businessName: business?.businessName ?? '',
      ownerName: business?.ownerName ?? '',
      ownerEmail: business?.email || business?.businessEmail || '',
    });
    try {
      const result = await sendPurchaseOrder(html, mail, `Purchase Order ${saved.number}.pdf`);
      if (result === 'sent') {
        await setPoStatus(id, 'sent');
        setMessage({ text: 'Sent to the supplier.' });
      } else if (result === 'ask') setAskSent(true);
    } catch {
      setMessage({ text: 'The PDF couldn’t be made. Please try again.', error: true });
    }
  }

  async function receive() {
    if (!order) return;
    const lines = order.lines
      .filter((l) => l.id && counts[l.id])
      .map((l) => ({ lineId: l.id!, received: counts[l.id!].received, damaged: counts[l.id!].damaged, batch: counts[l.id!].batch, expiry: counts[l.id!].expiry.trim() || null }));
    setBusy(true);
    const e = await receivePurchaseOrder(order.id, d.storeId, lines);
    setBusy(false);
    if (e) return setMessage({ text: e, error: true });
    setReceiving(false);
    setCounts({});
    setMessage({ text: 'Received. Stock and landed costs are updated.' });
  }

  function scanned(code: string) {
    if (!order) return;
    const hit = lookupBarcode(products, code);
    const variant = hit ? (hit.variant ?? (hit.product.variants.length === 1 ? hit.product.variants[0] : null)) : null;
    const line = variant ? order.lines.find((l) => l.variantId === variant.id) : null;
    if (!line?.id) return setLastScan(`Not on this order: ${code}`);
    const c = counts[line.id] ?? { received: 0, damaged: 0, batch: '', expiry: '' };
    setCounts({ ...counts, [line.id]: { ...c, received: c.received + 1 } });
    setLastScan(`${poLineLabel(line, products)} (${c.received + 1})`);
  }

  const labelOf = (l: PoLine) => (l.variantId ? poLineLabel(l, products) : l.description);
  const next = MANUAL_NEXT[status];

  return (
    <OwnerScreen>
      <PageHeader
        title={order ? `${order.number}` : 'New purchase order'}
        subtitle={order ? `${supplier?.name ?? 'No supplier'} · ${poStatusLabel(order.status)}` : 'Order stock from a supplier.'}
        onBack={() => goBack('/ecommerce/suppliers' as never)}
      />
      {message ? <Text style={message.error ? s.danger : styles.ok}>{message.text}</Text> : null}
      {askSent && order ? (
        <Card>
          <Text style={s.title}>Did the email go to the supplier?</Text>
          <View style={styles.two}>
            <Button label="Yes, mark as Sent" onPress={async () => {
              setAskSent(false);
              await setPoStatus(order.id, 'sent');
            }} fill />
            <Button label="Not yet" variant="secondary" onPress={() => setAskSent(false)} fill />
          </View>
        </Card>
      ) : null}

      <Card title="Supplier">
        <PickField
          label="Supplier"
          value={d.supplierId}
          options={suppliers.map((x) => ({ id: x.id, label: x.name }))}
          onChange={(supplierId) => set({ supplierId, currency: supplierExtra(purchasing, supplierId).currency })}
        />
        {!suppliers.length ? (
          <Pressable onPress={() => router.push({ pathname: '/ecommerce/supplier/[id]', params: { id: 'new' } } as never)} accessibilityRole="button">
            <Text style={styles.link}>Add a supplier first</Text>
          </Pressable>
        ) : null}
        <View style={styles.two}>
          <View style={s.flex}>
            <PickField label="Currency" value={d.currency} options={CURRENCIES.map((c) => ({ id: c, label: c }))} onChange={(c) => set({ currency: c ?? 'AUD', fxRate: c === 'AUD' ? 1 : d.fxRate })} />
          </View>
          {d.currency !== 'AUD' ? (
            <View style={s.flex}>
              <NumberField label={`1 ${d.currency} = ? AUD`} value={d.fxRate} onChange={(n) => set({ fxRate: n ?? 1 })} hint="The rate you’ll pay at (saved with the order)." />
            </View>
          ) : null}
        </View>
        <FormField label="Expected arrival (YYYY-MM-DD)">
          <TextField value={d.expectedDate ?? ''} onChangeText={(t) => set({ expectedDate: t.trim() || null })} placeholder="2027-02-15" accessibilityLabel="Expected arrival" />
        </FormField>
        {catalog.locations.length ? <PickField label="Receive into" value={d.storeId} options={catalog.locations.map((l) => ({ id: l.id, label: l.name }))} onChange={(storeId) => set({ storeId })} /> : null}
        <FormField label="Tracking / shipment number">
          <TextField value={d.tracking} onChangeText={(tracking) => set({ tracking })} maxLength={200} accessibilityLabel="Tracking" />
        </FormField>
      </Card>

      <Card title={`Items (${d.lines.length})`}>
        {d.lines.map((l, i) => (
          <View key={l.id ?? `n${i}`} style={[styles.line, i > 0 && s.divider]}>
            <View style={s.row}>
              <Text style={[s.title, s.flex]}>{labelOf(l)}</Text>
              {editable && !(l.receivedQty + l.damagedQty) ? (
                <Pressable onPress={() => set({ lines: d.lines.filter((_, n) => n !== i) })} accessibilityRole="button" accessibilityLabel="Remove" hitSlop={8}>
                  <Icon name={{ ios: 'trash', android: 'delete', web: 'delete' }} color={C.danger} size={16} />
                </Pressable>
              ) : null}
            </View>
            <View style={styles.two}>
              <View style={s.flex}>
                <NumberField label="Qty" value={l.quantity} integer onChange={(n) => setLine(i, { quantity: n ?? 1 })} />
              </View>
              <View style={s.flex}>
                <NumberField label={`Price each (${d.currency})`} value={l.unitCost} onChange={(n) => setLine(i, { unitCost: n ?? 0 })} />
              </View>
            </View>
            <Text style={s.small}>
              Landed {formatMoney(l.landedUnitCost ?? landed[i] ?? 0)} each
              {l.receivedQty || l.damagedQty ? ` · received ${l.receivedQty}${l.damagedQty ? `, ${l.damagedQty} damaged` : ''} of ${l.quantity}` : ''}
            </Text>
          </View>
        ))}
        {editable ? <PickField label="Add an item" value={null} options={itemOptions} onChange={addItem} placeholder="Product, material or packaging…" /> : null}
        {editable && (fromReorder || d.lines.length === 0) ? <Button label="Add reorder suggestions" variant="secondary" onPress={fillFromReorder} /> : null}
      </Card>

      <Card title="Landed cost (in AUD)">
        <Text style={s.small}>Spread over the units by value, so each product’s cost is its real landed cost.</Text>
        <View style={styles.two}>
          <View style={s.flex}>
            <NumberField label="Freight" value={d.freight} onChange={(n) => set({ freight: n ?? 0 })} />
          </View>
          <View style={s.flex}>
            <NumberField label="Customs duty" value={d.duty} onChange={(n) => set({ duty: n ?? 0 })} />
          </View>
        </View>
        <View style={styles.two}>
          <View style={s.flex}>
            <NumberField label="Import GST" value={d.importGst} onChange={(n) => set({ importGst: n ?? 0 })} />
          </View>
          <View style={s.flex}>
            <NumberField label="Insurance" value={d.insurance} onChange={(n) => set({ insurance: n ?? 0 })} />
          </View>
        </View>
        <NumberField label="Other fees (broker, port, bank)" value={d.otherFees} onChange={(n) => set({ otherFees: n ?? 0 })} />
        <SwitchRow label="I claim import GST back" hint="Then it isn’t part of the product cost." value={d.importGstClaimable} onChange={(importGstClaimable) => set({ importGstClaimable })} />
        <InfoRow label={`Goods (${d.currency})`} value={goods.toFixed(2)} />
        {d.currency !== 'AUD' ? <InfoRow label="Goods in AUD" value={formatMoney(goods * d.fxRate)} /> : null}
        <InfoRow label="Extra costs" value={formatMoney(poExtras(d))} />
        <InfoRow label="Total landed cost" value={formatMoney(poLandedTotal(d))} strong />
      </Card>

      <Card title="Payments">
        <NumberField label="Deposit % (e.g. 30)" value={d.depositPercent} onChange={(n) => set({ depositPercent: Math.max(0, Math.min(100, n ?? 0)) })} />
        {d.depositPercent > 0 ? (
          <Text style={s.small}>
            Deposit {d.currency} {split.deposit.toFixed(2)} · balance {d.currency} {split.balance.toFixed(2)}
          </Text>
        ) : null}
        {makePayments().map((p, i) => (
          <View key={p.id ?? `p${i}`} style={[styles.pay, i > 0 && s.divider]}>
            <View style={s.flex}>
              <Text style={s.title}>
                {p.kind === 'deposit' ? 'Deposit' : p.kind === 'balance' ? 'Balance' : 'Payment'} · {d.currency} {p.amount.toFixed(2)}
              </Text>
              {p.paidAt ? (
                <Text style={styles.okSmall}>Paid {p.paidAt.slice(0, 10)}</Text>
              ) : (
                <TextField
                  value={p.dueDate ?? ''}
                  onChangeText={(t) =>
                    set({
                      payments: [
                        ...makePayments().map((x, n) => (n === i ? { ...x, dueDate: t.trim() || null } : x)),
                      ],
                    })
                  }
                  placeholder="Due date YYYY-MM-DD"
                  accessibilityLabel="Due date"
                />
              )}
            </View>
            {p.id ? (
              <Pressable onPress={() => markPaymentPaid(p.id!, !p.paidAt)} accessibilityRole="button" hitSlop={8}>
                <Text style={styles.link}>{p.paidAt ? 'Undo' : 'Mark paid'}</Text>
              </Pressable>
            ) : null}
          </View>
        ))}
        <Text style={s.small}>You get a reminder 3 days before each payment is due. Save the order to add the payments.</Text>
      </Card>

      <Card title="Notes for the supplier">
        <TextField value={d.notes} onChangeText={(notes) => set({ notes })} multiline maxLength={2000} placeholder="Labelling, packing, colours, shipping instructions…" accessibilityLabel="Notes" />
      </Card>

      {editable ? <Button label={busy ? 'Saving…' : order ? 'Save changes' : 'Save as draft'} onPress={() => save()} disabled={busy} /> : null}
      {editable && d.lines.length ? <Button label="Email PDF to supplier" variant="secondary" onPress={email} disabled={busy} /> : null}

      {order && next.length ? (
        <Card title="Update status">
          <Chips options={next.map((st) => ({ id: st, label: poStatusLabel(st) }))} value={null} onChange={(st) => setPoStatus(order.id, st).then((e) => e && setMessage({ text: e, error: true }))} />
        </Card>
      ) : null}

      {order && !['draft', 'cancelled', 'completed'].includes(order.status) ? (
        <Card title="Receive">
          {!receiving ? (
            <Button label="Receive items" onPress={() => setReceiving(true)} />
          ) : (
            <>
              <Text style={s.small}>Count what arrived (or scan each item). Damaged items are written off as a cost.</Text>
              <Button label="Scan items" variant="secondary" onPress={() => setScanning(true)} />
              {order.lines
                .filter((l) => l.id && l.quantity - l.receivedQty - l.damagedQty > 0)
                .map((l) => {
                  const c = counts[l.id!] ?? { received: 0, damaged: 0, batch: '', expiry: '' };
                  const put = (x: Partial<typeof c>) => setCounts({ ...counts, [l.id!]: { ...c, ...x } });
                  const outstanding = l.quantity - l.receivedQty - l.damagedQty;
                  return (
                    <View key={l.id} style={[styles.line, s.divider]}>
                      <Text style={s.title}>{labelOf(l)}</Text>
                      <Text style={s.small}>{outstanding} still to come</Text>
                      <View style={styles.two}>
                        <View style={s.flex}>
                          <NumberField label="Arrived OK" value={c.received} integer onChange={(n) => put({ received: Math.max(0, n ?? 0) })} />
                        </View>
                        <View style={s.flex}>
                          <NumberField label="Damaged" value={c.damaged} integer onChange={(n) => put({ damaged: Math.max(0, n ?? 0) })} />
                        </View>
                      </View>
                      {c.received + c.damaged < outstanding && c.received + c.damaged > 0 ? <Badge label={`${outstanding - c.received - c.damaged} missing`} tone="warning" /> : null}
                      {l.variantId ? (
                        <View style={styles.two}>
                          <View style={s.flex}>
                            <FormField label="Batch no.">
                              <TextField value={c.batch} onChangeText={(batch) => put({ batch })} accessibilityLabel="Batch number" />
                            </FormField>
                          </View>
                          <View style={s.flex}>
                            <FormField label="Expiry (YYYY-MM-DD)">
                              <TextField value={c.expiry} onChangeText={(expiry) => put({ expiry })} accessibilityLabel="Expiry" />
                            </FormField>
                          </View>
                        </View>
                      ) : null}
                      <Pressable onPress={() => put({ received: outstanding, damaged: 0 })} accessibilityRole="button" hitSlop={6}>
                        <Text style={styles.link}>All {outstanding} arrived OK</Text>
                      </Pressable>
                    </View>
                  );
                })}
              <Button label={busy ? 'Saving…' : 'Save what arrived'} onPress={receive} disabled={busy} />
              <Button label="Cancel" variant="secondary" onPress={() => setReceiving(false)} />
            </>
          )}
        </Card>
      ) : null}

      {order && order.status === 'draft' ? (
        <Button
          label="Delete draft"
          variant="secondary"
          onPress={async () => {
            const e = await deletePurchaseOrder(order.id);
            if (e) setMessage({ text: e, error: true });
            else goBack('/ecommerce/suppliers' as never);
          }}
        />
      ) : null}
      <BarcodeScanner visible={scanning} title="Receive items" hint="Scan each item as you unpack it." keepOpen lastScan={lastScan} onScan={scanned} onClose={() => setScanning(false)} />
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  ok: { color: C.success, fontSize: 14, fontWeight: '600' },
  okSmall: { color: C.success, fontSize: 12, fontWeight: '600' },
  link: { color: C.accent, fontSize: 14, fontWeight: '700' },
  two: { flexDirection: 'row', gap: Spacing.two },
  line: { gap: Spacing.one + 2, paddingVertical: Spacing.two },
  pay: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two, borderRadius: Radius.small },
});
