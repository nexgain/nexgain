// NexGain Bookings: "My hours" for workers who set their own hours (chair
// renters, and commission workers the owner switched to "Sets own hours").
// Customers can book them in these hours straight away (no roster, no
// approval). Booked appointments still block them as usual, and days off
// still work the same way.
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Card } from '@/systems/bookings/components/employee/ui';
import { TextField } from '@/systems/bookings/components/owner/form';
import { Button } from '@/systems/bookings/components/owner/ui';
import { EmployeeColors as C } from '@/constants/employee-theme';
import { Radius, Spacing } from '@/constants/theme';
import type { BookingStaff, StaffDay } from '@/systems/bookings/data/bookings';
import { saveMyOwnHours } from '@/systems/bookings/data/pay-arrangements';

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const EMPTY: StaffDay[] = DAYS.map(() => ({ working: false, start: '09:00', end: '17:00' }));

/** "9:00", "0900", "9" -> "09:00"; null when it isn't a time. */
function cleanTime(t: string): string | null {
  const m = t.trim().match(/^(\d{1,2})(?::?(\d{2}))?$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2] ?? '0');
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

export function OwnHoursCard({ me, onMessage }: { me: BookingStaff; onMessage: (m: { tone: 'ok' | 'error'; text: string }) => void }) {
  const [days, setDays] = useState<StaffDay[]>(me.hours && me.hours.length === 7 ? me.hours : EMPTY);
  const [busy, setBusy] = useState(false);
  const set = (i: number, changes: Partial<StaffDay>) => setDays((d) => d.map((x, j) => (j === i ? { ...x, ...changes } : x)));

  async function save() {
    const cleaned: StaffDay[] = [];
    for (const [i, d] of days.entries()) {
      if (!d.working) {
        cleaned.push(d);
        continue;
      }
      const start = cleanTime(d.start);
      const end = cleanTime(d.end);
      if (!start || !end) return onMessage({ tone: 'error', text: `Check the times on ${DAYS[i]} (e.g. 09:00 and 17:30).` });
      if (end <= start) return onMessage({ tone: 'error', text: `On ${DAYS[i]}, the finish time must be after the start time.` });
      cleaned.push({ working: true, start, end });
    }
    setBusy(true);
    const e = await saveMyOwnHours(me.id, cleaned);
    setBusy(false);
    if (e) return onMessage({ tone: 'error', text: e });
    setDays(cleaned);
    onMessage({ tone: 'ok', text: 'Saved. Customers can book you in these hours.' });
  }

  return (
    <Card style={styles.card}>
      <Text style={styles.muted}>You set your own hours. Customers can book you in these times (booked appointments and days off still block you).</Text>
      {days.map((d, i) => (
        <View key={DAYS[i]} style={[styles.row, i > 0 && styles.divider]}>
          <Pressable
            onPress={() => set(i, { working: !d.working })}
            accessibilityRole="switch"
            accessibilityState={{ checked: d.working }}
            accessibilityLabel={`${DAYS[i]}: ${d.working ? 'working' : 'not working'}`}
            style={[styles.day, d.working && styles.dayOn]}>
            <Text style={[styles.dayText, d.working && styles.dayTextOn]}>{DAYS[i].slice(0, 3)}</Text>
          </Pressable>
          {d.working ? (
            <View style={styles.times}>
              <View style={styles.time}>
                <TextField value={d.start} onChangeText={(t) => set(i, { start: t })} placeholder="09:00" accessibilityLabel={`${DAYS[i]} start`} />
              </View>
              <Text style={styles.muted}>to</Text>
              <View style={styles.time}>
                <TextField value={d.end} onChangeText={(t) => set(i, { end: t })} placeholder="17:00" accessibilityLabel={`${DAYS[i]} finish`} />
              </View>
            </View>
          ) : (
            <Text style={[styles.muted, styles.flex]}>Not working</Text>
          )}
        </View>
      ))}
      <Button label={busy ? 'Saving…' : 'Save my hours'} onPress={save} disabled={busy} />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.two },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.one + 2 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  day: { width: 56, minHeight: 40, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, alignItems: 'center', justifyContent: 'center' },
  dayOn: { backgroundColor: C.primarySoft, borderColor: C.primary },
  dayText: { color: C.textSecondary, fontSize: 14, fontWeight: '700' },
  dayTextOn: { color: C.primary },
  times: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  time: { flex: 1 },
});
