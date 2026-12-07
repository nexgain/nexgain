// NexGain Real Estate (owner): AI Insights (/realestate/insights; Home's "Needs
// attention" and More). The AI looks over the whole business every day (and
// when listings, leads, commission or expenses change) and lists what it finds,
// most urgent first: leads overdue for a call, listings sitting without offers,
// fees down on last month, sales settling this week, contracts past the finance
// date, appraisals not converted, listings without photos, spending up, and for
// agencies rent arrears, commission ready to pay and leases ending. Urgent ones
// also go to Notifications. Mark each as read, dismiss it, or ask the AI about it.
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { Card, EmptyState, goBack, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { dismissAiInsight, markAiInsightRead, refreshAiInsights, useAiInsights, type AiInsight } from '@/data/ai-insights';
import { formatShortDate } from '@/data/employee-roster';
import { router } from '@/lib/nav';

import { useRealEstateInsightsRefresh } from '../data/insights-refresh';

const ORDER = { high: 0, medium: 1, low: 2 } as const;
const TONE = { high: C.danger, medium: C.warning, low: C.accent } as const;
const LABEL = { high: 'Urgent', medium: 'Worth a look', low: 'Good to know' } as const;
const AREA = { finance: 'Money', spending: 'Spending', jobs: 'Listings & leads', team: 'Agents & pay' } as const;

/** Most urgent first, newest first within each level. */
export const sortInsights = (list: AiInsight[]) => [...list].sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || b.firstSeenAt.localeCompare(a.firstSeenAt));

export function RealEstateInsightsScreen() {
  const insights = sortInsights(useAiInsights());
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  useRealEstateInsightsRefresh();

  async function checkNow() {
    setChecking(true);
    setMessage(null);
    const problem = await refreshAiInsights();
    setChecking(false);
    setMessage(problem ?? 'Checked just now.');
  }

  const unread = insights.filter((i) => !i.readAt).length;
  const counts = { high: insights.filter((i) => i.severity === 'high').length, medium: insights.filter((i) => i.severity === 'medium').length };

  return (
    <OwnerScreen>
      <PageHeader
        title="AI Insights"
        subtitle={insights.length ? `${unread} new · what the AI found in your business` : 'What the AI finds in your business'}
        onBack={() => goBack('/realestate/dashboard' as never)}
      />
      {insights.length > 0 ? (
        <View style={styles.summary}>
          <Count n={counts.high} label="Urgent" tone={C.danger} />
          <Count n={counts.medium} label="Worth a look" tone={C.warning} />
          <Count n={insights.length - counts.high - counts.medium} label="Good to know" tone={C.accent} />
        </View>
      ) : null}
      <Pressable onPress={checkNow} disabled={checking} accessibilityRole="button" style={({ pressed }) => [styles.check, (pressed || checking) && styles.pressed]}>
        {checking ? <ActivityIndicator color={C.accent} /> : <Text style={styles.checkText}>Check my business now</Text>}
      </Pressable>
      {message ? <Text style={styles.muted}>{message}</Text> : null}

      {insights.length === 0 ? (
        <Card>
          <EmptyState
            icon={OwnerIcons.sparkles}
            message="Nothing needs your attention right now. As you add listings, leads, sales and expenses, the AI points out problems and opportunities here."
          />
        </Card>
      ) : (
        insights.map((i) => <InsightCard key={i.id} insight={i} />)
      )}
    </OwnerScreen>
  );
}

function Count({ n, label, tone }: { n: number; label: string; tone: string }) {
  return (
    <View style={styles.count}>
      <Text style={[styles.countValue, { color: tone }]}>{n}</Text>
      <Text style={styles.muted}>{label}</Text>
    </View>
  );
}

export function InsightCard({ insight: i }: { insight: AiInsight }) {
  const isNew = !i.readAt;
  return (
    <View style={[styles.card, { borderLeftColor: TONE[i.severity] }]}>
      <View style={styles.top}>
        <View style={styles.flex}>
          <Text style={[styles.level, { color: TONE[i.severity] }]}>
            {LABEL[i.severity]} · {AREA[i.area] ?? 'Business'}
          </Text>
          <Text style={styles.title}>{i.title}</Text>
        </View>
        {isNew ? (
          <View style={styles.newBadge}>
            <Text style={styles.newText}>New</Text>
          </View>
        ) : null}
      </View>
      <Text style={styles.body}>{i.summary}</Text>
      {i.suggestion ? <Text style={styles.suggestion}>What to do: {i.suggestion}</Text> : null}
      <Text style={styles.date}>{formatShortDate(new Date(i.firstSeenAt))}</Text>
      <View style={styles.buttons}>
        {isNew ? (
          <Pressable onPress={() => markAiInsightRead(i.id)} accessibilityRole="button" accessibilityLabel={`Mark "${i.title}" as read`} style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
            <Text style={styles.buttonText}>Mark as read</Text>
          </Pressable>
        ) : null}
        <Pressable onPress={() => dismissAiInsight(i.id)} accessibilityRole="button" accessibilityLabel={`Dismiss "${i.title}"`} style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
          <Text style={styles.buttonText}>Dismiss</Text>
        </Pressable>
        <Pressable
          onPress={() => router.navigate({ pathname: '/realestate/ai', params: { ask: `Tell me more about this: ${i.title}. ${i.summary}` } } as never)}
          accessibilityRole="button"
          style={({ pressed }) => [styles.button, styles.ask, pressed && styles.pressed]}>
          <Text style={[styles.buttonText, styles.askText]}>Ask AI about this</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.7 },
  muted: { color: C.textSecondary, fontSize: 14 },
  summary: { flexDirection: 'row', gap: Spacing.two },
  count: { flex: 1, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: Radius.large, padding: Spacing.three - 4, alignItems: 'center' },
  countValue: { fontSize: 24, fontWeight: '800' },
  check: { minHeight: 48, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.accent, alignItems: 'center', justifyContent: 'center', backgroundColor: C.accentSoft },
  checkText: { color: C.accent, fontSize: 16, fontWeight: '700' },
  card: { gap: Spacing.two, padding: Spacing.three, borderRadius: Radius.large - 4, borderWidth: 1, borderLeftWidth: 5, borderColor: C.border, backgroundColor: C.surface },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.two },
  level: { fontSize: 12, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.4 },
  title: { color: C.text, fontSize: 18, fontWeight: '800' },
  newBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, backgroundColor: C.accent },
  newText: { color: C.onAccent, fontSize: 12, fontWeight: '800' },
  body: { color: C.text, fontSize: 16, lineHeight: 23 },
  suggestion: { color: C.textSecondary, fontSize: 15, lineHeight: 21 },
  date: { color: C.textSecondary, fontSize: 13 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  button: { minHeight: 44, paddingHorizontal: Spacing.three, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, justifyContent: 'center' },
  buttonText: { color: C.text, fontSize: 15, fontWeight: '700' },
  ask: { borderColor: C.accent, backgroundColor: C.accentSoft },
  askText: { color: C.accent },
});
