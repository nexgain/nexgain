// AI insights: what the business health check found (saved by the "ai-insights"
// Edge Function into the ai_insights table). Read by the Dashboard's AI cards,
// the Analytics page's AI Insights card and the AI Assistant screen. Owner only.
import { functionError } from '@/data/connected-accounts';
import { createStore } from '@/data/store';
import { supabase } from '@/lib/supabase';

import type {
  CardType,
  InsightArea,
  Placement,
  Severity,
} from '../../supabase/functions/_shared/ai/types';

export type { Placement, Severity };

export type AiInsight = {
  id: string;
  key: string;
  check: string;
  area: InsightArea;
  severity: Severity;
  placements: Placement[];
  title: string;
  summary: string;
  suggestion: string;
  estimatedSaving: number | null;
  related: { type: CardType; id: string }[];
  metrics: Record<string, number | string | null>;
  firstSeenAt: string;
  /** When the owner marked it as read (NexGain Hospitality's Insights page), or null. */
  readAt?: string | null;
};

type InsightRow = {
  id: string;
  key: string;
  check_name: string;
  area: InsightArea;
  severity: Severity;
  placements: Placement[] | null;
  title: string;
  summary: string;
  suggestion: string;
  estimated_saving: number | string | null;
  related: { type: CardType; id: string }[] | null;
  metrics: Record<string, number | string | null> | null;
  first_seen_at: string;
  read_at?: string | null;
};

const fromRow = (r: InsightRow): AiInsight => ({
  id: r.id,
  key: r.key,
  check: r.check_name,
  area: r.area,
  severity: r.severity,
  placements: r.placements ?? [],
  title: r.title,
  summary: r.summary,
  suggestion: r.suggestion,
  estimatedSaving: r.estimated_saving === null ? null : Number(r.estimated_saving),
  related: r.related ?? [],
  metrics: r.metrics ?? {},
  firstSeenAt: r.first_seen_at,
  readAt: r.read_at ?? null,
});

export const aiInsightsStore = createStore<AiInsight[]>([]);


export function useAiInsights() {
  return aiInsightsStore.use();
}

const ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

/** Insights for one place on screen, most urgent first. */
export function insightsFor(all: AiInsight[], placement: Placement) {
  return all
    .filter((i) => i.placements.includes(placement))
    .sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || (b.estimatedSaving ?? 0) - (a.estimatedSaving ?? 0));
}

/** Active insights for the owner's business (dismissed and resolved ones are left out). */
export async function loadAiInsights() {
  const { data, error } = await supabase.from('ai_insights').select('*').eq('status', 'active');
  if (error) throw error;
  aiInsightsStore.set((data as InsightRow[]).map(fromRow));
}

/** Runs the health check now (instead of waiting for the morning) and reloads. Returns an error message or null. */
export async function refreshAiInsights(): Promise<string | null> {
  const { error } = await supabase.functions.invoke('ai-insights', { body: {} });
  if (error) return (await functionError(error, "The health check couldn't run. Please try again.")).message;
  await loadAiInsights().catch(() => {});
  return null;
}

/** Hides an insight (it stays hidden while the problem lasts). */
export async function dismissAiInsight(id: string) {
  const before = aiInsightsStore.get();
  aiInsightsStore.set(before.filter((i) => i.id !== id));
  const { error } = await supabase.from('ai_insights').update({ status: 'dismissed' }).eq('id', id);
  if (error) {
    console.warn('Could not hide insight:', error.message);
    aiInsightsStore.set(before);
    return false;
  }
  return true;
}

/** Marks an insight as read (it stays on the Insights page, without "New"). */
export async function markAiInsightRead(id: string) {
  const at = new Date().toISOString();
  aiInsightsStore.set((all) => all.map((i) => (i.id === id ? { ...i, readAt: at } : i)));
  const { error } = await supabase.from('ai_insights').update({ read_at: at }).eq('id', id);
  if (error) console.warn('Could not mark insight read:', error.message);
}

export function clearAiInsights() {
  aiInsightsStore.set([]);
}
