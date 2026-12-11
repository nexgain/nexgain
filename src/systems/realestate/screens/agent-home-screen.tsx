// NexGain Real Estate, agent side: Home (/realestate/home).
//   Active listings   For sale + Under offer + Under contract (tap: the list)
//   Sold              This month / This year toggle (tap: address, sale price,
//                     sold date, settlement date, commission)
//   Lease             For lease and Leased (tap: rent per week, lease dates)
//   Commission        Owed (pending settlement, or payable but not paid yet) and
//                     Paid this year (tap: the breakdown per property)
//   Today's schedule  the next open homes and appointments
//   Clock in / out    only for staff paid by the hour (salary / wage only, hourly).
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Avatar, Card, EmployeeScreen, Icon, IconBadge, Icons } from '@/components/employee/ui';
import { EmployeeColors as E } from '@/constants/employee-theme';
import { Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { clockIn, clockOut, useClockSessions } from '@/data/clock-records';
import { employeeInitials, useCurrentEmployee } from '@/data/current-employee';
import { isContractor } from '@/data/employees';
import { employeeNotifications, useNotifications } from '@/data/notifications';
import { formatMoney, hoursInPeriod, usePayslipRecords } from '@/data/payroll';
import { useShifts } from '@/data/shifts';
import { router } from '@/lib/nav';

import { agentStats } from '../data/agent-stats';
import { dayKey, financialYearRange } from '../data/numbers';
import { commissionApproved } from '../data/pay-period';
import { PAY_TYPE_LABEL, useRealEstate } from '../data/realestate';
import { calendarItems } from './event-screens';
import { agentMissingText, useMyAgent, useMyRecord } from './listing-edit-screen';
import { scheduleOf, ShiftCard } from './my-shifts-screen';
import { InboxButton } from '@/components/messages/parts';

const BELL = { ios: 'bell.fill', android: 'notifications', web: 'notifications' } as const;
const go = (kind: string, range?: string) => () => router.push({ pathname: '/realestate/agent-list', params: range ? { kind, range } : { kind } } as never);

function greetingFor(date: Date) {
  const hour = date.getHours();
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

export function AgentHomeScreen() {
  const re = useRealEstate();
  const me = useCurrentEmployee();
  const agent = useMyAgent();
  const record = useMyRecord();
  const shifts = useShifts();
  const business = useBusiness();
  usePayslipRecords();
  const unread = employeeNotifications(useNotifications(), me?.id ?? null).filter((n) => !n.read).length;
  const [range, setRange] = useState<'month' | 'year'>('month');
  const now = new Date();
  const fy = financialYearRange(now, business?.financialYearStartMonth ?? 7);

  const header = (
    <View style={styles.header}>
      <View style={styles.flex}>
        <Text style={styles.greeting}>
          {greetingFor(now)}
          {me ? `, ${me.firstName}` : ''}
        </Text>
        <Text style={styles.sub}>{now.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' })}</Text>
      </View>
      {/* Messages: the red badge shows unread messages and alerts. */}
      <InboxButton />
      <Pressable onPress={() => router.navigate('/realestate/notifications' as never)} accessibilityRole="button" accessibilityLabel={unread ? `Notifications, ${unread} new` : 'Notifications'} hitSlop={8} style={styles.bell}>
        <Icon name={BELL} color={E.text} size={20} />
        {unread > 0 ? (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{unread > 9 ? '9+' : unread}</Text>
          </View>
        ) : null}
      </Pressable>
      <Pressable onPress={() => router.navigate('/realestate/me' as never)} accessibilityLabel="Open profile">
        <Avatar initials={employeeInitials(me)} size={44} />
      </Pressable>
    </View>
  );

  // Staff (Group B): their shifts instead of listings and commission.
  if (record && record.workerGroup === 'staff' && me) {
    const sched = scheduleOf(shifts, me.id, now);
    const next = sched.week[0] ?? sched.later[0];
    const hourlyStaff = record.payType === 'casual' || me.payType === 'hourly';
    return (
      <EmployeeScreen>
        {header}
        <Text style={styles.role}>
          {record.role} · {PAY_TYPE_LABEL[record.payType]}
        </Text>
        <View style={styles.rowBetween}>
          <Text style={styles.cardTitle}>Today’s shifts</Text>
          <Pressable onPress={() => router.navigate('/realestate/my-shifts' as never)} accessibilityRole="button" hitSlop={8}>
            <Text style={styles.link}>My Schedule</Text>
          </Pressable>
        </View>
        {sched.today.length === 0 ? (
          <Card style={styles.pad}>
            <Text style={styles.muted}>No shifts today.</Text>
          </Card>
        ) : (
          sched.today.map((sh) => <ShiftCard key={sh.id} shift={sh} />)
        )}
        {next ? (
          <>
            <Text style={styles.cardTitle}>Next shift</Text>
            <ShiftCard shift={next} showDay />
          </>
        ) : null}
        {hourlyStaff ? <ClockCard employeeId={me.id} /> : null}
      </EmployeeScreen>
    );
  }

  if (!agent) {
    return (
      <EmployeeScreen>
        {header}
        <Card style={styles.pad}>
          <Text style={styles.cardTitle}>{!re.loaded ? 'Loading…' : re.notReady ? 'Almost ready' : 'Not an active agent'}</Text>
          {re.loaded ? <Text style={styles.muted}>{agentMissingText(re)}</Text> : null}
        </Card>
        {me && !isContractor(me) && me.payType === 'hourly' ? <ClockCard employeeId={me.id} /> : null}
      </EmployeeScreen>
    );
  }

  const stats = agentStats(re, agent.id, { fyStart: fy.startDate, approved: commissionApproved(re.agents) });
  const sold = range === 'month' ? stats.soldMonth : stats.soldYear;
  const today = dayKey(now);
  const upcoming = calendarItems(
    re.events.filter((e) => e.agentId === agent.id && !e.done),
    re.listings.filter((l) => l.agentId === agent.id || l.secondAgentId === agent.id),
    (id) => re.listings.find((l) => l.id === id)?.address,
  )
    .filter((x) => x.day >= today && (x.eventId === null || new Date(re.events.find((e) => e.id === x.eventId)?.endsAt ?? x.at) >= now))
    .slice(0, 4);
  const hourly = agent.payType === 'wage' && me?.payType === 'hourly';
  const paysCommission = agent.payType !== 'wage' || agent.leaseBonus > 0 || agent.managementBonus > 0;

  return (
    <EmployeeScreen>
      {header}
      <Text style={styles.role}>
        {agent.role} · {PAY_TYPE_LABEL[agent.payType]}
      </Text>

      <View style={styles.row2}>
        <Tile label="Active listings" value={String(stats.active.length)} sub="For sale, under offer or contract" onPress={go('active')} />
        <Pressable onPress={go('sold', range)} accessibilityRole="button" style={({ pressed }) => [styles.tile, pressed && styles.pressed]}>
          <View style={styles.toggle}>
            {(['month', 'year'] as const).map((r) => (
              <Pressable key={r} onPress={() => setRange(r)} accessibilityRole="tab" accessibilityState={{ selected: range === r }} hitSlop={4} style={[styles.toggleItem, range === r && styles.toggleOn]}>
                <Text style={[styles.toggleText, range === r && styles.toggleTextOn]}>{r === 'month' ? 'This month' : 'This year'}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.tileLabel}>Sold</Text>
          <Text style={styles.tileValue}>{sold.length}</Text>
        </Pressable>
      </View>

      <Card style={styles.pad}>
        <Text style={styles.cardTitle}>Lease</Text>
        <View style={styles.row2}>
          <Mini label="For lease" value={String(stats.forLease.length)} onPress={go('for_lease')} />
          <Mini label="Leased" value={String(stats.leased.length)} onPress={go('leased')} />
        </View>
      </Card>

      {paysCommission ? (
        <Pressable onPress={go('commission')} accessibilityRole="button" style={({ pressed }) => pressed && styles.pressed}>
          <Card style={styles.pad}>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>Commission</Text>
              <Icon name={Icons.chevron} color={E.textMuted} size={14} />
            </View>
            <View style={styles.row2}>
              <View style={styles.flex}>
                <Text style={styles.tileLabel}>Owed</Text>
                <Text style={styles.money}>{formatMoney(stats.owedAllTotal, { cents: false })}</Text>
                {stats.pendingTotal > 0 ? <Text style={styles.muted}>{formatMoney(stats.pendingTotal, { cents: false })} pending settlement</Text> : null}
              </View>
              <View style={styles.flex}>
                <Text style={styles.tileLabel}>Paid this year</Text>
                <Text style={styles.money}>{formatMoney(stats.paidYearTotal, { cents: false })}</Text>
              </View>
            </View>
          </Card>
        </Pressable>
      ) : null}

      <Card style={styles.pad}>
        <View style={styles.rowBetween}>
          <Text style={styles.cardTitle}>Today’s schedule</Text>
          <Pressable onPress={() => router.navigate('/realestate/my-schedule' as never)} accessibilityRole="button" hitSlop={8}>
            <Text style={styles.link}>See all</Text>
          </Pressable>
        </View>
        {upcoming.length === 0 ? (
          <Text style={styles.muted}>Nothing coming up. Add open homes and appointments on the Schedule tab.</Text>
        ) : (
          upcoming.map((x, i) => (
            <Pressable
              key={x.id}
              onPress={() =>
                x.eventId
                  ? router.push({ pathname: '/realestate/my-event/[id]', params: { id: x.eventId } } as never)
                  : x.listingId
                    ? router.push({ pathname: '/realestate/my-listing/[id]', params: { id: x.listingId } } as never)
                    : undefined
              }
              accessibilityRole="button"
              style={[styles.event, i > 0 && styles.divider]}>
              <IconBadge name={Icons.calendar} />
              <View style={styles.flex}>
                <Text style={styles.eventTitle}>{x.title}</Text>
                <Text style={styles.muted}>
                  {x.day === today ? 'Today' : new Date(`${x.day}T00:00:00`).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })} · {x.time}
                  {x.detail ? ` · ${x.detail}` : ''}
                </Text>
              </View>
            </Pressable>
          ))
        )}
      </Card>

      {hourly && me ? <ClockCard employeeId={me.id} /> : null}
    </EmployeeScreen>
  );
}

function Tile({ label, value, sub, onPress }: { label: string; value: string; sub?: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.tile, pressed && styles.pressed]}>
      <Text style={styles.tileLabel}>{label}</Text>
      <Text style={styles.tileValue}>{value}</Text>
      {sub ? <Text style={styles.muted}>{sub}</Text> : null}
    </Pressable>
  );
}

function Mini({ label, value, onPress }: { label: string; value: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.mini, pressed && styles.pressed]}>
      <Text style={styles.tileLabel}>{label}</Text>
      <Text style={styles.tileValue}>{value}</Text>
    </Pressable>
  );
}

function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/** Clock in / out (staff paid by the hour). The same clock records as every system's payroll. */
function ClockCard({ employeeId }: { employeeId: string }) {
  const now = useNow();
  const sessions = useClockSessions().filter((s) => s.employeeId === employeeId);
  const current = sessions.at(-1)?.end === null ? sessions.at(-1) : undefined;
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const worked = hoursInPeriod(sessions, employeeId, { start: todayStart, end: now }, now);
  const h = Math.floor(worked);
  const m = Math.floor((worked - h) * 60);
  return (
    <Card style={styles.pad}>
      <Text style={styles.cardTitle}>{current ? 'Currently working' : 'Not clocked in'}</Text>
      <Text style={styles.muted}>
        {current ? `Started at ${current.start.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · ` : ''}Today: {h}h {m}m
      </Text>
      <Pressable
        onPress={() => (current ? clockOut(employeeId, new Date()) : clockIn(employeeId, new Date()))}
        accessibilityRole="button"
        style={({ pressed }) => [styles.clock, current ? styles.clockOut : styles.clockIn, pressed && styles.pressed]}>
        <Text style={styles.clockText}>{current ? 'Clock Out' : 'Clock In'}</Text>
      </Pressable>
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4, marginBottom: Spacing.one },
  greeting: { color: E.text, fontSize: 24, fontWeight: '800' },
  sub: { color: E.textSecondary, fontSize: 14 },
  role: { color: E.textSecondary, fontSize: 13 },
  bell: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: E.card, borderWidth: 1, borderColor: E.border },
  badge: { position: 'absolute', top: 4, right: 4, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: E.danger, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: E.onPrimary, fontSize: 11, fontWeight: '800' },
  row2: { flexDirection: 'row', gap: Spacing.three - 4 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  tile: { flex: 1, backgroundColor: E.card, borderWidth: 1, borderColor: E.border, borderRadius: Radius.large, padding: Spacing.three, gap: 2 },
  mini: { flex: 1, backgroundColor: E.background, borderRadius: Radius.medium, padding: Spacing.three - 4 },
  tileLabel: { color: E.textSecondary, fontSize: 13, fontWeight: '600' },
  tileValue: { color: E.text, fontSize: 28, fontWeight: '800' },
  money: { color: E.text, fontSize: 22, fontWeight: '800' },
  muted: { color: E.textSecondary, fontSize: 13, lineHeight: 18 },
  pad: { padding: Spacing.three, gap: Spacing.two },
  cardTitle: { color: E.text, fontSize: 16, fontWeight: '700' },
  link: { color: E.primary, fontSize: 14, fontWeight: '700' },
  toggle: { flexDirection: 'row', borderRadius: Radius.pill, backgroundColor: E.background, padding: 2, alignSelf: 'flex-start', marginBottom: 4 },
  toggleItem: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: Radius.pill },
  toggleOn: { backgroundColor: E.primary },
  toggleText: { color: E.textSecondary, fontSize: 11, fontWeight: '700' },
  toggleTextOn: { color: E.onPrimary },
  event: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4, paddingVertical: Spacing.two },
  eventTitle: { color: E.text, fontSize: 15, fontWeight: '600' },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: E.divider },
  clock: { minHeight: 48, borderRadius: Radius.medium, alignItems: 'center', justifyContent: 'center', marginTop: Spacing.one },
  clockIn: { backgroundColor: E.primary },
  clockOut: { backgroundColor: E.danger },
  clockText: { color: E.onPrimary, fontSize: 16, fontWeight: '700' },
  pressed: { opacity: 0.7 },
});
