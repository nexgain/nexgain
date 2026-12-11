import { StyleSheet, Text, View } from 'react-native';

import { InsightsPreviewCard } from '@/systems/hospitality/components/owner/insights-preview';

import { GstTile } from '@/components/owner/gst-tile';
import { ActionRow, Card, EmptyState, OwnerIcons, OwnerScreen, PageHeader, StatCard, StatGrid } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { useDocs } from '@/data/invoices';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';
import { useMoneyFeed } from '@/data/money-sorting';
import { MenuIcons, MenuItemRow } from '@/systems/hospitality/components/owner/menu-ui';
import { MoneyInsightsCard } from '@/systems/hospitality/components/owner/money-cards';
import { invoiceAmounts, paidInvoicesIn } from '@/systems/hospitality/data/invoice-status';
import { useMenuItems, useSales } from '@/systems/hospitality/data/menu';
import { useInsightsAutoRefresh } from '@/systems/hospitality/data/insights-refresh';
import { orderCounts, useFoodOrders, useHasOrdering } from '@/systems/hospitality/data/ordering';
import { addDays, dateKey, isSpecialNow, itemSales, salesIn, salesPeriods, salesTotals, specialEnded } from '@/systems/hospitality/data/sales-stats';
import { StpBanner } from '@/modules/stp';
import { InboxButton } from '@/components/messages/parts';

/** "+12%" against the period before (null when there's nothing to compare). */
function change(now: number, before: number) {
  if (before <= 0) return null;
  const pct = Math.round(((now - before) / before) * 100);
  return `${pct >= 0 ? '+' : ''}${pct}%`;
}

// The hospitality Dashboard: today's and this month's sales (and this week's,
// or for restaurants and cafes an Orders tile: "3 pending · 2 on the way", with
// a red number for unpaid supplier invoices), best sellers, today's specials,
// and quick links to record sales and edit the menu.
export default function HospitalityDashboard() {
  const business = useBusiness();
  const sales = useSales();
  const items = useMenuItems();
  const feed = useMoneyFeed();
  const now = new Date();
  const today = dateKey(now);
  const [todayP, week, month] = salesPeriods(now);

  const docs = useDocs();
  // Recorded sales plus invoices paid in the period (Catering & functions), each counted once.
  const totalsFor = (start: Date, end: Date) => {
    const t = salesTotals(salesIn(sales, start, end));
    const invoiced = paidInvoicesIn(docs, start, end).reduce((sum, d) => sum + invoiceAmounts(d).total, 0);
    return { ...t, revenue: Math.round((t.revenue + invoiced) * 100) / 100 };
  };
  const todayTotals = totalsFor(todayP.start, todayP.end);
  const sameDayLastWeek = totalsFor(addDays(todayP.start, -7), addDays(todayP.end, -7));
  const weekSales = salesIn(sales, week.start, week.end);
  const weekTotals = totalsFor(week.start, week.end);
  const lastWeekTotals = totalsFor(addDays(week.start, -7), addDays(week.end, -7));
  const monthTotals = totalsFor(month.start, month.end);
  const best = itemSales(weekSales).slice(0, 3);
  const specials = items.filter((i) => isSpecialNow(i, today));
  const ended = items.filter((i) => i.active && specialEnded(i, today));
  const hidden = items.filter((i) => !i.active).length;
  // Restaurants and cafes: orders to suppliers instead of "This week".
  const ordering = useHasOrdering();
  const counts = orderCounts(useFoodOrders());
  // The AI's insights: refreshed when new sales or expenses come in (and daily on the server).
  useInsightsAutoRefresh();

  return (
    <OwnerScreen>
      <PageHeader
        title={business?.businessName || 'Dashboard'}
        subtitle={now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
        right={<InboxButton />}
      />

      {/* Single Touch Payroll reminders (Australia only). */}
      <StpBanner />

      <StatGrid columns={3}>
        <StatCard icon={OwnerIcons.money} label="Sales today" value={formatMoney(todayTotals.revenue)} change={change(todayTotals.revenue, sameDayLastWeek.revenue)} changeLabel="vs same day last week" />
        {ordering ? (
          <StatCard
            icon={{ ios: 'shippingbox.fill', android: 'local_shipping', web: 'local_shipping' }}
            label="Orders"
            value={`${counts.pending} pending`}
            detail={`${counts.onTheWay} on the way`}
            badge={counts.unpaid}
            onPress={() => router.push({ pathname: '/hospitality/orders', params: { from: 'dashboard' } })}
            accessibilityLabel={`Orders: ${counts.pending} pending, ${counts.onTheWay} on the way${counts.unpaid ? `, ${counts.unpaid} unpaid invoice${counts.unpaid === 1 ? '' : 's'}` : ''}. Open orders.`}
          />
        ) : (
          <StatCard icon={OwnerIcons.trendingUp} label="This week" value={formatMoney(weekTotals.revenue)} change={change(weekTotals.revenue, lastWeekTotals.revenue)} changeLabel="vs last week" />
        )}
        <StatCard icon={OwnerIcons.calendar} label="Revenue this month" value={formatMoney(monthTotals.revenue)} change={null} changeLabel={`${monthTotals.itemsSold} items sold`} />
      </StatGrid>

      {/* Estimated GST this quarter (GST-registered Australian businesses only), as on the other systems. */}
      <GstTile />

      <Card>
        <View>
          <ActionRow icon={MenuIcons.sale} label="Record a sale" onPress={() => router.push('/hospitality/record-sale')} />
          <ActionRow icon={MenuIcons.day} label="End of day sales" onPress={() => router.push('/hospitality/end-of-day')} showDivider />
          <ActionRow icon={MenuIcons.plus} label="Add a menu item" onPress={() => router.push({ pathname: '/hospitality/menu-item/[id]', params: { id: 'new' } })} showDivider />
          {/* Restaurants and cafes: the existing New Order page (pick a supplier, amounts, send). */}
          {ordering && (
            <ActionRow
              icon={{ ios: 'shippingbox.fill', android: 'local_shipping', web: 'local_shipping' }}
              label="Add Order"
              onPress={() => router.push({ pathname: '/hospitality/order/[id]', params: { id: 'new' } })}
              showDivider
            />
          )}
          {/* The same Roster page as in More. */}
          <ActionRow
            icon={OwnerIcons.calendar}
            label="Roster"
            onPress={() => router.push({ pathname: '/hospitality/roster', params: { from: 'dashboard' } })}
            showDivider
          />
        </View>
      </Card>

      {/* Card payouts vs sales, delivery share, card fees, overdue invoices. */}
      {/* A preview of what the AI found; tap it to open the full Insights page. */}
      <InsightsPreviewCard />

      <MoneyInsightsCard feed={feed} />

      <Card title="Best sellers this week" icon={MenuIcons.trophy}>
        {best.length === 0 ? (
          <EmptyState icon={MenuIcons.sale} message="Once you record sales, your best sellers show here." />
        ) : (
          <View>
            {best.map((r, i) => (
              <View key={r.key} style={[styles.row, i > 0 && styles.divider]}>
                <Text style={styles.rank}>{i + 1}</Text>
                <Text style={[styles.name, styles.flex]} numberOfLines={1}>
                  {r.name}
                </Text>
                <Text style={styles.muted}>{r.quantity} sold</Text>
                <Text style={styles.amount}>{formatMoney(r.revenue)}</Text>
              </View>
            ))}
          </View>
        )}
      </Card>

      {specials.length > 0 && (
        <Card title="Specials today" icon={MenuIcons.star}>
          <View>
            {specials.map((item, i) => (
              <MenuItemRow
                key={item.id}
                item={item}
                showDivider={i > 0}
                special
                onPress={() => router.push({ pathname: '/hospitality/menu-item/[id]', params: { id: item.id } })}
              />
            ))}
          </View>
        </Card>
      )}

      {(ended.length > 0 || hidden > 0 || items.length === 0) && (
        <Card title="Your menu" icon={MenuIcons.menu}>
          {items.length === 0 && <Text style={styles.muted}>Your menu is empty. Add your items and prices on the Menu tab.</Text>}
          {ended.length > 0 && (
            <Text style={styles.warning}>
              {ended.length === 1 ? `“${ended[0].name}” is a special that has ended` : `${ended.length} specials have ended`}. Hide it or change its dates on the Menu tab.
            </Text>
          )}
          {hidden > 0 && (
            <Text style={styles.muted}>
              {hidden} item{hidden === 1 ? ' is' : 's are'} hidden (not on sale).
            </Text>
          )}
          <ActionRow
            icon={MenuIcons.menu}
            label="Open the menu"
            // from=dashboard: the Menu page shows "‹ Dashboard" to come back.
            onPress={() => router.navigate({ pathname: '/hospitality/menu-items', params: { from: 'dashboard' } })}
          />
        </Card>
      )}
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4, paddingVertical: Spacing.two, minHeight: 44 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  rank: { width: 22, color: C.accent, fontSize: 16, fontWeight: '800', textAlign: 'center' },
  name: { color: C.text, fontSize: 15, fontWeight: '600' },
  muted: { color: C.textSecondary, fontSize: 13, lineHeight: 18 },
  warning: { color: C.warning, fontSize: 13, lineHeight: 18 },
  amount: { color: C.text, fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'], minWidth: 70, textAlign: 'right' },
});
