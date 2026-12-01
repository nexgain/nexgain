// Purchase orders to suppliers: the PDF and sending it. Shared by NexGain
// Retail (clothing / shop stock orders) and NexGain Hospitality (food orders
// from suppliers), so both send exactly the same layout the same way.
//
// The PDF (made with expo-print) has the business's logo, name, address, phone
// and email; the supplier's details; the order number, date and requested
// delivery date; a table of what's ordered; and the order notes.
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

export type PoSupplier = { name: string; contactName?: string; address?: string; phone?: string; email?: string };

/** One purchase order, ready to lay out. */
export type PoDocument = {
  number: string;
  /** "YYYY-MM-DD": the date on the order. */
  date: string;
  /** "YYYY-MM-DD", or null for "As soon as possible". */
  requestedDate: string | null;
  deliveryAddress: string;
  notes: string;
  supplier: PoSupplier | null;
  /** The table's columns; `qty` columns are right-aligned and bold. */
  columns: { label: string; qty?: boolean }[];
  /** One row per item: the text of each column. */
  rows: string[][];
  /** An optional last row, e.g. "Total units" and 45. */
  total?: { label: string; value: string };
};

/** "Fri 24 Jan 2025" for "2025-01-24" ("Not set" for none). */
export function formatOrderDay(dateKey: string | null) {
  if (!dateKey) return 'Not set';
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

/** "Please send the invoice for these products to owner@shop.com." */
export const invoiceRequestLine = (ownerEmail: string) => `Please send the invoice for these products to ${ownerEmail.trim()}.`;

const esc = (t: string) => escapeHtml(t).replace(/\n/g, '<br>');

/** The purchase order as a printable A4 page. */
export function purchaseOrderDocumentHtml(doc: PoDocument, business: PoBusiness) {
  const lines = (parts: (string | null | undefined)[]) => parts.filter((p): p is string => !!p && !!p.trim()).map(esc).join('<br>');
  const cell = (text: string, i: number) => (doc.columns[i]?.qty ? `<td class="qty">${esc(text)}</td>` : `<td>${esc(text)}</td>`);
  const rows = doc.rows.map((r) => `<tr>\n  ${r.map(cell).join('\n  ')}\n</tr>`).join('\n');
  const head = doc.columns.map((c) => (c.qty ? `<th class="qty">${esc(c.label)}</th>` : `<th>${esc(c.label)}</th>`)).join('');
  const s = doc.supplier;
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
    <div class="num">${esc(doc.number)}</div>
    <div class="muted">Date: ${esc(formatOrderDay(doc.date))}</div>
  </div>
</div>

<div class="boxes">
  <div class="box">
    <h2>Supplier</h2>
    <strong>${esc(s?.name ?? '—')}</strong><br>
    ${lines([s?.contactName ? `Attn: ${s.contactName}` : '', s?.address, s?.phone, s?.email])}
  </div>
  <div class="box">
    <h2>Delivery</h2>
    <strong>Requested by: ${esc(doc.requestedDate ? formatOrderDay(doc.requestedDate) : 'As soon as possible')}</strong><br>
    ${lines([doc.deliveryAddress ? `Deliver to: ${doc.deliveryAddress}` : ''])}
  </div>
</div>

<table>
  <thead><tr>${head}</tr></thead>
  <tbody>
${rows}
${doc.total ? `    <tr class="total"><td colspan="${Math.max(1, doc.columns.length - 1)}" style="text-align:right">${esc(doc.total.label)}</td><td class="qty">${esc(doc.total.value)}</td></tr>` : ''}
  </tbody>
</table>

${doc.notes.trim() ? `<div class="notes"><h2>Order notes</h2>${esc(doc.notes.trim())}</div>` : ''}

<div class="foot">
  Please confirm this order and the delivery date by replying to ${esc(business.email || 'this email')}.<br>
  ${business.invoiceEmail ? `<strong>${esc(invoiceRequestLine(business.invoiceEmail))}</strong><br>` : ''}
  ${esc([business.ownerName, business.businessName].filter((x) => x.trim()).join(', '))}
</div>
</body></html>`;
}

/**
 * The email that goes with the PDF: a short, polite note asking the supplier
 * to confirm the order and the delivery date, and to send the invoice to the
 * owner's email, signed with the owner's name and the business.
 */
export function purchaseOrderEmail(o: {
  to: string;
  number: string;
  /** Hi <first name>. */
  contactName: string;
  /** "45 items" or "6 lines". */
  itemsText: string;
  requestedDate: string | null;
  businessName: string;
  ownerName: string;
  ownerEmail: string;
}) {
  const businessName = o.businessName.trim() || 'NexGain';
  const body = [
    `Hi${o.contactName.trim() ? ` ${o.contactName.trim().split(' ')[0]}` : ''},`,
    '',
    `Please find attached our purchase order ${o.number} (${o.itemsText}).`,
    ...(o.requestedDate ? [`We’d like it delivered by ${formatOrderDay(o.requestedDate)}.`] : []),
    '',
    'Could you please reply to confirm the order and the delivery date?',
    ...(o.ownerEmail.trim() ? ['', invoiceRequestLine(o.ownerEmail)] : []),
    '',
    'Thank you,',
    ...(o.ownerName.trim() ? [o.ownerName.trim()] : []),
    businessName,
  ].join('\n');
  return { to: o.to.trim(), subject: `Purchase Order ${o.number} – ${businessName}`, body };
}

/**
 * What happened to the email:
 * - "sent": the phone's email screen confirmed it was sent (iPhone only)
 * - "not_sent": it was cancelled or saved as a draft in the email app (iPhone only)
 * - "ask": NexGain can't tell (Android, the share sheet, a computer), so the owner is asked
 */
export type SendResult = 'sent' | 'not_sent' | 'ask';

/** Makes the PDF file (named `fileName`) on the phone. */
async function pdfFile(html: string, fileName: string) {
  const { uri } = await Print.printToFileAsync({ html, ...A4 });
  const named = new File(Paths.cache, fileName.replace(/[\\/:*?"<>|]+/g, '-'));
  await new File(uri).move(named, { overwrite: true });
  return named;
}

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
  const named = await pdfFile(html, fileName);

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

/** Opens the PDF in the share sheet (Save to Files, Print, email...), e.g. to re-download a past order. */
export async function sharePurchaseOrderPdf(html: string, fileName: string) {
  if (Platform.OS === 'web') return sharePdf(html, fileName);
  const named = await pdfFile(html, fileName);
  if (!(await Sharing.isAvailableAsync())) throw new Error('This phone can’t share files.');
  await Sharing.shareAsync(named.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: fileName });
}
