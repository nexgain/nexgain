// Supabase Edge Function: the unsubscribe link in every reminder / offer email
// (Australian Spam Act: a working way to opt out, honoured straight away).
//
// The page people see is docs/unsubscribe/index.html (GitHub Pages); it asks this:
//   GET  ?t=<token>        -> { business, unsubscribed }  (who the emails are from)
//   POST { t: <token> }    -> { business, unsubscribed: true }
//   -> 404 { error: 'not_found' } for an unknown link.
// The client / customer is then never sent reminders or offers again, and the
// owner sees them as Unsubscribed.
//
// Setup: deploy as "unsubscribe" with "Verify JWT" OFF (people unsubscribing
// aren't signed in; the secret token in the link is the check).
import { adminDb } from '../_shared/connections.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const token =
      req.method === 'GET' ? new URL(req.url).searchParams.get('t') : ((await req.json().catch(() => ({}))) as { t?: unknown }).t;
    if (typeof token !== 'string' || !TOKEN.test(token)) return reply(404, { error: 'not_found', message: 'This unsubscribe link isn’t complete.' });
    const db = adminDb();
    const fn = req.method === 'GET' ? 'marketing_unsubscribe_info' : req.method === 'POST' ? 'marketing_unsubscribe' : null;
    if (!fn) return reply(405, { error: 'method' });
    const { data, error } = await db.rpc(fn, { p_token: token });
    if (error) throw new Error(error.message);
    if (!data) return reply(404, { error: 'not_found', message: 'This unsubscribe link isn’t valid any more.' });
    return reply(200, data);
  } catch (e) {
    console.error('unsubscribe:', e instanceof Error ? e.message : e);
    return reply(500, { error: 'server', message: 'Something went wrong. Please try again.' });
  }
});
