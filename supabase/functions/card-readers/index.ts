// Supabase Edge Function: NexGain "Card readers & tills" (owner, signed in).
//
// POST { action: 'status' }                         each provider: live / test / waiting
// POST { action: 'connect', provider, name, fields } pair / save a reader (secrets encrypted)
// POST { action: 'test', readerId }                  Test connection
// POST { action: 'rename', readerId, name }
// POST { action: 'disconnect', readerId }            secrets deleted, reader kept as disconnected
// POST { action: 'fpos', name, cardReaderId }        FPOS till (and which reader it uses)
// POST { action: 'request', name }                   "My reader isn't listed"
//
// Secrets: see _shared/readers/*.ts (LINKLY_*, WINDCAVE_*, SMARTPAY_*, TYRO_*).
// Setup: deploy as "card-readers" (Verify JWT on).
import { adminDb, CORS, ownerBusinessId, reply } from '../_shared/connections.ts';
import { connectReader, isProvider, PROVIDER_NAME, providerState, saveSecret, testReader } from '../_shared/readers/providers.ts';
import { ReaderError, type Reader } from '../_shared/readers/types.ts';

const READER_SYSTEMS = ['retail', 'hospitality', 'bookings', 'leisure', 'ecommerce'];
const text = (v: unknown, max = 100) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed.' });
  const db = adminDb();
  try {
    const businessId = await ownerBusinessId(req, db);
    if (!businessId) return reply(403, { error: 'Only the business owner can do this.' });
    const { data: biz } = await db.from('businesses').select('name, system_type').eq('id', businessId).single();
    if (!READER_SYSTEMS.includes(biz?.system_type)) return reply(403, { error: 'Card readers aren’t part of this kind of business.' });
    const body = await req.json().catch(() => ({}));

    const reader = async (): Promise<Reader | null> => {
      const { data } = await db.from('card_readers').select('*').eq('id', body.readerId).eq('business_id', businessId).maybeSingle();
      return data as Reader | null;
    };

    if (body.action === 'status') {
      const states = Object.fromEntries(([...Object.keys(PROVIDER_NAME), 'fpos'] as (keyof typeof PROVIDER_NAME | 'fpos')[]).map((p) => [p, providerState(p)]));
      return reply(200, { states });
    }

    if (body.action === 'connect') {
      if (!isProvider(body.provider)) return reply(400, { error: 'Choose a reader.' });
      const name = text(body.name, 60);
      if (!name) return reply(400, { error: 'Give the reader a name, e.g. “Front counter”.' });
      const c = await connectReader(db, businessId, body.provider, name, (body.fields ?? {}) as Record<string, unknown>, biz?.name ?? '');
      const { data: row, error } = await db
        .from('card_readers')
        .insert({ business_id: businessId, provider: body.provider, name, status: c.status, terminal_id: c.terminalId, details: c.details, last_tested_at: c.status === 'connected' ? new Date().toISOString() : null })
        .select('*')
        .single();
      if (error) return reply(400, { error: /card_readers_name/.test(error.message) ? `You already have a reader called “${name}”.` : error.message });
      await saveSecret(db, row, c.secret);
      return reply(200, { reader: row, message: c.message });
    }

    if (body.action === 'fpos') {
      const name = text(body.name, 60) || 'FPOS till';
      const cardReaderId = text(body.cardReaderId, 40) || null;
      const { data: row, error } = await db
        .from('card_readers')
        .insert({ business_id: businessId, provider: 'fpos', name, status: 'connected', details: { card_reader_id: cardReaderId, card_provider: text(body.cardProvider, 30) } })
        .select('*')
        .single();
      if (error) return reply(400, { error: /card_readers_name/.test(error.message) ? `You already have a till called “${name}”.` : error.message });
      return reply(200, { reader: row });
    }

    if (body.action === 'test') {
      const r = await reader();
      if (!r) return reply(404, { error: 'That reader wasn’t found.' });
      try {
        const message = await testReader(db, r);
        await db.from('card_readers').update({ status: 'connected', last_tested_at: new Date().toISOString(), last_error: '', updated_at: new Date().toISOString() }).eq('id', r.id);
        return reply(200, { ok: true, message });
      } catch (e) {
        const waiting = e instanceof ReaderError && e.code === 'waiting_approval';
        const message = e instanceof Error ? e.message : 'The test didn’t work.';
        await db.from('card_readers').update({ status: waiting ? 'waiting_approval' : 'error', last_tested_at: new Date().toISOString(), last_error: message.slice(0, 500), updated_at: new Date().toISOString() }).eq('id', r.id);
        return reply(200, { ok: false, waiting, message });
      }
    }

    if (body.action === 'rename') {
      const name = text(body.name, 60);
      if (!name) return reply(400, { error: 'Enter a name.' });
      const { error } = await db.from('card_readers').update({ name, updated_at: new Date().toISOString() }).eq('id', body.readerId).eq('business_id', businessId);
      return error ? reply(400, { error: /card_readers_name/.test(error.message) ? `You already have one called “${name}”.` : error.message }) : reply(200, { ok: true });
    }

    if (body.action === 'disconnect') {
      const r = await reader();
      if (!r) return reply(404, { error: 'That reader wasn’t found.' });
      await db.from('card_reader_secrets').delete().eq('reader_id', r.id);
      await db.from('card_readers').update({ status: 'disconnected', updated_at: new Date().toISOString() }).eq('id', r.id);
      return reply(200, { ok: true });
    }

    if (body.action === 'request') {
      const name = text(body.name, 100);
      if (!name) return reply(400, { error: 'Type the name of your card reader or till.' });
      await db.from('card_reader_requests').insert({ business_id: businessId, provider_name: name, system_type: biz?.system_type ?? '' });
      return reply(200, { ok: true });
    }

    return reply(400, { error: 'Unknown action.' });
  } catch (e) {
    if (e instanceof ReaderError) return reply(e.code === 'waiting_approval' ? 409 : 400, { error: e.message, code: e.code });
    console.error('card-readers', e instanceof Error ? e.message : e);
    return reply(500, { error: 'Something went wrong. Please try again.' });
  }
});
