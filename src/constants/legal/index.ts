// NexGain's legal documents: the ONE place their text and versions live.
//
//   owner-terms.ts    Owner Terms of Service (business owners, all 6 systems)
//   worker-terms.ts   Worker Terms (employees, contractors, agents...)
//   booking-terms.ts  Booking Client Terms (customers on a booking link)
//   privacy.ts        Privacy Policy (everyone)
//   company.ts        your company details: fill in the [PLACEHOLDERS] there
//
// Shown in the app at /legal (More › Legal, and the links at sign-up) and on
// the web at docs/legal (made from these files: run `npm run legal-pages`).
//
// TO ASK EVERYONE TO ACCEPT AGAIN after an important change: bump that
// document's `version` (e.g. '1.0' -> '1.1') and `updated` date below.
// Owners and workers then see "We've updated our terms" before they can keep
// using the app; acceptances are saved in the terms_acceptances table.
import { BOOKING_TERMS } from './booking-terms';
import { OWNER_TERMS } from './owner-terms';
import { PRIVACY_POLICY } from './privacy';
import { WORKER_TERMS } from './worker-terms';

export { BACKUP_DAYS, COMPANY } from './company';

export type LegalDocId = 'owner_terms' | 'worker_terms' | 'booking_terms' | 'privacy';
export type LegalRole = 'owner' | 'worker' | 'booking_client';

export type LegalDoc = {
  id: LegalDocId;
  title: string;
  /** Who it's for, in a few words. */
  audience: string;
  /** Bump to ask everyone to accept again. */
  version: string;
  /** "Last updated", e.g. "7 December 2026". */
  updated: string;
  /** Plain text: "## " headings, "- " bullets, "**bold**", blank lines between paragraphs. */
  body: string;
  /** The page on the web (docs/legal). */
  webFile: string;
};

export const LEGAL_DOCS: Record<LegalDocId, LegalDoc> = {
  owner_terms: {
    id: 'owner_terms',
    title: 'Terms of Service',
    audience: 'For business owners',
    version: '1.0',
    updated: '7 December 2026',
    body: OWNER_TERMS,
    webFile: 'terms.html',
  },
  worker_terms: {
    id: 'worker_terms',
    title: 'Worker Terms',
    audience: 'For employees, contractors and agents',
    version: '1.0',
    updated: '7 December 2026',
    body: WORKER_TERMS,
    webFile: 'worker-terms.html',
  },
  booking_terms: {
    id: 'booking_terms',
    title: 'Booking Terms',
    audience: 'For customers booking with a business',
    version: '1.0',
    updated: '7 December 2026',
    body: BOOKING_TERMS,
    webFile: 'booking-terms.html',
  },
  privacy: {
    id: 'privacy',
    title: 'Privacy Policy',
    audience: 'For everyone',
    version: '1.0',
    updated: '7 December 2026',
    body: PRIVACY_POLICY,
    webFile: 'privacy.html',
  },
};

/** The documents each kind of user accepts. */
export const REQUIRED_DOCS: Record<LegalRole, LegalDocId[]> = {
  owner: ['owner_terms', 'privacy'],
  worker: ['worker_terms', 'privacy'],
  booking_client: ['booking_terms', 'privacy'],
};

/** The cancelling rule, word for word everywhere it's shown (sign-up, Legal, Delete Account). */
export const BILLING_SUMMARY = 'Billed monthly. Cancel anytime; access continues until the end of your paid month, then your account and data are deleted.';

/** The order documents are listed in on the Legal page. */
export const LEGAL_ORDER: LegalDocId[] = ['owner_terms', 'worker_terms', 'privacy', 'booking_terms'];

export const isLegalDocId = (x: unknown): x is LegalDocId => typeof x === 'string' && x in LEGAL_DOCS;
