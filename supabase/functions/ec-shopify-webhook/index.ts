// Supabase Edge Function: Shopify webhooks for NexGain E-commerce.
//
// Every delivery's X-Shopify-Hmac-Sha256 is checked (base64 HMAC-SHA256 of the
// raw body with the app's client secret); a bad one gets 401. Each delivery is
// handled once (X-Shopify-Webhook-Id); orders are saved once per Shopify order
// (ec_import_order), so retries never count an order twice.
//
// Topics (X-Shopify-Topic):
//   orders/create, orders/updated, orders/paid, orders/cancelled -> the order (REST Order payload)
//   refunds/create   -> the order is fetched again (refunded totals, restocked lines)
//   products/update  -> the channel product list is refreshed on the next sync
//   app/uninstalled  -> the channel is marked disconnected
//   customers/data_request, customers/redact, shop/redact -> privacy (mandatory compliance webhooks)
//
// Setup: deploy as "ec-shopify-webhook" with "Verify JWT" OFF. The same address
// goes in the Shopify Dev Dashboard's compliance webhooks.
import { adminDb, env } from '../_shared/connections.ts';
import { accessToken, gql, ORDER_FIELDS, orderFromGraphql, orderFromRest, verifyWebhookHmac } from '../_shared/ecommerce/shopify.ts';

const ok = () => new Response('ok', { status: 200 });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const raw = await req.text();
  if (!(await verifyWebhookHmac(raw, req.headers.get('x-shopify-hmac-sha256'), env('SHOPIFY_CLIENT_SECRET')))) {
    return new Response('Unauthorized', { status: 401 });
  }
  const topic = (req.headers.get('x-shopify-topic') ?? '').toLowerCase();
  const shop = (req.headers.get('x-shopify-shop-domain') ?? '').toLowerCase();
  const webhookId = req.headers.get('x-shopify-webhook-id') ?? '';
  const db = adminDb();
  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(raw);
  } catch {
    return ok();
  }

  try {
    const { data: ch } = await db.from('ec_channels').select('id, business_id, external_account_id, status').eq('kind', 'shopify').eq('external_account_id', shop).maybeSingle();

    // Privacy webhooks (sent even after the app is removed).
    if (topic === 'customers/redact') {
      const email = String((payload.customer as Record<string, unknown> | undefined)?.email ?? '');
      const orders = ((payload.orders_to_redact as (string | number)[] | undefined) ?? []).map(String);
      if (ch) {
        if (orders.length) {
          await db.from('ec_orders').update({ customer_name: 'Redacted', customer_email: '', customer_phone: '', shipping_address: null, notes: '' }).eq('channel_id', ch.id).in('external_id', orders);
        }
        if (email) await db.from('ec_orders').update({ customer_name: 'Redacted', customer_email: '', customer_phone: '', shipping_address: null }).eq('channel_id', ch.id).ilike('customer_email', email);
      }
      return ok();
    }
    if (topic === 'shop/redact') {
      // 48 hours after the store removed NexGain: its personal data goes; sales totals stay for the owner's accounts.
      if (ch) {
        await db.from('ec_orders').update({ customer_name: 'Redacted', customer_email: '', customer_phone: '', shipping_address: null }).eq('channel_id', ch.id);
        await db.from('ec_channel_secrets').delete().eq('channel_id', ch.id);
      }
      return ok();
    }
    if (topic === 'customers/data_request') {
      // NexGain holds the order details the owner already sees in NexGain; the owner answers the customer.
      if (ch) {
        await db.from('notifications').insert({
          business_id: ch.business_id,
          recipient_id: (await db.from('businesses').select('owner_id').eq('id', ch.business_id).single()).data?.owner_id,
          audience: 'owner',
          type: 'ec_data_request',
          title: 'Customer data request',
          summary: 'A Shopify customer asked for their data',
          body: 'A customer asked Shopify for the data stores hold about them. Their orders are in NexGain › Orders: send them what they asked for.',
        });
      }
      return ok();
    }

    if (!ch) return ok(); // a store that isn't connected any more

    // Each delivery once.
    if (webhookId) {
      const { error } = await db.from('ec_webhook_events').insert({ id: `shopify:${webhookId}`, business_id: ch.business_id, topic });
      if (error && /duplicate|unique/i.test(error.message)) return ok();
    }

    if (topic === 'app/uninstalled') {
      await db.from('ec_channel_secrets').delete().eq('channel_id', ch.id);
      await db.from('ec_channels').update({ status: 'disconnected', external_account_id: null, last_error: 'NexGain was removed from the Shopify store.' }).eq('id', ch.id);
      return ok();
    }

    if (topic.startsWith('orders/')) {
      const { error } = await db.rpc('ec_import_order', { p_channel: ch.id, p: orderFromRest(payload) });
      if (error) throw error;
      return ok();
    }

    if (topic === 'refunds/create') {
      // The refund payload has the order id: fetch the whole order so totals and restocks are right.
      const orderId = String(payload.order_id ?? '');
      if (orderId && ch.status === 'connected') {
        const token = await accessToken(db, ch.id, ch.external_account_id);
        const data = await gql<{ order: Record<string, unknown> | null }>(ch.external_account_id, token, `query ($id: ID!) { order(id: $id) { ${ORDER_FIELDS} } }`, {
          id: `gid://shopify/Order/${orderId}`,
        });
        if (data.order) {
          const { error } = await db.rpc('ec_import_order', { p_channel: ch.id, p: { ...orderFromGraphql(data.order), updated_at: null } });
          if (error) throw error;
        }
      }
      return ok();
    }

    if (topic === 'products/update') {
      // Picked up by the next sync (every 30 minutes); nothing to do now.
      return ok();
    }
    return ok();
  } catch (e) {
    console.error('ec-shopify-webhook', topic, e instanceof Error ? e.message : e);
    // Let the next delivery try again (Shopify retries), and allow it past the once-only check.
    if (webhookId) await db.from('ec_webhook_events').delete().eq('id', `shopify:${webhookId}`);
    return new Response('error', { status: 500 });
  }
});
