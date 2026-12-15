// NexGain Delivery & Logistics, owner: AI Insights (/delivery/insights).
// Everything that needs attention, most serious first: the app's own live
// checks plus the AI's daily health check. Each has a severity (High / Medium /
// Low), what to do about it and a button that jumps to the right page (or asks
// the AI about it). Charts: delivered vs failed (14 days) and costs per drop.
import { useState } from 'react';
import { router, type Href } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { BarChart, Legend, LineChart, SeriesColors } from '@/components/owner/charts';
import { Button, Card, EmptyState, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { dismissAiInsight, refreshAiInsights, useAiInsights } from '@/data/ai-insights';
import { todayKey } from '@/data/business-time';

import { DlIcons, dlStyles as st, Message, Pills, SampleBanner, Tag, Tile, Tiles } from '../components/dl-ui';
import type { Severity } from '../data/alerts';
import { useDelivery } from '../data/delivery';
import { deliveryInsights } from '../data/insights';
import { money, shortDay } from '../data/numbers';
import { dailySeries } from '../data/stats';

const LABEL: Record<Severity, string> = { high: 'High', medium: 'Medium', low: 'Low' };
const TONE: Record<Severity, 'danger' | 'warning' | 'info'> = { high: 'danger', medium: 'warning', low: 'info' };

export function DeliveryInsightsScreen() {
  const d = useDelivery();
  const ai = useAiInsights();
  const [filter, setFilter] = useState<'all' | Severity>('all');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const today = todayKey();
  const all = deliveryInsights(d, d.sample ? [] : ai, today);
  const shown = all.filter((i) => filter === 'all' || i.severity === filter);
  const series = dailySeries(d, today, 14);
  const count = (s: Severity) => all.filter((i) => i.severity === s).length;
  const perDrop = series.keys.map((_, i) => (series.delivered[i] ? Math.round((series.costs[i] / series.delivered[i]) * 100) / 100 : 0));
  const revPerDrop = series.keys.map((_, i) => (series.delivered[i] ? Math.round((series.revenue[i] / series.delivered[i]) * 100) / 100 : 0));
  const failedSeries = series.keys.map((k) => d.parcels.filter((p) => p.status === 'failed' && p.failedAt && p.dueOn === k).length);

  return (
    <OwnerScreen>
      <PageHeader
        title="AI Insights"
        subtitle="What needs you, most serious first."
        onBack={() => goBack('/delivery/dashboard' as Href)}
        right={
          <Button
            variant="secondary"
            label={busy ? 'Checking…' : 'Refresh'}
            disabled={busy || d.sample}
            onPress={async () => {
              setBusy(true);
              const err = await refreshAiInsights();
              setBusy(false);
              setMessage(err);
            }}
          />
        }
      />
      {d.sample ? <SampleBanner /> : null}
      <Message text={message} />
      <Tiles columns={3}>
        <Tile label="High" value={String(count('high'))} tone={count('high') ? 'danger' : undefined} onPress={() => setFilter('high')} />
        <Tile label="Medium" value={String(count('medium'))} tone={count('medium') ? 'warn' : undefined} onPress={() => setFilter('medium')} />
        <Tile label="Low" value={String(count('low'))} onPress={() => setFilter('low')} />
      </Tiles>
      <Pills
        options={[
          { id: 'all', label: `All (${all.length})` },
          { id: 'high', label: 'High' },
          { id: 'medium', label: 'Medium' },
          { id: 'low', label: 'Low' },
        ]}
        value={filter}
        onChange={setFilter}
      />
      {shown.length === 0 ? (
        <Card>
          <EmptyState icon={DlIcons.check} message={all.length ? 'Nothing at this level.' : 'All good. Nothing needs you right now.'} />
        </Card>
      ) : (
        shown.map((i) => (
          <View key={i.id} style={[styles.card, i.severity === 'high' && styles.cardHigh]}>
            <View style={st.row}>
              <Tag text={LABEL[i.severity]} tone={TONE[i.severity]} />
              {i.source === 'ai' ? <Tag text="AI check" tone="info" /> : null}
            </View>
            <Text style={st.title}>{i.title}</Text>
            <Text style={st.body}>{i.detail}</Text>
            {i.suggestion ? <Text style={st.muted}>What to do: {i.suggestion}</Text> : null}
            <View style={st.buttons}>
              {i.href ? (
                <View style={st.flex}>
                  <Button fill label={i.jump ?? 'Open'} onPress={() => router.push(i.href as Href)} />
                </View>
              ) : null}
              <View style={st.flex}>
                <Button fill variant="secondary" label="Ask AI" icon={DlIcons.sparkles} onPress={() => router.push({ pathname: '/delivery/ai', params: { ask: `${i.title}. ${i.detail} What should I do?` } } as Href)} />
              </View>
            </View>
            {i.source === 'ai' ? (
              <Pressable onPress={() => dismissAiInsight(i.id.replace(/^ai:/, ''))} accessibilityRole="button" hitSlop={8}>
                <Text style={st.small}>Hide this</Text>
              </Pressable>
            ) : null}
          </View>
        ))
      )}

      <Card title="Delivered vs failed (14 days)" icon={DlIcons.chart}>
        <BarChart
          categories={series.keys.map((k) => shortDay(k).split(' ')[1])}
          series={[
            { name: 'Delivered', color: SeriesColors[2], values: series.delivered },
            { name: 'Failed', color: SeriesColors[1], values: failedSeries },
          ]}
          formatValue={(v) => String(Math.round(v))}
        />
        <Legend
          items={[
            { name: 'Delivered', color: SeriesColors[2] },
            { name: 'Failed', color: SeriesColors[1] },
          ]}
        />
      </Card>
      <Card title="Revenue and cost per drop" icon={DlIcons.money}>
        <LineChart
          categories={series.keys.map((k) => shortDay(k).split(' ')[1])}
          series={[
            { name: 'Revenue per drop', color: SeriesColors[0], values: revPerDrop },
            { name: 'Cost per drop', color: SeriesColors[3], values: perDrop },
          ]}
          formatValue={(v) => money(v)}
        />
        <Legend
          items={[
            { name: 'Revenue per drop', color: SeriesColors[0] },
            { name: 'Cost per drop', color: SeriesColors[3] },
          ]}
        />
        <Text style={st.small}>When cost per drop gets close to revenue per drop, a client’s rate or a run needs looking at.</Text>
      </Card>
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: Radius.large, padding: Spacing.three, gap: Spacing.two },
  cardHigh: { borderColor: C.dangerBorder },
});
