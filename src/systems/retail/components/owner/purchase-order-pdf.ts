// NexGain Retail: the purchase order PDF sent to a supplier, and sending it.
//
// The layout and the sending are shared with NexGain Hospitality's food
// orders (src/components/purchase-order/purchase-order.ts): this fills in the
// retail details: a table of product, SKU, size / variant and quantity, with
// the total units.
//
// Sending: the phone's own email screen opens (expo-mail-composer) addressed to
// the supplier, with the subject, a short message and the PDF attached. The
// owner presses Send in their own email app: NexGain never sends the email
// itself. With no email account set up on the phone, the share sheet opens
// instead (expo-sharing) so the PDF can still be sent or saved.
import { purchaseOrderDocumentHtml, type PoBusiness } from '@/components/purchase-order/purchase-order';
import { type PurchaseOrder } from '@/systems/retail/data/orders';
import { variantLabel, type Product, type Supplier, type Variant } from '@/systems/retail/data/stock';

export { sendPurchaseOrder, type PoBusiness, type SendResult } from '@/components/purchase-order/purchase-order';

export type PoItem = { product: Product; variant: Variant; quantity: number };

/** The purchase order as a printable A4 page. */
export function purchaseOrderHtml(order: PurchaseOrder, items: PoItem[], supplier: Supplier | null, business: PoBusiness) {
  const when = order.sentAt ?? order.createdAt;
  return purchaseOrderDocumentHtml(
    {
      number: order.number,
      date: when ? when.slice(0, 10) : new Date().toISOString().slice(0, 10),
      requestedDate: order.requestedDate,
      deliveryAddress: order.deliveryAddress,
      notes: order.notes,
      supplier: supplier ? { name: supplier.name, contactName: supplier.contactName, address: supplier.address, phone: supplier.phone, email: supplier.email } : null,
      columns: [{ label: 'Product' }, { label: 'SKU / Barcode' }, { label: 'Size / Variant' }, { label: 'Quantity', qty: true }],
      rows: items.map(({ product, variant, quantity }) => [
        product.name,
        variant.sku || product.sku || variant.barcode || product.barcode || '—',
        variantLabel(variant) || '—',
        String(quantity),
      ]),
      total: { label: 'Total units', value: String(items.reduce((s, i) => s + i.quantity, 0)) },
    },
    business,
  );
}
