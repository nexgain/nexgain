// NexGain Real Estate: keeping the AI Insights fresh without working them out
// every time a page opens. They're saved in the ai_insights table and:
//   - refreshed once a day by the server's daily check (the ai-insights timer), and
//   - refreshed when listings, leads, commission or expenses have changed since
//     the last check (at most every 10 minutes), when Home or Insights is open.
import { useEffect } from 'react';

import { refreshAiInsights } from '@/data/ai-insights';
import { useExpenses } from '@/data/finance';

import { useRealEstate } from './realestate';

const MIN_GAP_MS = 10 * 60_000;
let lastSignature: string | null = null;
let lastRun = 0;
let running = false;

export function useRealEstateInsightsRefresh() {
  const re = useRealEstate();
  const expenses = useExpenses();
  const signature = re.loaded
    ? [
        re.listings.map((l) => `${l.id}:${l.stage}:${l.settlementDate ?? ''}`).join(','),
        re.leads.map((l) => `${l.id}:${l.status}:${l.nextFollowUp ?? ''}`).join(','),
        re.commissions.map((c) => `${c.id}:${c.status}`).join(','),
        re.rentals.map((r) => `${r.id}:${r.paidTo ?? ''}`).join(','),
        `${expenses.length}:${expenses.reduce((t, e) => t + e.amount, 0).toFixed(2)}`,
      ].join('|')
    : null;
  useEffect(() => {
    if (!signature || signature === lastSignature || running || Date.now() - lastRun < MIN_GAP_MS) return;
    running = true;
    lastRun = Date.now();
    lastSignature = signature;
    refreshAiInsights()
      .catch(() => null)
      .finally(() => {
        running = false;
      });
  }, [signature]);
}
