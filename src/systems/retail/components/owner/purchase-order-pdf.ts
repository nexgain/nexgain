// NexGain Retail: the purchase order PDF sent to a supplier, and sending it.
//
// The PDF (made with expo-print) has the business's logo, name, address, phone
// and email; the supplier's details; the order number, date sent and the
// requested delivery date; a table of product, SKU, size / variant and
// quantity; and the order notes.
//
// Sending: the phone's own email screen opens (expo-mail-composer) addressed to
// the supplier, with the subject, a short message and the PDF attached. The
// owner presses Send in their own email app: NexGain never sends the email
// itself. With no email account set up on the phone, the share sheet opens
// instead (expo-sharing) so the PDF can still be sent or saved.
import { File, Paths } from 'expo-file-system';
import * as MailComposer from 'expo-mail-composer';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import { escapeHtml, sharePdf } from '@/lib/share-pdf';
import { formatOrderDate, invoiceRequestLine, type PurchaseOrder } from '@/systems/retail/data/orders';
import { variantLabel, type Product, type Supplier, type Variant } from '@/systems/retail/data/stock';

/** A4 in PDF points. */
const A4 = { width: 595, height: 842 };

export type PoBusiness = {
  businessName: string;
  ownerName: string;
  logo: string | null;
  abn: string;
  phone: string;
  email: string;
  address: string;
  /** Where the supplier should send the invoice (the owner's email). */
  invoiceEmail?: string;
};

export type PoItem = { product: Product; variant: Variant; quantity: number };

const esc = (t: string) => escapeHtml(t).replace(/\n/g, '<br>');
const dateOf = (iso: string | null) => (iso ? formatOrderDate(iso.slice(0, 10)) : formatOrderDate(new Date().toISOString().slice(0, 10)));

/** The purchase order as a printable A4 page. */
export function purchaseOrderHtml(order: PurchaseOrder, items: PoItem[], supplier: Supplier | null, business: PoBusiness) {
  const lines = (parts: (string | null | undefined)[]) => parts.filter((p): p is string => !!p && !!p.trim()).map(esc).join('<br>');
  const rows = items
    .map(
      ({ product, variant, quantity }) => `<tr>
  <td>${esc(product.name)}</td>
  <td>${esc(variant.sku || product.sku || variant.barcode || product.barcode || '—')}</td>
  <td>${esc(variantLabel(variant) || '—')}</td>
  <td class="qty">${quantity}</td>
</tr>`,
    )
    .join('\n');
  const units = items.reduce((s, i) => s + i.quantity, 0);
  return `<!doctype html>
<html><head><meta charset="utf-8"><style>
  @page { size: A4; margin: 16mm 14mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, Helvetica, Arial, sans-serif; color: #0F172A; font-size: 10.5pt; line-height: 1.4; }
  .top { display: flex; justify-content: space-between; align-items: flex-start; gap: 24px; }
  .logo { max-width: 150px; max-height: 64px; object-fit: contain; display: block; margin-bottom: 8px; }
  .biz strong { font-size: 13pt; }
  .title { text-align: right; }
  .title h1 { margin: 0; font-size: 20pt; letter-spacing: 0.5px; color: #2563EB; }
  .title .num { font-size: 12pt; font-weight: 700; margin-top: 2px; }
  .muted { color: #64748B; }
  .boxes { display: flex; gap: 16px; margin: 22px 0 18px; }
  .box { flex: 1; border: 1px solid #E2E8F0; border-radius: 8px; padding: 10px 12px; }
  .box h2 { margin: 0 0 4px; font-size: 8.5pt; text-transform: uppercase; letter-spacing: 0.6px; color: #64748B; }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; font-size: 8.5pt; text-transform: uppercase; letter-spacing: 0.5px; color: #64748B; border-bottom: 1.5px solid #0F172A; padding: 6px 6px; }
  td { padding: 7px 6px; border-bottom: 1px solid #E2E8F0; vertical-align: top; }
  .qty { text-align: right; font-weight: 700; width: 70px; }
  th.qty { font-weight: 600; }
  .total td { border-bottom: none; font-weight: 700; }
  .notes { margin-top: 18px; border: 1px solid #E2E8F0; border-radius: 8px; padding: 10px 12px; }
  .notes h2 { margin: 0 0 4px; font-size: 8.5pt; text-transform: uppercase; letter-spacing: 0.6px; color: #64748B; }
  .foot { margin-top: 26px; font-size: 9.5pt; }
</style></head><body>
<div class="top">
  <div class="biz">
    ${business.logo ? `<img class="logo" src="${escapeHtml(business.logo)}" alt="">` : ''}
    <strong>${esc(business.businessName || 'Our business')}</strong><br>
    ${lines([business.abn ? `ABN ${business.abn}` : '', business.address, business.phone, business.email])}
  </div>
  <div class="title">
    <h1>PURCHASE ORDER</h1>
    <div class="num">${esc(order.number)}</div>
    <div class="muted">Date: ${esc(dateOf(order.sentAt ?? order.createdAt))}</div>
  </div>
</div>

<div class="boxes">
  <div class="box">
    <h2>Supplier</h2>
    <strong>${esc(supplier?.name ?? '—')}</strong><br>
    ${lines([supplier?.contactName ? `Attn: ${supplier.contactName}` : '', supplier?.address, supplier?.phone, supplier?.email])}
  </div>
  <div class="box">
    <h2>Delivery</h2>
    <strong>Requested by: ${esc(order.requestedDate ? formatOrderDate(order.requestedDate) : 'As soon as possible')}</strong><br>
    ${lines([order.deliveryAddress ? `Deliver to: ${order.deliveryAddress}` : ''])}
  </div>
</div>

<table>
  <thead><tr><th>Product</th><th>SKU / Barcode</th><th>Size / Variant</th><th class="qty">Quantity</th></tr></thead>
  <tbody>
${rows}
    <tr class="total"><td colspan="3" style="text-align:right">Total units</td><td class="qty">${units}</td></tr>
  </tbody>
</table>

${order.notes.trim() ? `<div class="notes"><h2>Order notes</h2>${esc(order.notes.trim())}</div>` : ''}

<div class="foot">
  Please confirm this order and the delivery date by replying to ${esc(business.email || 'this email')}.<br>
  ${business.invoiceEmail ? `<strong>${esc(invoiceRequestLine(business.invoiceEmail))}</strong><br>` : ''}
  ${esc([business.ownerName, business.businessName].filter((x) => x.trim()).join(', '))}
</div>
</body></html>`;
}

/**
 * What happened to the email:
 * - "sent": the phone's email screen confirmed it was sent (iPhone only)
 * - "not_sent": it was cancelled or saved as a draft in the email app (iPhone only)
 * - "ask": NexGain can't tell (Android, the share sheet, a computer), so the owner is asked
 */
export type SendResult = 'sent' | 'not_sent' | 'ask';

/**
 * Makes the PDF and opens the email to the supplier with it attached (or the
 * share sheet when the phone has no email account). The owner presses Send in
 * their own email app; NexGain never sends it itself. Throws if the PDF can't be made.
 */
export async function sendPurchaseOrder(html: string, email: { to: string; subject: string; body: string }, fileName: string): Promise<SendResult> {
  if (Platform.OS === 'web') {
    // On a computer: print / save the PDF, and open a new email in the email program.
    await sharePdf(html, fileName);
    const q = `subject=${encodeURIComponent(email.subject)}&body=${encodeURIComponent(email.body)}`;
    window.open(`mailto:${encodeURIComponent(email.to)}?${q}`, '_self');
    return 'ask';
  }
  const { uri } = await Print.printToFileAsync({ html, ...A4 });
  const named = new File(Paths.cache, fileName.replace(/[\\/:*?"<>|]+/g, '-'));
  await new File(uri).move(named, { overwrite: true });

  if (await MailComposer.isAvailableAsync()) {
    const result = await MailComposer.composeAsync({ recipients: [email.to], subject: email.subject, body: email.body, attachments: [named.uri] });
    // Only iPhone reports truthfully (Android says "sent" even when it wasn't).
    if (Platform.OS !== 'ios') return 'ask';
    return result.status === MailComposer.MailComposerStatus.SENT ? 'sent' : 'not_sent';
  }
  if (!(await Sharing.isAvailableAsync())) throw new Error('This phone can’t send or share files.');
  await Sharing.shareAsync(named.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: email.subject });
  return 'ask';
}
