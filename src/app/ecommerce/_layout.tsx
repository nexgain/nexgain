import { Stack } from 'expo-router';

// NexGain E-commerce (System 8): businesses that mainly sell online (Shopify,
// Etsy, Amazon, dropshipping, print-on-demand...). Everything lives under
// /ecommerce/. E-commerce screens (Home, Orders, Products, More, Settings...)
// are in (owner)/ here and src/systems/ecommerce; the rest (Payroll,
// Transactions, GST, Super, Employees, Contractors, the staff side...) are the
// shared System 1 screens, whose links are kept under /ecommerce/ by
// src/lib/nav.ts. Rules: docs/ecommerce/RULES.md.
export default function EcommerceLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
