// NexGain E-commerce: Integrations (More › Integrations).
//   Your sales channels (Shopify connects, syncs and disconnects here; the
//   others show "Coming soon" until NexGain's connection and its keys are
//   ready), products that need matching, every other service by group
//   (payouts, couriers, dropshipping, email marketing, ads, analytics,
//   customer messages), and the usual bank / email / card machine page.
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { FormField, TextField } from '@/components/owner/form';
import { ActionRow, Badge, Button, Card, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { router } from '@/lib/nav';

import { ecStyles as s } from '../components/ec-ui';
import {
  connectShopify,
  disconnectChannel,
  GROUP_TITLE,
  loadChannelProducts,
  loadServices,
  SERVICE_LIST,
  syncChannel,
  useChannelProducts,
  useServices,
  type ServiceGroup,
} from '../data/channels';
import { useEcommerce, type EcChannel } from '../data/ecommerce';

const icon = (ios: string, material: string) => ({ ios, android: material, web: material }) as never;

export function EcommerceIntegrationsScreen() {
  const ec = useEcommerce();
  const services = useServices();
  const products = useChannelProducts();
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  useFocusEffect(
    useCallback(() => {
      loadServices().catch(() => {});
      loadChannelProducts().catch(() => {});
    }, []),
  );

  const unmatched = products.filter((p) => p.status === 'unmatched').length;
  const channels = ec.channels.filter((c) => c.kind !== 'manual');
  const hasShopify = channels.some((c) => c.kind === 'shopify');
  const groups: ServiceGroup[] = ['payout', 'courier', 'dropship', 'marketing', 'ads', 'analytics', 'inbox'];

  return (
    <OwnerScreen>
      <PageHeader title="Integrations" subtitle="Connect your stores and the apps you use." onBack={() => goBack('/ecommerce/menu' as never)} />
      {message ? <Text style={message.error ? s.danger : styles.ok}>{message.text}</Text> : null}

      <Card title="Your sales channels">
        {services === null ? <ActivityIndicator color={C.accent} /> : null}
        {channels.map((c, i) => (
          <ChannelRow key={c.id} channel={c} first={i === 0} ready={services?.[c.kind] === 'ready'} onMessage={setMessage} />
        ))}
        {!hasShopify && services ? <ChannelRow channel={null} first={channels.length === 0} ready={services.shopify === 'ready'} onMessage={setMessage} /> : null}
      </Card>

      {products.length ? (
        <Card title="Products on your channels">
          <Text style={s.muted}>
            {products.filter((p) => p.status === 'matched').length} matched to your NexGain products · {unmatched} need matching
          </Text>
          <Button label={unmatched ? `Match ${unmatched} product${unmatched === 1 ? '' : 's'}` : 'See channel products'} variant={unmatched ? 'primary' : 'secondary'} onPress={() => router.push('/ecommerce/channel-products' as never)} />
        </Card>
      ) : null}

      {groups.map((g) => (
        <Card key={g} title={GROUP_TITLE[g]}>
          {SERVICE_LIST.filter((x) => x.group === g).map((x, i) => {
            const ready = services?.[x.id] === 'ready';
            const openable = x.id === 'meta_ads' || x.id === 'shopify_payments';
            return (
              <Pressable
                key={x.id}
                disabled={!openable}
                onPress={() => router.push((x.id === 'meta_ads' ? '/ecommerce/ads' : '/ecommerce/payouts') as never)}
                accessibilityRole={openable ? 'button' : undefined}
                style={({ pressed }) => [styles.row, i > 0 && s.divider, pressed && s.pressed]}>
                <View style={s.flex}>
                  <Text style={s.title}>{x.name}</Text>
                  <Text style={s.small}>{x.hint}</Text>
                </View>
                {x.id === 'shopify_payments' ? (
                  <Badge label={hasShopify ? 'With Shopify' : 'Connect Shopify'} tone={hasShopify ? 'success' : 'neutral'} />
                ) : (
                  <Badge label={ready ? (openable ? 'Open' : 'Ready') : 'Coming soon'} tone={ready ? 'info' : 'neutral'} />
                )}
              </Pressable>
            );
          })}
        </Card>
      ))}

      <Card>
        <ActionRow icon={icon('creditcard.fill', 'credit_card')} label="Card machines, bank, email & accounting" onPress={() => router.push('/ecommerce/integrations-general' as never)} />
      </Card>
    </OwnerScreen>
  );
}

function ChannelRow({ channel, first, ready, onMessage }: { channel: EcChannel | null; first: boolean; ready: boolean; onMessage: (m: { text: string; error?: boolean } | null) => void }) {
  const [shop, setShop] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const kind = channel?.kind ?? 'shopify';
  const name = channel?.name ?? 'Shopify';
  const isShopify = kind === 'shopify';
  const connected = channel?.status === 'connected' || channel?.status === 'error';
  const inPerson = kind === 'in_person' || kind === 'markets';

  async function connect() {
    onMessage(null);
    setBusy(true);
    const r = await connectShopify(shop);
    setBusy(false);
    if (r.ok) {
      setOpen(false);
      onMessage({ text: 'Shopify is connected. Your products and the last 60 days of orders are coming in now.' });
    } else if (r.message) onMessage({ text: r.message, error: true });
  }

  return (
    <View style={[styles.channel, !first && s.divider]}>
      <View style={s.row}>
        <View style={s.flex}>
          <Text style={s.title}>{name}</Text>
          <Text style={s.small}>
            {inPerson
              ? 'Card machine sales come in as “In person” orders.'
              : connected
                ? `Connected${channel?.lastSyncedAt ? ` · last synced ${new Date(channel.lastSyncedAt).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}` : ''}`
                : isShopify
                  ? ready
                    ? 'Not connected'
                    : 'Coming soon'
                  : 'Coming soon. Add orders by hand until then.'}
          </Text>
          {channel?.lastError ? <Text style={[s.small, s.danger]}>{channel.lastError}</Text> : null}
        </View>
        <Badge label={connected ? 'Connected' : inPerson ? 'Card machines' : isShopify && ready ? 'Not connected' : 'Coming soon'} tone={connected ? 'success' : 'neutral'} />
      </View>
      {isShopify && ready && !connected ? (
        open ? (
          <View style={styles.form}>
            <FormField label="Your Shopify store address">
              <TextField value={shop} onChangeText={setShop} placeholder="your-store.myshopify.com" autoCapitalize="none" autoCorrect={false} accessibilityLabel="Shopify store address" />
            </FormField>
            <Button label={busy ? 'Opening Shopify…' : 'Connect Shopify'} onPress={connect} disabled={busy || !shop.trim()} />
            <Text style={s.small}>Shopify asks you to approve NexGain. It reads your orders, products, stock, customers and payouts, and updates stock so you don’t oversell.</Text>
          </View>
        ) : (
          <Button label="Connect" onPress={() => setOpen(true)} />
        )
      ) : null}
      {isShopify && connected && channel ? (
        <View style={styles.actions}>
          <Pressable
            onPress={async () => {
              setBusy(true);
              onMessage({ text: 'Syncing…' });
              onMessage(await syncChannel(channel.id));
              setBusy(false);
            }}
            accessibilityRole="button"
            hitSlop={6}
            disabled={busy}>
            <Text style={styles.link}>{busy ? 'Syncing…' : 'Sync now'}</Text>
          </Pressable>
          <Pressable
            onPress={async () => {
              const e = await disconnectChannel(channel.id);
              onMessage(e ? { text: e, error: true } : { text: 'Disconnected. Orders already in NexGain stay.' });
            }}
            accessibilityRole="button"
            hitSlop={6}>
            <Text style={[styles.link, s.danger]}>Disconnect</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  ok: { color: C.success, fontSize: 14, fontWeight: '600' },
  link: { color: C.accent, fontSize: 14, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two + 2 },
  channel: { gap: Spacing.two, paddingVertical: Spacing.two + 2 },
  form: { gap: Spacing.two },
  actions: { flexDirection: 'row', gap: Spacing.four },
});
