// NexGain Real Estate ABN contractors: fill an invoice from settled sales.
// Shown inside the shared contractor invoice editor's "Add…" sheet (only for
// real estate businesses). Lists the agent's payable commission (the sale has
// settled, not invoiced yet); ticking some and tapping "Add to invoice" adds a
// line each ("Commission – 12 Smith St (40% of $24,640.00 fee)") and marks them
// as invoiced so they aren't billed twice (the owner can undo that).
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/employee/ui';
import { EmployeeColors as C } from '@/constants/employee-theme';
import { Radius, Spacing } from '@/constants/theme';
import { formatMoney } from '@/data/payroll';

import { commissionLabel } from '../data/agent-pay';
import { markMyCommissionInvoiced, useRealEstate, type Commission } from '../data/realestate';
import { useMyAgent } from '../screens/listing-edit-screen';

export type CommissionLine = { description: string; quantity: number; rate: number };

export function commissionInvoiceLine(c: Commission, address: string): CommissionLine {
  const what = commissionLabel(c, () => address);
  const detail = c.kind === 'sale' ? (c.agentRole === 'selling' ? ' (selling agent share)' : ` (${c.splitPercent}% of ${formatMoney(c.feeAmount)} fee)`) : '';
  return { description: `${what}${detail}`, quantity: 1, rate: c.agentAmount };
}

export function CommissionInvoiceLines({ onAdd }: { onAdd: (lines: CommissionLine[]) => void }) {
  const re = useRealEstate();
  const me = useMyAgent();
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const payable = me ? re.commissions.filter((c) => c.agentId === me.id && c.status === 'ready') : [];
  const pending = me ? re.commissions.filter((c) => c.agentId === me.id && c.status === 'pending') : [];
  const address = (c: Commission) => (c.listingId ? re.listings.find((l) => l.id === c.listingId)?.address : re.rentals.find((r) => r.id === c.rentalId)?.address) || 'Sale';
  const chosen = payable.filter((c) => picked.includes(c.id));

  async function add() {
    setBusy(true);
    setError(null);
    const e = await markMyCommissionInvoiced(chosen.map((c) => c.id));
    setBusy(false);
    if (e) return setError(e);
    onAdd(chosen.map((c) => commissionInvoiceLine(c, address(c))));
  }

  return (
    <View style={styles.wrap}>
      {payable.length === 0 ? (
        <Text style={styles.muted}>
          No payable commission right now.{pending.length ? ` ${pending.length} sale${pending.length === 1 ? ' is' : 's are'} waiting for settlement: commission is payable on settlement.` : ''}
        </Text>
      ) : (
        payable.map((c) => {
          const on = picked.includes(c.id);
          return (
            <Pressable
              key={c.id}
              onPress={() => setPicked((x) => (on ? x.filter((y) => y !== c.id) : [...x, c.id]))}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              style={[styles.row, on && styles.rowOn]}>
              <View style={[styles.box, on && styles.boxOn]}>{on ? <Icon name={{ ios: 'checkmark', android: 'check', web: 'check' }} color={C.onPrimary} size={12} /> : null}</View>
              <Text style={styles.title}>{commissionLabel(c, address)}</Text>
              <Text style={styles.amount}>{formatMoney(c.agentAmount)}</Text>
            </Pressable>
          );
        })
      )}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Pressable
        onPress={add}
        disabled={chosen.length === 0 || busy}
        accessibilityRole="button"
        style={({ pressed }) => [styles.button, (chosen.length === 0 || busy) && styles.disabled, pressed && styles.pressed]}>
        <Text style={styles.buttonText}>{busy ? 'Adding…' : chosen.length ? `Add ${chosen.length} to invoice` : 'Add to invoice'}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.two },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, padding: Spacing.three - 4, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border },
  rowOn: { borderColor: C.primary, backgroundColor: C.primarySoft },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: C.inputBorder, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: C.primary, borderColor: C.primary },
  title: { flex: 1, color: C.text, fontSize: 14, fontWeight: '600' },
  amount: { color: C.text, fontSize: 14, fontWeight: '800' },
  error: { color: C.danger, fontSize: 14 },
  button: { minHeight: 48, borderRadius: Radius.medium, backgroundColor: C.primary, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: C.onPrimary, fontSize: 16, fontWeight: '700' },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.7 },
});
