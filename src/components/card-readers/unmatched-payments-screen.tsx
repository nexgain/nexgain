// Card readers & tills › Unmatched payments: card payments that couldn't be
// matched to the till sale they paid for (another till, e.g. FPOS or
// Lightspeed). Two sales that could both fit are never linked automatically:
// the owner taps the right one, or says it's a sale of its own.
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { Badge, Button, Card, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { linkPayment, loadUnmatchedPayments, providerInfo, type Unmatched } from '@/data/card-readers';
import { formatMoney } from '@/data/payroll';

const when = (iso: string) => new Date(iso).toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const sourceName = (s: string) => (s === 'nexgain' ? 'NexGain till' : s === 'fpos' ? 'FPOS' : s === 'lightspeed' ? 'Lightspeed' : (providerInfo(s)?.name ?? s[0].toUpperCase() + s.slice(1)));

export function UnmatchedPaymentsScreen() {
  const [list, setList] = useState<Unmatched[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const reload = useCallback(() => {
    loadUnmatchedPayments().then(setList);
  }, []);
  useFocusEffect(reload);
  const link = async (id: string, till: string | null) => {
    const e = await linkPayment(id, till);
    setMsg(e ?? (till ? 'Linked ✓ It’s counted once, as the till sale.' : 'Kept as a sale of its own ✓'));
    reload();
  };
  return (
    <OwnerScreen>
      <PageHeader title="Unmatched payments" subtitle="Card payments NexGain couldn’t link to a till sale by itself." onBack={() => goBack()} />
      {msg ? <Text style={styles.ok}>{msg}</Text> : null}
      {list === null ? <ActivityIndicator color={C.accent} /> : null}
      {list && list.length === 0 ? <Text style={styles.muted}>All card payments are matched ✓</Text> : null}
      {(list ?? []).map((p) => (
        <Card key={p.id}>
          <View style={styles.row}>
            <View style={styles.flex}>
              <Text style={styles.name}>
                {formatMoney(p.total)} · {sourceName(p.source)}
              </Text>
              <Text style={styles.small}>
                {when(p.soldAt)}
                {p.terminalId ? ` · terminal ${p.terminalId}` : ''}
                {p.paymentDetail ? ` · ${p.paymentDetail}` : ''}
              </Text>
            </View>
            <Badge label={p.state === 'ambiguous' ? 'Two sales fit' : 'No till sale yet'} tone={p.state === 'ambiguous' ? 'warning' : 'neutral'} />
          </View>
          <Text style={styles.muted}>
            {p.state === 'ambiguous'
              ? 'More than one till sale has this amount at about this time, so NexGain didn’t guess. It isn’t counted until you pick.'
              : 'No till sale matches yet (it may come in with your next upload). It’s counted on its own until then.'}
          </Text>
          {p.candidates.map((c) => (
            <Pressable key={c.id} onPress={() => link(p.id, c.id)} accessibilityRole="button" accessibilityLabel={`Link to ${sourceName(c.source)} sale at ${when(c.soldAt)}`} style={({ pressed }) => [styles.candidate, pressed && styles.pressed]}>
              <View style={styles.flex}>
                <Text style={styles.body}>
                  {sourceName(c.source)} · {when(c.soldAt)}
                  {c.terminalId ? ` · ${c.terminalId}` : ''}
                </Text>
                <Text style={styles.small} numberOfLines={2}>
                  {c.summary}
                </Text>
              </View>
              <Text style={styles.link}>This one</Text>
            </Pressable>
          ))}
          <Button label="It’s a sale of its own" variant="secondary" onPress={() => link(p.id, null)} />
        </Card>
      ))}
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  name: { color: C.text, fontSize: 16, fontWeight: '600' },
  body: { color: C.text, fontSize: 15 },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 19 },
  small: { color: C.textSecondary, fontSize: 12 },
  ok: { color: C.success, fontSize: 14 },
  link: { color: C.accent, fontSize: 15, fontWeight: '700' },
  candidate: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, padding: Spacing.two, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border },
  pressed: { opacity: 0.7 },
});
