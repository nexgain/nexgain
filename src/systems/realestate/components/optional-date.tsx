// A date that can be left empty (e.g. "Finance date"): "Add" sets it, "Clear" removes it.
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { DateField } from '@/components/owner/form';
import { Colors as C, Spacing } from '@/constants/theme';

import { dayKey, fromDayKey } from '../data/numbers';

export function OptionalDate({ label, value, onChange }: { label: string; value: string | null; onChange: (key: string | null) => void }) {
  if (!value) {
    return (
      <Pressable onPress={() => onChange(dayKey(new Date()))} accessibilityRole="button" accessibilityLabel={`Add ${label}`} style={({ pressed }) => [styles.add, pressed && styles.pressed]}>
        <Text style={styles.addText}>+ Add {label.toLowerCase()}</Text>
      </Pressable>
    );
  }
  return (
    <View style={styles.row}>
      <View style={styles.flex}>
        <DateField label={label} value={fromDayKey(value)} onChange={(d) => onChange(dayKey(d))} />
      </View>
      <Pressable onPress={() => onChange(null)} accessibilityRole="button" accessibilityLabel={`Clear ${label}`} hitSlop={8}>
        <Text style={styles.clear}>Clear</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  flex: { flex: 1 },
  add: { minHeight: 44, justifyContent: 'center' },
  addText: { color: C.accent, fontSize: 15, fontWeight: '600' },
  clear: { color: C.textSecondary, fontSize: 14, fontWeight: '600' },
  pressed: { opacity: 0.7 },
});
