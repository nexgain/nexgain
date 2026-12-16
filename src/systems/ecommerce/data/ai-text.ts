// NexGain E-commerce: AI writing help (policies, captions, plans, goal tips).
// The AI (Groq, on the server in ec-inbox) only writes a draft: the owner
// reads and edits it before anything is saved or posted.
import { functionError } from '@/data/connected-accounts';
import { supabase } from '@/lib/supabase';

export async function aiText(body: { kind: string; productId?: string | null; notes?: string }): Promise<{ text: string | null; error: string | null }> {
  const { data, error } = await supabase.functions.invoke('ec-inbox', { body: { action: 'write', ...body } });
  if (error) return { text: null, error: (await functionError(error, 'The AI couldn’t write that just now. Please try again.')).message };
  return { text: String((data as { text?: string } | null)?.text ?? ''), error: null };
}
