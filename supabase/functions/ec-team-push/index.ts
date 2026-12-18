// Supabase Edge Function: NexGain E-commerce phone notifications for the team.
// Called by the database (triggers in 20270107000000_ec_team.sql), never by the app.
//
// POST { event: 'priority_order', id }: an express / priority order to pack:
//   every team member allowed to pack (and not the owner, who sees it on Home).
// POST { event: 'assigned_message', id }: a customer conversation assigned to
//   someone: just them.
// POST { event: 'roster', id }: a shift added or changed: the people on it.
// Each also goes into the person's Notifications in the app. Messages from
// the owner already notify through message-push.
//
// Header x-cron-secret = REMINDERS_CRON_SECRET (or EC_CRON_SECRET).
// Setup: deploy as "ec-team-push" with "Verify JWT" OFF (the database calls it).
import { adminDb } from '../_shared/connections.ts';
import { pushToUsers } from '../_shared/ecommerce/push.ts';
import { sameText } from '../_shared/ecommerce/shopify.ts';

type Person = { id: string; user_id: string | null };

Deno.serve(async (req) => {
  const secret = Deno.env.get('EC_CRON_SECRET') || Deno.env.get('REMINDERS_CRON_SECRET') || '';
  if (!secret || !sameText(req.headers.get('x-cron-secret') ?? '', secret)) return new Response('forbidden', { status: 403 });
  const db = adminDb();
  const body = await req.json().catch(() => ({}));
  const id = String(body.id ?? '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: 'bad id' }, { status: 400 });

  const tell = async (businessId: string, people: Person[], type: string, title: string, text: string, data: Record<string, string>) => {
    const withLogin = people.filter((p) => p.user_id);
    if (!withLogin.length) return 0;
    await db.from('notifications').insert(
      withLogin.map((p) => ({ business_id: businessId, recipient_id: p.user_id, audience: 'employee', type, title, summary: text.slice(0, 140), body: text, related_id: data.id ?? null })),
    );
    return pushToUsers(db, withLogin.map((p) => p.user_id!), title, text, data);
  };

  if (body.event === 'priority_order') {
    const { data: o } = await db.from('ec_orders').select('id, business_id, order_number, shipping_method, status').eq('id', id).maybeSingle();
    if (!o || !['unfulfilled', 'packing'].includes(o.status)) return Response.json({ sent: 0 });
    const { data: staff } = await db.from('employees').select('id, user_id, status, ec_staff_permissions (pack_orders)').eq('business_id', o.business_id).is('deleted_at', null);
    const packers = ((staff ?? []) as (Person & { status: string; ec_staff_permissions: { pack_orders: boolean } | { pack_orders: boolean }[] | null })[]).filter((e) => {
      const p = Array.isArray(e.ec_staff_permissions) ? e.ec_staff_permissions[0] : e.ec_staff_permissions;
      return e.status !== 'inactive' && (p?.pack_orders ?? true);
    });
    const sent = await tell(o.business_id, packers, 'ec_priority_order', `Express order ${o.order_number}`, `Please pack order ${o.order_number} first${o.shipping_method ? ` (${o.shipping_method})` : ''}.`, { kind: 'ec_priority_order', id: o.id });
    return Response.json({ sent });
  }

  if (body.event === 'assigned_message') {
    const { data: c } = await db.from('ec_conversations').select('id, business_id, assigned_to, customer_name, subject').eq('id', id).maybeSingle();
    if (!c?.assigned_to) return Response.json({ sent: 0 });
    const { data: e } = await db.from('employees').select('id, user_id').eq('id', c.assigned_to).maybeSingle();
    const sent = await tell(c.business_id, e ? [e] : [], 'ec_assigned_message', 'Customer message for you', `${c.customer_name || 'A customer'}${c.subject ? `: ${c.subject}` : ''} was given to you in the Customer Inbox.`, { kind: 'ec_assigned_message', id: c.id });
    return Response.json({ sent });
  }

  if (body.event === 'roster') {
    const { data: s } = await db.from('shifts').select('id, business_id, date, start_time, end_time, employee_ids').eq('id', id).maybeSingle();
    if (!s || !(s.employee_ids ?? []).length) return Response.json({ sent: 0 });
    const { data: people } = await db.from('employees').select('id, user_id').in('id', s.employee_ids);
    const when = new Date(`${s.date}T12:00:00`).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' });
    const sent = await tell(s.business_id, people ?? [], 'shift_changed', 'Your roster changed', `Shift on ${when}, ${String(s.start_time).slice(0, 5)}–${String(s.end_time).slice(0, 5)}. Open Schedule to see it.`, { kind: 'roster', id: s.id });
    return Response.json({ sent });
  }

  return Response.json({ error: 'unknown event' }, { status: 400 });
});
