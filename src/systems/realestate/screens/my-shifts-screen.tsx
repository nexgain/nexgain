// NexGain Real Estate, staff side (Group B: salary only, casual, trainee): My
// Schedule (/realestate/my-shifts), where agents have Listings. The shifts the
// owner gave them (only the owner adds or changes shifts):
//   Today     start and end time, task, location and the owner's notes
//             ("No shifts today" if there are none)
//   This week the rest of the next 7 days
//   Later     anything after that
// StaffHomeScreen is their Home: today's shifts, the next one, and Clock in /
// out for staff paid by the hour.
import { Stack } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { Card, EmployeeScreen, IconBadge, Icons } from '@/components/employee/ui';
import { EmployeeColors as E } from '@/constants/employee-theme';
import { Spacing } from '@/constants/theme';
import { useCurrentEmployee } from '@/data/current-employee';
import { fromDateKey, toDateKey, useShifts, type RosterShift } from '@/data/shifts';

import { shiftsOf, shiftTask, shiftTimes } from './shift-screens';

/** Today, the rest of this week (7 days) and later (pure; tested). */
export function scheduleOf(shifts: RosterShift[], employeeId: string, now: Date) {
  const today = toDateKey(now);
  const weekEnd = toDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7));
  const { upcoming } = shiftsOf(shifts, employeeId, today);
  return {
    today: upcoming.filter((sh) => sh.date === today),
    week: upcoming.filter((sh) => sh.date > today && sh.date < weekEnd),
    later: upcoming.filter((sh) => sh.date >= weekEnd),
  };
}

export function ShiftCard({ shift: sh, showDay }: { shift: RosterShift; showDay?: boolean }) {
  return (
    <Card style={styles.card}>
      <IconBadge name={Icons.clock} />
      <View style={styles.flex}>
        {showDay ? <Text style={styles.day}>{fromDateKey(sh.date).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' })}</Text> : null}
        <Text style={styles.time}>{shiftTimes(sh)}</Text>
        <Text style={styles.task}>{shiftTask(sh)}</Text>
        {sh.location ? <Text style={styles.meta}>📍 {sh.location}</Text> : null}
        {sh.notes ? <Text style={styles.meta}>Notes: {sh.notes}</Text> : null}
      </View>
    </Card>
  );
}

export function MyShiftsScreen() {
  const me = useCurrentEmployee();
  const shifts = useShifts();
  const s = me ? scheduleOf(shifts, me.id, new Date()) : { today: [], week: [], later: [] };
  return (
    <EmployeeScreen title="My Schedule">
      <Stack.Screen options={{ headerShown: false }} />
      <Text style={styles.section}>Today</Text>
      {s.today.length === 0 ? (
        <Card style={styles.empty}>
          <Text style={styles.muted}>No shifts today.</Text>
        </Card>
      ) : (
        s.today.map((sh) => <ShiftCard key={sh.id} shift={sh} />)
      )}
      <Text style={styles.section}>This week</Text>
      {s.week.length === 0 ? (
        <Card style={styles.empty}>
          <Text style={styles.muted}>No more shifts this week.</Text>
        </Card>
      ) : (
        s.week.map((sh) => <ShiftCard key={sh.id} shift={sh} showDay />)
      )}
      {s.later.length > 0 ? (
        <>
          <Text style={styles.section}>Later</Text>
          {s.later.map((sh) => (
            <ShiftCard key={sh.id} shift={sh} showDay />
          ))}
        </>
      ) : null}
      <Text style={styles.muted}>Your shifts are set by the agency. You’ll get a notification when one is added or changed.</Text>
    </EmployeeScreen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  section: { color: E.text, fontSize: 17, fontWeight: '700', marginTop: Spacing.two },
  card: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.three - 4, padding: Spacing.three },
  empty: { padding: Spacing.three },
  day: { color: E.primary, fontSize: 13, fontWeight: '700' },
  time: { color: E.text, fontSize: 17, fontWeight: '800' },
  task: { color: E.text, fontSize: 15, fontWeight: '600' },
  meta: { color: E.textSecondary, fontSize: 14, lineHeight: 20 },
  muted: { color: E.textSecondary, fontSize: 14, lineHeight: 20 },
});
