// NexGain Hospitality (restaurants and cafes): the supplier's invoice for an
// order, on the order's page.
//   - "Add supplier invoice": take a photo, choose a photo, or choose a PDF,
//     then (optionally) the amount and due date.
//   - "View invoice" opens it. "Overdue" (red) once the due date has passed.
//   - "Mark as paid": a green tick and the date. It's recorded as an expense
//     (Ingredients/Food) in Expenses and Transactions. NexGain never pays anything, and
//     never matches bank payments to the invoice by itself.
// Everything happens in this card (no pop-ups on top of pop-ups).
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { ConfirmDialog } from '@/components/owner/confirm-dialog';
import { DateField, FormField, TextField } from '@/components/owner/form';
import { Button, Card, Icon } from '@/components/owner/ui';
import { formatOrderDay } from '@/components/purchase-order/purchase-order';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { formatMoney } from '@/data/payroll';
import { InvoiceBadge } from '@/systems/hospitality/components/owner/ordering-ui';
import {
  addOrderInvoice,
  invoiceState,
  markOrderInvoicePaid,
  markOrderInvoiceUnpaid,
  orderInvoiceUrl,
  SUPPLIER_INVOICE_CATEGORY,
  updateOrderInvoice,
  type FoodOrder,
} from '@/systems/hospitality/data/ordering';

const CAMERA = { ios: 'camera.fill', android: 'photo_camera', web: 'photo_camera' } as const;
const PHOTO = { ios: 'photo.fill', android: 'image', web: 'image' } as const;
const PDF = { ios: 'doc.fill', android: 'picture_as_pdf', web: 'picture_as_pdf' } as const;
const RECEIPT = { ios: 'doc.text.fill', android: 'receipt_long', web: 'receipt_long' } as const;
const TICK = { ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' } as const;

type Picked = { uri: string; name: string; mimeType: string };
type Mode = { kind: 'view' } | { kind: 'choose' } | { kind: 'details'; file: Picked | null };

const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fromKey = (k: string) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const inAWeek = () => {
  const d = new Date();
  d.setDate(d.getDate() + 7);
  return dayKey(d);
};

export function OrderInvoiceCard({ order, supplierName }: { order: FoodOrder; supplierName: string }) {
  const inv = order.invoice;
  const state = invoiceState(order);
  const [mode, setMode] = useState<Mode>({ kind: 'view' });
  const [amountText, setAmountText] = useState('');
  const [due, setDue] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'paid' | 'unpaid' | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  /** Opens the details form (for a new file, or to change the amount / due date). */
  function details(file: Picked | null) {
    setAmountText(inv?.amount !== null && inv?.amount !== undefined ? inv.amount.toFixed(2) : '');
    setDue(inv?.dueDate ?? null);
    setMode({ kind: 'details', file });
  }

  async function takePhoto(camera: boolean) {
    setMessage(null);
    if (camera) {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) return setMessage({ tone: 'error', text: 'NexGain needs camera access to take a photo. You can allow it in your phone’s Settings.' });
    }
    const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.7 };
    const result = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
    if (result.canceled) return;
    const a = result.assets[0];
    details({ uri: a.uri, name: a.fileName ?? 'invoice.jpg', mimeType: a.mimeType ?? 'image/jpeg' });
  }

  async function choosePdf() {
    setMessage(null);
    const result = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true });
    if (result.canceled) return;
    const a = result.assets[0];
    details({ uri: a.uri, name: a.name || 'invoice.pdf', mimeType: a.mimeType ?? 'application/pdf' });
  }

  async function save(file: Picked | null) {
    const t = amountText.replace(/[$,\s]/g, '');
    const amount = t === '' ? null : Number(t);
    if (amount !== null && !Number.isFinite(amount)) return setMessage({ tone: 'error', text: 'Enter the amount as a number, e.g. 245.50.' });
    setBusy(true);
    setMessage(null);
    const problem = file ? await addOrderInvoice(order, file, { amount, dueDate: due }) : await updateOrderInvoice(order, { amount, dueDate: due });
    setBusy(false);
    if (problem) return setMessage({ tone: 'error', text: problem });
    setMode({ kind: 'view' });
    setMessage({ tone: 'ok', text: file ? 'Invoice added.' : 'Saved.' });
  }

  async function view() {
    if (!inv) return;
    setMessage(null);
    try {
      const url = await orderInvoiceUrl(inv.path);
      await WebBrowser.openBrowserAsync(url).catch(() => Linking.openURL(url));
    } catch {
      setMessage({ tone: 'error', text: 'Couldn’t open the invoice. Check your internet connection.' });
    }
  }

  async function markPaid() {
    setConfirm(null);
    setBusy(true);
    const problem = await markOrderInvoicePaid(order, supplierName);
    setBusy(false);
    setMessage(problem ? { tone: 'error', text: problem } : { tone: 'ok', text: `Paid. It’s recorded under ${SUPPLIER_INVOICE_CATEGORY} in Transactions.` });
  }

  async function markUnpaid() {
    setConfirm(null);
    setBusy(true);
    const problem = await markOrderInvoiceUnpaid(order);
    setBusy(false);
    setMessage(problem ? { tone: 'error', text: problem } : { tone: 'ok', text: 'Marked as not paid. The expense was taken out of Transactions.' });
  }

  return (
    <Card title="Supplier invoice" icon={RECEIPT} right={<InvoiceBadge state={state} />}>
      {mode.kind === 'choose' ? (
        <>
          <Text style={styles.body}>How do you have the invoice?</Text>
          <Button label="Take a photo" icon={CAMERA} onPress={() => takePhoto(true)} />
          <Button label="Choose a photo" icon={PHOTO} variant="secondary" onPress={() => takePhoto(false)} />
          <Button label="Choose a PDF" icon={PDF} variant="secondary" onPress={choosePdf} />
          <Button label="Cancel" variant="secondary" onPress={() => setMode({ kind: 'view' })} />
        </>
      ) : mode.kind === 'details' ? (
        <>
          {mode.file && (
            <Text style={styles.body} numberOfLines={1}>
              File: {mode.file.name}
            </Text>
          )}
          <FormField label="Amount ($, optional)">
            <TextField value={amountText} onChangeText={setAmountText} placeholder="e.g. 245.50" keyboardType="decimal-pad" accessibilityLabel="Invoice amount" />
          </FormField>
          {due ? (
            <FormField label="Due date (optional)">
              <DateField label="Due date" value={fromKey(due)} onChange={(d) => setDue(dayKey(d))} />
              <Pressable onPress={() => setDue(null)} accessibilityRole="button" hitSlop={8}>
                <Text style={styles.link}>No due date</Text>
              </Pressable>
            </FormField>
          ) : (
            <Button label="Add a due date" variant="secondary" onPress={() => setDue(inAWeek())} />
          )}
          <Button label={busy ? 'Saving…' : mode.file ? 'Save invoice' : 'Save'} onPress={() => save(mode.file)} disabled={busy} />
          <Button label="Cancel" variant="secondary" onPress={() => setMode({ kind: 'view' })} disabled={busy} />
        </>
      ) : !inv ? (
        <>
          <Text style={styles.body}>No invoice yet. When {supplierName} sends one, add it here.</Text>
          <Button label="Add supplier invoice" icon={RECEIPT} onPress={() => setMode({ kind: 'choose' })} />
        </>
      ) : (
        <>
          <View style={styles.lines}>
            <Text style={styles.body}>
              Amount: <Text style={styles.strong}>{inv.amount !== null ? formatMoney(inv.amount) : 'Not entered'}</Text>
            </Text>
            <Text style={[styles.body, state === 'overdue' && styles.overdue]}>
              Due: {inv.dueDate ? formatOrderDay(inv.dueDate) : 'No due date'}
              {state === 'overdue' ? '  · Overdue' : ''}
            </Text>
          </View>

          {inv.paid ? (
            <View style={styles.paid} accessibilityRole="text">
              <Icon name={TICK} color={C.success} size={28} />
              <Text style={styles.paidText}>Paid{inv.paidAt ? ` on ${formatOrderDay(inv.paidAt.slice(0, 10))}` : ''}</Text>
            </View>
          ) : (
            <Button label={busy ? 'Saving…' : 'Mark as paid'} icon={TICK} onPress={() => setConfirm('paid')} disabled={busy} />
          )}
          <Button label="View invoice" icon={inv.fileType === 'pdf' ? PDF : PHOTO} variant="secondary" onPress={view} />

          <View style={styles.links}>
            <Pressable onPress={() => details(null)} accessibilityRole="button" hitSlop={8}>
              <Text style={styles.link}>Change amount or due date</Text>
            </Pressable>
            <Pressable onPress={() => setMode({ kind: 'choose' })} accessibilityRole="button" hitSlop={8}>
              <Text style={styles.link}>Replace the invoice file</Text>
            </Pressable>
            {inv.paid && (
              <Pressable onPress={() => setConfirm('unpaid')} accessibilityRole="button" hitSlop={8}>
                <Text style={styles.link}>Not paid after all? Undo</Text>
              </Pressable>
            )}
          </View>
        </>
      )}

      {message && (
        <Text accessibilityRole="alert" style={message.tone === 'ok' ? styles.ok : styles.error}>
          {message.text}
        </Text>
      )}

      <ConfirmDialog
        visible={confirm === 'paid'}
        message={`Have you paid this invoice${inv?.amount != null ? ` (${formatMoney(inv.amount)})` : ''}? It will be recorded as an expense under ${SUPPLIER_INVOICE_CATEGORY}. NexGain doesn’t pay anything for you.`}
        confirmLabel="Yes, I’ve paid it"
        destructive={false}
        onConfirm={markPaid}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        visible={confirm === 'unpaid'}
        message="Mark this invoice as not paid? The expense it recorded is taken out of Transactions."
        confirmLabel="Mark as not paid"
        onConfirm={markUnpaid}
        onCancel={() => setConfirm(null)}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  body: { color: C.text, fontSize: 16, lineHeight: 22 },
  strong: { fontWeight: '800' },
  lines: { gap: 4 },
  overdue: { color: C.danger, fontWeight: '700' },
  paid: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, padding: Spacing.three - 4, borderRadius: Radius.medium, backgroundColor: C.successSoft },
  paidText: { color: C.success, fontSize: 18, fontWeight: '800' },
  links: { gap: Spacing.three - 4, paddingTop: Spacing.one },
  link: { color: C.accent, fontSize: 16, fontWeight: '700' },
  ok: { color: C.success, fontSize: 15, fontWeight: '600' },
  error: { color: C.danger, fontSize: 15, fontWeight: '600' },
});
