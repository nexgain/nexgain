// Supabase Edge Function: the backup sync for NexGain E-commerce channels,
// every 30 minutes (webhooks can be missed). For each connected Shopify store:
// products (matched by SKU / barcode), orders changed since the last sync,
// stock sent back to Shopify, and Shopify Payments payouts.
//
// POST {} with header x-cron-secret = the REMINDERS_CRON_SECRET secret (the
// timer password the reminders use; or EC_CRON_SECRET if set).
// Setup: deploy as "ec-channel-sync" with "Verify JWT" OFF (the timer calls it).
import { adminDb } from '../_shared/connections.ts';
import { sameText, ShopifyReconnect, syncShopifyChannel, type ChannelRow } from '../_shared/ecommerce/shopify.ts';

Deno.serve(async (req) => {
  const secret = Deno.env.get('EC_CRON_SECRET') || Deno.env.get('REMINDERS_CRON_SECRET') || '';
  if (!secret || !sameText(req.headers.get('x-cron-secret') ?? '', secret)) return new Response('forbidden', { status: 403 });
  const db = adminDb();
  const deadline = Date.now() + 50_000;
  const { data: channels } = await db
    .from('ec_channels')
    .select('id, business_id, kind, external_account_id, last_synced_at, settings')
    .eq('status', 'connected')
    .eq('kind', 'shopify')
    .order('last_synced_at', { ascending: true, nullsFirst: true })
    .limit(50);
  const done: string[] = [];
  for (const ch of channels ?? []) {
    if (Date.now() > deadline - 5_000) break;
    try {
      await syncShopifyChannel(db, ch as ChannelRow, Math.min(deadline, Date.now() + 20_000));
      done.push(ch.id);
    } catch (e) {
      const message = e instanceof ShopifyReconnect ? 'Shopify needs connecting again (More › Integrations).' : `Sync problem: ${e instanceof Error ? e.message : 'unknown'}`;
      console.error('ec-channel-sync', ch.id, message);
      await db.from('ec_channels').update({ status: e instanceof ShopifyReconnect ? 'error' : 'connected', last_error: message.slice(0, 500) }).eq('id', ch.id);
    }
  }
  return new Response(JSON.stringify({ synced: done.length }), { headers: { 'Content-Type': 'application/json' } });
});
