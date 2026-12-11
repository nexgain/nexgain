// Supabase Edge Function: phone notifications for a new message (Messages /
// team inbox, all six systems).
//
// POST { messageId }   (signed in: only the person who sent the message)
//   -> { sent }  how many phones were notified
// Sends an Expo push notification to every other member of the conversation
// (not anyone who has left), on each phone they've logged in on:
//   Alert:   title "Alert from <business name>", the message as the text
//   Message: title "<sender>" (or "<sender> in <group / team>"), the message
//            (or "Sent a photo")
//   data: { conversationId, kind: 'message' } (tapping opens that conversation)
// Phones Expo says are no longer registered are forgotten.
//
// Setup: deploy as "message-push" with "Verify JWT" ON (the default).
// No secrets needed (Expo's push service doesn't need a key unless "enhanced
// push security" is turned on in the Expo dashboard; then set EXPO_ACCESS_TOKEN).
import { adminDb, CORS, reply } from '../_shared/connections.ts';
import { previewText, titleFor } from '../_shared/message-text.ts';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Ticket = { status: 'ok' | 'error'; message?: string; details?: { error?: string } };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'method', message: 'Method not allowed.' });
  const db = adminDb();
  try {
    const jwt = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
    const { data: auth } = jwt ? await db.auth.getUser(jwt) : { data: { user: null } };
    if (!auth.user) return reply(401, { error: 'not_signed_in', message: 'Please log in again.' });
    const body = await req.json().catch(() => ({}));
    const messageId = typeof body.messageId === 'string' && UUID.test(body.messageId) ? body.messageId : null;
    if (!messageId) return reply(400, { error: 'message', message: 'Which message?' });

    const { data: msg } = await db
      .from('messages')
      .select('id, conversation_id, business_id, sender_id, sender_name, kind, body, created_at')
      .eq('id', messageId)
      .maybeSingle();
    // Only the sender can ask, and only for a recent message (no re-sending old ones).
    if (!msg || msg.sender_id !== auth.user.id) return reply(404, { error: 'not_found', message: 'Message not found.' });
    if (Date.now() - Date.parse(msg.created_at) > 10 * 60_000) return reply(200, { sent: 0 });

    const [{ data: conv }, { data: biz }, { data: members }, { count: photos }] = await Promise.all([
      db.from('conversations').select('kind, title').eq('id', msg.conversation_id).maybeSingle(),
      db.from('businesses').select('name').eq('id', msg.business_id).maybeSingle(),
      db.from('conversation_members').select('user_id').eq('conversation_id', msg.conversation_id).is('left_at', null).neq('user_id', auth.user.id),
      db.from('message_attachments').select('id', { count: 'exact', head: true }).eq('message_id', msg.id),
    ]);
    const userIds = (members ?? []).map((m) => m.user_id as string);
    if (!userIds.length) return reply(200, { sent: 0 });
    const { data: tokens } = await db.from('push_tokens').select('token').in('user_id', userIds);
    const to = [...new Set((tokens ?? []).map((t) => t.token as string))].filter((t) => /^Expo(nent)?PushToken\[.+\]$/.test(t));
    if (!to.length) return reply(200, { sent: 0 });

    const title = titleFor({
      kind: msg.kind,
      senderName: msg.sender_name,
      businessName: (biz?.name as string) ?? '',
      conversationKind: (conv?.kind as string) ?? 'direct',
      conversationTitle: (conv?.title as string) ?? '',
    });
    const text = previewText(msg.body ?? '', photos ?? 0);
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
    const accessToken = Deno.env.get('EXPO_ACCESS_TOKEN');
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

    let sent = 0;
    const gone: string[] = [];
    // Expo takes up to 100 notifications per request.
    for (let i = 0; i < to.length; i += 100) {
      const batch = to.slice(i, i + 100);
      const res = await fetch(EXPO_PUSH_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify(
          batch.map((token) => ({
            to: token,
            title,
            body: text,
            sound: 'default',
            channelId: 'messages',
            priority: 'high',
            data: { kind: 'message', conversationId: msg.conversation_id },
          })),
        ),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) {
        console.error('message-push: Expo said', res.status, JSON.stringify(out).slice(0, 300));
        continue;
      }
      ((out.data ?? []) as Ticket[]).forEach((ticket, j) => {
        if (ticket.status === 'ok') sent++;
        else if (ticket.details?.error === 'DeviceNotRegistered') gone.push(batch[j]);
        else console.warn('message-push: not sent', ticket.message);
      });
    }
    if (gone.length) await db.from('push_tokens').delete().in('token', gone);
    return reply(200, { sent });
  } catch (e) {
    console.error('message-push:', e instanceof Error ? e.message : e);
    return reply(500, { error: 'server', message: 'Couldn’t send the notifications.' });
  }
});
