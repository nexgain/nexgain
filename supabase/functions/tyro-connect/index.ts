// Supabase Edge Function: an owner links their Tyro account to NexGain
// (Australian businesses only). Tyro has no "log in with Tyro" button, so:
//   1. The owner authorises NexGain as a POS partner in Tyro's portal.
//   2. They enter their Tyro Merchant ID (MID): NexGain asks Tyro whether
//      it's authorised for that MID (Pay Terminal API).
//   3. They pair each EFTPOS machine: its Terminal ID (TID) and serial number
//      (both on the machine) must match what Tyro has for that MID.
//   4. Connected: EFTPOS sales come in (sales-sync), and booking deposits can
//      be taken with Tyro instead of Stripe (the owner's choice).
//
// POST (signed in as the owner) { action, ... }:
//   'status'                                   -> Status (below)
//   'connect'         { mid }                  -> Status | { error, message }
//   'add_terminal'    { tid, serial }          -> Status | { error, message }
//   'remove_terminal' { tid }                  -> Status
//   'settings'        { terminalSales?, onlinePayments?, locationId? } -> Status
//   'disconnect'                               -> Status
//
// Setup: deploy as "tyro-connect" with "Verify JWT" ON (the default).
// Secrets: TYRO_CLIENT_ID, TYRO_CLIENT_SECRET, TYRO_ENV (see _shared/tyro.ts).
import { adminDb, CORS, ownerBusinessId, reply } from '../_shared/connections.ts';
import { getMerchant, listTerminals, tyroLive, tyroReady, TyroError } from '../_shared/tyro.ts';

type Db = ReturnType<typeof adminDb>;

const ID = /^[A-Za-z0-9-]{1,30}$/;
const LOCATION = /^[A-Za-z0-9._-]{1,100}$/;
const clean = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, '').trim() : '');

/** Australian businesses only (no country = signed up before countries were asked: Australian). */
const isAustralian = (country: string | null | undefined) => !country || country.toUpperCase() === 'AU';

async function status(db: Db, businessId: string) {
  const [{ data: conn }, { data: terminals }] = await Promise.all([
    db.from('tyro_connections').select('mid, merchant_name, location_id, authorised, terminal_sales, online_payments, connected_at').eq('business_id', businessId).maybeSingle(),
    db.from('tyro_terminals').select('tid, name, serial_number, created_at').eq('business_id', businessId).order('created_at'),
  ]);
  return {
    configured: tyroReady(),
    live: tyroLive(),
    connection: conn
      ? {
          mid: conn.mid,
          merchantName: conn.merchant_name,
          locationId: conn.location_id,
          authorised: conn.authorised,
          terminalSales: conn.terminal_sales,
          onlinePayments: conn.online_payments,
          connectedAt: conn.connected_at,
        }
      : null,
    terminals: (terminals ?? []).map((t) => ({ tid: t.tid, name: t.name, serialEnd: String(t.serial_number ?? '').slice(-4) })),
  };
}

const fail = (error: string, message: string, code = 400) => reply(code, { error, message });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'method', message: 'Method not allowed.' });
  const db = adminDb();
  try {
    const businessId = await ownerBusinessId(req, db);
    if (!businessId) return fail('owner_only', 'Only the business owner can connect Tyro.', 403);
    const { data: biz } = await db.from('businesses').select('country, system_type').eq('id', businessId).maybeSingle();
    if (!isAustralian(biz?.country)) return fail('country', 'Tyro is only available for Australian businesses.');
    const body = await req.json().catch(() => ({}));
    const action = typeof body.action === 'string' ? body.action : 'status';

    if (action === 'status') return reply(200, await status(db, businessId));

    if (action === 'connect') {
      const mid = clean(body.mid);
      if (!ID.test(mid)) return fail('mid', 'Enter your Tyro Merchant ID (MID), as shown in your Tyro account.');
      if (!tyroReady()) return fail('tyro_not_set_up', 'Tyro isn’t switched on in NexGain yet. Please try again later.', 503);
      const { data: other } = await db.from('tyro_connections').select('business_id').eq('mid', mid).neq('business_id', businessId).maybeSingle();
      if (other) return fail('taken', 'That Merchant ID is already connected to another NexGain business.');
      let merchant;
      try {
        merchant = await getMerchant(db, mid);
      } catch (e) {
        if (e instanceof TyroError && (e.status === 404 || e.status === 403)) {
          return fail('not_authorised', 'Tyro hasn’t linked that Merchant ID to NexGain yet. Check the MID, and finish Step 1 (authorise NexGain in Tyro), then try again.');
        }
        throw e;
      }
      if (!merchant.isAuthorised) {
        return fail('not_authorised', 'NexGain isn’t authorised for that Merchant ID yet. Finish Step 1 (authorise NexGain in Tyro), then try again.');
      }
      const { error } = await db.from('tyro_connections').upsert(
        {
          business_id: businessId,
          mid,
          merchant_name: String(merchant.displayName ?? '').slice(0, 200),
          authorised: true,
          // Real estate: EFTPOS sales only if the owner turns them on.
          terminal_sales: biz?.system_type !== 'realestate',
          checked_at: new Date().toISOString(),
        },
        { onConflict: 'business_id' },
      );
      if (error) throw new Error(error.message);
      return reply(200, await status(db, businessId));
    }

    const { data: conn } = await db.from('tyro_connections').select('mid').eq('business_id', businessId).maybeSingle();
    if (action === 'disconnect') {
      // Terminals go too; sales already in NexGain stay.
      await db.from('tyro_terminals').delete().eq('business_id', businessId);
      await db.from('tyro_connections').delete().eq('business_id', businessId);
      return reply(200, await status(db, businessId));
    }
    if (!conn) return fail('not_connected', 'Connect your Tyro Merchant ID first.');

    if (action === 'add_terminal') {
      const tid = clean(body.tid);
      const serial = clean(body.serial).toUpperCase();
      if (!ID.test(tid)) return fail('tid', 'Enter the Terminal ID (TID) shown on your EFTPOS machine.');
      if (serial.length < 4) return fail('serial', 'Enter the last 4 characters of the serial number on the back or bottom of the machine.');
      if (!tyroReady()) return fail('tyro_not_set_up', 'Tyro isn’t switched on in NexGain yet. Please try again later.', 503);
      const terminals = await listTerminals(db, conn.mid as string);
      const found = terminals.find((t) => String(t.tid) === tid);
      if (!found) return fail('tid', `Tyro doesn’t have a machine with Terminal ID ${tid} on your Merchant ID. Check the TID on the machine’s screen or receipt.`);
      // Only someone with the machine knows its serial number (TIDs are printed on receipts).
      const real = String(found.serialNumber ?? '').toUpperCase().replace(/\s+/g, '');
      if (!real || !real.endsWith(serial)) return fail('serial', 'That serial number doesn’t match this machine. Check the label on the machine and try again.');
      const { error } = await db.from('tyro_terminals').upsert(
        { business_id: businessId, tid, name: String(found.terminalName ?? '').slice(0, 100), serial_number: real.slice(0, 100) },
        { onConflict: 'business_id,tid' },
      );
      if (error) throw new Error(error.message);
      return reply(200, await status(db, businessId));
    }

    if (action === 'remove_terminal') {
      await db.from('tyro_terminals').delete().eq('business_id', businessId).eq('tid', clean(body.tid));
      return reply(200, await status(db, businessId));
    }

    if (action === 'settings') {
      const changes: Record<string, unknown> = {};
      if (typeof body.terminalSales === 'boolean') changes.terminal_sales = body.terminalSales;
      if (typeof body.locationId === 'string') {
        const loc = body.locationId.trim();
        if (loc && !LOCATION.test(loc)) return fail('location', 'That Location ID doesn’t look right. Copy it exactly as Tyro gave it to you.');
        changes.location_id = loc;
        if (!loc) changes.online_payments = false;
      }
      if (typeof body.onlinePayments === 'boolean') {
        const loc = typeof changes.location_id === 'string' ? changes.location_id : ((await db.from('tyro_connections').select('location_id').eq('business_id', businessId).maybeSingle()).data?.location_id ?? '');
        if (body.onlinePayments && !loc) return fail('location', 'Enter your Tyro online payments Location ID first.');
        changes.online_payments = body.onlinePayments;
      }
      if (Object.keys(changes).length) {
        const { error } = await db.from('tyro_connections').update(changes).eq('business_id', businessId);
        if (error) throw new Error(error.message);
      }
      return reply(200, await status(db, businessId));
    }

    return fail('action', 'Unknown action.');
  } catch (e) {
    console.error('tyro-connect:', e instanceof Error ? e.message : e);
    if (e instanceof TyroError && e.code === 'not_set_up') return fail('tyro_not_set_up', 'Tyro isn’t switched on in NexGain yet. Please try again later.', 503);
    return fail('server', 'Couldn’t reach Tyro. Please try again.', 500);
  }
});
