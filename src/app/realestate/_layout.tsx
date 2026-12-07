import { Stack } from 'expo-router';

// NexGain Real Estate (System 6): solo agents ("It's just me") and agencies
// with staff. Everything lives under /realestate/. Real estate screens (Home,
// Listings, Leads, Money, Agents, Rentals...) are in (owner)/ here and
// src/systems/realestate; the rest (Payroll, Transactions, GST, Super,
// Employees, Contractors, the staff side...) are the shared System 1 screens,
// whose links are kept under /realestate/ by src/lib/nav.ts.
export default function RealEstateLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
