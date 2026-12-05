import { Stack } from 'expo-router';

// NexGain Entertainment & Leisure (System 5): the owner and employee sections
// for bowling alleys, arcades, golf, escape rooms, trampoline parks, cinemas,
// nightclubs, zoos and other venues. Everything lives under /leisure/.
// Leisure-only screens (Home, Sales, Money, Roster, Insights...) are in
// (owner)/ here and src/systems/leisure; the rest (Payroll, Transactions, GST,
// Super, Employees, the employee side...) are the shared System 1 screens,
// whose links are kept under /leisure/ by src/lib/nav.ts.
export default function LeisureLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
