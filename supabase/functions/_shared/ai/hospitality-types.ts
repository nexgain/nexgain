// NexGain Hospitality: the shape of the business data the AI reads (no database
// code here, so the app's tests can use it too). Loaded by hospitality-data.ts.
import type { DateKey } from './types.ts';

export type HMenuItem = { id: string; name: string; price: number; cost: number | null; category: string; active: boolean };
export type HSale = { id: string; day: DateKey; total: number; source: string; lines: { menuItemId: string | null; name: string; quantity: number; total: number }[] };
export type HExpense = { id: string; day: DateKey; amount: number; category: string; description: string; payee: string; supplierId: string | null; source: string };
export type HSupplier = { id: string; name: string; email: string };
export type HOrder = {
  id: string;
  number: string;
  supplierId: string | null;
  supplierName: string;
  status: string;
  day: DateKey;
  invoiceAmount: number | null;
  invoicePaid: boolean;
  items: { name: string; unit: string; quantity: number }[];
};
export type HProduct = { id: string; supplierId: string; name: string; unit: string; price: number | null };
export type HPriceChange = { productId: string; supplierId: string; oldPrice: number | null; newPrice: number | null; day: DateKey };
/** Paid invoices (catering & functions): revenue. */
export type HInvoice = { day: DateKey; total: number };

export type HospitalityData = {
  businessId: string;
  gstRegistered: boolean;
  menu: HMenuItem[];
  sales: HSale[];
  invoices: HInvoice[];
  expenses: HExpense[];
  suppliers: HSupplier[];
  orders: HOrder[];
  products: HProduct[];
  priceChanges: HPriceChange[];
};
