// Supabase Edge Function: Square tells NexGain about new and changed sales
// as they happen (a Square webhook subscription).
//
// Events: payment.created, payment.updated (fees arrive in an update),
//         order.created, order.updated, refund.created, refund.updated.
// Each one is checked against Square's signature: header
// x-square-hmacsha256-signature = base64(HMAC-SHA256(signature key,
// notification URL + raw body)). The business is found from the event's
// merchant_id (the Square connection's external_id): every business connected
// to that merchant gets the sale, each in its own tables. Each event is handled
// once (pos_webhook_events), and saving a sale twice only updates it.
//
// Setup: deploy as "square-webhook" with "Verify JWT" OFF (Square isn't signed
// in; the signature check replaces it). Secrets:
//   SQUARE_WEBHOOK_SIGNATURE_KEY  from Square Developer > your app > Webhooks
//   SQUARE_WEBHOOK_URL            optional: the exact notification URL entered in
//                                 Square (default: <SUPABASE_URL>/functions/v1/square-webhook)
import { adminDb, env, ReconnectNeeded } from '../_shared/connections.ts';
import { markEvent, seenEvent } from '../_shared/sales/import.ts';
import { importOrder, importPayments, SquareClient, type SquarePayment } from '../_shared/sales/square.ts';

type SquareEvent = {
  merchant_id?: string;
  type?: string;
  event_id?: string;
  data?: { type?: string; id?: string; object?: Record<string, unknown> };
};

/** Business types that take sales from Square (all five systems). */
const SUPPORTED_TYPES = ['service', 'bookings', 'retail', 'hospitality', 'leisure', 'ecommerce'];

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function validSignature(raw: string, header: string | null, key: string, url: string) {
  if (!header) return false;
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(url + raw)));
  let bin = '';
  for (const b of sig) bin += String.fromCharCode(b);
  return sameText(btoa(bin), header.trim());
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const key = Deno.env.get('SQUARE_WEBHOOK_SIGNATURE_KEY');
  if (!key) {
    console.error('square-webhook: SQUARE_WEBHOOK_SIGNATURE_KEY is not set');
    return json(500, { error: 'not_set_up' });
  }
  const url = Deno.env.get('SQUARE_WEBHOOK_URL')?.trim() || `${env('SUPABASE_URL')}/functions/v1/square-webhook`;
  const raw = await req.text();
  if (!(await validSignature(raw, req.headers.get('x-square-hmacsha256-signature'), key, url))) {
    return json(401, { error: 'bad_signature' });
  }

  let event: SquareEvent;
  try {
    event = JSON.parse(raw);
  } catch {
    return json(400, { error: 'bad_json' });
  }
  const db = adminDb();
  const eventId = event.event_id ?? '';
  if (eventId && (await seenEvent(db, 'square', eventId))) return json(200, { received: true, duplicate: true });

  // Which businesses: every NexGain business connected to this Square merchant.
  // One Square account can be connected to several businesses (e.g. a café and
  // a shop run by the same owner, or a test business): the sale goes into each
  // one of a supported type, each in its own tables. (Square locations aren't
  // tied to NexGain businesses, so there's nothing to choose between them by.)
  const merchant = event.merchant_id ?? '';
  const { data: conns, error: connError } = await db.from('connected_accounts').select('business_id').eq('provider', 'square').eq('external_id', merchant);
  if (connError) {
    console.error('square-webhook: finding the connected businesses failed:', connError.message);
    return json(500, { error: 'failed' });
  }
  const businessIds = [...new Set((conns ?? []).map((c) => c.business_id as string))];
  if (!businessIds.length) {
    console.warn(`square-webhook: ignored ${event.type} ${eventId}: merchant ${merchant || '(none)'} isn't connected to any business`);
    return json(200, { received: true, ignored: 'not_connected' });
  }
  const { data: bizRows } = await db.from('businesses').select('id, system_type').in('id', businessIds);
  const supported = (bizRows ?? []).filter((b) => SUPPORTED_TYPES.includes(b.system_type)).map((b) => b.id as string);
  for (const id of businessIds.filter((id) => !supported.includes(id))) {
    console.warn(`square-webhook: ignored ${event.type} ${eventId} for business ${id}: its type doesn't take sales`);
  }
  if (!supported.length) return json(200, { received: true, ignored: 'type' });

  const type = event.type ?? '';
  const obj = event.data?.object ?? {};
  let failed = 0;
  let imported = 0;
  for (const businessId of supported) {
    try {
      const sq = await SquareClient.forBusiness(db, businessId);
      if (!sq) {
        console.warn(`square-webhook: ignored ${type} ${eventId} for business ${businessId}: no Square connection`);
        continue;
      }
      if (type.startsWith('payment.')) {
        const payment = (obj.payment as SquarePayment | undefined) ?? (event.data?.id ? await sq.payment(event.data.id) : null);
        if (payment) await importPayments(db, businessId, sq, [payment]);
      } else if (type.startsWith('refund.')) {
        const paymentId = (obj.refund as { payment_id?: string } | undefined)?.payment_id;
        const payment = paymentId ? await sq.payment(paymentId) : null;
        if (payment) await importPayments(db, businessId, sq, [payment]);
      } else if (type.startsWith('order.')) {
        const inner = (obj.order_created ?? obj.order_updated ?? obj.order_fulfillment_updated) as { order_id?: string } | undefined;
        const orderId = inner?.order_id ?? event.data?.id;
        if (orderId) await importOrder(db, businessId, sq, orderId);
      } else {
        console.warn(`square-webhook: ignored ${type} ${eventId}: not an event NexGain uses`);
      }
      imported++;
    } catch (e) {
      if (e instanceof ReconnectNeeded) {
        // Needs connecting again: Square retrying won't help.
        console.warn(`square-webhook: ignored ${type} ${eventId} for business ${businessId}: Square needs connecting again`);
      } else {
        failed++;
        console.error(`square-webhook: ${type} ${eventId} for business ${businessId}:`, e instanceof Error ? e.message : e);
      }
    }
  }

  // Square tries again later if any business failed (saving again is safe:
  // businesses that already have the sale just update it).
  if (failed) return json(500, { error: 'failed', businesses: supported.length, failed });
  if (eventId) await markEvent(db, 'square', eventId);
  return json(200, { received: true, businesses: imported });
});
