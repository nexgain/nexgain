// =============================================================================
//  NexGain E-commerce part 6: Meta ads, VIEW-ONLY. NexGain never creates,
//  edits, pauses or changes ads or budgets: the owner does that in Meta Ads
//  Manager. supabase/migrations/20270105000000_ec_meta_ads.sql, ec-meta.
//
//  Real profit from ads: each ad's purchases x the real profit per sale of
//  the product it sells (after landed cost, shipping, packaging and fees),
//  less what the ad cost. Ads not linked to a product use the average real
//  profit per order. CTR, cost per click, ROAS and cost per purchase are
//  worked out here from Meta's spend, clicks, impressions and purchases.
// =============================================================================
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';

import { addDaysKey, todayKey } from '@/data/business-time';
import { businessStore } from '@/data/business';
import { functionError } from '@/data/connected-accounts';
import { supabase } from '@/lib/supabase';

type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));
const num = (v: unknown) => (v == null || v === '' ? 0 : Number(v) || 0);
const businessId = () => businessStore.get()?.id ?? null;
const r2 = (n: number) => Math.round(n * 100) / 100;

async function meta<T>(body: Row) {
  const { data, error } = await supabase.functions.invoke('ec-meta', { body });
  if (error) return { data: null as T | null, error: (await functionError(error, 'Something went wrong. Please try again.')).message };
  return { data: data as T, error: null as string | null };
}

// ---------------------------------------------------------------------------
// Connection
// ---------------------------------------------------------------------------

export type AdConnection = { status: 'connected' | 'error' | 'disconnected'; userName: string; lastSyncedAt: string | null; lastError: string; tokenExpiresAt: string | null };
export type AdAccount = { id: string; externalId: string; name: string; currency: string; accountStatus: number | null; selected: boolean; lastSyncedAt: string | null };

export async function loadAdSetup() {
  const id = businessId();
  if (!id) return { ready: false, connection: null as AdConnection | null, accounts: [] as AdAccount[] };
  const [st, c, a] = await Promise.all([
    meta<{ ready: boolean }>({ action: 'status' }),
    supabase.from('ec_ad_connections').select('*').eq('business_id', id).eq('provider', 'meta').maybeSingle(),
    supabase.from('ec_ad_accounts').select('*').eq('business_id', id).eq('provider', 'meta').order('name'),
  ]);
  const r = c.data as Row | null;
  return {
    ready: st.data?.ready === true,
    connection: r
      ? { status: (['connected', 'error'].includes(str(r.status)) ? r.status : 'disconnected') as AdConnection['status'], userName: str(r.external_user_name), lastSyncedAt: (r.last_synced_at as string | null) ?? null, lastError: str(r.last_error), tokenExpiresAt: (r.token_expires_at as string | null) ?? null }
      : null,
    accounts: ((a.data ?? []) as Row[]).map((x) => ({
      id: str(x.id),
      externalId: str(x.external_id),
      name: str(x.name),
      currency: str(x.currency) || 'AUD',
      accountStatus: x.account_status == null ? null : num(x.account_status),
      selected: x.selected === true,
      lastSyncedAt: (x.last_synced_at as string | null) ?? null,
    })),
  };
}

/** Facebook Login for Business (read-only ads access). Returns when the owner comes back. */
export async function connectMeta(): Promise<string | null> {
  const redirect = Linking.createURL('ecommerce/ads');
  const r = await meta<{ url: string }>({ action: 'start', redirect });
  if (r.error || !r.data?.url) return r.error ?? 'Couldn’t start connecting.';
  const result = await WebBrowser.openAuthSessionAsync(r.data.url, redirect);
  if (result.type !== 'success') return null;
  return new URL(result.url).searchParams.get('ec_meta') === 'connected' ? null : 'Meta wasn’t connected. Please try again.';
}

export const chooseAccounts = (accountIds: string[]) => meta<{ rows: number }>({ action: 'choose', accountIds });
export const syncAds = () => meta<{ rows: number }>({ action: 'sync' });
export const disconnectMeta = () => meta<{ ok: boolean }>({ action: 'disconnect' });
export const refreshAccounts = () => meta<{ count: number }>({ action: 'accounts' });

/** Meta Ads Manager for an ad account (where the owner changes ads; NexGain only reads). */
export function adsManagerUrl(accountExternalId: string) {
  return `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${encodeURIComponent(accountExternalId.replace(/^act_/, ''))}`;
}

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

export type AdRange = 'today' | 'yesterday' | '7d' | '30d' | 'month' | 'custom';
export const AD_RANGES: { id: AdRange; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
  { id: 'month', label: 'This month' },
  { id: 'custom', label: 'Custom' },
];

export function adRange(range: AdRange, custom: { from: string; to: string } | null, today = todayKey()) {
  switch (range) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday':
      return { from: addDaysKey(today, -1), to: addDaysKey(today, -1) };
    case '7d':
      return { from: addDaysKey(today, -6), to: today };
    case 'month':
      return { from: `${today.slice(0, 8)}01`, to: today };
    case 'custom':
      return custom ?? { from: addDaysKey(today, -29), to: today };
    default:
      return { from: addDaysKey(today, -29), to: today };
  }
}

export type DailyAd = { accountId: string; ad: string; campaign: string; adset: string; day: string; spend: number; impressions: number; reach: number; clicks: number; purchases: number; value: number };
export type AdInfo = { id: string; accountId: string; externalId: string; campaign: string; adset: string; name: string; status: string; thumbnail: string; title: string; body: string; productId: string | null };
export type CampaignInfo = { id: string; accountId: string; externalId: string; name: string; status: string; productId: string | null };
export type AdSetInfo = { externalId: string; campaign: string; name: string; status: string };

export async function loadAdData(from: string, to: string) {
  const id = businessId();
  if (!id) return { daily: [] as DailyAd[], ads: [] as AdInfo[], campaigns: [] as CampaignInfo[], adsets: [] as AdSetInfo[], unitProfit: new Map<string, number>(), avgOrderProfit: 0 };
  const [d, a, c, s, u] = await Promise.all([
    supabase.from('ec_ad_daily').select('*').eq('business_id', id).gte('day', from).lte('day', to).limit(20000),
    supabase.from('ec_ads').select('*').eq('business_id', id).limit(5000),
    supabase.from('ec_ad_campaigns').select('*').eq('business_id', id).limit(2000),
    supabase.from('ec_ad_sets').select('*').eq('business_id', id).limit(5000),
    supabase.rpc('ec_product_unit_profit', { p_from: addDaysKey(from, -60), p_to: to }),
  ]);
  const unitRows = (u.data ?? []) as Row[];
  const totalProfit = unitRows.reduce((t, r) => t + num(r.profit), 0);
  const totalOrders = unitRows.reduce((t, r) => t + num(r.orders), 0);
  return {
    daily: ((d.data ?? []) as Row[]).map((r) => ({
      accountId: str(r.account_id),
      ad: str(r.ad_external_id),
      campaign: str(r.campaign_external_id),
      adset: str(r.adset_external_id),
      day: str(r.day),
      spend: num(r.spend),
      impressions: num(r.impressions),
      reach: num(r.reach),
      clicks: num(r.clicks),
      purchases: num(r.purchases),
      value: num(r.purchase_value),
    })),
    ads: ((a.data ?? []) as Row[]).map((r) => ({
      id: str(r.id),
      accountId: str(r.account_id),
      externalId: str(r.external_id),
      campaign: str(r.campaign_external_id),
      adset: str(r.adset_external_id),
      name: str(r.name),
      status: str(r.effective_status),
      thumbnail: str(r.thumbnail_url),
      title: str(r.title),
      body: str(r.body),
      productId: (r.product_id as string | null) ?? null,
    })),
    campaigns: ((c.data ?? []) as Row[]).map((r) => ({ id: str(r.id), accountId: str(r.account_id), externalId: str(r.external_id), name: str(r.name), status: str(r.effective_status), productId: (r.product_id as string | null) ?? null })),
    adsets: ((s.data ?? []) as Row[]).map((r) => ({ externalId: str(r.external_id), campaign: str(r.campaign_external_id), name: str(r.name), status: str(r.effective_status) })),
    unitProfit: new Map(unitRows.map((r) => [str(r.product_id), num(r.profit_per_unit)])),
    // Real profit per order (before ads), for ads not linked to a product.
    avgOrderProfit: totalOrders ? r2(totalProfit / totalOrders) : 0,
  };
}

export type Totals = { spend: number; impressions: number; reach: number; clicks: number; purchases: number; value: number; ctr: number; cpc: number; roas: number; costPerPurchase: number };

export function totals(rows: Pick<DailyAd, 'spend' | 'impressions' | 'reach' | 'clicks' | 'purchases' | 'value'>[]): Totals {
  const t = rows.reduce((a, r) => ({ spend: a.spend + r.spend, impressions: a.impressions + r.impressions, reach: a.reach + r.reach, clicks: a.clicks + r.clicks, purchases: a.purchases + r.purchases, value: a.value + r.value }), {
    spend: 0,
    impressions: 0,
    reach: 0,
    clicks: 0,
    purchases: 0,
    value: 0,
  });
  return {
    ...t,
    spend: r2(t.spend),
    value: r2(t.value),
    ctr: t.impressions ? Math.round((t.clicks / t.impressions) * 10000) / 100 : 0,
    cpc: t.clicks ? r2(t.spend / t.clicks) : 0,
    roas: t.spend ? Math.round((t.value / t.spend) * 100) / 100 : 0,
    costPerPurchase: t.purchases ? r2(t.spend / t.purchases) : 0,
  };
}

/** An ad's real profit: purchases x real profit per sale (its product's, else the average order's) - spend. */
export function realProfit(t: Pick<Totals, 'spend' | 'purchases'>, productId: string | null, unitProfit: Map<string, number>, avgOrderProfit: number) {
  const perSale = productId != null && unitProfit.has(productId) ? unitProfit.get(productId)! : avgOrderProfit;
  return r2(t.purchases * perSale - t.spend);
}

export type AdRow = AdInfo & Totals & { profit: number };

/** Each ad with its numbers for the period, and real profit. */
export function adRows(data: Awaited<ReturnType<typeof loadAdData>>): AdRow[] {
  const byAd = new Map<string, DailyAd[]>();
  for (const d of data.daily) byAd.set(d.ad, [...(byAd.get(d.ad) ?? []), d]);
  return data.ads
    .filter((a) => byAd.has(a.externalId))
    .map((a) => {
      const t = totals(byAd.get(a.externalId) ?? []);
      const product = a.productId ?? data.campaigns.find((c) => c.externalId === a.campaign)?.productId ?? null;
      return { ...a, ...t, profit: realProfit(t, product, data.unitProfit, data.avgOrderProfit) };
    });
}

/** Spend, sales (purchase value) and real profit per day, for the chart. */
export function byDay(rows: AdRow[], daily: DailyAd[], from: string, to: string) {
  const profitPerPurchase = new Map(rows.map((r) => [r.externalId, r.purchases ? (r.profit + r.spend) / r.purchases : 0]));
  const out: { day: string; spend: number; sales: number; profit: number }[] = [];
  for (let d = from; d <= to; d = addDaysKey(d, 1)) out.push({ day: d, spend: 0, sales: 0, profit: 0 });
  for (const x of daily) {
    const o = out.find((y) => y.day === x.day);
    if (!o) continue;
    o.spend += x.spend;
    o.sales += x.value;
    o.profit += x.purchases * (profitPerPurchase.get(x.ad) ?? 0) - x.spend;
  }
  return out.map((o) => ({ day: o.day, spend: r2(o.spend), sales: r2(o.sales), profit: r2(o.profit) }));
}

export const STATUS_LABEL: Record<string, string> = {
  ACTIVE: 'Active',
  PAUSED: 'Paused',
  CAMPAIGN_PAUSED: 'Campaign paused',
  ADSET_PAUSED: 'Ad set paused',
  PENDING_REVIEW: 'In review',
  IN_PROCESS: 'In review',
  DISAPPROVED: 'Rejected',
  WITH_ISSUES: 'Has issues',
  PREAPPROVED: 'Approved',
  PENDING_BILLING_INFO: 'Billing needed',
};
export const isActiveStatus = (s: string) => s === 'ACTIVE';

export async function linkAdProduct(adId: string, productId: string | null) {
  const { error } = await supabase.from('ec_ads').update({ product_id: productId }).eq('id', adId);
  return error ? 'Couldn’t save.' : null;
}
export async function linkCampaignProduct(campaignId: string, productId: string | null) {
  const { error } = await supabase.from('ec_ad_campaigns').update({ product_id: productId }).eq('id', campaignId);
  return error ? 'Couldn’t save.' : null;
}

/** Advice (never a change): what the numbers suggest. */
export function adAdvice(rows: AdRow[]) {
  const out: { id: string; tone: 'good' | 'bad' | 'warn'; text: string }[] = [];
  const losing = rows.filter((r) => r.spend >= 20 && r.profit < 0).sort((a, b) => a.profit - b.profit);
  const winning = rows.filter((r) => r.profit > 0).sort((a, b) => b.profit - a.profit);
  for (const r of losing.slice(0, 3)) out.push({ id: `l${r.externalId}`, tone: 'bad', text: `“${r.name}” lost $${Math.abs(r.profit).toFixed(0)} after costs (ROAS ${r.roas}). Consider pausing it or changing the creative in Ads Manager.` });
  for (const r of winning.slice(0, 2)) out.push({ id: `w${r.externalId}`, tone: 'good', text: `“${r.name}” made $${r.profit.toFixed(0)} real profit. It may be worth more budget (change it in Ads Manager).` });
  const noSales = rows.filter((r) => r.spend >= 30 && r.purchases === 0);
  for (const r of noSales.slice(0, 2)) out.push({ id: `n${r.externalId}`, tone: 'warn', text: `“${r.name}” spent $${r.spend.toFixed(0)} with no purchases. Check the audience, offer or landing page.` });
  return out;
}
