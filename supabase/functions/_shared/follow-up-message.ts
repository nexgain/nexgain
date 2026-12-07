// Follow-up reminder emails (NexGain service businesses): the wording, filled in.
// Shared by the server (send-reminders) and the app's preview
// (src/data/follow-ups.ts), so what the owner previews is what's sent.
// Plain TypeScript: no Deno or React Native here.
//
// Every email ends with who it's from and an unsubscribe link (Australian Spam
// Act: identify the sender, and a working way to opt out).

export type WaitUnit = 'weeks' | 'months' | 'years';

/** The fill-ins the owner can use. */
export const FOLLOW_UP_TAGS = ['{client_name}', '{service}', '{time_since_job}', '{business_name}', '{discount}', '{offer_ends}'] as const;

export const DEFAULT_FOLLOW_UP_SUBJECT = 'Time for your next {service}?';
export const DEFAULT_FOLLOW_UP_MESSAGE = `Hi {client_name},

It's been {time_since_job} since we did your {service}. Book with us by {offer_ends} for {discount}!

Just reply to this email to book.

Thanks,
{business_name}`;

export type FollowUpRuleText = {
  subject: string;
  message: string;
  service: string;
  waitAmount: number;
  waitUnit: WaitUnit;
  /** e.g. "10% off" ('' = no offer). */
  discount: string;
  /** The offer is valid for this many days (null = no end date). */
  offerDays: number | null;
};

export type FollowUpFillIns = {
  clientName: string;
  businessName: string;
  businessPhone: string;
  businessEmail: string;
  /** The business's time zone (for the offer's end date). */
  timeZone: string;
  /** Today (the offer's end date counts from here). */
  today: Date;
  /** The client's own unsubscribe link. */
  unsubscribeUrl: string;
};

/** "1 year", "6 months", "2 weeks". */
export function timeSince(amount: number, unit: WaitUnit) {
  const one = unit.replace(/s$/, '');
  return `${amount} ${amount === 1 ? one : unit}`;
}

/** "Friday 19 December" (today + the offer's days, in the business's time zone), or '' with no end date. */
export function offerEnds(today: Date, days: number | null, timeZone: string) {
  if (!days) return '';
  const end = new Date(today.getTime() + days * 86_400_000);
  try {
    return end.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', timeZone });
  } catch {
    return end.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' });
  }
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? '';

/**
 * Fills in the subject and message. A line that's left with an empty fill-in
 * (e.g. no offer: "{discount}") is reworded or dropped, so it never reads "for !".
 */
export function buildFollowUp(rule: FollowUpRuleText, v: FollowUpFillIns) {
  const values: Record<string, string> = {
    '{client_name}': firstName(v.clientName) || 'there',
    '{service}': rule.service.trim().toLowerCase(),
    '{time_since_job}': timeSince(rule.waitAmount, rule.waitUnit),
    '{business_name}': v.businessName.trim(),
    '{discount}': rule.discount.trim(),
    '{offer_ends}': offerEnds(v.today, rule.offerDays, v.timeZone),
  };
  const fill = (text: string) =>
    text
      .split('\n')
      .map((line) => {
        let out = line;
        // No offer / no end date: take out the parts that need them.
        if (!values['{discount}']) out = out.replace(/\s*(?:for|and get|to get)\s+\{discount\}/gi, '').replace(/\{discount\}\s*/g, '');
        if (!values['{offer_ends}']) out = out.replace(/\s*(?:by|before|until)\s+\{offer_ends\}/gi, '').replace(/\{offer_ends\}\s*/g, '');
        for (const [tag, value] of Object.entries(values)) out = out.split(tag).join(value);
        return out.replace(/\s+([!.,?])/g, '$1');
      })
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

  const subject = fill(rule.subject.trim() || DEFAULT_FOLLOW_UP_SUBJECT).replace(/\s+/g, ' ').slice(0, 200);
  const contact = [v.businessPhone.trim() && `Phone: ${v.businessPhone.trim()}`, v.businessEmail.trim() && `Email: ${v.businessEmail.trim()}`].filter(Boolean);
  const footer = [
    '--',
    v.businessName.trim(),
    ...contact,
    '',
    `You're getting this because you said you're happy to receive reminders and offers from ${v.businessName.trim()}.`,
    `Unsubscribe (you won't get any more): ${v.unsubscribeUrl}`,
  ].join('\n');
  return { subject, body: `${fill(rule.message)}\n\n${footer}` };
}
