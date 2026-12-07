// Supabase Edge Function: Tyro's notifications (webhooks).
//
// Tyro sends { type, data: { id, uri, resource } } (ids only), signed with the
// key Tyro gave us for this address (header Tyro-Connect-Signature). Anything
// without a valid signature is refused. Each event is handled once (a repeat
// with the same type and id is ignored); details are always fetched from Tyro,
// never taken from the message.
//
//   PAY_REQUEST_SUCCESS / _FAILED / _VOIDED / _PROCESSING
//        -> a booking deposit NexGain asked for: confirm the booking (paid), or
//           free the time (voided). Paid for a booking that was cancelled
//           meanwhile = refunded. Pay requests NexGain didn't make are ignored.
//   PAY_TERMINAL_MERCHANT_ID_ENABLED / _DISABLED
//        -> whether NexGain is still authorised for the business's Tyro MID.
//   Anything else: ignored (200).
// EFTPOS machine sales have no webhook: sales-sync reads them from Tyro.
//
// Setup: deploy as "tyro-webhook" with "Verify JWT" OFF (Tyro isn't signed in).
// Give Tyro this address: https://<project>.supabase.co/functions/v1/tyro-webhook
// Secret: TYRO_WEBHOOK_SECRET (the signing key Tyro gives you for it).
import { adminDb, CORS, reply } from '../_shared/connections.ts';
import { settleTyroPayRequest } from '../_shared/booking-deposits.ts';
import { markEvent, seenEvent } from '../_shared/sales/import.ts';
import { getMerchant, getPayRequest, verifyTyroSignature, type TyroEvent } from '../_shared/tyro.ts';

const PAY_EVENTS = new Set(['PAY_REQUEST_SUCCESS', 'PAY_REQUEST_FAILED', 'PAY_REQUEST_VOIDED', 'PAY_REQUEST_PROCESSING']);
const MERCHANT_EVENTS = new Set(['PAY_TERMINAL_MERCHANT_ID_ENABLED', 'PAY_TERMINAL_MERCHANT_ID_DISABLED']);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'method' });
  const raw = await req.text();
  if (!(await verifyTyroSignature(raw, req.headers.get('Tyro-Connect-Signature'), Deno.env.get('TYRO_WEBHOOK_SECRET')))) {
    console.warn('tyro-webhook: bad or missing signature');
    return reply(401, { error: 'bad_signature' });
  }
  let event: TyroEvent;
  try {
    event = JSON.parse(raw);
  } catch {
    return reply(400, { error: 'bad_json' });
  }
  const id = event.data?.id ? String(event.data.id) : '';
  if (!event.type || !id) return reply(200, { received: true, ignored: true });

  const db = adminDb();
  const key = `${event.type}:${id}`.slice(0, 300);
  if (await seenEvent(db, 'tyro', key)) return reply(200, { received: true, duplicate: true });

  try {
    if (PAY_EVENTS.has(event.type)) {
      const pr = await getPayRequest(db, id);
      const result = await settleTyroPayRequest(db, pr);
      console.log('tyro-webhook pay request:', id, pr.status, result);
    } else if (MERCHANT_EVENTS.has(event.type)) {
      const merchant = await getMerchant(db, id).catch(() => null);
      if (merchant?.mid) {
        await db
          .from('tyro_connections')
          .update({ authorised: !!merchant.isAuthorised, checked_at: new Date().toISOString() })
          .eq('mid', merchant.mid);
      }
    } else {
      return reply(200, { received: true, ignored: true });
    }
    await markEvent(db, 'tyro', key);
    return reply(200, { received: true });
  } catch (e) {
    // Tyro tries again (3 times) after a 500.
    console.error('tyro-webhook:', event.type, id, e instanceof Error ? e.message : e);
    return reply(500, { error: 'failed' });
  }
});
