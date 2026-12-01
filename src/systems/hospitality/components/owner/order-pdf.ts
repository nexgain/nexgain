// NexGain Hospitality: the purchase order PDF for a food order, and emailing
// it to the supplier. Uses the same layout and sending as NexGain Retail's
// supplier orders (src/components/purchase-order/purchase-order.ts). No prices:
// just each item with its amount and unit.
import {
  purchaseOrderDocumentHtml,
  purchaseOrderEmail,
  sendPurchaseOrder,
  sharePurchaseOrderPdf,
  type PoBusiness,
  type SendResult,
} from '@/components/purchase-order/purchase-order';
import type { BusinessProfile } from '@/data/business';
import { itemsText, type FoodOrder, type FoodSupplier } from '@/systems/hospitality/data/ordering';

/** The business details printed on the order (from the owner's sign-up). */
export function poBusiness(b: BusinessProfile | null): PoBusiness {
  return {
    businessName: b?.businessName || 'Our business',
    ownerName: b?.ownerName ?? '',
    logo: b?.logo ?? null,
    abn: b?.abn ?? '',
    phone: b?.phone ?? '',
    email: b?.businessEmail || b?.email || '',
    address: '',
    // Invoices for the order go to the owner's own email.
    invoiceEmail: b?.email || b?.businessEmail || '',
  };
}

const amount = (n: number) => String(Math.round(n * 1000) / 1000);

/** The purchase order as a printable A4 page. */
export function foodOrderHtml(order: FoodOrder, supplier: FoodSupplier | null, business: PoBusiness) {
  const when = order.sentAt ?? order.createdAt;
  return purchaseOrderDocumentHtml(
    {
      number: order.number,
      date: when ? when.slice(0, 10) : new Date().toISOString().slice(0, 10),
      requestedDate: order.requestedDate,
      deliveryAddress: '',
      notes: order.notes,
      supplier: { name: supplier?.name ?? order.supplierName, contactName: supplier?.contactName, phone: supplier?.phone, email: supplier?.email },
      columns: [{ label: 'Item' }, { label: 'Amount', qty: true }, { label: 'Unit' }],
      rows: order.items.map((i) => [i.name, amount(i.quantity), i.unit]),
    },
    business,
  );
}

const fileName = (order: FoodOrder) => `Purchase Order ${order.number}.pdf`;

/**
 * Makes the PDF and opens the email to the supplier with it attached (the
 * owner presses Send in their own email app), or the share sheet with no email
 * app. "error" if the PDF or email couldn't open.
 */
export async function emailFoodOrder(order: FoodOrder, supplier: FoodSupplier, b: BusinessProfile | null): Promise<SendResult | 'error'> {
  const business = poBusiness(b);
  const email = purchaseOrderEmail({
    to: supplier.email,
    number: order.number,
    contactName: supplier.contactName,
    itemsText: itemsText(order.items.length),
    requestedDate: order.requestedDate,
    businessName: business.businessName,
    ownerName: business.ownerName,
    ownerEmail: business.invoiceEmail ?? '',
  });
  try {
    return await sendPurchaseOrder(foodOrderHtml(order, supplier, business), email, fileName(order));
  } catch {
    return 'error';
  }
}

/** The PDF in the share sheet (save, print, email it again...). Returns an error message, or null. */
export async function shareFoodOrderPdf(order: FoodOrder, supplier: FoodSupplier | null, b: BusinessProfile | null): Promise<string | null> {
  try {
    await sharePurchaseOrderPdf(foodOrderHtml(order, supplier, poBusiness(b)), fileName(order));
    return null;
  } catch {
    return 'Couldn’t make the PDF. Please try again.';
  }
}
