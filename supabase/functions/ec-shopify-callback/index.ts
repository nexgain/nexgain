// Supabase Edge Function: Shopify sends the owner back here after they approve
// NexGain (OAuth authorization code grant, shopify.dev).
//
// GET ?code&hmac&shop&state&timestamp
//   1. Checks the hmac (signed with the app's client secret), the shop address
//      and the one-time state (from ec-channel-connect, 15 minutes).
//   2. Swaps the code for tokens (expiring offline tokens) and saves them encrypted.
//   3. Marks the business's Shopify channel connected (one store = one
//      business), subscribes to webhooks, and starts the first import.
//   4. Sends the owner back to the app.
//
// Setup: deploy as "ec-shopify-callback" with "Verify JWT" OFF (Shopify calls it,
// not a signed-in user). Add this address to "Allowed redirection URL(s)" in the
// Shopify Dev Dashboard: https://<project>.supabase.co/functions/v1/ec-shopify-callback
import { adminDb, env } from '../_shared/connections.ts';
import { exchangeCode, isShopDomain, registerWebhooks, saveTokens, syncShopifyChannel, verifyOAuthHmac, type ChannelRow } from '../_shared/ecommerce/shopify.ts';

const page = (title: string, text: string, status = 400) =>
  new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<body style="font-family:system-ui;padding:32px;max-width:520px;margin:auto;color:#0f172a"><h2>${title}</h2><p>${text}</p><p>You can close this page and go back to NexGain.</p></body>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
  );

function back(appRedirect: string, result: string, message = '') {
  const url = new URL(appRedirect);
  url.searchParams.set('ec_connect', result);
  if (message) url.searchParams.set('message', message);
  return Response.redirect(url.toString(), 302);
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const params = url.searchParams;
  const db = adminDb();
  try {
    if (!(await verifyOAuthHmac(params, env('SHOPIFY_CLIENT_SECRET')))) return page('Couldn’t connect', 'This link wasn’t from Shopify.');
    const shop = params.get('shop') ?? '';
    if (!isShopDomain(shop)) return page('Couldn’t connect', 'That isn’t a Shopify store address.');
    const { data: st } = await db.from('ec_oauth_states').select('*').eq('state', params.get('state') ?? '').maybeSingle();
    if (!st || new Date(st.expires_at).getTime() < Date.now() || st.shop !== shop) return page('Couldn’t connect', 'This connection link has expired. Please try again from NexGain.');
    await db.from('ec_oauth_states').delete().eq('state', st.state);

    // One Shopify store, one NexGain business.
    const { data: taken } = await db.from('ec_channels').select('business_id').eq('kind', 'shopify').eq('external_account_id', shop).maybeSingle();
    if (taken && taken.business_id !== st.business_id) return back(st.app_redirect, 'taken', 'That Shopify store is already connected to another NexGain business.');

    const tokens = await exchangeCode(shop, params.get('code') ?? '');

    // The business's Shopify channel (added at sign-up), or a new one.
    let { data: ch } = await db.from('ec_channels').select('id').eq('business_id', st.business_id).eq('kind', 'shopify').order('created_at').limit(1).maybeSingle();
    if (!ch) {
      const ins = await db.from('ec_channels').insert({ business_id: st.business_id, kind: 'shopify', name: 'Shopify', sort: 1 }).select('id').single();
      if (ins.error) throw ins.error;
      ch = ins.data;
    }
    const up = await db
      .from('ec_channels')
      .update({ status: 'connected', external_account_id: shop, connected_at: new Date().toISOString(), last_error: '', updated_at: new Date().toISOString() })
      .eq('id', ch!.id);
    if (up.error) {
      if (/duplicate|unique/i.test(up.error.message)) return back(st.app_redirect, 'taken', 'That Shopify store is already connected to another NexGain business.');
      throw up.error;
    }
    await saveTokens(db, ch!.id, st.business_id, tokens);

    const hookErrors = await registerWebhooks(shop, tokens.access_token, `${env('SUPABASE_URL')}/functions/v1/ec-shopify-webhook`);
    if (hookErrors.length) {
      console.error('webhooks', hookErrors.join(' | '));
      await db.from('ec_channels').update({ last_error: `Some updates may be late: ${hookErrors[0]}`.slice(0, 500) }).eq('id', ch!.id);
    }

    // First import in the background (products, last 60 days of orders, payouts).
    const { data: row } = await db.from('ec_channels').select('id, business_id, external_account_id, last_synced_at, settings').eq('id', ch!.id).single();
    const work = syncShopifyChannel(db, row as ChannelRow, Date.now() + 100_000).catch((e) => console.error('first sync', e instanceof Error ? e.message : e));
    // deno-lint-ignore no-explicit-any
    (globalThis as any).EdgeRuntime?.waitUntil?.(work);

    return back(st.app_redirect, 'shopify');
  } catch (e) {
    console.error('ec-shopify-callback', e instanceof Error ? e.message : e);
    return page('Couldn’t connect', 'Something went wrong connecting your Shopify store. Please try again.', 500);
  }
});
