// NexGain E-commerce: Shopify, built only from Shopify's official docs
// (shopify.dev):
//   * OAuth (authorization code grant, standalone app):
//       GET  https://{shop}/admin/oauth/authorize?client_id&scope&redirect_uri&state
//       POST https://{shop}/admin/oauth/access_token (form: client_id, client_secret,
//            code, expiring=1). New apps must use expiring offline tokens: the
//            access token lasts about an hour and is refreshed with
//            grant_type=refresh_token (the refresh token rotates, 90 days).
//     The callback's `hmac`: remove it, sort the other parameters, HMAC-SHA256
//     with the client secret. (The docs don't say hex or base64, so both
//     encodings of the same signature are accepted.)
//   * Webhooks: X-Shopify-Hmac-Sha256 = base64 HMAC-SHA256 of the raw body with
//     the client secret. X-Shopify-Webhook-Id is the same on retries (used to
//     handle each one once). Payloads are the REST resource (Order, Refund...).
//   * GraphQL Admin API 2026-10 at https://{shop}/admin/api/2026-10/graphql.json,
//     header X-Shopify-Access-Token. Cost-based rate limits (throttleStatus).
//
// Secrets: SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET (Shopify Dev Dashboard).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import { decrypt, encrypt, env, toBase64 } from '../connections.ts';

export const SHOPIFY_API_VERSION = '2026-10';

/** What NexGain asks for (shopify.dev access scopes). */
export const SHOPIFY_SCOPES = [
  'read_orders',
  'read_products',
  'write_products',
  'read_inventory',
  'write_inventory',
  'read_locations',
  'read_customers',
  'write_merchant_managed_fulfillment_orders',
  'write_discounts',
  'read_shopify_payments_payouts',
].join(',');

/** Webhook topics NexGain subscribes to (WebhookSubscriptionTopic enum). */
export const SHOPIFY_TOPICS = ['ORDERS_CREATE', 'ORDERS_UPDATED', 'ORDERS_CANCELLED', 'ORDERS_PAID', 'REFUNDS_CREATE', 'PRODUCTS_UPDATE', 'APP_UNINSTALLED'];

/** shopify.dev: ^[a-zA-Z0-9][a-zA-Z0-9\-]*\.myshopify\.com$ */
export const isShopDomain = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9-]*\.myshopify\.com$/.test(v);

/** "my-store" or "my-store.myshopify.com" or a full URL -> "my-store.myshopify.com" (or null). */
export function normaliseShop(input: string): string | null {
  let t = input.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!t.includes('.')) t = `${t}.myshopify.com`;
  return isShopDomain(t) ? t : null;
}

// ---------------------------------------------------------------------------
// Signatures
// ---------------------------------------------------------------------------

async function hmac(secret: string, message: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)));
}

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

/** Constant-time comparison. */
export function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** The OAuth callback's hmac (query string without hmac / signature, sorted). */
export async function verifyOAuthHmac(params: URLSearchParams, secret: string) {
  const given = params.get('hmac') ?? '';
  if (!given) return false;
  const message = [...params.entries()]
    .filter(([k]) => k !== 'hmac' && k !== 'signature')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  const mac = await hmac(secret, message);
  return sameText(given.toLowerCase(), hex(mac)) || sameText(given, toBase64(mac));
}

/** A webhook's X-Shopify-Hmac-Sha256 (base64 of the raw body). */
export async function verifyWebhookHmac(rawBody: string, header: string | null, secret: string) {
  if (!header) return false;
  return sameText(header, toBase64(await hmac(secret, rawBody)));
}

// ---------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------

export type ShopifyTokens = { access_token: string; scope?: string; expires_in?: number; refresh_token?: string; refresh_token_expires_in?: number };

async function tokenRequest(shop: string, form: Record<string, string>): Promise<ShopifyTokens> {
  const res = await fetch(`https://${shop}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(form),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) throw new Error(`Shopify token request failed (${res.status}) ${body.error ?? ''}`.trim());
  return body as ShopifyTokens;
}

export const exchangeCode = (shop: string, code: string) =>
  tokenRequest(shop, { client_id: env('SHOPIFY_CLIENT_ID'), client_secret: env('SHOPIFY_CLIENT_SECRET'), code, expiring: '1' });

const refreshTokens = (shop: string, refreshToken: string) =>
  tokenRequest(shop, { client_id: env('SHOPIFY_CLIENT_ID'), client_secret: env('SHOPIFY_CLIENT_SECRET'), grant_type: 'refresh_token', refresh_token: refreshToken });

/** Saves tokens (encrypted) for a channel. */
export async function saveTokens(db: SupabaseClient, channelId: string, businessId: string, t: ShopifyTokens) {
  const now = Date.now();
  const { error } = await db.from('ec_channel_secrets').upsert({
    channel_id: channelId,
    business_id: businessId,
    access_token: await encrypt(t.access_token),
    refresh_token: t.refresh_token ? await encrypt(t.refresh_token) : null,
    expires_at: t.expires_in ? new Date(now + t.expires_in * 1000).toISOString() : null,
    refresh_expires_at: t.refresh_token_expires_in ? new Date(now + t.refresh_token_expires_in * 1000).toISOString() : null,
    scope: t.scope ?? '',
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
}

export class ShopifyReconnect extends Error {}

/** A working access token for a channel (refreshed when it's about to expire). */
export async function accessToken(db: SupabaseClient, channelId: string, shop: string) {
  const { data } = await db.from('ec_channel_secrets').select('*').eq('channel_id', channelId).maybeSingle();
  if (!data) throw new ShopifyReconnect('Not connected.');
  const expires = data.expires_at ? new Date(data.expires_at).getTime() : Infinity;
  if (expires - Date.now() > 5 * 60_000) return decrypt(data.access_token);
  if (!data.refresh_token) throw new ShopifyReconnect('Shopify needs connecting again.');
  try {
    const t = await refreshTokens(shop, await decrypt(data.refresh_token));
    await saveTokens(db, channelId, data.business_id, t);
    return t.access_token;
  } catch {
    throw new ShopifyReconnect('Shopify needs connecting again.');
  }
}

// ---------------------------------------------------------------------------
// GraphQL
// ---------------------------------------------------------------------------

export async function gql<T = Record<string, unknown>>(shop: string, token: string, query: string, variables: Record<string, unknown> = {}): Promise<T> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(`https://${shop}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
      body: JSON.stringify({ query, variables }),
    });
    if (res.status === 401 || res.status === 403) throw new ShopifyReconnect('Shopify needs connecting again.');
    const body = await res.json().catch(() => ({}));
    const throttled = res.status === 429 || (body.errors ?? []).some((e: { extensions?: { code?: string } }) => e.extensions?.code === 'THROTTLED');
    if (throttled) {
      const s = body.extensions?.cost?.throttleStatus;
      const wait = s ? Math.ceil(((body.extensions.cost.requestedQueryCost ?? 100) - s.currentlyAvailable) / Math.max(1, s.restoreRate)) * 1000 : 2000;
      await new Promise((r) => setTimeout(r, Math.min(Math.max(wait, 1000), 10_000)));
      continue;
    }
    if (!res.ok || body.errors) throw new Error(`Shopify API error (${res.status}): ${JSON.stringify(body.errors ?? body).slice(0, 300)}`);
    return body.data as T;
  }
  throw new Error('Shopify is busy. Try again in a minute.');
}

/** Subscribes to the webhook topics NexGain needs (webhookSubscriptionCreate). */
export async function registerWebhooks(shop: string, token: string, uri: string) {
  const errors: string[] = [];
  for (const topic of SHOPIFY_TOPICS) {
    const data = await gql<{ webhookSubscriptionCreate: { userErrors: { message: string }[] } }>(
      shop,
      token,
      `mutation webhookSubscriptionCreate($topic: WebhookSubscriptionTopic!, $webhookSubscription: WebhookSubscriptionInput!) {
        webhookSubscriptionCreate(topic: $topic, webhookSubscription: $webhookSubscription) { webhookSubscription { id } userErrors { field message } }
      }`,
      { topic, webhookSubscription: { uri } },
    );
    const e = data.webhookSubscriptionCreate.userErrors;
    // "already taken" = subscribed before (reconnecting): fine.
    if (e.length && !e.some((x) => /taken|exists/i.test(x.message))) errors.push(`${topic}: ${e[0].message}`);
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Orders: Shopify -> NexGain's import shape (public.ec_import_order)
// ---------------------------------------------------------------------------

type Json = Record<string, unknown>;
const n = (v: unknown) => (v == null || v === '' ? 0 : Number(v) || 0);
const s = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));

/** Shopify's financial status -> NexGain payment status. */
export function paymentStatus(financial: string) {
  const f = financial.toLowerCase();
  if (f === 'paid') return 'paid';
  if (f === 'partially_refunded') return 'partially_refunded';
  if (f === 'refunded') return 'refunded';
  if (f === 'voided' || f === 'expired') return 'failed';
  return 'pending'; // pending, authorized, partially_paid
}

/** Shopify's fulfilment status -> NexGain's (null / unfulfilled / partial stay "to pack"). */
export function fulfilmentStatus(fulfillment: string | null) {
  const f = (fulfillment ?? '').toLowerCase();
  if (f === 'fulfilled') return 'shipped';
  if (f === 'on_hold') return 'on_hold';
  return 'unfulfilled';
}

/** True for express / priority shipping (shown first in the packing queue). */
export const isExpress = (method: string) => /express|priority|next.?day|overnight|same.?day/i.test(method);

/**
 * A webhook's REST Order payload -> import shape. Shopify sends prices as
 * strings in the shop's currency (shopify.dev REST Order resource).
 */
export function orderFromRest(o: Json) {
  const ship = (o.shipping_address ?? null) as Json | null;
  const customer = (o.customer ?? {}) as Json;
  const billing = (o.billing_address ?? {}) as Json;
  const lines = (o.line_items ?? []) as Json[];
  const shippingLines = (o.shipping_lines ?? []) as Json[];
  const refunds = (o.refunds ?? []) as Json[];
  const method = shippingLines.map((x) => s(x.title)).filter(Boolean).join(', ');
  const fulfilments = (o.fulfillments ?? []) as Json[];
  const lastF = fulfilments[fulfilments.length - 1] ?? {};
  const name = [s(ship?.first_name ?? customer.first_name), s(ship?.last_name ?? customer.last_name)].filter(Boolean).join(' ');
  const refunded = refunds.reduce(
    (t, r) => t + ((r.transactions ?? []) as Json[]).filter((x) => s(x.kind) === 'refund' && s(x.status) !== 'failure').reduce((u, x) => u + n(x.amount), 0),
    0,
  );
  const restocked: { external_line_id: string; quantity: number }[] = [];
  for (const r of refunds) {
    for (const rl of (r.refund_line_items ?? []) as Json[]) {
      if (['return', 'cancel', 'legacy_restock'].includes(s(rl.restock_type))) restocked.push({ external_line_id: s(rl.line_item_id), quantity: n(rl.quantity) });
    }
  }
  return {
    external_id: s(o.id),
    number: s(o.name),
    placed_at: s(o.processed_at || o.created_at),
    updated_at: s(o.updated_at) || null,
    currency: s(o.currency) || 'AUD',
    payment_status: paymentStatus(s(o.financial_status)),
    fulfillment_status: fulfilmentStatus((o.fulfillment_status as string | null) ?? null),
    cancelled: !!o.cancelled_at,
    customer_name: name,
    customer_email: s(o.email || customer.email),
    customer_phone: s(o.phone || ship?.phone || customer.phone),
    shipping_address: ship
      ? {
          name,
          address1: s(ship.address1),
          address2: s(ship.address2),
          city: s(ship.city),
          province: s(ship.province_code || ship.province),
          zip: s(ship.zip),
          country: s(ship.country),
          country_code: s(ship.country_code),
          phone: s(ship.phone),
        }
      : null,
    billing_country: s(billing.country_code || billing.country),
    subtotal: n(o.subtotal_price),
    discounts: n(o.total_discounts),
    shipping: n(((o.total_shipping_price_set as Json | undefined)?.shop_money as Json | undefined)?.amount ?? shippingLines.reduce((t, x) => t + n(x.price), 0)),
    tax: n(o.total_tax),
    total: n(o.total_price),
    refunded: Math.round(refunded * 100) / 100,
    discount_codes: ((o.discount_codes ?? []) as Json[]).map((d) => s(d.code)).filter(Boolean),
    note: s(o.note),
    tags: s(o.tags)
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean),
    shipping_method: method,
    priority: isExpress(method),
    tracking_number: s(lastF.tracking_number),
    tracking_url: s(lastF.tracking_url),
    carrier: s(lastF.tracking_company),
    items: lines.map((l) => ({
      external_line_id: s(l.id),
      external_variant_id: l.variant_id ? `gid://shopify/ProductVariant/${s(l.variant_id)}` : '',
      sku: s(l.sku),
      barcode: '',
      name: s(l.title || l.name),
      variant_name: s(l.variant_title),
      quantity: n(l.quantity),
      unit_price: n(l.price),
      discount: n(l.total_discount),
      tax: ((l.tax_lines ?? []) as Json[]).reduce((t, x) => t + n(x.price), 0),
      total: Math.round((n(l.price) * n(l.quantity) - n(l.total_discount)) * 100) / 100,
      properties: ((l.properties ?? []) as Json[]).map((p) => ({ name: s(p.name), value: s(p.value) })),
    })),
    restocked,
  };
}

/** GraphQL fields for the backup sync (all from the Order / LineItem objects on shopify.dev). */
export const ORDER_FIELDS = `
  id name createdAt processedAt updatedAt cancelledAt currencyCode email phone note tags discountCodes
  displayFinancialStatus displayFulfillmentStatus
  subtotalPriceSet { shopMoney { amount } }
  totalPriceSet { shopMoney { amount } }
  totalTaxSet { shopMoney { amount } }
  totalDiscountsSet { shopMoney { amount } }
  totalShippingPriceSet { shopMoney { amount } }
  totalRefundedSet { shopMoney { amount } }
  shippingLine { title }
  shippingAddress { firstName lastName address1 address2 city provinceCode zip country countryCodeV2 phone }
  billingAddress { countryCodeV2 }
  customer { firstName lastName }
  risk { recommendation assessments { riskLevel } }
  fulfillments(first: 5) { trackingInfo(first: 1) { number url company } }
  refunds(first: 20) { refundLineItems(first: 50) { nodes { lineItem { id } quantity restockType } } }
  lineItems(first: 100) { nodes { id sku name quantity customAttributes { key value }
    originalUnitPriceSet { shopMoney { amount } } discountedTotalSet { shopMoney { amount } }
    variant { id title } } }`;

const money = (v: unknown) => n(((v as Json | null)?.shopMoney as Json | undefined)?.amount);
const gidNumber = (gid: string) => gid.split('/').pop() ?? gid;

/** A GraphQL Order -> import shape. */
export function orderFromGraphql(o: Json) {
  const ship = (o.shippingAddress ?? null) as Json | null;
  const customer = (o.customer ?? {}) as Json;
  const risk = (o.risk ?? {}) as Json;
  const levels = ((risk.assessments ?? []) as Json[]).map((a) => s(a.riskLevel));
  const rec = s(risk.recommendation);
  const riskLevel = rec === 'CANCEL' || levels.includes('HIGH') ? 'high' : rec === 'INVESTIGATE' || levels.includes('MEDIUM') ? 'medium' : levels.includes('LOW') ? 'low' : 'none';
  const name = [s(ship?.firstName ?? customer.firstName), s(ship?.lastName ?? customer.lastName)].filter(Boolean).join(' ');
  const method = s((o.shippingLine as Json | null)?.title);
  const tracking = (((o.fulfillments ?? []) as Json[]).flatMap((f) => (f.trackingInfo ?? []) as Json[]).pop() ?? {}) as Json;
  const restocked: { external_line_id: string; quantity: number }[] = [];
  for (const r of (o.refunds ?? []) as Json[]) {
    for (const rl of (((r.refundLineItems as Json | undefined)?.nodes ?? []) as Json[])) {
      if (['RETURN', 'CANCEL', 'LEGACY_RESTOCK'].includes(s(rl.restockType))) restocked.push({ external_line_id: gidNumber(s((rl.lineItem as Json).id)), quantity: n(rl.quantity) });
    }
  }
  const fin = s(o.displayFinancialStatus).toLowerCase();
  return {
    external_id: gidNumber(s(o.id)),
    number: s(o.name),
    placed_at: s(o.processedAt || o.createdAt),
    updated_at: s(o.updatedAt) || null,
    currency: s(o.currencyCode) || 'AUD',
    payment_status: paymentStatus(fin),
    fulfillment_status: fulfilmentStatus(s(o.displayFulfillmentStatus)),
    cancelled: !!o.cancelledAt,
    customer_name: name,
    customer_email: s(o.email),
    customer_phone: s(o.phone || ship?.phone),
    shipping_address: ship
      ? {
          name,
          address1: s(ship.address1),
          address2: s(ship.address2),
          city: s(ship.city),
          province: s(ship.provinceCode),
          zip: s(ship.zip),
          country: s(ship.country),
          country_code: s(ship.countryCodeV2),
          phone: s(ship.phone),
        }
      : null,
    billing_country: s((o.billingAddress as Json | null)?.countryCodeV2),
    subtotal: money(o.subtotalPriceSet),
    discounts: money(o.totalDiscountsSet),
    shipping: money(o.totalShippingPriceSet),
    tax: money(o.totalTaxSet),
    total: money(o.totalPriceSet),
    refunded: money(o.totalRefundedSet),
    discount_codes: (o.discountCodes ?? []) as string[],
    note: s(o.note),
    tags: (o.tags ?? []) as string[],
    shipping_method: method,
    priority: isExpress(method),
    risk_level: riskLevel,
    risk_reasons: riskLevel === 'high' || riskLevel === 'medium' ? ['Shopify flagged this order'] : [],
    tracking_number: s(tracking.number),
    tracking_url: s(tracking.url),
    carrier: s(tracking.company),
    items: (((o.lineItems as Json | undefined)?.nodes ?? []) as Json[]).map((l) => {
      const unit = money(l.originalUnitPriceSet);
      const total = money(l.discountedTotalSet);
      return {
        external_line_id: gidNumber(s(l.id)),
        external_variant_id: s((l.variant as Json | null)?.id),
        sku: s(l.sku),
        barcode: '',
        name: s(l.name),
        variant_name: s((l.variant as Json | null)?.title).replace(/^Default Title$/, ''),
        quantity: n(l.quantity),
        unit_price: unit,
        discount: Math.max(0, Math.round((unit * n(l.quantity) - total) * 100) / 100),
        tax: 0,
        total,
        properties: ((l.customAttributes ?? []) as Json[]).map((a) => ({ name: s(a.key), value: s(a.value) })),
      };
    }),
    restocked,
  };
}

/** A webhook's REST order lines refer to variants by number; channel products are stored with the GraphQL id. */
export const variantGid = (id: string | number) => `gid://shopify/ProductVariant/${id}`;

// ---------------------------------------------------------------------------
// The sync (backup for missed webhooks; also the first import)
// ---------------------------------------------------------------------------

export type ChannelRow = { id: string; business_id: string; external_account_id: string; last_synced_at: string | null; settings: Json };

/** Orders changed since the last sync (first time: the last 60 days). Returns how many were saved. */
export async function syncOrders(db: SupabaseClient, ch: ChannelRow, token: string, deadline: number) {
  const since = ch.last_synced_at ? new Date(new Date(ch.last_synced_at).getTime() - 10 * 60_000) : new Date(Date.now() - 60 * 86_400_000);
  let after: string | null = null;
  let saved = 0;
  do {
    const data: { orders: { nodes: Json[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } } = await gql(
      ch.external_account_id,
      token,
      `query ($q: String!, $after: String) { orders(first: 25, after: $after, query: $q, sortKey: UPDATED_AT) {
        nodes { ${ORDER_FIELDS} } pageInfo { hasNextPage endCursor } } }`,
      { q: `updated_at:>'${since.toISOString()}'`, after },
    );
    for (const o of data.orders.nodes) {
      const { error } = await db.rpc('ec_import_order', { p_channel: ch.id, p: orderFromGraphql(o) });
      if (error) console.error('ec_import_order', error.message);
      else saved++;
    }
    after = data.orders.pageInfo.hasNextPage ? data.orders.pageInfo.endCursor : null;
  } while (after && Date.now() < deadline);
  return saved;
}

/** Shopify's products -> ec_channel_products, matched to NexGain variants by SKU, then barcode. */
export async function syncProducts(db: SupabaseClient, ch: ChannelRow, token: string, deadline: number) {
  const { data: variants } = await db.from('product_variants').select('id, sku, barcode, product_id').eq('business_id', ch.business_id);
  const bySku = new Map<string, string>();
  const byBarcode = new Map<string, string>();
  for (const v of (variants ?? []) as Json[]) {
    if (s(v.sku)) bySku.set(s(v.sku).toLowerCase(), s(v.id));
    if (s(v.barcode)) byBarcode.set(s(v.barcode), s(v.id));
  }
  const { data: existing } = await db.from('ec_channel_products').select('external_variant_id, variant_id, status').eq('channel_id', ch.id);
  const known = new Map(((existing ?? []) as Json[]).map((r) => [s(r.external_variant_id), r]));
  let after: string | null = null;
  let count = 0;
  do {
    const data: { productVariants: { nodes: Json[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } } = await gql(
      ch.external_account_id,
      token,
      `query ($after: String) { productVariants(first: 100, after: $after) {
        nodes { id title sku price inventoryQuantity inventoryItem { id } barcode product { id title } }
        pageInfo { hasNextPage endCursor } } }`,
      { after },
    );
    const rows = data.productVariants.nodes.map((v) => {
      const prev = known.get(s(v.id));
      const match = (prev?.status === 'matched' || prev?.status === 'ignored' ? (prev.variant_id as string | null) : null) ??
        bySku.get(s(v.sku).toLowerCase()) ??
        byBarcode.get(s(v.barcode)) ??
        null;
      return {
        business_id: ch.business_id,
        channel_id: ch.id,
        external_product_id: s((v.product as Json).id),
        external_variant_id: s(v.id),
        external_inventory_item_id: s((v.inventoryItem as Json | null)?.id),
        title: s((v.product as Json).title).slice(0, 300),
        variant_title: s(v.title).replace(/^Default Title$/, '').slice(0, 200),
        sku: s(v.sku).slice(0, 100),
        barcode: s(v.barcode).slice(0, 100),
        price: n(v.price),
        channel_stock: v.inventoryQuantity == null ? null : n(v.inventoryQuantity),
        variant_id: prev?.status === 'ignored' ? null : match,
        status: prev?.status === 'ignored' ? 'ignored' : match ? 'matched' : 'unmatched',
        last_synced_at: new Date().toISOString(),
      };
    });
    if (rows.length) {
      const { error } = await db.from('ec_channel_products').upsert(rows, { onConflict: 'channel_id,external_variant_id' });
      if (error) throw error;
      count += rows.length;
    }
    after = data.productVariants.pageInfo.hasNextPage ? data.productVariants.pageInfo.endCursor : null;
  } while (after && Date.now() < deadline);
  return count;
}

/** The Shopify location NexGain's stock is sent to (the first active one, remembered on the channel). */
async function stockLocation(db: SupabaseClient, ch: ChannelRow, token: string) {
  const saved = s(ch.settings?.shopify_location_id);
  if (saved) return saved;
  const data = await gql<{ locations: { nodes: { id: string }[] } }>(ch.external_account_id, token, `query { locations(first: 5) { nodes { id name } } }`);
  const id = data.locations.nodes[0]?.id ?? '';
  if (id) await db.from('ec_channels').update({ settings: { ...(ch.settings ?? {}), shopify_location_id: id } }).eq('id', ch.id);
  return id;
}

/**
 * Sends NexGain's stock to Shopify for variants that changed (ec_stock_push),
 * so the store never sells what isn't there (inventorySetQuantities, "available").
 */
export async function pushStock(db: SupabaseClient, ch: ChannelRow, token: string) {
  const { data: queued } = await db.from('ec_stock_push').select('variant_id').eq('business_id', ch.business_id).limit(200);
  const ids = ((queued ?? []) as Json[]).map((r) => s(r.variant_id));
  if (!ids.length) return 0;
  const { data: links } = await db
    .from('ec_channel_products')
    .select('variant_id, external_inventory_item_id')
    .eq('channel_id', ch.id)
    .eq('status', 'matched')
    .in('variant_id', ids);
  const { data: levels } = await db.from('stock_levels').select('variant_id, quantity').in('variant_id', ids);
  const totals = new Map<string, number>();
  for (const l of (levels ?? []) as Json[]) totals.set(s(l.variant_id), (totals.get(s(l.variant_id)) ?? 0) + n(l.quantity));
  const quantities = ((links ?? []) as Json[])
    .filter((l) => s(l.external_inventory_item_id))
    .map((l) => ({ inventoryItemId: s(l.external_inventory_item_id), quantity: totals.get(s(l.variant_id)) ?? 0 }));
  if (quantities.length) {
    const locationId = await stockLocation(db, ch, token);
    if (!locationId) return 0;
    for (let i = 0; i < quantities.length; i += 100) {
      const batch = quantities.slice(i, i + 100);
      const data = await gql<{ inventorySetQuantities: { userErrors: { message: string }[] } }>(
        ch.external_account_id,
        token,
        `mutation inventorySetQuantities($input: InventorySetQuantitiesInput!, $idempotencyKey: String!) {
          inventorySetQuantities(input: $input) @idempotent(key: $idempotencyKey) { userErrors { field message } } }`,
        {
          input: {
            name: 'available',
            reason: 'correction',
            referenceDocumentUri: `nexgain://stock/${ch.business_id}`,
            quantities: batch.map((q) => ({ ...q, locationId, changeFromQuantity: null })),
          },
          idempotencyKey: crypto.randomUUID(),
        },
      );
      if (data.inventorySetQuantities.userErrors.length) console.error('inventorySetQuantities', JSON.stringify(data.inventorySetQuantities.userErrors).slice(0, 300));
    }
  }
  await db.from('ec_stock_push').delete().in('variant_id', ids);
  return quantities.length;
}

/** Shopify Payments payouts (shopifyPaymentsAccount.payouts). Stores that don't use Shopify Payments have none. */
export async function syncPayouts(db: SupabaseClient, ch: ChannelRow, token: string) {
  let data: { shopifyPaymentsAccount: { payouts: { nodes: Json[] } } | null };
  try {
    data = await gql(
      ch.external_account_id,
      token,
      `query { shopifyPaymentsAccount { payouts(first: 30, reverse: true) { nodes { id issuedAt status net { amount currencyCode }
        summary { chargesGross { amount } chargesFee { amount } refundsFeeGross { amount } adjustmentsGross { amount } } } } } }`,
    );
  } catch (e) {
    // No Shopify Payments (or the permission wasn't granted): nothing to bring in.
    console.warn('payouts', e instanceof Error ? e.message : e);
    return 0;
  }
  const nodes = data.shopifyPaymentsAccount?.payouts.nodes ?? [];
  const rows = nodes.map((p) => {
    const sum = (p.summary ?? {}) as Json;
    const amt = (k: string) => n(((sum[k] as Json | undefined)?.amount));
    return {
      business_id: ch.business_id,
      source: 'shopify_payments',
      channel_id: ch.id,
      external_id: s(p.id),
      status: s(p.status).toLowerCase().slice(0, 40),
      gross: amt('chargesGross'),
      fees: amt('chargesFee'),
      net: n((p.net as Json).amount),
      currency: s((p.net as Json).currencyCode) || 'AUD',
      paid_on: s(p.issuedAt).slice(0, 10) || null,
    };
  });
  if (rows.length) {
    const { error } = await db.from('ec_payouts').upsert(rows, { onConflict: 'business_id,source,external_id' });
    if (error) throw error;
  }
  return rows.length;
}

/** Runs one channel's sync within the time left. */
export async function syncShopifyChannel(db: SupabaseClient, ch: ChannelRow, deadline: number) {
  const token = await accessToken(db, ch.id, ch.external_account_id);
  const products = await syncProducts(db, ch, token, deadline);
  const orders = Date.now() < deadline ? await syncOrders(db, ch, token, deadline) : 0;
  const stock = Date.now() < deadline ? await pushStock(db, ch, token) : 0;
  const payouts = Date.now() < deadline ? await syncPayouts(db, ch, token) : 0;
  await db.from('ec_channels').update({ last_synced_at: new Date().toISOString(), status: 'connected', last_error: '' }).eq('id', ch.id);
  return { products, orders, stock, payouts };
}

// ---------------------------------------------------------------------------
// Listing manager: publish / update a NexGain product on Shopify (productSet)
// ---------------------------------------------------------------------------

export type ListingInput = {
  title: string;
  descriptionHtml: string;
  status: 'ACTIVE' | 'DRAFT';
  vendor: string;
  productType: string;
  /** Existing Shopify product id (update) or null (create). */
  productId: string | null;
  variants: { size: string; colour: string; sku: string; barcode: string; price: number; compareAtPrice: number | null }[];
};

/**
 * productSet input: options from the variants' sizes / colours (or one
 * "Title" option for a single variant). Field names from ProductSetInput,
 * OptionSetInput, ProductVariantSetInput and VariantOptionValueInput on shopify.dev.
 */
export function productSetInput(p: ListingInput) {
  const sizes = [...new Set(p.variants.map((v) => v.size.trim()).filter(Boolean))];
  const colours = [...new Set(p.variants.map((v) => v.colour.trim()).filter(Boolean))];
  const options: { name: string; values: { name: string }[] }[] = [];
  if (sizes.length) options.push({ name: 'Size', values: sizes.map((name) => ({ name })) });
  if (colours.length) options.push({ name: 'Colour', values: colours.map((name) => ({ name })) });
  const single = options.length === 0;
  if (single) options.push({ name: 'Title', values: [{ name: 'Default Title' }] });
  return {
    title: p.title,
    descriptionHtml: p.descriptionHtml,
    status: p.status,
    vendor: p.vendor,
    productType: p.productType,
    productOptions: options,
    variants: p.variants.map((v) => ({
      optionValues: single
        ? [{ optionName: 'Title', name: 'Default Title' }]
        : [
            ...(sizes.length ? [{ optionName: 'Size', name: v.size.trim() || sizes[0] }] : []),
            ...(colours.length ? [{ optionName: 'Colour', name: v.colour.trim() || colours[0] }] : []),
          ],
      price: v.price.toFixed(2),
      ...(v.compareAtPrice ? { compareAtPrice: v.compareAtPrice.toFixed(2) } : {}),
      ...(v.sku ? { sku: v.sku } : {}),
      ...(v.barcode && !/^NX\d{10}$/.test(v.barcode) ? { barcodes: [{ barcode: v.barcode }] } : {}),
    })),
  };
}

export async function publishProduct(shop: string, token: string, p: ListingInput) {
  const data = await gql<{ productSet: { product: { id: string; variants: { nodes: { id: string; sku: string; inventoryItem: { id: string } }[] } } | null; userErrors: { message: string }[] } }>(
    shop,
    token,
    `mutation productSet($input: ProductSetInput!, $identifier: ProductSetIdentifiers, $synchronous: Boolean!) {
      productSet(input: $input, identifier: $identifier, synchronous: $synchronous) {
        product { id variants(first: 100) { nodes { id sku inventoryItem { id } } } }
        userErrors { code field message } } }`,
    { input: productSetInput(p), identifier: p.productId ? { id: p.productId } : null, synchronous: true },
  );
  if (data.productSet.userErrors.length) throw new Error(data.productSet.userErrors.map((e) => e.message).join('; '));
  return data.productSet.product!;
}

// ---------------------------------------------------------------------------
// Tracking back to Shopify (fulfillmentCreate)
// ---------------------------------------------------------------------------

export async function sendTracking(shop: string, token: string, orderId: string, t: { number: string; url: string; company: string }, notifyCustomer: boolean) {
  const gid = orderId.startsWith('gid://') ? orderId : `gid://shopify/Order/${orderId}`;
  const fo = await gql<{ order: { fulfillmentOrders: { nodes: { id: string; status: string }[] } } | null }>(
    shop,
    token,
    `query ($id: ID!) { order(id: $id) { fulfillmentOrders(first: 10) { nodes { id status } } } }`,
    { id: gid },
  );
  const open = (fo.order?.fulfillmentOrders.nodes ?? []).filter((x) => !['CLOSED', 'CANCELLED'].includes(x.status));
  if (!open.length) return 'already';
  const data = await gql<{ fulfillmentCreate: { userErrors: { message: string }[] } }>(
    shop,
    token,
    `mutation fulfillmentCreate($fulfillment: FulfillmentInput!) { fulfillmentCreate(fulfillment: $fulfillment) { fulfillment { id } userErrors { field message } } }`,
    {
      fulfillment: {
        lineItemsByFulfillmentOrder: open.map((x) => ({ fulfillmentOrderId: x.id })),
        trackingInfo: { number: t.number, url: t.url || undefined, company: t.company || undefined },
        notifyCustomer,
      },
    },
  );
  if (data.fulfillmentCreate.userErrors.length) throw new Error(data.fulfillmentCreate.userErrors.map((e) => e.message).join('; '));
  return 'sent';
}

// ---------------------------------------------------------------------------
// Discount codes (Part 5) — discountCodeBasicCreate
// ---------------------------------------------------------------------------

export async function createDiscount(
  shop: string,
  token: string,
  d: { title: string; code: string; percent: number | null; amount: number | null; startsAt: string; endsAt: string | null; usageLimit: number | null; oncePerCustomer: boolean; minSubtotal: number | null },
) {
  const value = d.percent != null ? { percentage: d.percent / 100 } : { discountAmount: { amount: (d.amount ?? 0).toFixed(2), appliesOnEachItem: false } };
  const data = await gql<{ discountCodeBasicCreate: { codeDiscountNode: { id: string } | null; userErrors: { message: string }[] } }>(
    shop,
    token,
    `mutation discountCodeBasicCreate($basicCodeDiscount: DiscountCodeBasicInput!) {
      discountCodeBasicCreate(basicCodeDiscount: $basicCodeDiscount) { codeDiscountNode { id } userErrors { field message } } }`,
    {
      basicCodeDiscount: {
        title: d.title,
        code: d.code,
        startsAt: d.startsAt,
        ...(d.endsAt ? { endsAt: d.endsAt } : {}),
        customerGets: { value, items: { all: true } },
        ...(d.minSubtotal ? { minimumRequirement: { subtotal: { greaterThanOrEqualToSubtotal: d.minSubtotal.toFixed(2) } } } : {}),
        ...(d.usageLimit ? { usageLimit: d.usageLimit } : {}),
        appliesOncePerCustomer: d.oncePerCustomer,
      },
    },
  );
  if (data.discountCodeBasicCreate.userErrors.length) throw new Error(data.discountCodeBasicCreate.userErrors.map((e) => e.message).join('; '));
  return data.discountCodeBasicCreate.codeDiscountNode?.id ?? null;
}
