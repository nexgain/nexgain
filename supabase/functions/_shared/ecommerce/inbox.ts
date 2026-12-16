// NexGain E-commerce: the customer service inbox's email side, and the
// automatic follow-up emails (flows). Both use the owner's own connected Gmail
// or Outlook account (the same connection quotes, invoices and reminders use;
// NexGain never sends from an address of its own).
//
// Reading the inbox uses the same Gmail / Microsoft Graph calls NexGain
// Retail's supplier invoices already use (connect with inbox access). Only
// emails from the business's customers (an email address that has ordered)
// or replies in an existing conversation come in, never anything else.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import { EMAIL_PROVIDERS, workingAccessToken } from '../connections.ts';
import { ACCOUNT_COLUMNS, sendFromAccount, type AccountRow } from '../mail.ts';

type Json = Record<string, unknown>;
const s = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));

export async function emailAccount(db: SupabaseClient, businessId: string) {
  const { data } = await db.from('connected_accounts').select(ACCOUNT_COLUMNS).eq('business_id', businessId).in('provider', EMAIL_PROVIDERS).limit(1);
  return ((data ?? []) as AccountRow[])[0] ?? null;
}

async function api(url: string, token: string) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`${url.split('?')[0]}: ${res.status}`);
  return res.json();
}

const fromBase64Url = (t: string) => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
export const emailOf = (from: string) => (from.match(/<([^>]+)>/)?.[1] ?? from).trim().toLowerCase();
export const nameOf = (from: string) => from.replace(/<[^>]+>/, '').replace(/"/g, '').trim();

/** Strips quoted earlier replies ("On ... wrote:", "> ...") so threads stay readable. */
export function stripQuoted(text: string) {
  const lines = text.replace(/\r/g, '').split('\n');
  const out: string[] = [];
  for (const l of lines) {
    if (/^On .+wrote:\s*$/.test(l) || /^-{2,}\s*Original Message/i.test(l) || /^From:\s.+/.test(l)) break;
    if (/^>/.test(l)) continue;
    out.push(l);
  }
  return out.join('\n').trim();
}

export type InboundEmail = { externalId: string; threadId: string; fromEmail: string; fromName: string; subject: string; text: string; receivedAt: string };

/** New emails (last 3 days) from these senders. */
export async function fetchInbound(db: SupabaseClient, account: AccountRow, senders: string[]): Promise<InboundEmail[]> {
  if (!senders.length) return [];
  const token = await workingAccessToken(db, account);
  const out: InboundEmail[] = [];
  if (account.provider === 'google') {
    for (let i = 0; i < senders.length; i += 15) {
      const q = `from:(${senders.slice(i, i + 15).join(' OR ')}) newer_than:3d`;
      const list = await api(`https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=50&q=${encodeURIComponent(q)}`, token);
      for (const m of (list.messages ?? []) as { id: string }[]) {
        const full = await api(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=full`, token);
        const header = (name: string) => ((full.payload?.headers ?? []) as { name: string; value: string }[]).find((h) => h.name.toLowerCase() === name)?.value ?? '';
        const parts: Json[] = [];
        const walk = (p: Json) => {
          parts.push(p);
          ((p.parts ?? []) as Json[]).forEach(walk);
        };
        if (full.payload) walk(full.payload);
        const textPart = parts.find((p) => p.mimeType === 'text/plain' && (p.body as Json | undefined)?.data);
        const text = textPart ? new TextDecoder().decode(fromBase64Url(s((textPart.body as Json).data))) : s(full.snippet);
        out.push({
          externalId: m.id,
          threadId: s(full.threadId),
          fromEmail: emailOf(header('from')),
          fromName: nameOf(header('from')),
          subject: header('subject'),
          text: stripQuoted(text).slice(0, 19000),
          receivedAt: new Date(Number(full.internalDate) || Date.now()).toISOString(),
        });
      }
    }
  } else {
    const since = new Date(Date.now() - 3 * 86_400_000).toISOString();
    const filter = encodeURIComponent(`receivedDateTime ge ${since}`);
    const body = await api(
      `https://graph.microsoft.com/v1.0/me/messages?$filter=${filter}&$orderby=receivedDateTime desc&$top=100&$select=id,subject,from,receivedDateTime,body,conversationId`,
      token,
    );
    const wanted = new Set(senders);
    for (const m of (body.value ?? []) as Json[]) {
      const addr = s(((m.from as Json | undefined)?.emailAddress as Json | undefined)?.address).toLowerCase();
      if (!wanted.has(addr)) continue;
      const html = s((m.body as Json | undefined)?.content);
      const text = html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
      out.push({
        externalId: s(m.id),
        threadId: s(m.conversationId),
        fromEmail: addr,
        fromName: s(((m.from as Json | undefined)?.emailAddress as Json | undefined)?.name),
        subject: s(m.subject),
        text: stripQuoted(text).slice(0, 19000),
        receivedAt: s(m.receivedDateTime),
      });
    }
  }
  return out;
}

/** Brings one business's customer emails into its inbox. Returns how many were new. */
export async function syncEmailInbox(db: SupabaseClient, businessId: string) {
  const account = await emailAccount(db, businessId);
  if (!account) return 0;
  const { data: customers } = await db.from('pos_customers').select('id, email, name').eq('business_id', businessId).neq('email', '').gt('orders_count', 0).limit(2000);
  const { data: open } = await db.from('ec_conversations').select('customer_handle').eq('business_id', businessId).eq('channel', 'email').limit(2000);
  const senders = [...new Set([...((customers ?? []) as Json[]).map((c) => s(c.email).toLowerCase()), ...((open ?? []) as Json[]).map((c) => s(c.customer_handle).toLowerCase())])].filter((e) =>
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e),
  );
  const mails = await fetchInbound(db, account, senders.slice(0, 600));
  let added = 0;
  for (const m of mails) {
    const customer = ((customers ?? []) as Json[]).find((c) => s(c.email).toLowerCase() === m.fromEmail);
    let { data: conv } = await db.from('ec_conversations').select('id').eq('business_id', businessId).eq('channel', 'email').eq('external_thread_id', m.threadId).maybeSingle();
    if (!conv) {
      // The customer's latest order, shown beside the conversation.
      const { data: order } = customer
        ? await db.from('ec_orders').select('id').eq('business_id', businessId).eq('customer_id', s(customer.id)).order('placed_at', { ascending: false }).limit(1).maybeSingle()
        : { data: null };
      const ins = await db
        .from('ec_conversations')
        .insert({
          business_id: businessId,
          channel: 'email',
          external_thread_id: m.threadId,
          customer_id: customer ? s(customer.id) : null,
          customer_name: (s(customer?.name) || m.fromName).slice(0, 200),
          customer_handle: m.fromEmail,
          subject: m.subject.slice(0, 300),
          order_id: order?.id ?? null,
          created_at: m.receivedAt,
          last_message_at: m.receivedAt,
        })
        .select('id')
        .single();
      if (ins.error) continue;
      conv = ins.data;
    }
    const { error } = await db.from('ec_conversation_messages').insert({
      business_id: businessId,
      conversation_id: conv!.id,
      direction: 'in',
      body: m.text || '(no text)',
      sender_name: m.fromName.slice(0, 200),
      external_id: m.externalId,
      status: 'received',
      created_at: m.receivedAt,
    });
    if (!error) added++;
  }
  return added;
}

/** Sends a reply in a conversation from the owner's account. */
export async function sendReply(db: SupabaseClient, businessId: string, conversationId: string, body: string, businessName: string) {
  const account = await emailAccount(db, businessId);
  if (!account) throw new Error('Connect Gmail or Outlook first (More › Integrations).');
  const { data: c } = await db.from('ec_conversations').select('customer_handle, subject, channel').eq('id', conversationId).single();
  if (!c) throw new Error('That conversation wasn’t found.');
  if (c.channel !== 'email') throw new Error('Replies on this channel are coming soon.');
  const subject = /^re:/i.test(c.subject) ? c.subject : `Re: ${c.subject || 'your order'}`;
  await sendFromAccount(db, account, { to: c.customer_handle, subject, body, fromName: businessName, attachment: null });
}

/** Fills {first_name}, {business_name}, {discount_code}, {product} and appends the unsubscribe line. */
export function flowEmail(t: { subject: string; message: string; firstName: string; businessName: string; discountCode: string; product: string; unsubscribeUrl: string | null }) {
  const fill = (x: string) =>
    x
      .replace(/\{first_name\}/g, t.firstName || 'there')
      .replace(/\{business_name\}/g, t.businessName)
      .replace(/\{discount_code\}/g, t.discountCode)
      .replace(/\{product\}/g, t.product || 'it');
  const body = `${fill(t.message).trim()}${t.unsubscribeUrl ? `\n\n—\nDon’t want these emails? Unsubscribe: ${t.unsubscribeUrl}` : ''}`;
  return { subject: fill(t.subject).trim(), body };
}
