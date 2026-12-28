// Supabase Edge Function: NexGain till payments on a card reader.
//
// Signed in (the owner, or a team member of the business):
//   POST { action: 'start', orderId, readerId, amount }        send the amount to the reader
//   POST { action: 'refund', paymentId, amount }               refund (part of) an approved card payment, on its reader
//   POST { action: 'check', paymentId }                        ask the machine what happened (the till asks every 2 s)
//   POST { action: 'cancel', paymentId }                       cancel on the machine (where the provider allows)
//   POST { action: 'answer', paymentId, decisionId, answer }   answer the machine's question (Tyro)
// Timer (x-cron-secret = REMINDERS_CRON_SECRET):
//   POST { action: 'sweep' }                                   payments still waiting: ask the machines
//
// Setup: deploy as "card-reader-pay" with "Verify JWT" OFF (the timer calls it
// too; signed-in calls are checked here).
import { adminDb, CORS, reply } from '../_shared/connections.ts';
import { sameText } from '../_shared/ecommerce/shopify.ts';
import { applyCheck, notifyAuth, notifyUrl, type PaymentRow } from '../_shared/readers/payments.ts';
import { answerPrompt, cancelPayment, checkPayment, PROVIDER_NAME, startPayment } from '../_shared/readers/providers.ts';
import { ReaderError, type Reader } from '../_shared/readers/types.ts';

// deno-lint-ignore no-explicit-any
type Db = any;

async function callerBusiness(req: Request, db: Db): Promise<{ businessId: string; userId: string } | null> {
  const jwt = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  if (!jwt) return null;
  const { data: auth } = await db.auth.getUser(jwt);
  if (!auth?.user) return null;
  const { data: owned } = await db.from('businesses').select('id').eq('owner_id', auth.user.id).limit(1).maybeSingle();
  if (owned) return { businessId: owned.id, userId: auth.user.id };
  const { data: emp } = await db.from('employees').select('business_id, status').eq('user_id', auth.user.id).is('deleted_at', null).maybeSingle();
  if (emp && emp.status !== 'inactive') return { businessId: emp.business_id, userId: auth.user.id };
  return null;
}

async function check(db: Db, p: PaymentRow) {
  if (!p.reader_id) return null;
  const { data: r } = await db.from('card_readers').select('*').eq('id', p.reader_id).maybeSingle();
  if (!r) return null;
  try {
    const result = await checkPayment(db, r as Reader, p.provider_ref);
    return { result, order: await applyCheck(db, p, result) };
  } catch (e) {
    // Couldn't reach the provider: still waiting (the next check tries again).
    await applyCheck(db, p, { status: 'pending', message: e instanceof Error ? e.message.slice(0, 200) : 'Checking…' });
    return null;
  }
}

const view = async (db: Db, id: string) => (await db.from('card_payments').select('id, till_order_id, provider, kind, amount, surcharge, tip, status, card_type, last4, approval_code, terminal_id, message, raw, created_at, completed_at').eq('id', id).single()).data;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed.' });
  const db = adminDb();
  const body = await req.json().catch(() => ({}));
  try {
    if (body.action === 'sweep') {
      const secret = Deno.env.get('REMINDERS_CRON_SECRET') ?? '';
      if (!secret || !sameText(req.headers.get('x-cron-secret') ?? '', secret)) return new Response('forbidden', { status: 403 });
      const { data: waiting } = await db
        .from('card_payments')
        .select('*')
        .in('status', ['pending', 'unknown'])
        .gt('created_at', new Date(Date.now() - 86_400_000).toISOString())
        .order('created_at')
        .limit(100);
      const deadline = Date.now() + 50_000;
      let checked = 0;
      for (const p of (waiting ?? []) as PaymentRow[]) {
        if (Date.now() > deadline) break;
        await check(db, p);
        checked++;
      }
      return reply(200, { checked });
    }

    const who = await callerBusiness(req, db);
    if (!who) return reply(403, { error: 'Please log in again.' });
    const { businessId, userId } = who;
    const { data: biz } = await db.from('businesses').select('name').eq('id', businessId).single();
    const payment = async (): Promise<PaymentRow | null> => (await db.from('card_payments').select('*').eq('id', body.paymentId).eq('business_id', businessId).maybeSingle()).data;

    if (body.action === 'start' || body.action === 'refund') {
      let order;
      let reader: Reader | null = null;
      let original: PaymentRow | null = null;
      const amount = Math.round(Number(body.amount) * 100) / 100;
      if (!(amount > 0)) return reply(400, { error: 'Enter the amount.' });
      if (body.action === 'start') {
        order = (await db.from('till_orders').select('*').eq('id', body.orderId).eq('business_id', businessId).maybeSingle()).data;
        if (!order) return reply(404, { error: 'That order wasn’t found.' });
        if (order.status !== 'open') return reply(409, { error: 'This order is already paid.' });
        if (amount > Number(order.total) - Number(order.paid_amount) + 0.005) return reply(400, { error: 'That’s more than is left to pay on this order.' });
        reader = (await db.from('card_readers').select('*').eq('id', body.readerId).eq('business_id', businessId).maybeSingle()).data;
      } else {
        original = await payment();
        if (!original || original.kind !== 'purchase' || original.status !== 'approved' || original.provider === 'cash') return reply(400, { error: 'Choose an approved card payment to refund.' });
        order = (await db.from('till_orders').select('*').eq('id', original.till_order_id).single()).data;
        const { data: refunds } = await db.from('card_payments').select('amount').eq('refund_of', original.id).eq('status', 'approved');
        const done = (refunds ?? []).reduce((t: number, r: { amount: number }) => t + Number(r.amount), 0);
        if (amount > Number(original.amount) - done + 0.005) return reply(400, { error: 'That’s more than is left to refund on this payment.' });
        reader = original.reader_id ? (await db.from('card_readers').select('*').eq('id', original.reader_id).maybeSingle()).data : null;
      }
      if (!reader || reader.status === 'disconnected') return reply(400, { error: 'Choose a connected card reader.' });
      if (reader.provider === ('fpos' as string)) return reply(400, { error: 'FPOS is a till, not a card reader.' });
      // Never two at once on one order (so nothing is charged twice).
      const { data: busy } = await db.from('card_payments').select('id').eq('till_order_id', order.id).in('status', ['pending', 'unknown']).limit(1);
      if (busy?.length) return reply(409, { error: 'A payment on this order is still in progress on the machine.', paymentId: busy[0].id });

      const reference = crypto.randomUUID().replace(/-/g, '');
      const { data: row, error } = await db
        .from('card_payments')
        .insert({
          business_id: businessId,
          till_order_id: order.id,
          reader_id: reader.id,
          provider: reader.provider,
          kind: body.action === 'refund' ? 'refund' : 'purchase',
          amount,
          reference,
          refund_of: original?.id ?? null,
          message: `Sent to ${reader.name}…`,
          created_by: userId,
        })
        .select('*')
        .single();
      if (error) return reply(400, { error: error.message });
      try {
        const started = await startPayment(db, reader, {
          reference,
          kind: body.action === 'refund' ? 'refund' : 'purchase',
          cents: Math.round(amount * 100),
          orderId: order.id,
          orderNumber: order.number,
          original: original ? { providerRef: original.provider_ref, raw: original.raw ?? {} } : null,
          notifyUrl: notifyUrl(row.id),
          notifyAuth: await notifyAuth(row.id),
          businessName: biz?.name ?? '',
        });
        await db.from('card_payments').update({ provider_ref: started.providerRef, message: started.uncertain ? 'Checking the machine got it…' : 'Waiting for the customer to tap, insert or swipe…' }).eq('id', row.id);
      } catch (e) {
        const message = e instanceof Error ? e.message : 'The reader didn’t start the payment.';
        await db.from('card_payments').update({ status: 'error', message: message.slice(0, 300), completed_at: new Date().toISOString() }).eq('id', row.id);
        return reply(200, { payment: await view(db, row.id), error: message, waiting: e instanceof ReaderError && e.code === 'waiting_approval' });
      }
      return reply(200, { payment: await view(db, row.id) });
    }

    const p = await payment();
    if (!p) return reply(404, { error: 'That payment wasn’t found.' });

    if (body.action === 'check') {
      if (p.status === 'pending' || p.status === 'unknown') await check(db, p);
      const order = (await db.from('till_orders').select('status, paid_amount, refunded, total').eq('id', p.till_order_id).single()).data;
      return reply(200, { payment: await view(db, p.id), order });
    }

    const r = p.reader_id ? ((await db.from('card_readers').select('*').eq('id', p.reader_id).maybeSingle()).data as Reader | null) : null;
    if (!r) return reply(400, { error: 'This payment has no reader.' });

    if (body.action === 'cancel') {
      if (p.status !== 'pending' && p.status !== 'unknown') return reply(200, { payment: await view(db, p.id) });
      try {
        await cancelPayment(db, r, p.provider_ref);
      } catch (e) {
        return reply(200, { payment: await view(db, p.id), error: e instanceof Error ? e.message : `Cancel it on the ${PROVIDER_NAME[r.provider]} machine.` });
      }
      // The machine then reports "cancelled" (checked next).
      await check(db, p);
      return reply(200, { payment: await view(db, p.id) });
    }

    if (body.action === 'answer') {
      await answerPrompt(db, r, p.provider_ref, String(body.decisionId ?? ''), String(body.answer ?? ''));
      return reply(200, { payment: await view(db, p.id) });
    }

    return reply(400, { error: 'Unknown action.' });
  } catch (e) {
    if (e instanceof ReaderError) return reply(400, { error: e.message, code: e.code });
    console.error('card-reader-pay', e instanceof Error ? e.message : e);
    return reply(500, { error: 'Something went wrong. Please try again.' });
  }
});
