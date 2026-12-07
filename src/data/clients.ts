// The owner's clients (NexGain service businesses). Made automatically when a
// quote is booked as a job, and when a job is marked Completed (the database
// matches the same email or phone, so there are no duplicates; see
// supabase/migrations/20261215000000_clients_followups.sql). Owner only.
import { businessStore } from '@/data/business';
import { createStore } from '@/data/store';
import { supabase } from '@/lib/supabase';

export type ClientRecord = {
  id: string;
  name: string;
  email: string;
  phone: string;
  address: string;
  notes?: string;
  /** "Happy to receive reminders and offers" (only ever ticked when the client agreed). */
  marketingConsent?: boolean;
  /** Set when they unsubscribed: never messaged again. */
  unsubscribedAt?: string | null;
};

/** A client in the Clients list, with their jobs and spending. */
export type ClientSummary = ClientRecord & {
  jobs: number;
  lastJobAt: string | null;
  lastJobAmount: number | null;
  /** Paid invoices. */
  totalSpent: number;
};

/** A follow-up reminder sent (or skipped) to a client. */
export type ClientMessage = {
  id: string;
  ruleLabel: string;
  status: 'sending' | 'sent' | 'skipped' | 'failed';
  reason: string;
  sentTo: string;
  createdAt: string;
};

export const clientsStore = createStore<ClientRecord[]>([]);
export const clientListStore = createStore<ClientSummary[] | null>(null);

export function useClients() {
  return clientsStore.use();
}
export const useClientList = () => clientListStore.use();

type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const fromRow = (r: Row): ClientRecord => ({
  id: String(r.id),
  name: str(r.name),
  email: str(r.email),
  phone: str(r.phone),
  address: str(r.address),
  notes: str(r.notes),
  marketingConsent: r.marketing_consent === true,
  unsubscribedAt: (r.unsubscribed_at as string | null) ?? null,
});

export async function loadClients() {
  // "*" so the newer columns (notes, consent...) come when they exist and nothing breaks before.
  const { data, error } = await supabase.from('clients').select('*').order('name');
  if (error) throw error;
  clientsStore.set(((data ?? []) as Row[]).map(fromRow));
}

/** The Clients list (most recent job first). */
export async function loadClientList() {
  const { data, error } = await supabase.rpc('client_list');
  if (error) {
    // Not there until the clients database file has been run.
    clientListStore.set([]);
    return;
  }
  clientListStore.set(
    ((data ?? []) as Row[]).map((r) => ({
      ...fromRow(r),
      jobs: Number(r.jobs ?? 0),
      lastJobAt: (r.last_job_at as string | null) ?? null,
      lastJobAmount: r.last_job_amount === null || r.last_job_amount === undefined ? null : Number(r.last_job_amount),
      totalSpent: Number(r.total_spent ?? 0),
    })),
  );
}

/** Search by name, email or phone (digits match however the number was typed). */
export function searchClients<T extends Pick<ClientRecord, 'name' | 'email' | 'phone'>>(list: T[], query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return list;
  const digits = q.replace(/\D/g, '');
  return list.filter(
    (c) =>
      c.name.toLowerCase().includes(q) ||
      c.email.toLowerCase().includes(q) ||
      (digits.length >= 3 && c.phone.replace(/\D/g, '').includes(digits)),
  );
}

export type ClientChanges = Partial<Pick<ClientRecord, 'name' | 'email' | 'phone' | 'address' | 'notes' | 'marketingConsent'>>;

/** Saves the owner's changes to a client. Returns an error message, or null. */
export async function updateClient(id: string, changes: ClientChanges): Promise<string | null> {
  const cols: Record<string, unknown> = {};
  if (changes.name !== undefined) cols.name = changes.name.trim();
  if (changes.email !== undefined) cols.email = changes.email.trim();
  if (changes.phone !== undefined) cols.phone = changes.phone.trim();
  if (changes.address !== undefined) cols.address = changes.address.trim();
  if (changes.notes !== undefined) cols.notes = changes.notes.slice(0, 5000);
  if (changes.marketingConsent !== undefined) cols.marketing_consent = changes.marketingConsent;
  const { error } = await supabase.from('clients').update(cols).eq('id', id);
  if (error) return /unsubscribed/i.test(error.message) ? error.message : 'Couldn’t save. Check your internet connection and try again.';
  const apply = <T extends ClientRecord>(c: T): T => (c.id === id ? { ...c, ...changes } : c);
  clientsStore.set((all) => all.map(apply));
  clientListStore.set((all) => (all ? all.map(apply) : all));
  return null;
}

/** Adds a client by hand (with the same email or phone as an existing one, edit that one instead). */
export async function addClient(input: Pick<ClientRecord, 'name' | 'email' | 'phone' | 'address'> & { marketingConsent: boolean }) {
  const businessId = businessStore.get()?.id;
  if (!businessId) return { error: 'Your business isn’t loaded yet. Please try again.' };
  const { data, error } = await supabase
    .from('clients')
    .insert({
      business_id: businessId,
      name: input.name.trim(),
      email: input.email.trim(),
      phone: input.phone.trim(),
      address: input.address.trim(),
      marketing_consent: input.marketingConsent,
    })
    .select('*')
    .single();
  if (error || !data) return { error: 'Couldn’t add the client. Check your internet connection and try again.' };
  const client = fromRow(data as Row);
  clientsStore.set((all) => [...all, client].sort((a, b) => a.name.localeCompare(b.name)));
  await loadClientList();
  return { client };
}

/** Follow-up reminders sent to (or skipped for) a client, newest first. */
export async function loadClientMessages(clientId: string): Promise<ClientMessage[]> {
  const { data, error } = await supabase
    .from('follow_up_log')
    .select('id, rule_label, status, reason, sent_to, created_at')
    .eq('client_id', clientId)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) return [];
  return ((data ?? []) as Row[]).map((r) => ({
    id: String(r.id),
    ruleLabel: str(r.rule_label),
    status: r.status as ClientMessage['status'],
    reason: str(r.reason),
    sentTo: str(r.sent_to),
    createdAt: str(r.created_at),
  }));
}
