// NexGain Hospitality: keeping the Insights fresh without working them out
// every time a page opens. They're saved in the ai_insights table and:
//   - refreshed once a day by the server's daily check (the ai-insights timer), and
//   - refreshed when new sales or expenses have come in since the last check
//     (at most every 10 minutes), when the Dashboard or Insights page is open.
import { useEffect } from 'react';

import { refreshAiInsights } from '@/data/ai-insights';
import { useExpenses } from '@/data/finance';
import { useSales } from '@/systems/hospitality/data/menu';

const MIN_GAP_MS = 10 * 60_000;
let lastSignature: string | null = null;
let lastRun = 0;
let running = false;

/** What the sales and expenses look like now: changes when any are added, changed or removed. */
export function dataSignature(sales: { id: string; total: number }[], expenses: { id: string; amount: number; date: string }[]) {
  const s = sales.reduce((t, x) => t + x.total, 0).toFixed(2);
  const e = expenses.reduce((t, x) => t + x.amount, 0).toFixed(2);
  return `${sales.length}:${s}|${expenses.length}:${e}`;
}

/** Refreshes the insights now if new sales or expenses came in (or it's the first look this session). */
export function useInsightsAutoRefresh() {
  const sales = useSales();
  const expenses = useExpenses();
  const signature = dataSignature(sales, expenses);
  useEffect(() => {
    if (signature === lastSignature || running || Date.now() - lastRun < MIN_GAP_MS) return;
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
