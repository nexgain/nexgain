// Supabase Edge Function: permanently deletes the signed-in person's account
// (Delete Account on the More page, owners and employees, all five systems).
//
// POST { confirm: "DELETE" }  -> 200 { deleted: true, role }
//
// 1. Works out who is asking from their login token (never from anything they
//    send), and refuses unless they typed DELETE.
// 2. Owners first: NexGain's own subscription is cancelled straight away and
//    the saved cards removed (when billing is set up), and everything they
//    linked is disconnected (email, bank data, Square / card machine, the
//    bookings Stripe link). If any of this fails, NOTHING is deleted and the
//    person stays logged in.
// 3. One database step (delete_account_as_service in
//    supabase/migrations/20261211000000_delete_account.sql) deletes the
//    business or the employee's details AND the login together: all or nothing.
// 4. Their files in Storage are removed. (The account is already gone by now;
//    a file that can't be removed is logged, never shown as a failure.)
//
// The service role key is only ever used here, on the server.
// Setup: deploy as "delete-account" with "Verify JWT" ON (the default).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import { BANK_PROVIDERS, CONNECTION_COLUMNS, type ConnectionRow } from '../_shared/banks.ts';
import { adminDb, CORS, decrypt, isProvider, PROVIDERS, reply } from '../_shared/connections.ts';
import { stripe } from '../_shared/stripe.ts';

type Folder = { bucket: string; prefix: string };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed.' });

  const db = adminDb();
  // 1. Who is asking: only the logged-in user, from their own token.
  const jwt = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  const { data: auth } = jwt ? await db.auth.getUser(jwt) : { data: { user: null } };
  const user = auth.user;
  if (!user) return reply(401, { error: 'not_signed_in', message: 'Please log in again, then try again.' });
  const body = await req.json().catch(() => ({}));
  if (String(body.confirm ?? '').trim().toUpperCase() !== 'DELETE') {
    return reply(400, { error: 'not_confirmed', message: 'Type DELETE to confirm.' });
  }

  const { data: business } = await db.from('businesses').select('*').eq('owner_id', user.id).maybeSingle();

  // 2. Owners: stop billing and disconnect everything first (nothing is deleted if this fails).
  if (business) {
    try {
      await cancelNexgainBilling(business as Record<string, unknown>);
    } catch (e) {
      console.error('delete-account: billing', e instanceof Error ? e.message : e);
      return reply(502, { error: 'billing', message: 'We couldn’t cancel your NexGain subscription, so nothing was deleted. Please try again.' });
    }
    try {
      await disconnectEverything(db, business.id as string);
    } catch (e) {
      console.error('delete-account: disconnect', e instanceof Error ? e.message : e);
      return reply(502, { error: 'disconnect', message: 'We couldn’t disconnect your linked accounts (email, bank or card machine), so nothing was deleted. Please try again.' });
    }
  }

  // 3. The database and the login, together.
  const { data, error } = await db.rpc('delete_account_as_service', { p_user: user.id });
  if (error) {
    console.error('delete-account: database', error.message);
    const notReady = /could not find|does not exist|schema cache/i.test(error.message);
    return reply(500, {
      error: 'database',
      message: notReady
        ? 'Deleting accounts isn’t switched on yet (the database update hasn’t been run). Nothing was deleted.'
        : 'Something went wrong, so nothing was deleted. Please try again.',
    });
  }
  const result = data as { role: string; folders: Folder[] };
  // Owners: the team's message photos go with the business (Messages).
  if (result.role === 'owner' && business) result.folders = [...(result.folders ?? []), { bucket: 'message-images', prefix: business.id as string }];

  // 4. Their files (the account itself is already deleted).
  for (const folder of result.folders ?? []) {
    try {
      await emptyFolder(db, folder);
    } catch (e) {
      console.error(`delete-account: files left in ${folder.bucket}/${folder.prefix}`, e instanceof Error ? e.message : e);
    }
  }
  return reply(200, { deleted: true, role: result.role });
});

/**
 * NexGain's own subscription (being built). When the business has a Stripe
 * customer, every subscription is cancelled straight away (no refund: the
 * month already paid isn't refunded) and saved cards are removed, so Stripe
 * can never charge them again. Nothing to do until billing exists.
 */
async function cancelNexgainBilling(business: Record<string, unknown>) {
  const customer = typeof business.stripe_customer_id === 'string' ? business.stripe_customer_id : null;
  if (!customer) return;
  const subs = await stripe<{ data: { id: string; status: string }[] }>('GET', 'subscriptions', { customer, status: 'all', limit: 100 });
  for (const s of subs.data) {
    if (s.status === 'canceled' || s.status === 'incomplete_expired') continue;
    await stripe('DELETE', `subscriptions/${s.id}`, { prorate: false, invoice_now: false });
  }
  const cards = await stripe<{ data: { id: string }[] }>('GET', 'payment_methods', { customer, limit: 100 });
  for (const pm of cards.data) await stripe('POST', `payment_methods/${pm.id}/detach`);
}

/** Bank data, connected email / Square accounts. (The bookings Stripe account belongs to the business; its link goes with the business.) */
async function disconnectEverything(db: SupabaseClient, businessId: string) {
  // The bank-data company: removing our customer there ends NexGain's access and deletes the bank data it holds.
  const { data: connection } = await db.from('bank_connections').select(CONNECTION_COLUMNS).eq('business_id', businessId).maybeSingle<ConnectionRow>();
  if (connection) {
    const provider = BANK_PROVIDERS[connection.provider];
    if (provider) await provider.deleteCustomer(connection.external_user_id);
  }
  // Google, Microsoft, Square: cancel NexGain's access where the provider allows it.
  const { data: accounts } = await db.from('connected_accounts').select('provider, refresh_token_encrypted, access_token_encrypted, external_id').eq('business_id', businessId);
  for (const row of (accounts ?? []) as { provider: string; refresh_token_encrypted: string; access_token_encrypted: string | null; external_id: string | null }[]) {
    if (!isProvider(row.provider)) continue;
    const revoke = PROVIDERS[row.provider].revoke;
    if (!revoke) continue;
    // Best effort, as on the Integrations page: the connection is deleted with the business either way.
    try {
      await revoke({
        refreshToken: await decrypt(row.refresh_token_encrypted),
        accessToken: row.access_token_encrypted ? await decrypt(row.access_token_encrypted) : null,
        externalId: row.external_id,
      });
    } catch (e) {
      console.warn(`delete-account: revoking ${row.provider} failed`, e instanceof Error ? e.message : e);
    }
  }
}

/** Removes every file under a folder (and its sub-folders) in a Storage bucket. */
async function emptyFolder(db: SupabaseClient, { bucket, prefix }: Folder) {
  const files: string[] = [];
  const walk = async (path: string, depth: number) => {
    if (depth > 6) return;
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await db.storage.from(bucket).list(path, { limit: 1000, offset });
      if (error) throw error;
      for (const item of data ?? []) {
        const full = `${path}/${item.name}`;
        // Folders have no id.
        if (item.id) files.push(full);
        else await walk(full, depth + 1);
      }
      if (!data || data.length < 1000) break;
    }
  };
  await walk(prefix, 0);
  for (let i = 0; i < files.length; i += 100) {
    const { error } = await db.storage.from(bucket).remove(files.slice(i, i + 100));
    if (error) throw error;
  }
}
