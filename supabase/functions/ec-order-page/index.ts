// Supabase Edge Function: the data behind NexGain E-commerce's branded order
// tracking and returns page. The page itself (docs/order/index.html) is a
// plain web page on GitHub Pages (like the booking and quote pages): it holds
// no data and no keys and asks this function, which only ever returns one
// order, and only to someone who knows its order number AND the email it was
// placed with.
//
// GET  ?s=<store link name>                         -> the store's name, colour, return window, policy
// GET  ?s=slug&o=<order number>&e=<email>           -> that order's status, tracking and items
// POST { action: 'return', s, o, e, reason, details, resolution, items: [{ id, quantity }] }
//      -> { number } (the return request number; the owner is notified)
//
// Setup: deploy as "ec-order-page" with "Verify JWT" OFF (customers aren't signed in).
import { adminDb, CORS } from '../_shared/connections.ts';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: { ...CORS, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' } });
  const db = adminDb();
  try {
    if (req.method === 'GET') {
      const url = new URL(req.url);
      const slug = clean(url.searchParams.get('s'), 41).toLowerCase();
      if (!/^[a-z0-9][a-z0-9-]{2,40}$/.test(slug)) return json(404, { error: 'not_found', message: 'This store link isn’t right.' });
      const number = clean(url.searchParams.get('o'), 60);
      const email = clean(url.searchParams.get('e'), 200);
      const { data, error } = await db.rpc('ec_page_order', { p_slug: slug, p_number: number, p_email: email });
      if (error) throw error;
      if (!data) return json(404, { error: 'not_found', message: 'This store link isn’t right.' });
      if (number && email && !data.order) return json(200, { ...data, notFound: true });
      return json(200, data);
    }
    if (req.method === 'POST') {
      const b = await req.json().catch(() => ({}));
      if (b.action !== 'return') return json(400, { error: 'Unknown request.' });
      const items = Array.isArray(b.items) ? b.items.slice(0, 50).map((x: { id?: unknown; quantity?: unknown }) => ({ id: String(x.id ?? ''), quantity: Math.max(0, Math.min(1000, Number(x.quantity) || 0)) })) : [];
      const { data, error } = await db.rpc('ec_page_request_return', {
        p_slug: clean(b.s, 41).toLowerCase(),
        p_number: clean(b.o, 60),
        p_email: clean(b.e, 200),
        p_reason: clean(b.reason, 30),
        p_details: clean(b.details, 2000),
        p_resolution: clean(b.resolution, 20),
        p_items: items,
      });
      if (error) return json(400, { error: 'refused', message: error.message.replace(/^.*?ERROR:\s*/i, '') });
      return json(200, { number: data });
    }
    return json(405, { error: 'Method not allowed.' });
  } catch (e) {
    console.error('ec-order-page', e instanceof Error ? e.message : e);
    return json(500, { error: 'failed', message: 'Something went wrong. Please try again.' });
  }
});
