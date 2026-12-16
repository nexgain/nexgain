// Supabase Edge Function: Lightspeed Retail (X-Series) tells NexGain a sale
// changed (webhook type "sale.update": created, closed, voided, payment added...).
//
// https://x-series-api.lightspeedhq.com/docs/webhooks:
//   - POST, application/x-www-form-urlencoded; the form field "payload" is the sale
//     as JSON (Lightspeed's older API shape), so NexGain only reads its id from it
//     and fetches the sale fresh from the current API.
//   - Signed: header X-Signature: "signature=<...>,algorithm=HMAC-SHA256", the
//     HMAC of the request body with the app's client secret. The docs don't say
//     hex or base64, so both are accepted (compared in constant time).
//   - Must answer 2xx within 5 seconds: NexGain answers straight away and saves the
//     sale just after. Delivery isn't guaranteed, so lightspeed-poll catches up every
//     5 minutes anyway (and saving a sale twice only updates it).
// The address has ?c=<connection id> (set when connecting): which store it's for.
//
// Setup: deploy as "lightspeed-webhook" with "Verify JWT" OFF (Lightspeed isn't
// signed in; the signature check replaces it). Uses LIGHTSPEED_CLIENT_SECRET.
import { adminDb, ReconnectNeeded } from '../_shared/connections.ts';
import { importSales, LightspeedClient, validSignature } from '../_shared/sales/lightspeed.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const isUuid = (v: string | null): v is string => !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

async function handle(connectionId: string, saleId: string) {
  const db = adminDb();
  const client = await LightspeedClient.forConnection(db, connectionId);
  // Disconnected since: nothing to do.
  if (!client) return;
  const { data: biz } = await db.from('businesses').select('system_type').eq('id', client.businessId).maybeSingle();
  if (!['retail', 'leisure', 'ecommerce'].includes(biz?.system_type ?? '')) return;
  try {
    const sale = await client.sale(saleId);
    if (sale) await importSales(db, client, [sale]);
  } catch (e) {
    const message = e instanceof ReconnectNeeded ? 'reconnect: Lightspeed needs connecting again' : e instanceof Error ? e.message : String(e);
    console.error('lightspeed-webhook:', message);
    await db.from('pos_sync_state').upsert({ business_id: client.businessId, source: 'lightspeed', last_error: message.slice(0, 300) }, { onConflict: 'business_id,source' });
  }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const connectionId = new URL(req.url).searchParams.get('c');
  const raw = await req.text();
  const secret = Deno.env.get('LIGHTSPEED_CLIENT_SECRET');
  if (!secret) {
    console.error('lightspeed-webhook: LIGHTSPEED_CLIENT_SECRET is not set');
    // 5xx: Lightspeed tries again later (once the secret is added).
    return new Response('not set up', { status: 503 });
  }
  if (!(await validSignature(raw, req.headers.get('x-signature'), secret))) {
    // 4xx: Lightspeed doesn't retry these.
    return new Response('bad signature', { status: 401 });
  }
  if (!isUuid(connectionId)) return new Response('unknown connection', { status: 400 });

  let saleId = '';
  try {
    const payload = JSON.parse(new URLSearchParams(raw).get('payload') ?? '{}');
    saleId = typeof payload?.id === 'string' ? payload.id : '';
  } catch {
    // Not JSON: nothing to do.
  }
  if (!saleId) return new Response(null, { status: 204 });

  // Answer within Lightspeed's 5 seconds; save the sale just after.
  const work = handle(connectionId, saleId);
  if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(work);
  else await work;
  return new Response(null, { status: 204 });
});
