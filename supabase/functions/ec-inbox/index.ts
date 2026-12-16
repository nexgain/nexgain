// Supabase Edge Function: NexGain E-commerce Customer Inbox and AI drafts.
//
// POST (signed in: the owner, or a worker allowed to reply to customers):
//   { action: 'sync' }                              -> { added }  customer emails in now
//   { action: 'reply', conversationId, body }       sends from the owner's Gmail / Outlook
//   { action: 'draft', conversationId }             -> { text }  an AI reply using the
//        customer's orders and tracking (reviewed and edited before sending)
//   { action: 'review_reply', reviewId }            -> { text }  an AI reply to a review
//   { action: 'write', kind: 'description' | 'caption', productId, notes? } -> { text } (owner)
//
// Setup: deploy as "ec-inbox" with "Verify JWT" ON (the default).
import { adminDb, CORS, reply } from '../_shared/connections.ts';
import { AiNotSetUp, aiText } from '../_shared/ecommerce/ai.ts';
import { sendReply, syncEmailInbox } from '../_shared/ecommerce/inbox.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed.' });
  const db = adminDb();
  try {
    const jwt = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? '';
    const { data: auth } = await db.auth.getUser(jwt);
    if (!auth.user) return reply(401, { error: 'Please log in again.' });
    // Who: the owner, or a worker who may reply to customers.
    const { data: owned } = await db.from('businesses').select('id, name').eq('owner_id', auth.user.id).eq('system_type', 'ecommerce').maybeSingle();
    let businessId = owned?.id as string | undefined;
    let businessName = (owned?.name as string | undefined) ?? '';
    let employeeId: string | null = null;
    if (!businessId) {
      const { data: emp } = await db.from('employees').select('id, business_id, full_name').eq('user_id', auth.user.id).is('deleted_at', null).maybeSingle();
      if (!emp) return reply(403, { error: 'You can’t do this.' });
      const { data: perm } = await db.from('ec_staff_permissions').select('reply_customers').eq('employee_id', emp.id).maybeSingle();
      if (!perm?.reply_customers) return reply(403, { error: 'You don’t have access to the Customer Inbox.' });
      businessId = emp.business_id;
      employeeId = emp.id;
      businessName = (await db.from('businesses').select('name').eq('id', emp.business_id).single()).data?.name ?? '';
    }
    const body = await req.json().catch(() => ({}));

    const conversation = async (id: string) => {
      const { data } = await db.from('ec_conversations').select('*').eq('id', id).maybeSingle();
      if (!data || data.business_id !== businessId) return null;
      if (employeeId && data.assigned_to && data.assigned_to !== employeeId) return null;
      return data;
    };

    if (body.action === 'sync') return reply(200, { added: await syncEmailInbox(db, businessId!) });

    if (body.action === 'reply') {
      const c = await conversation(String(body.conversationId));
      if (!c) return reply(404, { error: 'That conversation wasn’t found.' });
      const text = String(body.body ?? '').trim().slice(0, 20000);
      if (!text) return reply(400, { error: 'Write a reply first.' });
      await sendReply(db, businessId!, c.id, text, businessName);
      await db.from('ec_conversation_messages').insert({ business_id: businessId, conversation_id: c.id, direction: 'out', body: text, sender_name: businessName, sent_by: employeeId, status: 'sent' });
      return reply(200, { ok: true });
    }

    if (body.action === 'draft') {
      const c = await conversation(String(body.conversationId));
      if (!c) return reply(404, { error: 'That conversation wasn’t found.' });
      const { data: msgs } = await db.from('ec_conversation_messages').select('direction, body, created_at').eq('conversation_id', c.id).order('created_at').limit(30);
      const { data: orders } = c.customer_id
        ? await db.from('ec_orders').select('order_number, placed_at, status, payment_status, total, carrier, tracking_number, tracking_url, shipped_at, expected_ship_date, ec_order_items (name, variant_name, quantity)').eq('customer_id', c.customer_id).order('placed_at', { ascending: false }).limit(5)
        : { data: [] };
      const text = await aiText(
        `You write short, warm, helpful customer service replies for ${businessName || 'an Australian online store'}. Use Australian English. Only state facts from the order details given; never invent tracking numbers, dates, refunds or policies. If you don't know, say you'll check and get back to them. No markdown. Sign off with the business name.`,
        `Customer: ${c.customer_name || c.customer_handle}\nTheir orders (newest first): ${JSON.stringify(orders ?? [])}\n\nConversation so far:\n${((msgs ?? []) as { direction: string; body: string }[])
          .map((m) => `${m.direction === 'in' ? 'Customer' : 'Us'}: ${m.body.slice(0, 2000)}`)
          .join('\n\n')}\n\nWrite our next reply.`,
      );
      return reply(200, { text });
    }

    if (body.action === 'review_reply') {
      const { data: r } = await db.from('ec_reviews').select('*, products (name)').eq('id', body.reviewId).maybeSingle();
      if (!r || r.business_id !== businessId) return reply(404, { error: 'That review wasn’t found.' });
      const text = await aiText(
        `You write short public replies to product reviews for ${businessName}. Australian English, warm and professional. Thank them; for low ratings apologise, don't argue, and invite them to contact the store to make it right. No markdown. Max 80 words.`,
        `Product: ${r.products?.name ?? 'our product'}\nRating: ${r.rating}/5\nTitle: ${r.title}\nReview: ${r.body}\nReviewer: ${r.author}`,
        400,
      );
      return reply(200, { text });
    }

    if (body.action === 'write') {
      if (employeeId) return reply(403, { error: 'Only the owner can do this.' });
      const kind = String(body.kind ?? '');
      const notes = String(body.notes ?? '').slice(0, 4000);
      const facts = async () => {
        const { data: st } = await db.from('ec_settings').select('*').eq('business_id', businessId).maybeSingle();
        const { data: biz } = await db.from('businesses').select('name, abn, email, phone, address, gst_registered').eq('id', businessId).maybeSingle();
        return `Business: ${businessName}
ABN: ${biz?.abn ?? ''}
Email: ${biz?.email ?? ''}
Phone: ${biz?.phone ?? ''}
Address: ${biz?.address ?? ''}
GST registered: ${biz?.gst_registered ? 'yes' : 'no'}
Store settings: ${JSON.stringify(st ?? {}).slice(0, 1500)}`;
      };
      // Policies (returns, shipping, privacy, terms, warranty): a draft for the owner to check.
      if (kind.startsWith('policy_')) {
        const which = kind.slice(7);
        const text = await aiText(
          `You draft plain-English ${which} policies for small Australian online stores. Follow Australian Consumer Law (consumer guarantees can't be excluded: never write "no refunds"; faulty / not-as-described items get a repair, replacement or refund), the Privacy Act (for privacy policies) and the Spam Act (marketing emails). Use headings and short paragraphs, no markdown symbols except "## " headings. Use [square brackets] for anything the owner must fill in. End with: "This is a draft. Please have it checked before you publish it."`,
          `${await facts()}
Owner's notes: ${notes}`,
          1800,
        );
        return reply(200, { text });
      }
      // A caption, plan or goal tips that isn't about one product.
      if (!body.productId && ['caption', 'sale_plan', 'launch_plan', 'goal_tips'].includes(kind)) {
        const system =
          kind === 'caption'
            ? `You write social media captions for ${businessName}, an Australian online store. Friendly, 2–4 short lines, a call to action, then 5–8 hashtags. No false or unprovable claims (ACCC), no health claims (TGA).`
            : kind === 'goal_tips'
              ? `You are a practical e-commerce coach for ${businessName}, a small Australian online store. Given their goals and numbers, give 3–5 specific, doable tips to reach the goals this period. Plain English, short bullets ("• "), no markdown, no made-up numbers.`
              : `You help ${businessName}, a small Australian online store, plan a ${kind === 'sale_plan' ? 'sale event' : 'product launch'}. Give a short timeline (what to do 4 weeks, 2 weeks, 1 week before, on the day, after), the offer idea, emails and posts to send, and stock / packing checks. Plain English, short bullets ("• "), no markdown.`;
        const text = await aiText(system, notes || 'Help me plan.', 900);
        return reply(200, { text });
      }
      const { data: p } = await db.from('products').select('name, description, brand, sell_price, product_categories (name)').eq('id', body.productId).eq('business_id', businessId).maybeSingle();
      if (!p) return reply(404, { error: 'That product wasn’t found.' });
      const caption = body.kind === 'caption';
      const text = await aiText(
        caption
          ? `You write Instagram captions for ${businessName}, an Australian online store. Friendly, on-brand, 2–4 short lines, a call to action, then 5–8 relevant hashtags. No false claims (no health, TGA or "best" claims you can't back up).`
          : `You write product descriptions for ${businessName}, an Australian online store. Clear, persuasive, scannable: a short opening, 3–5 bullet points ("• "), and care / size notes if relevant. Australian English. No false or unprovable claims (ACCC), no therapeutic claims (TGA).`,
        `Product: ${p.name}\nCategory: ${(p.product_categories as { name?: string } | null)?.name ?? ''}\nBrand: ${p.brand}\nPrice: $${p.sell_price ?? ''}\nCurrent description: ${p.description}\nOwner's notes: ${String(body.notes ?? '').slice(0, 1000)}`,
        700,
      );
      return reply(200, { text });
    }

    return reply(400, { error: 'Unknown action.' });
  } catch (e) {
    if (e instanceof AiNotSetUp) return reply(503, { error: 'not_configured', message: e.message });
    console.error('ec-inbox', e instanceof Error ? e.message : e);
    return reply(500, { error: 'failed', message: e instanceof Error ? e.message.slice(0, 200) : 'Something went wrong.' });
  }
});
