// CSV imports for NexGain Delivery & Logistics: parcel manifests (from a
// client), Linkt toll statements and fuel card statements. Column names
// differ between providers, so each column has a few names it's known by.
// No app imports (tested on its own).

/** Splits CSV text into rows of cells (handles "quoted, cells", "" and CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ''));
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Finds the header row and turns the rest into objects keyed by our field names. */
export function mapColumns<K extends string>(rows: string[][], aliases: Record<K, string[]>): { records: Partial<Record<K, string>>[]; found: K[] } {
  const keys = Object.keys(aliases) as K[];
  // The header is the first row (of the first 5) that matches the most column names.
  let best = { index: -1, map: new Map<K, number>() };
  rows.slice(0, 5).forEach((r, index) => {
    const map = new Map<K, number>();
    const cells = r.map(norm);
    for (const k of keys) {
      const i = cells.findIndex((c) => aliases[k].some((a) => c === norm(a)));
      if (i >= 0) map.set(k, i);
    }
    if (map.size > best.map.size) best = { index, map };
  });
  if (best.index < 0) return { records: [], found: [] };
  const records = rows.slice(best.index + 1).map((r) => {
    const out: Partial<Record<K, string>> = {};
    for (const [k, i] of best.map) out[k] = r[i] ?? '';
    return out;
  });
  return { records, found: [...best.map.keys()] };
}

/** "13/12/2026", "2026-12-13", "13-12-26" -> "2026-12-13" (Australian day-first). */
export function parseDateKey(text: string): string | null {
  const t = text.trim();
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) {
    const year = m[3].length === 2 ? `20${m[3]}` : m[3];
    const day = Number(m[1]);
    const month = Number(m[2]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  return null;
}

/** "7:05 PM", "19:05", "19:05:33" -> "19:05". */
export function parseTime(text: string): string | null {
  const m = text.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?$/i);
  if (!m) return null;
  let h = Number(m[1]);
  const ampm = m[3]?.toLowerCase();
  if (ampm === 'pm' && h < 12) h += 12;
  if (ampm === 'am' && h === 12) h = 0;
  if (h > 23) return null;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

/** "$1,234.50", "(4.50)", "-4.50" -> 1234.5 / -4.5. */
export function parseMoney(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const negative = /^\(.*\)$/.test(t) || t.startsWith('-');
  const n = Number(t.replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

/** A date with a time from a statement, e.g. "13/12/2026 07:42" (time can be its own column). */
function dateAndTime(date: string | undefined, time: string | undefined) {
  const d = (date ?? '').trim();
  const [first, ...rest] = d.split(/\s+/);
  const day = parseDateKey(first ?? '');
  const t = parseTime(time ?? '') ?? parseTime(rest.join(' ')) ?? '12:00';
  return day ? { day, time: t } : null;
}

// ---------------------------------------------------------------------------
// Parcel manifests
// ---------------------------------------------------------------------------

export type ManifestRow = { barcode: string; recipientName: string; recipientPhone: string; address: string; suburb: string; postcode: string; notes: string };

const MANIFEST_ALIASES = {
  barcode: ['barcode', 'tracking', 'tracking number', 'tracking no', 'consignment', 'consignment number', 'con note', 'connote', 'article id', 'parcel id', 'label', 'reference'],
  recipientName: ['name', 'recipient', 'recipient name', 'receiver', 'receiver name', 'customer', 'customer name', 'deliver to', 'consignee'],
  recipientPhone: ['phone', 'mobile', 'recipient phone', 'receiver phone', 'contact number', 'phone number', 'customer phone'],
  address: ['address', 'street', 'street address', 'address line 1', 'address1', 'delivery address', 'addr'],
  suburb: ['suburb', 'city', 'town', 'locality'],
  postcode: ['postcode', 'post code', 'postal code', 'zip', 'pc'],
  notes: ['notes', 'instructions', 'delivery instructions', 'comments', 'special instructions'],
};

/** A client's manifest CSV -> parcels. Rows without a barcode are skipped (and counted). */
export function parseManifestCsv(text: string): { rows: ManifestRow[]; skipped: number; error: string | null } {
  const { records, found } = mapColumns(parseCsv(text), MANIFEST_ALIASES);
  if (!found.includes('barcode')) return { rows: [], skipped: 0, error: 'We couldn’t find a barcode / tracking number column. Check the first row has column names.' };
  const seen = new Set<string>();
  const rows: ManifestRow[] = [];
  let skipped = 0;
  for (const r of records) {
    const barcode = (r.barcode ?? '').trim().toUpperCase();
    if (!barcode || seen.has(barcode)) {
      skipped++;
      continue;
    }
    seen.add(barcode);
    rows.push({
      barcode: barcode.slice(0, 80),
      recipientName: (r.recipientName ?? '').slice(0, 100),
      recipientPhone: (r.recipientPhone ?? '').slice(0, 30),
      address: (r.address ?? '').slice(0, 200),
      suburb: (r.suburb ?? '').slice(0, 60),
      postcode: (r.postcode ?? '').slice(0, 10),
      notes: (r.notes ?? '').slice(0, 500),
    });
  }
  return { rows, skipped, error: rows.length ? null : 'No parcels found in that file.' };
}

// ---------------------------------------------------------------------------
// Linkt toll statements
// ---------------------------------------------------------------------------

export type TollRow = { day: string; time: string; tagOrPlate: string; road: string; amount: number; reference: string };

const LINKT_ALIASES = {
  date: ['date', 'trip date', 'travel date', 'transaction date', 'date time', 'date/time', 'trip date time'],
  time: ['time', 'trip time', 'travel time', 'transaction time'],
  tag: ['tag', 'tag number', 'tag no', 'tag id', 'lpn', 'plate', 'licence plate', 'license plate', 'vehicle', 'rego', 'tag/lpn', 'tag / lpn'],
  road: ['road', 'toll road', 'motorway', 'toll point', 'gantry', 'location', 'description', 'toll point description', 'trip'],
  amount: ['amount', 'toll amount', 'charge', 'trip amount', 'total', 'cost', 'amount ($)', 'toll'],
  reference: ['trip id', 'reference', 'transaction id', 'trip number', 'transaction number', 'ref'],
};

/** A Linkt (or other e-tag) CSV statement -> tolls. Credits / payments (zero or negative) are left out. */
export function parseLinktCsv(text: string): { rows: TollRow[]; skipped: number; error: string | null } {
  const { records, found } = mapColumns(parseCsv(text), LINKT_ALIASES);
  if (!found.includes('date') || !found.includes('amount')) return { rows: [], skipped: 0, error: 'This doesn’t look like a toll statement (we need a date and an amount column).' };
  const rows: TollRow[] = [];
  let skipped = 0;
  for (const r of records) {
    const when = dateAndTime(r.date, r.time);
    const amount = parseMoney(r.amount ?? '');
    if (!when || amount === null || amount <= 0) {
      skipped++;
      continue;
    }
    const road = (r.road ?? '').slice(0, 120);
    const tag = (r.tag ?? '').toUpperCase().replace(/\s+/g, '').slice(0, 40);
    rows.push({
      day: when.day,
      time: when.time,
      tagOrPlate: tag,
      road,
      amount,
      // Statements without trip ids still can't be imported twice.
      reference: (r.reference ?? '').trim().slice(0, 80) || `linkt:${when.day}T${when.time}:${tag}:${amount.toFixed(2)}:${road.slice(0, 20)}`,
    });
  }
  return { rows, skipped, error: rows.length ? null : 'No tolls found in that file.' };
}

// ---------------------------------------------------------------------------
// Fuel card statements
// ---------------------------------------------------------------------------

export type FuelRow = { day: string; time: string; last4: string; station: string; fuelType: string; litres: number | null; amount: number; odometerKm: number | null; reference: string };

const FUEL_ALIASES = {
  date: ['date', 'transaction date', 'trans date', 'purchase date', 'date time', 'date/time'],
  time: ['time', 'transaction time', 'trans time'],
  card: ['card', 'card number', 'card no', 'card no.', 'card id', 'pan', 'masked card number'],
  station: ['site', 'station', 'site name', 'location', 'merchant', 'outlet', 'site location', 'retailer'],
  product: ['product', 'fuel', 'fuel type', 'product name', 'grade', 'description'],
  litres: ['litres', 'liters', 'quantity', 'volume', 'qty', 'litres purchased'],
  amount: ['amount', 'total', 'value', 'total amount', 'amount inc gst', 'gross', 'total ($)', 'cost'],
  odometer: ['odometer', 'odo', 'kms', 'odometer reading'],
  reference: ['transaction', 'transaction id', 'reference', 'receipt', 'receipt number', 'docket', 'ref'],
};

/** A fuel card provider's CSV -> fill-ups, matched to cards by their last 4 digits. */
export function parseFuelCsv(text: string): { rows: FuelRow[]; skipped: number; error: string | null } {
  const { records, found } = mapColumns(parseCsv(text), FUEL_ALIASES);
  if (!found.includes('date') || !found.includes('amount')) return { rows: [], skipped: 0, error: 'This doesn’t look like a fuel card statement (we need a date and an amount column).' };
  const rows: FuelRow[] = [];
  let skipped = 0;
  for (const r of records) {
    const when = dateAndTime(r.date, r.time);
    const amount = parseMoney(r.amount ?? '');
    if (!when || amount === null || amount <= 0) {
      skipped++;
      continue;
    }
    const digits = (r.card ?? '').replace(/\D/g, '');
    const litres = parseMoney(r.litres ?? '');
    const odo = parseMoney(r.odometer ?? '');
    const last4 = digits.slice(-4);
    rows.push({
      day: when.day,
      time: when.time,
      last4,
      station: (r.station ?? '').slice(0, 120),
      fuelType: (r.product ?? '').slice(0, 30),
      litres: litres && litres > 0 ? litres : null,
      amount,
      odometerKm: odo && odo > 0 ? Math.round(odo) : null,
      reference: (r.reference ?? '').trim().slice(0, 60) || `${when.day}T${when.time}:${last4}:${amount.toFixed(2)}`,
    });
  }
  return { rows, skipped, error: rows.length ? null : 'No fill-ups found in that file.' };
}
