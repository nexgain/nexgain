// Supabase Edge Function: NexGain E-commerce owner actions on sales channels.
//
// POST (signed in as the business owner) { action, ... }:
//   services                          -> { services: { shopify: 'ready' | 'coming_soon', ... } }
//   start      { kind: 'shopify', shop, redirect }  -> { url } (Shopify's approval page)
//   disconnect { channelId }
//   sync       { channelId }          -> { products, orders, stock, payouts } (sync now)
//   publish    { channelId, productId, status? }  (listing manager: create / update on Shopify)
//   tracking   { orderId, notify }    (send tracking to the channel; part 4)
//   discount   { channelId, title, code, percent|amount, startsAt, endsAt, usageLimit, oncePerCustomer, minSubtotal } (part 5)
//
// One Shopify store can only be connected to one NexGain business.
// Setup: deploy as "ec-channel-connect" with "Verify JWT" ON (the default).
// Secrets: SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET.
import { adminDb, CORS, env, isAppAddress, ownerBusinessId, randomCode, reply } from '../_shared/connections.ts';
import { serviceStatus } from '../_shared/ecommerce/channels.ts';
import {
  accessToken,
  createDiscount,
  normaliseShop,
  publishProduct,
  sendTracking,
  SHOPIFY_SCOPES,
  ShopifyReconnect,
  syncShopifyChannel,
  type ChannelRow,
} from '../_shared/ecommerce/shopify.ts';

/** The business of a signed-in team member allowed to pack orders, or null. */
async function packerBusinessId(req: Request, db: ReturnType<typeof adminDb>) {
  const jwt = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  const { data: auth } = await db.auth.getUser(jwt);
  if (!auth?.user) return null;
  const { data: emp } = await db.from('employees').select('id, business_id, status').eq('user_id', auth.user.id).is('deleted_at', null).maybeSingle();
  if (!emp || emp.status === 'inactive') return null;
  const { data: perm } = await db.from('ec_staff_permissions').select('pack_orders').eq('employee_id', emp.id).maybeSingle();
  return perm?.pack_orders === false ? null : (emp.business_id as string);
}

const callbackUrl = () => `${env('SUPABASE_URL')}/functions/v1/ec-shopify-callback`;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed.' });
  const db = adminDb();
  try {
    const body = await req.json().catch(() => ({}));
    // Team members who pack may send tracking (when they mark an order shipped); everything else is the owner's.
    const businessId = (await ownerBusinessId(req, db)) ?? (body.action === 'tracking' ? await packerBusinessId(req, db) : null);
    if (!businessId) return reply(403, { error: 'Only the business owner can do this.' });
    const status = serviceStatus();

    if (body.action === 'services') return reply(200, { services: status });

    if (body.action === 'start') {
      if (body.kind !== 'shopify') return reply(400, { error: 'coming_soon', message: 'That connection is coming soon.' });
      if (status.shopify !== 'ready') return reply(503, { error: 'coming_soon', message: 'Shopify isn’t set up yet (coming soon).' });
      const shop = normaliseShop(String(body.shop ?? ''));
      if (!shop) return reply(400, { error: 'shop', message: 'Enter your store’s address, e.g. your-store.myshopify.com' });
      if (!isAppAddress(body.redirect)) return reply(400, { error: 'Invalid return address.' });
      const { data: taken } = await db.from('ec_channels').select('business_id').eq('kind', 'shopify').eq('external_account_id', shop).maybeSingle();
      if (taken && taken.business_id !== businessId) {
        return reply(409, { error: 'taken', message: 'That Shopify store is already connected to another NexGain business.' });
      }
      const state = randomCode();
      await db.from('ec_oauth_states').delete().lt('expires_at', new Date().toISOString());
      const { error } = await db.from('ec_oauth_states').insert({ state, business_id: businessId, kind: 'shopify', shop, app_redirect: body.redirect });
      if (error) throw error;
      const url = new URL(`https://${shop}/admin/oauth/authorize`);
      url.search = new URLSearchParams({ client_id: env('SHOPIFY_CLIENT_ID'), scope: SHOPIFY_SCOPES, redirect_uri: callbackUrl(), state }).toString();
      return reply(200, { url: url.toString() });
    }

    // Everything else is about one of this business's channels.
    const channelId = String(body.channelId ?? '');
    const loadChannel = async (id: string) => {
      const { data } = await db.from('ec_channels').select('id, business_id, kind, external_account_id, last_synced_at, settings, status').eq('id', id).maybeSingle();
      return data && data.business_id === businessId ? data : null;
    };

    if (body.action === 'disconnect') {
      const ch = await loadChannel(channelId);
      if (!ch) return reply(404, { error: 'That channel wasn’t found.' });
      await db.from('ec_channel_secrets').delete().eq('channel_id', ch.id);
      await db.from('ec_channels').update({ status: 'disconnected', external_account_id: null, updated_at: new Date().toISOString() }).eq('id', ch.id);
      return reply(200, { ok: true });
    }

    if (body.action === 'sync') {
      const ch = await loadChannel(channelId);
      if (!ch || ch.kind !== 'shopify' || ch.status !== 'connected') return reply(400, { error: 'That channel isn’t connected.' });
      const result = await syncShopifyChannel(db, ch as ChannelRow, Date.now() + 45_000);
      return reply(200, result);
    }

    if (body.action === 'publish') {
      const ch = await loadChannel(channelId);
      if (!ch || ch.kind !== 'shopify' || ch.status !== 'connected') return reply(400, { error: 'Connect Shopify first.' });
      const { data: product } = await db.from('products').select('*').eq('id', body.productId).eq('business_id', businessId).maybeSingle();
      if (!product) return reply(404, { error: 'That product wasn’t found.' });
      const { data: variants } = await db.from('product_variants').select('*').eq('product_id', product.id).order('sort');
      const { data: prices } = await db.from('ec_channel_prices').select('variant_id, price').eq('channel_id', ch.id);
      const { data: links } = await db.from('ec_channel_products').select('external_product_id, variant_id').eq('channel_id', ch.id).in('variant_id', (variants ?? []).map((v) => v.id));
      const existingProduct = (links ?? []).find((l) => l.external_product_id)?.external_product_id ?? null;
      const priceOf = (v: { id: string; price: number | null }) => Number((prices ?? []).find((p) => p.variant_id === v.id)?.price ?? v.price ?? product.sell_price ?? 0);
      const token = await accessToken(db, ch.id, ch.external_account_id);
      const result = await publishProduct(ch.external_account_id, token, {
        title: product.name,
        descriptionHtml: String(product.description ?? '').replace(/[<>&]/g, (c: string) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]!).replace(/\n/g, '<br>'),
        status: body.status === 'DRAFT' || product.ec_status === 'draft' ? 'DRAFT' : 'ACTIVE',
        vendor: product.brand ?? '',
        productType: '',
        productId: existingProduct,
        variants: (variants ?? []).map((v) => ({
          size: v.size ?? '',
          colour: v.colour ?? '',
          sku: v.sku || product.sku || '',
          barcode: v.barcode || '',
          price: priceOf(v),
          compareAtPrice: v.compare_at_price ?? product.compare_at_price ?? null,
        })),
      });
      // Link each Shopify variant back to its NexGain variant (by SKU, else by position).
      const rows = result.variants.nodes.map((sv, i) => {
        const v = (variants ?? []).find((x) => (x.sku || product.sku) && (x.sku || product.sku) === sv.sku) ?? (variants ?? [])[i];
        return {
          business_id: businessId,
          channel_id: ch.id,
          variant_id: v?.id ?? null,
          external_product_id: result.id,
          external_variant_id: sv.id,
          external_inventory_item_id: sv.inventoryItem?.id ?? '',
          title: product.name,
          sku: sv.sku ?? '',
          status: v ? 'matched' : 'unmatched',
          published_by_nexgain: true,
          last_synced_at: new Date().toISOString(),
        };
      });
      if (rows.length) await db.from('ec_channel_products').upsert(rows, { onConflict: 'channel_id,external_variant_id' });
      // Send NexGain's stock for these variants straight away (next sync).
      const ids = rows.map((r) => r.variant_id).filter(Boolean) as string[];
      if (ids.length) await db.from('ec_stock_push').upsert(ids.map((variant_id) => ({ variant_id, business_id: businessId })), { onConflict: 'variant_id' });
      return reply(200, { ok: true, productId: result.id });
    }

    if (body.action === 'tracking') {
      const { data: order } = await db.from('ec_orders').select('id, business_id, channel_id, external_id, tracking_number, tracking_url, carrier').eq('id', body.orderId).maybeSingle();
      if (!order || order.business_id !== businessId) return reply(404, { error: 'That order wasn’t found.' });
      const ch = order.channel_id ? await loadChannel(order.channel_id) : null;
      if (!ch || ch.kind !== 'shopify' || ch.status !== 'connected' || !order.external_id) return reply(200, { sent: 'not_a_channel_order' });
      if (!order.tracking_number) return reply(400, { error: 'Add the tracking number first.' });
      const token = await accessToken(db, ch.id, ch.external_account_id);
      const sent = await sendTracking(ch.external_account_id, token, order.external_id, { number: order.tracking_number, url: order.tracking_url, company: order.carrier }, body.notify !== false);
      await db.from('ec_order_events').insert({ order_id: order.id, business_id: businessId, kind: 'tracking', message: sent === 'sent' ? 'Tracking sent to Shopify (the customer is emailed by Shopify).' : 'Already fulfilled on Shopify.' });
      return reply(200, { sent });
    }

    if (body.action === 'discount') {
      const ch = await loadChannel(channelId);
      if (!ch || ch.kind !== 'shopify' || ch.status !== 'connected') return reply(400, { error: 'Connect Shopify first.' });
      const token = await accessToken(db, ch.id, ch.external_account_id);
      const id = await createDiscount(ch.external_account_id, token, {
        title: String(body.title ?? body.code),
        code: String(body.code),
        percent: body.percent == null ? null : Number(body.percent),
        amount: body.amount == null ? null : Number(body.amount),
        startsAt: String(body.startsAt ?? new Date().toISOString()),
        endsAt: body.endsAt ? String(body.endsAt) : null,
        usageLimit: body.usageLimit ? Number(body.usageLimit) : null,
        oncePerCustomer: !!body.oncePerCustomer,
        minSubtotal: body.minSubtotal ? Number(body.minSubtotal) : null,
      });
      return reply(200, { id });
    }

    return reply(400, { error: 'Unknown action.' });
  } catch (e) {
    if (e instanceof ShopifyReconnect) {
      return reply(409, { error: 'reconnect', message: 'Shopify needs connecting again (More › Integrations).' });
    }
    console.error('ec-channel-connect', e instanceof Error ? e.message : e);
    return reply(500, { error: 'Something went wrong. Please try again.', detail: e instanceof Error ? e.message.slice(0, 200) : '' });
  }
});
