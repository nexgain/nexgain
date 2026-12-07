// Follow-up reminders (NexGain service businesses): "6 months after a Pressure
// washing job, email this message". The owner sets up rules here; the server
// (send-reminders, every 15 minutes) sends them by email from the owner's
// connected Gmail / Outlook, only to clients who agreed and haven't unsubscribed,
// and logs each one on the client (supabase/migrations/20261215000000_clients_followups.sql).
//
// The wording is filled in by supabase/functions/_shared/follow-up-message.ts,
// shared with the server, so the preview is exactly what's sent.
import { businessStore } from '@/data/business';
import { createStore } from '@/data/store';
import { supabase } from '@/lib/supabase';

import {
  buildFollowUp,
  DEFAULT_FOLLOW_UP_MESSAGE,
  DEFAULT_FOLLOW_UP_SUBJECT,
  FOLLOW_UP_TAGS,
  timeSince,
  type WaitUnit,
} from '../../supabase/functions/_shared/follow-up-message';

export { DEFAULT_FOLLOW_UP_MESSAGE, DEFAULT_FOLLOW_UP_SUBJECT, FOLLOW_UP_TAGS, timeSince, type WaitUnit };

export type FollowUpRule = {
  id: string;
  service: string;
  waitAmount: number;
  waitUnit: WaitUnit;
  subject: string;
  message: string;
  /** e.g. "10% off" ('' = no offer). */
  discount: string;
  /** Book within this many days ('' / null = no end date). */
  offerDays: number | null;
  enabled: boolean;
};

export type FollowUpDraft = Omit<FollowUpRule, 'id'> & { id?: string };

export const WAIT_UNITS: { value: WaitUnit; label: string }[] = [
  { value: 'weeks', label: 'Weeks' },
  { value: 'months', label: 'Months' },
  { value: 'years', label: 'Years' },
];

export const followUpRulesStore = createStore<FollowUpRule[] | null>(null);
export const useFollowUpRules = () => followUpRulesStore.use();

type Row = Record<string, unknown>;
const fromRow = (r: Row): FollowUpRule => ({
  id: String(r.id),
  service: String(r.service ?? ''),
  waitAmount: Number(r.wait_amount ?? 1),
  waitUnit: (r.wait_unit as WaitUnit) ?? 'months',
  subject: String(r.subject ?? ''),
  message: String(r.message ?? ''),
  discount: String(r.discount ?? ''),
  offerDays: r.offer_days === null || r.offer_days === undefined ? null : Number(r.offer_days),
  enabled: r.enabled === true,
});

export async function loadFollowUpRules() {
  const { data, error } = await supabase.from('follow_up_rules').select('*').order('created_at');
  // Not there until the clients database file has been run.
  followUpRulesStore.set(error ? [] : ((data ?? []) as Row[]).map(fromRow));
}

/** "6 months after Pressure washing". */
export const ruleLabel = (r: Pick<FollowUpRule, 'waitAmount' | 'waitUnit' | 'service'>) => `${timeSince(r.waitAmount, r.waitUnit)} after ${r.service}`;

/** A new rule's starting point. */
export function newRule(service = ''): FollowUpDraft {
  return {
    service,
    waitAmount: 6,
    waitUnit: 'months',
    subject: DEFAULT_FOLLOW_UP_SUBJECT,
    message: DEFAULT_FOLLOW_UP_MESSAGE,
    discount: '10% off',
    offerDays: 14,
    enabled: false,
  };
}

/** What's wrong with a rule before saving, or null. */
export function ruleProblem(d: FollowUpDraft): string | null {
  if (!d.service.trim()) return 'Choose the service this reminder is for.';
  if (!Number.isInteger(d.waitAmount) || d.waitAmount < 1 || d.waitAmount > 120) return 'Enter how long to wait (a whole number from 1).';
  if (!d.message.trim()) return 'Write the message.';
  if (d.offerDays !== null && (!Number.isInteger(d.offerDays) || d.offerDays < 1 || d.offerDays > 365)) return 'Enter how many days the offer lasts (1 to 365), or leave it blank.';
  if (/\{discount\}/.test(d.message) && !d.discount.trim()) return 'The message uses {discount}: type the offer (e.g. 10% off), or take {discount} out.';
  return null;
}

export async function saveRule(d: FollowUpDraft): Promise<string | null> {
  const problem = ruleProblem(d);
  if (problem) return problem;
  const businessId = businessStore.get()?.id;
  if (!businessId) return 'Your business isn’t loaded yet. Please try again.';
  const cols = {
    business_id: businessId,
    service: d.service.trim(),
    wait_amount: d.waitAmount,
    wait_unit: d.waitUnit,
    subject: d.subject.trim().slice(0, 200),
    message: d.message.trim().slice(0, 5000),
    discount: d.discount.trim().slice(0, 100),
    offer_days: d.offerDays,
    enabled: d.enabled,
    updated_at: new Date().toISOString(),
  };
  const { data, error } = d.id
    ? await supabase.from('follow_up_rules').update(cols).eq('id', d.id).select('*').single()
    : await supabase.from('follow_up_rules').insert(cols).select('*').single();
  if (error || !data) return 'Couldn’t save. Check your internet connection and try again.';
  const saved = fromRow(data as Row);
  followUpRulesStore.set((all) => {
    const list = all ?? [];
    return list.some((r) => r.id === saved.id) ? list.map((r) => (r.id === saved.id ? saved : r)) : [...list, saved];
  });
  return null;
}

export async function setRuleEnabled(id: string, enabled: boolean): Promise<string | null> {
  const before = followUpRulesStore.get();
  followUpRulesStore.set((all) => (all ?? []).map((r) => (r.id === id ? { ...r, enabled } : r)));
  const { error } = await supabase.from('follow_up_rules').update({ enabled, updated_at: new Date().toISOString() }).eq('id', id);
  if (!error) return null;
  followUpRulesStore.set(before);
  return 'Couldn’t save. Check your internet connection and try again.';
}

export async function deleteRule(id: string): Promise<string | null> {
  const { error } = await supabase.from('follow_up_rules').delete().eq('id', id);
  if (error) return 'Couldn’t delete. Check your internet connection and try again.';
  followUpRulesStore.set((all) => (all ?? []).filter((r) => r.id !== id));
  return null;
}

/** Exactly what a client will get (subject and email), with this client's name. */
export function previewRule(d: FollowUpDraft, clientName: string) {
  const b = businessStore.get();
  return buildFollowUp(
    { subject: d.subject, message: d.message, service: d.service || 'service', waitAmount: d.waitAmount, waitUnit: d.waitUnit, discount: d.discount, offerDays: d.offerDays },
    {
      clientName,
      businessName: b?.businessName || 'Your business',
      businessPhone: b?.phone ?? '',
      businessEmail: b?.businessEmail || b?.email || '',
      timeZone: b?.timezone || 'Australia/Brisbane',
      today: new Date(),
      unsubscribeUrl: 'https://nexgain.github.io/nexgain/unsubscribe/?t=…',
    },
  );
}
