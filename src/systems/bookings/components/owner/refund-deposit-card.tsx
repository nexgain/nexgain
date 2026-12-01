import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';

import { SaveNote } from '@/systems/bookings/components/owner/booking-ui';
import { ConfirmDialog } from '@/systems/bookings/components/owner/confirm-dialog';
import { FormField, TextField } from '@/systems/bookings/components/owner/form';
import { Button, Card, OwnerIcons } from '@/systems/bookings/components/owner/ui';
import { Colors as C } from '@/constants/theme';
import { refundBookingDeposit } from '@/data/stripe';
import { formatPrice, loadBookingsData, parseDepositText, refundableDeposit, type Booking } from '@/systems/bookings/data/bookings';

/**
 * Refund some or all of a paid deposit (e.g. after the owner cancels). The money
 * goes back to the customer's card from the business's Stripe account.
 */
export function RefundDepositCard({ booking }: { booking: Booking }) {
  const left = refundableDeposit(booking);
  const [text, setText] = useState<string | null>(null);
  const [asking, setAsking] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  if (left <= 0) return null;

  function check(amount: number | null) {
    setMessage(null);
    let value = amount;
    if (value === null) {
      const typed = parseDepositText(text ?? '', 'fixed');
      if ('error' in typed) return setMessage({ tone: 'error', text: typed.error.replace('deposit', 'refund') });
      value = typed.value;
    }
    if (value > left) return setMessage({ tone: 'error', text: `You can refund up to ${formatPrice(left)}.` });
    setAsking(value);
  }

  async function refund(amount: number) {
    setAsking(null);
    setBusy(true);
    const error = await refundBookingDeposit(booking.id, amount);
    if (!error) await loadBookingsData().catch(() => {});
    setBusy(false);
    setText(null);
    setMessage(error ? { tone: 'error', text: error } : { tone: 'ok', text: `${formatPrice(amount)} refunded to ${booking.customerName}’s card. It can take 5–10 days to show.` });
  }

  return (
    <Card title="Refund Deposit" icon={OwnerIcons.wallet}>
      <Text style={styles.muted}>
        {booking.customerName} paid a {formatPrice(booking.depositAmount)} deposit
        {booking.depositRefunded > 0 ? ` (${formatPrice(booking.depositRefunded)} already refunded)` : ''}. You can refund up to {formatPrice(left)}.
      </Text>
      <Button label={busy ? 'Refunding…' : `Refund all ${formatPrice(left)}`} icon={OwnerIcons.wallet} onPress={() => check(left)} disabled={busy} />
      <FormField label="Or refund part of it">
        <TextField
          value={text ?? ''}
          onChangeText={setText}
          placeholder="e.g. 10 or 12.50"
          keyboardType="decimal-pad"
          returnKeyType="done"
          maxLength={12}
          accessibilityLabel="Amount to refund"
        />
      </FormField>
      <Button label="Refund this amount" variant="secondary" onPress={() => check(null)} disabled={busy || !text} />
      <SaveNote message={message} />
      <ConfirmDialog
        visible={asking !== null}
        message={`Refund ${formatPrice(asking ?? 0)} to ${booking.customerName}’s card? This can’t be undone.`}
        confirmLabel="Refund"
        onConfirm={() => asking !== null && refund(asking)}
        onCancel={() => setAsking(null)}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
});
