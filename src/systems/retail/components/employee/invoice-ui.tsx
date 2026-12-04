import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { EmployeeColors as C } from '@/constants/employee-theme';
import { Spacing } from '@/constants/theme';
import { INVOICE_STATUS_LABEL, loadContractorInvoices, type InvoiceStatus } from '@/data/contractor-invoices';
import { paymentStatus } from '@/data/contractors';

const STATUS_COLORS: Record<InvoiceStatus, { text: string; background: string }> = {
  draft: { text: C.neutral, background: C.neutralSoft },
  sent: { text: C.primary, background: C.primarySoft },
  approved: { text: C.warning, background: C.warningSoft },
  declined: { text: C.danger, background: C.dangerSoft },
  paid: { text: C.success, background: C.successSoft },
};

/**
 * Draft, Declined or Paid; a sent or approved invoice also says whether it's
 * still unpaid or now overdue (past its due date), e.g. "Sent · Unpaid" or "Overdue".
 */
export function InvoiceStatusPill({ status, dueDate = null }: { status: InvoiceStatus; dueDate?: string | null }) {
  const payment = paymentStatus({ status, dueDate });
  const overdue = payment === 'overdue';
  const colors = overdue ? { text: C.danger, background: C.dangerSoft } : STATUS_COLORS[status];
  const label = overdue ? 'Overdue' : payment === 'unpaid' ? `${INVOICE_STATUS_LABEL[status]} · Unpaid` : INVOICE_STATUS_LABEL[status];
  return (
    <View style={[styles.pill, { backgroundColor: colors.background }]}>
      <Text style={[styles.pillText, { color: colors.text }]}>{label}</Text>
    </View>
  );
}

/** Loads the contractor's invoices when a screen opens, with loading and error states. */
export function useInvoicesLoader() {
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const reload = useCallback(() => {
    setState('loading');
    loadContractorInvoices()
      .then(() => setState('ready'))
      .catch(() => setState('error'));
  }, []);
  useEffect(() => {
    let cancelled = false;
    loadContractorInvoices()
      .then(() => !cancelled && setState('ready'))
      .catch(() => !cancelled && setState('error'));
    return () => {
      cancelled = true;
    };
  }, []);
  return { state, reload };
}

const styles = StyleSheet.create({
  pill: {
    alignSelf: 'flex-start',
    paddingHorizontal: Spacing.two,
    paddingVertical: 2,
    borderRadius: 999,
  },
  pillText: {
    fontSize: 12,
    fontWeight: '700',
  },
});
