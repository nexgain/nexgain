// NexGain Bookings ONLY: Bookings Settings > Commission.
//   Default commission split: the worker's % and the shop's % (adding up to 100).
//   Who collects the client payments? The shop (it pays the worker their share)
//   or the worker (they pay the shop its share).
// Each commission worker can have their own split on their commission page.
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { FormField, TextField } from '@/systems/bookings/components/owner/form';
import { Button, Card, OwnerIcons } from '@/systems/bookings/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { updateBookingSettings, useBookingSettings } from '@/systems/bookings/data/bookings';

const round2 = (n: number) => Math.round(n * 100) / 100;

export function CommissionSettingsCard() {
  const settings = useBookingSettings();
  if (!settings) return null;
  return <Form key={`${settings.defaultCommissionPercent}-${settings.paymentCollector}`} />;
}

function Form() {
  const settings = useBookingSettings()!;
  const saved = settings.defaultCommissionPercent;
  const [worker, setWorker] = useState(saved == null ? '' : String(saved));
  const [shop, setShop] = useState(saved == null ? '' : String(round2(100 - saved)));
  const [collector, setCollector] = useState(settings.paymentCollector);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  // Typing one fills in the other, so they always add up to 100.
  const typeWorker = (t: string) => {
    setWorker(t);
    const n = Number(t.replace(/[%\s]/g, ''));
    setShop(t.trim() === '' || !Number.isFinite(n) ? '' : String(round2(100 - n)));
  };
  const typeShop = (t: string) => {
    setShop(t);
    const n = Number(t.replace(/[%\s]/g, ''));
    setWorker(t.trim() === '' || !Number.isFinite(n) ? '' : String(round2(100 - n)));
  };

  async function save() {
    setMessage(null);
    const w = Number(worker.replace(/[%\s]/g, ''));
    const s = Number(shop.replace(/[%\s]/g, ''));
    if (worker.trim() === '' || !Number.isFinite(w) || !Number.isFinite(s) || w < 0 || s < 0) return setMessage({ text: 'Enter the worker’s % and the shop’s % (e.g. 70 and 30).', error: true });
    if (round2(w + s) !== 100) return setMessage({ text: `The two must add up to 100% (they add up to ${round2(w + s)}%).`, error: true });
    setBusy(true);
    const e = await updateBookingSettings({ defaultCommissionPercent: round2(w), paymentCollector: collector });
    setBusy(false);
    setMessage(e ? { text: e, error: true } : { text: 'Saved. New completed bookings use this split (workers with their own split keep theirs).' });
  }

  return (
    <Card title="Commission" icon={OwnerIcons.percent}>
      <Text style={styles.label}>Default commission split</Text>
      <View style={styles.pair}>
        <FormField label="Worker %" style={styles.flex}>
          <TextField value={worker} onChangeText={typeWorker} keyboardType="decimal-pad" placeholder="e.g. 70" accessibilityLabel="Default worker percent" />
        </FormField>
        <FormField label="Shop %" style={styles.flex}>
          <TextField value={shop} onChangeText={typeShop} keyboardType="decimal-pad" placeholder="e.g. 30" accessibilityLabel="Default shop percent" />
        </FormField>
      </View>
      <Text style={styles.muted}>Used for every commission worker unless you give them their own split on their commission page. The two must add up to 100%.</Text>

      <Text style={styles.label}>Who collects the client payments?</Text>
      <Choice selected={collector === 'shop'} title="The shop" detail="Clients pay the shop, and the shop pays the worker their share." onPress={() => setCollector('shop')} />
      <Choice selected={collector === 'worker'} title="The worker" detail="Clients pay the worker, and the worker pays the shop its share." onPress={() => setCollector('worker')} />

      {message ? <Text style={[styles.message, message.error && styles.error]}>{message.text}</Text> : null}
      <Button label={busy ? 'Saving…' : 'Save'} onPress={save} disabled={busy} />
    </Card>
  );
}

function Choice({ selected, title, detail, onPress }: { selected: boolean; title: string; detail: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="radio" accessibilityState={{ selected }} style={[styles.choice, selected && styles.choiceOn]}>
      <View style={[styles.radio, selected && styles.radioOn]}>{selected ? <View style={styles.dot} /> : null}</View>
      <View style={styles.flex}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.muted}>{detail}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pair: { flexDirection: 'row', gap: Spacing.two },
  label: { color: C.text, fontSize: 15, fontWeight: '700', marginTop: Spacing.one },
  title: { color: C.text, fontSize: 15, fontWeight: '600' },
  muted: { color: C.textSecondary, fontSize: 13, lineHeight: 18 },
  message: { color: C.success, fontSize: 14 },
  error: { color: C.danger },
  choice: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4, padding: Spacing.three - 4, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface },
  choiceOn: { borderColor: C.accent, backgroundColor: C.accentSoft },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: C.inputBorder, alignItems: 'center', justifyContent: 'center' },
  radioOn: { borderColor: C.accent },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: C.accent },
});
