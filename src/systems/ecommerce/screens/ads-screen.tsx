// NexGain E-commerce: Ads (More › Ads; Home's "Ad spend vs profit").
// VIEW-ONLY Meta ads tracking: NexGain never creates, edits, pauses or changes
// ads or budgets. "Open in Ads Manager" goes to Meta to make changes.
//   Connect Meta (Facebook Login for Business, read-only) and pick ad accounts.
//   Date range; totals (spend, reach, impressions, clicks, CTR, cost per click,
//   purchases, purchase value, ROAS, cost per purchase, REAL profit after
//   landed cost, shipping, packaging, fees and ad spend); spend / sales /
//   profit by day; campaigns -> ad sets -> ads (thumbnail and text), sortable
//   by spend, ROAS or profit, filter active / paused; link each ad or campaign
//   to the product it sells; best / worst ads and advice.
//   Synced every 3 hours (and pull "Refresh"). Ad spend goes into Expenses.
//   Google Ads and TikTok Ads: coming soon.
import { Image } from 'expo-image';
import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { FormField, SwitchRow, TextField } from '@/components/owner/form';
import { Badge, Button, Card, EmptyState, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { formatMoney } from '@/data/payroll';
import { useProducts } from '@/systems/retail/data/stock';

import { EcIcons, ecStyles as s, Pills, Tile, Tiles } from '../components/ec-ui';
import { Chips, InfoRow, PickField } from '../components/ec-form';
import {
  AD_RANGES,
  adAdvice,
  adRange,
  adRows,
  adsManagerUrl,
  byDay,
  chooseAccounts,
  connectMeta,
  disconnectMeta,
  isActiveStatus,
  linkAdProduct,
  linkCampaignProduct,
  loadAdData,
  loadAdSetup,
  refreshAccounts,
  STATUS_LABEL,
  syncAds,
  totals,
  type AdRange,
  type AdRow,
} from '../data/ads';

type Sort = 'spend' | 'roas' | 'profit';

export function EcommerceAdsScreen() {
  const products = useProducts();
  const [setup, setSetup] = useState<Awaited<ReturnType<typeof loadAdSetup>> | null>(null);
  const [range, setRange] = useState<AdRange>('7d');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [data, setData] = useState<Awaited<ReturnType<typeof loadAdData>> | null>(null);
  const [sort, setSort] = useState<Sort>('spend');
  const [activeOnly, setActiveOnly] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [picking, setPicking] = useState<Set<string> | null>(null);

  const span = adRange(range, range === 'custom' && /^\d{4}-\d{2}-\d{2}$/.test(custom.from) && /^\d{4}-\d{2}-\d{2}$/.test(custom.to) ? custom : null);
  const reload = useCallback(() => {
    loadAdSetup().then(setSetup);
    loadAdData(span.from, span.to).then(setData);
  }, [span.from, span.to]);
  useFocusEffect(reload);

  const rows = useMemo(() => (data ? adRows(data) : []), [data]);
  if (!setup) {
    return (
      <OwnerScreen>
        <PageHeader title="Ads" onBack={() => goBack('/ecommerce/menu' as never)} />
        <ActivityIndicator color={C.accent} />
      </OwnerScreen>
    );
  }
  const connected = setup.connection?.status === 'connected' || setup.connection?.status === 'error';
  const selected = setup.accounts.filter((a) => a.selected);
  const t = totals(data?.daily ?? []);
  const realProfit = rows.reduce((x, r) => x + r.profit, 0);
  const shown = rows.filter((r) => !activeOnly || isActiveStatus(r.status)).sort((a, b) => (sort === 'spend' ? b.spend - a.spend : sort === 'roas' ? b.roas - a.roas : b.profit - a.profit));
  const days = data ? byDay(rows, data.daily, span.from, span.to) : [];
  const advice = adAdvice(rows);
  const productOptions = products.filter((p) => !p.archived).map((p) => ({ id: p.id, label: p.name }));

  async function act(fn: () => Promise<{ error: string | null }>, ok: string) {
    setBusy(true);
    setMessage(null);
    const r = await fn();
    setBusy(false);
    setMessage(r.error ? { text: r.error, error: true } : { text: ok });
    reload();
  }

  return (
    <OwnerScreen>
      <PageHeader title="Ads" subtitle="View-only: NexGain never changes your ads or budgets." onBack={() => goBack('/ecommerce/menu' as never)} />
      {message ? <Text style={message.error ? s.danger : styles.ok}>{message.text}</Text> : null}

      {!connected ? (
        <Card title="Meta (Facebook & Instagram ads)">
          <Text style={s.body}>See your ad spend, sales and the REAL profit after product costs, shipping, packaging and fees. NexGain only reads your ads.</Text>
          {setup.ready ? (
            <Button
              label={busy ? 'Opening Meta…' : 'Connect Meta'}
              disabled={busy}
              onPress={async () => {
                setBusy(true);
                const e = await connectMeta();
                setBusy(false);
                setMessage(e ? { text: e, error: true } : null);
                reload();
              }}
            />
          ) : (
            <Badge label="Coming soon" tone="neutral" />
          )}
        </Card>
      ) : (
        <Card>
          <View style={s.row}>
            <View style={s.flex}>
              <Text style={s.title}>Meta · {setup.connection?.userName || 'connected'}</Text>
              <Text style={s.small}>
                {selected.length ? selected.map((a) => a.name).join(', ') : 'No ad accounts chosen'}
                {setup.connection?.lastSyncedAt ? ` · updated ${new Date(setup.connection.lastSyncedAt).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}` : ''}
              </Text>
              {setup.connection?.lastError ? <Text style={[s.small, s.danger]}>{setup.connection.lastError}</Text> : null}
            </View>
          </View>
          <View style={styles.links}>
            <Pressable onPress={() => act(syncAds, 'Updated.')} disabled={busy} accessibilityRole="button" hitSlop={6}>
              <Text style={styles.link}>{busy ? 'Working…' : 'Refresh'}</Text>
            </Pressable>
            <Pressable
              onPress={async () => {
                await refreshAccounts();
                const fresh = await loadAdSetup();
                setSetup(fresh);
                setPicking(new Set(fresh.accounts.filter((a) => a.selected).map((a) => a.id)));
              }}
              accessibilityRole="button"
              hitSlop={6}>
              <Text style={styles.link}>Choose ad accounts</Text>
            </Pressable>
            {setup.connection?.status === 'error' ? (
              <Pressable onPress={() => connectMeta().then(reload)} accessibilityRole="button" hitSlop={6}>
                <Text style={styles.link}>Connect again</Text>
              </Pressable>
            ) : null}
            <Pressable onPress={() => act(disconnectMeta, 'Disconnected.')} accessibilityRole="button" hitSlop={6}>
              <Text style={[styles.link, s.danger]}>Disconnect</Text>
            </Pressable>
          </View>
          {picking || selected.length === 0 ? (
            <View style={styles.form}>
              <Text style={s.title}>Which ad accounts?</Text>
              {setup.accounts.map((a) => {
                const on = (picking ?? new Set<string>()).has(a.id);
                return (
                  <SwitchRow
                    key={a.id}
                    label={`${a.name} (${a.currency})`}
                    value={on}
                    onChange={(v) => {
                      const next = new Set(picking ?? []);
                      if (v) next.add(a.id);
                      else next.delete(a.id);
                      setPicking(next);
                    }}
                  />
                );
              })}
              {setup.accounts.length === 0 ? <Text style={s.muted}>This login can’t see any ad accounts.</Text> : null}
              <Button
                label={busy ? 'Bringing in your ads…' : 'Save and bring in my ads'}
                disabled={busy || !(picking && picking.size)}
                onPress={async () => {
                  await act(() => chooseAccounts([...(picking ?? [])]), 'Your ads are in. They update every 3 hours.');
                  setPicking(null);
                }}
              />
            </View>
          ) : null}
        </Card>
      )}

      <Pills options={AD_RANGES} value={range} onChange={setRange} />
      {range === 'custom' ? (
        <View style={styles.two}>
          <View style={s.flex}>
            <FormField label="From (YYYY-MM-DD)">
              <TextField value={custom.from} onChangeText={(from) => setCustom({ ...custom, from })} accessibilityLabel="From" />
            </FormField>
          </View>
          <View style={s.flex}>
            <FormField label="To (YYYY-MM-DD)">
              <TextField value={custom.to} onChangeText={(to) => setCustom({ ...custom, to })} accessibilityLabel="To" />
            </FormField>
          </View>
        </View>
      ) : null}

      {!data ? (
        <ActivityIndicator color={C.accent} />
      ) : data.daily.length === 0 ? (
        <Card>
          <EmptyState icon={EcIcons.ads} message={connected ? 'No ad spend in this period.' : 'Connect Meta to see your ads here.'} />
        </Card>
      ) : (
        <>
          <Tiles columns={2}>
            <Tile label="Spend" value={formatMoney(t.spend, { cents: false })} />
            <Tile label="Real profit after ads" value={formatMoney(realProfit, { cents: false })} warn={realProfit < 0} sub="After landed cost, shipping, packaging, fees" />
            <Tile label="Purchases (Meta)" value={String(Math.round(t.purchases))} sub={`${formatMoney(t.costPerPurchase)} each`} />
            <Tile label="Sales (Meta)" value={formatMoney(t.value, { cents: false })} sub={`ROAS ${t.roas}x`} />
          </Tiles>
          <Card>
            <InfoRow label="Impressions" value={t.impressions.toLocaleString('en-AU')} />
            <InfoRow label="Reach (added up by day)" value={t.reach.toLocaleString('en-AU')} />
            <InfoRow label="Clicks" value={`${t.clicks.toLocaleString('en-AU')} · CTR ${t.ctr}%`} />
            <InfoRow label="Cost per click" value={formatMoney(t.cpc)} />
            <Text style={s.small}>Purchases and sales are what Meta reports. Real profit uses your own costs.</Text>
          </Card>

          <Card title="Spend, sales and profit by day">
            <DayChart days={days} />
          </Card>

          {advice.length ? (
            <Card title="AI advice (NexGain doesn’t change your ads)">
              {advice.map((a) => (
                <Text key={a.id} style={[s.body, a.tone === 'bad' ? s.danger : a.tone === 'warn' ? s.warn : styles.okText]}>
                  • {a.text}
                </Text>
              ))}
            </Card>
          ) : null}

          <Chips
            options={[
              { id: 'spend', label: 'Most spend' },
              { id: 'roas', label: 'Best ROAS' },
              { id: 'profit', label: 'Best profit' },
            ]}
            value={sort}
            onChange={setSort}
          />
          <SwitchRow label="Active ads only" value={activeOnly} onChange={setActiveOnly} />

          {data.campaigns
            .filter((c) => shown.some((r) => r.campaign === c.externalId))
            .map((c) => {
              const ads = shown.filter((r) => r.campaign === c.externalId);
              const ct = totals(ads);
              const profit = ads.reduce((x, r) => x + r.profit, 0);
              const account = setup.accounts.find((a) => a.id === c.accountId);
              return (
                <Card key={c.id}>
                  <Pressable onPress={() => setOpen(open === c.id ? null : c.id)} accessibilityRole="button">
                    <View style={s.row}>
                      <Text style={[s.title, s.flex]}>{c.name}</Text>
                      <Badge label={STATUS_LABEL[c.status] ?? c.status} tone={isActiveStatus(c.status) ? 'success' : c.status === 'DISAPPROVED' ? 'danger' : 'neutral'} />
                    </View>
                    <Text style={s.small}>
                      {formatMoney(ct.spend, { cents: false })} spent · ROAS {ct.roas}x ·{' '}
                      <Text style={profit < 0 ? s.danger : styles.okText}>real profit {formatMoney(profit, { cents: false })}</Text>
                    </Text>
                  </Pressable>
                  {open === c.id ? (
                    <View style={styles.form}>
                      <PickField
                        label="Product this campaign sells (for real profit)"
                        value={c.productId}
                        options={productOptions}
                        onChange={async (pid) => {
                          await linkCampaignProduct(c.id, pid);
                          reload();
                        }}
                        allowNone="Not set (uses your average order)"
                      />
                      {data.adsets
                        .filter((x) => x.campaign === c.externalId && ads.some((r) => r.adset === x.externalId))
                        .map((set) => (
                          <View key={set.externalId} style={styles.adset}>
                            <Text style={s.title}>
                              {set.name} <Text style={s.small}>· {STATUS_LABEL[set.status] ?? set.status}</Text>
                            </Text>
                            {ads
                              .filter((r) => r.adset === set.externalId)
                              .map((r) => (
                                <AdCard key={r.id} r={r} productOptions={productOptions} onLinked={reload} />
                              ))}
                          </View>
                        ))}
                      {ads
                        .filter((r) => !data.adsets.some((x) => x.externalId === r.adset))
                        .map((r) => (
                          <AdCard key={r.id} r={r} productOptions={productOptions} onLinked={reload} />
                        ))}
                      {account ? (
                        <Pressable onPress={() => Linking.openURL(adsManagerUrl(account.externalId))} accessibilityRole="link" hitSlop={6}>
                          <Text style={styles.link}>Open in Ads Manager</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  ) : null}
                </Card>
              );
            })}
        </>
      )}
      <Card>
        <Text style={s.title}>Google Ads & TikTok Ads</Text>
        <Text style={s.small}>Coming soon.</Text>
      </Card>
    </OwnerScreen>
  );
}

function AdCard({ r, productOptions, onLinked }: { r: AdRow; productOptions: { id: string; label: string }[]; onLinked: () => void }) {
  return (
    <View style={styles.ad}>
      <View style={s.row}>
        {r.thumbnail ? <Image source={{ uri: r.thumbnail }} style={styles.thumb} contentFit="cover" accessibilityLabel="Ad image" /> : <View style={styles.thumb} />}
        <View style={s.flex}>
          <Text style={s.title} numberOfLines={1}>
            {r.name}
          </Text>
          <Text style={s.small}>
            {STATUS_LABEL[r.status] ?? r.status} · {formatMoney(r.spend)} · {Math.round(r.purchases)} purchases · ROAS {r.roas}x
          </Text>
          <Text style={[s.small, r.profit < 0 ? s.danger : styles.okText]}>Real profit {formatMoney(r.profit)}</Text>
        </View>
      </View>
      {r.title || r.body ? (
        <Text style={s.small} numberOfLines={3}>
          {[r.title, r.body].filter(Boolean).join(' — ')}
        </Text>
      ) : null}
      <PickField
        label="Product this ad sells"
        value={r.productId}
        options={productOptions}
        onChange={async (pid) => {
          await linkAdProduct(r.id, pid);
          onLinked();
        }}
        allowNone="Same as the campaign"
      />
    </View>
  );
}

/** Bars per day: spend (grey), sales (blue), profit (green / red). */
function DayChart({ days }: { days: { day: string; spend: number; sales: number; profit: number }[] }) {
  const max = Math.max(1, ...days.flatMap((d) => [d.spend, d.sales, Math.abs(d.profit)]));
  const h = (v: number) => Math.max(2, Math.round((Math.abs(v) / max) * 90));
  return (
    <View>
      <View style={styles.chart}>
        {days.slice(-31).map((d) => (
          <View key={d.day} style={styles.col} accessibilityLabel={`${d.day}: spend ${d.spend}, sales ${d.sales}, profit ${d.profit}`}>
            <View style={styles.bars}>
              <View style={[styles.bar, { height: h(d.spend), backgroundColor: C.neutral }]} />
              <View style={[styles.bar, { height: h(d.sales), backgroundColor: C.accent }]} />
              <View style={[styles.bar, { height: h(d.profit), backgroundColor: d.profit < 0 ? C.danger : C.success }]} />
            </View>
            {days.length <= 8 ? <Text style={styles.dayLabel}>{d.day.slice(8)}</Text> : null}
          </View>
        ))}
      </View>
      <Text style={s.small}>Grey: spend · Blue: sales · Green/red: real profit</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  ok: { color: C.success, fontSize: 14, fontWeight: '600' },
  okText: { color: C.success },
  link: { color: C.accent, fontSize: 14, fontWeight: '700' },
  links: { flexDirection: 'row', gap: Spacing.four, flexWrap: 'wrap', marginTop: Spacing.two },
  form: { gap: Spacing.two, paddingTop: Spacing.two },
  two: { flexDirection: 'row', gap: Spacing.two },
  adset: { gap: Spacing.two, paddingTop: Spacing.two, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  ad: { gap: Spacing.one + 2, padding: Spacing.two, borderRadius: Radius.medium, backgroundColor: C.background },
  thumb: { width: 48, height: 48, borderRadius: Radius.small, backgroundColor: C.accentSoft },
  chart: { flexDirection: 'row', alignItems: 'flex-end', gap: 2, height: 110 },
  col: { flex: 1, alignItems: 'center' },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 1 },
  bar: { width: 4, borderRadius: 1 },
  dayLabel: { fontSize: 10, color: C.textSecondary },
});
