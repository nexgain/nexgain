// NexGain Retail: the Invoices section at the top of Notifications. Invoices
// from suppliers found in the owner's connected email, each with the supplier,
// invoice number, amount, due date and Unpaid / Paid / Overdue, and how many
// are new. Also explains what to do when the email isn't connected yet, or
// hasn't been allowed to look for invoices.
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { Panel, Pill, type Tone } from '@/systems/retail/components/owner/retail-ui';
import { Button, Icon, OwnerIcons } from '@/systems/retail/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { connectAccount, emailAccounts, useConnectedAccounts, type Provider } from '@/data/connected-accounts';
import { formatMoney } from '@/data/payroll';
import { useSuppliers } from '@/systems/retail/data/stock';
import {
  checkEmailForInvoices,
  dueText,
  INVOICE_STATE_LABELS,
  invoiceState,
  useInvoiceCheck,
  useSupplierInvoices,
  type InvoiceState,
  type SupplierInvoice,
} from '@/systems/retail/data/supplier-invoices';

const STATE_TONE: Record<InvoiceState, Tone> = { unpaid: 'warning', paid: 'success', overdue: 'danger' };
const ORDER: Record<InvoiceState, number> = { overdue: 0, unpaid: 1, paid: 2 };
const SHOWN = 5;

/** Overdue first, then unpaid by due date, then paid (newest first). */
export function sortInvoices(list: SupplierInvoice[], today = new Date()) {
  return [...list].sort((a, b) => {
    const sa = invoiceState(a, today);
    const sb = invoiceState(b, today);
    if (sa !== sb) return ORDER[sa] - ORDER[sb];
    if (sa === 'paid') return (b.paidAt ?? '').localeCompare(a.paidAt ?? '');
    return (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999');
  });
}

/** Connects (or reconnects) the owner's email with "find supplier invoices" allowed. */
export async function allowInvoiceFinding(provider: Provider): Promise<string | null> {
  const result = await connectAccount(provider, { access: 'invoices' });
  if (result.status === 'error') return result.message;
  if (result.status === 'cancelled') return null;
  await checkEmailForInvoices({ force: true });
  return null;
}

export function SupplierInvoicesSection() {
  const invoices = useSupplierInvoices();
  const check = useInvoiceCheck();
  const suppliers = useSuppliers();
  const emails = emailAccounts(useConnectedAccounts());
  const [showAll, setShowAll] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sorted = sortInvoices(invoices);
  const shown = showAll ? sorted : sorted.slice(0, SHOWN);
  const fresh = invoices.filter((i) => !i.seen).length;
  const nameOf = (i: SupplierInvoice) => suppliers.find((s) => s.id === i.supplierId)?.name || i.supplierName || i.fromEmail || 'Supplier';
  const connectedProvider = emails[0]?.provider as Provider | undefined;

  async function allow(provider: Provider) {
    setError(null);
    setError(await allowInvoiceFinding(provider));
  }

  return (
    <Panel style={styles.panel}>
      <View style={styles.head}>
        <Icon name={OwnerIcons.receipt} color={C.accent} size={18} />
        <Text style={styles.title}>Invoices</Text>
        {fresh > 0 && (
          <View style={styles.badge} accessibilityLabel={`${fresh} new`}>
            <Text style={styles.badgeText}>{fresh} new</Text>
          </View>
        )}
        <View style={styles.flex} />
        <Pressable
          onPress={() => checkEmailForInvoices({ force: true })}
          disabled={check.status === 'checking'}
          accessibilityRole="button"
          accessibilityLabel="Check email for invoices"
          hitSlop={6}
          style={({ pressed }) => [styles.checkButton, pressed && styles.pressed]}>
          {check.status === 'checking' ? <ActivityIndicator size="small" color={C.accent} /> : <Text style={styles.link}>Check email</Text>}
        </Pressable>
      </View>
      <Text style={styles.muted}>Invoices your suppliers email you. NexGain only reads them: you always choose when to pay.</Text>

      {check.status === 'not_connected' && (
        <View style={styles.setup}>
          <Text style={styles.setupText}>Connect the email your suppliers send invoices to, and NexGain will find them for you.</Text>
          <View style={styles.row}>
            <View style={styles.flex}>
              <Button fill label="Connect Gmail" variant="secondary" onPress={() => allow('google')} />
            </View>
            <View style={styles.flex}>
              <Button fill label="Connect Outlook" variant="secondary" onPress={() => allow('microsoft')} />
            </View>
          </View>
        </View>
      )}
      {check.status === 'needs_permission' && (
        <View style={styles.setup}>
          <Text style={styles.setupText}>
            {check.email ?? 'Your email'} is connected for sending, but NexGain isn’t allowed to look for invoices yet. Tap below and tick the box that lets NexGain read your email.
          </Text>
          <Button label="Allow finding invoices" onPress={() => allow(connectedProvider ?? 'google')} />
        </View>
      )}
      {check.status === 'no_suppliers' && (
        <View style={styles.setup}>
          <Text style={styles.setupText}>Add your suppliers with their email addresses, so NexGain knows which emails are invoices from them.</Text>
          <Button label="Open Suppliers" variant="secondary" onPress={() => router.push('/retail/suppliers' as Href)} />
        </View>
      )}
      {check.status === 'error' && <Text style={styles.error}>{check.message}</Text>}
      {error && <Text style={styles.error}>{error}</Text>}

      {invoices.length === 0 ? (
        check.status === 'ok' || check.status === 'idle' || check.status === 'checking' ? (
          <Text style={styles.empty}>{check.status === 'checking' ? 'Checking your email…' : 'No supplier invoices yet. They’ll show here when your suppliers email them.'}</Text>
        ) : null
      ) : (
        shown.map((inv, i) => {
          const state = invoiceState(inv);
          return (
            <Pressable
              key={inv.id}
              onPress={() => router.push({ pathname: '/retail/supplier-invoice/[id]', params: { id: inv.id } } as Href)}
              accessibilityRole="button"
              accessibilityLabel={`${nameOf(inv)} invoice ${inv.invoiceNumber}, ${inv.amount !== null ? formatMoney(inv.amount) : ''}, ${INVOICE_STATE_LABELS[state]}${inv.seen ? '' : ', new'}`}
              style={({ pressed }) => [styles.invoice, i > 0 && styles.divider, pressed && styles.pressed]}>
              {!inv.seen && <View style={styles.newDot} />}
              <View style={styles.flex}>
                <Text style={styles.supplier} numberOfLines={1}>
                  {nameOf(inv)}
                </Text>
                <Text style={styles.muted} numberOfLines={1}>
                  {[inv.invoiceNumber ? `#${inv.invoiceNumber}` : 'Invoice', dueText(inv)].join(' · ')}
                </Text>
              </View>
              <View style={styles.right}>
                <Text style={styles.amount}>{inv.amount !== null ? formatMoney(inv.amount) : '—'}</Text>
                <Pill label={INVOICE_STATE_LABELS[state]} tone={STATE_TONE[state]} />
              </View>
            </Pressable>
          );
        })
      )}
      {sorted.length > SHOWN && (
        <Pressable onPress={() => setShowAll((v) => !v)} accessibilityRole="button" hitSlop={6} style={styles.more}>
          <Text style={styles.link}>{showAll ? 'Show fewer' : `Show all (${sorted.length})`}</Text>
        </Pressable>
      )}
    </Panel>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.7 },
  panel: { gap: Spacing.two },
  head: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  title: { color: C.text, fontSize: 17, fontWeight: '700' },
  badge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: C.danger },
  badgeText: { color: '#fff', fontSize: 12, fontWeight: '800' },
  checkButton: { minHeight: 32, minWidth: 80, alignItems: 'flex-end', justifyContent: 'center' },
  link: { color: C.accent, fontSize: 14, fontWeight: '700' },
  muted: { color: C.textSecondary, fontSize: 13, lineHeight: 18 },
  empty: { color: C.textSecondary, fontSize: 14, paddingVertical: Spacing.two },
  error: { color: C.danger, fontSize: 14, fontWeight: '600' },
  setup: { gap: Spacing.two, padding: Spacing.three - 4, borderRadius: Radius.medium, backgroundColor: C.accentSoft },
  setupText: { color: C.text, fontSize: 14, lineHeight: 20 },
  row: { flexDirection: 'row', gap: Spacing.two },
  invoice: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two + 2 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  newDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: C.danger },
  supplier: { color: C.text, fontSize: 15, fontWeight: '700' },
  right: { alignItems: 'flex-end', gap: 4 },
  amount: { color: C.text, fontSize: 15, fontWeight: '800', fontVariant: ['tabular-nums'] },
  more: { alignItems: 'center', paddingVertical: Spacing.one },
});
