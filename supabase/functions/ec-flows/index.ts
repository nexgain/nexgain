// Supabase Edge Function: NexGain E-commerce timers.
//
// POST { action: 'flows' } (daily): the automatic follow-up emails (welcome,
//   after purchase, review request, win-back, birthday, back in stock), sent
//   from each owner's own Gmail / Outlook, only to customers who agreed to
//   marketing and haven't unsubscribed (back-in-stock: only people who asked),
//   each with the unsubscribe link, never twice for the same thing.
// POST { action: 'inbox' } (every 10 minutes): customers' emails into each
//   business's Customer Inbox.
// POST { action: 'weekly' } (Monday 7am): each owner's weekly summary (sales,
//   profit, best product, stock warnings, ads, deliveries, to-do list) in
//   Notifications and as a phone notification.
//
// Header x-cron-secret = REMINDERS_CRON_SECRET (or EC_CRON_SECRET).
// Setup: deploy as "ec-flows" with "Verify JWT" OFF (the timer calls it).
import { adminDb } from '../_shared/connections.ts';
import { emailAccount, flowEmail, syncEmailInbox } from '../_shared/ecommerce/inbox.ts';
import { sameText } from '../_shared/ecommerce/shopify.ts';
import { sendFromAccount } from '../_shared/mail.ts';
import { weeklySummary } from '../_shared/ai/ecommerce.ts';
import { loadEcommerceData } from '../_shared/ai/ecommerce-data.ts';
import { pushToUsers } from '../_shared/ecommerce/push.ts';

const unsubscribePage = () => (Deno.env.get('UNSUBSCRIBE_PAGE_URL')?.trim() || 'https://nexgain.github.io/nexgain/unsubscribe/').replace(/\/?$/, '/');

type Due = {
  business_id: string;
  flow_id: string;
  kind: string;
  customer_id: string | null;
  email: string;
  name: string;
  about: string;
  unsubscribe_token: string;
  subject: string;
  message: string;
  discount_code: string;
  product_name: string | null;
};

Deno.serve(async (req) => {
  const secret = Deno.env.get('EC_CRON_SECRET') || Deno.env.get('REMINDERS_CRON_SECRET') || '';
  if (!secret || !sameText(req.headers.get('x-cron-secret') ?? '', secret)) return new Response('forbidden', { status: 403 });
  const db = adminDb();
  const body = await req.json().catch(() => ({}));
  const deadline = Date.now() + 50_000;

  if (body.action === 'inbox') {
    const { data: biz } = await db.from('businesses').select('id').eq('system_type', 'ecommerce').limit(200);
    let added = 0;
    for (const b of biz ?? []) {
      if (Date.now() > deadline) break;
      try {
        added += await syncEmailInbox(db, b.id);
      } catch (e) {
        console.warn('inbox', b.id, e instanceof Error ? e.message : e);
      }
    }
    return Response.json({ added });
  }

  if (body.action === 'weekly') {
    const { data: biz } = await db.from('businesses').select('id, owner_id').eq('system_type', 'ecommerce').limit(300);
    let sentWeekly = 0;
    for (const b of biz ?? []) {
      if (Date.now() > deadline) break;
      try {
        const d = await loadEcommerceData(db, b.id);
        if (!d || d.orders.length === 0) continue;
        const w = weeklySummary(d);
        await db.from('notifications').insert({ business_id: b.id, recipient_id: b.owner_id, audience: 'owner', type: 'ec_weekly', title: w.title, summary: w.summary, body: w.body });
        await pushToUsers(db, [b.owner_id], `Your week: ${w.summary}`.slice(0, 120), w.body, { kind: 'ec_weekly' });
        sentWeekly++;
      } catch (e) {
        console.warn('weekly', b.id, e instanceof Error ? e.message : e);
      }
    }
    return Response.json({ sent: sentWeekly });
  }

  // Flows
  const { data, error } = await db.rpc('ec_flows_due');
  if (error) return Response.json({ error: error.message }, { status: 500 });
  const due = (data ?? []) as Due[];
  const names = new Map<string, string>();
  const accounts = new Map<string, Awaited<ReturnType<typeof emailAccount>>>();
  let sent = 0;
  for (const d of due) {
    if (Date.now() > deadline) break;
    // Once per customer + thing (the log's unique key); claim it first so two runs can't both send.
    const claim = await db
      .from('ec_flow_log')
      .insert({ business_id: d.business_id, flow_id: d.flow_id, customer_id: d.customer_id, about: d.about, email: d.email, status: 'sent' })
      .select('id')
      .single();
    if (claim.error) continue;
    if (!accounts.has(d.business_id)) accounts.set(d.business_id, await emailAccount(db, d.business_id));
    const account = accounts.get(d.business_id);
    if (!account) {
      await db.from('ec_flow_log').update({ status: 'skipped', reason: 'No Gmail or Outlook connected.' }).eq('id', claim.data.id);
      continue;
    }
    if (!names.has(d.business_id)) names.set(d.business_id, (await db.from('businesses').select('name').eq('id', d.business_id).single()).data?.name ?? '');
    const mail = flowEmail({
      subject: d.subject,
      message: d.message,
      firstName: d.name.split(' ')[0] ?? '',
      businessName: names.get(d.business_id) ?? '',
      discountCode: d.discount_code,
      product: d.product_name ?? '',
      unsubscribeUrl: d.unsubscribe_token ? `${unsubscribePage()}?t=${encodeURIComponent(d.unsubscribe_token)}` : null,
    });
    try {
      await sendFromAccount(db, account, { to: d.email, subject: mail.subject, body: mail.body, fromName: names.get(d.business_id) ?? '', attachment: null });
      sent++;
      if (d.kind === 'back_in_stock') await db.from('ec_back_in_stock').update({ notified_at: new Date().toISOString() }).eq('id', d.about.replace('bis:', ''));
    } catch (e) {
      await db.from('ec_flow_log').update({ status: 'failed', reason: (e instanceof Error ? e.message : 'failed').slice(0, 300) }).eq('id', claim.data.id);
    }
  }
  return Response.json({ due: due.length, sent });
});
