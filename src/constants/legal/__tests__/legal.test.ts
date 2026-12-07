import { describe, expect, it } from '@jest/globals';

import { BILLING_SUMMARY, COMPANY, isLegalDocId, LEGAL_DOCS, LEGAL_ORDER, REQUIRED_DOCS } from '..';

describe('legal documents', () => {
  it('every document has a title, version, date and text, and is listed', () => {
    for (const d of Object.values(LEGAL_DOCS)) {
      expect(d.title.length).toBeGreaterThan(3);
      expect(d.version).toMatch(/^[0-9A-Za-z.-]{1,20}$/); // the database allows up to 20 characters
      expect(d.updated).toMatch(/\d{4}$/);
      expect(d.body.length).toBeGreaterThan(500);
      expect(LEGAL_ORDER).toContain(d.id);
    }
  });
  it('owners, workers and booking clients each accept their terms and the Privacy Policy', () => {
    expect(REQUIRED_DOCS.owner).toEqual(['owner_terms', 'privacy']);
    expect(REQUIRED_DOCS.worker).toEqual(['worker_terms', 'privacy']);
    expect(REQUIRED_DOCS.booking_client).toEqual(['booking_terms', 'privacy']);
    expect(isLegalDocId('privacy')).toBe(true);
    expect(isLegalDocId('nope')).toBe(false);
  });
  it('uses the company details from company.ts and states the cancelling rule', () => {
    expect(LEGAL_DOCS.owner_terms.body).toContain(COMPANY.name);
    expect(LEGAL_DOCS.privacy.body).toContain(COMPANY.privacyEmail);
    expect(BILLING_SUMMARY).toMatch(/end of your paid month/);
    expect(LEGAL_DOCS.owner_terms.body).toMatch(/Queensland/);
    expect(LEGAL_DOCS.owner_terms.body).toMatch(/3 months/);
  });
});
