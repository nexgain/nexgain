import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { SaveNote } from '@/systems/bookings/components/owner/booking-ui';
import { Button, Card, OwnerIcons } from '@/systems/bookings/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { connectStripe, refreshStripeStatus, stripeLabel, useStripeStatus } from '@/data/stripe';

/**
 * "Connect Stripe to take deposits": the owner connects their own Stripe
 * account (Stripe's own sign-up pages open in the app). Always shows where
 * they're at: not connected, finish setting up, Stripe checking, or connected ✓.
 */
export function StripeConnectCard() {
  const status = useStripeStatus();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  // Get the latest each time the screen opens.
  useFocusEffect(
    useCallback(() => {
      refreshStripeStatus().catch(() => {});
    }, []),
  );

  async function connect() {
    setBusy(true);
    setMessage(null);
    const r = await connectStripe();
    setBusy(false);
    if (!r.ok) return setMessage({ tone: 'error', text: r.message });
    if (r.status.chargesEnabled) setMessage({ tone: 'ok', text: 'Stripe is connected. You can now take deposits.' });
    else if (r.status.detailsSubmitted) setMessage({ tone: 'ok', text: 'Thanks! Stripe is checking your details. This is usually quick; check back soon.' });
    else if (r.status.connected) setMessage({ tone: 'error', text: 'Stripe isn’t finished yet. Tap “Finish setting up Stripe” to carry on where you left off.' });
  }

  const ready = !!status?.chargesEnabled;
  const label = stripeLabel(status);
  const hint = ready
    ? 'Customers pay deposits by card on your booking page. The money goes into your own Stripe account, and Stripe’s fees are taken from it.'
    : status?.connected
      ? status.detailsSubmitted
        ? 'You’ve sent your details. Stripe is checking them; deposits can be switched on once it says yes.'
        : 'Stripe still needs a few details (like your ABN and bank account) before you can take deposits.'
      : 'Connect your own Stripe account so customers can pay a deposit when they book. Stripe asks for your business details and bank account. It’s free to set up; Stripe charges a small fee per payment.';

  return (
    <Card title="Card Payments (Stripe)" icon={OwnerIcons.card}>
      <View style={[styles.status, ready ? styles.ok : styles.todo]}>
        <Text style={[styles.statusText, ready ? styles.okText : styles.todoText]}>{label}</Text>
      </View>
      <Text style={styles.muted}>{hint}</Text>
      {!ready && (
        <Button
          label={busy ? 'Opening Stripe…' : status?.connected ? 'Finish setting up Stripe' : 'Connect Stripe to take deposits'}
          icon={OwnerIcons.link}
          onPress={connect}
          disabled={busy}
        />
      )}
      {ready && <Text style={styles.muted}>See your payments, refunds and payouts any time at dashboard.stripe.com.</Text>}
      <SaveNote message={message} />
    </Card>
  );
}

const styles = StyleSheet.create({
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  status: { alignSelf: 'flex-start', paddingVertical: Spacing.one, paddingHorizontal: Spacing.three, borderRadius: Radius.medium, borderWidth: 1 },
  ok: { backgroundColor: C.successSoft, borderColor: C.success },
  todo: { backgroundColor: C.warningSoft, borderColor: C.warningBorder },
  statusText: { fontSize: 16, fontWeight: '700' },
  okText: { color: C.success },
  todoText: { color: C.warning },
});
