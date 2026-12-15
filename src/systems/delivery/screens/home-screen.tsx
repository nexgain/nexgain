// NexGain Delivery & Logistics, owner: Home (/delivery/dashboard, the first tab).
//   Today's deliveries (delivered / failed / to go, with a progress bar),
//   vans out, failed parcels, revenue and profit today, a 7-day chart,
//   vans on the road (driver, progress, last seen), quick actions (Fuel, Tolls,
//   Payroll, Timesheets, Insights), the bell and an AI preview.
import { router, type Href } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { BarChart, Legend, SeriesColors } from '@/components/owner/charts';
import { Card, Icon, OwnerScreen } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useAiInsights } from '@/data/ai-insights';
import { useBusiness } from '@/data/business';
import { todayKey } from '@/data/business-time';
import { ownerNotifications, useNotifications } from '@/data/notifications';

import { DlIcons, dlStyles as st, Hero, ListRow, Progress, QuickAction, SampleBanner, Tag, Tile, Tiles } from '../components/dl-ui';
import { useDelivery } from '../data/delivery';
import { deliveryInsights } from '../data/insights';
import { money, shortDay } from '../data/numbers';
import { isMissedClockOut } from '../data/shift-logic';
import { dailySeries, dayStats, myStops } from '../data/stats';

const TONE = { high: C.danger, medium: C.warning, low: C.accent } as const;

/** "5 min ago" for a GPS time. */
function ago(iso: string, now = Date.now()) {
  const mins = Math.round((now - Date.parse(iso)) / 60_000);
  return mins < 1 ? 'just now' : mins < 60 ? `${mins} min ago` : `${Math.round(mins / 60)} h ago`;
}

export function DeliveryHomeScreen() {
  const d = useDelivery();
  const business = useBusiness();
  const ai = useAiInsights();
  const unread = ownerNotifications(useNotifications()).filter((n) => !n.read).length;
  const today = todayKey();
  const s = dayStats(d, today);
  const series = dailySeries(d, today, 7);
  const insights = deliveryInsights(d, d.sample ? [] : ai, today);
  const onRoad = d.shifts.filter((x) => !x.endedAt && !isMissedClockOut(x, d.settings.maxShiftHours));
  const go = (href: string) => () => router.push(href as Href);
  const pendingShifts = d.shifts.filter((x) => x.status === 'pending').length;

  return (
    <OwnerScreen>
      <View style={styles.top}>
        <View style={st.flex}>
          <Text style={styles.hello}>{business?.businessName ?? 'Today'}</Text>
          <Text style={st.muted}>{new Date().toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' })}</Text>
        </View>
        <Pressable onPress={() => router.navigate({ pathname: '/delivery/alerts', params: { from: 'menu' } } as Href)} accessibilityRole="button" accessibilityLabel={unread ? `Notifications, ${unread} new` : 'Notifications'} style={styles.bell}>
          <Icon name={DlIcons.bell} color={C.text} size={18} />
          {unread ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{unread > 9 ? '9+' : unread}</Text>
            </View>
          ) : null}
        </Pressable>
      </View>
      {d.sample ? <SampleBanner onSettings={go('/delivery/settings')} /> : null}

      <Hero label="Today’s deliveries" value={`${s.delivered} / ${s.total}`} sub={`${s.progress}% done · ${s.onBoard} on the road · ${s.atDepot} at the depot`}>
        <Progress value={s.progress} color={C.onAccent} track="rgba(255,255,255,0.3)" />
      </Hero>

      <Tiles columns={4}>
        <Tile label="Vans out" value={String(s.vansOut)} sub={`${s.driversOn} driver${s.driversOn === 1 ? '' : 's'} on`} onPress={go('/delivery/live-map')} />
        <Tile label="Failed" value={String(s.failed)} tone={s.failed ? 'danger' : undefined} onPress={go('/delivery/calendar')} />
        <Tile label="Revenue today" value={money(s.revenue)} onPress={go('/delivery/reports')} />
        <Tile label="Profit today" value={money(s.profit)} tone={s.profit < 0 ? 'danger' : 'ok'} sub={`Costs ${money(s.costs)}`} onPress={go('/delivery/reports')} />
      </Tiles>

      <View style={styles.quick}>
        <QuickAction icon={DlIcons.fuel} label="Fuel" onPress={go('/delivery/fuel')} />
        <QuickAction icon={DlIcons.toll} label="Tolls" onPress={go('/delivery/tolls')} />
        <QuickAction icon={DlIcons.money} label="Payroll" onPress={go('/delivery/payroll')} />
        <QuickAction icon={DlIcons.clock} label="Timesheets" onPress={go('/delivery/timesheets')} badge={pendingShifts} />
        <QuickAction icon={DlIcons.sparkles} label="Insights" onPress={go('/delivery/insights')} badge={insights.filter((i) => i.severity === 'high').length} />
      </View>

      <Card
        title="AI insights"
        icon={DlIcons.sparkles}
        right={
          <Pressable onPress={go('/delivery/insights')} accessibilityRole="button" hitSlop={8}>
            <Text style={st.link}>See all ({insights.length})</Text>
          </Pressable>
        }>
        {insights.length === 0 ? (
          <Text style={st.muted}>All good. Nothing needs you right now.</Text>
        ) : (
          insights.slice(0, 3).map((i, n) => (
            <Pressable key={i.id} onPress={go(i.href ?? '/delivery/insights')} accessibilityRole="button" style={({ pressed }) => [styles.insight, n > 0 && st.divider, pressed && st.pressed]}>
              <View style={[styles.dot, { backgroundColor: TONE[i.severity] }]} />
              <View style={st.flex}>
                <Text style={st.title}>{i.title}</Text>
                <Text style={st.muted} numberOfLines={2}>
                  {i.detail}
                </Text>
              </View>
            </Pressable>
          ))
        )}
        <Pressable onPress={go('/delivery/ai')} accessibilityRole="button" style={({ pressed }) => [styles.ask, pressed && st.pressed]}>
          <Icon name={DlIcons.sparkles} color={C.accent} size={16} />
          <Text style={st.link}>Ask the AI Assistant</Text>
        </Pressable>
      </Card>

      <Card title="Last 7 days" icon={DlIcons.chart}>
        <BarChart
          categories={series.keys.map((k) => shortDay(k).split(' ')[0])}
          series={[
            { name: 'Revenue', color: SeriesColors[0], values: series.revenue },
            { name: 'Costs', color: SeriesColors[1], values: series.costs },
          ]}
          formatValue={(v) => money(v)}
          emptyMessage="Revenue shows here once parcels are delivered for clients with rates."
        />
        <Legend
          items={[
            { name: 'Revenue', color: SeriesColors[0] },
            { name: 'Costs (wages, subbies, fuel, tolls)', color: SeriesColors[1] },
          ]}
        />
      </Card>

      <Card title="Vans on the road" icon={DlIcons.truck} right={<Text style={st.link} onPress={go('/delivery/live-map')}>Map</Text>}>
        {onRoad.length === 0 ? (
          <Text style={st.muted}>Nobody is clocked in right now.</Text>
        ) : (
          <View>
            {onRoad.map((sh, i) => {
              const driver = d.drivers.find((x) => x.employeeId === sh.employeeId);
              const stops = myStops(d, sh.employeeId, today);
              const done = stops.filter((p) => p.status === 'delivered' || p.status === 'failed').length;
              const loc = d.locations.find((l) => l.employeeId === sh.employeeId);
              const van = d.vans.find((v) => v.id === sh.vanId);
              return (
                <ListRow
                  key={sh.id}
                  first={i === 0}
                  icon={DlIcons.truck}
                  title={`${van?.name ?? 'No van'} · ${driver?.name ?? 'Driver'}`}
                  detail={`${done}/${stops.length} stops${loc ? ` · seen ${ago(loc.at)}` : ''}${sh.breaks.some((b) => !b.end) ? ' · on a break' : ''}`}
                  right={stops.length && done === stops.length ? <Tag text="Done" tone="success" /> : undefined}
                  onPress={go(`/delivery/driver/${sh.employeeId}`)}
                />
              );
            })}
          </View>
        )}
      </Card>

      <Card title="Coming in" icon={DlIcons.calendar}>
        {d.inbound.filter((x) => x.status === 'expected').length === 0 ? (
          <Text style={st.muted}>No deliveries expected at the depot.</Text>
        ) : (
          d.inbound
            .filter((x) => x.status === 'expected')
            .slice(0, 3)
            .map((x) => (
              <Text key={x.id} style={st.body}>
                {shortDay(x.expectedOn)}
                {x.expectedTime ? ` ${x.expectedTime}` : ''} · {d.clients.find((c) => c.id === x.clientId)?.name ?? 'Delivery'} · {x.parcelCount} parcels
              </Text>
            ))
        )}
      </Card>
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  hello: { color: C.text, fontSize: 24, fontWeight: '800' },
  bell: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: -2, right: -2, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: C.danger, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  badgeText: { color: C.onAccent, fontSize: 10, fontWeight: '800' },
  quick: { flexDirection: 'row', gap: Spacing.two, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: Radius.large, padding: Spacing.three - 4 },
  insight: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.two, paddingVertical: Spacing.two },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 6 },
  ask: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: Spacing.two },
});
