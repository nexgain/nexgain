import { type Href } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { GstTile } from '@/components/owner/gst-tile';
import { ActionRow, Card, EmptyState, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { quarterOf, gstTotals, useGstQuarter, formatDay } from '@/data/gst';
import { formatMoney } from '@/data/payroll';
import { useShifts } from '@/data/shifts';
import { businessUsesGst } from '@/data/super-rules';
import { router } from '@/lib/nav';
import { InsightsPreviewCard } from '@/systems/hospitality/components/owner/insights-preview';
import { useInsightsAutoRefresh } from '@/systems/hospitality/data/insights-refresh';
import { useHospitalityLoaded } from '@/systems/hospitality/data/menu';
import { HourChart, LeisureIcons, Line, SplitBar, TypeRows } from '@/systems/leisure/components/owner/leisure-ui';
import { datesText, upcomingHolidays, whenText } from '@/systems/leisure/data/holidays';
import { changeText, dateKey, hourLabel, staffOnAt } from '@/systems/leisure/data/sales';
import { useLeisureNumbers } from '@/systems/leisure/data/use-numbers';
import { StpBanner } from '@/modules/stp';
import { InboxButton } from '@/components/messages/parts';

// The Entertainment & Leisure Home screen: today's income (vs the same day
// last week), guests, this week's profit and wages as a % of income; quick
// actions; where today's money came from (by sales type); the busiest times
// today with the staff rostered at the peak; and what the AI noticed (supplier
// price rises, quiet nights with high wages, GST to set aside, holidays coming up).
export default function LeisureHome() {
  const business = useBusiness();
  const loaded = useHospitalityLoaded();
  const now = new Date();
  const today = useLeisureNumbers('today', now);
  const week = useLeisureNumbers('week', now);
  const shifts = useShifts();
  const todayKey = dateKey(now);
  const staffAtPeak = today.peak === null ? null : staffOnAt(shifts, todayKey, today.peak);
  const staffToday = new Set(shifts.filter((s) => s.date === todayKey).flatMap((s) => s.employeeIds)).size;
  const holidays = upcomingHolidays(now, 45, business?.country ?? 'AU').slice(0, 3);
  const usesGst = businessUsesGst(business);
  const quarter = quarterOf(now);
  const gst = useGstQuarter(quarter);
  const gstToSetAside = usesGst && gst.status === 'ready' ? gstTotals(gst.items).toPay : null;
  // The AI's insights: refreshed when new sales or expenses come in (and daily on the server).
  useInsightsAutoRefresh();

  const vsLastWeek = changeText(today.income, today.previousIncome);

  return (
    <OwnerScreen>
      <PageHeader
        title={business?.businessName || 'Home'}
        subtitle={now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
        right={<InboxButton />}
      />

      {/* Single Touch Payroll reminders (Australia only). */}
      <StpBanner />

      {/* The big card: today's money at a glance. */}
      <View style={styles.hero} accessible accessibilityLabel={`Income today ${formatMoney(today.income)}${vsLastWeek ? `, ${vsLastWeek} on the same day last week` : ''}`}>
        <Text style={styles.heroLabel}>Income today so far</Text>
        <Text style={styles.heroValue}>{formatMoney(today.income)}</Text>
        <Text style={styles.heroSub}>
          {vsLastWeek ? `${vsLastWeek} vs the same day last week (${formatMoney(today.previousIncome)})` : today.previousIncome > 0 ? `Same day last week: ${formatMoney(today.previousIncome)}` : 'Nothing to compare with yet'}
        </Text>
        <View style={styles.heroGrid}>
          <HeroStat label="Guests today" value={today.guests > 0 ? String(today.guests) : '—'} />
          <HeroStat label="Profit this week" value={formatMoney(week.profit)} tone={week.profit < 0 ? 'bad' : undefined} />
          <HeroStat label="Wages vs income (week)" value={week.wagesPercent === null ? '—' : `${week.wagesPercent}%`} tone={week.wagesPercent !== null && week.wagesPercent > 35 ? 'warn' : undefined} />
        </View>
      </View>

      {/* Estimated GST this quarter (GST-registered Australian businesses only), as on the other systems. */}
      <GstTile />

      <Card>
        <View>
          <ActionRow icon={LeisureIcons.sale} label="Record sale" onPress={() => router.push('/leisure/record-sale' as Href)} />
          <ActionRow icon={OwnerIcons.receipt} label="Add expense" onPress={() => router.push('/leisure/expenses/edit' as Href)} showDivider />
          <ActionRow
            icon={LeisureIcons.roster}
            label={staffToday > 0 ? `Roster (${staffToday} on today)` : 'Roster'}
            onPress={() => router.push({ pathname: '/leisure/roster', params: { from: 'dashboard' } } as Href)}
            showDivider
          />
          <ActionRow icon={LeisureIcons.day} label="End of day" onPress={() => router.push('/leisure/end-of-day' as Href)} showDivider />
        </View>
      </Card>

      <Card title="Where today’s money came from" icon={LeisureIcons.types}>
        {!loaded ? null : today.income === 0 ? (
          <EmptyState icon={LeisureIcons.sale} message="No sales recorded today yet. Tap Record sale, or End of day to enter the whole day." />
        ) : (
          <>
            <SplitBar rows={today.types} />
            <TypeRows rows={today.types} showZero={false} />
            {today.payments.card + today.payments.cash > 0 && (
              <Text style={styles.muted}>
                Card {formatMoney(today.payments.card)} · Cash {formatMoney(today.payments.cash)}
                {today.payments.unknown > 0 ? ` · Not recorded ${formatMoney(today.payments.unknown)}` : ''}
              </Text>
            )}
          </>
        )}
      </Card>

      <Card title="Busiest times today" icon={LeisureIcons.clock}>
        <HourChart hours={today.hours} peak={today.peak} staffAtPeak={staffAtPeak} />
      </Card>

      {/* Key numbers: always on Home. */}
      <Card title="Key numbers this week" icon={OwnerIcons.chart}>
        <Line label="Income" value={formatMoney(week.income)} />
        <Line label="Wages as % of income" value={week.wagesPercent === null ? '—' : `${week.wagesPercent}%`} tone={week.wagesPercent !== null && week.wagesPercent > 35 ? 'warn' : undefined} />
        <Line label="Spend per guest" value={week.spendPerGuest === null ? '—' : formatMoney(week.spendPerGuest)} />
        <Line label="Profit margin" value={week.margin === null ? '—' : `${week.margin}%`} tone={week.margin === null ? undefined : week.margin >= 0 ? 'good' : 'bad'} />
        <Line label="Busiest time" value={week.peak === null ? '—' : hourLabel(week.peak)} />
        {usesGst && <Line label="GST to set aside this quarter" value={gstToSetAside === null ? '…' : formatMoney(Math.max(0, gstToSetAside))} />}
        {week.spendPerGuest === null && <Text style={styles.muted}>Add the number of guests when you record sales to see spend per guest.</Text>}
      </Card>

      {/* What the AI noticed (supplier price rises, quiet nights with high wages, best and worst sales types...). */}
      <InsightsPreviewCard />

      {usesGst && gstToSetAside !== null && gstToSetAside > 0 && (
        <Card title="GST due" icon={LeisureIcons.gst}>
          <Text style={styles.value}>
            About {formatMoney(gstToSetAside)} GST for {quarter.label} so far. Your BAS is due {formatDay(quarter.basDue)}.
          </Text>
          <Text style={styles.muted}>Put this aside so it’s ready when it’s due. The GST page has the details.</Text>
          <ActionRow icon={LeisureIcons.gst} label="Open GST" onPress={() => router.navigate('/gst')} />
        </Card>
      )}

      {holidays.length > 0 && (
        <Card title="Holidays coming up" icon={LeisureIcons.holiday}>
          {holidays.map((h, i) => (
            <View key={`${h.name}-${h.start}`} style={[styles.holiday, i > 0 && styles.divider]}>
              <View style={styles.flex}>
                <Text style={styles.value}>{h.name}</Text>
                <Text style={styles.muted}>{datesText(h)}</Text>
              </View>
              <Text style={styles.when}>{whenText(h, now)}</Text>
            </View>
          ))}
          <Text style={styles.muted}>Holidays are usually your busiest days. Check your roster has enough staff. School holiday dates differ by state.</Text>
        </Card>
      )}
    </OwnerScreen>
  );
}

function HeroStat({ label, value, tone }: { label: string; value: string; tone?: 'bad' | 'warn' }) {
  return (
    <View style={styles.heroStat}>
      <Text style={[styles.heroStatValue, tone === 'bad' && { color: '#FECACA' }, tone === 'warn' && { color: '#FDE68A' }]}>{value}</Text>
      <Text style={styles.heroStatLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  muted: { color: C.textSecondary, fontSize: 13, lineHeight: 18 },
  value: { color: C.text, fontSize: 15, fontWeight: '600' },
  when: { color: C.accent, fontSize: 13, fontWeight: '700' },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  holiday: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two },
  hero: { gap: 6, padding: Spacing.four - 4, borderRadius: Radius.large, backgroundColor: C.accent },
  heroLabel: { color: C.onAccent, fontSize: 15, fontWeight: '600', opacity: 0.9 },
  heroValue: { color: C.onAccent, fontSize: 40, fontWeight: '800', fontVariant: ['tabular-nums'] },
  heroSub: { color: C.onAccent, fontSize: 14, opacity: 0.9 },
  heroGrid: { flexDirection: 'row', gap: Spacing.two, marginTop: Spacing.two },
  heroStat: { flex: 1, gap: 2, padding: Spacing.two + 2, borderRadius: Radius.medium, backgroundColor: 'rgba(255,255,255,0.16)' },
  heroStatValue: { color: C.onAccent, fontSize: 18, fontWeight: '800', fontVariant: ['tabular-nums'] },
  heroStatLabel: { color: C.onAccent, fontSize: 12, opacity: 0.9 },
});
