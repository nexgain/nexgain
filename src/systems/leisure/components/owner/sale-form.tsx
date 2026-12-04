// NexGain Entertainment & Leisure: the form for Record sale and End of day.
// One amount box per sales type (Lane hire, Shoe hire...), then the number of
// guests and how it was paid (card, cash or both). Amounts include GST.
import { useState } from 'react';
import { type Href } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { FormField, TextField } from '@/components/owner/form';
import { Segmented } from '@/components/owner/invoices-ui';
import { Button, Card, EmptyState } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';
import type { SalePayment } from '@/systems/hospitality/data/menu';
import { LeisureIcons } from '@/systems/leisure/components/owner/leisure-ui';
import type { TypeAmount } from '@/systems/leisure/data/sales';
import { useSalesTypeNames } from '@/systems/leisure/data/use-numbers';

const PAYMENTS: { value: SalePayment; label: string }[] = [
  { value: 'card', label: 'Card' },
  { value: 'cash', label: 'Cash' },
  { value: 'mixed', label: 'Both' },
];

export const parseAmount = (text: string) => {
  const t = text.replace(/[$,\s]/g, '');
  return t === '' ? 0 : Number(t);
};

export type SaleFormValues = { amounts: TypeAmount[]; guests: number | null; payment: SalePayment; note: string };

/**
 * The amounts per sales type, guests, card / cash and a note. `onSave` gets
 * what was typed and throws with a plain message if it can't be saved; the
 * form is cleared after a successful save.
 */
export function SaleForm({
  saveLabel,
  defaultPayment,
  notePlaceholder,
  disabled,
  onSave,
}: {
  saveLabel: string;
  defaultPayment: SalePayment;
  notePlaceholder: string;
  disabled?: boolean;
  onSave: (values: SaleFormValues) => Promise<string>;
}) {
  const types = useSalesTypeNames();
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [guests, setGuests] = useState('');
  const [payment, setPayment] = useState<SalePayment>(defaultPayment);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const values = types.map((type) => ({ type, amount: parseAmount(amounts[type] ?? '') }));
  const bad = values.find((v) => !Number.isFinite(v.amount) || v.amount < 0);
  const total = values.reduce((s, v) => s + (Number.isFinite(v.amount) && v.amount > 0 ? v.amount : 0), 0);
  const guestCount = guests.trim() === '' ? null : Number(guests);
  const badGuests = guestCount !== null && (!Number.isInteger(guestCount) || guestCount < 0);

  async function save() {
    setError(null);
    setSaved(null);
    if (bad) return setError(`Check the amount for ${bad.type}.`);
    if (badGuests) return setError('Guests must be a whole number.');
    setBusy(true);
    try {
      const message = await onSave({ amounts: values, guests: guestCount, payment, note });
      setAmounts({});
      setGuests('');
      setNote('');
      setSaved(message);
    } catch (e) {
      setError(`Not saved: ${e instanceof Error ? e.message : 'please try again.'}`);
    } finally {
      setBusy(false);
    }
  }

  if (types.length === 0) {
    return (
      <Card>
        <EmptyState icon={LeisureIcons.types} message="You don’t have any sales types yet. Add them first (e.g. Entry tickets, Food & drinks, Parties)." />
        <Button label="Add sales types" onPress={() => router.push('/leisure/sales-types' as Href)} />
      </Card>
    );
  }

  return (
    <>
      {saved && (
        <View style={styles.success} accessibilityRole="alert">
          <Text style={styles.successText}>{saved}</Text>
        </View>
      )}
      <Card title="Amount by sales type" icon={LeisureIcons.types}>
        <Text style={styles.muted}>Type the amount for each one (including GST). Leave the rest empty.</Text>
        {types.map((type) => (
          <View key={type} style={styles.typeRow}>
            <Text style={[styles.typeName, styles.flex]} numberOfLines={2}>
              {type}
            </Text>
            <View style={styles.amountBox}>
              <TextField
                value={amounts[type] ?? ''}
                onChangeText={(t) => setAmounts((all) => ({ ...all, [type]: t.replace(/[^0-9.,$]/g, '') }))}
                placeholder="$0.00"
                keyboardType="decimal-pad"
                accessibilityLabel={`${type} amount`}
              />
            </View>
          </View>
        ))}
        <Pressable onPress={() => router.push('/leisure/sales-types' as Href)} accessibilityRole="button" hitSlop={8}>
          <Text style={styles.link}>Change sales types</Text>
        </Pressable>
      </Card>

      <Card>
        <FormField label="Guests (optional)">
          <TextField value={guests} onChangeText={(t) => setGuests(t.replace(/\D/g, ''))} placeholder="e.g. 12" keyboardType="number-pad" accessibilityLabel="Number of guests" />
        </FormField>
        <FormField label="How was it paid?">
          <Segmented options={PAYMENTS} value={payment} onChange={setPayment} />
        </FormField>
        <FormField label="Note (optional)">
          <TextField value={note} onChangeText={setNote} placeholder={notePlaceholder} maxLength={500} accessibilityLabel="Note" />
        </FormField>
        <View style={styles.totalRow}>
          <Text style={styles.label}>Total</Text>
          <Text style={styles.total}>{formatMoney(total)}</Text>
        </View>
        {error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        )}
        <Button label={busy ? 'Saving…' : saveLabel} onPress={save} disabled={busy || disabled || total <= 0} />
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  muted: { color: C.textSecondary, fontSize: 13, lineHeight: 18 },
  link: { color: C.accent, fontSize: 14, fontWeight: '700' },
  typeRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4 },
  typeName: { color: C.text, fontSize: 16, fontWeight: '600' },
  amountBox: { width: 130 },
  totalRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { color: C.textSecondary, fontSize: 14, fontWeight: '600' },
  total: { color: C.text, fontSize: 24, fontWeight: '700', fontVariant: ['tabular-nums'] },
  error: { color: C.danger, fontSize: 13, fontWeight: '600' },
  success: { padding: Spacing.three, borderRadius: 12, backgroundColor: C.successSoft, borderWidth: 1, borderColor: C.successBorder },
  successText: { color: C.success, fontSize: 14, fontWeight: '600' },
});
