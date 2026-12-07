// Saving and checking Terms & Privacy acceptances (terms_acceptances table,
// supabase/migrations/20261224000000_terms_acceptances.sql). The documents and
// their versions are in src/constants/legal.
import { LEGAL_DOCS, REQUIRED_DOCS, type LegalDocId, type LegalRole } from '@/constants/legal';
import { supabase } from '@/lib/supabase';

/** Records that the signed-in person accepted these documents (their current versions). Returns an error message, or null. */
export async function acceptTerms(role: Exclude<LegalRole, 'booking_client'>, docs: LegalDocId[] = REQUIRED_DOCS[role]): Promise<string | null> {
  const { data } = await supabase.auth.getUser();
  if (!data.user) return 'Please log in again.';
  const { error } = await supabase
    .from('terms_acceptances')
    .insert(docs.map((d) => ({ user_id: data.user!.id, role, document: d, version: LEGAL_DOCS[d].version })));
  if (!error) return null;
  // The database update hasn't been run yet: don't stop anyone signing up.
  if (/does not exist|schema cache|could not find/i.test(error.message)) return null;
  return 'Couldn’t save that you accepted. Check your internet connection and try again.';
}

/**
 * The documents this person still needs to accept (new, or a newer version).
 * null when it can't be checked (offline, or the database update isn't run yet),
 * so nobody is ever locked out by a check that failed.
 */
export async function termsToAccept(role: Exclude<LegalRole, 'booking_client'>): Promise<LegalDocId[] | null> {
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return null;
  const { data, error } = await supabase.from('terms_acceptances').select('document, version').eq('user_id', auth.user.id);
  if (error) return null;
  const accepted = new Set((data ?? []).map((r: { document: string; version: string }) => `${r.document}@${r.version}`));
  return REQUIRED_DOCS[role].filter((d) => !accepted.has(`${d}@${LEGAL_DOCS[d].version}`));
}
