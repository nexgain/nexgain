// A supplier invoice (NexGain Retail), opened from Notifications › Invoices.
//
// Shows the supplier, invoice number, amount, invoice and due dates, its
// status (Unpaid / Paid / Overdue), the stock order it's for, and the invoice
// itself (photo here, or the PDF opened inside the app).
// "Pay invoice": the payment details from the invoice (bank details, PayID,
//   BPAY) with copy buttons, or the payment link. NexGain never pays anything:
//   the owner pays in their own banking app or on the supplier's page.
// "Mark as paid": records it as an expense under Stock purchases (it shows in
//   Transactions) and marks it Paid.
// "Edit details": fix anything the AI read wrongly (number, amount, due date,
//   supplier, order).
import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { KeyboardAvoider, KeyboardAwareScrollView } from '@/components/keyboard/keyboard-aware';
import { useNativePicker } from '@/components/pickers/use-native-picker';
import { ConfirmDialog } from '@/systems/retail/components/owner/confirm-dialog';
import { FormField, OptionSheet, OWNER_PICKER_THEME, TextField } from '@/systems/retail/components/owner/form';
import { InfoRow, Panel, Pill, retailStyles, type Tone } from '@/systems/retail/components/owner/retail-ui';
import { StockIcons, stockStyles } from '@/systems/retail/components/owner/stock-ui';
import { Button, EmptyState, goBack, Icon, OwnerIcons, OwnerScreen, PageHeader } from '@/systems/retail/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { formatMoney } from '@/data/payroll';
import { useOrders } from '@/systems/retail/data/orders';
import { useSuppliers } from '@/systems/retail/data/stock';
import {
  dateText,
  dueText,
  hideInvoice,
  INVOICE_EXPENSE_CATEGORY,
  INVOICE_STATE_LABELS,
  invoiceFileUrl,
  invoiceState,
  markInvoicePaid,
  markInvoiceSeen,
  markInvoiceUnpaid,
  paymentLines,
  updateInvoiceDetails,
  useSupplierInvoices,
  type InvoiceState,
} from '@/systems/retail/data/supplier-invoices';

const STATE_TONE: Record<InvoiceState, Tone> = { unpaid: 'warning', paid: 'success', overdue: 'danger' };
const COPY = { ios: 'doc.on.doc', android: 'content_copy', web: 'content_copy' } as const;
const LINK = { ios: 'link', android: 'open_in_new', web: 'open_in_new' } as const;
const NO_ORDER = 'Not linked to an order';
const NO_SUPPLIER = 'No supplier';
const keyOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export default function SupplierInvoiceScreen() {
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const invoice = useSupplierInvoices().find((i) => i.id === id);
  const suppliers = useSuppliers();
  const orders = useOrders();
  const [fileUrl, setFileUrl] = useState<{ path: string; url: string | null } | null>(null);
  const [paying, setPaying] = useState(false);
  const [confirm, setConfirm] = useState<'paid' | 'unpaid' | 'hide' | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  // Opened: no longer new.
  useEffect(() => {
    if (invoice && !invoice.seen) markInvoiceSeen(invoice.id);
  }, [invoice]);

  // A private link to the invoice file.
  const path = invoice?.filePath ?? null;
  useEffect(() => {
    let live = true;
    if (path) invoiceFileUrl(path).then((url) => live && setFileUrl({ path, url }), () => live && setFileUrl({ path, url: null }));
    return () => {
      live = false;
    };
  }, [path]);

  if (!invoice) {
    return (
      <OwnerScreen>
        <PageHeader onBack={() => goBack({ pathname: '/retail/alerts' } as Href)} title="Invoice" />
        <Panel>
          <EmptyState icon={OwnerIcons.receipt} message="This invoice can’t be found." />
        </Panel>
      </OwnerScreen>
    );
  }

  const supplier = suppliers.find((s) => s.id === invoice.supplierId) ?? null;
  const supplierName = supplier?.name || invoice.supplierName || invoice.fromEmail || 'Supplier';
  const order = orders.find((o) => o.id === invoice.orderId) ?? null;
  const state = invoiceState(invoice);
  const url = fileUrl && fileUrl.path === invoice.filePath ? fileUrl.url : null;
  const details = paymentLines(invoice.payment);

  async function copy(label: string, value: string) {
    await Clipboard.setStringAsync(value);
    setCopied(label);
    setTimeout(() => setCopied((c) => (c === label ? null : c)), 2000);
  }

  async function openFile() {
    if (!url) return;
    // Inside the app (the in-app browser shows PDFs and photos).
    await WebBrowser.openBrowserAsync(url).catch(() => Linking.openURL(url));
  }

  async function markPaid() {
    setConfirm(null);
    setBusy(true);
    const error = await markInvoicePaid(invoice!, supplierName);
    setBusy(false);
    setMessage(error ? { tone: 'error', text: error } : { tone: 'ok', text: `Marked as paid. ${formatMoney(invoice!.amount ?? 0)} is recorded under ${INVOICE_EXPENSE_CATEGORY} in Transactions.` });
  }

  async function markUnpaid() {
    setConfirm(null);
    setBusy(true);
    const error = await markInvoiceUnpaid(invoice!);
    setBusy(false);
    setMessage(error ? { tone: 'error', text: error } : { tone: 'ok', text: 'Marked as unpaid. The expense was removed from Transactions.' });
  }

  return (
    <OwnerScreen>
      <PageHeader
        onBack={() => goBack({ pathname: '/retail/alerts' } as Href)}
        title={invoice.invoiceNumber ? `Invoice ${invoice.invoiceNumber}` : 'Invoice'}
        subtitle={supplierName}
        right={<Pill label={INVOICE_STATE_LABELS[state]} tone={STATE_TONE[state]} />}
      />

      {message && (
        <Text style={message.tone === 'ok' ? stockStyles.message : stockStyles.error} accessibilityRole="alert">
          {message.text}
        </Text>
      )}

      <Panel style={styles.summary}>
        <Text style={styles.amountLabel}>Amount</Text>
        <Text style={styles.amount}>{invoice.amount !== null ? formatMoney(invoice.amount) : 'Not found'}</Text>
        <Text style={[styles.due, state === 'overdue' && styles.overdue]}>{dueText(invoice)}</Text>
      </Panel>

      <Panel style={styles.rows}>
        <InfoRow icon={StockIcons.factory} label="Supplier" value={supplierName} />
        <InfoRow icon={OwnerIcons.receipt} label="Invoice number" value={invoice.invoiceNumber || '—'} showDivider />
        <InfoRow icon={{ ios: 'calendar', android: 'calendar_month', web: 'calendar_month' }} label="Invoice date" value={dateText(invoice.invoiceDate)} showDivider />
        <InfoRow icon={{ ios: 'clock', android: 'schedule', web: 'schedule' }} label="Due date" value={dateText(invoice.dueDate)} showDivider />
        <InfoRow
          icon={StockIcons.cart}
          label="Stock order"
          value={order ? `${order.number}` : 'Not linked'}
          onPress={order ? () => router.push({ pathname: '/retail/order/[id]', params: { id: order.id } } as Href) : undefined}
          showDivider
        />
        <InfoRow icon={{ ios: 'envelope', android: 'mail', web: 'mail' }} label="From" value={invoice.fromEmail || '—'} showDivider />
      </Panel>

      <Text style={retailStyles.sectionTitle}>The invoice</Text>
      {!invoice.filePath ? (
        <Text style={stockStyles.muted}>The invoice file couldn’t be saved. Open the email “{invoice.subject}” to see it.</Text>
      ) : !url ? (
        <View style={[styles.preview, styles.center]}>{fileUrl ? <Text style={stockStyles.muted}>Couldn’t load the invoice. Check your internet connection.</Text> : <ActivityIndicator color={C.accent} />}</View>
      ) : invoice.fileType === 'image' ? (
        <Pressable onPress={openFile} accessibilityRole="imagebutton" accessibilityLabel="The invoice. Tap to open it full size.">
          <Image source={{ uri: url }} style={styles.preview} contentFit="contain" transition={150} />
          <Text style={styles.hint}>Tap to open it full size</Text>
        </Pressable>
      ) : (
        <Pressable onPress={openFile} accessibilityRole="button" accessibilityLabel="View the invoice PDF" style={({ pressed }) => [styles.pdf, pressed && styles.pressed]}>
          <Icon name={OwnerIcons.receipt} color={C.accent} size={30} />
          <Text style={styles.pdfText}>View the invoice (PDF)</Text>
        </Pressable>
      )}

      {state !== 'paid' ? (
        <>
          <Button label="Pay invoice" icon={{ ios: 'creditcard.fill', android: 'payments', web: 'payments' }} onPress={() => setPaying(true)} />
          <Button label={busy ? 'Saving…' : 'Mark as paid'} variant="secondary" icon={{ ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' }} onPress={() => setConfirm('paid')} disabled={busy} />
        </>
      ) : (
        <>
          <Text style={stockStyles.message}>
            Paid {invoice.paidAt ? dateText(invoice.paidAt.slice(0, 10)) : ''}. Recorded as an expense under {INVOICE_EXPENSE_CATEGORY}.
          </Text>
          <Button label="View in Transactions" variant="secondary" onPress={() => router.navigate('/retail/transactions' as Href)} />
          <Pressable onPress={() => setConfirm('unpaid')} accessibilityRole="button" style={styles.textButton} hitSlop={6}>
            <Text style={styles.link}>Not paid after all? Mark as unpaid</Text>
          </Pressable>
        </>
      )}
      <Button label="Edit details" variant="secondary" icon={StockIcons.edit} onPress={() => setEditing(true)} />
      <Pressable onPress={() => setConfirm('hide')} accessibilityRole="button" style={styles.textButton} hitSlop={6}>
        <Text style={styles.danger}>Not an invoice? Remove it</Text>
      </Pressable>

      {/* Pay invoice: only shows how to pay. NexGain never pays anything. */}
      <Modal visible={paying} transparent animationType="slide" onRequestClose={() => setPaying(false)}>
        <Pressable style={styles.backdrop} onPress={() => setPaying(false)} accessibilityLabel="Close" />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + Spacing.three }]}>
          <ScrollView contentContainerStyle={styles.sheetBody}>
            <Text style={styles.sheetTitle}>Pay {supplierName}</Text>
            <Text style={stockStyles.muted}>
              {invoice.amount !== null ? `${formatMoney(invoice.amount)} · ` : ''}
              {dueText(invoice)}
            </Text>
            {invoice.payment.link && (
              <Button label="Open the payment link" icon={LINK} onPress={() => Linking.openURL(invoice.payment.link!)} />
            )}
            {details.length > 0 ? (
              <View style={styles.payBox}>
                {details.map((d, i) => (
                  <View key={d.label} style={[styles.payRow, i > 0 && styles.divider]}>
                    <View style={styles.flex}>
                      <Text style={styles.payLabel}>{d.label}</Text>
                      <Text style={styles.payValue} selectable>
                        {d.value}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => copy(d.label, d.value)}
                      accessibilityRole="button"
                      accessibilityLabel={`Copy ${d.label}`}
                      style={({ pressed }) => [styles.copy, pressed && styles.pressed]}>
                      <Icon name={COPY} color={C.accent} size={14} />
                      <Text style={styles.copyText}>{copied === d.label ? 'Copied' : 'Copy'}</Text>
                    </Pressable>
                  </View>
                ))}
                {invoice.amount !== null && (
                  <View style={[styles.payRow, styles.divider]}>
                    <View style={styles.flex}>
                      <Text style={styles.payLabel}>Amount</Text>
                      <Text style={styles.payValue}>{invoice.amount.toFixed(2)}</Text>
                    </View>
                    <Pressable onPress={() => copy('Amount', invoice.amount!.toFixed(2))} accessibilityRole="button" accessibilityLabel="Copy amount" style={({ pressed }) => [styles.copy, pressed && styles.pressed]}>
                      <Icon name={COPY} color={C.accent} size={14} />
                      <Text style={styles.copyText}>{copied === 'Amount' ? 'Copied' : 'Copy'}</Text>
                    </Pressable>
                  </View>
                )}
              </View>
            ) : (
              !invoice.payment.link && <Text style={styles.setupText}>No payment details were found on this invoice. View the invoice to see how {supplierName} wants to be paid.</Text>
            )}
            {invoice.payment.other ? <Text style={styles.setupText}>{invoice.payment.other}</Text> : null}
            <Text style={stockStyles.muted}>
              NexGain never pays anything for you. Pay in your banking app (or on the payment page), then come back and tap Mark as paid.
            </Text>
            <Button label="Done" variant="secondary" onPress={() => setPaying(false)} />
          </ScrollView>
        </View>
      </Modal>

      {editing && <EditDetails invoiceId={invoice.id} onClose={() => setEditing(false)} onSaved={() => setMessage({ tone: 'ok', text: 'Details saved.' })} />}

      <ConfirmDialog
        visible={confirm === 'paid'}
        message={`Mark as paid? ${invoice.amount !== null ? formatMoney(invoice.amount) : 'It'} will be recorded as an expense under ${INVOICE_EXPENSE_CATEGORY} in Transactions. Only do this once you’ve paid it.`}
        confirmLabel="Yes, it’s paid"
        destructive={false}
        onConfirm={markPaid}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        visible={confirm === 'unpaid'}
        message="Mark as unpaid? The expense recorded for it will be removed from Transactions."
        confirmLabel="Mark as unpaid"
        onConfirm={markUnpaid}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        visible={confirm === 'hide'}
        message="Remove this from Invoices? Use this if it isn’t an invoice (e.g. a quote or a statement)."
        confirmLabel="Remove"
        onConfirm={async () => {
          setConfirm(null);
          const error = await hideInvoice(invoice.id);
          if (error) setMessage({ tone: 'error', text: error });
          else goBack({ pathname: '/retail/alerts' } as Href);
        }}
        onCancel={() => setConfirm(null)}
      />
    </OwnerScreen>
  );
}

/** Fix what the AI read: invoice number, amount, due date, supplier and order. */
function EditDetails({ invoiceId, onClose, onSaved }: { invoiceId: string; onClose: () => void; onSaved: () => void }) {
  const insets = useSafeAreaInsets();
  const invoice = useSupplierInvoices().find((i) => i.id === invoiceId)!;
  const suppliers = useSuppliers();
  const orders = useOrders();
  const [number, setNumber] = useState(invoice.invoiceNumber);
  const [amount, setAmount] = useState(invoice.amount === null ? '' : invoice.amount.toFixed(2));
  const [due, setDue] = useState<string | null>(invoice.dueDate);
  const [supplierId, setSupplierId] = useState<string | null>(invoice.supplierId);
  const [orderId, setOrderId] = useState<string | null>(invoice.orderId);
  const [sheet, setSheet] = useState<'supplier' | 'order' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const datePicker = useNativePicker({
    mode: 'date',
    value: due ? new Date(`${due}T00:00:00`) : new Date(),
    onChange: (d: Date) => setDue(keyOf(d)),
    title: 'Due date',
    theme: OWNER_PICKER_THEME,
  });
  const supplierName = suppliers.find((s) => s.id === supplierId)?.name ?? NO_SUPPLIER;
  const theirOrders = orders.filter((o) => o.status !== 'draft' && (!supplierId || o.supplierId === supplierId)).slice(0, 30);
  const orderLabel = (o: (typeof orders)[number]) => `${o.number} · ${dateText(o.createdAt.slice(0, 10))}`;
  const order = orders.find((o) => o.id === orderId);

  async function save() {
    const parsed = amount.trim() === '' ? null : Number(amount.replace(/[$,\s]/g, ''));
    if (parsed !== null && Number.isNaN(parsed)) return setError('Enter the amount as a number, e.g. 1250.00.');
    setBusy(true);
    const problem = await updateInvoiceDetails(invoiceId, { invoiceNumber: number, amount: parsed, dueDate: due, supplierId, orderId });
    setBusy(false);
    if (problem) return setError(problem);
    onSaved();
    onClose();
  }

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoider>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + Spacing.three }]}>
          <KeyboardAwareScrollView contentContainerStyle={styles.sheetBody} keyboardShouldPersistTaps="handled">
            <Text style={styles.sheetTitle}>Edit details</Text>
            <FormField label="Invoice number">
              <TextField value={number} onChangeText={setNumber} maxLength={60} autoCapitalize="characters" accessibilityLabel="Invoice number" />
            </FormField>
            <FormField label="Amount">
              <TextField value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0.00" accessibilityLabel="Amount" />
            </FormField>
            <FormField label="Due date">
              <Pressable onPress={datePicker.open} accessibilityRole="button" style={[stockStyles.input, styles.select]}>
                <Text style={styles.selectText}>{due ? dateText(due) : 'Choose a due date'}</Text>
              </Pressable>
            </FormField>
            {datePicker.element}
            <FormField label="Supplier">
              <Pressable onPress={() => setSheet('supplier')} accessibilityRole="button" style={[stockStyles.input, styles.select]}>
                <Text style={styles.selectText}>{supplierName}</Text>
              </Pressable>
            </FormField>
            <FormField label="Stock order">
              <Pressable onPress={() => setSheet('order')} accessibilityRole="button" style={[stockStyles.input, styles.select]}>
                <Text style={styles.selectText}>{order ? orderLabel(order) : NO_ORDER}</Text>
              </Pressable>
            </FormField>
            {error && <Text style={stockStyles.error}>{error}</Text>}
            <Button label={busy ? 'Saving…' : 'Save'} onPress={save} disabled={busy} />
            <Button label="Cancel" variant="secondary" onPress={onClose} />
          </KeyboardAwareScrollView>
        </View>
        <OptionSheet
          visible={sheet === 'supplier'}
          title="Supplier"
          options={[NO_SUPPLIER, ...suppliers.map((s) => s.name)]}
          value={supplierName}
          onSelect={(name) => setSupplierId(suppliers.find((s) => s.name === name)?.id ?? null)}
          onClose={() => setSheet(null)}
        />
        <OptionSheet
          visible={sheet === 'order'}
          title="Stock order"
          options={[NO_ORDER, ...theirOrders.map(orderLabel)]}
          value={order ? orderLabel(order) : NO_ORDER}
          onSelect={(label) => setOrderId(theirOrders.find((o) => orderLabel(o) === label)?.id ?? null)}
          onClose={() => setSheet(null)}
        />
      </KeyboardAvoider>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.7 },
  center: { alignItems: 'center', justifyContent: 'center' },
  summary: { alignItems: 'center', gap: 2 },
  amountLabel: { color: C.textSecondary, fontSize: 13, fontWeight: '600' },
  amount: { color: C.text, fontSize: 32, fontWeight: '800', fontVariant: ['tabular-nums'] },
  due: { color: C.textSecondary, fontSize: 15, fontWeight: '600' },
  overdue: { color: C.danger },
  rows: { paddingVertical: Spacing.one, gap: 0 },
  preview: { width: '100%', height: 420, borderRadius: Radius.medium, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border },
  hint: { color: C.textSecondary, fontSize: 12, textAlign: 'center', marginTop: 4 },
  pdf: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    minHeight: 120,
    borderRadius: Radius.medium,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  pdfText: { color: C.accent, fontSize: 16, fontWeight: '700' },
  textButton: { alignItems: 'center', paddingVertical: Spacing.two },
  link: { color: C.accent, fontSize: 15, fontWeight: '600' },
  danger: { color: C.danger, fontSize: 15, fontWeight: '600' },
  backdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.45)' },
  sheet: { maxHeight: '88%', borderTopLeftRadius: Radius.large, borderTopRightRadius: Radius.large, backgroundColor: C.background },
  sheetBody: { padding: Spacing.three, gap: Spacing.three - 4 },
  sheetTitle: { color: C.text, fontSize: 18, fontWeight: '700' },
  setupText: { color: C.text, fontSize: 14, lineHeight: 20 },
  payBox: { borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, paddingHorizontal: Spacing.three - 4 },
  payRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two + 2 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  payLabel: { color: C.textSecondary, fontSize: 12, fontWeight: '600' },
  payValue: { color: C.text, fontSize: 16, fontWeight: '700' },
  copy: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 36, paddingHorizontal: Spacing.three - 4, borderRadius: 999, backgroundColor: C.accentSoft },
  copyText: { color: C.accent, fontSize: 13, fontWeight: '700' },
  select: { justifyContent: 'center' },
  selectText: { color: C.text, fontSize: 15 },
});
