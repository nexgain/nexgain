// NexGain E-commerce: Profit (Money › Profit). Real profit for a period, how
// it's worked out (sales less GST, refunds, product costs, shipping,
// packaging, fees, stock written off, ad spend and other expenses), over time
// (day / week / month), and per channel, product and order.
import { useState } from 'react';
import { ActivityIndicator, Text } from 'react-native';

import { Card, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C } from '@/constants/theme';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';

import { BarRow } from '../components/ec-chart';
import { Chips, InfoRow } from '../components/ec-form';
import { ecStyles as s, Hero, Pills } from '../components/ec-ui';
import { byChannel, byProduct, dayOf, type Grouping, isLive, orderProfit, PERIOD_LABEL, periodRange, previousRange, profitOverTime, profitTotals, type Period } from '../data/reports';
import { useReportData } from '../data/use-report';

const PERIODS = (['week', 'month', 'quarter', 'year', '30d', '90d'] as Period[]).map((id) => ({ id, label: PERIOD_LABEL[id] }));
const m = (n: number) => formatMoney(n);
const minus = (n: number) => (n ? `−${formatMoney(n)}` : formatMoney(0));

export function EcommerceProfitScreen() {
  const [period, setPeriod] = useState<Period>('month');
  const [group, setGroup] = useState<Grouping>('day');
  const range = periodRange(period);
  const prev = previousRange(range);
  const { data, error } = useReportData(prev.from);

  const t = data ? profitTotals(data, range) : null;
  const before = data ? profitTotals(data, prev) : null;
  const change = t && before && before.profit !== 0 ? Math.round(((t.profit - before.profit) / Math.abs(before.profit)) * 100) : null;
  const time = data ? profitOverTime(data, range, group) : [];
  const timeMax = Math.max(1, ...time.map((x) => Math.abs(x.profit)));
  const channels = data ? byChannel(data, range) : [];
  const chMax = Math.max(1, ...channels.map((x) => Math.abs(x.profit)));
  const products = data ? byProduct(data, range).sort((a, b) => b.profit - a.profit) : [];
  const prMax = Math.max(1, ...products.map((x) => Math.abs(x.profit)));
  const losing = products.filter((p) => p.profit < 0);
  const orders = data ? data.orders.filter((o) => isLive(o) && dayOf(o.placedAt) >= range.from && dayOf(o.placedAt) <= range.to).slice(0, 25) : [];

  return (
    <OwnerScreen>
      <PageHeader title="Profit" subtitle="Your real profit after every cost." onBack={() => goBack('/ecommerce/money' as never)} />
      <Pills options={PERIODS} value={period} onChange={setPeriod} />
      {error ? <Text style={s.danger}>{error}</Text> : null}
      {!t ? (
        error ? null : <ActivityIndicator color={C.accent} />
      ) : (
        <>
          <Hero
            label={`Real profit · ${PERIOD_LABEL[period].toLowerCase()}`}
            value={formatMoney(t.profit, { cents: false })}
            sub={`${t.margin != null ? `${t.margin}% of sales` : 'No sales yet'}${change != null ? ` · ${change >= 0 ? '▲' : '▼'} ${Math.abs(change)}% vs the period before` : ''}`}
          />
          <Card title="How it’s worked out">
            <InfoRow label={`Sales (${t.orders} orders)`} value={m(t.sales)} />
            <InfoRow label="Refunds" value={minus(t.refunds)} />
            {t.gst ? <InfoRow label="GST (paid to the ATO)" value={minus(t.gst)} /> : null}
            <InfoRow label="Product costs" value={minus(t.goods)} />
            <InfoRow label="Shipping" value={minus(t.shipping)} />
            <InfoRow label="Packaging" value={minus(t.packaging)} />
            <InfoRow label="Payment & platform fees" value={minus(t.fees)} />
            <InfoRow label="Profit from orders" value={m(t.grossProfit)} strong />
            <InfoRow label="Stock written off" value={minus(t.writeOffs)} />
            <InfoRow label="Ad spend" value={minus(t.ads)} />
            <InfoRow label="Other expenses" value={minus(t.expenses)} />
            <InfoRow label="Real profit" value={m(t.profit)} strong tone={t.profit < 0 ? 'bad' : 'good'} />
            {t.goods === 0 && t.orders > 0 ? <Text style={s.warn}>Add what your products cost you (Products › a product › Cost) so profit is right.</Text> : null}
          </Card>
          <Card title="Over time">
            <Chips
              options={[
                { id: 'day', label: 'Day' },
                { id: 'week', label: 'Week' },
                { id: 'month', label: 'Month' },
              ]}
              value={group}
              onChange={(g) => setGroup(g as Grouping)}
            />
            {time.length === 0 ? <Text style={s.muted}>Nothing in this period yet.</Text> : null}
            {time.map((x) => (
              <BarRow key={x.key} label={x.key} value={x.profit} max={timeMax} text={formatMoney(x.profit, { cents: false })} sub={`Sales ${formatMoney(x.sales, { cents: false })} · costs ${formatMoney(x.costs, { cents: false })}`} />
            ))}
          </Card>
          <Card title="By channel">
            {channels.length === 0 ? <Text style={s.muted}>No orders in this period.</Text> : null}
            {channels.map((c) => (
              <BarRow key={c.key} label={c.key} value={c.profit} max={chMax} text={formatMoney(c.profit, { cents: false })} sub={`${c.orders} orders · sales ${formatMoney(c.sales, { cents: false })}`} />
            ))}
            <Text style={s.small}>Before ad spend and other expenses (they aren’t tied to one channel).</Text>
          </Card>
          <Card title="By product (most profit first)">
            {products.slice(0, 15).map((p) => (
              <BarRow key={p.productId} label={p.name} value={p.profit} max={prMax} text={formatMoney(p.profit, { cents: false })} sub={`${p.units} sold · sales ${formatMoney(p.revenue, { cents: false })}`} />
            ))}
            {losing.length ? <Text style={s.warn}>{losing.length} product{losing.length === 1 ? ' is' : 's are'} losing money after costs, shipping and fees: {losing.slice(0, 5).map((p) => p.name).join(', ')}.</Text> : null}
          </Card>
          <Card title="Per order (latest)">
            {orders.map((o) => {
              const p = orderProfit(o, data!.usesGst);
              return <InfoRow key={o.id} label={`${o.number} · ${o.channel}`} value={formatMoney(p)} tone={p < 0 ? 'bad' : undefined} />;
            })}
            {orders.length ? (
              <Text style={[s.small, { color: C.accent }]} onPress={() => router.navigate('/ecommerce/orders' as never)}>
                Open Orders to see each order’s profit in full
              </Text>
            ) : null}
          </Card>
        </>
      )}
    </OwnerScreen>
  );
}
