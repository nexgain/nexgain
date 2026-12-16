// =============================================================================
//  NexGain E-commerce: connecting sales channels and services, the products on
//  each channel (matching, listing), payouts, and order actions that go
//  through the server (supabase/functions/ec-channel-connect, ec-order-payment).
//  All API keys stay on the server; the app only asks it to do things.
// =============================================================================
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';

import { businessStore } from '@/data/business';
import { functionError } from '@/data/connected-accounts';
import { createStore } from '@/data/store';
import { supabase } from '@/lib/supabase';

import { loadEcommerce } from './ecommerce';

type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const num = (v: unknown): number | null => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const businessId = () => businessStore.get()?.id ?? null;

// ---------------------------------------------------------------------------
// Services (what can be connected: "ready" or "coming soon")
// ---------------------------------------------------------------------------

export type ServiceGroup = 'store' | 'payout' | 'courier' | 'dropship' | 'marketing' | 'ads' | 'analytics' | 'inbox';

/** The same list as supabase/functions/_shared/ecommerce/channels.ts (names and groups). */
export const SERVICE_LIST: { id: string; name: string; group: ServiceGroup; hint: string }[] = [
  { id: 'shopify', name: 'Shopify', group: 'store', hint: 'Orders, products, stock, customers, refunds and payouts' },
  { id: 'woocommerce', name: 'WooCommerce', group: 'store', hint: 'Orders and products from your WordPress store' },
  { id: 'etsy', name: 'Etsy', group: 'store', hint: 'Orders and listings' },
  { id: 'ebay', name: 'eBay', group: 'store', hint: 'Orders and listings' },
  { id: 'amazon_au', name: 'Amazon AU', group: 'store', hint: 'Orders, fees and stock' },
  { id: 'wix', name: 'Wix', group: 'store', hint: 'Orders and products' },
  { id: 'squarespace', name: 'Squarespace', group: 'store', hint: 'Orders and products' },
  { id: 'bigcommerce', name: 'BigCommerce', group: 'store', hint: 'Orders and products' },
  { id: 'tiktok_shop', name: 'TikTok Shop', group: 'store', hint: 'Orders and products' },
  { id: 'meta_shop', name: 'Instagram / Facebook Shop', group: 'store', hint: 'Orders from your Meta shop' },
  { id: 'shopify_payments', name: 'Shopify Payments', group: 'payout', hint: 'Comes with your Shopify connection' },
  { id: 'paypal', name: 'PayPal', group: 'payout', hint: 'Payouts and fees' },
  { id: 'afterpay', name: 'Afterpay', group: 'payout', hint: 'Payouts and fees' },
  { id: 'zip', name: 'Zip', group: 'payout', hint: 'Payouts and fees' },
  { id: 'auspost', name: 'Australia Post (MyPost Business)', group: 'courier', hint: 'Rates, labels and tracking' },
  { id: 'sendle', name: 'Sendle', group: 'courier', hint: 'Rates, labels and tracking' },
  { id: 'startrack', name: 'StarTrack', group: 'courier', hint: 'Rates, labels and tracking' },
  { id: 'aramex', name: 'Aramex', group: 'courier', hint: 'Rates, labels and tracking' },
  { id: 'couriersplease', name: 'CouriersPlease', group: 'courier', hint: 'Rates, labels and tracking' },
  { id: 'shipstation', name: 'ShipStation', group: 'courier', hint: 'Labels and tracking' },
  { id: 'shippit', name: 'Shippit', group: 'courier', hint: 'Labels and tracking' },
  { id: 'cj', name: 'CJ Dropshipping', group: 'dropship', hint: 'Orders sent to the supplier, tracking back' },
  { id: 'aliexpress', name: 'AliExpress', group: 'dropship', hint: 'Orders sent to the supplier, tracking back' },
  { id: 'printful', name: 'Printful', group: 'dropship', hint: 'Print-on-demand orders and tracking' },
  { id: 'printify', name: 'Printify', group: 'dropship', hint: 'Print-on-demand orders and tracking' },
  { id: 'klaviyo', name: 'Klaviyo', group: 'marketing', hint: 'Campaign and flow revenue' },
  { id: 'mailchimp', name: 'Mailchimp', group: 'marketing', hint: 'Campaign revenue' },
  { id: 'meta_ads', name: 'Meta Ads (Facebook / Instagram)', group: 'ads', hint: 'View-only: spend, sales and real profit' },
  { id: 'google_ads', name: 'Google Ads', group: 'ads', hint: 'Spend and sales' },
  { id: 'tiktok_ads', name: 'TikTok Ads', group: 'ads', hint: 'Spend and sales' },
  { id: 'google_analytics', name: 'Google Analytics', group: 'analytics', hint: 'Website visitors and conversion' },
  { id: 'meta_messaging', name: 'Instagram / Facebook messages', group: 'inbox', hint: 'DMs in your Customer Inbox' },
  { id: 'tiktok_messages', name: 'TikTok messages', group: 'inbox', hint: 'Messages in your Customer Inbox' },
];

export const GROUP_TITLE: Record<ServiceGroup, string> = {
  store: 'Stores & marketplaces',
  payout: 'Payouts',
  courier: 'Couriers',
  dropship: 'Dropshipping & print-on-demand',
  marketing: 'Email marketing',
  ads: 'Ads',
  analytics: 'Website analytics',
  inbox: 'Customer messages',
};

export type ServiceState = 'ready' | 'coming_soon';
export const servicesStore = createStore<Record<string, ServiceState> | null>(null);
export const useServices = () => servicesStore.use();

async function call<T>(fn: string, body: Row): Promise<{ data: T | null; error: string | null }> {
  const { data, error } = await supabase.functions.invoke(fn, { body });
  if (error) return { data: null, error: (await functionError(error, 'Something went wrong. Please try again.')).message };
  return { data: data as T, error: null };
}

export async function loadServices() {
  const { data } = await call<{ services: Record<string, ServiceState> }>('ec-channel-connect', { action: 'services' });
  servicesStore.set(data?.services ?? {});
}

/** Opens Shopify's approval page; returns when the owner comes back. */
export async function connectShopify(shop: string): Promise<{ ok: boolean; message?: string }> {
  const redirect = Linking.createURL('ecommerce/integrations');
  const { data, error } = await call<{ url: string }>('ec-channel-connect', { action: 'start', kind: 'shopify', shop, redirect });
  if (error || !data?.url) return { ok: false, message: error ?? 'Couldn’t start connecting.' };
  const result = await WebBrowser.openAuthSessionAsync(data.url, redirect);
  if (result.type !== 'success') return { ok: false };
  const back = new URL(result.url);
  await loadEcommerce();
  if (back.searchParams.get('ec_connect') === 'shopify') return { ok: true };
  return { ok: false, message: back.searchParams.get('message') ?? 'Shopify wasn’t connected.' };
}

export async function disconnectChannel(channelId: string) {
  const { error } = await call('ec-channel-connect', { action: 'disconnect', channelId });
  await loadEcommerce();
  return error;
}

export async function syncChannel(channelId: string): Promise<{ text: string; error?: boolean }> {
  const { data, error } = await call<{ products: number; orders: number; stock: number; payouts: number }>('ec-channel-connect', { action: 'sync', channelId });
  await loadEcommerce();
  if (error || !data) return { text: error ?? 'Couldn’t sync.', error: true };
  return { text: `Synced: ${data.orders} order${data.orders === 1 ? '' : 's'}, ${data.products} product${data.products === 1 ? '' : 's'}, stock sent for ${data.stock}, ${data.payouts} payout${data.payouts === 1 ? '' : 's'}.` };
}

/** Listing manager: create or update a NexGain product on a connected channel. */
export async function publishToChannel(channelId: string, productId: string, draft = false) {
  const { error } = await call('ec-channel-connect', { action: 'publish', channelId, productId, status: draft ? 'DRAFT' : 'ACTIVE' });
  if (!error) await loadChannelProducts();
  return error;
}

// ---------------------------------------------------------------------------
// Products on channels (matching)
// ---------------------------------------------------------------------------

export type ChannelProduct = {
  id: string;
  channelId: string;
  variantId: string | null;
  externalProductId: string;
  externalVariantId: string;
  title: string;
  variantTitle: string;
  sku: string;
  barcode: string;
  price: number | null;
  channelStock: number | null;
  status: 'matched' | 'unmatched' | 'ignored';
  publishedByNexgain: boolean;
};

export const channelProductsStore = createStore<ChannelProduct[]>([]);
export const useChannelProducts = () => channelProductsStore.use();

export async function loadChannelProducts() {
  const id = businessId();
  if (!id) return;
  const { data, error } = await supabase.from('ec_channel_products').select('*').eq('business_id', id).order('title').limit(5000);
  if (error) return;
  channelProductsStore.set(
    ((data ?? []) as Row[]).map((r) => ({
      id: str(r.id),
      channelId: str(r.channel_id),
      variantId: (r.variant_id as string | null) ?? null,
      externalProductId: str(r.external_product_id),
      externalVariantId: str(r.external_variant_id),
      title: str(r.title),
      variantTitle: str(r.variant_title),
      sku: str(r.sku),
      barcode: str(r.barcode),
      price: num(r.price),
      channelStock: num(r.channel_stock),
      status: (r.status === 'matched' || r.status === 'ignored' ? r.status : 'unmatched') as ChannelProduct['status'],
      publishedByNexgain: r.published_by_nexgain === true,
    })),
  );
}

/** Links a channel product to a NexGain variant (or "not stocked by NexGain"). */
export async function matchChannelProduct(id: string, variantId: string | null) {
  const { error } = await supabase
    .from('ec_channel_products')
    .update({ variant_id: variantId, status: variantId ? 'matched' : 'ignored' })
    .eq('id', id);
  if (error) return 'Couldn’t save the match. Please try again.';
  if (variantId) {
    const biz = businessId();
    if (biz) await supabase.from('ec_stock_push').upsert({ variant_id: variantId, business_id: biz }, { onConflict: 'variant_id' });
  }
  await loadChannelProducts();
  return null;
}

/** Channel names a variant is listed on (matched channel products). */
export function channelsForVariant(list: ChannelProduct[], variantId: string) {
  return [...new Set(list.filter((cp) => cp.variantId === variantId && cp.status === 'matched').map((cp) => cp.channelId))];
}

// ---------------------------------------------------------------------------
// Payouts
// ---------------------------------------------------------------------------

export type Payout = {
  id: string;
  source: string;
  channelId: string | null;
  status: string;
  gross: number;
  fees: number;
  net: number;
  currency: string;
  paidOn: string | null;
  bankTransactionId: string | null;
  confirmedAt: string | null;
};

export async function loadPayouts(): Promise<Payout[]> {
  const id = businessId();
  if (!id) return [];
  const { data } = await supabase.from('ec_payouts').select('*').eq('business_id', id).order('paid_on', { ascending: false }).limit(200);
  return ((data ?? []) as Row[]).map((r) => ({
    id: str(r.id),
    source: str(r.source),
    channelId: (r.channel_id as string | null) ?? null,
    status: str(r.status),
    gross: num(r.gross) ?? 0,
    fees: num(r.fees) ?? 0,
    net: num(r.net) ?? 0,
    currency: str(r.currency) || 'AUD',
    paidOn: (r.paid_on as string | null) ?? null,
    bankTransactionId: (r.bank_transaction_id as string | null) ?? null,
    confirmedAt: (r.confirmed_at as string | null) ?? null,
  }));
}

// ---------------------------------------------------------------------------
// Orders through the server
// ---------------------------------------------------------------------------

/** A Stripe payment link for a manual order (the business's own Stripe account). */
export async function orderPaymentLink(orderId: string) {
  return call<{ url: string }>('ec-order-payment', { action: 'link', orderId });
}

/** Checks whether the customer has paid the link. */
export async function checkOrderPayment(orderId: string) {
  return call<{ paid: boolean }>('ec-order-payment', { action: 'check', orderId });
}

/** Sends the order's tracking number to its channel (Shopify emails the customer). */
export async function sendTrackingToChannel(orderId: string, notify = true) {
  return call<{ sent: string }>('ec-channel-connect', { action: 'tracking', orderId, notify });
}

/** Brings in card machine sales (Square, Stripe, Tyro, Lightspeed) as "In person" orders now. */
export async function importCardSales() {
  const { data } = await supabase.rpc('ec_import_my_pos_sales');
  return typeof data === 'number' ? data : 0;
}
