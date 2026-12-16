// NexGain E-commerce: a simple horizontal bar row (one series, one hue) for
// Profit and Analytics: label, a thin bar from the left with a rounded end, and
// the value as text (so the number never depends on the colour). Negative
// values (losses) show in the danger colour with the text saying so.
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Colors as C, Spacing } from '@/constants/theme';

export function BarRow({ label, value, max, text, sub, onPress }: { label: string; value: number; max: number; text: string; sub?: string; onPress?: () => void }) {
  const pct = max > 0 ? Math.max(0, Math.min(1, Math.abs(value) / max)) : 0;
  const body = (
    <View style={styles.row} accessible accessibilityLabel={`${label}: ${text}${sub ? `, ${sub}` : ''}`}>
      <View style={styles.top}>
        <Text style={styles.label} numberOfLines={1}>
          {label}
        </Text>
        <Text style={[styles.value, value < 0 && styles.bad]}>{text}</Text>
      </View>
      <View style={styles.track}>{pct > 0 ? <View style={[styles.bar, { width: `${Math.max(pct * 100, 1.5)}%` }, value < 0 && styles.barBad]} /> : null}</View>
      {sub ? <Text style={styles.sub}>{sub}</Text> : null}
    </View>
  );
  return onPress ? (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => pressed && styles.pressed}>
      {body}
    </Pressable>
  ) : (
    body
  );
}

const styles = StyleSheet.create({
  row: { paddingVertical: 6, gap: 4 },
  top: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  label: { flex: 1, color: C.text, fontSize: 14 },
  value: { color: C.text, fontSize: 14, fontWeight: '700' },
  bad: { color: C.danger },
  track: { height: 8, borderRadius: 4, backgroundColor: C.neutralSoft, overflow: 'hidden' },
  bar: { height: 8, borderRadius: 4, backgroundColor: C.accent },
  barBad: { backgroundColor: C.danger },
  sub: { color: C.textSecondary, fontSize: 12 },
  pressed: { opacity: 0.7 },
});
