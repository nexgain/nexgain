// NexGain Entertainment & Leisure: the business data the AI Assistant and the
// daily Insights read. Loaded with the caller's database client: in the AI
// Assistant that's the owner's own login, so Row Level Security limits it to
// their business; the daily check uses the service key and the business id.
// Returns null for any business that isn't a leisure venue.
//
// Sales come from the same tables as NexGain Hospitality's (menu_sales and
// menu_sale_items): each line is a SALES TYPE (its name is kept on the line).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import { dateKeyOf } from './dates.ts';
import type { LeisureData } from './leisure.ts';
import type { BusinessSnapshot } from './types.ts';

const DAYS_BACK = 400;

/** Every row of a query, 1000 at a time (missing table = none). */
async function all<T>(query: (from: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < 20_000; from += 1000) {
    const { data, error } = await query(from);
    if (error) {
      console.warn('leisure data:', error.message);
      return out;
    }
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

/** The business-time (Brisbane) hour of a timestamp, like dates.ts's business days. */
const hourOf = (iso: string) => new Date(new Date(iso).getTime() + 10 * 3600_000).getUTCHours();

export async function loadLeisureData(db: SupabaseClient, businessId: string, snapshot: BusinessSnapshot): Promise<LeisureData | null> {
  const { data: business } = await db.from('businesses').select('system_type, gst_registered, country').eq('id', businessId).maybeSingle();
  if (business?.system_type !== 'leisure') return null;
  const since = new Date(Date.now() - DAYS_BACK * 86_400_000).toISOString();
  const sinceDay = since.slice(0, 10);

  const [types, sales, expenses] = await Promise.all([
    all<{ name: string; sort: number }>((f) => db.from('menu_categories').select('name, sort').eq('business_id', businessId).order('sort').range(f, f + 999)),
    all<{
      id: string;
      sold_at: string;
      total: number | string;
      source: string;
      guests?: number | null;
      payment_method?: string | null;
      menu_sale_items: { item_name: string; category_name: string | null; quantity: number | string; unit_price: number | string }[];
    }>((f) =>
      db
        .from('menu_sales')
        // "*": guests and payment_method only exist once the leisure database update has run.
        .select('*, menu_sale_items (item_name, category_name, quantity, unit_price)')
        .eq('business_id', businessId)
        .gte('sold_at', since)
        .order('sold_at')
        .range(f, f + 999),
    ),
    all<{ id: string; date: string; amount: number | string; category: string; description: string; payee?: string | null }>((f) =>
      db.from('expenses').select('*').eq('business_id', businessId).gte('date', sinceDay).range(f, f + 999),
    ),
  ]);

  return {
    businessId,
    country: (business.country as string | null) ?? null,
    gstRegistered: !!business.gst_registered,
    salesTypes: types.map((t) => t.name),
    sales: sales.map((s) => ({
      id: s.id,
      day: dateKeyOf(s.sold_at),
      hour: s.source === 'day' ? null : hourOf(s.sold_at),
      total: Number(s.total),
      source: s.source,
      guests: s.guests === null || s.guests === undefined ? null : Number(s.guests),
      payment: s.payment_method ?? null,
      lines: (s.menu_sale_items ?? []).map((l) => ({
        type: l.category_name || l.item_name,
        amount: Math.round(Number(l.quantity) * Number(l.unit_price) * 100) / 100,
      })),
    })),
    invoices: snapshot.invoices.filter((i) => i.status === 'Paid' && i.paidAt && i.paidAt.slice(0, 10) >= sinceDay).map((i) => ({ day: dateKeyOf(i.paidAt!), total: i.total })),
    expenses: expenses.map((e) => ({
      id: e.id,
      day: e.date,
      amount: Number(e.amount),
      category: e.category,
      payee: e.payee ?? '',
      description: e.description ?? '',
    })),
  };
}
