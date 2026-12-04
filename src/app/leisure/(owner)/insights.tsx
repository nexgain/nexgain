import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { Card, EmptyState, goBack, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { dismissAiInsight, markAiInsightRead, refreshAiInsights, useAiInsights, type AiInsight } from '@/data/ai-insights';
import { formatShortDate } from '@/data/employee-roster';
import { router } from '@/lib/nav';
import { useBusiness } from '@/data/business';
import { useInsightsAutoRefresh } from '@/systems/hospitality/data/insights-refresh';
import { LeisureIcons } from '@/systems/leisure/components/owner/leisure-ui';
import { datesText, upcomingHolidays, whenText } from '@/systems/leisure/data/holidays';

const ORDER = { high: 0, medium: 1, low: 2 } as const;
const TONE = { high: C.danger, medium: C.warning, low: C.accent } as const;

// Insights (NexGain Entertainment & Leisure, in More): short, plain-English
// findings the AI works out from the venue's sales, expenses and payroll
// (supplier price rises, quiet days where wages are too high, best and worst
// sales types, spend per guest going up or down), plus the public and school
// holidays coming up. Saved, not worked out every time: the
// server checks once a day, and again when new sales or expenses come in.
// The owner can mark each one as read, dismiss it, or ask the AI about it.
export default function LeisureInsightsScreen() {
  const { from } = useLocalSearchParams<{ from?: string }>();
  const insights = [...useAiInsights()].sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || b.firstSeenAt.localeCompare(a.firstSeenAt));
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  useInsightsAutoRefresh();
  const business = useBusiness();
  const now = new Date();
  const holidays = upcomingHolidays(now, 90, business?.country ?? 'AU');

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
        onBack={() => goBack(from === 'dashboard' ? '/leisure/dashboard' : '/leisure/menu')}
      />
      <Pressable onPress={checkNow} disabled={checking} accessibilityRole="button" style={({ pressed }) => [styles.check, (pressed || checking) && styles.pressed]}>
        {checking ? <ActivityIndicator color={C.accent} /> : <Text style={styles.checkText}>Check now</Text>}
      </Pressable>
      {message && <Text style={styles.muted}>{message}</Text>}

      {insights.length === 0 ? (
        <Card>
          <EmptyState
            icon={OwnerIcons.sparkles}
            message="No insights right now. As you record sales, guests and expenses, the AI will point out what it notices here."
          />
        </Card>
      ) : (
        insights.map((i) => <InsightCard key={i.id} insight={i} />)
      )}

      {holidays.length > 0 && (
        <Card title="Holidays coming up" icon={LeisureIcons.holiday}>
          {holidays.map((h) => (
            <View key={`${h.name}-${h.start}`} style={styles.holiday}>
              <View style={styles.holidayText}>
                <Text style={styles.holidayName}>{h.name}</Text>
                <Text style={styles.muted}>{datesText(h)}</Text>
              </View>
              <Text style={styles.holidayWhen}>{whenText(h, now)}</Text>
            </View>
          ))}
          <Text style={styles.muted}>
            Holidays are usually your busiest days: roster enough staff and stock up. Public holidays are the national ones; school holiday dates are approximate and differ by state, so check your state’s exact dates.
          </Text>
        </Card>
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
          onPress={() => router.navigate({ pathname: '/leisure/ai' as never, params: { ask: `Tell me more about this: ${i.title}. ${i.summary}` } })}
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
  holiday: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.border },
  holidayText: { flex: 1, gap: 2 },
  holidayName: { color: C.text, fontSize: 16, fontWeight: '700' },
  holidayWhen: { color: C.accent, fontSize: 14, fontWeight: '700' },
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
