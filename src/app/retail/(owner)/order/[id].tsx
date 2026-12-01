// New Order / an order (NexGain Retail).
//
// New order: "Choose supplier" opens a searchable list of every supplier (with
// their contact details). "Add items" picks products from stock (search and
// categories); each item shows its name, size / variant, SKU / barcode, current
// stock and a quantity box with − and +, and can be removed. Then the
// requested delivery date, order notes (and delivery address / store).
//
// "Send Order": checks the order, saves it as a Draft (with its PO-0001
// number), makes the purchase order PDF and opens the phone's email screen to
// the supplier with the PDF attached (the owner presses Send in their own email
// app; with no email app set up, the share sheet opens instead). It only
// becomes Sent once it really has been: on iPhone the email screen says so;
// otherwise (Android, the share sheet) NexGain asks "Did you send this order?"
// and only marks it Sent on "Yes, it's sent". Not sent: it stays a Draft in
// Order History, to send later. "Save as Draft" keeps it to finish later.
//
// An existing order shows its status: Sent orders can be marked Pending (the
// supplier confirmed), and "Mark as received" adds the ordered quantities to
// stock (once).
//
// Opened as /retail/order/new?supplier=...&items=[[variantId, qty], ...] for a
// ready-made order ("Order More" on a product, a low stock alert, or the AI's
// "Review & Order Stock").
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { KeyboardAvoider } from '@/components/keyboard/keyboard-aware';
import { useNativePicker } from '@/components/pickers/use-native-picker';
import { ConfirmDialog } from '@/systems/retail/components/owner/confirm-dialog';
import { OWNER_PICKER_THEME } from '@/systems/retail/components/owner/form';
import { purchaseOrderHtml, sendPurchaseOrder, type SendResult } from '@/systems/retail/components/owner/purchase-order-pdf';
import { IconSquare, InfoRow, Panel, Pill, retailStyles } from '@/systems/retail/components/owner/retail-ui';
import { Chips, ProductPicker, ProductPhoto, QuantityBox, StockDot, StockIcons, stockStyles } from '@/systems/retail/components/owner/stock-ui';
import { SupplierPicker } from '@/systems/retail/components/owner/supplier-picker';
import { Button, EmptyState, goBack, Icon, OwnerScreen, PageHeader } from '@/systems/retail/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { formatMoney } from '@/data/payroll';
import {
  deleteOrder,
  deliverOrder,
  formatOrderDate,
  ORDER_STATUS_LABELS,
  orderEmail,
  orderItems,
  orderProblem,
  orderStatusTone,
  orderTotal,
  saveOrder,
  sendProblem,
  setOrderStatus,
  useOrders,
  type OrderLine,
  type PurchaseOrder,
} from '@/systems/retail/data/orders';
import { hasManyStores, useCategories, useStores } from '@/systems/retail/data/retail';
import { isConnected, stockColour, useProducts, useStockLevels, useSuppliers, variantLabel, variantStock } from '@/systems/retail/data/stock';

const FACTORY = { ios: 'building.2.fill', android: 'factory', web: 'factory' } as const;
const CHECK = { ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' } as const;
const SEND = { ios: 'paperplane.fill', android: 'send', web: 'send' } as const;
const DAY = 86_400_000;
const keyOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fromKey = (k: string) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};

type Edit = 'address' | 'notes' | null;
/** What happened when the email opened (see sendPurchaseOrder), or the PDF / email couldn't open. */
type SentParam = SendResult | 'error';

const notSentText = (number: string) => `Not sent yet. ${number} is saved as a Draft in Order History, so you can open it and send it later.`;

export default function OrderScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id: string; supplier?: string; items?: string; sent?: SentParam }>();
  const orders = useOrders();
  const existing = orders.find((o) => o.id === params.id) ?? null;
  const products = useProducts();
  const levels = useStockLevels();
  const suppliers = useSuppliers();
  const categories = useCategories();
  const stores = useStores();
  const manyStores = hasManyStores(stores);
  const business = useBusiness();

  // A new order starts from the link's supplier and items, the last delivery address and the supplier's delivery time.
  const [supplierId, setSupplierId] = useState<string | null>(() => existing?.supplierId ?? (params.supplier || null));
  const [lines, setLines] = useState<OrderLine[]>(() => {
    if (existing) return existing.lines;
    try {
      const items = JSON.parse(params.items ?? '[]') as [string, number][];
      return items.map(([variantId, quantity]) => {
        const product = products.find((p) => p.variants.some((v) => v.id === variantId));
        return { variantId, quantity: Math.max(1, Math.round(quantity)), unitCost: product?.costPrice ?? null };
      });
    } catch {
      return [];
    }
  });
  const [address, setAddress] = useState(() => existing?.deliveryAddress ?? orders.find((o) => o.deliveryAddress)?.deliveryAddress ?? stores[0]?.address ?? '');
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [requested, setRequested] = useState<string | null>(() => {
    if (existing) return existing.requestedDate;
    const lead = suppliers.find((s) => s.id === (params.supplier || null))?.leadTimeDays ?? 7;
    return keyOf(new Date(Date.now() + lead * DAY));
  });
  const [storeId, setStoreId] = useState<string | null>(existing?.storeId ?? (manyStores ? (stores[0]?.id ?? null) : null));
  const [editing, setEditing] = useState<Edit>(null);
  const [editText, setEditText] = useState('');
  const [supplierSheet, setSupplierSheet] = useState(false);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'deliver' | 'cancel' | 'delete' | null>(null);
  // Back from the email screen (a new order): what happened there.
  const [justSent, setJustSent] = useState(params.sent === 'sent');
  const [askSent, setAskSent] = useState(params.sent === 'ask');
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(() => {
    const number = existing?.number ?? 'This order';
    if (params.sent === 'not_sent') return { tone: 'error', text: notSentText(number) };
    if (params.sent === 'error') return { tone: 'error', text: `Couldn’t make the PDF or open your email. ${number} is saved as a Draft. Tap Send Order to try again.` };
    return null;
  });

  // Back from "Add supplier": pick the supplier that was just added.
  const addingSupplier = useRef<Set<string> | null>(null);
  useFocusEffect(
    useCallback(() => {
      const before = addingSupplier.current;
      if (!before) return;
      addingSupplier.current = null;
      const added = suppliers.find((s) => !before.has(s.id));
      if (added) chooseSupplier(added.id);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [suppliers]),
  );

  const editable = !existing || existing.status === 'draft';
  const supplier = suppliers.find((s) => s.id === supplierId) ?? null;
  const total = orderTotal(lines);
  const datePicker = useNativePicker({
    mode: 'date',
    value: requested ? fromKey(requested) : new Date(),
    onChange: (d: Date) => setRequested(keyOf(d)),
    title: 'Requested delivery',
    theme: OWNER_PICKER_THEME,
  });
  const items = orderItems({ lines }, products);

  function chooseSupplier(id: string) {
    setSupplierId(id);
    const s = suppliers.find((x) => x.id === id);
    if (s && !existing) setRequested(keyOf(new Date(Date.now() + s.leadTimeDays * DAY)));
  }

  function addSupplier() {
    addingSupplier.current = new Set(suppliers.map((s) => s.id));
    router.push({ pathname: '/retail/suppliers', params: { add: '1', back: '1' } } as Href);
  }

  const setQty = (variantId: string, quantity: number) => setLines((all) => all.map((l) => (l.variantId === variantId ? { ...l, quantity } : l)));
  const removeLine = (variantId: string) => setLines((all) => all.filter((l) => l.variantId !== variantId));

  const draftOf = (status: 'draft' | 'sent') => ({
    id: existing?.id ?? null,
    supplierId,
    status,
    storeId,
    deliveryAddress: address,
    requestedDate: requested,
    notes,
    lines,
  });

  /** Makes the PDF and opens the email to the supplier (or the share sheet). */
  async function emailOrder(order: PurchaseOrder): Promise<SentParam> {
    const s = suppliers.find((x) => x.id === order.supplierId) ?? null;
    const poItems = orderItems(order, products).map((i) => ({ product: i.product, variant: i.variant, quantity: i.line.quantity }));
    const name = business?.businessName || 'NexGain';
    const html = purchaseOrderHtml(order, poItems, s, {
      businessName: name,
      ownerName: business?.ownerName ?? '',
      logo: business?.logo ?? null,
      abn: business?.abn ?? '',
      phone: business?.phone ?? '',
      email: business?.businessEmail || business?.email || '',
      invoiceEmail: business?.email || business?.businessEmail || '',
      address: stores.find((x) => x.id === order.storeId)?.address || stores[0]?.address || order.deliveryAddress,
    });
    // The invoice request goes to the owner's own email (their NexGain sign-up email).
    const email = orderEmail(order, s, { businessName: name, ownerName: business?.ownerName ?? '', ownerEmail: business?.email || business?.businessEmail || '' });
    try {
      return await sendPurchaseOrder(html, email, `Purchase Order ${order.number}.pdf`);
    } catch {
      return 'error';
    }
  }

  /**
   * "Send Order": check, save as a Draft, make the PDF and open the email. It
   * only becomes Sent once it's really sent (iPhone confirms it; otherwise the
   * owner is asked when they come back).
   */
  async function sendOrder() {
    setMessage(null);
    const problem = sendProblem({ supplierId, lines }, supplier);
    if (problem) return setMessage({ tone: 'error', text: problem });
    setBusy(true);
    const saved = await saveOrder(draftOf('draft'));
    if ('error' in saved) {
      setBusy(false);
      return setMessage({ tone: 'error', text: saved.error });
    }
    const outcome = await emailOrder(saved.order);
    if (outcome === 'sent') {
      const error = await setOrderStatus(saved.order.id, 'sent');
      if (error) {
        setBusy(false);
        return setMessage({ tone: 'error', text: `The email was sent, but the order couldn’t be marked as Sent: ${error}` });
      }
    }
    setBusy(false);
    if (existing) {
      // Already on this order's page: show what happened here.
      afterSend(saved.order, outcome);
    } else {
      router.replace({ pathname: '/retail/order/[id]', params: { id: saved.order.id, sent: outcome } } as Href);
    }
  }

  /** After the email screen closes: "Order sent", ask whether it was sent, or say it's still a draft. */
  function afterSend(order: PurchaseOrder, outcome: SentParam) {
    if (outcome === 'sent') setJustSent(true);
    else if (outcome === 'ask') setAskSent(true);
    else if (outcome === 'not_sent') setMessage({ tone: 'error', text: notSentText(order.number) });
    else setMessage({ tone: 'error', text: `Couldn’t make the PDF or open your email. ${order.number} is saved as a Draft. Tap Send Order to try again.` });
  }

  /** "Yes, it's sent". */
  async function confirmSent() {
    setAskSent(false);
    if (!existing) return;
    const error = await setOrderStatus(existing.id, 'sent');
    if (error) setMessage({ tone: 'error', text: error });
    else setJustSent(true);
  }

  async function saveDraft() {
    setMessage(null);
    const problem = orderProblem({ supplierId, lines });
    if (problem) return setMessage({ tone: 'error', text: problem });
    setBusy(true);
    const saved = await saveOrder(draftOf('draft'));
    setBusy(false);
    if ('error' in saved) return setMessage({ tone: 'error', text: saved.error });
    setMessage({ tone: 'ok', text: `Saved as draft ${saved.order.number}.` });
    if (!existing) router.replace({ pathname: '/retail/order/[id]', params: { id: saved.order.id } } as Href);
  }

  async function sendAgain() {
    if (!existing) return;
    setMessage(null);
    const via = await emailOrder(existing);
    if (via === 'error') setMessage({ tone: 'error', text: 'Couldn’t make the PDF or open your email. Please try again.' });
  }

  async function setStatus(status: 'pending' | 'cancelled') {
    if (!existing) return;
    const error = await setOrderStatus(existing.id, status);
    setMessage(error ? { tone: 'error', text: error } : { tone: 'ok', text: `Marked as ${ORDER_STATUS_LABELS[status]}.` });
  }

  async function receive() {
    if (!existing) return;
    setConfirm(null);
    setBusy(true);
    const error = await deliverOrder(existing.id);
    setBusy(false);
    const units = existing.lines.reduce((s, l) => s + l.quantity, 0);
    setMessage(error ? { tone: 'error', text: error } : { tone: 'ok', text: `Received. ${units} item${units === 1 ? '' : 's'} added to stock.` });
  }

  function openEdit(kind: Edit) {
    setEditText(kind === 'address' ? address : notes);
    setEditing(kind);
  }

  if (params.id !== 'new' && !existing) {
    return (
      <OwnerScreen>
        <PageHeader onBack={() => goBack('/retail/orders' as Href)} title="Order" />
        <Panel>
          <EmptyState icon={StockIcons.truck} message="This order can’t be found." />
        </Panel>
      </OwnerScreen>
    );
  }

  const showSent = !!existing && justSent && existing.status !== 'draft';

  return (
    <OwnerScreen>
      <PageHeader
        onBack={() => goBack('/retail/orders' as Href)}
        title={existing ? `Order ${existing.number}` : 'New Order'}
        right={existing ? <Pill label={ORDER_STATUS_LABELS[existing.status]} tone={orderStatusTone(existing.status)} /> : undefined}
      />

      {showSent && existing && (
        <View style={styles.sentBanner} accessibilityRole="alert">
          <Icon name={CHECK} color={C.success} size={26} />
          <View style={styles.flex}>
            <Text style={styles.sentTitle}>Order sent</Text>
            <Text style={styles.sentText}>
              {existing.number} was sent to {supplier?.name ?? 'the supplier'} and is in Order History as Sent. Tap “Mark as received” when the stock arrives.
            </Text>
          </View>
        </View>
      )}
      {existing?.status === 'draft' && !askSent && !message && (
        <Text style={stockStyles.muted}>Not sent yet. Tap Send Order to email it to the supplier.</Text>
      )}

      <Pressable
        onPress={() => editable && setSupplierSheet(true)}
        disabled={!editable}
        accessibilityRole="button"
        accessibilityLabel={supplier ? `Supplier: ${supplier.name}. Change supplier` : 'Choose supplier'}
        style={({ pressed }) => [styles.supplierCard, pressed && styles.pressed]}>
        <IconSquare icon={FACTORY} size={48} />
        <View style={styles.flex}>
          <Text style={styles.supplierName}>{supplier?.name ?? 'Choose supplier'}</Text>
          {supplier ? (
            <>
              <Text style={stockStyles.muted} numberOfLines={2}>
                {[supplier.contactName, supplier.email || 'No email yet', supplier.phone].filter(Boolean).join(' · ')}
              </Text>
              {!isConnected(supplier) && <Pill label="Add an email in Suppliers to send orders" tone="warning" />}
            </>
          ) : (
            <Text style={stockStyles.muted}>Who are you ordering from?</Text>
          )}
        </View>
        {editable && <Icon name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} color={C.textSecondary} size={14} />}
      </Pressable>

      {message && (
        <Text style={message.tone === 'ok' ? stockStyles.message : stockStyles.error} accessibilityRole="alert">
          {message.text}
        </Text>
      )}

      <Text style={retailStyles.sectionTitle}>Order Items</Text>
      {items.length === 0 ? (
        <Panel>
          <EmptyState icon={StockIcons.box} message="No items yet. Tap Add items to choose products from your stock." />
        </Panel>
      ) : (
        items.map(({ line, product, variant }) => {
          const option = variantLabel(variant);
          const code = [variant.sku || product.sku ? `SKU ${variant.sku || product.sku}` : '', variant.barcode || product.barcode ? `Barcode ${variant.barcode || product.barcode}` : ''].filter(Boolean).join(' · ');
          const qty = variantStock(levels, variant.id);
          const zero = line.quantity < 1;
          return (
            <View key={line.variantId} style={[styles.item, zero && editable && styles.itemProblem]}>
              <View style={styles.itemTop}>
                <ProductPhoto path={product.photos[0]} size={52} />
                <View style={styles.flex}>
                  <Text style={styles.productName} numberOfLines={2}>
                    {product.name}
                  </Text>
                  {option ? <Text style={styles.option}>{option}</Text> : null}
                  {code ? (
                    <Text style={stockStyles.muted} numberOfLines={1}>
                      {code}
                    </Text>
                  ) : null}
                  <View style={styles.stockRow}>
                    <StockDot colour={stockColour(qty, product.lowStockLevel)} />
                    <Text style={stockStyles.muted}>{qty} in stock now</Text>
                  </View>
                </View>
                {editable && (
                  <Pressable
                    onPress={() => removeLine(line.variantId)}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${product.name}${option ? ` ${option}` : ''}`}
                    hitSlop={6}
                    style={({ pressed }) => [styles.remove, pressed && styles.pressed]}>
                    <Icon name={StockIcons.trash} color={C.danger} size={16} />
                  </Pressable>
                )}
              </View>
              <View style={styles.qtyRow}>
                <Text style={styles.qtyLabel}>Quantity</Text>
                {editable ? (
                  <QuantityBox value={line.quantity} onChange={(q) => setQty(line.variantId, q)} label={`quantity of ${product.name}${option ? ` ${option}` : ''}`} />
                ) : (
                  <Text style={styles.qtyValue}>{line.quantity}</Text>
                )}
              </View>
            </View>
          );
        })
      )}
      {editable && <Button label="Add items" variant="secondary" icon={StockIcons.plus} onPress={() => setPicking(true)} />}

      {total > 0 && (
        <View style={styles.total}>
          <Text style={styles.totalLabel}>Order Total (at cost)</Text>
          <Text style={styles.totalValue}>{formatMoney(total)}</Text>
        </View>
      )}

      <Panel style={styles.rows}>
        <InfoRow
          icon={{ ios: 'calendar', android: 'calendar_month', web: 'calendar_month' }}
          label="Requested delivery date"
          value={formatOrderDate(requested)}
          onPress={editable ? datePicker.open : undefined}
        />
        <InfoRow
          icon={{ ios: 'doc.text', android: 'description', web: 'description' }}
          label="Order notes"
          value={notes.trim() || 'None'}
          onPress={editable ? () => openEdit('notes') : undefined}
          showDivider
        />
        <InfoRow icon={StockIcons.truck} label="Deliver to" value={address || 'Add the delivery address'} onPress={editable ? () => openEdit('address') : undefined} showDivider />
      </Panel>
      {datePicker.element}

      {manyStores && editable && (
        <>
          <Text style={styles.label}>Stock goes into</Text>
          <Chips label="Store" value={storeId ?? ''} onChange={setStoreId} options={stores.map((s) => ({ value: s.id, label: s.name }))} />
        </>
      )}

      {editable ? (
        <>
          <Button label={busy ? 'Sending…' : 'Send Order'} icon={SEND} onPress={sendOrder} disabled={busy} />
          <Button label="Save as Draft" variant="secondary" onPress={saveDraft} disabled={busy} />
          {existing && (
            <Pressable onPress={() => setAskSent(true)} accessibilityRole="button" style={styles.danger} hitSlop={6}>
              <Text style={styles.linkText}>Already emailed it? Mark as sent</Text>
            </Pressable>
          )}
          {existing && (
            <Pressable onPress={() => setConfirm('delete')} accessibilityRole="button" style={styles.danger} hitSlop={6}>
              <Text style={styles.dangerText}>Delete draft</Text>
            </Pressable>
          )}
        </>
      ) : existing && existing.status === 'delivered' ? (
        <Text style={stockStyles.message}>
          Received {existing.deliveredAt ? formatOrderDate(existing.deliveredAt.slice(0, 10)) : ''}. The items were added to stock.
        </Text>
      ) : existing && existing.status === 'cancelled' ? (
        <>
          <Text style={stockStyles.muted}>This order was cancelled.</Text>
          <Pressable onPress={() => setConfirm('delete')} accessibilityRole="button" style={styles.danger} hitSlop={6}>
            <Text style={styles.dangerText}>Delete order</Text>
          </Pressable>
        </>
      ) : existing ? (
        <>
          {existing.sentAt && <Text style={stockStyles.muted}>Sent {formatOrderDate(existing.sentAt.slice(0, 10))}.</Text>}
          <Button label={busy ? 'Adding to stock…' : 'Mark as received'} icon={StockIcons.truck} onPress={() => setConfirm('deliver')} disabled={busy} />
          {existing.status === 'sent' && <Button label="Mark as Pending (supplier confirmed)" variant="secondary" onPress={() => setStatus('pending')} />}
          <Button label="Send the email again" variant="secondary" icon={SEND} onPress={sendAgain} />
          <Pressable onPress={() => setConfirm('cancel')} accessibilityRole="button" style={styles.danger} hitSlop={6}>
            <Text style={styles.dangerText}>Cancel order</Text>
          </Pressable>
        </>
      ) : null}

      <Modal visible={editing !== null} transparent animationType="slide" onRequestClose={() => setEditing(null)}>
        <KeyboardAvoider>
          <Pressable style={styles.backdrop} onPress={() => setEditing(null)} accessibilityLabel="Close" />
          <View style={[styles.sheet, { paddingBottom: insets.bottom + Spacing.three }]}>
            <Text style={styles.sheetTitle}>{editing === 'address' ? 'Delivery address' : 'Order notes'}</Text>
            <TextInput
              value={editText}
              onChangeText={setEditText}
              placeholder={editing === 'address' ? 'e.g. Warehouse – 12 Industry Rd, Brisbane' : 'e.g. Please send the invoice to accounts@…'}
              placeholderTextColor={C.textMuted}
              multiline
              autoFocus
              maxLength={editing === 'address' ? 300 : 1000}
              accessibilityLabel={editing === 'address' ? 'Delivery address' : 'Order notes'}
              style={[stockStyles.input, styles.multiline]}
            />
            <Button
              label="Done"
              onPress={() => {
                if (editing === 'address') setAddress(editText);
                else setNotes(editText);
                setEditing(null);
              }}
            />
          </View>
        </KeyboardAvoider>
      </Modal>

      <SupplierPicker
        visible={supplierSheet}
        suppliers={suppliers}
        selectedId={supplierId}
        onPick={(s) => chooseSupplier(s.id)}
        onAddSupplier={addSupplier}
        onClose={() => setSupplierSheet(false)}
      />
      <ProductPicker
        visible={picking}
        products={products}
        levels={levels}
        storeId={storeId}
        categories={categories}
        onPick={(p, v) =>
          setLines((all) =>
            all.some((l) => l.variantId === v.id)
              ? all.map((l) => (l.variantId === v.id ? { ...l, quantity: l.quantity + 1 } : l))
              : [...all, { variantId: v.id, quantity: 1, unitCost: p.costPrice }],
          )
        }
        onClose={() => setPicking(false)}
      />
      <ConfirmDialog
        visible={askSent && existing?.status === 'draft'}
        message={`Did you send this order${supplier ? ` to ${supplier.name}` : ''}?`}
        confirmLabel="Yes, it’s sent"
        cancelLabel="Not yet"
        destructive={false}
        onConfirm={confirmSent}
        onCancel={() => {
          setAskSent(false);
          if (existing) setMessage({ tone: 'error', text: notSentText(existing.number) });
        }}
      />
      <ConfirmDialog
        visible={confirm === 'deliver'}
        message="Has this order arrived? The ordered quantities will be added to your stock now (shown in the stock history as received)."
        confirmLabel="Yes, add to stock"
        destructive={false}
        onConfirm={receive}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        visible={confirm === 'cancel'}
        message="Cancel this order? Remember to tell the supplier too."
        confirmLabel="Cancel order"
        onConfirm={() => {
          setConfirm(null);
          setStatus('cancelled');
        }}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        visible={confirm === 'delete'}
        message="Delete this order? This can’t be undone."
        confirmLabel="Delete"
        onConfirm={async () => {
          setConfirm(null);
          if (!existing) return;
          const error = await deleteOrder(existing.id);
          if (error) setMessage({ tone: 'error', text: error });
          else goBack('/retail/orders' as Href);
        }}
        onCancel={() => setConfirm(null)}
      />
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 3 },
  pressed: { opacity: 0.7 },
  sentBanner: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.three - 4, padding: Spacing.three, borderRadius: Radius.medium, backgroundColor: C.successSoft },
  sentTitle: { color: C.text, fontSize: 17, fontWeight: '800' },
  sentText: { color: C.text, fontSize: 14, lineHeight: 20 },
  supplierCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three - 4,
    padding: Spacing.three,
    borderRadius: Radius.large - 4,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  supplierName: { color: C.text, fontSize: 17, fontWeight: '700' },
  item: { gap: Spacing.two, padding: Spacing.three - 4, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface },
  itemProblem: { borderColor: C.danger },
  itemTop: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.three - 4 },
  productName: { color: C.text, fontSize: 16, fontWeight: '700' },
  option: { color: C.text, fontSize: 14, fontWeight: '600' },
  stockRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  remove: { width: 40, height: 40, borderRadius: Radius.medium - 2, alignItems: 'center', justifyContent: 'center', backgroundColor: C.dangerSoft },
  qtyRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: Spacing.one, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  qtyLabel: { color: C.text, fontSize: 15, fontWeight: '600' },
  qtyValue: { color: C.text, fontSize: 18, fontWeight: '800', fontVariant: ['tabular-nums'] },
  total: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: Spacing.three,
    borderRadius: Radius.medium,
    backgroundColor: C.accentSoft,
  },
  totalLabel: { color: C.text, fontSize: 16, fontWeight: '700' },
  totalValue: { color: C.text, fontSize: 20, fontWeight: '800', fontVariant: ['tabular-nums'] },
  rows: { paddingVertical: Spacing.one, gap: 0 },
  label: { color: C.text, fontSize: 15, fontWeight: '600' },
  danger: { alignItems: 'center', paddingVertical: Spacing.three },
  dangerText: { color: C.danger, fontSize: 15, fontWeight: '600' },
  linkText: { color: C.accent, fontSize: 15, fontWeight: '600' },
  backdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.45)' },
  sheet: { padding: Spacing.three, gap: Spacing.three - 4, borderTopLeftRadius: Radius.large, borderTopRightRadius: Radius.large, backgroundColor: C.background },
  sheetTitle: { color: C.text, fontSize: 18, fontWeight: '700' },
  multiline: { minHeight: 96, paddingTop: Spacing.two, textAlignVertical: 'top' },
});
