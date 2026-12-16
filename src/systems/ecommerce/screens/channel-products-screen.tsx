// NexGain E-commerce: products on your channels (Integrations › Products on
// your channels). Each Shopify product / variant is matched to a NexGain
// product by SKU or barcode when it comes in; the ones that couldn't be
// matched are fixed here (choose the NexGain product, or "not stocked by
// NexGain"). Matched products get their stock sent back to the channel.
import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Badge, Card, EmptyState, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Spacing } from '@/constants/theme';
import { formatMoney } from '@/data/payroll';
import { useProducts } from '@/systems/retail/data/stock';

import { EcIcons, ecStyles as s, Pills } from '../components/ec-ui';
import { PickField } from '../components/ec-form';
import { loadChannelProducts, matchChannelProduct, useChannelProducts } from '../data/channels';
import { useEcommerce } from '../data/ecommerce';
import { variantName } from './stock-screen';

type Show = 'unmatched' | 'matched' | 'ignored';

export function EcommerceChannelProductsScreen() {
  const list = useChannelProducts();
  const products = useProducts();
  const ec = useEcommerce();
  const [show, setShow] = useState<Show>('unmatched');
  const [error, setError] = useState<string | null>(null);
  useFocusEffect(
    useCallback(() => {
      loadChannelProducts().catch(() => {});
    }, []),
  );
  const options = useMemo(
    () => [
      { id: 'none', label: 'Not stocked by NexGain (ignore)' },
      ...products.filter((p) => !p.archived).flatMap((p) => p.variants.map((v) => ({ id: v.id, label: variantName(p, v.id), detail: [v.sku || p.sku, v.barcode].filter(Boolean).join(' · ') }))),
    ],
    [products],
  );
  const shown = list.filter((x) => x.status === show);
  const channelName = (id: string) => ec.channels.find((c) => c.id === id)?.name ?? 'Channel';
  const counts = { unmatched: list.filter((x) => x.status === 'unmatched').length, matched: list.filter((x) => x.status === 'matched').length, ignored: list.filter((x) => x.status === 'ignored').length };

  return (
    <OwnerScreen>
      <PageHeader title="Products on your channels" subtitle="Match each one to a NexGain product so orders take the right stock." onBack={() => goBack('/ecommerce/integrations' as never)} />
      <Pills
        options={[
          { id: 'unmatched', label: `Need matching (${counts.unmatched})` },
          { id: 'matched', label: `Matched (${counts.matched})` },
          { id: 'ignored', label: `Ignored (${counts.ignored})` },
        ]}
        value={show}
        onChange={setShow}
      />
      {error ? <Text style={s.danger}>{error}</Text> : null}
      {shown.length === 0 ? (
        <Card>
          <EmptyState icon={EcIcons.link} message={show === 'unmatched' ? 'Everything is matched.' : 'Nothing here.'} />
        </Card>
      ) : (
        shown.slice(0, 200).map((x) => (
          <Card key={x.id}>
            <View style={s.row}>
              <View style={s.flex}>
                <Text style={s.title}>{[x.title, x.variantTitle].filter(Boolean).join(' · ')}</Text>
                <Text style={s.small}>
                  {[channelName(x.channelId), x.sku ? `SKU ${x.sku}` : 'No SKU', x.barcode ? `Barcode ${x.barcode}` : null, x.price != null ? formatMoney(x.price) : null].filter(Boolean).join(' · ')}
                </Text>
              </View>
              {x.publishedByNexgain ? <Badge label="Published from NexGain" tone="info" /> : null}
            </View>
            <View style={styles.pick}>
              <PickField
                label={x.status === 'matched' ? 'Matched to' : 'Match to'}
                value={x.status === 'ignored' ? 'none' : x.variantId}
                options={options}
                onChange={async (id) => {
                  const e = await matchChannelProduct(x.id, id && id !== 'none' ? id : null);
                  setError(e);
                }}
                placeholder="Choose the NexGain product…"
              />
            </View>
          </Card>
        ))
      )}
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  pick: { marginTop: Spacing.one },
});
