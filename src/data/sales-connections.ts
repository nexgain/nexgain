// Sales from tills and online shops (café, retail and booking businesses).
// Stage 1: Square (till, Square Online website, QR / order-at-table).
// Coming next: Shopify, WooCommerce, CSV upload (and later Tyro, Lightspeed, Zeller:
// add them to SALES_OPTIONS below once their server side is built; see
// supabase/functions/_shared/sales/import.ts).
//
// The server saves every sale (supabase/functions/square-webhook and sales-sync)
// into the business type's own tables; this file shows the connection, runs
// "Sync now", adds the sales to Transactions as income, and matches items.
import { useEffect, useMemo } from 'react';

import { PAYOUTS_CATEGORY, payoutSourceOf, type BankTransaction, type ExtraIncome, type PayoutSource } from '@/data/bank';
import { businessStore, useBusiness } from '@/data/business';
import { connectAccount, functionError, loadConnectedAccounts, useConnectedAccounts } from '@/data/connected-accounts';
import { createStore } from '@/data/store';
import { supabase } from '@/lib/supabase';
import { matchPayouts, payoutText, type MoneyIn } from '@/systems/hospitality/data/money';

export type SalesSource = 'square';
export type Channel = 'in_person' | 'online' | 'qr_table' | 'pickup_delivery';

export const SOURCE_NAME: Record<SalesSource, string> = { square: 'Square' };

export const CHANNEL_NAME: Record<Channel, string> = {
  in_person: 'In person',
  online: 'Online',
  qr_table: 'QR / table orders',
  pickup_delivery: 'Pickup / delivery',
};

/** In person = the till; everything else counts as online. */
export const isOnline = (channel: string | null | undefined) => !!channel && channel !== 'in_person';

export type ChannelFilter = 'all' | 'in_person' | 'online';
export const CHANNEL_FILTERS: { value: ChannelFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'in_person', label: 'In person' },
  { value: 'online', label: 'Online' },
];
export const channelMatches = (filter: ChannelFilter, channel: string | null | undefined) =>
  filter === 'all' || (filter === 'online' ? isOnline(channel) : !isOnline(channel));

type SystemType = 'hospitality' | 'retail' | 'bookings';

/** What each business type can connect (Shopify / WooCommerce / CSV come in later stages). */
export const SALES_OPTIONS: Record<SystemType, { source: SalesSource; sub: string }[]> = {
  hospitality: [{ source: 'square', sub: 'Your till, Square Online orders and QR / table orders' }],
  retail: [{ source: 'square', sub: 'Your till and Square Online shop' }],
  bookings: [{ source: 'square', sub: 'Payments at your till, matched to the bookings they’re for' }],
};

export const salesSystemOf = (systemType: string | null | undefined): SystemType | null =>
  systemType === 'hospitality' || systemType === 'retail' || systemType === 'bookings' ? systemType : null;

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

export type SyncState = {
  source: SalesSource;
  lastSyncedAt: string | null;
  lastSaleAt: string | null;
  backfillDoneAt: string | null;
  lastError: string;
};

export type DayTotal = {
  /** "YYYY-MM-DD" in the business's time zone. */
  day: string;
  source: SalesSource;
  channel: Channel;
  sales: number;
  total: number;
  refunded: number;
  fees: number;
  gst: number;
  tips: number;
};

export const syncStatesStore = createStore<SyncState[]>([]);
export const dayTotalsStore = createStore<DayTotal[]>([]);
export const syncingStore = createStore<SalesSource | null>(null);
export const useSyncStates = () => syncStatesStore.use();
export const useDayTotals = () => dayTotalsStore.use();
export const useSyncing = () => syncingStore.use();

/** The sync status and about 13 months of daily sales totals. */
export async function loadSalesData() {
  if (!salesSystemOf(businessStore.get()?.systemType)) return;
  const from = new Date(Date.now() - 400 * 86_400_000).toISOString().slice(0, 10);
  const [states, totals] = await Promise.all([
    supabase.from('pos_sync_state').select('source, last_synced_at, last_sale_at, backfill_done_at, last_error'),
    supabase.rpc('pos_daily_totals', { p_from: from }),
  ]);
  // Not there until the sales database file has been run.
  if (!states.error) {
    syncStatesStore.set(
      (states.data ?? []).map((r) => ({
        source: r.source as SalesSource,
        lastSyncedAt: r.last_synced_at,
        lastSaleAt: r.last_sale_at,
        backfillDoneAt: r.backfill_done_at,
        lastError: r.last_error ?? '',
      })),
    );
  }
  if (!totals.error) {
    dayTotalsStore.set(
      ((totals.data ?? []) as Record<string, unknown>[]).map((r) => ({
        day: String(r.day),
        source: r.source as SalesSource,
        channel: r.channel as Channel,
        sales: Number(r.sales ?? 0),
        total: Number(r.total ?? 0),
        refunded: Number(r.refunded ?? 0),
        fees: Number(r.fees ?? 0),
        gst: Number(r.gst ?? 0),
        tips: Number(r.tips ?? 0),
      })),
    );
  }
}

/** Loads once when a café / shop / booking business opens (and on focus via the screens). */
export function useTillSalesSync() {
  const business = useBusiness();
  const id = business?.id;
  const type = business?.systemType;
  useEffect(() => {
    if (id && salesSystemOf(type)) loadSalesData().catch(() => {});
  }, [id, type]);
}

// ---------------------------------------------------------------------------
// Connecting and syncing
// ---------------------------------------------------------------------------

export type SyncResult = { ok: true; imported: number } | { ok: false; message: string; reconnect?: boolean };

/**
 * Brings in sales now. The first time it brings in the last 90 days, a chunk
 * at a time (onProgress shows how many so far).
 */
export async function syncSales(source: SalesSource, onProgress?: (imported: number) => void): Promise<SyncResult> {
  syncingStore.set(source);
  let imported = 0;
  try {
    for (let round = 0; round < 60; round++) {
      const { data, error } = await supabase.functions.invoke<{ done: boolean; imported: number }>('sales-sync', { body: { source } });
      if (error || !data) {
        const failure = await functionError(error, `Couldn’t get your sales from ${SOURCE_NAME[source]}. Please try again.`);
        return { ok: false, message: failure.message, reconnect: failure.code === 'reconnect' };
      }
      imported += data.imported;
      onProgress?.(imported);
      if (data.done) break;
    }
    return { ok: true, imported };
  } finally {
    syncingStore.set(null);
    await loadSalesData().catch(() => {});
    await reloadTypeData();
  }
}

/** The business type's own sales screens pick up the new sales. */
async function reloadTypeData() {
  const type = businessStore.get()?.systemType;
  try {
    if (type === 'hospitality') (await import('@/systems/hospitality/data/menu')).loadHospitalityData();
    else if (type === 'retail') (await import('@/systems/retail/data/sales')).loadSales();
    else if (type === 'bookings') (await import('@/systems/bookings/data/bookings')).loadBookingsData();
  } catch {
    // The screens load it themselves next time.
  }
}

/** Connect (Square's own login opens in the app), then bring in the last 90 days. */
export async function connectSales(source: SalesSource, onProgress?: (imported: number) => void): Promise<SyncResult | { ok: false; message: string; cancelled: true }> {
  const r = await connectAccount(source);
  if (r.status === 'cancelled') return { ok: false, message: '', cancelled: true };
  if (r.status === 'error') return { ok: false, message: r.message };
  await loadConnectedAccounts().catch(() => {});
  return syncSales(source, onProgress);
}

/** Which sales sources are connected right now. */
export function useConnectedSales(): Set<SalesSource> {
  const accounts = useConnectedAccounts();
  return new Set(accounts.filter((a) => a.provider === 'square').map(() => 'square' as const));
}

/** "2 mins ago", "3 hours ago", "yesterday", "12 Nov". */
export function timeAgo(iso: string | null, now = Date.now()) {
  if (!iso) return '';
  const mins = Math.round((now - Date.parse(iso)) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min${mins === 1 ? '' : 's'} ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
}

/** "Connected ✓ — last sale synced 2 mins ago" (or what's happening). */
export function statusLine(state: SyncState | undefined, syncing: boolean) {
  if (syncing) return 'Bringing in your sales…';
  if (state?.lastError && /reconnect|401|403|scope|permission/i.test(state.lastError)) return 'Needs connecting again';
  if (!state?.lastSaleAt) return state?.lastSyncedAt ? `Connected ✓ — no sales yet (checked ${timeAgo(state.lastSyncedAt)})` : 'Connected ✓';
  return `Connected ✓ — last sale synced ${timeAgo(state.lastSaleAt)}`;
}

// ---------------------------------------------------------------------------
// Money in: each day's sales as income (Transactions), and payouts
// ---------------------------------------------------------------------------

const dayDate = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
};
const money = (n: number) => `$${n.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** One income line per day, per source and in-person / online: "Square sales — in person (54 sales)". */
export function salesIncome(totals: DayTotal[]): ExtraIncome[] {
  const groups = new Map<string, { day: string; source: SalesSource; online: boolean; sales: number; net: number; fees: number }>();
  for (const t of totals) {
    const online = isOnline(t.channel);
    const key = `${t.day}|${t.source}|${online}`;
    const g = groups.get(key) ?? { day: t.day, source: t.source, online, sales: 0, net: 0, fees: 0 };
    g.sales += t.sales;
    g.net += t.total - t.refunded;
    g.fees += t.fees;
    groups.set(key, g);
  }
  return [...groups.values()]
    .filter((g) => g.net > 0)
    .map((g) => ({
      id: `sales-${g.day}-${g.source}-${g.online ? 'online' : 'in-person'}`,
      date: dayDate(g.day),
      amount: Math.round(g.net * 100) / 100,
      title: `${SOURCE_NAME[g.source] ?? g.source} sales — ${g.online ? 'online' : 'in person'}`,
      subtitle: `${g.sales} sale${g.sales === 1 ? '' : 's'}${g.fees > 0 ? ` · fees ${money(g.fees)}` : ''}`,
      source: 'sales' as const,
    }));
}

/** The services whose bank payouts are "Payouts" (their sales are already counted). */
export function usePayoutSources(stripeDeposits = false): Set<PayoutSource> {
  const connected = useConnectedSales();
  const set = new Set<PayoutSource>(connected);
  if (stripeDeposits) set.add('stripe');
  return set;
}

/** Each day's sales (net of refunds) for matching payouts to the sales they cover. */
export function salesByDayTotals(totals: DayTotal[], source?: SalesSource) {
  const days = new Map<string, number>();
  for (const t of totals) {
    if (source && t.source !== source) continue;
    days.set(t.day, Math.round(((days.get(t.day) ?? 0) + t.total - t.refunded) * 100) / 100);
  }
  return days;
}

export { PAYOUTS_CATEGORY };

// ---------------------------------------------------------------------------
// "Match these items"
// ---------------------------------------------------------------------------

export type UnmatchedItem = {
  source: SalesSource;
  itemKey: string;
  name: string;
  variation: string;
  sku: string;
  timesSold: number;
  lastSold: string;
};

export const unmatchedStore = createStore<UnmatchedItem[]>([]);
export const useUnmatchedItems = () => unmatchedStore.use();

export async function loadUnmatchedItems() {
  const { data, error } = await supabase.rpc('pos_unmatched_items');
  if (error) return;
  unmatchedStore.set(
    ((data ?? []) as Record<string, unknown>[]).map((r) => ({
      source: r.source as SalesSource,
      itemKey: String(r.item_key),
      name: String(r.name ?? ''),
      variation: String(r.variation ?? ''),
      sku: String(r.sku ?? ''),
      timesSold: Number(r.times_sold ?? 0),
      lastSold: String(r.last_sold ?? ''),
    })),
  );
}

/** Links an item once (NexGain remembers it), or marks it "not one of mine". */
export async function linkItem(item: Pick<UnmatchedItem, 'source' | 'itemKey'>, to: { menuItemId?: string; variantId?: string; ignore?: boolean }) {
  const { error } = await supabase.rpc('pos_link_item', {
    p_source: item.source,
    p_item_key: item.itemKey,
    p_menu_item: to.menuItemId ?? null,
    p_variant: to.variantId ?? null,
    p_ignore: !!to.ignore,
  });
  if (error) return error.code === 'P0001' ? error.message : 'Couldn’t save that. Please try again.';
  unmatchedStore.set((list) => list.filter((x) => !(x.source === item.source && x.itemKey === item.itemKey)));
  reloadTypeData();
  return null;
}

// ---------------------------------------------------------------------------
// Hooks for the Transactions screens
// ---------------------------------------------------------------------------

/** Each day's till / online sales as income lines (memoised). */
export function useSalesIncome(): ExtraIncome[] {
  const totals = useDayTotals();
  return useMemo(() => salesIncome(totals), [totals]);
}

/**
 * The second line for payouts from connected services: "Square payout $1,180.00
 * matches Tuesday’s sales of $1,214.00 (fees about $34.00)".
 */
export function usePayoutNotes(txns: BankTransaction[]): Map<string, string> {
  const totals = useDayTotals();
  return useMemo(() => {
    const notes = new Map<string, string>();
    const payouts = txns.filter((t) => t.category === PAYOUTS_CATEGORY);
    if (!payouts.length) return notes;
    const bySource = new Map<string, BankTransaction[]>();
    for (const t of payouts) {
      const from = payoutSourceOf(t) ?? 'other';
      bySource.set(from, [...(bySource.get(from) ?? []), t]);
    }
    for (const [from, list] of bySource) {
      const name = from === 'square' ? 'Square' : from === 'shopify' ? 'Shopify' : from === 'stripe' ? 'Stripe' : 'Payout';
      const days = from === 'square' || from === 'shopify' ? salesByDayTotals(totals, from as SalesSource) : new Map<string, number>();
      const matches = matchPayouts(list as unknown as MoneyIn[], days);
      for (const t of list) {
        notes.set(t.id, from === 'stripe' ? 'Stripe payout of booking deposits (already counted as income)' : payoutText(name, t.amount, matches.get(t.id) ?? null));
      }
    }
    return notes;
  }, [txns, totals]);
}
