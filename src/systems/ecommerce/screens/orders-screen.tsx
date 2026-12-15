// NexGain E-commerce: Orders (tab). Every order from every channel, newest
// first, 30 at a time. Filters: All, To pack & ship, Late, Shipped, Cancelled.
// New and changed orders show up straight away (Supabase Realtime). Packing,
// shipping labels and refunds are added in later updates.
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { Card, EmptyState, Icon, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { todayKey } from '@/data/business-time';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';

import { EcIcons, ecStyles as s, Pills, StatusTag } from '../components/ec-ui';
import { channelName } from '../constants/ecommerce-types';
import { isLate, loadOrdersPage, ORDER_FILTERS, PAYMENT_STATUS_LABEL, useEcommerce, useOrdersLive, type EcOrder, type OrderFilter } from '../data/ecommerce';

const isFilter = (v: unknown): v is OrderFilter => ORDER_FILTERS.some((f) => f.id === v);
const when = (iso: string) => new Date(iso).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export function EcommerceOrdersScreen() {
  const params = useLocalSearchParams<{ filter?: string }>();
  const ec = useEcommerce();
  const [filter, setFilter] = useState<OrderFilter>(isFilter(params.filter) ? params.filter : 'all');
  const [orders, setOrders] = useState<EcOrder[]>([]);
  const [page, setPage] = useState(0);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notReady, setNotReady] = useState(false);
  // Ignores answers to an older request (e.g. after switching filters quickly).
  const request = useRef(0);

  // Opened from Home's "Orders to pack & ship" or "Late" card: use that filter.
  const [lastParam, setLastParam] = useState(params.filter);
  if (params.filter !== lastParam) {
    setLastParam(params.filter);
    if (isFilter(params.filter)) setFilter(params.filter);
  }

  /** Reloads every page shown so far (keeps the list where it is). */
  const reload = useCallback(async (f: OrderFilter, pages: number) => {
    const n = ++request.current;
    const results = await Promise.all(Array.from({ length: pages + 1 }, (_, p) => loadOrdersPage(f, p)));
    if (n !== request.current) return;
    setOrders(results.flatMap((r) => r.orders));
    setMore(results[results.length - 1].more);
    setError(results.find((r) => r.error)?.error ?? null);
    setNotReady(results.some((r) => r.notReady));
    setLoading(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      reload(filter, page);
      // Only reload when the page opens or the filter changes ("Load more" adds its own page).
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [filter, reload]),
  );
  useOrdersLive(() => reload(filter, page));

  function choose(f: OrderFilter) {
    setFilter(f);
    setPage(0);
    setOrders([]);
    setLoading(true);
  }

  async function loadMore() {
    const next = page + 1;
    const n = request.current;
    const r = await loadOrdersPage(filter, next);
    if (n !== request.current) return;
    setPage(next);
    setOrders((list) => [...list, ...r.orders.filter((o) => !list.some((x) => x.id === o.id))]);
    setMore(r.more);
    if (r.error) setError(r.error);
  }

  const channelOf = (id: string | null) => {
    const c = ec.channels.find((x) => x.id === id);
    return c ? c.name || channelName(c.kind) : 'Manual';
  };
  const today = todayKey();

  return (
    <OwnerScreen>
      <PageHeader
        title="Orders"
        subtitle="Every order from every place you sell."
        right={
          <Pressable onPress={() => router.push('/ecommerce/new-order' as never)} accessibilityRole="button" accessibilityLabel="New order" style={({ pressed }) => [s.addButton, pressed && s.pressed]}>
            <Icon name={EcIcons.plus} color={C.onAccent} size={14} />
            <Text style={s.addText}>New</Text>
          </Pressable>
        }
      />
      {notReady ? <Text style={s.warn}>E-commerce isn’t switched on yet: the database update hasn’t been run.</Text> : null}
      <Pills options={ORDER_FILTERS} value={filter} onChange={choose} />
      {loading ? (
        <View style={styles.loading}>
          <ActivityIndicator color={C.accent} />
        </View>
      ) : orders.length === 0 ? (
        <Card>
          <EmptyState
            icon={EcIcons.orders}
            message={
              filter === 'all'
                ? 'No orders yet. When your stores are connected their orders come in here by themselves. You can also add phone and in-person orders.'
                : 'No orders here right now.'
            }
          />
        </Card>
      ) : (
        <View style={s.listCard}>
          {orders.map((o, n) => {
            const late = isLate(o, today);
            return (
              <Pressable
                key={o.id}
                onPress={() => router.push({ pathname: '/ecommerce/order/[id]', params: { id: o.id } } as never)}
                accessibilityRole="button"
                accessibilityLabel={`Order ${o.orderNumber}, ${o.customerName || 'no name'}, ${formatMoney(o.total)}`}
                style={({ pressed }) => [styles.row, n > 0 && s.divider, pressed && s.pressed]}>
                <View style={s.flex}>
                  <View style={s.row}>
                    <Text style={[s.title, s.flex]} numberOfLines={1}>
                      {o.orderNumber || 'Order'} · {o.customerName || 'No name'}
                    </Text>
                    <Text style={s.title}>{formatMoney(o.total)}</Text>
                  </View>
                  <View style={[s.row, styles.meta]}>
                    <StatusTag status={o.status} late={late} />
                    <Text style={[s.small, s.flex]} numberOfLines={1}>
                      {[channelOf(o.channelId), when(o.placedAt), o.paymentStatus !== 'paid' ? PAYMENT_STATUS_LABEL[o.paymentStatus] : null].filter(Boolean).join(' · ')}
                    </Text>
                  </View>
                </View>
              </Pressable>
            );
          })}
        </View>
      )}
      {error ? <Text style={s.danger}>{error}</Text> : null}
      {more ? (
        <Pressable onPress={loadMore} accessibilityRole="button" style={({ pressed }) => [s.more, pressed && s.pressed]}>
          <Text style={s.moreText}>Load more</Text>
        </Pressable>
      ) : null}
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  loading: { paddingVertical: Spacing.five },
  row: { paddingVertical: Spacing.three - 4, minHeight: 64 },
  meta: { marginTop: 4 },
});
