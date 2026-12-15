// Supabase Edge Function: reads a fuel docket photo with Claude (Anthropic's AI)
// for NexGain Delivery & Logistics.
//
// POST { path }   (a photo already uploaded to the private "delivery" bucket,
//                  <business id>/<employee id or "owner">/receipt/...)
//   -> 200 { status: "ready", reading: { station, date, time, litres, amount, fuelType, odometer } }
//   -> 200 { status: "failed", message }   not a fuel docket, or unreadable (they type it in)
//   -> 4xx/5xx { error, message }
//
// Nothing is saved here: the driver (or owner) checks what was read and saves
// the fill-up themselves. Only the owner of the business, or the driver whose
// folder the photo is in, can have it read.
//
// Secret: ANTHROPIC_API_KEY (the same one read-receipt uses).
// Setup: deploy as "delivery-fuel-receipt" with "Verify JWT" ON (the default).
import Anthropic from 'npm:@anthropic-ai/sdk@1';

import { adminDb, CORS, reply, toBase64 } from '../_shared/connections.ts';

const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: 'null' }] });

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['is_fuel_receipt', 'station', 'date', 'time', 'litres', 'amount', 'fuel_type', 'odometer'],
  properties: {
    is_fuel_receipt: { type: 'boolean', description: 'false if this is not a fuel receipt / docket' },
    station: nullable({ type: 'string', description: 'Service station name and suburb as printed, e.g. "Shell Eagle Farm"' }),
    date: nullable({ type: 'string', format: 'date', description: 'Purchase date, YYYY-MM-DD (Australian receipts are day first)' }),
    time: nullable({ type: 'string', description: 'Purchase time, 24-hour HH:MM' }),
    litres: nullable({ type: 'number', description: 'Litres of fuel bought' }),
    amount: nullable({ type: 'number', description: 'Total paid for everything on the receipt, dollars including GST' }),
    fuel_type: nullable({ type: 'string', description: 'e.g. Diesel, Unleaded 91, Premium 98, E10, AdBlue' }),
    odometer: nullable({ type: 'number', description: 'Odometer km, only if printed or written on it' }),
  },
} as const;

const SYSTEM = 'You read Australian fuel receipts for a delivery business. Return exactly what is printed. Use null for anything not shown; never guess.';

type Reading = { is_fuel_receipt: boolean; station: string | null; date: string | null; time: string | null; litres: number | null; amount: number | null; fuel_type: string | null; odometer: number | null };

const num = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= max ? Math.round(v * 100) / 100 : null);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed.' });
  const body = await req.json().catch(() => ({}));
  const path = typeof body.path === 'string' ? body.path : '';
  const [businessId, who] = path.split('/');
  if (!businessId || !who || path.includes('..')) return reply(400, { error: 'bad_request', message: 'Which photo?' });

  const db = adminDb();
  const jwt = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  const { data: auth } = jwt ? await db.auth.getUser(jwt) : { data: { user: null } };
  if (!auth.user) return reply(401, { error: 'unauthorised', message: 'Please log in again.' });
  const { data: business } = await db.from('businesses').select('id, owner_id').eq('id', businessId).maybeSingle<{ id: string; owner_id: string }>();
  const { data: me } = await db.from('employees').select('id, business_id').eq('user_id', auth.user.id).maybeSingle<{ id: string; business_id: string }>();
  const allowed = business && (business.owner_id === auth.user.id || (me && me.business_id === businessId && me.id === who));
  if (!allowed) return reply(403, { error: 'forbidden', message: 'You can’t read that photo.' });

  const apiKey = Deno.env.get('ANTHROPIC_API_KEY')?.trim();
  if (!apiKey) {
    console.error('delivery-fuel-receipt: ANTHROPIC_API_KEY not set');
    return reply(200, { status: 'failed', message: 'Receipt reading isn’t set up yet. Type the details in yourself.' });
  }

  try {
    const { data: file, error } = await db.storage.from('delivery').download(path);
    if (error || !file) throw error ?? new Error('Photo missing.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length > 15 * 1024 * 1024) return reply(200, { status: 'failed', message: 'That photo is too big. Try again.' });
    const client = new Anthropic({ apiKey });
    const response = await client.beta.messages.create({
      model: 'claude-opus-5-5',
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      system: SYSTEM,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: file.type === 'image/png' ? 'image/png' : 'image/jpeg', data: toBase64(bytes) } },
            { type: 'text', text: 'Read this fuel receipt.' },
          ],
        },
      ],
    });
    if (response.stop_reason === 'refusal' || response.stop_reason === 'max_tokens') return reply(200, { status: 'failed', message: 'Couldn’t read this receipt. Type the details in yourself.' });
    const text = response.content.find((b) => b.type === 'text');
    const r = JSON.parse(text && text.type === 'text' ? text.text : '{}') as Reading;
    if (!r.is_fuel_receipt) return reply(200, { status: 'failed', message: 'This doesn’t look like a fuel receipt. Try another photo, or type it in.' });
    return reply(200, {
      status: 'ready',
      reading: {
        station: r.station?.trim().slice(0, 120) || null,
        date: r.date && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : null,
        time: r.time && /^\d{1,2}:\d{2}$/.test(r.time) ? r.time.padStart(5, '0') : null,
        litres: num(r.litres, 2000),
        amount: num(r.amount, 100000),
        fuelType: r.fuel_type?.trim().slice(0, 30) || null,
        odometer: num(r.odometer, 5_000_000),
      },
    });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return reply(200, { status: 'failed', message: 'Lots of receipts are being read right now. Try again in a minute, or type it in.' });
    console.error('delivery-fuel-receipt:', e instanceof Error ? e.message : e);
    return reply(200, { status: 'failed', message: 'Couldn’t read this receipt. Type the details in yourself.' });
  }
});
