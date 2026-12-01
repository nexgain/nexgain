// NexGain Hospitality (cafes and restaurants), employee side: "Dates you
// can't work" on the Availability screen. The owner's Roster won't offer them
// on those dates. Only shown to hospitality staff.
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Card } from '@/components/employee/ui';
import { useNativePicker } from '@/components/pickers/use-native-picker';
import { EmployeeColors as C } from '@/constants/employee-theme';
import { Radius, Spacing } from '@/constants/theme';
import { formatShortDate, formatWeekday } from '@/data/employee-roster';
import { fromDateKey, toDateKey } from '@/data/shifts';
import { addUnavailableDate, loadUnavailableDates, removeUnavailableDate, useUnavailableDates } from '@/systems/hospitality/data/roster';

const PICKER_THEME = { sheet: C.card, border: C.border, text: C.text, muted: C.textSecondary, accent: C.primary, dark: false };

export function UnavailableDatesCard({ employeeId }: { employeeId: string | null }) {
  const all = useUnavailableDates();
  const [error, setError] = useState<string | null>(null);
  const today = toDateKey(new Date());
  const mine = all.filter((d) => d.employeeId === employeeId && d.date >= today);

  useEffect(() => {
    loadUnavailableDates();
  }, []);

  const picker = useNativePicker({
    mode: 'date',
    value: new Date(),
    minimumDate: new Date(),
    title: 'A date you can’t work',
    theme: PICKER_THEME,
    onChange: async (d: Date) => {
      if (!employeeId) return;
      setError(await addUnavailableDate(employeeId, toDateKey(d)));
    },
  });

  return (
    <Card>
      <Text style={styles.title}>Dates you can’t work</Text>
      <Text style={styles.muted}>For example a holiday or an appointment. You won’t be rostered on these days.</Text>
      {mine.length === 0 ? (
        <Text style={styles.muted}>None added.</Text>
      ) : (
        mine.map((d, i) => {
          const date = fromDateKey(d.date);
          return (
            <View key={d.id} style={[styles.row, i > 0 && styles.divider]}>
              <Text style={styles.date}>
                {formatWeekday(date)} {formatShortDate(date)}
              </Text>
              <Pressable
                onPress={async () => setError(await removeUnavailableDate(d.id))}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${formatShortDate(date)}`}
                hitSlop={8}
                style={({ pressed }) => [styles.remove, pressed && styles.pressed]}>
                <Text style={styles.removeText}>Remove</Text>
              </Pressable>
            </View>
          );
        })
      )}
      {error && <Text style={styles.error}>{error}</Text>}
      <Pressable onPress={picker.open} accessibilityRole="button" style={({ pressed }) => [styles.add, pressed && styles.pressed]}>
        <Text style={styles.addText}>Add a date I can’t work</Text>
      </Pressable>
      {picker.element}
    </Card>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
  title: { color: C.text, fontSize: 17, fontWeight: '700' },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  error: { color: C.danger, fontSize: 14, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: Spacing.two, minHeight: 48 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  date: { color: C.text, fontSize: 16, fontWeight: '600' },
  remove: { minHeight: 40, paddingHorizontal: Spacing.two, justifyContent: 'center' },
  removeText: { color: C.danger, fontSize: 15, fontWeight: '600' },
  add: { minHeight: 50, borderRadius: Radius.medium, alignItems: 'center', justifyContent: 'center', backgroundColor: C.primarySoft, marginTop: Spacing.one },
  addText: { color: C.primary, fontSize: 16, fontWeight: '700' },
});
