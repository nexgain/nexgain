// NexGain Bookings ONLY: on a completed booking for a commission or chair
// renter worker, shows the saved split (worker share / shop share) and a tip
// box. Tips go 100% to the worker. Used on the owner's booking page and on the
// worker's appointments. Shows nothing for wages staff.
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { formatPrice, type Booking } from '@/systems/bookings/data/bookings';
import { setBookingTip } from '@/systems/bookings/data/commission';

export function TipAndSplit({ booking: b, asStaff }: { booking: Booking; asStaff: boolean }) {
  const [tip, setTip] = useState(b.tip ? String(b.tip) : '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  if (b.status !== 'completed' || b.workerShare == null) return null;
  const paidOut = !!b.commissionPayoutId;
  const renter = b.commissionPercent === 100 && (b.shopShare ?? 0) === 0;

  async function save() {
    const value = tip.trim() === '' ? 0 : Number(tip.replace(/[$,\s]/g, ''));
    if (!Number.isFinite(value) || value < 0) return setMessage({ text: 'Check the tip amount.', error: true });
    setBusy(true);
    const e = await setBookingTip(b.id, value, asStaff);
    setBusy(false);
    setMessage(e ? { text: e, error: true } : { text: 'Tip saved.' });
  }

  return (
    <View style={styles.box}>
      <Text style={styles.line}>
        {renter
          ? `${asStaff ? 'You keep' : 'They keep'} ${formatPrice(b.workerShare)} (chair renter)`
          : `${asStaff ? 'Your share' : 'Worker’s share'} ${formatPrice(b.workerShare)} (${b.commissionPercent}%) · Shop ${formatPrice(b.shopShare ?? 0)}`}
      </Text>
      {paidOut ? (
        <Text style={styles.muted}>Tip {formatPrice(b.tip ?? 0)} · paid out</Text>
      ) : (
        <View style={styles.row}>
          <Text style={styles.muted}>Tip $</Text>
          <TextInput
            value={tip}
            onChangeText={setTip}
            placeholder="0"
            keyboardType="decimal-pad"
            accessibilityLabel="Tip amount"
            style={styles.input}
            placeholderTextColor={C.textMuted}
          />
          <Pressable onPress={save} disabled={busy} accessibilityRole="button" style={({ pressed }) => [styles.save, pressed && styles.pressed]}>
            <Text style={styles.saveText}>{busy ? 'Saving…' : 'Save tip'}</Text>
          </Pressable>
        </View>
      )}
      {message ? <Text style={[styles.muted, message.error ? styles.error : styles.ok]}>{message.text}</Text> : null}
      <Text style={styles.small}>Tips go 100% to {asStaff ? 'you' : 'the worker'}.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.one + 2, padding: Spacing.two + 4, borderRadius: Radius.medium, backgroundColor: C.accentSoft },
  line: { color: C.text, fontSize: 14, fontWeight: '600' },
  muted: { color: C.textSecondary, fontSize: 14 },
  small: { color: C.textSecondary, fontSize: 12 },
  ok: { color: C.success },
  error: { color: C.danger },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  input: { flex: 1, minHeight: 40, borderWidth: 1, borderColor: C.inputBorder, borderRadius: Radius.small, paddingHorizontal: Spacing.two, backgroundColor: C.surface, color: C.text, fontSize: 15 },
  save: { minHeight: 40, paddingHorizontal: Spacing.three - 4, borderRadius: Radius.small, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  saveText: { color: C.onAccent, fontSize: 14, fontWeight: '700' },
  pressed: { opacity: 0.7 },
});
