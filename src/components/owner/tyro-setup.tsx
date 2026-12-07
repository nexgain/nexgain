import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { ActivityIndicator, Alert, Platform, Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { FormField, TextField } from '@/components/owner/form';
import { Badge, Button, Card, goBack, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { syncSales } from '@/data/sales-connections';
import {
  addTyroTerminal,
  cleanId,
  connectTyro,
  disconnectTyro,
  isAustralia,
  loadTyro,
  looksLikeId,
  removeTyroTerminal,
  saveTyroSettings,
  TYRO_PORTAL_URL,
  useTyro,
} from '@/data/tyro';

type Note = { tone: 'ok' | 'error'; text: string } | null;

const ask = (title: string, message: string, yes: string) =>
  Platform.OS === 'web'
    ? Promise.resolve(window.confirm(`${title}\n\n${message}`))
    : new Promise<boolean>((resolve) =>
        Alert.alert(title, message, [
          { text: 'Keep it', style: 'cancel', onPress: () => resolve(false) },
          { text: yes, style: 'destructive', onPress: () => resolve(true) },
        ]),
      );

/**
 * Integrations › Tyro (Australian businesses). Tyro has no "log in with Tyro"
 * page, so connecting is a few plain steps:
 *   1. Authorise NexGain in Tyro   2. Enter the Merchant ID (MID)
 *   3. Pair the EFTPOS machine(s)  4. Connected (machines, deposits, disconnect)
 */
export function TyroSetupScreen() {
  const business = useBusiness();
  const tyro = useTyro();
  const [step, setStep] = useState<1 | 2>(1);
  const [mid, setMid] = useState('');
  const [tid, setTid] = useState('');
  const [serial, setSerial] = useState('');
  const [location, setLocation] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [loaded, setLoaded] = useState(false);

  useFocusEffect(
    useCallback(() => {
      loadTyro()
        .catch(() => null)
        .finally(() => setLoaded(true));
    }, []),
  );

  const bookings = business?.systemType === 'bookings';
  const realEstate = business?.systemType === 'realestate';
  const conn = tyro?.connection ?? null;
  const ready = !!tyro?.configured;

  async function run(what: string, action: () => Promise<{ ok: boolean; message?: string }>, done?: string) {
    setBusy(what);
    setNote(null);
    const r = await action();
    setBusy(null);
    if (!r.ok) {
      setNote({ tone: 'error', text: r.message ?? 'Something went wrong. Please try again.' });
      return false;
    }
    if (done) setNote({ tone: 'ok', text: done });
    return true;
  }

  async function connect() {
    if (!looksLikeId(mid)) return setNote({ tone: 'error', text: 'Enter your Tyro Merchant ID (MID), as shown in your Tyro account.' });
    await run('connect', () => connectTyro(cleanId(mid)), 'Tyro is connected. Now pair your EFTPOS machine below.');
  }

  async function addTerminal() {
    if (!looksLikeId(tid)) return setNote({ tone: 'error', text: 'Enter the Terminal ID (TID) shown on your EFTPOS machine.' });
    if (cleanId(serial).length < 4) return setNote({ tone: 'error', text: 'Enter the last 4 characters of the machine’s serial number.' });
    const ok = await run('terminal', () => addTyroTerminal(cleanId(tid), cleanId(serial)));
    if (!ok) return;
    setTid('');
    setSerial('');
    // Bring in the last 90 days from the new machine.
    setNote({ tone: 'ok', text: 'EFTPOS machine paired. Bringing in its sales…' });
    const r = await syncSales('tyro');
    setNote(
      r.ok
        ? { tone: 'ok', text: `EFTPOS machine paired. ${r.imported} sale${r.imported === 1 ? '' : 's'} from the last 90 days came in.` }
        : { tone: 'error', text: `The machine is paired, but its sales couldn’t be brought in yet: ${r.message}` },
    );
  }

  async function removeTerminal(id: string) {
    if (!(await ask('Remove this EFTPOS machine?', 'Its new sales will stop coming in. Sales already in NexGain stay.', 'Remove'))) return;
    await run('remove', () => removeTyroTerminal(id), 'EFTPOS machine removed.');
  }

  async function disconnect() {
    const warning = conn?.onlinePayments
      ? 'New EFTPOS sales will stop coming in, and booking deposits go back to Stripe (if it’s connected). Sales already in NexGain stay.'
      : 'New EFTPOS sales will stop coming in. Sales already in NexGain stay.';
    if (!(await ask('Disconnect Tyro?', warning, 'Disconnect'))) return;
    const ok = await run('disconnect', disconnectTyro, 'Tyro disconnected.');
    if (ok) setStep(1);
  }

  if (!isAustralia(business?.country)) {
    return (
      <OwnerScreen>
        <PageHeader onBack={() => goBack()} title="Tyro" />
        <Card>
          <Text style={styles.text}>Tyro is only available for businesses in Australia.</Text>
        </Card>
      </OwnerScreen>
    );
  }

  return (
    <OwnerScreen>
      <PageHeader
        onBack={() => goBack()}
        title="Tyro"
        subtitle="Bring your Tyro EFTPOS machine’s sales into NexGain."
        right={tyro && !tyro.live ? <Badge label="Test mode" tone="warning" /> : undefined}
      />
      {!loaded && <ActivityIndicator color={C.accent} />}

      {loaded && tyro && !ready && (
        <Card>
          <Text style={styles.warn}>Tyro is coming soon. NexGain is finishing its set-up with Tyro, so connecting isn’t available just yet.</Text>
        </Card>
      )}

      {loaded && !conn && step === 1 && (
        <Card title="Step 1 of 3: Authorise NexGain in Tyro" icon={OwnerIcons.check}>
          <Text style={styles.text}>
            Log in to your Tyro account and authorise NexGain as a POS partner for your business. This lets NexGain see your EFTPOS machines’ sales.
            NexGain can’t move your money.
          </Text>
          {TYRO_PORTAL_URL ? (
            <Button label="Open Tyro" variant="secondary" onPress={() => WebBrowser.openBrowserAsync(TYRO_PORTAL_URL!).catch(() => {})} />
          ) : (
            <Text style={styles.muted}>Not sure where? Call Tyro on the number on your machine and ask them to authorise NexGain as a POS partner.</Text>
          )}
          <Button label="I’ve done this" onPress={() => setStep(2)} />
        </Card>
      )}

      {loaded && !conn && step === 2 && (
        <Card title="Step 2 of 3: Your Tyro Merchant ID" icon={OwnerIcons.card}>
          <Text style={styles.text}>Enter your Merchant ID (MID). You’ll find it in your Tyro account and on your EFTPOS receipts.</Text>
          <FormField label="Merchant ID (MID)">
            <TextField value={mid} onChangeText={setMid} placeholder="e.g. 12345" autoCapitalize="none" autoCorrect={false} maxLength={30} />
          </FormField>
          <Button label={busy === 'connect' ? 'Checking with Tyro…' : 'Connect'} onPress={connect} disabled={!!busy || !ready} />
          <Pressable onPress={() => setStep(1)} accessibilityRole="button" hitSlop={8}>
            <Text style={styles.link}>Back to Step 1</Text>
          </Pressable>
        </Card>
      )}

      {conn && (
        <>
          <Card title="Connected" icon={OwnerIcons.check}>
            <Text style={styles.ok}>Tyro connected ✓</Text>
            <Text style={styles.text}>
              {conn.merchantName ? `${conn.merchantName} · ` : ''}Merchant ID {conn.mid}
            </Text>
            {!conn.authorised && <Text style={styles.warn}>Tyro says NexGain isn’t authorised for this Merchant ID any more. Authorise NexGain in Tyro again.</Text>}
          </Card>

          <Card title={conn.terminalSales && !tyro?.terminals.length ? 'Step 3 of 3: Pair your EFTPOS machine' : 'Your EFTPOS machines'} icon={OwnerIcons.card}>
            <View style={styles.switchRow}>
              <View style={styles.flex}>
                <Text style={styles.label}>Bring in EFTPOS sales</Text>
                <Text style={styles.muted}>
                  {realEstate ? 'Turn on if you take card payments on a Tyro machine.' : 'The amount of each sale comes in. The machine doesn’t know the items.'}
                </Text>
              </View>
              <Switch
                value={conn.terminalSales}
                onValueChange={(on) => {
                  run('settings', () => saveTyroSettings({ terminalSales: on }));
                }}
                trackColor={{ true: C.accent, false: C.border }}
                accessibilityLabel="Bring in EFTPOS sales"
              />
            </View>
            {conn.terminalSales && (
              <>
                {tyro?.terminals.map((t) => (
                  <View key={t.tid} style={styles.terminal}>
                    <View style={styles.flex}>
                      <Text style={styles.label}>{t.name || `Terminal ${t.tid}`}</Text>
                      <Text style={styles.muted}>
                        TID {t.tid}
                        {t.serialEnd ? ` · serial …${t.serialEnd}` : ''}
                      </Text>
                    </View>
                    <Pressable onPress={() => removeTerminal(t.tid)} accessibilityRole="button" hitSlop={8}>
                      <Text style={styles.remove}>Remove</Text>
                    </Pressable>
                  </View>
                ))}
                <Text style={styles.text}>
                  {tyro?.terminals.length ? 'Add another machine:' : 'Enter the Terminal ID shown on the machine (in its settings, or on a receipt) and the serial number on its label.'}
                </Text>
                <FormField label="Terminal ID (TID)">
                  <TextField value={tid} onChangeText={setTid} placeholder="e.g. 123" autoCapitalize="none" autoCorrect={false} maxLength={30} />
                </FormField>
                <FormField label="Last 4 characters of the serial number">
                  <TextField value={serial} onChangeText={setSerial} placeholder="e.g. 4F2A" autoCapitalize="characters" autoCorrect={false} maxLength={30} />
                </FormField>
                <Button label={busy === 'terminal' ? 'Checking with Tyro…' : 'Pair this machine'} onPress={addTerminal} disabled={!!busy || !ready} />
              </>
            )}
          </Card>

          {bookings && (
            <Card title="Booking deposits" icon={OwnerIcons.money}>
              <Text style={styles.text}>
                Take booking deposits with Tyro instead of Stripe. Customers pay by card on your booking page. (Stripe stays the default; chair renters always
                use their own Stripe.)
              </Text>
              <FormField label="Tyro online payments Location ID">
                <TextField
                  value={location ?? conn.locationId}
                  onChangeText={setLocation}
                  placeholder="From Tyro, e.g. tc-yourbusiness-3000"
                  autoCapitalize="none"
                  autoCorrect={false}
                  maxLength={100}
                />
              </FormField>
              {location !== null && location.trim() !== conn.locationId && (
                <Button
                  label="Save Location ID"
                  variant="secondary"
                  onPress={async () => {
                    if (await run('settings', () => saveTyroSettings({ locationId: location.trim() }), 'Saved.')) setLocation(null);
                  }}
                  disabled={!!busy}
                />
              )}
              <View style={styles.switchRow}>
                <Text style={[styles.label, styles.flex]}>Take deposits with Tyro</Text>
                <Switch
                  value={conn.onlinePayments}
                  disabled={!conn.locationId || !!busy}
                  onValueChange={(on) => {
                    run('settings', () => saveTyroSettings({ onlinePayments: on }), on ? 'New booking deposits are now taken with Tyro.' : 'Booking deposits are taken with Stripe again.');
                  }}
                  trackColor={{ true: C.accent, false: C.border }}
                  accessibilityLabel="Take booking deposits with Tyro"
                />
              </View>
              {!conn.locationId && <Text style={styles.muted}>Ask Tyro for your online payments Location ID, enter it above, then turn this on.</Text>}
            </Card>
          )}

          <Card title="Tap to Pay on your phone" icon={OwnerIcons.card}>
            <Text style={styles.muted}>Coming later: take card payments by tapping cards on your phone with Tyro.</Text>
          </Card>

          <Button label={busy === 'disconnect' ? 'Disconnecting…' : 'Disconnect Tyro'} variant="secondary" onPress={disconnect} disabled={!!busy} />
        </>
      )}

      {note && <Text style={[styles.note, note.tone === 'error' ? styles.error : styles.ok]}>{note.text}</Text>}
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  text: { color: C.text, fontSize: 15, lineHeight: 21 },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  label: { color: C.text, fontSize: 16, fontWeight: '600' },
  ok: { color: C.success, fontSize: 15, fontWeight: '600' },
  warn: { color: C.warning, fontSize: 15, lineHeight: 21, fontWeight: '600' },
  error: { color: C.danger },
  link: { color: C.accent, fontSize: 15, fontWeight: '600', textAlign: 'center' },
  remove: { color: C.danger, fontSize: 15, fontWeight: '600' },
  note: { fontSize: 14, lineHeight: 20 },
  flex: { flex: 1, gap: 2 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, paddingVertical: Spacing.two },
  terminal: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingVertical: Spacing.two,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.border,
  },
});
