// NexGain has seven systems. Each business uses one (businesses.system_type):
//   'service'     = System 1: trades and service businesses (jobs, quotes, invoices)
//   'bookings'    = System 2, NexGain Bookings: customers book appointments
//                   (barbers, salons...). Its screens live under /bookings/.
//   'retail'      = System 3, NexGain Retail: shops and brands that sell products
//                   and track stock (clothing, chemists...). Its screens live under /retail/.
//   'hospitality' = System 4, NexGain Hospitality: cafes, restaurants and other
//                   food businesses (menu, sales, suppliers). Its screens live
//                   under /hospitality/ (many are the shared System 1 screens,
//                   see src/lib/nav.ts).
//   'leisure'     = System 5, NexGain Entertainment & Leisure: bowling, arcades,
//                   golf, escape rooms, cinemas... (sales types, guests, roster).
//                   Its screens live under /leisure/ and, like Hospitality,
//                   reuse the shared System 1 screens (see src/lib/nav.ts).
//   'realestate'  = System 6, NexGain Real Estate: solo agents and agencies
//                   with staff (listings, leads, rentals, agents' commission).
//                   Its screens live under /realestate/ and also reuse the
//                   shared System 1 screens (Payroll, Transactions, GST...).
//   'delivery'    = System 7, NexGain Delivery & Logistics: parcel / courier
//                   businesses with drivers (employees and subcontractors),
//                   vans, runs, scanning, fuel and tolls. Its screens live
//                   under /delivery/ and reuse the shared System 1 screens
//                   (Payroll, Contractors, Transactions, Messages...).
//   'ecommerce'   = System 8, NexGain E-commerce: businesses that mainly sell
//                   online (Shopify, Etsy, Amazon, dropshipping...). Its screens
//                   live under /ecommerce/ and reuse the shared System 1
//                   screens; rules in docs/ecommerce/RULES.md.
// Employees always use their business's system.
import type { Href } from 'expo-router';

export type SystemType = 'service' | 'bookings' | 'retail' | 'hospitality' | 'leisure' | 'realestate' | 'delivery' | 'ecommerce';

/** Turns a saved value into a system; anything unknown or missing is System 1. */
export function toSystemType(value: unknown): SystemType {
  return value === 'bookings' ||
    value === 'retail' ||
    value === 'hospitality' ||
    value === 'leisure' ||
    value === 'realestate' ||
    value === 'delivery' ||
    value === 'ecommerce'
    ? value
    : 'service';
}

/** The business's system; anything unknown or missing is System 1. */
export function systemOf(business: { systemType?: SystemType | null } | null | undefined): SystemType {
  return toSystemType(business?.systemType);
}

/**
 * Venue systems (Hospitality and Entertainment & Leisure): sales-based, no
 * jobs, quotes or bookings. They share the sales, money-in and roster engine.
 */
export function isVenueSystem(system: SystemType) {
  return system === 'hospitality' || system === 'leisure';
}

/**
 * Systems whose shared screens (Payroll, Transactions, GST...) are the System 1
 * ones, kept under the system's own folder by src/lib/nav.ts.
 */
export function usesSharedScreens(system: SystemType) {
  return isVenueSystem(system) || system === 'realestate' || system === 'delivery' || system === 'ecommerce';
}

/** The first screen after logging in or signing up. */
export function homeFor(role: 'owner' | 'employee', business: { systemType?: SystemType | null } | null | undefined): Href {
  const system = systemOf(business);
  if (system === 'bookings') return role === 'owner' ? '/bookings/dashboard' : '/bookings/home';
  if (system === 'retail') return role === 'owner' ? '/retail/dashboard' : '/retail/home';
  if (system === 'hospitality') return role === 'owner' ? '/hospitality/dashboard' : '/hospitality/home';
  if (system === 'leisure') return role === 'owner' ? '/leisure/dashboard' : '/leisure/home';
  if (system === 'realestate') return role === 'owner' ? '/realestate/dashboard' : '/realestate/home';
  if (system === 'delivery') return role === 'owner' ? '/delivery/dashboard' : '/delivery/home';
  if (system === 'ecommerce') return role === 'owner' ? '/ecommerce/dashboard' : '/ecommerce/home';
  return role === 'owner' ? '/dashboard' : '/home';
}
