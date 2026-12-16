// Supabase Edge Function: every 5 minutes (pg_cron, see 20261229000000_lightspeed.sql),
// catches up every connected Lightspeed store: sales changed since last time
// (Lightspeed's change feed), so a missed webhook never loses a sale, and the
// first import (products, then the last 90 days of sales) carries on by itself
// if the owner closed the app part way.
//
// POST {} with header x-cron-secret = the REMINDERS_CRON_SECRET secret (the
// same timer password the reminders use; or LIGHTSPEED_CRON_SECRET if set).
// Setup: deploy as "lightspeed-poll" with "Verify JWT" OFF (the timer has no
// login; the password is checked below).
import { adminDb, ReconnectNeeded } from '../_shared/connections.ts';
import { LightspeedClient, runLightspeedSync } from '../_shared/sales/lightspeed.ts';

const TOTAL_BUDGET_MS = 50_000;

function sameText(a: string, b: string) {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const secret = Deno.env.get('LIGHTSPEED_CRON_SECRET') || Deno.env.get('REMINDERS_CRON_SECRET') || '';
  if (!secret || !sameText(req.headers.get('x-cron-secret') ?? '', secret)) return new Response('forbidden', { status: 403 });

  const started = Date.now();
  const db = adminDb();
  const { data: rows } = await db.from('connected_accounts').select('id, business_id').eq('provider', 'lightspeed');
  // Least recently synced first, so every store gets its turn.
  const { data: states } = await db.from('pos_sync_state').select('business_id, last_synced_at').eq('source', 'lightspeed');
  const last = new Map((states ?? []).map((s) => [s.business_id as string, (s.last_synced_at as string | null) ?? '']));
  const queue = (rows ?? []).sort((a, b) => (last.get(a.business_id) ?? '').localeCompare(last.get(b.business_id) ?? ''));

  let stores = 0;
  let imported = 0;
  for (const row of queue) {
    const left = TOTAL_BUDGET_MS - (Date.now() - started);
    if (left < 5000) break;
    const { data: biz } = await db.from('businesses').select('system_type').eq('id', row.business_id).maybeSingle();
    if (!['retail', 'leisure', 'ecommerce'].includes(biz?.system_type ?? '')) continue;
    const client = await LightspeedClient.forConnection(db, row.id as string);
    if (!client) continue;
    try {
      const r = await runLightspeedSync(db, client, Math.min(left - 2000, 20_000));
      imported += r.imported;
      stores++;
    } catch (e) {
      const message = e instanceof ReconnectNeeded ? 'reconnect: Lightspeed needs connecting again' : e instanceof Error ? e.message : String(e);
      console.error('lightspeed-poll:', row.business_id, message);
      await db.from('pos_sync_state').upsert({ business_id: row.business_id, source: 'lightspeed', last_error: message.slice(0, 300) }, { onConflict: 'business_id,source' });
    }
  }
  return new Response(JSON.stringify({ stores, imported }), { headers: { 'Content-Type': 'application/json' } });
});
