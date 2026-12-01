// NexGain Retail: printable barcode labels for swing tags and shelves. A PDF
// (A4, 21 labels a page: 3 across, 7 down, the Avery L7160 / J8160 size) with
// each label's product name, size, colour, price and its Code 128 barcode.
// Shared or printed from the phone's share sheet. Also one label on its own
// (printSingleLabel / shareSingleLabel), for a label printer or a reprint.
import { File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import { escapeHtml, sharePdf } from '@/lib/share-pdf';
import { code128Svg } from '@/systems/retail/data/code128';

export type Label = { name: string; option: string; price: string; barcode: string };

export const LABELS_PER_PAGE = 21;

/** The labels as a printable A4 page (or pages). */
export function labelsHtml(labels: Label[]) {
  const cells = labels
    .map(
      (l) => `<div class="label">
  <div class="name">${escapeHtml(l.name)}</div>
  ${l.option ? `<div class="option">${escapeHtml(l.option)}</div>` : ''}
  ${l.price ? `<div class="price">${escapeHtml(l.price)}</div>` : ''}
  <div class="bars">${code128Svg(l.barcode, { height: 60 })}</div>
  <div class="code">${escapeHtml(l.barcode)}</div>
</div>`,
    )
    .join('\n');
  return `<!doctype html>
<html><head><meta charset="utf-8"><style>
  @page { size: A4; margin: 15.1mm 7.2mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, Helvetica, Arial, sans-serif; color: #000; }
  .sheet { display: grid; grid-template-columns: repeat(3, 63.5mm); grid-auto-rows: 38.1mm; column-gap: 2.5mm; }
  .label { padding: 2.5mm 3mm; overflow: hidden; display: flex; flex-direction: column; align-items: center; text-align: center; page-break-inside: avoid; break-inside: avoid; }
  .name { font-size: 9pt; font-weight: 700; line-height: 1.15; max-height: 2.3em; overflow: hidden; }
  .option { font-size: 8pt; line-height: 1.2; }
  .price { font-size: 11pt; font-weight: 700; line-height: 1.2; }
  .bars { width: 100%; height: 11mm; margin-top: auto; }
  .bars svg { width: 100%; height: 100%; display: block; }
  .code { font-family: Menlo, Consolas, monospace; font-size: 7pt; letter-spacing: 0.5px; }
</style></head><body><div class="sheet">
${cells}
</div></body></html>`;
}

/** Makes the labels PDF and opens the share sheet (Save, Print, AirDrop, email...). */
export function shareLabels(labels: Label[], fileName = 'Barcode labels.pdf') {
  return sharePdf(labelsHtml(labels), fileName);
}

// ---------------------------------------------------------------------------
// One label on its own (for a label printer or a single sticker), the same
// size as one label on the A4 sheet: 63.5mm x 38.1mm.
// ---------------------------------------------------------------------------

/** One label's page size in PDF points (1/72 inch). */
const ONE_LABEL = { width: 180, height: 108 };

/** A single label as its own small page: name, size / colour, barcode, and the code underneath. */
export function singleLabelHtml(l: Label) {
  return `<!doctype html>
<html><head><meta charset="utf-8"><style>
  @page { size: 63.5mm 38.1mm; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; width: 63.5mm; height: 38.1mm; }
  body { font-family: -apple-system, Helvetica, Arial, sans-serif; color: #000; }
  .label { width: 63.5mm; height: 38.1mm; padding: 2.5mm 3mm; overflow: hidden; display: flex; flex-direction: column; align-items: center; text-align: center; }
  .name { font-size: 9pt; font-weight: 700; line-height: 1.15; max-height: 2.3em; overflow: hidden; }
  .option { font-size: 8pt; line-height: 1.2; }
  .price { font-size: 10pt; font-weight: 700; line-height: 1.2; }
  .bars { width: 100%; height: 13mm; margin-top: auto; }
  .bars svg { width: 100%; height: 100%; display: block; }
  .code { font-family: Menlo, Consolas, monospace; font-size: 8pt; letter-spacing: 0.5px; }
</style></head><body><div class="label">
  <div class="name">${escapeHtml(l.name)}</div>
  ${l.option ? `<div class="option">${escapeHtml(l.option)}</div>` : ''}
  ${l.price ? `<div class="price">${escapeHtml(l.price)}</div>` : ''}
  <div class="bars">${code128Svg(l.barcode, { height: 60 })}</div>
  <div class="code">${escapeHtml(l.barcode)}</div>
</div></body></html>`;
}

const labelFileName = (l: Label) => `${[l.name || 'Label', l.option].filter(Boolean).join(' ')} label.pdf`.replace(/[\\/:*?"<>|]+/g, '-');

/** Opens the phone's print screen for one label (choose a label printer or AirPrint printer there). */
export async function printSingleLabel(l: Label) {
  if (Platform.OS === 'web') return sharePdf(singleLabelHtml(l), labelFileName(l));
  await Print.printAsync({ html: singleLabelHtml(l), ...ONE_LABEL });
}

/** Saves one label as a label-sized PDF and opens the share sheet (Save to Files, AirDrop, email...). */
export async function shareSingleLabel(l: Label) {
  if (Platform.OS === 'web') return sharePdf(singleLabelHtml(l), labelFileName(l));
  const { uri } = await Print.printToFileAsync({ html: singleLabelHtml(l), ...ONE_LABEL });
  const named = new File(Paths.cache, labelFileName(l));
  await new File(uri).move(named, { overwrite: true });
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device.');
  await Sharing.shareAsync(named.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: labelFileName(l) });
}
