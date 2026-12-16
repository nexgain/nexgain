// NexGain E-commerce: Meta ads, READ-ONLY (permission ads_read). NexGain never
// creates, edits, pauses or changes ads or budgets. Built only from Meta's
// official docs (developers.facebook.com), Graph API v27.0:
//   * Facebook Login for Business: https://www.facebook.com/v27.0/dialog/oauth
//       ?client_id&redirect_uri&state&config_id (config_id replaces scope)
//   * Code -> token: GET https://graph.facebook.com/v27.0/oauth/access_token
//       ?client_id&redirect_uri&client_secret&code
//   * Long-lived token (about 60 days): GET .../oauth/access_token
//       ?grant_type=fb_exchange_token&client_id&client_secret&fb_exchange_token
//   * Ad accounts: the User node's /adaccounts edge (fields id, name, currency,
//     account_status, timezone_name from the Ad Account reference)
//   * GET /act_{id}/campaigns, /act_{id}/adsets, /act_{id}/ads (effective_status filter)
//   * GET /act_{id}/insights?level=ad&time_increment=1&time_range={since,until}
//       fields: ad_id, ad_name, adset_id, adset_name, campaign_id, campaign_name,
//       spend, impressions, reach, clicks, actions, action_values
//     Purchases = action_type omni_purchase (Meta's grouped purchases), else
//     offsite_conversion.fb_pixel_purchase + onsite_conversion.purchase.
//     CTR, cost per click and ROAS are worked out by NexGain from these.
//   * Data deletion callback: signed_request (base64url payload, HMAC-SHA256
//     with the app secret); reply { url, confirmation_code }.
// Secrets: META_APP_ID, META_APP_SECRET, META_LOGIN_CONFIG_ID.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import { decrypt, encrypt, env } from '../connections.ts';

export const META_VERSION = 'v27.0';
const GRAPH = `https://graph.facebook.com/${META_VERSION}`;

type Json = Record<string, unknown>;
const s = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));
const n = (v: unknown) => (v == null || v === '' ? 0 : Number(v) || 0);

export class MetaReconnect extends Error {}

export function loginUrl(redirectUri: string, state: string) {
  const u = new URL(`https://www.facebook.com/${META_VERSION}/dialog/oauth`);
  u.search = new URLSearchParams({ client_id: env('META_APP_ID'), redirect_uri: redirectUri, state, config_id: env('META_LOGIN_CONFIG_ID'), response_type: 'code' }).toString();
  return u.toString();
}

async function get(url: string) {
  const res = await fetch(url);
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) {
    const e = body.error ?? {};
    // 190 = invalid / expired token: the owner connects again.
    if (e.code === 190 || res.status === 401) throw new MetaReconnect('Meta needs connecting again.');
    throw new Error(`Meta: ${e.message ?? res.status}`.slice(0, 300));
  }
  return body as Json;
}

/** Code -> short-lived token -> long-lived token (about 60 days). */
export async function exchangeCode(code: string, redirectUri: string) {
  const short = await get(
    `${GRAPH}/oauth/access_token?${new URLSearchParams({ client_id: env('META_APP_ID'), redirect_uri: redirectUri, client_secret: env('META_APP_SECRET'), code })}`,
  );
  const long = await get(
    `${GRAPH}/oauth/access_token?${new URLSearchParams({ grant_type: 'fb_exchange_token', client_id: env('META_APP_ID'), client_secret: env('META_APP_SECRET'), fb_exchange_token: s(short.access_token) })}`,
  );
  return { token: s(long.access_token || short.access_token), expiresIn: n(long.expires_in) || n(short.expires_in) };
}

export async function saveToken(db: SupabaseClient, businessId: string, token: string, expiresIn: number) {
  const expires = expiresIn ? new Date(Date.now() + expiresIn * 1000).toISOString() : null;
  await db.from('ec_ad_secrets').upsert({ business_id: businessId, provider: 'meta', access_token: await encrypt(token), expires_at: expires, updated_at: new Date().toISOString() });
  return expires;
}

export async function tokenFor(db: SupabaseClient, businessId: string) {
  const { data } = await db.from('ec_ad_secrets').select('access_token, expires_at').eq('business_id', businessId).eq('provider', 'meta').maybeSingle();
  if (!data) throw new MetaReconnect('Meta isn’t connected.');
  if (data.expires_at && new Date(data.expires_at).getTime() < Date.now()) throw new MetaReconnect('Meta needs connecting again (the login lasts about 60 days).');
  return decrypt(data.access_token);
}

/** Every page of a Graph API list (follows paging.next). */
async function all(url: string, max = 2000) {
  const out: Json[] = [];
  let next: string | null = url;
  while (next && out.length < max) {
    const page = await get(next);
    out.push(...((page.data ?? []) as Json[]));
    next = s((page.paging as Json | undefined)?.next) || null;
  }
  return out;
}

export async function me(token: string) {
  return get(`${GRAPH}/me?fields=id,name&access_token=${encodeURIComponent(token)}`);
}

export async function adAccounts(token: string) {
  return all(`${GRAPH}/me/adaccounts?fields=id,name,currency,account_status,timezone_name&access_token=${encodeURIComponent(token)}`);
}

const STATUSES = ['ACTIVE', 'PAUSED', 'PENDING_REVIEW', 'DISAPPROVED', 'PREAPPROVED', 'PENDING_BILLING_INFO', 'CAMPAIGN_PAUSED', 'ADSET_PAUSED', 'IN_PROCESS', 'WITH_ISSUES'];

export async function campaigns(token: string, act: string) {
  return all(`${GRAPH}/${act}/campaigns?fields=id,name,status,effective_status,objective&effective_status=${encodeURIComponent(JSON.stringify(STATUSES))}&access_token=${encodeURIComponent(token)}`);
}

export async function adSets(token: string, act: string) {
  return all(`${GRAPH}/${act}/adsets?fields=id,name,status,effective_status,campaign_id&effective_status=${encodeURIComponent(JSON.stringify(STATUSES))}&access_token=${encodeURIComponent(token)}`);
}

/** Ads with their creative's thumbnail and text (AdCreative fields thumbnail_url, title, body); without the creative if that isn't allowed. */
export async function ads(token: string, act: string) {
  const base = `${GRAPH}/${act}/ads?effective_status=${encodeURIComponent(JSON.stringify(STATUSES))}&access_token=${encodeURIComponent(token)}`;
  try {
    return await all(`${base}&fields=id,name,effective_status,adset_id,campaign_id,creative{thumbnail_url,title,body}`);
  } catch (e) {
    if (e instanceof MetaReconnect) throw e;
    return all(`${base}&fields=id,name,effective_status,adset_id,campaign_id`);
  }
}

/** Purchases from an insights row's actions / action_values (see the header). */
export function purchasesFrom(list: unknown) {
  const rows = ((list ?? []) as Json[]).map((a) => ({ type: s(a.action_type), value: n(a.value) }));
  const omni = rows.find((r) => r.type === 'omni_purchase');
  if (omni) return omni.value;
  return rows.filter((r) => r.type === 'offsite_conversion.fb_pixel_purchase' || r.type === 'onsite_conversion.purchase').reduce((t, r) => t + r.value, 0);
}

export type DailyRow = { ad: string; adName: string; adset: string; adsetName: string; campaign: string; campaignName: string; day: string; spend: number; impressions: number; reach: number; clicks: number; purchases: number; value: number };

export function dailyFrom(r: Json): DailyRow {
  return {
    ad: s(r.ad_id),
    adName: s(r.ad_name),
    adset: s(r.adset_id),
    adsetName: s(r.adset_name),
    campaign: s(r.campaign_id),
    campaignName: s(r.campaign_name),
    day: s(r.date_start),
    spend: n(r.spend),
    impressions: n(r.impressions),
    reach: n(r.reach),
    clicks: n(r.clicks),
    purchases: purchasesFrom(r.actions),
    value: purchasesFrom(r.action_values),
  };
}

/** Each ad's numbers per day between two dates (Meta keeps refreshing the last 28 days). */
export async function insights(token: string, act: string, since: string, until: string) {
  const fields = 'ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,spend,impressions,reach,clicks,actions,action_values';
  const rows = await all(
    `${GRAPH}/${act}/insights?level=ad&time_increment=1&time_range=${encodeURIComponent(JSON.stringify({ since, until }))}&fields=${fields}&limit=500&access_token=${encodeURIComponent(token)}`,
    20000,
  );
  return rows.map(dailyFrom);
}

/** Syncs one ad account: campaigns, ad sets, ads and the last `days` days of numbers. */
export async function syncAccount(db: SupabaseClient, businessId: string, account: { id: string; external_id: string; currency: string; name: string }, token: string, days: number) {
  const act = account.external_id;
  const [c, a, ad] = await Promise.all([campaigns(token, act), adSets(token, act), ads(token, act)]);
  const now = new Date().toISOString();
  if (c.length)
    await db.from('ec_ad_campaigns').upsert(
      c.map((x) => ({ business_id: businessId, account_id: account.id, external_id: s(x.id), name: s(x.name).slice(0, 300), status: s(x.status), effective_status: s(x.effective_status), objective: s(x.objective), updated_at: now })),
      { onConflict: 'account_id,external_id' },
    );
  if (a.length)
    await db.from('ec_ad_sets').upsert(
      a.map((x) => ({ business_id: businessId, account_id: account.id, external_id: s(x.id), campaign_external_id: s(x.campaign_id), name: s(x.name).slice(0, 300), status: s(x.status), effective_status: s(x.effective_status), updated_at: now })),
      { onConflict: 'account_id,external_id' },
    );
  if (ad.length)
    await db.from('ec_ads').upsert(
      ad.map((x) => {
        const cr = (x.creative ?? {}) as Json;
        return {
          business_id: businessId,
          account_id: account.id,
          external_id: s(x.id),
          campaign_external_id: s(x.campaign_id),
          adset_external_id: s(x.adset_id),
          name: s(x.name).slice(0, 300),
          effective_status: s(x.effective_status),
          thumbnail_url: s(cr.thumbnail_url).slice(0, 2000),
          title: s(cr.title).slice(0, 500),
          body: s(cr.body).slice(0, 5000),
          updated_at: now,
        };
      }),
      { onConflict: 'account_id,external_id' },
    );
  const until = new Date().toISOString().slice(0, 10);
  const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const rows = await insights(token, act, since, until);
  for (let i = 0; i < rows.length; i += 500) {
    await db.from('ec_ad_daily').upsert(
      rows.slice(i, i + 500).map((r) => ({
        business_id: businessId,
        account_id: account.id,
        ad_external_id: r.ad,
        campaign_external_id: r.campaign,
        adset_external_id: r.adset,
        day: r.day,
        spend: r.spend,
        impressions: r.impressions,
        reach: r.reach,
        clicks: r.clicks,
        purchases: r.purchases,
        purchase_value: r.value,
        currency: account.currency || 'AUD',
      })),
      { onConflict: 'account_id,ad_external_id,day' },
    );
  }
  await db.rpc('ec_ad_sync_done', { p_account: account.id });
  await db.from('ec_ad_accounts').update({ last_synced_at: now }).eq('id', account.id);
  return rows.length;
}

// ---------------------------------------------------------------------------
// Data deletion callback (signed_request)
// ---------------------------------------------------------------------------

const b64urlBytes = (t: string) => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(t.length / 4) * 4, '=')), (c) => c.charCodeAt(0));

/** Checks a signed_request with the app secret; returns its payload, or null. */
export async function parseSignedRequest(signed: string, secret: string): Promise<Json | null> {
  const [sig, payload] = signed.split('.', 2);
  if (!sig || !payload) return null;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('HMAC', key, b64urlBytes(sig), new TextEncoder().encode(payload));
  if (!ok) return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(b64urlBytes(payload)));
    return data?.algorithm && String(data.algorithm).toUpperCase() !== 'HMAC-SHA256' ? null : data;
  } catch {
    return null;
  }
}
