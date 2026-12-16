// NexGain E-commerce: the owner's Home.
//   Today / This week / This month: revenue, real profit, orders, average
//   order value and units sold (from cached daily totals, one database call).
//   Real profit = after product costs, fees, shipping, packaging, write-offs,
//   ad spend and expenses. Cards: orders to pack & ship, late orders, low
//   stock, supplier deliveries due, unanswered customer messages, ad spend vs
//   profit, overdue wholesale invoices, tasks due, AI insights.
//   The team inbox button (top right) and quick actions.
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { GstTile } from '@/components/owner/gst-tile';
import { InboxButton } from '@/components/messages/parts';
import { OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useAiInsights, type AiInsight } from '@/data/ai-insights';
import { useBusiness } from '@/data/business';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';
import { StpBanner } from '@/modules/stp';

import { EcIcons, ecStyles as s, Hero, InfoCard, Pills, QuickAction, Tile, Tiles } from '../components/ec-ui';
import { channelName } from '../constants/ecommerce-types';
import { EMPTY_DASHBOARD, loadDashboard, useEcommerce, useOrdersLive, type Dashboard, type DashPeriod } from '../data/ecommerce';

const PERIODS: { id: DashPeriod; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'This week' },
  { id: 'month', label: 'This month' },
];
const PERIOD_WORD: Record<DashPeriod, string> = { today: 'today', week: 'this week', month: 'this month' };

const greeting = (d: Date) => (d.getHours() < 12 ? 'Good morning' : d.getHours() < 17 ? 'Good afternoon' : 'Good evening');
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const go = (path: string, params?: Record<string, string>) => () => router.push((params ? { pathname: path, params } : path) as never);

export function EcommerceHomeScreen() {
  const business = useBusiness();
  const ec = useEcommerce();
  const [period, setPeriod] = useState<DashPeriod>('today');
  const [dash, setDash] = useState<Dashboard>(EMPTY_DASHBOARD);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notReady, setNotReady] = useState(false);
  const now = new Date();
  const firstName = (business?.ownerName ?? '').split(' ')[0];

  const refresh = useCallback((p: DashPeriod) => {
    loadDashboard(p).then((r) => {
      setDash(r.data);
      setError(r.error);
      setNotReady(r.notReady);
      setLoading(false);
    });
  }, []);

  // Fresh each time Home opens, when the period changes, and when an order comes in.
  useFocusEffect(
    useCallback(() => {
      refresh(period);
    }, [period, refresh]),
  );
  useOrdersLive(() => refresh(period));

  function choose(p: DashPeriod) {
    setPeriod(p);
    setLoading(true);
  }

  const sellingOn = ec.channels.filter((c) => c.kind !== 'manual');
  const word = PERIOD_WORD[period];

  return (
    <OwnerScreen>
      <PageHeader
        title={firstName ? `${greeting(now)}, ${firstName}` : greeting(now)}
        subtitle={business?.businessName || now.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' })}
        right={<InboxButton />}
      />
      {notReady || ec.notReady ? <Text style={s.warn}>E-commerce isn’t switched on yet: the database update hasn’t been run.</Text> : null}
      {/* Single Touch Payroll reminders (Australia, businesses with staff). */}
      {ec.settings.hasStaff ? <StpBanner /> : null}

      <Pills options={PERIODS} value={period} onChange={choose} />
      {loading ? (
        <View style={styles.loading}>
          <ActivityIndicator color={C.accent} />
        </View>
      ) : (
        <>
          <Hero
            label={`Revenue ${word}`}
            value={formatMoney(dash.revenue, { cents: false })}
            sub={`${plural(dash.orders, 'order')} · ${plural(dash.units, 'unit')} sold`}
          />
          <Tiles columns={2}>
            <Tile
              label="Real profit"
              value={formatMoney(dash.profit, { cents: false })}
              sub={dash.costsKnown ? 'After costs, fees, shipping, ads & expenses' : 'Add product costs for real profit'}
              warn={dash.profit < 0}
              onPress={go('/ecommerce/profit')}
            />
            <Tile label="Orders" value={String(dash.orders)} onPress={() => router.navigate('/ecommerce/orders' as never)} />
            <Tile label="Average order" value={formatMoney(dash.averageOrder)} />
            <Tile label="Units sold" value={String(dash.units)} />
          </Tiles>
        </>
      )}
      {error ? <Text style={s.danger}>{error}</Text> : null}

      <Text style={s.section}>Needs doing</Text>
      <InfoCard
        icon={EcIcons.orders}
        title="Orders to pack & ship"
        detail={dash.toShip > 0 ? `${plural(dash.toShip, 'paid order')} waiting to go out` : 'Nothing waiting. New orders show here straight away.'}
        count={dash.toShip}
        onPress={() => router.navigate({ pathname: '/ecommerce/orders', params: { filter: 'to_ship' } } as never)}
      />
      {dash.late > 0 ? (
        <InfoCard
          icon={EcIcons.warning}
          title="Late or stuck orders"
          detail={`${plural(dash.late, 'order')} past the ship-by date (${plural(ec.settings.shipWithinDays, 'day')} after ordering)`}
          count={dash.late}
          tone="danger"
          onPress={() => router.navigate({ pathname: '/ecommerce/orders', params: { filter: 'late' } } as never)}
        />
      ) : null}
      <InfoCard
        icon={EcIcons.stock}
        title="Low stock"
        detail={dash.lowStock > 0 ? `${plural(dash.lowStock, 'item')} at or below the low-stock level` : dash.products > 0 ? 'Everything is above its low-stock level.' : 'Add products to track their stock.'}
        count={dash.lowStock}
        tone={dash.lowStock > 0 ? 'warning' : 'accent'}
        onPress={() => router.navigate('/ecommerce/products' as never)}
      />
      <InfoCard
        icon={EcIcons.truck}
        title="Supplier deliveries due"
        detail={dash.deliveriesDue > 0 ? `${plural(dash.deliveriesDue, 'purchase order')} due in the next 7 days` : 'No deliveries due this week.'}
        count={dash.deliveriesDue}
        onPress={go('/ecommerce/suppliers')}
      />
      <InfoCard
        icon={EcIcons.chat}
        title="Unanswered customer messages"
        detail={dash.unanswered > 0 ? `${plural(dash.unanswered, 'customer')} waiting for a reply` : 'All caught up.'}
        count={dash.unanswered}
        tone={dash.unanswered > 0 ? 'warning' : 'accent'}
        onPress={go('/ecommerce/customer-inbox')}
      />
      <InfoCard
        icon={EcIcons.ads}
        title="Ad spend vs profit"
        detail={
          dash.adSpend > 0
            ? `${formatMoney(dash.adSpend, { cents: false })} on ads ${word}; profit before ads ${formatMoney(dash.profit + dash.adSpend, { cents: false })}`
            : 'Connect Meta ads to compare spend with real profit.'
        }
        tone={dash.adSpend > 0 && dash.profit < 0 ? 'danger' : 'accent'}
        onPress={go('/ecommerce/ads')}
      />
      {dash.overdueInvoices > 0 ? (
        <InfoCard icon={EcIcons.purchase} title="Wholesale invoices overdue" detail={`${plural(dash.overdueInvoices, 'invoice')} past the due date`} count={dash.overdueInvoices} tone="danger" onPress={go('/ecommerce/wholesale', { tab: 'orders' })} />
      ) : null}
      {dash.tasksDue > 0 ? (
        <InfoCard icon={EcIcons.box} title="Tasks due" detail={`${plural(dash.tasksDue, 'task')} due today or overdue`} count={dash.tasksDue} tone="warning" onPress={go('/ecommerce/tasks')} />
      ) : null}

      {sellingOn.length > 0 && dash.connected === 0 ? (
        <Pressable onPress={go('/ecommerce/integrations')} accessibilityRole="button" style={({ pressed }) => [s.card, pressed && s.pressed]}>
          <Text style={s.title}>Where you sell</Text>
          <Text style={s.muted}>
            {sellingOn.map((c) => c.name || channelName(c.kind)).join(', ')}. Connect your Shopify store in Integrations so its orders and stock sync by themselves. Other channels: add orders by hand for now.
          </Text>
        </Pressable>
      ) : null}

      <EcAttentionCard dash={dash} />

      <Text style={s.section}>Quick actions</Text>
      <View style={styles.quick}>
        <QuickAction icon={EcIcons.products} label="Add product" onPress={go('/ecommerce/new-product')} />
        <QuickAction icon={EcIcons.cart} label="New order" onPress={go('/ecommerce/new-order')} />
        <QuickAction icon={EcIcons.purchase} label="New purchase order" onPress={go('/ecommerce/new-purchase-order')} />
        <QuickAction icon={EcIcons.discount} label="Create discount" onPress={go('/ecommerce/new-discount')} />
        <QuickAction icon={EcIcons.sparkles} label="Ask AI" onPress={() => router.navigate('/ecommerce/ai' as never)} />
      </View>
      <GstTile />
    </OwnerScreen>
  );
}

const ORDER = { high: 0, medium: 1, low: 2 } as const;
const TONE = { high: C.danger, medium: C.warning, low: C.accent } as const;

/** Simple checks shown until the AI has looked at the business (or when it found nothing). */
export function quickChecks(d: Dashboard): string[] {
  const out: string[] = [];
  if (d.late > 0) out.push(`${plural(d.late, 'order is', 'orders are')} late. Ship them or let the customers know.`);
  if (d.lowStock > 0) out.push(`${plural(d.lowStock, 'item is', 'items are')} low on stock. Reorder before they sell out.`);
  if (d.products === 0) out.push('Add your products so NexGain can track stock and work out real profit.');
  else if (!d.costsKnown && d.orders > 0) out.push('Add what each product costs you, so your profit is real profit.');
  return out;
}

/** "AI insights": the most urgent things the AI found (reused from AI Insights), or Home's quick checks. */
function EcAttentionCard({ dash }: { dash: Dashboard }) {
  const all = [...useAiInsights()].sort((a: AiInsight, b: AiInsight) => ORDER[a.severity] - ORDER[b.severity] || b.firstSeenAt.localeCompare(a.firstSeenAt));
  const shown = all.slice(0, 3);
  const open = () => router.navigate('/ecommerce/insights' as never);
  const checks = quickChecks(dash);
  if (shown.length === 0 && checks.length === 0) return null;
  return (
    <View style={styles.card}>
      <View style={s.row}>
        <Text style={[s.section, s.flex, styles.heading]}>AI insights</Text>
        <Pressable onPress={open} accessibilityRole="button" hitSlop={8}>
          <Text style={styles.link}>{all.length ? `See all (${all.length})` : 'Open'}</Text>
        </Pressable>
      </View>
      {shown.length > 0
        ? shown.map((i, n) => (
            <Pressable key={i.id} onPress={open} accessibilityRole="button" style={({ pressed }) => [styles.item, n > 0 && s.divider, pressed && s.pressed]}>
              <View style={[styles.dot, { backgroundColor: TONE[i.severity] }]} />
              <View style={s.flex}>
                <Text style={s.title}>{i.title}</Text>
                <Text style={s.muted} numberOfLines={2}>
                  {i.summary}
                </Text>
              </View>
            </Pressable>
          ))
        : checks.map((text, n) => (
            <View key={text} style={[styles.item, n > 0 && s.divider]}>
              <View style={[styles.dot, { backgroundColor: C.accent }]} />
              <Text style={[s.body, s.flex]}>{text}</Text>
            </View>
          ))}
    </View>
  );
}

const styles = StyleSheet.create({
  loading: { paddingVertical: Spacing.five },
  quick: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  card: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: Radius.large, paddingHorizontal: Spacing.three, paddingTop: Spacing.three - 4, paddingBottom: Spacing.one },
  heading: { marginTop: 0 },
  link: { color: C.accent, fontSize: 14, fontWeight: '700' },
  item: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.two, paddingVertical: Spacing.three - 4 },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 6 },
});
