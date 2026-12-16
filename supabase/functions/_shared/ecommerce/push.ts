// NexGain E-commerce: phone notifications (Expo push, the same way Messages
// sends them: each phone's token is in push_tokens). Used for the Monday
// summary, express orders to pack, assigned customer messages and roster changes.
// Optional secret: EXPO_ACCESS_TOKEN (only if "enhanced push security" is on).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

export async function pushToUsers(db: SupabaseClient, userIds: string[], title: string, body: string, data: Record<string, string> = {}) {
  if (!userIds.length) return 0;
  const { data: tokens } = await db.from('push_tokens').select('token').in('user_id', userIds);
  const to = [...new Set((tokens ?? []).map((t) => t.token as string))].filter((t) => /^Expo(nent)?PushToken\[.+\]$/.test(t));
  if (!to.length) return 0;
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
  const accessToken = Deno.env.get('EXPO_ACCESS_TOKEN');
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  let sent = 0;
  const gone: string[] = [];
  for (let i = 0; i < to.length; i += 100) {
    const batch = to.slice(i, i + 100);
    const res = await fetch(EXPO_PUSH_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify(batch.map((token) => ({ to: token, title, body: body.slice(0, 180), sound: 'default', priority: 'high', data }))),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) continue;
    ((out.data ?? []) as { status: string; details?: { error?: string } }[]).forEach((ticket, j) => {
      if (ticket.status === 'ok') sent++;
      else if (ticket.details?.error === 'DeviceNotRegistered') gone.push(batch[j]);
    });
  }
  if (gone.length) await db.from('push_tokens').delete().in('token', gone);
  return sent;
}
