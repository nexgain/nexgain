// My Leave (employee side, all five systems; read only). Opened from the "My
// Leave" card on Home and from My Profile (no new tab). Shows:
//   1. Annual and sick & carer's leave balances (hours, and about how many days)
//   2. How each builds up, from this person's own rate
//   3. Leave earned so far this pay period (pending until the pay run is paid)
//   4. Leave history, newest first, with the running balance
//   5. Hours worked this week, this month and since they started, with
//      Saturday, Sunday and public holiday hours shown separately
// Casuals see the hours and a note instead of balances; contractors never see
// it. The database only ever returns this person's own rows (row level
// security), and the numbers come from the same helper as the owner's screens.
import { Redirect } from 'expo-router';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { Card } from '@/components/employee/ui';
import { EmployeeColors as C } from '@/constants/employee-theme';
import { Radius, Spacing } from '@/constants/theme';
import { overtimeRulesOf, useBusiness } from '@/data/business';
import { useClockSessions } from '@/data/clock-records';
import { useCurrentEmployee } from '@/data/current-employee';
import { getSchedulePayPeriods } from '@/data/payroll';
import {
  annualRateFor,
  balanceOf,
  bookedHours,
  buildsUpText,
  daysText,
  historyOf,
  hoursSummary,
  hoursText,
  KIND_LABEL,
  leaveKindOf,
  sickRateFor,
  STANDARD_WEEK,
  takenByLeave,
  type HoursSummary,
} from '@/data/leave/rules';
import { holidaysOf, useLeaveLedger, useLeaveOverride, useLeaveRecords, useLeaveSettings } from '@/data/leave/store';
import { systemHref } from '@/lib/nav';
import { useDesktopPageStyle } from '@/hooks/use-desktop';

const pretty = (k: string) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};

export function MyLeaveScreen() {
  const desktopPage = useDesktopPageStyle('form');
  const me = useCurrentEmployee();
  const business = useBusiness();
  const settings = useLeaveSettings();
  const override = useLeaveOverride(me?.id);
  const ledger = useLeaveLedger();
  const records = useLeaveRecords();
  const sessions = useClockSessions();

  if (!me) return null;
  const kind = leaveKindOf(me);
  // Contractors don't have leave (they invoice): never shown.
  if (kind === 'none') return <Redirect href={systemHref('/home') as never} />;

  const now = new Date();
  const holidays = holidaysOf(settings, now);
  const holidaySet = new Set(holidays.map((h) => h.date));
  const limit = overtimeRulesOf(business).dailyAfterHours;
  const tz = business?.timezone ?? null;
  const sum = (start: Date, end: Date) => hoursSummary(sessions, me.id, { start, end }, limit, holidays, tz, now);

  // This week (Monday first), this month, and since they started.
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7));
  const week = sum(monday, new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 7));
  const month = sum(new Date(now.getFullYear(), now.getMonth(), 1), new Date(now.getFullYear(), now.getMonth() + 1, 1));
  const firstClock = sessions.filter((s) => s.employeeId === me.id).reduce<Date | null>((min, s) => (!min || s.start < min ? s.start : min), null);
  // Since they started (their start date, or their first clock-in if that's earlier).
  const starts = [me.startDate ? new Date(`${me.startDate}T00:00:00`) : null, firstClock].filter((d): d is Date => !!d);
  const since = starts.length ? new Date(Math.min(...starts.map((d) => d.getTime()))) : today;
  const ever = sum(since, new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1));

  // This pay period's leave, earned from hours already clocked (pending until the pay run is paid).
  const period = getSchedulePayPeriods(now, 3).find((p) => p.start <= now && now < p.end) ?? { start: monday, end: new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 7) };
  const weeks = (period.end.getTime() - period.start.getTime()) / (7 * 86_400_000);
  const periodHours = me.payType === 'salary' ? (override.weeklyHours ?? STANDARD_WEEK) * weeks : sum(period.start, period.end).ordinary;
  const annualRate = annualRateFor(settings, override);
  const sickRate = sickRateFor(settings, override);

  const taken = takenByLeave(ledger);
  const annual = balanceOf(ledger, me.id, 'annual');
  const sick = balanceOf(ledger, me.id, 'sick');
  const bookedAnnual = bookedHours(records, ledger, me.id, 'annual', holidaySet, taken);
  const bookedSick = bookedHours(records, ledger, me.id, 'sick', holidaySet, taken);
  const history = historyOf(ledger, me.id);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={[styles.content, desktopPage]} contentInsetAdjustmentBehavior="automatic">
      {kind === 'casual' ? (
        <Card style={styles.note}>
          <Text style={styles.noteText}>As a casual, you don’t build up paid leave. Your casual loading is included in your pay instead.</Text>
        </Card>
      ) : (
        <>
          <BalanceCard title="Annual leave" hours={annual} booked={bookedAnnual} text={buildsUpText(annualRate, 'annual leave')} />
          <BalanceCard title="Sick & carer’s leave" hours={sick} booked={bookedSick} text={buildsUpText(sickRate, 'sick & carer’s leave')} />

          {settings.enabled && (
            <Card style={styles.card}>
              <Text style={styles.sectionTitle}>This pay period</Text>
              <Row label="Annual leave earned so far" value={`+${hoursText(periodHours * annualRate)}`} />
              <Row label="Sick & carer’s leave earned so far" value={`+${hoursText(periodHours * sickRate)}`} />
              <Text style={styles.muted}>Pending: it’s added to your balance when your boss marks this pay run as paid.</Text>
            </Card>
          )}

          <Card style={styles.card}>
            <Text style={styles.sectionTitle}>Leave history</Text>
            {history.length === 0 ? (
              <Text style={styles.muted}>Nothing yet. Leave you earn shows here each time you’re paid.</Text>
            ) : (
              history.map((e, i) => (
                <View key={e.id} style={[styles.historyRow, i > 0 && styles.divider]}>
                  <View style={styles.flex}>
                    <Text style={styles.value}>
                      {KIND_LABEL[e.kind]} · {e.type === 'annual' ? 'Annual' : 'Sick & carer’s'}
                    </Text>
                    <Text style={styles.muted}>
                      {pretty(e.date)}
                      {e.note ? ` · ${e.note}` : ''}
                    </Text>
                  </View>
                  <View style={styles.right}>
                    <Text style={[styles.amount, e.hours < 0 && styles.minus]}>
                      {e.hours >= 0 ? '+' : '−'}
                      {hoursText(Math.abs(e.hours))}
                    </Text>
                    <Text style={styles.muted}>Balance {hoursText(e.balance)}</Text>
                  </View>
                </View>
              ))
            )}
          </Card>
        </>
      )}

      <Card style={styles.card}>
        <Text style={styles.sectionTitle}>Hours worked</Text>
        <HoursBlock label="This week" h={week} />
        <HoursBlock label="This month" h={month} />
        <HoursBlock label="Since you started" h={ever} />
        <Text style={styles.muted}>Saturday, Sunday and public holiday hours are shown separately, as they can be paid at a higher rate.</Text>
      </Card>
    </ScrollView>
  );
}

function BalanceCard({ title, hours, booked, text }: { title: string; hours: number; booked: number; text: string }) {
  return (
    <Card style={styles.balanceCard}>
      <Text style={styles.balanceTitle}>{title}</Text>
      <Text style={[styles.balanceValue, hours < 0 && styles.minus]} accessibilityLabel={`${title}: ${hoursText(hours)}, ${daysText(hours)}`}>
        {hoursText(hours)}
      </Text>
      <Text style={styles.balanceDays}>{daysText(hours)}</Text>
      {booked > 0 && <Text style={styles.muted}>{hoursText(booked)} booked, not paid yet</Text>}
      <Text style={styles.howText}>{text}</Text>
    </Card>
  );
}

function HoursBlock({ label, h }: { label: string; h: HoursSummary }) {
  const extras = [
    h.saturday > 0 ? `Saturday: ${hoursText(h.saturday)}` : null,
    h.sunday > 0 ? `Sunday: ${hoursText(h.sunday)}` : null,
    h.publicHoliday > 0 ? `Public holiday: ${hoursText(h.publicHoliday)}` : null,
  ].filter(Boolean);
  return (
    <View style={styles.hoursBlock}>
      <Row label={label} value={`${hoursText(h.ordinary)} ordinary`} />
      {h.overtime > 0 && <Text style={styles.muted}>+ {hoursText(h.overtime)} overtime</Text>}
      {extras.length > 0 && <Text style={styles.muted}>{extras.join(', ')}</Text>}
    </View>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={[styles.label, styles.flex]}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.background },
  content: { padding: Spacing.four - 4, gap: Spacing.three },
  flex: { flex: 1 },
  card: { gap: Spacing.two, padding: Spacing.three },
  note: { padding: Spacing.three },
  noteText: { color: C.text, fontSize: 17, lineHeight: 25 },
  balanceCard: { gap: 4, padding: Spacing.three + 4 },
  balanceTitle: { color: C.textSecondary, fontSize: 15, fontWeight: '700' },
  balanceValue: { color: C.text, fontSize: 40, fontWeight: '800', fontVariant: ['tabular-nums'] },
  balanceDays: { color: C.text, fontSize: 18, fontWeight: '600' },
  howText: { color: C.textSecondary, fontSize: 15, lineHeight: 22, marginTop: Spacing.one },
  sectionTitle: { color: C.text, fontSize: 18, fontWeight: '700' },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  label: { color: C.text, fontSize: 15 },
  value: { color: C.text, fontSize: 15, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  hoursBlock: { gap: 2, paddingVertical: Spacing.one, borderRadius: Radius.medium },
  historyRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  right: { alignItems: 'flex-end', gap: 2 },
  amount: { color: C.success, fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  minus: { color: C.danger },
});
