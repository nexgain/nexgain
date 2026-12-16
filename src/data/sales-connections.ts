// Sales from tills, online shops and Stripe, in all five systems.
// Square (till, Square Online website, QR / order-at-table) and Stripe (the
// business's own Stripe account: website, QR ordering page, payment links,
// Stripe invoices, Stripe Terminal).
// Tyro (Australian businesses): the EFTPOS machines' sales, amount only (the
// machines don't know the items); connected in 4 steps (src/data/tyro.ts), and
// read from Tyro by sales-sync whenever the app opens (Tyro doesn't send them).
// Lightspeed Retail (X-Series till): shops and entertainment & leisure venues only.
// Coming next: Shopify, WooCommerce, CSV upload (and later Zeller, Doshii:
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
import { connectExistingStripe, connectStripe, loadStripeStatus, useStripeStatus } from '@/data/stripe';
import { isAustralia, loadTyro, tyroStore, useTyro } from '@/data/tyro';
import { supabase } from '@/lib/supabase';
import { matchPayouts, payoutText, type MoneyIn } from '@/systems/hospitality/data/money';

export type SalesSource = 'square' | 'stripe' | 'tyro' | 'lightspeed';
export type Channel = 'in_person' | 'online' | 'qr_table' | 'pickup_delivery';

export const SOURCE_NAME: Record<SalesSource, string> = { square: 'Square', stripe: 'Stripe', tyro: 'Tyro', lightspeed: 'Lightspeed Retail' };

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

type SystemType = 'service' | 'hospitality' | 'leisure' | 'retail' | 'bookings' | 'realestate' | 'ecommerce';

const STRIPE_SUB = 'Payments on your Stripe account: website, QR ordering, payment links, Stripe invoices and card readers';

const TYRO_SUB = 'Sales on your Tyro EFTPOS machines (the amount paid; the machine doesn’t know the items)';

/**
 * What each business type can connect (Shopify / WooCommerce / CSV come in later
 * stages). Tyro shows for Australian businesses only (salesOptionsFor).
 */
export const SALES_OPTIONS: Record<SystemType, { source: SalesSource; sub: string }[]> = {
  service: [
    { source: 'square', sub: 'Payments at your Square reader or till' },
    { source: 'stripe', sub: 'Payments on your Stripe account, matched to your invoices' },
    { source: 'tyro', sub: 'Payments on your Tyro EFTPOS machine, matched to your invoices' },
  ],
  hospitality: [
    { source: 'square', sub: 'Your till, Square Online orders and QR / table orders' },
    { source: 'stripe', sub: STRIPE_SUB },
    { source: 'tyro', sub: TYRO_SUB },
  ],
  leisure: [
    // Lightspeed Retail (X-Series): what was sold at the till (drinks, snacks, games, entry passes...).
    { source: 'lightspeed', sub: 'Your Lightspeed till: every item sold, for sales and best sellers' },
    { source: 'square', sub: 'Your till and Square Online bookings' },
    { source: 'stripe', sub: 'Memberships, classes and passes paid on your Stripe account' },
    { source: 'tyro', sub: TYRO_SUB },
  ],
  retail: [
    // Lightspeed Retail (X-Series): items matched to your products by SKU / barcode; stock goes down.
    { source: 'lightspeed', sub: 'Your Lightspeed till: every item sold, matched to your products (stock goes down)' },
    { source: 'square', sub: 'Your till and Square Online shop' },
    { source: 'stripe', sub: STRIPE_SUB },
    { source: 'tyro', sub: TYRO_SUB },
  ],
  bookings: [
    { source: 'square', sub: 'Payments at your till, matched to the bookings they’re for' },
    { source: 'stripe', sub: 'Payments on your Stripe account (deposits taken through NexGain aren’t counted twice)' },
    { source: 'tyro', sub: 'Payments on your Tyro EFTPOS machine, matched to bookings; booking deposits with Tyro' },
  ],
  // Real estate: only Tyro (its EFTPOS sales are off until the owner turns them on).
  realestate: [{ source: 'tyro', sub: 'Card payments on a Tyro EFTPOS machine (optional)' }],
  // E-commerce: card machines at markets and pop-ups (shown only when they sell in person).
  ecommerce: [
    { source: 'square', sub: 'Card payments at markets and pop-ups on your Square reader' },
    { source: 'stripe', sub: 'Card payments at markets on your Stripe reader' },
    { source: 'tyro', sub: 'Card payments at markets on your Tyro EFTPOS machine' },
    { source: 'lightspeed', sub: 'Your Lightspeed till at markets or a pop-up shop' },
  ],
};

/** The options to show a business: Tyro only for Australian businesses. */
export const salesOptionsFor = (system: SystemType, country: string | null | undefined) =>
  SALES_OPTIONS[system].filter((o) => o.source !== 'tyro' || isAustralia(country));

export const salesSystemOf = (systemType: string | null | undefined): SystemType | null =>
  systemType === 'service' ||
  systemType === 'hospitality' ||
  systemType === 'leisure' ||
  systemType === 'retail' ||
  systemType === 'bookings' ||
  systemType === 'realestate' ||
  systemType === 'ecommerce'
    ? systemType
    : null;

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

/** Tyro doesn't send EFTPOS sales to NexGain: they're fetched when the app opens, at most every 15 minutes. */
const TYRO_SYNC_EVERY_MS = 15 * 60_000;

/** Fetches new Tyro EFTPOS sales if it's been a while (quietly; "Sync now" shows any problem). */
export async function catchUpTyro(now = Date.now()) {
  if (syncingStore.get()) return;
  const tyro = tyroStore.get() ?? (await loadTyro().catch(() => null));
  if (!tyro?.connection?.terminalSales || !tyro.terminals.length || !tyro.configured) return;
  const last = syncStatesStore.get().find((s) => s.source === 'tyro')?.lastSyncedAt;
  if (last && now - Date.parse(last) < TYRO_SYNC_EVERY_MS) return;
  await syncSales('tyro').catch(() => {});
}

/** Loads once when a business opens (and on focus via the screens). */
export function useTillSalesSync() {
  const business = useBusiness();
  const id = business?.id;
  const type = business?.systemType;
  useEffect(() => {
    if (!id || !salesSystemOf(type)) return;
    loadSalesData()
      .then(() => catchUpTyro())
      .catch(() => {});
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
    if (type === 'hospitality' || type === 'leisure') (await import('@/systems/hospitality/data/menu')).loadHospitalityData();
    else if (type === 'retail') (await import('@/systems/retail/data/sales')).loadSales();
    else if (type === 'bookings') (await import('@/systems/bookings/data/bookings')).loadBookingsData();
  } catch {
    // The screens load it themselves next time.
  }
}

/** How to connect Stripe: their own existing account, or a new one made through NexGain. */
export type StripeWay = 'existing' | 'new';

/**
 * Connect (the service's own login opens in the app), then bring in the last
 * 90 days. Stripe: `stripeWay` = their own existing account or a new one.
 */
export async function connectSales(
  source: SalesSource,
  onProgress?: (imported: number) => void,
  stripeWay: StripeWay = 'existing',
): Promise<SyncResult | { ok: false; message: string; cancelled: true }> {
  if (source === 'stripe') {
    const r = stripeWay === 'existing' ? await connectExistingStripe() : await connectStripe();
    if (!r.ok) return 'cancelled' in r ? r : { ok: false, message: r.message };
    if (!r.status.connected) return { ok: false, message: '', cancelled: true };
    return syncSales(source, onProgress);
  }
  // Tyro connects on its own screen (src/components/owner/tyro-setup.tsx).
  if (source === 'tyro') return { ok: false, message: '', cancelled: true };
  const r = await connectAccount(source);
  if (r.status === 'cancelled') return { ok: false, message: '', cancelled: true };
  if (r.status === 'error') return { ok: false, message: r.message };
  await loadConnectedAccounts().catch(() => {});
  return syncSales(source, onProgress);
}

/** Which sales sources are connected right now. */
export function useConnectedSales(): Set<SalesSource> {
  const accounts = useConnectedAccounts();
  const stripe = useStripeStatus();
  const tyro = useTyro();
  const set = new Set<SalesSource>();
  if (accounts.some((a) => a.provider === 'square')) set.add('square');
  if (accounts.some((a) => a.provider === 'lightspeed')) set.add('lightspeed');
  if (stripe?.connected) set.add('stripe');
  if (tyro?.connection) set.add('tyro');
  return set;
}

/** Loads whether Stripe and Tyro are connected (Square comes with the other connected accounts). */
export const loadSalesConnections = () =>
  Promise.all([loadConnectedAccounts().catch(() => {}), loadStripeStatus().catch(() => {}), loadTyro().catch(() => {})]);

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

/**
 * The services whose bank payouts are "Payouts" (their sales are already
 * counted): connected Square / Stripe, Tyro when its EFTPOS sales or booking
 * deposits come into NexGain, and Stripe deposits for Bookings.
 */
export function usePayoutSources(stripeDeposits = false): Set<PayoutSource> {
  const connected = useConnectedSales();
  const tyro = useTyro();
  const set = new Set<PayoutSource>([...connected].filter((s) => s !== 'tyro'));
  if (stripeDeposits) set.add('stripe');
  const tyroCounted = (tyro?.connection?.terminalSales && tyro.terminals.length > 0) || tyro?.connection?.onlinePayments;
  if (tyroCounted) set.add('tyro');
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
      const name = from === 'square' ? 'Square' : from === 'shopify' ? 'Shopify' : from === 'stripe' ? 'Stripe' : from === 'tyro' ? 'Tyro' : 'Payout';
      const days = from === 'square' || from === 'stripe' || from === 'tyro' ? salesByDayTotals(totals, from) : new Map<string, number>();
      const matches = matchPayouts(list as unknown as MoneyIn[], days);
      for (const t of list) {
        const match = matches.get(t.id) ?? null;
        notes.set(
          t.id,
          from === 'stripe' && !match && !days.size ? 'Stripe payout of booking deposits (already counted as income)' : payoutText(name, t.amount, match),
        );
      }
    }
    return notes;
  }, [txns, totals]);
}

// ---------------------------------------------------------------------------
// Service businesses: payments that might pay an invoice (owner checks)
// ---------------------------------------------------------------------------

export type InvoiceQuestion = {
  saleId: string;
  source: SalesSource;
  amount: number;
  soldAt: string;
  description: string;
  paymentDetail: string;
  invoiceId: string;
  invoiceNumber: string;
  clientName: string;
};

export const invoiceQuestionsStore = createStore<InvoiceQuestion[]>([]);
export const useInvoiceQuestions = () => invoiceQuestionsStore.use();

export async function loadInvoiceQuestions() {
  if (businessStore.get()?.systemType !== 'service') return;
  const { data, error } = await supabase.rpc('pos_invoice_questions');
  // Not there until the Stripe sales database file has been run.
  if (error) return;
  invoiceQuestionsStore.set(
    ((data ?? []) as Record<string, unknown>[]).map((r) => ({
      saleId: String(r.sale_id),
      source: r.source as SalesSource,
      amount: Number(r.amount ?? 0),
      soldAt: String(r.sold_at),
      description: String(r.description ?? ''),
      paymentDetail: String(r.payment_detail ?? ''),
      invoiceId: String(r.invoice_id),
      invoiceNumber: String(r.invoice_number ?? ''),
      clientName: String(r.client_name ?? ''),
    })),
  );
}

/** Yes = the invoice is marked Paid; No = the payment stays as income. */
export async function answerInvoiceQuestion(saleId: string, yes: boolean): Promise<string | null> {
  const { error } = await supabase.rpc('pos_answer_invoice', { p_sale: saleId, p_yes: yes });
  if (error) return error.code === 'P0001' ? error.message : 'Couldn’t save that. Please try again.';
  invoiceQuestionsStore.set((list) => list.filter((q) => q.saleId !== saleId));
  return null;
}
