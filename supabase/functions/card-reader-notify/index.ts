// Supabase Edge Function: card readers' results sent to NexGain (Linkly Cloud
// "postbacks"). Linkly sends each update with the Authorization header NexGain
// gave it for that payment (a password unique to the payment).
//
// POST ?payment=<id>  { SessionId, ResponseType: 'transaction' | 'display' | 'receipt' | ..., Response }
//
// Setup: deploy as "card-reader-notify" with "Verify JWT" OFF (Linkly calls it).
import { adminDb } from '../_shared/connections.ts';
import { sameText } from '../_shared/ecommerce/shopify.ts';
import { linklyOutcome } from '../_shared/readers/linkly.ts';
import { applyCheck, notifyAuth, type PaymentRow } from '../_shared/readers/payments.ts';
import { cleanText } from '../_shared/readers/types.ts';

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });
  const id = new URL(req.url).searchParams.get('payment') ?? '';
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response('bad request', { status: 400 });
  if (!sameText(req.headers.get('Authorization') ?? '', await notifyAuth(id))) return new Response('forbidden', { status: 403 });
  const db = adminDb();
  const body = await req.json().catch(() => ({}));
  const { data: p } = await db.from('card_payments').select('*').eq('id', id).maybeSingle();
  if (!p || p.provider !== 'linkly') return new Response('ok');
  const type = String(body.ResponseType ?? '').toLowerCase();
  const res = (body.Response ?? {}) as Record<string, unknown>;
  if (type === 'transaction') {
    await applyCheck(db, p as PaymentRow, linklyOutcome(res));
  } else if (type === 'display' && (p.status === 'pending' || p.status === 'unknown')) {
    const lines = Array.isArray(res.DisplayText) ? (res.DisplayText as unknown[]).map((l) => cleanText(l, 60)).filter(Boolean).join(' · ') : '';
    if (lines) await db.from('card_payments').update({ message: lines.slice(0, 300), checked_at: new Date().toISOString() }).eq('id', id);
  }
  return new Response('ok');
});
