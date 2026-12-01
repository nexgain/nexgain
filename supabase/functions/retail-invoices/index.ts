// Supabase Edge Function: finds invoices from a NexGain Retail owner's
// suppliers in their connected email (Gmail or Outlook), reads them with
// Claude (Anthropic's AI) and saves them for the Invoices section.
//
// POST {}  (the owner, signed in)
//   -> 200 { status: "ok", found, checked }        found = new invoices saved
//   -> 200 { status: "not_connected" }             no Gmail / Outlook connected
//   -> 200 { status: "needs_permission", email }   connected, but without "read" access (reconnect with invoices on)
//   -> 200 { status: "no_suppliers" }              no supplier has an email address to match
//   -> 503 { error: "not_set_up", message }        ANTHROPIC_API_KEY isn't set
//
// What it does, for each connected inbox:
//   1. Emails from the last 90 days, from a supplier saved in the app (matched
//      by their email address), with an attachment. Each email is read once.
//   2. The first PDF or photo attached is read by the AI: is it an invoice,
//      the invoice number, amount, invoice and due dates, the order number it
//      mentions, and how to pay (bank details, PayID, BPAY or a payment link).
//   3. The file is saved in business-files/<business>/invoices/, the invoice is
//      linked to the matching stock order (the PO number it mentions, or the
//      supplier's latest order), and the owner gets a notification.
// It only ever reads. NexGain never pays anything: the owner chooses to pay.
//
// Secrets: ANTHROPIC_API_KEY (as read-receipt), plus the Google / Microsoft ones (see _shared/connections.ts).
// Setup: deploy as "retail-invoices" with "Verify JWT" ON (the default).
import Anthropic from 'npm:@anthropic-ai/sdk@1';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import {
  ACCOUNT_COLUMNS,
  adminDb,
  CORS,
  decrypt,
  encrypt,
  expiresAt,
  ownerBusinessId,
  ReconnectNeeded,
  reply,
  requestTokens,
  toBase64,
  workingAccessToken,
  type AccountRow,
} from '../_shared/connections.ts';

const LOOK_BACK_DAYS = 90;
/** New emails read per run (each is one AI reading); the rest are read next time. */
const MAX_NEW_PER_RUN = 8;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MICROSOFT_READ_SCOPES = 'openid email offline_access User.Read Mail.Send Mail.Read';

type Supplier = { id: string; name: string; email: string };
type Found = {
  messageId: string;
  fromEmail: string;
  subject: string;
  receivedAt: string;
  text: string;
  file: { name: string; mime: string; bytes: Uint8Array } | null;
};

class NeedsPermission extends Error {}

const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: 'null' }] });

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['is_invoice', 'supplier_name', 'invoice_number', 'total', 'currency', 'invoice_date', 'due_date', 'order_references', 'payment'],
  properties: {
    is_invoice: { type: 'boolean', description: 'true only if this is an invoice or bill asking to be paid (not a quote, statement, receipt for something already paid, or order confirmation)' },
    supplier_name: nullable({ type: 'string', description: 'The business that sent the invoice, as printed' }),
    invoice_number: nullable({ type: 'string', description: 'The invoice number, e.g. INV-1042' }),
    total: nullable({ type: 'number', description: 'The total amount to pay, including tax' }),
    currency: nullable({ type: 'string', description: 'Three-letter currency code, e.g. AUD' }),
    invoice_date: nullable({ type: 'string', description: 'YYYY-MM-DD' }),
    due_date: nullable({ type: 'string', description: 'YYYY-MM-DD. If only payment terms are given (e.g. 14 days), work it out from the invoice date' }),
    order_references: { type: 'array', items: { type: 'string' }, description: 'Purchase order numbers mentioned, e.g. PO-0007' },
    payment: {
      type: 'object',
      additionalProperties: false,
      required: ['account_name', 'bank_name', 'bsb', 'account_number', 'payid', 'bpay_biller', 'bpay_reference', 'iban', 'swift', 'reference', 'link', 'other'],
      properties: {
        account_name: nullable({ type: 'string' }),
        bank_name: nullable({ type: 'string' }),
        bsb: nullable({ type: 'string', description: 'Australian BSB, 6 digits' }),
        account_number: nullable({ type: 'string' }),
        payid: nullable({ type: 'string' }),
        bpay_biller: nullable({ type: 'string', description: 'BPAY biller code' }),
        bpay_reference: nullable({ type: 'string', description: 'BPAY reference number' }),
        iban: nullable({ type: 'string' }),
        swift: nullable({ type: 'string' }),
        reference: nullable({ type: 'string', description: 'The reference to put on the payment' }),
        link: nullable({ type: 'string', description: 'A https link to pay the invoice online, if there is one' }),
        other: nullable({ type: 'string', description: 'Any other payment instructions, briefly' }),
      },
    },
  },
};

const SYSTEM = `You read invoices that suppliers and manufacturers send to a small clothing / retail shop.
Read only what is printed: never guess bank details, amounts or dates. Use null for anything not shown.
Payment links must be the exact https address printed or given in the email; otherwise null.`;

type Reading = {
  is_invoice: boolean;
  supplier_name: string | null;
  invoice_number: string | null;
  total: number | null;
  currency: string | null;
  invoice_date: string | null;
  due_date: string | null;
  order_references: string[];
  payment: Record<string, string | null>;
};

const clean = (s: string | null | undefined, max: number) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const validDate = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : null);
const money = (n: number | null) => (typeof n === 'number' && Number.isFinite(n) && n >= 0 && n < 100_000_000 ? Math.round(n * 100) / 100 : null);
/** "15 Dec 2026" for "2026-12-15". */
const dayText = (key: string) => new Date(`${key}T00:00:00Z`).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const fromBase64Url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const emailOf = (from: string) => (from.match(/<([^>]+)>/)?.[1] ?? from).trim().toLowerCase();
const fileKind = (mime: string, name: string) =>
  /pdf/i.test(mime) || /\.pdf$/i.test(name) ? 'pdf' : /^image\/(jpe?g|png)$/i.test(mime) || /\.(jpe?g|png)$/i.test(name) ? 'image' : null;

// ---------------------------------------------------------------------------
// Reading the inbox
// ---------------------------------------------------------------------------

/** A token that can read mail. Microsoft: asked for with Mail.Read (only works once the owner allowed it). */
async function readToken(db: SupabaseClient, row: AccountRow): Promise<string> {
  if (row.provider === 'google') return workingAccessToken(db, row);
  const tokens = await requestTokens('microsoft', {
    grant_type: 'refresh_token',
    refresh_token: await decrypt(row.refresh_token_encrypted),
    scope: MICROSOFT_READ_SCOPES,
  });
  if (tokens.error || !tokens.access_token) {
    // Not allowed to read yet (consent needed): keep the connection, ask the owner to allow it.
    if (/consent|AADSTS65001|scope/i.test(`${tokens.error} ${tokens.error_description ?? ''}`)) throw new NeedsPermission();
    if (tokens.error === 'invalid_grant') throw new ReconnectNeeded();
    throw new Error(`Microsoft refresh failed: ${tokens.error}`);
  }
  await db
    .from('connected_accounts')
    .update({
      access_token_encrypted: await encrypt(tokens.access_token),
      access_token_expires_at: expiresAt(tokens),
      ...(tokens.refresh_token ? { refresh_token_encrypted: await encrypt(tokens.refresh_token) } : {}),
    })
    .eq('id', row.id);
  return tokens.access_token;
}

async function api(url: string, token: string) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 401 || res.status === 403) {
    const detail = await res.text().catch(() => '');
    if (/insufficient|scope|permission|accessdenied|forbidden/i.test(detail) || res.status === 403) throw new NeedsPermission();
    throw new ReconnectNeeded();
  }
  if (!res.ok) throw new Error(`${url.split('?')[0]}: ${res.status}`);
  return res.json();
}

/** Gmail: ids of supplier emails with attachments, newest first. */
async function gmailIds(token: string, emails: string[]) {
  const ids: string[] = [];
  for (let i = 0; i < emails.length; i += 15) {
    const from = emails.slice(i, i + 15).join(' OR ');
    const q = `from:(${from}) has:attachment newer_than:${LOOK_BACK_DAYS}d`;
    const body = await api(`https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=50&q=${encodeURIComponent(q)}`, token);
    for (const m of body.messages ?? []) ids.push(m.id);
  }
  return ids;
}

type GmailPart = { mimeType?: string; filename?: string; body?: { attachmentId?: string; size?: number; data?: string }; parts?: GmailPart[] };

async function gmailMessage(token: string, id: string): Promise<Found> {
  const m = await api(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=full`, token);
  const header = (name: string) => (m.payload?.headers ?? []).find((h: { name: string }) => h.name.toLowerCase() === name)?.value ?? '';
  const parts: GmailPart[] = [];
  const walk = (p: GmailPart) => {
    parts.push(p);
    (p.parts ?? []).forEach(walk);
  };
  if (m.payload) walk(m.payload);
  const attachment = parts.find((p) => p.filename && p.body?.attachmentId && fileKind(p.mimeType ?? '', p.filename) && (p.body.size ?? 0) <= MAX_FILE_BYTES);
  let file: Found['file'] = null;
  if (attachment) {
    const a = await api(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}/attachments/${attachment.body!.attachmentId}`, token);
    file = { name: attachment.filename!, mime: attachment.mimeType ?? 'application/pdf', bytes: fromBase64Url(a.data) };
  }
  // The plain text of the email (payment links are often in it).
  const textPart = parts.find((p) => p.mimeType === 'text/plain' && p.body?.data);
  const text = textPart ? new TextDecoder().decode(fromBase64Url(textPart.body!.data!)) : (m.snippet ?? '');
  return {
    messageId: id,
    fromEmail: emailOf(header('from')),
    subject: header('subject'),
    receivedAt: new Date(Number(m.internalDate) || Date.now()).toISOString(),
    text: text.slice(0, 4000),
    file,
  };
}

/** Outlook: supplier emails with attachments, newest first. */
async function outlookMessages(token: string, emails: Set<string>) {
  const since = new Date(Date.now() - LOOK_BACK_DAYS * 86_400_000).toISOString();
  const filter = encodeURIComponent(`receivedDateTime ge ${since} and hasAttachments eq true`);
  const body = await api(
    `https://graph.microsoft.com/v1.0/me/messages?$filter=${filter}&$orderby=receivedDateTime desc&$top=100&$select=id,subject,from,receivedDateTime,body`,
    token,
  );
  return ((body.value ?? []) as { id: string; subject: string; from?: { emailAddress?: { address?: string } }; receivedDateTime: string; body?: { content?: string } }[])
    .filter((m) => emails.has((m.from?.emailAddress?.address ?? '').toLowerCase()));
}

async function outlookFile(token: string, id: string): Promise<Found['file']> {
  const body = await api(`https://graph.microsoft.com/v1.0/me/messages/${id}/attachments`, token);
  const a = ((body.value ?? []) as { '@odata.type': string; name: string; contentType: string; size: number; contentBytes?: string }[]).find(
    (x) => x['@odata.type'] === '#microsoft.graph.fileAttachment' && x.contentBytes && x.size <= MAX_FILE_BYTES && fileKind(x.contentType, x.name),
  );
  return a ? { name: a.name, mime: a.contentType, bytes: Uint8Array.from(atob(a.contentBytes!), (c) => c.charCodeAt(0)) } : null;
}

// ---------------------------------------------------------------------------
// Reading an invoice
// ---------------------------------------------------------------------------

async function readInvoice(client: Anthropic, found: Found): Promise<Reading> {
  const kind = fileKind(found.file!.mime, found.file!.name)!;
  const data = toBase64(found.file!.bytes);
  const fileBlock =
    kind === 'pdf'
      ? ({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } } as const)
      : ({ type: 'image', source: { type: 'base64', media_type: /png/i.test(found.file!.mime) ? 'image/png' : 'image/jpeg', data } } as const);
  const response = await client.beta.messages.create({
    model: 'claude-opus-5-5',
    max_tokens: 8000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    system: SYSTEM,
    messages: [
      {
        role: 'user',
        content: [
          fileBlock,
          { type: 'text', text: `The email it came with. Subject: ${found.subject}\n\n${found.text}\n\nRead the attached file.` },
        ],
      },
    ],
  });
  if (response.stop_reason === 'refusal' || response.stop_reason === 'max_tokens') throw new Error(`stop_reason ${response.stop_reason}`);
  const text = response.content.find((b) => b.type === 'text');
  return JSON.parse(text && text.type === 'text' ? text.text : '{}') as Reading;
}

function paymentOf(p: Record<string, string | null> | undefined) {
  const out: Record<string, string> = {};
  const map: [string, string, number][] = [
    ['account_name', 'accountName', 100],
    ['bank_name', 'bankName', 100],
    ['bsb', 'bsb', 10],
    ['account_number', 'accountNumber', 40],
    ['payid', 'payId', 100],
    ['bpay_biller', 'bpayBiller', 20],
    ['bpay_reference', 'bpayRef', 40],
    ['iban', 'iban', 40],
    ['swift', 'swift', 20],
    ['reference', 'reference', 60],
    ['other', 'other', 300],
  ];
  for (const [from, to, max] of map) {
    const v = clean(p?.[from], max);
    if (v) out[to] = v;
  }
  // Only a real https link.
  const link = clean(p?.link, 500);
  if (/^https:\/\/[^\s]+$/i.test(link)) out.link = link;
  return out;
}

// ---------------------------------------------------------------------------

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed.' });

  try {
    const db = adminDb();
    const businessId = await ownerBusinessId(req, db);
    if (!businessId) return reply(403, { error: 'Only a business owner can check invoices.' });
    const { data: biz } = await db.from('businesses').select('id, owner_id, system_type').eq('id', businessId).single();
    if (biz?.system_type !== 'retail') return reply(403, { error: 'Supplier invoices are part of NexGain Retail.' });

    const { data: supplierRows } = await db.from('suppliers').select('id, name, email').eq('business_id', businessId);
    const suppliers = ((supplierRows ?? []) as Supplier[]).filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.email.trim()));
    if (suppliers.length === 0) return reply(200, { status: 'no_suppliers' });
    const byEmail = new Map(suppliers.map((s) => [s.email.trim().toLowerCase(), s]));

    const { data: accountRows } = await db.from('connected_accounts').select(ACCOUNT_COLUMNS).eq('business_id', businessId).in('provider', ['google', 'microsoft']);
    const accounts = (accountRows ?? []) as AccountRow[];
    if (accounts.length === 0) return reply(200, { status: 'not_connected' });

    const apiKey = Deno.env.get('ANTHROPIC_API_KEY')?.trim();
    if (!apiKey) {
      console.error('retail-invoices: ANTHROPIC_API_KEY not set');
      return reply(503, { error: 'not_set_up', message: 'Invoice reading isn’t set up yet.' });
    }
    const client = new Anthropic({ apiKey });

    let found = 0;
    let checked = 0;
    let needsPermission: string | null = null;

    for (const account of accounts) {
      let token: string;
      try {
        token = await readToken(db, account);
      } catch (e) {
        if (e instanceof NeedsPermission) needsPermission = account.account_email;
        else if (!(e instanceof ReconnectNeeded)) console.error('retail-invoices token:', e instanceof Error ? e.message : e);
        continue;
      }

      // Emails already read (invoice or not) are skipped.
      const { data: seenRows } = await db.from('supplier_invoices').select('message_id').eq('business_id', businessId).eq('provider', account.provider);
      const seen = new Set((seenRows ?? []).map((r: { message_id: string }) => r.message_id));

      const todo: (() => Promise<Found>)[] = [];
      try {
        if (account.provider === 'google') {
          for (const id of await gmailIds(token, [...byEmail.keys()])) if (!seen.has(id)) todo.push(() => gmailMessage(token, id));
        } else {
          for (const m of await outlookMessages(token, new Set(byEmail.keys()))) {
            if (seen.has(m.id)) continue;
            todo.push(async () => ({
              messageId: m.id,
              fromEmail: (m.from?.emailAddress?.address ?? '').toLowerCase(),
              subject: m.subject ?? '',
              receivedAt: m.receivedDateTime,
              text: (m.body?.content ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 4000),
              file: await outlookFile(token, m.id),
            }));
          }
        }
      } catch (e) {
        if (e instanceof NeedsPermission) needsPermission = account.account_email;
        else console.error('retail-invoices list:', e instanceof Error ? e.message : e);
        continue;
      }

      for (const load of todo.slice(0, MAX_NEW_PER_RUN)) {
        checked++;
        let message: Found;
        try {
          message = await load();
        } catch (e) {
          console.error('retail-invoices message:', e instanceof Error ? e.message : e);
          continue;
        }
        const supplier = byEmail.get(message.fromEmail) ?? null;
        const base = {
          business_id: businessId,
          supplier_id: supplier?.id ?? null,
          provider: account.provider,
          message_id: message.messageId,
          from_email: message.fromEmail.slice(0, 200),
          subject: clean(message.subject, 300),
          received_at: message.receivedAt,
        };
        if (!message.file) {
          await db.from('supplier_invoices').upsert({ ...base, is_invoice: false, seen: true }, { onConflict: 'business_id,provider,message_id', ignoreDuplicates: true });
          continue;
        }

        let reading: Reading;
        try {
          reading = await readInvoice(client, message);
        } catch (e) {
          if (e instanceof Anthropic.AuthenticationError) return reply(503, { error: 'not_set_up', message: 'Invoice reading isn’t set up properly (the AI key wasn’t accepted).' });
          console.error('retail-invoices read:', e instanceof Error ? e.message : e);
          // Tried again next time.
          continue;
        }
        if (!reading.is_invoice) {
          await db.from('supplier_invoices').upsert({ ...base, is_invoice: false, seen: true }, { onConflict: 'business_id,provider,message_id', ignoreDuplicates: true });
          continue;
        }

        // The file, saved privately with the business's other files.
        const kind = fileKind(message.file.mime, message.file.name)!;
        const safeName = message.file.name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80) || `invoice.${kind === 'pdf' ? 'pdf' : 'jpg'}`;
        const path = `${businessId}/invoices/${Date.now()}-${safeName}`;
        const { error: uploadError } = await db.storage.from('business-files').upload(path, message.file.bytes, { contentType: message.file.mime });
        if (uploadError) console.error('retail-invoices upload:', uploadError.message);

        // The stock order it's for: a PO number it mentions, or the supplier's latest order before it arrived.
        const refs = [...new Set([...(reading.order_references ?? []), ...(`${message.subject} ${message.text}`.match(/PO-\d{3,}/gi) ?? [])].map((r) => r.toUpperCase().replace(/\s+/g, '')))];
        let orderId: string | null = null;
        if (refs.length > 0) {
          const { data } = await db.from('purchase_orders').select('id').eq('business_id', businessId).in('number', refs).limit(1);
          orderId = data?.[0]?.id ?? null;
        }
        if (!orderId && supplier) {
          const { data } = await db
            .from('purchase_orders')
            .select('id')
            .eq('business_id', businessId)
            .eq('supplier_id', supplier.id)
            .in('status', ['sent', 'pending', 'delivered'])
            .lte('created_at', message.receivedAt)
            .order('created_at', { ascending: false })
            .limit(1);
          orderId = data?.[0]?.id ?? null;
        }

        const amount = money(reading.total);
        const due = validDate(reading.due_date);
        const { data: saved, error } = await db
          .from('supplier_invoices')
          .upsert(
            {
              ...base,
              order_id: orderId,
              is_invoice: true,
              supplier_name: clean(reading.supplier_name, 120) || supplier?.name || '',
              invoice_number: clean(reading.invoice_number, 60),
              amount,
              currency: clean(reading.currency, 3).toUpperCase(),
              invoice_date: validDate(reading.invoice_date),
              due_date: due,
              payment: paymentOf(reading.payment),
              file_path: uploadError ? null : path,
              file_type: uploadError ? null : kind,
            },
            { onConflict: 'business_id,provider,message_id', ignoreDuplicates: true },
          )
          .select('id')
          .maybeSingle();
        if (error) {
          console.error('retail-invoices save:', error.message);
          continue;
        }
        if (!saved) continue;
        found++;

        // Tell the owner (Notifications, with the unread badge).
        const name = supplier?.name || clean(reading.supplier_name, 120) || 'A supplier';
        const summary = [clean(reading.invoice_number, 60), amount !== null ? `$${amount.toFixed(2)}` : '', due ? `due ${dayText(due)}` : ''].filter(Boolean).join(' · ');
        await db.from('notifications').insert({
          business_id: businessId,
          recipient_id: biz.owner_id,
          audience: 'owner',
          type: 'supplier_invoice',
          title: `New invoice from ${name}`,
          summary: summary || message.subject.slice(0, 120),
          body: `${name} sent an invoice${amount !== null ? ` for $${amount.toFixed(2)}` : ''}. Open it to see the invoice and how to pay. NexGain never pays anything for you.`,
          details: [
            ...(reading.invoice_number ? [{ label: 'Invoice', value: clean(reading.invoice_number, 60) }] : []),
            ...(due ? [{ label: 'Due', value: dayText(due) }] : []),
          ],
          related_id: saved.id,
        });
      }
    }

    if (found === 0 && checked === 0 && needsPermission) return reply(200, { status: 'needs_permission', email: needsPermission });
    return reply(200, { status: 'ok', found, checked, ...(needsPermission ? { needsPermission } : {}) });
  } catch (e) {
    console.error('retail-invoices:', e instanceof Error ? e.message : e);
    return reply(500, { error: 'failed', message: 'Couldn’t check your email for invoices. Please try again.' });
  }
});
