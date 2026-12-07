// NexGain Real Estate Home: "Needs attention", the main problems the AI found
// (the most urgent 3 from AI Insights), with "See all" opening the Insights page.
// Before the AI has checked (or with nothing to report), Home's own quick
// checks show instead (leads to call, slow listings, rent arrears, GST).
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useAiInsights } from '@/data/ai-insights';
import { router } from '@/lib/nav';

import { sortInsights } from '../screens/insights-screen';
import { InsightsCard, reStyles as s } from './re-ui';

const TONE = { high: C.danger, medium: C.warning, low: C.accent } as const;

export function AttentionCard({ fallback }: { fallback: { id: string; text: string }[] }) {
  const all = sortInsights(useAiInsights());
  const top = all.filter((i) => i.severity !== 'low').slice(0, 3);
  const shown = top.length ? top : all.slice(0, 3);
  const open = () => router.navigate('/realestate/insights' as never);

  if (shown.length === 0) {
    return (
      <Pressable onPress={open} accessibilityRole="button" style={({ pressed }) => pressed && s.pressed}>
        <InsightsCard items={fallback} />
      </Pressable>
    );
  }

  return (
    <View style={styles.card}>
      <View style={s.row}>
        <Text style={[s.section, s.flex, styles.heading]}>Needs attention</Text>
        <Pressable onPress={open} accessibilityRole="button" hitSlop={8}>
          <Text style={styles.link}>See all ({all.length})</Text>
        </Pressable>
      </View>
      {shown.map((i, n) => (
        <Pressable key={i.id} onPress={open} accessibilityRole="button" style={({ pressed }) => [styles.item, n > 0 && s.divider, pressed && s.pressed]}>
          <View style={[styles.dot, { backgroundColor: TONE[i.severity] }]} />
          <View style={s.flex}>
            <Text style={s.title}>{i.title}</Text>
            <Text style={s.muted} numberOfLines={2}>
              {i.summary}
            </Text>
          </View>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: Radius.large, paddingHorizontal: Spacing.three, paddingTop: Spacing.three - 4, paddingBottom: Spacing.one },
  heading: { marginTop: 0 },
  link: { color: C.accent, fontSize: 14, fontWeight: '700' },
  item: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.two, paddingVertical: Spacing.three - 4 },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 6 },
});
