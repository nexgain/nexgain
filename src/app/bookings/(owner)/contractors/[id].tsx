import { useEffect, useState } from 'react';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { Avatar, StatusBadge } from '@/systems/bookings/components/owner/employee-ui';
import { ConfirmDialog, ScreenHeader } from '@/systems/bookings/components/owner/invoices-ui';
import { Badge, Button, Card, EmptyState, Icon, OwnerIcons, OwnerScreen } from '@/systems/bookings/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { setInvoiceStatus, useContractorInvoices, type ContractorInvoice } from '@/data/contractor-invoices';
import {
  expiryLabel,
  invoiceTotalsByStatus,
  loadInsurance,
  PAYMENT_STATUS_LABEL,
  paymentStatus,
  useInsurance,
  type PaymentStatus,
} from '@/data/contractors';
import { formatShortDate } from '@/data/employee-roster';
import { employeeFullName, formatAbn, isContractor, useEmployees } from '@/data/employees';
import { formatMoney } from '@/data/payroll';
import { loadQualifications, useQualifications } from '@/data/qualifications';
import { fromDateKey, toDateKey } from '@/data/shifts';

const PAYMENT_TONE: Record<PaymentStatus, 'success' | 'warning' | 'danger'> = { paid: 'success', unpaid: 'warning', overdue: 'danger' };

// A contractor's profile (owner only): contact and business details, licences
// and insurance (with their files), and every invoice they've sent, with totals.
export default function ContractorProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const contractor = useEmployees().find((e) => e.id === id && isContractor(e)) ?? null;
  const licences = useQualifications(contractor?.id);
  const insurance = useInsurance(contractor?.id);
  // The owner only sees invoices once they've been sent (never drafts).
  const invoices = useContractorInvoices()
    .filter((i) => i.employeeId === id && i.status !== 'draft')
    .sort((a, b) => (b.sentAt ?? b.createdAt).localeCompare(a.sentAt ?? a.createdAt));
  const [loadError, setLoadError] = useState(false);
  const [toPay, setToPay] = useState<ContractorInvoice | null>(null);
  const [payError, setPayError] = useState<string | null>(null);

  useEffect(() => {
    if (!contractor?.id) return;
    Promise.all([loadQualifications(contractor.id), loadInsurance(contractor.id)])
      .then(() => setLoadError(false))
      .catch(() => setLoadError(true));
  }, [contractor?.id]);

  if (!contractor) {
    return (
      <OwnerScreen>
        <ScreenHeader title="Contractor" onBack={() => router.navigate('/bookings/contractors' as Href)} />
        <Card>
          <EmptyState icon={OwnerIcons.people} message="This contractor couldn't be found. They may have been removed or are no longer a contractor." />
        </Card>
      </OwnerScreen>
    );
  }

  const name = employeeFullName(contractor);
  const totals = invoiceTotalsByStatus(invoices);
  const openFile = (uri: string | null | undefined) => uri && Linking.openURL(uri);

  async function markPaid(invoice: ContractorInvoice) {
    setPayError(null);
    try {
      // The contractor is notified automatically (see notify_contractor_invoice in the database).
      await setInvoiceStatus(invoice.id, 'paid');
    } catch {
      setPayError(`Couldn't mark ${invoice.number} as paid. Check your internet connection and try again.`);
    }
  }

  return (
    <OwnerScreen>
      <ScreenHeader title={name} onBack={() => router.navigate('/bookings/contractors' as Href)} />

      <Card>
        <View style={styles.header}>
          <Avatar name={name} photoUrl={contractor.photoUrl} size={56} />
          <View style={styles.flex}>
            <Text style={styles.name}>{name}</Text>
            <Text style={styles.muted}>{contractor.businessName || 'No business name'}</Text>
            <View style={styles.badges}>
              <Badge label="Contractor" tone="info" />
              {contractor.status !== 'active' && <StatusBadge status={contractor.status} />}
            </View>
          </View>
        </View>
        <Rows
          rows={[
            ['Phone', contractor.phone || '—'],
            ['Email', contractor.email || '—'],
            ['Business name', contractor.businessName || '—'],
            ['ABN', contractor.abn ? formatAbn(contractor.abn) : '—'],
            ['Registered for GST', contractor.gstRegistered ? 'Yes' : 'No'],
            ['Role', contractor.role || '—'],
          ]}
        />
        <View style={styles.buttons}>
          {contractor.phone ? (
            <Button label="Call" variant="secondary" onPress={() => Linking.openURL(`tel:${contractor.phone.replace(/[^\d+]/g, '')}`)} />
          ) : null}
          {contractor.email ? <Button label="Email" variant="secondary" onPress={() => Linking.openURL(`mailto:${contractor.email}`)} /> : null}
          <Button
            label="Roster & settings"
            variant="secondary"
            onPress={() => router.push({ pathname: '/bookings/employee/[id]', params: { id: contractor.id } })}
          />
        </View>
      </Card>

      <Card title="Invoice totals" icon={OwnerIcons.money}>
        <Rows
          rows={[
            ['Total paid', formatMoney(totals.paid)],
            ['Total outstanding', formatMoney(totals.outstanding)],
            ...(totals.overdue > 0 ? ([['Of which overdue', formatMoney(totals.overdue)]] as [string, string][]) : []),
          ]}
        />
      </Card>

      {loadError && <Text style={styles.error}>Couldn&apos;t load licences and insurance. Check your internet connection.</Text>}

      <Card title="Licences" icon={{ ios: 'rosette', android: 'workspace_premium', web: 'workspace_premium' }}>
        {licences === null ? (
          loadError ? null : <ActivityIndicator color={C.accent} />
        ) : licences.length === 0 ? (
          <Text style={styles.muted}>No licences added yet. {name.split(' ')[0]} can add them from their Profile.</Text>
        ) : (
          licences.map((q, i) => (
            <CoverRow
              key={q.id}
              first={i === 0}
              title={q.name}
              details={[q.licenceNumber && `No. ${q.licenceNumber}`, q.expiryDate ? `Expires ${formatShortDate(q.expiryDate)}` : 'No expiry date']}
              expiryDate={q.expiryDate ? toDateKey(q.expiryDate) : null}
              fileName={q.document?.name}
              onOpenFile={q.document?.uri ? () => openFile(q.document?.uri) : undefined}
            />
          ))
        )}
      </Card>

      <Card title="Insurance" icon={{ ios: 'checkmark.shield.fill', android: 'verified_user', web: 'verified_user' }}>
        {insurance === null ? (
          loadError ? null : <ActivityIndicator color={C.accent} />
        ) : insurance.length === 0 ? (
          <Text style={styles.muted}>No insurance added yet. {name.split(' ')[0]} can add it from their Profile.</Text>
        ) : (
          insurance.map((ins, i) => (
            <CoverRow
              key={ins.id}
              first={i === 0}
              title={`${ins.kind} insurance`}
              details={[ins.provider, ins.policyNumber && `Policy ${ins.policyNumber}`, ins.expiryDate ? `Expires ${formatShortDate(fromDateKey(ins.expiryDate))}` : 'No expiry date']}
              expiryDate={ins.expiryDate}
              fileName={ins.document?.name}
              onOpenFile={ins.document?.uri ? () => openFile(ins.document?.uri) : undefined}
            />
          ))
        )}
      </Card>

      <Card title={`Invoices (${invoices.length})`} icon={OwnerIcons.receipt}>
        {payError ? <Text style={styles.error}>{payError}</Text> : null}
        {invoices.length === 0 ? (
          <Text style={styles.muted}>No invoices yet. Invoices {name.split(' ')[0]} sends you from their Invoices tab show up here.</Text>
        ) : (
          invoices.map((inv, i) => {
            const status = paymentStatus(inv);
            return (
              <View key={inv.id} style={[styles.invoiceRow, i > 0 && styles.divider]}>
                <Pressable
                  onPress={() => router.push({ pathname: '/bookings/team-invoice/[id]', params: { id: inv.id } })}
                  accessibilityRole="button"
                  accessibilityLabel={`Invoice ${inv.number}, ${formatMoney(inv.total)}, ${status ? PAYMENT_STATUS_LABEL[status] : 'declined'}`}
                  style={({ pressed }) => [styles.invoiceMain, pressed && styles.pressed]}>
                  <View style={styles.flex}>
                    <Text style={styles.rowTitle}>{inv.number}</Text>
                    <Text style={styles.muted}>
                      {formatShortDate(fromDateKey(inv.invoiceDate))}
                      {inv.dueDate ? ` · due ${formatShortDate(fromDateKey(inv.dueDate), false)}` : ''}
                      {inv.paidAt ? ` · paid ${formatShortDate(new Date(inv.paidAt), false)}` : ''}
                    </Text>
                    {status ? <Badge label={PAYMENT_STATUS_LABEL[status]} tone={PAYMENT_TONE[status]} /> : <Badge label="Declined" tone="neutral" />}
                  </View>
                  <Text style={styles.amount}>{formatMoney(inv.total)}</Text>
                  <Icon name={OwnerIcons.chevron} color={C.textSecondary} size={14} />
                </Pressable>
                {status === 'unpaid' || status === 'overdue' ? (
                  <Pressable onPress={() => setToPay(inv)} accessibilityRole="button" hitSlop={6} style={({ pressed }) => pressed && styles.pressed}>
                    <Text style={styles.link}>Mark as paid</Text>
                  </Pressable>
                ) : null}
              </View>
            );
          })
        )}
      </Card>

      <ConfirmDialog
        visible={!!toPay}
        title={toPay ? `Mark ${toPay.number} (${formatMoney(toPay.total)}) as paid? Today's date is saved as the paid date, and ${name.split(' ')[0]} is notified.` : ''}
        confirmLabel="Mark as Paid"
        cancelLabel="Not yet"
        onConfirm={() => {
          const inv = toPay;
          setToPay(null);
          if (inv) markPaid(inv);
        }}
        onCancel={() => setToPay(null)}
      />
    </OwnerScreen>
  );
}

function CoverRow({
  title,
  details,
  expiryDate,
  fileName,
  onOpenFile,
  first,
}: {
  title: string;
  details: (string | false | null | undefined)[];
  expiryDate: string | null;
  fileName?: string;
  onOpenFile?: () => void;
  first: boolean;
}) {
  const warning = expiryLabel(expiryDate);
  return (
    <View style={[styles.coverRow, !first && styles.divider]}>
      <View style={styles.nameLine}>
        <Text style={styles.rowTitle}>{title}</Text>
        {warning ? <Badge label={warning.label} tone={warning.tone === 'expired' ? 'danger' : 'warning'} /> : expiryDate ? <Badge label="Current" tone="success" /> : null}
      </View>
      <Text style={styles.muted}>{details.filter(Boolean).join(' · ')}</Text>
      {onOpenFile ? (
        <Pressable onPress={onOpenFile} accessibilityRole="link" hitSlop={6}>
          <Text style={styles.link}>View file{fileName ? `: ${fileName}` : ''}</Text>
        </Pressable>
      ) : (
        <Text style={styles.muted}>No file uploaded</Text>
      )}
    </View>
  );
}

function Rows({ rows }: { rows: [string, string][] }) {
  return (
    <View>
      {rows.map(([label, value], i) => (
        <View key={label} style={[styles.detailRow, i > 0 && styles.divider]}>
          <Text style={styles.label}>{label}</Text>
          <Text style={styles.value}>{value}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
    gap: 4,
  },
  pressed: {
    opacity: 0.7,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three - 4,
  },
  badges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.one,
  },
  name: {
    color: C.text,
    fontSize: 18,
    fontWeight: '700',
  },
  muted: {
    color: C.textSecondary,
    fontSize: 13,
  },
  error: {
    color: C.danger,
    fontSize: 14,
  },
  link: {
    color: C.accent,
    fontSize: 14,
    fontWeight: '600',
  },
  buttons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: Spacing.three,
    paddingVertical: Spacing.two,
  },
  divider: {
    borderTopWidth: 1,
    borderTopColor: C.border,
  },
  label: {
    color: C.textSecondary,
    fontSize: 14,
  },
  value: {
    flexShrink: 1,
    color: C.text,
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'right',
  },
  coverRow: {
    gap: 4,
    paddingVertical: Spacing.two + 2,
  },
  nameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  rowTitle: {
    color: C.text,
    fontSize: 15,
    fontWeight: '700',
  },
  invoiceRow: {
    gap: Spacing.one,
    paddingVertical: Spacing.two + 2,
  },
  invoiceMain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three - 4,
  },
  amount: {
    color: C.text,
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
});
