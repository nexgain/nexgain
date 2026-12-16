// NexGain E-commerce: load / save / delete for the simple lists (software,
// loans, goals, plan items, tasks, documents, stockists, subscriptions...).
// Field names are the database's with camelCase in the app (next_renewal ->
// nextRenewal). Saved with the owner's own login: Row Level Security keeps
// every row to their business.
import { businessStore } from '@/data/business';
import { supabase } from '@/lib/supabase';

type Row = Record<string, unknown>;
const toCamel = (k: string) => k.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
const toSnake = (k: string) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** Numbers come back from the database as numbers or numeric strings: make them numbers. */
export function fromRow<T>(r: Row, numeric: string[] = []): T {
  const out: Row = {};
  for (const [k, v] of Object.entries(r)) {
    const key = toCamel(k);
    out[key] = numeric.includes(key) && v != null && v !== '' ? Number(v) : v;
  }
  return out as T;
}
export function toRow(o: Row, skip: string[] = []): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(o)) if (!skip.includes(k) && v !== undefined) out[toSnake(k)] = typeof v === 'string' ? v.trim() : v;
  return out;
}

/** "Couldn't save" in plain words, including when the database update hasn't been run. */
export function friendlyError(message: string) {
  if (/does not exist|schema cache|Could not find the/i.test(message)) return 'Run the latest database update (in supabase/migrations) first.';
  if (/violates check constraint/i.test(message)) return 'Something in this form isn’t allowed. Check the dates and amounts.';
  if (/duplicate key/i.test(message)) return 'That already exists.';
  return message.length < 160 ? message : 'Couldn’t save. Please try again.';
}

export function records<T extends { id?: string | null }>(table: string, opts: { numeric?: string[]; order?: string; ascending?: boolean; key?: string } = {}) {
  const key = opts.key ?? 'id';
  return {
    async load(filter?: (q: ReturnType<typeof base>) => ReturnType<typeof base>): Promise<T[]> {
      const biz = businessStore.get()?.id;
      if (!biz) return [];
      let q = base().eq('business_id', biz);
      if (filter) q = filter(q);
      if (opts.order) q = q.order(opts.order, { ascending: opts.ascending ?? true });
      const { data, error } = await q.limit(5000);
      if (error) {
        console.warn(`Couldn't load ${table}:`, error.message);
        return [];
      }
      return ((data ?? []) as Row[]).map((r) => fromRow<T>(r, opts.numeric));
    },
    /** Adds (no id) or updates the row. Returns its id, or an error. */
    async save(item: T): Promise<{ id: string } | { error: string }> {
      const biz = businessStore.get()?.id;
      if (!biz) return { error: 'Please log in again.' };
      const cols = toRow(item as Row, ['id', 'businessId', 'createdAt', 'updatedAt']);
      const id = (item as Row)[key] as string | null | undefined;
      if (id && key === 'id') {
        const { error } = await supabase.from(table).update(cols).eq('id', id).eq('business_id', biz);
        return error ? { error: friendlyError(error.message) } : { id };
      }
      const { data, error } = await supabase.from(table).upsert({ ...cols, business_id: biz }).select('*').single();
      if (error) return { error: friendlyError(error.message) };
      return { id: String((data as Row)[key] ?? '') };
    },
    async remove(id: string): Promise<string | null> {
      const { error } = await supabase.from(table).delete().eq(key, id);
      return error ? friendlyError(error.message) : null;
    },
  };
  function base() {
    return supabase.from(table).select('*');
  }
}
