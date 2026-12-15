// NexGain E-commerce (owner): AI Insights (/ecommerce/insights; Home's "AI
// insights" card and More). The same saved insights every system uses (the
// ai_insights table, refreshed by the server's daily check): mark each as
// read, dismiss it, or ask the AI about it.
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { Card, EmptyState, goBack, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { dismissAiInsight, markAiInsightRead, refreshAiInsights, useAiInsights, type AiInsight } from '@/data/ai-insights';
import { formatShortDate } from '@/data/employee-roster';
import { router } from '@/lib/nav';

const ORDER = { high: 0, medium: 1, low: 2 } as const;
const TONE = { high: C.danger, medium: C.warning, low: C.accent } as const;
const LABEL = { high: 'Urgent', medium: 'Worth a look', low: 'Good to know' } as const;
const AREA: Record<string, string> = { finance: 'Money', spending: 'Spending', jobs: 'Orders & stock', team: 'Team & pay' };

export function EcommerceInsightsScreen() {
  const insights = [...useAiInsights()].sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || b.firstSeenAt.localeCompare(a.firstSeenAt));
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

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
        title="AI Insights"
        subtitle={insights.length ? `${unread} new · what the AI found in your business` : 'What the AI finds in your business'}
        onBack={() => goBack('/ecommerce/dashboard' as never)}
      />
      <Pressable onPress={checkNow} disabled={checking} accessibilityRole="button" style={({ pressed }) => [styles.check, (pressed || checking) && styles.pressed]}>
        {checking ? <ActivityIndicator color={C.accent} /> : <Text style={styles.checkText}>Check my business now</Text>}
      </Pressable>
      {message ? <Text style={styles.muted}>{message}</Text> : null}
      {insights.length === 0 ? (
        <Card>
          <EmptyState icon={OwnerIcons.sparkles} message="Nothing needs your attention right now. As orders, products and expenses come in, the AI points out problems and opportunities here." />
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
      <Text style={[styles.level, { color: TONE[i.severity] }]}>
        {LABEL[i.severity]} · {AREA[i.area] ?? 'Business'}
      </Text>
      <Text style={styles.title}>{i.title}</Text>
      <Text style={styles.body}>{i.summary}</Text>
      {i.suggestion ? <Text style={styles.muted}>What to do: {i.suggestion}</Text> : null}
      <Text style={styles.muted}>{formatShortDate(new Date(i.firstSeenAt))}</Text>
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
          onPress={() => router.navigate({ pathname: '/ecommerce/ai', params: { ask: `Tell me more about this: ${i.title}. ${i.summary}` } } as never)}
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
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  check: { minHeight: 48, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.accent, alignItems: 'center', justifyContent: 'center', backgroundColor: C.accentSoft },
  checkText: { color: C.accent, fontSize: 16, fontWeight: '700' },
  card: { gap: Spacing.two, padding: Spacing.three, borderRadius: Radius.large - 4, borderWidth: 1, borderLeftWidth: 5, borderColor: C.border, backgroundColor: C.surface },
  level: { fontSize: 12, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.4 },
  title: { color: C.text, fontSize: 18, fontWeight: '800' },
  body: { color: C.text, fontSize: 16, lineHeight: 23 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  button: { minHeight: 44, paddingHorizontal: Spacing.three, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, justifyContent: 'center' },
  buttonText: { color: C.text, fontSize: 15, fontWeight: '700' },
  ask: { borderColor: C.accent, backgroundColor: C.accentSoft },
  askText: { color: C.accent },
});
