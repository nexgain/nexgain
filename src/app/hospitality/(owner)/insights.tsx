import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { Card, EmptyState, goBack, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { dismissAiInsight, markAiInsightRead, refreshAiInsights, useAiInsights, type AiInsight } from '@/data/ai-insights';
import { formatShortDate } from '@/data/employee-roster';
import { router } from '@/lib/nav';
import { useInsightsAutoRefresh } from '@/systems/hospitality/data/insights-refresh';

const ORDER = { high: 0, medium: 1, low: 2 } as const;
const TONE = { high: C.danger, medium: C.warning, low: C.accent } as const;

// Insights (NexGain Hospitality, in More): short, plain-English findings the
// AI works out from the business's sales, expenses, supplier orders and
// payroll (supplier price rises, spending vs sales, best and slow sellers,
// profit margin, wages vs revenue). Saved, not worked out every time: the
// server checks once a day, and again when new sales or expenses come in.
// The owner can mark each one as read, dismiss it, or ask the AI about it.
export default function HospitalityInsightsScreen() {
  const { from } = useLocalSearchParams<{ from?: string }>();
  const insights = [...useAiInsights()].sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || b.firstSeenAt.localeCompare(a.firstSeenAt));
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  useInsightsAutoRefresh();

  async function checkNow() {
    setChecking(true);
    setMessage(null);
    const problem = await refreshAiInsights();
    setChecking(false);
    setMessage(problem ?? 'Checked just now.');
  }

  const unread = insights.filter((i) => !i.readAt).length;

  return (
    <OwnerScreen>
      <PageHeader
        title="Insights"
        subtitle={insights.length ? `${unread} new · what the AI noticed about your business` : 'What the AI notices about your business'}
        onBack={() => goBack(from === 'dashboard' ? '/hospitality/dashboard' : '/hospitality/menu')}
      />
      <Pressable onPress={checkNow} disabled={checking} accessibilityRole="button" style={({ pressed }) => [styles.check, (pressed || checking) && styles.pressed]}>
        {checking ? <ActivityIndicator color={C.accent} /> : <Text style={styles.checkText}>Check now</Text>}
      </Pressable>
      {message && <Text style={styles.muted}>{message}</Text>}

      {insights.length === 0 ? (
        <Card>
          <EmptyState
            icon={OwnerIcons.sparkles}
            message="No insights right now. As you record sales, expenses and supplier orders, the AI will point out what it notices here."
          />
        </Card>
      ) : (
        insights.map((i) => <InsightCard key={i.id} insight={i} />)
      )}
    </OwnerScreen>
  );
}

function InsightCard({ insight: i }: { insight: AiInsight }) {
  const isNew = !i.readAt;
  return (
    <View style={[styles.card, { borderLeftColor: TONE[i.severity] }]}>
      <View style={styles.top}>
        <Text style={styles.title}>{i.title}</Text>
        {isNew && (
          <View style={styles.newBadge}>
            <Text style={styles.newText}>New</Text>
          </View>
        )}
      </View>
      <Text style={styles.summary}>{i.summary}</Text>
      <Text style={styles.date}>{formatShortDate(new Date(i.firstSeenAt))}</Text>
      <View style={styles.buttons}>
        {isNew && (
          <Pressable onPress={() => markAiInsightRead(i.id)} accessibilityRole="button" accessibilityLabel={`Mark "${i.title}" as read`} style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
            <Text style={styles.buttonText}>Mark as read</Text>
          </Pressable>
        )}
        <Pressable onPress={() => dismissAiInsight(i.id)} accessibilityRole="button" accessibilityLabel={`Dismiss "${i.title}"`} style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
          <Text style={styles.buttonText}>Dismiss</Text>
        </Pressable>
        <Pressable
          onPress={() => router.navigate({ pathname: '/hospitality/ai', params: { ask: `Tell me more about this: ${i.title}. ${i.summary}` } })}
          accessibilityRole="button"
          style={({ pressed }) => [styles.button, styles.ask, pressed && styles.pressed]}>
          <Text style={[styles.buttonText, styles.askText]}>Ask AI about this</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
  muted: { color: C.textSecondary, fontSize: 14 },
  check: { minHeight: 48, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.accent, alignItems: 'center', justifyContent: 'center', backgroundColor: C.accentSoft },
  checkText: { color: C.accent, fontSize: 16, fontWeight: '700' },
  card: {
    gap: Spacing.two,
    padding: Spacing.three,
    borderRadius: Radius.large - 4,
    borderWidth: 1,
    borderLeftWidth: 5,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.two },
  title: { flex: 1, color: C.text, fontSize: 18, fontWeight: '800' },
  newBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, backgroundColor: C.accent },
  newText: { color: C.onAccent, fontSize: 12, fontWeight: '800' },
  summary: { color: C.text, fontSize: 16, lineHeight: 23 },
  date: { color: C.textSecondary, fontSize: 13 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  button: { minHeight: 44, paddingHorizontal: Spacing.three, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, justifyContent: 'center' },
  buttonText: { color: C.text, fontSize: 15, fontWeight: '700' },
  ask: { borderColor: C.accent, backgroundColor: C.accentSoft },
  askText: { color: C.accent },
});
