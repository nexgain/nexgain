// Supabase Edge Function: brings in sales from the owner's connected till /
// online shop ("Sync now", and the first import of the last 90 days).
//
// POST { source: "square" }   (signed in as the business owner)
//   -> { done, imported, lastSaleAt }
//   The first import can be big, so each call does about 45 seconds of work and
//   remembers where it got to; the app calls again until done is true. After
//   that, each call catches up on the last couple of days (new sales normally
//   arrive by themselves through the webhook).
//   -> 401 { error: "reconnect" } when the connection needs connecting again.
//
// Setup: deploy as "sales-sync" with "Verify JWT" ON (the default).
// Later platforms (Shopify, WooCommerce...) get their own case below.
import { adminDb, CORS, ownerBusinessId, ReconnectNeeded, reply } from '../_shared/connections.ts';
import { noteSync } from '../_shared/sales/import.ts';
import { importPayments, SquareClient } from '../_shared/sales/square.ts';

const BACKFILL_DAYS = 90;
const TIME_BUDGET_MS = 45_000;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed.' });
  const started = Date.now();
  const db = adminDb();
  let businessId: string | null = null;
  try {
    const body = await req.json().catch(() => ({}));
    if (body.source !== 'square') return reply(400, { error: 'source', message: 'That isn’t connected yet.' });
    businessId = await ownerBusinessId(req, db);
    if (!businessId) return reply(403, { error: 'owner_only', message: 'Only the business owner can sync sales.' });
    const { data: biz } = await db.from('businesses').select('system_type').eq('id', businessId).maybeSingle();
    if (!['hospitality', 'retail', 'bookings'].includes(biz?.system_type ?? '')) {
      return reply(400, { error: 'type', message: 'Sales syncing is for cafés, shops and booking businesses.' });
    }

    const sq = await SquareClient.forBusiness(db, businessId);
    if (!sq) return reply(404, { error: 'not_connected', message: 'Square isn’t connected.' });

    const { data: state } = await db.from('pos_sync_state').select('*').eq('business_id', businessId).eq('source', 'square').maybeSingle();
    const backfilling = !state?.backfill_done_at;
    // First import: from 90 days ago. After that: the last 2 days again (repeats are fine).
    const from: string = backfilling
      ? (state?.synced_from ?? new Date(Date.now() - BACKFILL_DAYS * 86_400_000).toISOString())
      : new Date(Date.now() - 2 * 86_400_000).toISOString();
    let cursor: string | null = backfilling ? (state?.sync_cursor ?? null) : null;
    let imported = 0;
    let done = false;

    while (Date.now() - started < TIME_BUDGET_MS) {
      const page = await sq.paymentsPage(from, cursor);
      imported += await importPayments(db, businessId, sq, page.payments);
      cursor = page.cursor;
      if (backfilling) await noteSync(db, businessId, 'square', { sync_cursor: cursor, synced_from: from });
      if (!cursor) {
        done = true;
        break;
      }
    }

    await noteSync(db, businessId, 'square', {
      last_synced_at: new Date().toISOString(),
      last_error: '',
      ...(backfilling && done ? { backfill_done_at: new Date().toISOString(), sync_cursor: null } : {}),
    });
    const { data: after } = await db.from('pos_sync_state').select('last_sale_at').eq('business_id', businessId).eq('source', 'square').maybeSingle();
    return reply(200, { done, imported, lastSaleAt: after?.last_sale_at ?? null });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error('sales-sync:', message);
    if (businessId) await noteSync(db, businessId, 'square', { last_error: message.slice(0, 300) }).catch(() => {});
    if (e instanceof ReconnectNeeded) {
      return reply(401, { error: 'reconnect', message: 'Square needs connecting again (to allow NexGain to read your sales). Tap Connect.' });
    }
    return reply(500, { error: 'server', message: 'Couldn’t get your sales from Square. Please try again.' });
  }
});
