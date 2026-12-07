// NexGain's legal details, used in every legal document (src/constants/legal).
// FILL THESE IN: replace each [PLACEHOLDER] below once, and every document
// (in the app and on the web pages) picks it up.
export const COMPANY = {
  /** The legal entity that runs NexGain, e.g. "NexGain Pty Ltd". */
  name: '[COMPANY NAME]',
  /** Australian Business Number. */
  abn: '[ABN]',
  /** Registered business address. */
  address: '[ADDRESS]',
  /** Where people contact you about the app, billing and these terms. */
  email: '[CONTACT EMAIL]',
  /** Where people send privacy requests (can be the same as the contact email). */
  privacyEmail: '[PRIVACY EMAIL]',
  /** Where your data is stored (your Supabase project's region), e.g. "Sydney, Australia". */
  dataRegion: '[DATA STORAGE REGION]',
  /** UK only, if you have one: your UK representative for UK GDPR. Leave as-is or remove the line in privacy.ts. */
  ukRepresentative: '[UK REPRESENTATIVE (if any)]',
} as const;

/** How long after an account is deleted backups are fully cleared (days). Change it to match your Supabase backup setting. */
export const BACKUP_DAYS = 30;
