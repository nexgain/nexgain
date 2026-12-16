// Supabase Edge Function: NexGain E-commerce Meta ads, VIEW-ONLY.
// NexGain never creates, edits, pauses or changes ads or budgets.
//
// POST (signed in as the owner) { action, ... }:
//   start    { redirect }            -> { url }  Facebook Login for Business
//   accounts                         -> { accounts }  the ad accounts this login can see
//   choose   { accountIds: [...] }   which accounts to track (then a first sync)
//   sync                             -> { rows }  pull-to-refresh
//   disconnect                       removes the token and the connection
// GET ?code&state                    Meta sends the owner back here after logging in
// POST { action: 'cron' } + x-cron-secret   every 3 hours: new numbers, losing-ad alerts
// POST signed_request (form)         Meta's data deletion callback -> { url, confirmation_code }
//
// Setup: deploy as "ec-meta" with "Verify JWT" OFF (Meta and the timer call it;
// owner actions check the login themselves). In the Meta app: Facebook Login
// for Business "Valid OAuth Redirect URIs" = https://<project>.supabase.co/functions/v1/ec-meta
// and "Data deletion callback URL" = the same address.
// Secrets: META_APP_ID, META_APP_SECRET, META_LOGIN_CONFIG_ID.
import { adminDb, CORS, env, isAppAddress, ownerBusinessId, randomCode, reply } from '../_shared/connections.ts';
import { adAccounts, exchangeCode, loginUrl, me, MetaReconnect, parseSignedRequest, saveToken, syncAccount, tokenFor } from '../_shared/ecommerce/meta.ts';
import { sameText } from '../_shared/ecommerce/shopify.ts';

const selfUrl = () => `${env('SUPABASE_URL')}/functions/v1/ec-meta`;
const ready = () => !!Deno.env.get('META_APP_ID') && !!Deno.env.get('META_APP_SECRET') && !!Deno.env.get('META_LOGIN_CONFIG_ID');

const page = (title: string, text: string) =>
  new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:system-ui;padding:32px"><h2>${title}</h2><p>${text}</p></body>`, {
    status: 400,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const db = adminDb();
  const url = new URL(req.url);

  // Meta sends the owner back here.
  if (req.method === 'GET' && url.searchParams.get('state')) {
    const { data: st } = await db.from('ec_oauth_states').select('*').eq('state', url.searchParams.get('state')!).eq('kind', 'meta').maybeSingle();
    if (!st || new Date(st.expires_at).getTime() < Date.now()) return page('Couldn’t connect', 'This link has expired. Please try again from NexGain.');
    await db.from('ec_oauth_states').delete().eq('state', st.state);
    const back = new URL(st.app_redirect);
    try {
      if (url.searchParams.get('error')) throw new Error('cancelled');
      const { token, expiresIn } = await exchangeCode(url.searchParams.get('code') ?? '', selfUrl());
      const expires = await saveToken(db, st.business_id, token, expiresIn);
      const who = await me(token);
      await db.from('ec_ad_connections').upsert({
        business_id: st.business_id,
        provider: 'meta',
        external_user_id: String(who.id ?? ''),
        external_user_name: String(who.name ?? '').slice(0, 200),
        status: 'connected',
        last_error: '',
        token_expires_at: expires,
        connected_at: new Date().toISOString(),
      });
      const accounts = await adAccounts(token);
      if (accounts.length) {
        await db.from('ec_ad_accounts').upsert(
          accounts.map((a) => ({
            business_id: st.business_id,
            provider: 'meta',
            external_id: String(a.id),
            name: String(a.name ?? '').slice(0, 200),
            currency: String(a.currency ?? 'AUD'),
            timezone: String(a.timezone_name ?? ''),
            account_status: Number(a.account_status ?? 0) || null,
          })),
          { onConflict: 'business_id,provider,external_id' },
        );
      }
      back.searchParams.set('ec_meta', 'connected');
    } catch (e) {
      console.error('ec-meta callback', e instanceof Error ? e.message : e);
      back.searchParams.set('ec_meta', 'failed');
    }
    return Response.redirect(back.toString(), 302);
  }

  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed.' });

  // Meta's data deletion callback (form-encoded signed_request).
  const type = req.headers.get('content-type') ?? '';
  if (type.includes('application/x-www-form-urlencoded')) {
    const form = await req.formData();
    const payload = await parseSignedRequest(String(form.get('signed_request') ?? ''), env('META_APP_SECRET'));
    if (!payload) return reply(400, { error: 'Invalid signed request.' });
    const userId = String(payload.user_id ?? '');
    const { data: rows } = await db.from('ec_ad_connections').select('business_id').eq('provider', 'meta').eq('external_user_id', userId);
    for (const r of rows ?? []) {
      await db.from('ec_ad_secrets').delete().eq('business_id', r.business_id).eq('provider', 'meta');
      await db.from('ec_ad_accounts').delete().eq('business_id', r.business_id).eq('provider', 'meta');
      await db.from('ec_ad_connections').delete().eq('business_id', r.business_id).eq('provider', 'meta');
    }
    const code = crypto.randomUUID();
    return Response.json({ url: `${selfUrl()}?deletion=${code}`, confirmation_code: code });
  }

  const body = await req.json().catch(() => ({}));

  // The timer.
  if (body.action === 'cron') {
    const secret = Deno.env.get('EC_CRON_SECRET') || Deno.env.get('REMINDERS_CRON_SECRET') || '';
    if (!secret || !sameText(req.headers.get('x-cron-secret') ?? '', secret)) return new Response('forbidden', { status: 403 });
    const deadline = Date.now() + 50_000;
    const { data: conns } = await db.from('ec_ad_connections').select('business_id').eq('provider', 'meta').eq('status', 'connected').order('last_synced_at', { ascending: true, nullsFirst: true }).limit(30);
    let done = 0;
    for (const c of conns ?? []) {
      if (Date.now() > deadline) break;
      try {
        const token = await tokenFor(db, c.business_id);
        const { data: accounts } = await db.from('ec_ad_accounts').select('id, external_id, currency, name').eq('business_id', c.business_id).eq('selected', true);
        for (const a of accounts ?? []) await syncAccount(db, c.business_id, a, token, 7);
        await db.from('ec_ad_connections').update({ last_synced_at: new Date().toISOString(), last_error: '' }).eq('business_id', c.business_id).eq('provider', 'meta');
        await lossAlerts(db, c.business_id);
        done++;
      } catch (e) {
        const reconnect = e instanceof MetaReconnect;
        await db.from('ec_ad_connections').update({ status: reconnect ? 'error' : 'connected', last_error: (e instanceof Error ? e.message : 'Sync problem').slice(0, 500) }).eq('business_id', c.business_id).eq('provider', 'meta');
      }
    }
    return Response.json({ synced: done });
  }

  // Owner actions.
  try {
    const businessId = await ownerBusinessId(req, db);
    if (!businessId) return reply(403, { error: 'Only the business owner can do this.' });

    if (body.action === 'status') return reply(200, { ready: ready() });

    if (body.action === 'start') {
      if (!ready()) return reply(503, { error: 'coming_soon', message: 'Meta isn’t set up yet (coming soon).' });
      if (!isAppAddress(body.redirect)) return reply(400, { error: 'Invalid return address.' });
      const state = randomCode();
      await db.from('ec_oauth_states').insert({ state, business_id: businessId, kind: 'meta', app_redirect: body.redirect });
      return reply(200, { url: loginUrl(selfUrl(), state) });
    }

    if (body.action === 'accounts') {
      const token = await tokenFor(db, businessId);
      const list = await adAccounts(token);
      await db.from('ec_ad_accounts').upsert(
        list.map((a) => ({ business_id: businessId, provider: 'meta', external_id: String(a.id), name: String(a.name ?? '').slice(0, 200), currency: String(a.currency ?? 'AUD'), timezone: String(a.timezone_name ?? ''), account_status: Number(a.account_status ?? 0) || null })),
        { onConflict: 'business_id,provider,external_id' },
      );
      return reply(200, { count: list.length });
    }

    if (body.action === 'choose' || body.action === 'sync') {
      if (body.action === 'choose') {
        const ids: string[] = Array.isArray(body.accountIds) ? body.accountIds.map(String) : [];
        await db.from('ec_ad_accounts').update({ selected: false }).eq('business_id', businessId).eq('provider', 'meta');
        if (ids.length) await db.from('ec_ad_accounts').update({ selected: true }).eq('business_id', businessId).in('id', ids);
      }
      const token = await tokenFor(db, businessId);
      const { data: accounts } = await db.from('ec_ad_accounts').select('id, external_id, currency, name, last_synced_at').eq('business_id', businessId).eq('selected', true);
      let rows = 0;
      for (const a of accounts ?? []) rows += await syncAccount(db, businessId, a, token, a.last_synced_at ? 30 : 90);
      await db.from('ec_ad_connections').update({ last_synced_at: new Date().toISOString(), last_error: '', status: 'connected' }).eq('business_id', businessId).eq('provider', 'meta');
      return reply(200, { rows });
    }

    if (body.action === 'disconnect') {
      await db.from('ec_ad_secrets').delete().eq('business_id', businessId).eq('provider', 'meta');
      await db.from('ec_ad_connections').update({ status: 'disconnected' }).eq('business_id', businessId).eq('provider', 'meta');
      return reply(200, { ok: true });
    }
    return reply(400, { error: 'Unknown action.' });
  } catch (e) {
    if (e instanceof MetaReconnect) return reply(409, { error: 'reconnect', message: e.message });
    console.error('ec-meta', e instanceof Error ? e.message : e);
    return reply(500, { error: 'failed', message: e instanceof Error ? e.message.slice(0, 200) : 'Something went wrong.' });
  }
});

/**
 * Advice only (NexGain never changes the ad): an ad that spent $50+ in the
 * last 7 days with a real loss is flagged once a week.
 */
async function lossAlerts(db: ReturnType<typeof adminDb>, businessId: string) {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  const { data: daily } = await db.from('ec_ad_daily').select('ad_external_id, spend, purchases').eq('business_id', businessId).gte('day', since);
  const byAd = new Map<string, { spend: number; purchases: number }>();
  for (const d of daily ?? []) {
    const x = byAd.get(d.ad_external_id) ?? { spend: 0, purchases: 0 };
    x.spend += Number(d.spend);
    x.purchases += Number(d.purchases);
    byAd.set(d.ad_external_id, x);
  }
  const { data: adsRows } = await db.from('ec_ads').select('id, external_id, name, product_id, alerted_at').eq('business_id', businessId);
  const { data: owner } = await db.from('businesses').select('owner_id').eq('id', businessId).single();
  for (const ad of adsRows ?? []) {
    const x = byAd.get(ad.external_id);
    if (!x || x.spend < 50) continue;
    if (ad.alerted_at && new Date(ad.alerted_at).getTime() > Date.now() - 7 * 86_400_000) continue;
    // Without a product link, a loss is spend with no purchases; with one, the app shows the real profit.
    if (x.purchases > 0) continue;
    await db.from('notifications').insert({
      business_id: businessId,
      recipient_id: owner?.owner_id,
      audience: 'owner',
      type: 'ec_ad_loss',
      title: 'Ad not selling',
      summary: `${ad.name} · $${x.spend.toFixed(2)} spent, no purchases (7 days)`,
      body: `"${ad.name}" spent $${x.spend.toFixed(2)} in the last 7 days with no purchases. Consider pausing or changing it in Meta Ads Manager (NexGain doesn't change your ads).`,
    });
    await db.from('ec_ads').update({ alerted_at: new Date().toISOString() }).eq('id', ad.id);
  }
}
