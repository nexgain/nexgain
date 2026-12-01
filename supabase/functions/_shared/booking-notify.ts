// The messages a booking customer gets: the confirmation (or change /
// cancellation) by email, and by text once texts are set up. Used by the
// booking-page function, and by stripe-webhook once a deposit is paid.
import { bookingPageUrl, EMAIL, money, whenText } from './booking-mail.ts';
import type { adminDb } from './connections.ts';
import { sendEmail, sendSms } from './messaging.ts';

type Db = ReturnType<typeof adminDb>;

export type View = {
  token: string;
  status: string;
  service: string;
  duration: number;
  price: number | null;
  staff: string;
  start: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  /** 'email', 'sms' or 'both' (how the customer wants to hear from us). */
  confirmBy?: 'email' | 'sms' | 'both';
  canChange?: boolean;
  cancelNoticeHours?: number;
  cancellationPolicy: string;
  depositAmount?: number | string;
  paymentStatus?: string;
  cancellationFee?: number | string;
  depositRefunded?: number | string;
  feePolicy?: { enabled: boolean; type: 'fixed' | 'percent'; value: number | string; hours: number };
  business: { name: string; timezone: string; phone: string; email: string; currency: string };
};

// ---------- Emails to the customer ----------

export type Kind = 'booked' | 'moved' | 'cancelled';

/** The deposit and cancellation terms, in one or two sentences. */
function policyLines(view: View) {
  const lines: string[] = [];
  const cur = view.business.currency;
  const fee = view.feePolicy;
  const deposit = Number(view.depositAmount ?? 0);
  if (fee?.enabled && Number(fee.value) > 0) {
    const amount = fee.type === 'percent' ? `${Number(fee.value)}% of the price` : money(Number(fee.value), cur);
    lines.push(`Cancelling less than ${fee.hours} hours before: a cancellation fee of ${amount}${deposit > 0 ? '. Your deposit isn’t refunded and goes towards it' : ''}.`);
  }
  if (view.cancelNoticeHours) {
    lines.push(`You can change or cancel online up to ${view.cancelNoticeHours} hours before${deposit > 0 ? ', and your deposit is refunded in full' : ''}.`);
  }
  if (view.cancellationPolicy.trim()) lines.push(view.cancellationPolicy.trim());
  return lines;
}

/** "$15.00 paid ($25.00 left to pay on the day)" / "$15.00 refunded" / null. */
function depositLine(view: View) {
  const deposit = Number(view.depositAmount ?? 0);
  if (deposit <= 0) return null;
  const cur = view.business.currency;
  const amount = money(deposit, cur);
  const refunded = Number(view.depositRefunded ?? 0);
  if (view.paymentStatus === 'refunded') return `${amount} refunded`;
  if (view.paymentStatus === 'paid') {
    if (refunded > 0) return `${amount} paid, ${money(refunded, cur)} refunded`;
    if (view.status === 'cancelled') return `${amount} paid (kept by the business)`;
    const rest = Math.max(Math.round((Number(view.price ?? 0) - deposit) * 100) / 100, 0);
    return `${amount} paid (${money(rest, cur)} left to pay on the day)`;
  }
  return null;
}

/** The email: business, service, staff, date, time, price, deposit, policy and the change/cancel link. */
export function emailMessage(kind: Kind, view: View) {
  const { day, time } = whenText(view.start, view.business.timezone);
  const b = view.business;
  const cur = b.currency;
  const subject =
    kind === 'cancelled'
      ? `Cancelled: your booking with ${b.name}`
      : kind === 'moved'
        ? `Changed: your booking with ${b.name} on ${day}`
        : `Confirmed: your booking with ${b.name} on ${day}`;
  const deposit = depositLine(view);
  const fee = Number(view.cancellationFee ?? 0);
  const lines = [
    `Hi ${view.customerName},`,
    '',
    kind === 'cancelled'
      ? `Your booking with ${b.name} has been cancelled.`
      : kind === 'moved'
        ? `Your booking with ${b.name} has been changed. Here are the new details.`
        : `Thanks for booking with ${b.name}. Here are your details.`,
    '',
    `Business: ${b.name}`,
    `Service: ${view.service} (${view.duration} minutes)`,
    `With: ${view.staff}`,
    `Date: ${day}`,
    `Time: ${time}`,
    ...(view.price !== null && kind !== 'cancelled' ? [`Price: ${money(Number(view.price), cur)}`] : []),
    ...(deposit ? [`Deposit: ${deposit}`] : []),
    ...(kind === 'cancelled' && fee > 0 ? [`Cancellation fee: ${money(fee, cur)}`] : []),
  ];
  if (kind !== 'cancelled') {
    const policy = policyLines(view);
    if (policy.length) lines.push('', 'Cancellation policy:', ...policy);
    lines.push('', `Change or cancel your booking: ${bookingPageUrl()}?m=${view.token}`);
  }
  lines.push('', 'Thanks,', b.name, ...(b.phone ? [`Phone: ${b.phone}`] : []), ...(b.email ? [`Email: ${b.email}`] : []));
  return { subject, body: lines.join('\n') };
}

/** The text message: the same, short. */
export function smsMessage(kind: Kind, view: View) {
  const { day, time } = whenText(view.start, view.business.timezone);
  const b = view.business;
  const cur = b.currency;
  const shortDay = day.replace(/ \d{4}$/, '');
  if (kind === 'cancelled') {
    const fee = Number(view.cancellationFee ?? 0);
    return `${b.name}: your ${view.service} on ${shortDay} at ${time} is cancelled.${fee > 0 ? ` Cancellation fee ${money(fee, cur)}.` : ''}`;
  }
  const price = view.price !== null ? ` ${money(Number(view.price), cur)}` : '';
  const deposit = depositLine(view);
  const fee = view.feePolicy?.enabled && Number(view.feePolicy.value) > 0 ? ` Late cancellation (under ${view.feePolicy.hours}h) fee applies.` : '';
  return (
    `${b.name}: ${kind === 'moved' ? 'booking changed' : 'booked'}! ${view.service} with ${view.staff}, ${shortDay} at ${time}.${price}` +
    `${deposit ? ` Deposit ${deposit}.` : ''}${fee} Change/cancel: ${bookingPageUrl()}?m=${view.token}`
  );
}

/**
 * Sends the customer their confirmation (or change / cancellation)
 * automatically by email, and by text to the mobile number they entered too
 * (texts only once Twilio is set up; until then they're skipped, at no cost).
 * Never stops the booking if it can't.
 */
export async function notifyCustomer(db: Db, token: string, kind: Kind, view: View) {
  const sent = { email: false, sms: false };
  try {
    const { data: bk } = await db.from('bookings').select('business_id').eq('manage_token', token).maybeSingle();
    if (!bk) return sent;
    if (EMAIL.test(view.customerEmail)) {
      const { subject, body } = emailMessage(kind, view);
      const r = await sendEmail(db, { businessId: bk.business_id, to: view.customerEmail, subject, text: body, fromName: view.business.name, replyTo: view.business.email });
      sent.email = r.sent;
    }
    if (view.customerPhone) {
      const { data: biz } = await db.from('businesses').select('country').eq('id', bk.business_id).maybeSingle();
      const r = await sendSms({ to: view.customerPhone, country: biz?.country ?? null, text: smsMessage(kind, view) });
      sent.sms = r.sent;
      if (!r.sent) console.warn('booking-page sms:', r.reason);
    }
  } catch (e) {
    console.error('booking-page notify:', e instanceof Error ? e.message : e);
  }
  return sent;
}
