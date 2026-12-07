// Supabase Edge Function: the data behind NexGain Bookings' public booking page.
//
// The page itself (docs/book/index.html) is a plain web page hosted on GitHub
// Pages, so customers book in any phone or computer browser without the app.
// It holds no data and no keys; it asks this function, which calls the
// public.booking_* database functions with the server key. Those only ever
// return what a customer may see (never other bookings or private details).
//
// Booking (link: .../book/?b=<business link name>)
//   GET  ?b=slug                                     -> business, services, staff
//   GET  ?b=slug&service=&staff=&from=YYYY-MM-DD&days=N -> days with free times
//   GET  ?b=slug&service=&staff=&day=YYYY-MM-DD     -> free times that day
//   POST { action: 'book', b, service, staff, start, name, phone, email, notes, offers? }
//   (offers: the customer ticked "Happy to receive reminders and offers";
//    terms + termsVersion: they ticked "I agree to the deposit & cancellation
//    policy and NexGain's Booking Terms", saved in terms_acceptances)
// Changing or cancelling (link in the confirmation email: .../book/?m=<secret code>)
//   GET  ?m=code                                     -> the booking
//   GET  ?m=code&from=&days= / ?m=code&day=          -> free times to move to
//   POST { action: 'cancel', m } / { action: 'reschedule', m, start }
//   (staff = a staff id, or empty for "Anyone available")
// Deposits (Stripe Checkout, a direct charge on the business's own Stripe account)
//   'book' with a deposit -> { booking, checkoutUrl }: the page sends the customer to Stripe.
//   POST { action: 'pay', m }      -> { checkoutUrl } (try again after backing out)
//   POST { action: 'paid', m }     -> { booking } (back from Stripe: checks the payment)
//   POST { action: 'release', m }  -> { booking } (they gave up: frees the time)
//   Stripe also confirms each payment through the stripe-webhook function.
// Tyro deposits (when the owner chose Tyro): instead of checkoutUrl the reply has
//   tyro: { paySecret, liveMode } and the page shows Tyro's card form (Tyro.js),
//   then sends 'paid'. Tyro also confirms each payment through tyro-webhook.
//
// After booking (once any deposit is paid), moving or cancelling, the customer is
// emailed from the owner's connected Gmail or Outlook account (if one is connected).
//
// Setup: deploy as "booking-page" with "Verify JWT" OFF (customers aren't
// signed in). Optional secret BOOKING_PAGE_URL: the page's address, for the
// links in emails (default: the GitHub Pages address).
import { notifyCustomer, type View } from '../_shared/booking-notify.ts';
import { adminDb } from '../_shared/connections.ts';
import { checkDepositPaid, depositRow, refundDeposit, releaseUnpaid, startDepositCheckout } from '../_shared/booking-deposits.ts';

type Db = ReturnType<typeof adminDb>;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const TOKEN = /^[A-Za-z0-9_-]{32}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const pageUrl = () => (Deno.env.get('BOOKING_PAGE_URL')?.trim() || 'https://nexgain.github.io/nexgain/book/').replace(/\/?$/, '/');

const slugOf = (v: unknown) => (typeof v === 'string' && v.length <= 60 && SLUG.test(v.toLowerCase()) ? v.toLowerCase() : null);
const tokenOf = (v: unknown) => (typeof v === 'string' && TOKEN.test(v) ? v : null);
const uuidOf = (v: unknown) => (typeof v === 'string' && UUID.test(v) ? v : null);
const dayOf = (v: unknown) => (typeof v === 'string' && DAY.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);
const startOf = (v: unknown) => (typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const daysOf = (v: string | null) => Math.min(62, Math.max(1, Number.parseInt(v ?? '', 10) || 14));

const MESSAGES: Record<string, string> = {
  not_found: 'This booking page or booking could not be found.',
  service: 'That service is no longer available. Please choose another.',
  details: 'Please check your name, phone number and email address.',
  too_many: 'You already have several upcoming bookings here. Please contact the business to book more.',
  taken: 'Sorry, someone just booked that time. Please choose another time.',
  too_late: 'It’s too late to change this booking online. Please contact the business.',
  fee: 'Cancelling now has a cancellation fee. Please confirm to cancel.',
  payment: 'Sorry, we couldn’t open the deposit payment page. Please try again in a moment.',
  awaiting: 'This booking is still waiting for its deposit. Pay the deposit first, or start again.',
  expired: 'Sorry, the time to pay the deposit ran out, so the booking was cancelled. Please book again.',
};

// ---------- Deposits (all through _shared/booking-deposits.ts and _shared/stripe.ts) ----------

async function record(db: Db, bookingId: string, paymentStatus: string | null, reference: string | null, feeStatus: string | null) {
  await rpc(db, 'booking_record_payment', { p_booking: bookingId, p_payment_status: paymentStatus, p_payment_ref: reference ?? '', p_fee_status: feeStatus });
}

/** Stripe's payment page (or Tyro's card form) for a booking awaiting its deposit, or why there isn't one. */
async function checkoutFor(db: Db, token: string): Promise<{ checkoutUrl?: string; tyro?: { paySecret: string; liveMode: boolean }; paid?: boolean; error?: string }> {
  try {
    const r = await startDepositCheckout(db, token);
    if ('url' in r) return { checkoutUrl: r.url };
    if ('tyro' in r) return { tyro: r.tyro };
    if ('paid' in r || 'processing' in r) return { paid: true };
    return { error: r.error };
  } catch (e) {
    console.error('booking-page checkout:', e instanceof Error ? e.message : e);
    return { error: 'payment' };
  }
}

/**
 * After a customer cancels: cancelled before the notice period = the whole deposit
 * back (automatically). Later = the business keeps it; a cancellation fee bigger
 * than the deposit leaves the rest to collect.
 */
async function settleCancellation(db: Db, view: View & { refundIfCancelledNow?: number | string }, fee: number) {
  const row = await depositRow(db, { token: view.token });
  if (!row) return;
  const paid = row.payment_status === 'paid' ? Number(row.deposit_amount) - Number(row.deposit_refunded) : 0;
  const refund = Number(view.refundIfCancelledNow ?? 0);
  if (refund > 0) {
    try {
      const r = await refundDeposit(db, row.id, refund, 'customer_cancelled_in_time');
      if (!r.ok) console.error('booking-page refund:', r.message);
    } catch (e) {
      console.error('booking-page refund:', e instanceof Error ? e.message : e);
    }
  }
  if (fee > 0) await record(db, row.id, null, null, paid >= fee ? 'charged' : 'pending');
}/** Who takes this business's deposits (for the booking page's wording): 'tyro' when the owner chose Tyro. */
async function depositProviderFor(db: Db, slug: string) {
  const { data: bs } = await db.from('booking_settings').select('business_id').eq('slug', slug).maybeSingle();
  if (!bs?.business_id) return 'stripe';
  const { data, error } = await db.from('tyro_connections').select('online_payments, location_id').eq('business_id', bs.business_id).maybeSingle();
  return !error && data?.online_payments && data.location_id ? 'tyro' : 'stripe';
}

// ---------- Staff photos ----------

type PageStaff = { id: string; name: string; photoPath?: string | null; photo?: string | null };

/**
 * Staff photos are private; the booking page gets a link to each bookable
 * person's photo that works for an hour. Nothing else about staff is shared.
 */
async function withPhotos(db: Db, page: { staff?: PageStaff[] }) {
  const staff = page.staff ?? [];
  const paths = staff.map((x) => x.photoPath).filter((x): x is string => !!x);
  let links: Record<string, string> = {};
  if (paths.length) {
    const { data } = await db.storage.from('employee-documents').createSignedUrls(paths, 3600);
    links = Object.fromEntries((data ?? []).filter((d) => d.signedUrl && d.path).map((d) => [d.path as string, d.signedUrl as string]));
  }
  return { ...page, staff: staff.map(({ photoPath, ...rest }) => ({ ...rest, photo: photoPath ? (links[photoPath] ?? null) : null })) };
}

// ---------- Requests ----------

async function rpc(db: Db, name: string, args: Record<string, unknown>) {
  const { data, error } = await db.rpc(name, args);
  if (error) {
    console.error(`booking-page ${name}:`, error.message);
    throw new Error('rpc');
  }
  return data;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const db = adminDb();
  try {
    if (req.method === 'GET') {
      const q = new URL(req.url).searchParams;
      // Unpaid deposit holds that ran out free their times first.
      if (q.get('day') || q.get('from')) await rpc(db, 'booking_release_expired', {});
      const token = tokenOf(q.get('m'));
      const slug = slugOf(q.get('b'));
      const day = dayOf(q.get('day'));
      const from = dayOf(q.get('from'));

      if (token) {
        if (day) return reply(200, { slots: await rpc(db, 'booking_slots_for_token', { p_token: token, p_day: day }) });
        if (from) return reply(200, { days: await rpc(db, 'booking_days_for_token', { p_token: token, p_from: from, p_days: daysOf(q.get('days')) }) });
        const view = await rpc(db, 'booking_by_token', { p_token: token });
        return view ? reply(200, { booking: view }) : reply(404, { error: 'not_found', message: MESSAGES.not_found });
      }
      if (!slug) return reply(404, { error: 'not_found', message: MESSAGES.not_found });
      const service = uuidOf(q.get('service'));
      const staff = uuidOf(q.get('staff'));
      if (service && day) return reply(200, { slots: await rpc(db, 'booking_slots', { p_slug: slug, p_service: service, p_staff: staff, p_day: day }) });
      if (service && from) {
        return reply(200, {
          days: await rpc(db, 'booking_days', { p_slug: slug, p_service: service, p_staff: staff, p_from: from, p_days: daysOf(q.get('days')) }),
        });
      }
      const page = await rpc(db, 'booking_page', { p_slug: slug });
      if (!page) return reply(404, { error: 'not_found', message: MESSAGES.not_found });
      return reply(200, { ...(await withPhotos(db, page)), depositWith: await depositProviderFor(db, slug) });
    }

    if (req.method !== 'POST') return reply(405, { error: 'method', message: 'Method not allowed.' });
    const body = await req.json().catch(() => ({}));
    const action = typeof body.action === 'string' ? body.action : '';

    // ---- Deposits: pay (again), back from Stripe, or give up ----
    if (action === 'pay' || action === 'paid' || action === 'release') {
      const token = tokenOf(body.m);
      if (!token) return reply(404, { error: 'not_found', message: MESSAGES.not_found });
      if (action === 'pay') {
        const r = await checkoutFor(db, token);
        if (r.checkoutUrl) return reply(200, { checkoutUrl: r.checkoutUrl });
        if (r.tyro) {
          const view = await rpc(db, 'booking_by_token', { p_token: token });
          return reply(200, { booking: view, tyro: r.tyro });
        }
        if (!r.paid && r.error !== 'not_awaiting') return reply(409, { error: r.error, message: MESSAGES.payment });
      } else if (action === 'paid') {
        await checkDepositPaid(db, token).catch((e) => console.error('booking-page paid:', e instanceof Error ? e.message : e));
      } else {
        await releaseUnpaid(db, token).catch((e) => console.error('booking-page release:', e instanceof Error ? e.message : e));
      }
      const view = await rpc(db, 'booking_by_token', { p_token: token });
      return view ? reply(200, { booking: view }) : reply(404, { error: 'not_found', message: MESSAGES.not_found });
    }

    let result: { booking?: View; error?: string; fee?: number | string };
    let kind: 'booked' | 'moved' | 'cancelled';
    if (action === 'book') {
      const slug = slugOf(body.b);
      const service = uuidOf(body.service);
      const start = startOf(body.start);
      if (!slug || !service || !start) return reply(400, { error: 'details', message: 'Please choose a service and a time.' });
      result = await rpc(db, 'booking_create', {
        p_slug: slug,
        p_service: service,
        p_staff: uuidOf(body.staff),
        p_start: start,
        p_name: text(body.name, 100),
        p_phone: text(body.phone, 30),
        p_email: text(body.email, 200),
        p_notes: text(body.notes, 1000),
      });
      kind = 'booked';
    } else if (action === 'cancel' || action === 'reschedule') {
      const token = tokenOf(body.m);
      if (!token) return reply(404, { error: 'not_found', message: MESSAGES.not_found });
      // Still waiting for its deposit: nothing to change yet.
      const waiting = await depositRow(db, { token });
      if (waiting && waiting.status === 'confirmed' && waiting.payment_status === 'pending' && Number(waiting.deposit_amount) > 0) {
        return reply(409, { error: 'awaiting', message: MESSAGES.awaiting });
      }
      if (action === 'cancel') {
        result = await rpc(db, 'booking_cancel', { p_token: token, p_accept_fee: body.acceptFee === true });
        kind = 'cancelled';
      } else {
        const start = startOf(body.start);
        if (!start) return reply(400, { error: 'details', message: 'Please choose a new time.' });
        result = await rpc(db, 'booking_reschedule', { p_token: token, p_start: start });
        kind = 'moved';
      }
    } else {
      return reply(400, { error: 'action', message: 'Unknown action.' });
    }

    if (!result?.booking) {
      const error = result?.error ?? 'not_found';
      return reply(error === 'not_found' ? 404 : 409, {
        error,
        message: MESSAGES[error] ?? MESSAGES.not_found,
        ...(error === 'fee' ? { fee: Number(result?.fee ?? 0) } : {}),
      });
    }
    let booking = result.booking as View & { awaitingDeposit?: boolean };
    // Confirmations always go to the email (and the mobile, once texts are set up).
    if (kind === 'booked') {
      // "Happy to receive reminders and offers": only when the customer ticked it (unticked by default).
      const offers = body.offers === true;
      await db
        .from('bookings')
        .update({ confirm_by: 'both', ...(offers ? { marketing_consent: true, marketing_consent_at: new Date().toISOString() } : {}) })
        .eq('manage_token', booking.token);
      booking = { ...booking, confirmBy: 'both' };
      // The Booking Terms version they agreed to, with the booking (a record for the business).
      // Never stops the booking if it can't be saved (e.g. before the terms database update is run).
      if (body.terms === true) {
        const { data: row } = await db.from('bookings').select('id, business_id').eq('manage_token', booking.token).maybeSingle();
        if (row) {
          const version = /^[0-9A-Za-z.-]{1,20}$/.test(text(body.termsVersion, 20)) ? text(body.termsVersion, 20) : '1.0';
          const { error: termsError } = await db.from('terms_acceptances').insert({
            role: 'booking_client',
            document: 'booking_terms',
            version,
            business_id: row.business_id,
            booking_id: row.id,
            client_email: text(body.email, 200) || null,
          });
          if (termsError) console.warn('booking-page terms:', termsError.message);
        }
      }
    }
    // With a deposit: the booking holds the time, and the customer pays on Stripe's
    // page. The confirmation goes once Stripe says it's paid (not now).
    if (kind === 'booked' && booking.awaitingDeposit) {
      const r = await checkoutFor(db, booking.token);
      if (r.checkoutUrl) return reply(200, { booking, checkoutUrl: r.checkoutUrl });
      // Tyro: the booking page shows Tyro's card form (the time is held meanwhile).
      if (r.tyro) return reply(200, { booking, tyro: r.tyro });
      // Couldn't open the payment page: free the time so they can try again.
      await db
        .from('bookings')
        .update({ status: 'cancelled', cancelled_at: new Date().toISOString(), cancelled_by: 'customer', payment_status: 'failed', hold_until: null })
        .eq('manage_token', booking.token)
        .eq('payment_status', 'pending');
      return reply(402, { error: 'payment', message: MESSAGES.payment });
    }
    if (kind === 'cancelled') {
      await settleCancellation(db, booking, Number(result.fee ?? 0));
      booking = (await rpc(db, 'booking_by_token', { p_token: booking.token })) ?? booking;
    }
    const sent = await notifyCustomer(db, booking.token, kind, booking);
    return reply(200, { booking, emailed: sent.email, texted: sent.sms });
  } catch {
    return reply(500, { error: 'server', message: 'Something went wrong. Please try again.' });
  }
});
