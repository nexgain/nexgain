// NexGain Bookings: Customers, built from the bookings themselves (everyone who's
// booked, grouped by email, else mobile, else name). Shows visits, spending,
// no-shows, and whether their latest booking ticked "Happy to receive reminders
// and offers" (the optional tick on the booking page).
import { createStore } from '@/data/store';
import { supabase } from '@/lib/supabase';

import type { Booking } from './bookings';

export type BookingCustomer = {
  key: string;
  name: string;
  email: string;
  phone: string;
  visits: number;
  upcoming: number;
  noShows: number;
  cancelled: number;
  totalSpent: number;
  lastVisit: string | null;
  nextVisit: string | null;
  marketingConsent: boolean;
};

export const bookingCustomersStore = createStore<BookingCustomer[] | null>(null);
export const useBookingCustomers = () => bookingCustomersStore.use();

type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : '');

export async function loadBookingCustomers() {
  const { data, error } = await supabase.rpc('booking_customer_list');
  // Not there until the clients database file has been run.
  if (error) return bookingCustomersStore.set([]);
  bookingCustomersStore.set(
    ((data ?? []) as Row[]).map((r) => ({
      key: str(r.key),
      name: str(r.name),
      email: str(r.email),
      phone: str(r.phone),
      visits: Number(r.visits ?? 0),
      upcoming: Number(r.upcoming ?? 0),
      noShows: Number(r.no_shows ?? 0),
      cancelled: Number(r.cancelled ?? 0),
      totalSpent: Number(r.total_spent ?? 0),
      lastVisit: (r.last_visit as string | null) ?? null,
      nextVisit: (r.next_visit as string | null) ?? null,
      marketingConsent: r.marketing_consent === true,
    })),
  );
}

/** Same as private.norm_phone in the database: digits, +61 4xx -> 04xx. */
function normPhone(phone: string) {
  const d = phone.replace(/\D/g, '');
  if (d.length < 6) return '';
  return d.startsWith('61') && d.length === 11 ? `0${d.slice(2)}` : d;
}

/** The customer a booking belongs to (the same key the database groups by). */
export function customerKeyOf(b: Pick<Booking, 'customerEmail' | 'customerPhone' | 'customerName'>) {
  const email = b.customerEmail.trim().toLowerCase();
  if (email) return email;
  const phone = normPhone(b.customerPhone);
  if (phone) return phone;
  return `name:${b.customerName.trim().toLowerCase()}`;
}
