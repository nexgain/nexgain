import { useCallback, useState } from 'react';
import { router, useFocusEffect, type Href } from 'expo-router';
import { ActivityIndicator, Alert, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SvgXml } from 'react-native-svg';

import { BrandLogos, BrandTileColors } from '@/constants/brand-logos';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { disconnectAccount } from '@/data/connected-accounts';
import {
  connectSales,
  loadSalesConnections,
  loadSalesData,
  loadUnmatchedItems,
  salesOptionsFor,
  salesSystemOf,
  SOURCE_NAME,
  statusLine,
  syncSales,
  useConnectedSales,
  useSyncing,
  useSyncStates,
  useUnmatchedItems,
  type SalesSource,
  type StripeWay,
} from '@/data/sales-connections';
import { readerHref, READER_SYSTEMS } from '@/components/card-readers/card-readers-screen';
import { disconnectStripe } from '@/data/stripe';
import { useTyro } from '@/data/tyro';
import { useEcSettings } from '@/systems/ecommerce/data/ecommerce';

type Note = { tone: 'ok' | 'error'; text: string } | null;

const confirm = (title: string, message: string) =>
  Platform.OS === 'web'
    ? Promise.resolve(window.confirm(`${title}\n\n${message}`))
    : new Promise<boolean>((resolve) =>
        Alert.alert(title, message, [
          { text: 'Keep it', style: 'cancel', onPress: () => resolve(false) },
          { text: 'Disconnect', style: 'destructive', onPress: () => resolve(true) },
        ]),
      );

/**
 * Integrations › "Sales & payments": connect the till / online shop so every
 * sale comes into NexGain. Only the options that suit the business type show.
 */
export function SalesConnections() {
  const business = useBusiness();
  const system = salesSystemOf(business?.systemType);
  const ecInPerson = useEcSettings().sellsInPerson;
  const connected = useConnectedSales();
  const states = useSyncStates();
  const syncing = useSyncing();
  const unmatched = useUnmatchedItems();
  const tyro = useTyro();
  const [busy, setBusy] = useState<SalesSource | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [note, setNote] = useState<Note>(null);
  // Stripe: choosing "I already use Stripe" or "I don't have Stripe yet".
  const [choosingStripe, setChoosingStripe] = useState(false);

  useFocusEffect(
    useCallback(() => {
      loadSalesConnections().catch(() => {});
      loadSalesData().catch(() => {});
      loadUnmatchedItems().catch(() => {});
    }, []),
  );

  // Online stores: card machines only when they sell in person (More › Settings).
  if (!system || (system === 'ecommerce' && !ecInPerson)) return null;
  const options = salesOptionsFor(system, business?.country);
  // Tyro's own set-up screen (it has no "log in with Tyro" page).
  const tyroRoute = system === 'bookings' ? '/bookings/tyro' : system === 'retail' ? '/retail/tyro' : `/${system === 'service' ? '' : `${system}/`}tyro`;
  const matchRoute =
    system === 'hospitality' ? '/hospitality/match-items' : system === 'leisure' ? '/leisure/match-items' : system === 'retail' ? '/retail/match-items' : null;

  async function connect(source: SalesSource, stripeWay?: StripeWay) {
    if (source === 'tyro') {
      router.push(tyroRoute as Href);
      return;
    }
    if (source === 'stripe' && !stripeWay) {
      setChoosingStripe(true);
      return;
    }
    setChoosingStripe(false);
    setBusy(source);
    setNote(null);
    setProgress(0);
    const r = await connectSales(source, setProgress, stripeWay);
    setBusy(null);
    setProgress(null);
    if ('cancelled' in r) return;
    if (!r.ok) return setNote({ tone: 'error', text: r.message });
    await loadUnmatchedItems().catch(() => {});
    setNote({ tone: 'ok', text: `${SOURCE_NAME[source]} is connected. ${r.imported} sale${r.imported === 1 ? '' : 's'} from the last 90 days came in. New sales come in by themselves.` });
  }

  async function sync(source: SalesSource) {
    setNote(null);
    setProgress(0);
    const r = await syncSales(source, setProgress);
    setProgress(null);
    await loadUnmatchedItems().catch(() => {});
    if (!r.ok) return setNote({ tone: 'error', text: r.message });
    setNote({ tone: 'ok', text: r.imported ? `Up to date. ${r.imported} sale${r.imported === 1 ? '' : 's'} checked.` : 'Up to date.' });
  }

  async function disconnect(source: SalesSource) {
    const yes = await confirm(
      `Disconnect ${SOURCE_NAME[source]}?`,
      source === 'stripe' && system === 'bookings'
        ? 'New sales will stop coming in, and your booking page won’t be able to take deposits. Sales already in NexGain stay.'
        : 'New sales will stop coming in. Sales already in NexGain stay.',
    );
    if (!yes || source === 'tyro') return;
    const error = source === 'stripe' ? await disconnectStripe() : await disconnectAccount(source);
    await loadSalesConnections().catch(() => {});
    setNote(error ? { tone: 'error', text: error } : { tone: 'ok', text: `${SOURCE_NAME[source]} disconnected.` });
  }

  return (
    <View style={styles.section}>
      <Text style={styles.heading}>Sales & payments</Text>
      <Text style={styles.muted}>
        Connect your till or online shop and every sale comes into NexGain by itself: what was bought, card or cash, refunds and fees.
      </Text>
      <View style={styles.group}>
        {options.map(({ source, sub }, i) => {
          const isOn = connected.has(source);
          const state = states.find((s) => s.source === source);
          const working = busy === source || syncing === source;
          const line = isOn ? (source === 'tyro' ? tyroLine(tyro, state, working) : statusLine(state, working)) : sub;
          const needsReconnect = isOn && line === 'Needs connecting again';
          return (
            <View key={source} style={[styles.row, i > 0 && styles.divider]}>
              <View style={[styles.logo, { backgroundColor: BrandTileColors[source] ?? '#000' }]}>
                <SvgXml xml={BrandLogos[source]} width={22} height={22} />
              </View>
              <View style={styles.flex}>
                <Text style={styles.name}>{SOURCE_NAME[source]}</Text>
                <Text style={[styles.sub, isOn && !needsReconnect && styles.okText, needsReconnect && styles.warnText]}>{line}</Text>
                {working && progress !== null && progress > 0 && <Text style={styles.sub}>{progress} sales so far…</Text>}
                {isOn && !working && source === 'tyro' && (
                  <View style={styles.links}>
                    {!!tyro?.connection?.terminalSales && tyro.terminals.length > 0 && (
                      <Pressable onPress={() => sync(source)} accessibilityRole="button" hitSlop={8}>
                        <Text style={styles.link}>Sync now</Text>
                      </Pressable>
                    )}
                    <Pressable onPress={() => router.push(tyroRoute as Href)} accessibilityRole="button" hitSlop={8}>
                      <Text style={styles.link}>Manage</Text>
                    </Pressable>
                  </View>
                )}
                {isOn && !working && source !== 'tyro' && (
                  <View style={styles.links}>
                    <Pressable onPress={() => sync(source)} accessibilityRole="button" hitSlop={8}>
                      <Text style={styles.link}>Sync now</Text>
                    </Pressable>
                    <Pressable onPress={() => disconnect(source)} accessibilityRole="button" hitSlop={8}>
                      <Text style={styles.linkMuted}>Disconnect</Text>
                    </Pressable>
                  </View>
                )}
              </View>
              {working ? (
                <ActivityIndicator color={C.accent} />
              ) : source === 'stripe' && choosingStripe && !isOn ? null : !isOn || needsReconnect ? (
                <Pressable onPress={() => connect(source)} accessibilityRole="button" accessibilityLabel={`Connect ${SOURCE_NAME[source]}`} style={styles.button}>
                  <Text style={styles.buttonText}>{needsReconnect ? 'Reconnect' : 'Connect'}</Text>
                </Pressable>
              ) : null}
            </View>
          );
        })}
      </View>

      {choosingStripe && !connected.has('stripe') && (
        <View style={styles.choice}>
          <Text style={styles.name}>Connect Stripe</Text>
          <Pressable onPress={() => connect('stripe', 'existing')} accessibilityRole="button" style={styles.button}>
            <Text style={styles.buttonText}>I already use Stripe</Text>
          </Pressable>
          <Text style={styles.sub}>
            Log into your own Stripe account. Stripe will ask you to allow NexGain to manage your account: NexGain only reads your sales and fees. It never
            moves your money or changes your settings.
          </Text>
          <Pressable onPress={() => connect('stripe', 'new')} accessibilityRole="button" style={styles.buttonSecondary}>
            <Text style={styles.buttonSecondaryText}>I don’t have Stripe yet</Text>
          </Pressable>
          <Text style={styles.sub}>NexGain sets up a free Stripe account for your business (Stripe asks for your ABN and bank account).</Text>
          <Pressable onPress={() => setChoosingStripe(false)} accessibilityRole="button" hitSlop={8}>
            <Text style={styles.linkMuted}>Not now</Text>
          </Pressable>
        </View>
      )}

      {matchRoute && unmatched.length > 0 && (
        <Pressable onPress={() => router.push(matchRoute as Href)} accessibilityRole="button" style={styles.matchRow}>
          <View style={styles.flex}>
            <Text style={styles.matchTitle}>Match these items ({unmatched.length})</Text>
            <Text style={styles.sub}>
              Some items from your till aren’t on your {system === 'hospitality' ? 'menu' : 'products'} yet. Match each one once and NexGain remembers it.
            </Text>
          </View>
          <Text style={styles.chevron}>›</Text>
        </Pressable>
      )}
      {(READER_SYSTEMS as readonly string[]).includes(system) && (
        <Pressable onPress={() => router.push(readerHref(system, 'card-readers'))} accessibilityRole="button" style={styles.readersRow}>
          <View style={styles.flex}>
            <Text style={styles.matchTitle}>Card readers & tills</Text>
            <Text style={styles.sub}>
              Zeller, bank EFTPOS machines (CommBank, NAB, Westpac, ANZ via Linkly), Windcave, Shift4 Smartpay, Quest, Tyro and FPOS. Every payment linked to the order it paid for.
            </Text>
          </View>
          <Text style={styles.chevron}>›</Text>
        </Pressable>
      )}
      {note && <Text style={[styles.note, note.tone === 'error' ? styles.errorText : styles.okText]}>{note.text}</Text>}
      <Text style={styles.hint}>
        NexGain reads your sales and fees; it never moves your money (except refunding booking deposits you took through NexGain). Shopify, WooCommerce and file
        uploads are coming next.
      </Text>
    </View>
  );
}

/** Tyro's line: what's set up, then the usual "Connected ✓ — last sale synced …". */
function tyroLine(tyro: ReturnType<typeof useTyro>, state: Parameters<typeof statusLine>[0], working: boolean) {
  if (!tyro?.connection) return 'Not connected';
  if (!tyro.connection.authorised) return 'Needs authorising in Tyro again';
  const parts: string[] = [];
  if (tyro.connection.terminalSales) {
    if (!tyro.terminals.length) return 'Connected ✓ — pair your EFTPOS machine to bring in its sales';
    parts.push(statusLine(state, working));
  } else {
    parts.push('Connected ✓');
  }
  if (tyro.connection.onlinePayments) parts.push('deposits with Tyro');
  return parts.join(' · ');
}

const styles = StyleSheet.create({
  section: { gap: Spacing.two },
  heading: { color: C.text, fontSize: 18, fontWeight: '700' },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  group: { backgroundColor: C.surface, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, paddingHorizontal: Spacing.three },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, paddingVertical: Spacing.three, minHeight: 64 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  logo: { width: 40, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  flex: { flex: 1, gap: 2 },
  name: { color: C.text, fontSize: 16, fontWeight: '600' },
  sub: { color: C.textSecondary, fontSize: 14, lineHeight: 19 },
  okText: { color: C.success },
  warnText: { color: C.warning },
  errorText: { color: C.danger },
  links: { flexDirection: 'row', gap: Spacing.four, marginTop: Spacing.one },
  link: { color: C.accent, fontSize: 15, fontWeight: '600' },
  linkMuted: { color: C.textSecondary, fontSize: 15 },
  button: { backgroundColor: C.accent, borderRadius: Radius.medium, paddingHorizontal: Spacing.three, paddingVertical: Spacing.two, minHeight: 40, justifyContent: 'center' },
  buttonText: { color: C.onAccent, fontSize: 15, fontWeight: '700', textAlign: 'center' },
  buttonSecondary: {
    borderRadius: Radius.medium,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    minHeight: 44,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: C.accent,
  },
  buttonSecondaryText: { color: C.accent, fontSize: 15, fontWeight: '700', textAlign: 'center' },
  choice: { gap: Spacing.two, padding: Spacing.three, borderRadius: Radius.medium, backgroundColor: C.surface, borderWidth: 1, borderColor: C.accent },
  matchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    padding: Spacing.three,
    borderRadius: Radius.medium,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.warning,
  },
  matchTitle: { color: C.text, fontSize: 16, fontWeight: '700' },
  readersRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    padding: Spacing.three,
    borderRadius: Radius.medium,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.accent,
  },
  chevron: { color: C.textSecondary, fontSize: 24 },
  note: { fontSize: 14, lineHeight: 20 },
  hint: { color: C.textSecondary, fontSize: 13, lineHeight: 18 },
});
