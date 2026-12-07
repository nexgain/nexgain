// NexGain Retail: Customers. Made only from sales that came with the customer's
// details (online orders from Square / Stripe / later Shopify; till sales only
// when the customer gave an email or phone). Anonymous sales stay anonymous.
// Customers with the same email or phone are merged automatically
// (public.pos_link_customer). Marketing consent comes only from a checkout's own
// "send me offers" tick; unsubscribed customers are never messaged.
import { createStore } from '@/data/store';
import { supabase } from '@/lib/supabase';

export type Customer = {
  id: string;
  name: string;
  email: string;
  phone: string;
  /** The last shipping address they gave. */
  address: string;
  marketingConsent: boolean;
  unsubscribedAt: string | null;
  orders: number;
  /** Paid, less refunds. */
  totalSpent: number;
  lastOrderAt: string | null;
};

export type CustomerOrder = {
  id: string;
  source: string;
  channel: string;
  soldAt: string;
  total: number;
  refunded: number;
  paymentDetail: string;
  shippingAddress: string;
  items: { name: string; variation: string; quantity: number; total: number }[];
};

export const customersStore = createStore<Customer[] | null>(null);
export const useCustomers = () => customersStore.use();

type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : '');

export async function loadCustomers() {
  const { data, error } = await supabase.rpc('pos_customer_list');
  // Not there until the clients database file has been run.
  if (error) return customersStore.set([]);
  customersStore.set(
    ((data ?? []) as Row[]).map((r) => ({
      id: String(r.id),
      name: str(r.name),
      email: str(r.email),
      phone: str(r.phone),
      address: str(r.address),
      marketingConsent: r.marketing_consent === true,
      unsubscribedAt: (r.unsubscribed_at as string | null) ?? null,
      orders: Number(r.orders ?? 0),
      totalSpent: Number(r.total_spent ?? 0),
      lastOrderAt: (r.last_order_at as string | null) ?? null,
    })),
  );
}

/** Every order a customer made, newest first, with the items (sizes / colours). */
export async function loadCustomerOrders(customerId: string): Promise<CustomerOrder[]> {
  const { data, error } = await supabase
    .from('pos_sales')
    .select('id, source, channel, sold_at, total, refunded, payment_detail, shipping_address, pos_sale_lines (name, variation, quantity, total, sort)')
    .eq('customer_id', customerId)
    .order('sold_at', { ascending: false })
    .limit(200);
  if (error) return [];
  return ((data ?? []) as Row[]).map((r) => ({
    id: String(r.id),
    source: str(r.source),
    channel: str(r.channel),
    soldAt: str(r.sold_at),
    total: Number(r.total ?? 0),
    refunded: Number(r.refunded ?? 0),
    paymentDetail: str(r.payment_detail),
    shippingAddress: str(r.shipping_address),
    items: ((r.pos_sale_lines as Row[] | null) ?? [])
      .sort((a, b) => Number(a.sort ?? 0) - Number(b.sort ?? 0))
      .map((l) => ({ name: str(l.name), variation: str(l.variation), quantity: Number(l.quantity ?? 1), total: Number(l.total ?? 0) })),
  }));
}
