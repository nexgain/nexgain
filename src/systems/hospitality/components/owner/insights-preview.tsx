// NexGain Hospitality: a short preview of what the AI found, for the Dashboard.
// Shows the top 3 insights (most important first) as one neat card. Tapping
// anywhere on it opens the full Insights page, where the owner can read more,
// mark as read, dismiss or ask the AI about each one.
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon, OwnerIcons } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useAiInsights } from '@/data/ai-insights';
import { router, useIsLeisure } from '@/lib/nav';

const ORDER = { high: 0, medium: 1, low: 2 } as const;
const DOT = { high: C.danger, medium: C.warning, low: C.accent } as const;
const SHOWN = 3;

export function InsightsPreviewCard() {
  const insights = [...useAiInsights()].sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || b.firstSeenAt.localeCompare(a.firstSeenAt));
  const unread = insights.filter((i) => !i.readAt).length;
  // Leisure venues (which share this card) have no supplier orders.
  const leisure = useIsLeisure();
  const open = () => router.push({ pathname: '/insights', params: { from: 'dashboard' } } as never);

  return (
    <Pressable
      onPress={open}
      accessibilityRole="button"
      accessibilityLabel={`What the AI found: ${insights.length} insight${insights.length === 1 ? '' : 's'}${unread ? `, ${unread} new` : ''}. Open Insights.`}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
      <View style={styles.header}>
        <View style={styles.iconCircle}>
          <Icon name={OwnerIcons.sparkles} color={C.accent} size={18} />
        </View>
        <Text style={styles.heading}>What the AI found</Text>
        {unread > 0 && (
          <View style={styles.newBadge}>
            <Text style={styles.newText}>{unread} new</Text>
          </View>
        )}
      </View>

      {insights.length === 0 ? (
        <Text style={styles.empty}>{leisure
            ? 'Nothing yet. As you record sales, guests and expenses, the AI will point out what it notices here.'
            : 'Nothing yet. As you record sales, expenses and supplier orders, the AI will point out what it notices here.'}</Text>
      ) : (
        insights.slice(0, SHOWN).map((i, n) => (
          <View key={i.id} style={[styles.row, n > 0 && styles.divider]}>
            <View style={[styles.dot, { backgroundColor: DOT[i.severity] }]} />
            <View style={styles.flex}>
              <Text style={[styles.title, !i.readAt && styles.titleNew]} numberOfLines={1}>
                {i.title}
              </Text>
              <Text style={styles.summary} numberOfLines={1}>
                {i.summary}
              </Text>
            </View>
          </View>
        ))
      )}

      <View style={styles.footer}>
        <Text style={styles.footerText}>{insights.length > SHOWN ? `See all ${insights.length} insights` : 'Open Insights'}</Text>
        <Icon name={OwnerIcons.chevron} color={C.accent} size={14} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.two, padding: Spacing.three, borderRadius: Radius.large, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface },
  pressed: { opacity: 0.75 },
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  iconCircle: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: C.accentSoft },
  heading: { flex: 1, color: C.text, fontSize: 18, fontWeight: '800' },
  newBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: C.accent },
  newText: { color: C.onAccent, fontSize: 13, fontWeight: '800' },
  empty: { color: C.textSecondary, fontSize: 15, lineHeight: 21 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  dot: { width: 10, height: 10, borderRadius: 5 },
  flex: { flex: 1 },
  title: { color: C.text, fontSize: 16, fontWeight: '600' },
  titleNew: { fontWeight: '800' },
  summary: { color: C.textSecondary, fontSize: 14, marginTop: 2 },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 44, borderRadius: Radius.medium, backgroundColor: C.accentSoft },
  footerText: { color: C.accent, fontSize: 16, fontWeight: '700' },
});
