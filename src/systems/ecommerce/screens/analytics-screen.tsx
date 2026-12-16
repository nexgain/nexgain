// NexGain E-commerce: Analytics (More › Analytics). Sales by channel,
// product, category, country / state, weekday and hour; best and worst sellers
// by units, revenue or profit; average order, repeat rate, lifetime value,
// returns rate and sell-through; goals (with AI tips) and competitor prices.
// Google Analytics (traffic, conversion) is coming soon.
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { FormField, TextField } from '@/components/owner/form';
import { Button, Card, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C } from '@/constants/theme';
import { formatMoney } from '@/data/payroll';
import { useCategories } from '@/systems/retail/data/retail';
import { useProducts, useStockLevels } from '@/systems/retail/data/stock';

import { BarRow } from '../components/ec-chart';
import { Chips, InfoRow, NumberField, PickField } from '../components/ec-form';
import { ecStyles as s, Pills, Tile, Tiles } from '../components/ec-ui';
import { aiText } from '../data/ai-text';
import { competitorPrices, goals, type CompetitorPrice, type Goal } from '../data/money';
import {
  byCategory,
  byChannel,
  byCountry,
  byHour,
  byProduct,
  byRegion,
  byWeekday,
  customerMetrics,
  dayKey,
  GOAL_LABEL,
  goalActual,
  goalProgress,
  goalRange,
  PERIOD_LABEL,
  periodRange,
  rankProducts,
  sellThrough,
  type GoalMetric,
  type Period,
  type RankBy,
} from '../data/reports';
import { useReportData } from '../data/use-report';

const PERIODS = (['week', 'month', 'quarter', 'year', '30d', '90d'] as Period[]).map((id) => ({ id, label: PERIOD_LABEL[id] }));
type Split = 'channel' | 'category' | 'country' | 'state' | 'weekday' | 'hour';
const SPLITS: { id: Split; label: string }[] = [
  { id: 'channel', label: 'Channel' },
  { id: 'category', label: 'Category' },
  { id: 'country', label: 'Country' },
  { id: 'state', label: 'State' },
  { id: 'weekday', label: 'Day' },
  { id: 'hour', label: 'Hour' },
];
const money = (n: number) => formatMoney(n, { cents: false });

export function EcommerceAnalyticsScreen() {
  const [period, setPeriod] = useState<Period>('30d');
  const [split, setSplit] = useState<Split>('channel');
  const [rank, setRank] = useState<RankBy>('revenue');
  const range = periodRange(period);
  // A year of history for repeat rate, lifetime value and goals.
  const [since] = useState(() => periodRange('year', new Date(Date.now() - 365 * 86_400_000)).from);
  const { data, error } = useReportData(since);
  const products = useProducts();
  const categories = useCategories();
  const levels = useStockLevels();

  const productRows = data ? byProduct(data, range) : [];
  const catOf = (id: string) => categories.find((c) => c.id === products.find((p) => p.id === id)?.categoryId)?.name ?? '';
  const onHand = (productId: string) => {
    const p = products.find((x) => x.id === productId);
    if (!p) return 0;
    let n = 0;
    for (const v of p.variants) for (const q of levels.get(v.id)?.values() ?? []) n += q;
    return n;
  };
  const rows: { key: string; label: string; value: number; sub: string }[] = !data
    ? []
    : split === 'category'
      ? byCategory(productRows, catOf).map((c) => ({ key: c.key, label: c.key, value: c.revenue, sub: `${c.units} sold · profit ${money(c.profit)}` }))
      : split === 'weekday' || split === 'hour'
        ? (split === 'weekday' ? byWeekday(data, range) : byHour(data, range)).map((x) => ({ key: x.key, label: x.label, value: x.sales, sub: `${x.orders} orders` }))
        : (split === 'channel' ? byChannel(data, range) : split === 'country' ? byCountry(data, range) : byRegion(data, range)).map((x) => ({ key: x.key, label: x.key, value: x.sales, sub: `${x.orders} orders · profit ${money(x.profit)}` }));
  const max = Math.max(1, ...rows.map((r) => r.value));
  const ranked = rankProducts(productRows, rank);
  const metrics = data ? customerMetrics(data, range) : null;
  const fmt = (n: number) => (rank === 'units' ? `${n} sold` : money(n));

  return (
    <OwnerScreen>
      <PageHeader title="Analytics" subtitle="What sells, where, when and to whom." onBack={() => goBack('/ecommerce/menu' as never)} />
      <Pills options={PERIODS} value={period} onChange={setPeriod} />
      {error ? <Text style={s.danger}>{error}</Text> : null}
      {!data || !metrics ? (
        error ? null : <ActivityIndicator color={C.accent} />
      ) : (
        <>
          <Tiles columns={2}>
            <Tile label="Average order" value={formatMoney(metrics.averageOrder)} sub={`${metrics.orders} orders`} />
            <Tile label="Repeat customers" value={`${metrics.repeatRate}%`} sub={`${metrics.customers} customers · ${metrics.newCustomers} new`} />
            <Tile label="Lifetime value" value={money(metrics.lifetimeValue)} sub="Average spent per customer" />
            <Tile label="Returns rate" value={`${metrics.returnsRate}%`} sub="Orders returned or refunded" warn={metrics.returnsRate > 10} />
          </Tiles>
          <Card title="Sales by">
            <Chips options={SPLITS} value={split} onChange={(v) => setSplit(v as Split)} />
            {rows.every((r) => r.value === 0) ? <Text style={s.muted}>No sales in this period.</Text> : null}
            {rows.map((r) => (r.value > 0 || split === 'weekday' ? <BarRow key={r.key} label={r.label} value={r.value} max={max} text={money(r.value)} sub={r.sub} /> : null))}
            {split === 'state' ? <Text style={s.small}>Australian orders by state (from the shipping address).</Text> : null}
          </Card>
          <Card title="Best and worst sellers">
            <Chips
              options={[
                { id: 'units', label: 'Units' },
                { id: 'revenue', label: 'Revenue' },
                { id: 'profit', label: 'Profit' },
              ]}
              value={rank}
              onChange={(v) => setRank(v as RankBy)}
            />
            <Text style={s.section}>Best</Text>
            {ranked.best.map((p) => (
              <InfoRow key={p.productId} label={p.name} value={fmt(p[rank])} tone="good" />
            ))}
            {ranked.worst.length ? <Text style={s.section}>Worst</Text> : null}
            {ranked.worst.map((p) => (
              <InfoRow key={p.productId} label={p.name} value={fmt(p[rank])} tone={p[rank] < 0 ? 'bad' : 'warn'} />
            ))}
            {productRows.length === 0 ? <Text style={s.muted}>No products sold in this period.</Text> : null}
            {(() => {
              const sold = new Set(productRows.map((p) => p.productId));
              const none = products.filter((p) => !p.archived && !sold.has(p.id) && onHand(p.id) > 0);
              return none.length ? <Text style={s.warn}>Didn’t sell at all: {none.slice(0, 6).map((p) => p.name).join(', ')}{none.length > 6 ? ` and ${none.length - 6} more` : ''}.</Text> : null;
            })()}
          </Card>
          <Card title="Sell-through (sold ÷ stock you had)">
            {productRows
              .filter((p) => !p.productId.startsWith('name:'))
              .sort((a, b) => b.units - a.units)
              .slice(0, 12)
              .map((p) => {
                const st = sellThrough(p.units, onHand(p.productId));
                return <InfoRow key={p.productId} label={p.name} value={st == null ? '–' : `${st}%`} tone={st != null && st > 80 ? 'warn' : undefined} />;
              })}
            <Text style={s.small}>Over 80% means you may sell out soon; very low means too much stock.</Text>
          </Card>
          <Goals data={data} />
          <Competitors />
          <Card title="Website traffic">
            <Text style={s.muted}>Google Analytics (visitors, conversion rate, where shoppers come from): coming soon.</Text>
          </Card>
        </>
      )}
    </OwnerScreen>
  );
}

function Goals({ data }: { data: NonNullable<ReturnType<typeof useReportData>['data']> }) {
  const [list, setList] = useState<Goal[] | null>(null);
  const [edit, setEdit] = useState<Goal | null>(null);
  const [tips, setTips] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const reload = useCallback(() => {
    goals.load().then(setList);
  }, []);
  useFocusEffect(reload);
  const today = dayKey(new Date());
  const shown = (list ?? []).map((g) => {
    const r = goalRange(g.period);
    const actual = goalActual(data, g.metric, r);
    return { g, r, actual, ...goalProgress(g.metric, actual, g.target, r, today) };
  });
  const isMoney = (m: GoalMetric) => m === 'sales' || m === 'profit' || m === 'average_order';
  const show = (m: GoalMetric, n: number) => (isMoney(m) ? money(n) : m === 'repeat_rate' ? `${n}%` : String(Math.round(n)));
  return (
    <Card title="Goals">
      {shown.map(({ g, actual, pct, onTrack }) => (
        <BarRow
          key={g.id}
          label={`${GOAL_LABEL[g.metric]} this ${g.period}`}
          value={Math.min(actual, g.target)}
          max={g.target}
          text={`${show(g.metric, actual)} of ${show(g.metric, g.target)}`}
          sub={`${pct}% · ${onTrack ? 'on track' : 'behind'} · tap to change`}
          onPress={() => setEdit(g)}
        />
      ))}
      {list && list.length === 0 && !edit ? <Text style={s.muted}>Set a goal (sales, profit, orders...) and NexGain tracks it here.</Text> : null}
      {edit ? (
        <View style={{ gap: 8 }}>
          <Chips options={(Object.keys(GOAL_LABEL) as GoalMetric[]).map((id) => ({ id, label: GOAL_LABEL[id] }))} value={edit.metric} onChange={(metric) => setEdit({ ...edit, metric })} />
          <Chips
            options={[
              { id: 'week', label: 'Week' },
              { id: 'month', label: 'Month' },
              { id: 'quarter', label: 'Quarter' },
              { id: 'year', label: 'Year (July–June)' },
            ]}
            value={edit.period}
            onChange={(period) => setEdit({ ...edit, period: period as Goal['period'] })}
          />
          <NumberField label={edit.metric === 'repeat_rate' ? 'Target %' : 'Target'} value={edit.target} onChange={(target) => setEdit({ ...edit, target: target ?? 0 })} />
          <Button
            label="Save goal"
            onPress={async () => {
              const r = await goals.save(edit);
              if ('error' in r) setMsg(r.error);
              else {
                setEdit(null);
                setMsg(null);
                reload();
              }
            }}
          />
          {edit.id ? (
            <Button
              label="Delete goal"
              variant="secondary"
              onPress={async () => {
                await goals.remove(edit.id!);
                setEdit(null);
                reload();
              }}
            />
          ) : null}
          <Button label="Cancel" variant="secondary" onPress={() => setEdit(null)} />
        </View>
      ) : (
        <Button label="Add a goal" variant="secondary" onPress={() => setEdit({ id: null, metric: 'sales', period: 'month', target: 10000, startsOn: today, notes: '' })} />
      )}
      {shown.length ? (
        <Button
          label={busy ? 'Thinking…' : 'AI tips to reach my goals'}
          variant="secondary"
          disabled={busy}
          onPress={async () => {
            setBusy(true);
            const m = customerMetrics(data, periodRange('30d'));
            const r = await aiText({
              kind: 'goal_tips',
              notes: `Goals: ${shown.map((x) => `${GOAL_LABEL[x.g.metric]} this ${x.g.period}: ${show(x.g.metric, x.actual)} of ${show(x.g.metric, x.g.target)} (${x.onTrack ? 'on track' : 'behind'})`).join('; ')}.\nLast 30 days: ${m.orders} orders, average order ${m.averageOrder}, repeat rate ${m.repeatRate}%, returns ${m.returnsRate}%.\nTop products: ${byProduct(data, periodRange('30d'))
                .sort((a, b) => b.revenue - a.revenue)
                .slice(0, 5)
                .map((p) => p.name)
                .join(', ')}.`,
            });
            setBusy(false);
            setTips(r.text ?? r.error);
          }}
        />
      ) : null}
      {tips ? <Text style={s.body}>{tips}</Text> : null}
      {msg ? <Text style={s.danger}>{msg}</Text> : null}
    </Card>
  );
}

function Competitors() {
  const products = useProducts();
  const [list, setList] = useState<CompetitorPrice[] | null>(null);
  const [edit, setEdit] = useState<CompetitorPrice | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const reload = useCallback(() => {
    competitorPrices.load().then(setList);
  }, []);
  useFocusEffect(reload);
  // The latest price per product + competitor.
  const latest = new Map<string, CompetitorPrice>();
  for (const c of list ?? []) if (!latest.has(`${c.productId}|${c.competitor}`)) latest.set(`${c.productId}|${c.competitor}`, c);
  return (
    <Card title="Competitor price watch">
      {[...latest.values()].map((c) => {
        const p = products.find((x) => x.id === c.productId);
        const mine = p?.sellPrice ?? null;
        const theirs = c.price + (c.shipping ?? 0);
        const history = (list ?? []).filter((x) => x.productId === c.productId && x.competitor === c.competitor);
        const prev = history[1];
        return (
          <InfoRow
            key={c.id}
            label={`${p?.name ?? 'Product'} · ${c.competitor}${prev && prev.price !== c.price ? ` (was ${formatMoney(prev.price)})` : ''}`}
            value={`${formatMoney(theirs)}${mine != null ? ` vs ${formatMoney(mine)}` : ''}`}
            tone={mine != null ? (theirs < mine ? 'warn' : 'good') : undefined}
          />
        );
      })}
      {list && list.length === 0 && !edit ? <Text style={s.muted}>Note competitors’ prices for your products (check their sites every week or two) to see when you’re being undercut.</Text> : null}
      {edit ? (
        <View style={{ gap: 8 }}>
          <PickField label="Your product" value={edit.productId} options={products.filter((p) => !p.archived).map((p) => ({ id: p.id, label: p.name }))} onChange={(productId) => setEdit({ ...edit, productId })} />
          <FormField label="Competitor">
            <TextField value={edit.competitor} onChangeText={(competitor) => setEdit({ ...edit, competitor })} accessibilityLabel="Competitor" />
          </FormField>
          <FormField label="Link (optional)">
            <TextField value={edit.url} onChangeText={(url) => setEdit({ ...edit, url })} autoCapitalize="none" keyboardType="url" accessibilityLabel="Link" />
          </FormField>
          <NumberField label="Their price" value={edit.price} onChange={(price) => setEdit({ ...edit, price: price ?? 0 })} />
          <NumberField label="Their shipping (optional)" value={edit.shipping} onChange={(shipping) => setEdit({ ...edit, shipping })} />
          <Button
            label="Save price"
            onPress={async () => {
              if (!edit.productId || !edit.competitor.trim()) return setMsg('Choose the product and enter the competitor.');
              const r = await competitorPrices.save(edit);
              if ('error' in r) setMsg(r.error);
              else {
                setEdit(null);
                setMsg(null);
                reload();
              }
            }}
          />
          <Button label="Cancel" variant="secondary" onPress={() => setEdit(null)} />
        </View>
      ) : (
        <Button label="Add a competitor price" variant="secondary" onPress={() => setEdit({ id: null, productId: null, competitor: '', url: '', price: 0, shipping: null, checkedOn: dayKey(new Date()), notes: '' })} />
      )}
      {msg ? <Text style={s.danger}>{msg}</Text> : null}
    </Card>
  );
}
