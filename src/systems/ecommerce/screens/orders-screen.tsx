// NexGain E-commerce: Orders (tab). Every order from every channel in one list:
// order number, date, customer, total, channel, status (payment + fulfilment
// together: New, Paid, Unpaid, Packing, Packed, Shipped...), shipping method,
// express and "check first" (fraud risk) tags.
//   Filters: status (To pack & ship, Express, Unpaid, Check first, Late,
//   Shipped, Returned, Refunded, Cancelled), channel, date, product, who packed
//   it; search (order number, customer, email, tracking).
//   Bulk: mark packed / shipped, print packing slips and a pick list.
//   Card machine sales come in as "In person" orders when the page opens.
//   New and changed orders show up live. 30 at a time.
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Badge, Card, EmptyState, Icon, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { addDaysKey, todayKey } from '@/data/business-time';
import { employeeFullName, useEmployees } from '@/data/employees';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';
import { sharePdf } from '@/lib/share-pdf';
import { useProducts } from '@/systems/retail/data/stock';

import { EcIcons, ecStyles as s, Pills, StatusTag } from '../components/ec-ui';
import { Chips, PickField } from '../components/ec-form';
import { channelName } from '../constants/ecommerce-types';
import { useCatalog } from '../data/catalog';
import { importCardSales } from '../data/channels';
import { loadSlipOrders, packingSlipsHtml, pickList, pickListHtml } from '../data/documents';
import {
  isLate,
  loadOrdersPage,
  needsCheck,
  ORDER_FILTERS,
  orderStatusLabel,
  PAYMENT_STATUS_LABEL,
  setOrderStatus,
  useEcommerce,
  useOrdersLive,
  type EcOrder,
  type OrderFilter,
  type OrderQuery,
} from '../data/ecommerce';

const isFilter = (v: unknown): v is OrderFilter => ORDER_FILTERS.some((f) => f.id === v);
const when = (iso: string) => new Date(iso).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
type Range = 'any' | 'today' | '7' | '30' | '90';

export function EcommerceOrdersScreen() {
  const params = useLocalSearchParams<{ filter?: string }>();
  const ec = useEcommerce();
  const business = useBusiness();
  const products = useProducts();
  const catalog = useCatalog();
  const employees = useEmployees().filter((e) => !e.deletedAt);
  const [filter, setFilter] = useState<OrderFilter>(isFilter(params.filter) ? params.filter : 'all');
  const [channelId, setChannelId] = useState<string | null>(null);
  const [range, setRange] = useState<Range>('any');
  const [productId, setProductId] = useState<string | null>(null);
  const [packedBy, setPackedBy] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [orders, setOrders] = useState<EcOrder[]>([]);
  const [page, setPage] = useState(0);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notReady, setNotReady] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef(0);

  // Opened from Home's cards: use that filter.
  const [lastParam, setLastParam] = useState(params.filter);
  if (params.filter !== lastParam) {
    setLastParam(params.filter);
    if (isFilter(params.filter)) setFilter(params.filter);
  }

  const today = todayKey();
  const query: OrderQuery = {
    filter,
    channelId,
    productId,
    packedBy,
    search,
    from: range === 'any' ? null : range === 'today' ? today : addDaysKey(today, -Number(range) + 1),
    to: range === 'any' ? null : today,
  };
  const queryKey = JSON.stringify(query);

  /** Reloads every page shown so far (keeps the list where it is). */
  const reload = useCallback(async (q: OrderQuery, pages: number) => {
    const n = ++request.current;
    const results = await Promise.all(Array.from({ length: pages + 1 }, (_, p) => loadOrdersPage(q, p)));
    if (n !== request.current) return;
    setOrders(results.flatMap((r) => r.orders));
    setMore(results[results.length - 1].more);
    setError(results.find((r) => r.error)?.error ?? null);
    setNotReady(results.some((r) => r.notReady));
    setLoading(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      // Card machine sales from markets come in as "In person" orders.
      importCardSales()
        .catch(() => 0)
        .then(() => reload(JSON.parse(queryKey) as OrderQuery, page));
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [queryKey, reload]),
  );
  useOrdersLive(() => reload(query, page));

  // A new filter or search starts from the top.
  const [lastKey, setLastKey] = useState(queryKey);
  if (queryKey !== lastKey) {
    setLastKey(queryKey);
    setPage(0);
    setOrders([]);
    setLoading(true);
  }

  async function loadMore() {
    const next = page + 1;
    const n = request.current;
    const r = await loadOrdersPage(query, next);
    if (n !== request.current) return;
    setPage(next);
    setOrders((list) => [...list, ...r.orders.filter((o) => !list.some((x) => x.id === o.id))]);
    setMore(r.more);
  }

  const channelOf = (id: string | null) => {
    const c = ec.channels.find((x) => x.id === id);
    return c ? c.name || channelName(c.kind) : 'Manual';
  };

  async function bulk(action: 'packed' | 'shipped' | 'slips' | 'picklist') {
    const ids = [...selected];
    if (!ids.length) return;
    setBusy(true);
    setMessage(null);
    if (action === 'packed' || action === 'shipped') {
      const problems: string[] = [];
      for (const id of ids) {
        const e = await setOrderStatus(id, action);
        if (e) problems.push(e);
      }
      setMessage(problems.length ? `${ids.length - problems.length} updated. ${problems[0]}` : `${ids.length} order${ids.length === 1 ? '' : 's'} marked ${action}.`);
      setSelected(new Set());
      await reload(query, page);
    } else {
      const slips = await loadSlipOrders(ids);
      if (action === 'slips') await sharePdf(packingSlipsHtml(slips, business?.businessName ?? ''), 'Packing slips.pdf');
      else {
        const locationOf = (variantId: string | null) => {
          if (!variantId || catalog.locations.length === 0) return '';
          const batch = catalog.batches.find((b) => b.variantId === variantId && b.storeId);
          return catalog.locations.find((l) => l.id === batch?.storeId)?.name ?? '';
        };
        await sharePdf(pickListHtml(pickList(slips, locationOf), slips.length), 'Pick list.pdf');
      }
    }
    setBusy(false);
  }

  const filterCount = [channelId, range !== 'any' ? range : null, productId, packedBy].filter(Boolean).length;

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
      {notReady ? <Text style={s.warn}>E-commerce isn’t switched on yet: the database updates haven’t been run.</Text> : null}
      <View style={s.search}>
        <Icon name={EcIcons.search} color={C.textSecondary} size={16} />
        <TextInput value={search} onChangeText={setSearch} placeholder="Order number, customer, email, tracking" placeholderTextColor={C.textSecondary} autoCorrect={false} accessibilityLabel="Search orders" style={s.searchInput} />
      </View>
      <Pills options={ORDER_FILTERS} value={filter} onChange={setFilter} />
      <View style={s.row}>
        <Pressable onPress={() => setShowFilters(!showFilters)} accessibilityRole="button" hitSlop={6}>
          <Text style={styles.link}>{showFilters ? 'Hide filters' : `More filters${filterCount ? ` (${filterCount})` : ''}`}</Text>
        </Pressable>
        <View style={s.flex} />
        <Pressable
          onPress={() => {
            setSelecting(!selecting);
            setSelected(new Set());
          }}
          accessibilityRole="button"
          hitSlop={6}>
          <Text style={styles.link}>{selecting ? 'Done' : 'Select'}</Text>
        </Pressable>
      </View>
      {showFilters ? (
        <Card>
          <PickField label="Channel" value={channelId} options={ec.channels.map((c) => ({ id: c.id, label: c.name || channelName(c.kind) }))} onChange={setChannelId} allowNone="All channels" />
          <Chips
            options={[
              { id: 'any', label: 'Any date' },
              { id: 'today', label: 'Today' },
              { id: '7', label: '7 days' },
              { id: '30', label: '30 days' },
              { id: '90', label: '90 days' },
            ]}
            value={range}
            onChange={setRange}
          />
          <PickField label="Product" value={productId} options={products.filter((p) => !p.archived).map((p) => ({ id: p.id, label: p.name, detail: p.sku }))} onChange={setProductId} allowNone="Any product" />
          {employees.length ? <PickField label="Packed by" value={packedBy} options={employees.map((e) => ({ id: e.id, label: employeeFullName(e) }))} onChange={setPackedBy} allowNone="Anyone" /> : null}
        </Card>
      ) : null}
      {selecting ? (
        <Card>
          <Text style={s.muted}>{selected.size} selected</Text>
          <View style={styles.bulk}>
            <BulkButton label="All shown" onPress={() => setSelected(new Set(orders.map((o) => o.id)))} />
            <BulkButton label="Mark packed" onPress={() => bulk('packed')} disabled={busy || !selected.size} />
            <BulkButton label="Mark shipped" onPress={() => bulk('shipped')} disabled={busy || !selected.size} />
            <BulkButton label="Packing slips" onPress={() => bulk('slips')} disabled={busy || !selected.size} />
            <BulkButton label="Pick list" onPress={() => bulk('picklist')} disabled={busy || !selected.size} />
          </View>
        </Card>
      ) : null}
      {message ? <Text style={s.muted}>{message}</Text> : null}

      {loading ? (
        <View style={styles.loading}>
          <ActivityIndicator color={C.accent} />
        </View>
      ) : orders.length === 0 ? (
        <Card>
          <EmptyState
            icon={EcIcons.orders}
            message={filter === 'all' && !search && !filterCount ? 'No orders yet. Connect your store in More › Integrations, or add phone and in-person orders with “New”.' : 'No orders match.'}
          />
        </Card>
      ) : (
        <View style={s.listCard}>
          {orders.map((o, n) => {
            const late = isLate(o, today);
            const on = selected.has(o.id);
            return (
              <Pressable
                key={o.id}
                onPress={() =>
                  selecting
                    ? setSelected((sel) => {
                        const next = new Set(sel);
                        if (next.has(o.id)) next.delete(o.id);
                        else next.add(o.id);
                        return next;
                      })
                    : router.push({ pathname: '/ecommerce/order/[id]', params: { id: o.id } } as never)
                }
                accessibilityRole="button"
                accessibilityLabel={`Order ${o.orderNumber}, ${o.customerName || 'no name'}, ${formatMoney(o.total)}`}
                style={({ pressed }) => [styles.row, n > 0 && s.divider, pressed && s.pressed]}>
                {selecting ? <View style={[styles.check, on && styles.checkOn]}>{on ? <Icon name={{ ios: 'checkmark', android: 'check', web: 'check' }} color={C.onAccent} size={12} /> : null}</View> : null}
                <View style={s.flex}>
                  <View style={s.row}>
                    <Text style={[s.title, s.flex]} numberOfLines={1}>
                      {o.orderNumber || 'Order'} · {o.customerName || 'No name'}
                    </Text>
                    <Text style={s.title}>{formatMoney(o.total)}</Text>
                  </View>
                  <View style={[s.row, styles.meta]}>
                    <StatusTag status={o.status} late={late} label={orderStatusLabel(o)} />
                    {o.priority ? <Badge label="Express" tone="warning" /> : null}
                    {needsCheck(o) ? <Badge label="Check first" tone="danger" /> : null}
                  </View>
                  <Text style={s.small} numberOfLines={1}>
                    {[channelOf(o.channelId), when(o.placedAt), o.shippingMethod, o.paymentStatus !== 'paid' ? PAYMENT_STATUS_LABEL[o.paymentStatus] : null, o.packedByName ? `packed by ${o.packedByName}` : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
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

function BulkButton({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" style={({ pressed }) => [styles.bulkButton, disabled && styles.disabled, pressed && s.pressed]}>
      <Text style={styles.bulkText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  loading: { paddingVertical: Spacing.five },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4, paddingVertical: Spacing.three - 4, minHeight: 64 },
  meta: { marginTop: 4, flexWrap: 'wrap' },
  link: { color: C.accent, fontSize: 14, fontWeight: '700' },
  bulk: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  bulkButton: { minHeight: 36, paddingHorizontal: Spacing.three - 4, borderRadius: Radius.pill, backgroundColor: C.accentSoft, justifyContent: 'center' },
  bulkText: { color: C.accent, fontSize: 13, fontWeight: '700' },
  disabled: { opacity: 0.4 },
  check: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: C.inputBorder, alignItems: 'center', justifyContent: 'center' },
  checkOn: { backgroundColor: C.accent, borderColor: C.accent },
});
