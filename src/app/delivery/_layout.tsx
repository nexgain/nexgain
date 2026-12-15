import { Stack } from 'expo-router';

// NexGain Delivery & Logistics (System 7): couriers and parcel delivery.
// Everything lives under /delivery/. Delivery screens (Home, Drivers, Calendar,
// Fuel, Tolls, Timesheets, the driver's Today and Scan...) are in (owner)/ and
// (employee)/ here and src/systems/delivery; the rest (Payroll, Super, STP,
// Contractors, Transactions, Messages, the AI Assistant...) are the shared
// System 1 screens, whose links are kept under /delivery/ by src/lib/nav.ts.
export default function DeliveryLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
