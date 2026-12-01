import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { ConfirmDialog } from '@/components/owner/confirm-dialog';
import { DateField, FormField, TextField } from '@/components/owner/form';
import { Button, Card, EmptyState, goBack, Icon, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { formatOrderDay } from '@/components/purchase-order/purchase-order';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';
import { OrderInvoiceCard } from '@/systems/hospitality/components/owner/order-invoice-card';
import { emailFoodOrder, shareFoodOrderPdf } from '@/systems/hospitality/components/owner/order-pdf';
import { AmountStepper, EMPTY_SUPPLIER, OrderingIcons, OrderingOnly, OrderStatusBadge, ProductForm, SupplierSheet } from '@/systems/hospitality/components/owner/ordering-ui';
import {
  amountText,
  deleteOrder,
  itemsText,
  lastOrderTo,
  orderProblem,
  productLabel,
  productsOf,
  repeatItems,
  saveOrderDraft,
  setOrderStatus,
  stepFor,
  useFoodOrders,
  useFoodSuppliers,
  useSupplierProducts,
  type FoodOrder,
  type FoodOrderItem,
  type SupplierDraft,
  type SupplierProduct,
  type Unit,
} from '@/systems/hospitality/data/ordering';

// An order to a supplier (restaurants and cafes).
//
// /hospitality/order/new: New Order, in big simple steps:
//   1. Pick the supplier.
//   2. ONLY that supplier's products ("Products they sell"), with a search,
//      each with its unit and big − / + buttons. "Repeat last order" fills in
//      the amounts from the last order to them; "+ Add item" adds a new product
//      to them (saved for next time). Optional notes and delivery date.
//   3. A short summary: Send Order (or Back).
//   ?supplier=<id> starts at step 2; ?reorder=<order id> copies a past order
//   (the fastest way to place a regular order); ?edit=<draft id> changes a draft.
// Sending saves a Draft, makes the PDF and opens the email to the supplier
// (same as NexGain Retail). It becomes Sent once it really has been sent:
// iPhone says so; otherwise NexGain asks "Did you send this order?".
//
// /hospitality/order/<id>: the order: supplier, date, items, notes, and the
// order PDF that was emailed. The owner moves it along (the supplier doesn't
// use the app): Pending -> Mark as on the way -> Mark as received (only labels:
// nothing is counted). The supplier's invoice (add, view, mark as paid), and Reorder.
export default function OrderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <OrderingOnly title="Order">{id === 'new' ? <NewOrder /> : <OrderView id={id} />}</OrderingOnly>;
}

type SentParam = 'sent' | 'not_sent' | 'ask' | 'error';
const notSentText = (number: string) => `Not sent yet. ${number} is saved as a Draft in Orders, so you can open it and send it later.`;
const keyOf = (i: FoodOrderItem) => i.productId ?? i.ingredientId ?? `name:${i.name.toLowerCase()}`;
const tomorrow = () => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d;
};
const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fromKey = (k: string) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};

// ---------------------------------------------------------------------------
// New Order
// ---------------------------------------------------------------------------

function NewOrder() {
  const params = useLocalSearchParams<{ supplier?: string; reorder?: string; edit?: string }>();
  const business = useBusiness();
  const suppliers = useFoodSuppliers();
  const products = useSupplierProducts();
  const orders = useFoodOrders();
  // Copying a past order (Reorder), or changing a saved draft.
  const from = orders.find((o) => o.id === (params.edit || params.reorder)) ?? null;
  const editingId = params.edit && from?.status === 'draft' ? from.id : null;

  const [supplierId, setSupplierId] = useState<string | null>(() => from?.supplierId ?? (params.supplier || null));
  const [step, setStep] = useState<1 | 2 | 3>(() => (from?.supplierId || params.supplier ? 2 : 1));
  const [chosen, setChosen] = useState<FoodOrderItem[]>(() => (from ? repeatItems(from, productsOf(from.supplierId, products)) : []));
  const [notes, setNotes] = useState(from?.notes ?? '');
  const [requested, setRequested] = useState<string | null>(from && editingId ? from.requestedDate : null);
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [addingSupplier, setAddingSupplier] = useState<SupplierDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const supplier = suppliers.find((s) => s.id === supplierId) ?? null;
  // Step 2: ONLY this supplier's products, searchable.
  const theirs = productsOf(supplierId, products);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = theirs.filter((p) => words.every((w) => productLabel(p).toLowerCase().includes(w)));
  // Items on a copied order that aren't on their list any more.
  const extras = chosen.filter((c) => !c.productId || !theirs.some((p) => p.id === c.productId));
  const last = supplierId ? lastOrderTo(supplierId, orders) : null;

  const qtyOf = (p: SupplierProduct) => chosen.find((c) => c.productId === p.id)?.quantity ?? 0;
  const setQty = (p: SupplierProduct, quantity: number) =>
    setChosen((all) => {
      const rest = all.filter((c) => c.productId !== p.id);
      if (quantity <= 0) return rest;
      const item = { ingredientId: p.ingredientId, productId: p.id, name: productLabel(p), unit: p.unit, quantity };
      const at = all.findIndex((c) => c.productId === p.id);
      return at < 0 ? [...all, item] : all.map((c, i) => (i === at ? item : c));
    });
  const setExtra = (key: string, quantity: number) =>
    setChosen((all) => (quantity <= 0 ? all.filter((c) => keyOf(c) !== key) : all.map((c) => (keyOf(c) === key ? { ...c, quantity } : c))));

  function chooseSupplier(id: string) {
    // A different supplier: start a fresh list (each supplier sells different things).
    if (id !== supplierId) setChosen([]);
    setSupplierId(id);
    setError(null);
    setNote(null);
    setStep(2);
  }

  /** "Repeat last order": the amounts from the last order to this supplier (still changeable). */
  function repeatLast() {
    if (!last) return;
    setChosen(repeatItems(last, theirs));
    setError(null);
    setNote(`Filled in from your last order (${last.number}, ${formatOrderDay((last.sentAt ?? last.createdAt).slice(0, 10))}). Change any amounts you need.`);
  }

  function next() {
    setError(null);
    if (step === 1) {
      if (!supplier) return setError('Choose a supplier.');
      return setStep(2);
    }
    const problem = orderProblem({ supplierId, items: chosen }, supplier);
    if (problem) return setError(problem === 'Tick at least one item to order.' ? 'Tap + on at least one product to order it.' : problem);
    setStep(3);
  }

  /** "Send Order": save as a Draft, make the PDF, open the email. Pending once it's really sent. */
  async function send() {
    setError(null);
    setBusy(true);
    const saved = await saveOrderDraft({ id: editingId, supplierId, notes, requestedDate: requested, items: chosen });
    if ('error' in saved) {
      setBusy(false);
      return setError(saved.error);
    }
    const outcome = await emailFoodOrder(saved.order, supplier!, business);
    if (outcome === 'sent') await setOrderStatus(saved.order.id, 'pending');
    setBusy(false);
    router.replace({ pathname: '/hospitality/order/[id]', params: { id: saved.order.id, sent: outcome } });
  }

  const title = step === 1 ? 'Step 1 of 3: Choose the supplier' : step === 2 ? 'Step 2 of 3: How many of each?' : 'Step 3 of 3: Check and send';

  return (
    <OwnerScreen>
      <PageHeader
        title={editingId ? `Change ${from!.number}` : 'New Order'}
        subtitle={title}
        onBack={() => (step > 1 ? setStep((s) => (s - 1) as 1 | 2) : goBack('/hospitality/orders'))}
      />

      {step === 1 && (
        <>
          {suppliers.length === 0 ? (
            <Card>
              <EmptyState icon={OrderingIcons.supplier} message="Add the supplier you order from first: their business name and email." />
            </Card>
          ) : (
            suppliers.map((s) => {
              const count = productsOf(s.id, products).length;
              return (
                <Pressable
                  key={s.id}
                  onPress={() => chooseSupplier(s.id)}
                  accessibilityRole="button"
                  accessibilityLabel={`Order from ${s.name}`}
                  style={({ pressed }) => [styles.bigRow, s.id === supplierId && styles.bigRowOn, pressed && styles.pressed]}>
                  <View style={styles.flex}>
                    <Text style={styles.bigName}>{s.name}</Text>
                    <Text style={styles.muted} numberOfLines={1}>
                      {count} product{count === 1 ? '' : 's'} · {s.email}
                    </Text>
                  </View>
                  <Icon name={OwnerIcons.chevron} color={C.textSecondary} size={16} />
                </Pressable>
              );
            })
          )}
          <Button label="Add Supplier" icon={OrderingIcons.plus} variant="secondary" onPress={() => setAddingSupplier({ ...EMPTY_SUPPLIER })} />
        </>
      )}

      {step === 2 && supplier && (
        <>
          <Card>
            <Text style={styles.muted}>Ordering from</Text>
            <Text style={styles.bigName}>{supplier.name}</Text>
            <Pressable onPress={() => setStep(1)} accessibilityRole="button" hitSlop={8}>
              <Text style={styles.link}>Change supplier</Text>
            </Pressable>
          </Card>

          {last && <Button label="Repeat last order" icon={OrderingIcons.repeat} onPress={repeatLast} />}
          {note && <Text style={styles.ok}>{note}</Text>}

          {theirs.length > 0 && (
            <View style={styles.search}>
              <Icon name={OrderingIcons.search} color={C.textSecondary} size={18} />
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder={`Search ${supplier.name}’s products`}
                placeholderTextColor={C.textMuted}
                autoCorrect={false}
                accessibilityLabel="Search products"
                style={styles.searchInput}
              />
            </View>
          )}

          {extras.length > 0 && (
            <Card title="From your last order">
              <Text style={styles.muted}>These aren’t on {supplier.name}’s list any more. Set them to 0 to leave them off.</Text>
              {extras.map((c, n) => (
                <ProductRow key={keyOf(c)} name={c.name} detail="" unit={c.unit} quantity={c.quantity} onChange={(q) => setExtra(keyOf(c), q)} divider={n > 0} />
              ))}
            </Card>
          )}

          <Card title={`${supplier.name}’s products`}>
            {theirs.length === 0 ? (
              <Text style={styles.value}>No products yet. Tap + Add item below to add what you buy from them.</Text>
            ) : shown.length === 0 ? (
              <Text style={styles.muted}>Nothing matches “{query.trim()}”. Tap + Add item to add it.</Text>
            ) : (
              shown.map((p, n) => (
                <ProductRow
                  key={p.id}
                  name={p.name}
                  detail={[p.packSize.trim(), p.price !== null ? formatMoney(p.price) : ''].filter(Boolean).join(' · ')}
                  unit={p.unit}
                  quantity={qtyOf(p)}
                  onChange={(q) => setQty(p, q)}
                  divider={n > 0}
                />
              ))
            )}
          </Card>

          {adding ? (
            <Card title={`Add an item to ${supplier.name}`}>
              <ProductForm
                initial={{ id: null, supplierId: supplier.id, name: query.trim(), unit: 'each', packSize: '', price: null }}
                onClose={() => setAdding(false)}
                onSaved={(p) => {
                  // Saved to this supplier for next time, and put on this order.
                  setQuery('');
                  setQty(p, 1);
                  setNote(`${p.name} added to ${supplier.name}’s products and to this order.`);
                }}
              />
            </Card>
          ) : (
            <Button label="+ Add item" variant="secondary" onPress={() => setAdding(true)} />
          )}

          <Card>
            <FormField label="Notes for the supplier (optional)">
              <TextField value={notes} onChangeText={setNotes} placeholder="e.g. Please deliver to the back door before 9am" multiline maxLength={1000} accessibilityLabel="Order notes" />
            </FormField>
            {requested ? (
              <FormField label="Delivery date (optional)">
                <DateField label="Delivery date" value={fromKey(requested)} onChange={(d) => setRequested(dayKey(d))} />
                <Pressable onPress={() => setRequested(null)} accessibilityRole="button" hitSlop={8}>
                  <Text style={styles.link}>No date (as soon as possible)</Text>
                </Pressable>
              </FormField>
            ) : (
              <Button label="Add a delivery date" variant="secondary" onPress={() => setRequested(dayKey(tomorrow()))} />
            )}
          </Card>
        </>
      )}

      {step === 3 && supplier && (
        <>
          <Card title="Supplier">
            <Text style={styles.bigName}>{supplier.name}</Text>
            <Text style={styles.muted}>{supplier.email}</Text>
          </Card>
          <Card title={`Your order (${itemsText(chosen.length)})`}>
            {chosen.map((c, n) => (
              <View key={keyOf(c)} style={[styles.reviewRow, n > 0 && styles.divider]}>
                <Text style={[styles.reviewName, styles.flex]}>{c.name}</Text>
                <Text style={styles.reviewAmount}>{amountText(c.quantity, c.unit)}</Text>
              </View>
            ))}
          </Card>
          <Card title="Notes">
            <Text style={styles.value}>{notes.trim() || 'None'}</Text>
            <Text style={styles.muted}>Delivery: {requested ? formatOrderDay(requested) : 'As soon as possible'}</Text>
          </Card>
        </>
      )}

      {error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}

      {step === 2 && <Button label={chosen.length ? `Next: check order (${itemsText(chosen.length)})` : 'Next: check order'} onPress={next} />}
      {step === 3 && (
        <>
          <Button label={busy ? 'Sending…' : 'Send Order'} icon={OrderingIcons.send} onPress={send} disabled={busy} />
          <Button label="Back" variant="secondary" onPress={() => setStep(2)} disabled={busy} />
          <Text style={styles.footnote}>Your email app opens with the order attached as a PDF. Press Send there.</Text>
        </>
      )}

      <SupplierSheet initial={addingSupplier} onClose={() => setAddingSupplier(null)} onSaved={(s) => chooseSupplier(s.id)} />
    </OwnerScreen>
  );
}

/** One product: its name (pack size, price), its unit, and big − / + buttons. */
function ProductRow({
  name,
  detail,
  unit,
  quantity,
  onChange,
  divider,
}: {
  name: string;
  detail: string;
  unit: Unit;
  quantity: number;
  onChange: (quantity: number) => void;
  divider: boolean;
}) {
  return (
    <View style={[styles.item, quantity > 0 && styles.itemOn, divider && styles.divider]}>
      <View style={styles.flex}>
        <Text style={styles.itemName}>{name}</Text>
        {detail ? <Text style={styles.muted}>{detail}</Text> : null}
      </View>
      <View style={styles.amountRow}>
        <AmountStepper value={quantity} step={stepFor(unit)} label={name} onChange={onChange} />
        <Text style={styles.unitText}>{unit}</Text>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// An order
// ---------------------------------------------------------------------------

function OrderView({ id }: { id: string }) {
  const params = useLocalSearchParams<{ sent?: SentParam }>();
  const business = useBusiness();
  const order = useFoodOrders().find((o) => o.id === id) ?? null;
  const supplier = useFoodSuppliers().find((s) => s.id === order?.supplierId) ?? null;
  const [justSent, setJustSent] = useState(params.sent === 'sent');
  const [askSent, setAskSent] = useState(params.sent === 'ask');
  const [confirm, setConfirm] = useState<'on_the_way' | 'received' | 'delete' | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(() => {
    const number = order?.number ?? 'This order';
    if (params.sent === 'not_sent') return { tone: 'error', text: notSentText(number) };
    if (params.sent === 'error') return { tone: 'error', text: `Couldn’t make the PDF or open your email. ${number} is saved as a Draft. Tap Send Order to try again.` };
    return null;
  });

  if (!order) {
    return (
      <OwnerScreen>
        <PageHeader title="Order" onBack={() => goBack('/hospitality/orders')} />
        <Card>
          <EmptyState icon={OrderingIcons.truck} message="This order can’t be found." />
        </Card>
      </OwnerScreen>
    );
  }
  const o: FoodOrder = order;

  async function send() {
    setMessage(null);
    if (!supplier) return setMessage({ tone: 'error', text: 'The supplier for this order was deleted. Tap Reorder to send it to another supplier.' });
    setBusy(true);
    const outcome = await emailFoodOrder(o, supplier, business);
    if (outcome === 'sent') {
      if (o.status === 'draft') await setOrderStatus(o.id, 'pending');
      setJustSent(true);
    } else if (outcome === 'ask' && o.status === 'draft') setAskSent(true);
    else if (outcome === 'not_sent' && o.status === 'draft') setMessage({ tone: 'error', text: notSentText(o.number) });
    else if (outcome === 'error') setMessage({ tone: 'error', text: 'Couldn’t make the PDF or open your email. Please try again.' });
    setBusy(false);
  }

  async function pdf() {
    setMessage(null);
    const problem = await shareFoodOrderPdf(o, supplier, business);
    if (problem) setMessage({ tone: 'error', text: problem });
  }

  const reorder = () => router.push({ pathname: '/hospitality/order/[id]', params: { id: 'new', reorder: o.id } });

  return (
    <OwnerScreen>
      <PageHeader title={`Order ${o.number}`} right={<OrderStatusBadge status={o.status} />} onBack={() => goBack('/hospitality/orders')} />

      {justSent && o.status !== 'draft' && (
        <View style={styles.sentBanner} accessibilityRole="alert">
          <Icon name={{ ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' }} color={C.success} size={28} />
          <View style={styles.flex}>
            <Text style={styles.sentTitle}>Order sent</Text>
            <Text style={styles.value}>
              {o.number} was sent to {supplier?.name ?? o.supplierName}. It’s in Orders under Pending. Tap Mark as on the way when they confirm, and Mark as received when it arrives.
            </Text>
          </View>
        </View>
      )}
      {message && <Text style={message.tone === 'ok' ? styles.ok : styles.error}>{message.text}</Text>}

      <Card title="Supplier">
        <Text style={styles.bigName}>{supplier?.name ?? o.supplierName}</Text>
        {supplier ? <Text style={styles.muted}>{supplier.email}</Text> : <Text style={styles.muted}>This supplier was deleted.</Text>}
      </Card>
      <Card title={`Items (${o.items.length})`}>
        {o.items.map((c, n) => (
          <View key={`${keyOf(c)}-${n}`} style={[styles.reviewRow, n > 0 && styles.divider]}>
            <Text style={[styles.reviewName, styles.flex]}>{c.name}</Text>
            <Text style={styles.reviewAmount}>{amountText(c.quantity, c.unit)}</Text>
          </View>
        ))}
      </Card>
      <Card title="Details">
        <Text style={styles.value}>Notes: {o.notes.trim() || 'None'}</Text>
        <Text style={styles.muted}>Delivery: {o.requestedDate ? formatOrderDay(o.requestedDate) : 'As soon as possible'}</Text>
        <Text style={styles.muted}>
          {o.status === 'draft' ? 'Not sent yet' : `Ordered ${formatOrderDay((o.sentAt ?? o.createdAt).slice(0, 10))}`}
          {o.onTheWayAt ? ` · On the way ${formatOrderDay(o.onTheWayAt.slice(0, 10))}` : ''}
          {o.receivedAt && o.status === 'received' ? ` · Received ${formatOrderDay(o.receivedAt.slice(0, 10))}` : ''}
        </Text>
      </Card>

      {o.status === 'draft' ? (
        <>
          <Button label={busy ? 'Sending…' : 'Send Order'} icon={OrderingIcons.send} onPress={send} disabled={busy} />
          <Button label="Change items" variant="secondary" onPress={() => router.push({ pathname: '/hospitality/order/[id]', params: { id: 'new', edit: o.id } })} />
          <Pressable onPress={() => setAskSent(true)} accessibilityRole="button" style={styles.textButton} hitSlop={6}>
            <Text style={styles.link}>Already emailed it? Mark as sent</Text>
          </Pressable>
          <Pressable onPress={() => setConfirm('delete')} accessibilityRole="button" style={styles.textButton} hitSlop={6}>
            <Text style={styles.danger}>Delete draft</Text>
          </Pressable>
        </>
      ) : (
        <>
          <Button label="View order PDF" icon={OrderingIcons.pdf} variant="secondary" onPress={pdf} />
          {o.status === 'pending' && <Button label="Mark as on the way" icon={OrderingIcons.truck} onPress={() => setConfirm('on_the_way')} />}
          {o.status !== 'received' && (
            <Button label="Mark as received" icon={OrderingIcons.check} variant={o.status === 'pending' ? 'secondary' : 'primary'} onPress={() => setConfirm('received')} />
          )}
          <OrderInvoiceCard order={o} supplierName={supplier?.name ?? o.supplierName} />
          <Button label="Reorder" icon={OrderingIcons.repeat} variant="secondary" onPress={reorder} />
          <Pressable onPress={send} accessibilityRole="button" style={styles.textButton} hitSlop={6} disabled={busy}>
            <Text style={styles.link}>Email it to the supplier again</Text>
          </Pressable>
        </>
      )}

      <ConfirmDialog
        visible={askSent && o.status === 'draft'}
        message={`Did you send this order${supplier ? ` to ${supplier.name}` : ''}?`}
        confirmLabel="Yes, it’s sent"
        cancelLabel="Not yet"
        destructive={false}
        onConfirm={async () => {
          setAskSent(false);
          const problem = await setOrderStatus(o.id, 'pending');
          if (problem) setMessage({ tone: 'error', text: problem });
          else setJustSent(true);
        }}
        onCancel={() => {
          setAskSent(false);
          setMessage({ tone: 'error', text: notSentText(o.number) });
        }}
      />
      <ConfirmDialog
        visible={confirm === 'on_the_way'}
        message="Is this order on its way? (For example, the supplier confirmed it.)"
        confirmLabel="Yes, on the way"
        destructive={false}
        onConfirm={async () => {
          setConfirm(null);
          const problem = await setOrderStatus(o.id, 'on_the_way');
          setMessage(problem ? { tone: 'error', text: problem } : { tone: 'ok', text: 'Marked as on the way.' });
        }}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        visible={confirm === 'received'}
        message="Has this delivery arrived? It’s marked as Received (nothing else changes)."
        confirmLabel="Yes, received"
        destructive={false}
        onConfirm={async () => {
          setConfirm(null);
          const problem = await setOrderStatus(o.id, 'received');
          setMessage(problem ? { tone: 'error', text: problem } : { tone: 'ok', text: 'Marked as Received.' });
        }}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        visible={confirm === 'delete'}
        message="Delete this draft order? It hasn’t been sent."
        confirmLabel="Delete"
        onConfirm={async () => {
          setConfirm(null);
          const problem = await deleteOrder(o.id);
          if (problem) setMessage({ tone: 'error', text: problem });
          else goBack('/hospitality/orders');
        }}
        onCancel={() => setConfirm(null)}
      />
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.7 },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  value: { color: C.text, fontSize: 16, lineHeight: 22 },
  link: { color: C.accent, fontSize: 16, fontWeight: '700' },
  danger: { color: C.danger, fontSize: 16, fontWeight: '600' },
  error: { color: C.danger, fontSize: 15, fontWeight: '600' },
  ok: { color: C.success, fontSize: 15, fontWeight: '600' },
  footnote: { color: C.textSecondary, fontSize: 13, textAlign: 'center' },
  textButton: { alignItems: 'center', paddingVertical: Spacing.three - 4 },
  bigRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    minHeight: 72,
    padding: Spacing.three,
    borderRadius: Radius.large - 4,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  bigRowOn: { borderColor: C.accent, borderWidth: 2 },
  bigName: { color: C.text, fontSize: 19, fontWeight: '700' },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.three,
    minHeight: 52,
    borderRadius: Radius.large - 4,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  searchInput: { flex: 1, color: C.text, fontSize: 17, paddingVertical: Spacing.two },
  item: { gap: Spacing.two, paddingVertical: Spacing.two, paddingHorizontal: Spacing.two, borderRadius: Radius.medium, marginVertical: 2 },
  itemOn: { backgroundColor: C.accentSoft },
  itemName: { color: C.text, fontSize: 18, fontWeight: '600' },
  amountRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: Spacing.three - 4 },
  unitText: { color: C.accent, fontSize: 18, fontWeight: '700' },
  reviewRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two + 2 },
  reviewName: { color: C.text, fontSize: 17, fontWeight: '600' },
  reviewAmount: { color: C.text, fontSize: 17, fontWeight: '800' },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  sentBanner: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.three - 4, padding: Spacing.three, borderRadius: Radius.medium, backgroundColor: C.successSoft },
  sentTitle: { color: C.text, fontSize: 18, fontWeight: '800' },
});
