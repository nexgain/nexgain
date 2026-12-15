// Lightspeed Retail X-Series (formerly Vend): read-only. Turns Lightspeed sales
// into NexGain sales (see import.ts), imports the store's products, and sets up
// the "a sale changed" webhook.
//
// Docs (checked Dec 2026, API version 2026-10):
//   Login + tokens  https://x-series-api.lightspeedhq.com/docs/authorization
//   Scopes          https://x-series-api.lightspeedhq.com/docs/scopes
//   Sales           https://x-series-api.lightspeedhq.com/reference/listsales
//   Sale states     https://x-series-api.lightspeedhq.com/docs/sales_statuses
//   Returns         https://x-series-api.lightspeedhq.com/docs/sales_returns
//   Products        https://x-series-api.lightspeedhq.com/reference/listproducts
//   Paging          https://x-series-api.lightspeedhq.com/docs/pagination ("after" = the
//                   last page's version.max, until an empty page comes back)
//   Webhooks        https://x-series-api.lightspeedhq.com/docs/webhooks
//   Rate limits     https://x-series-api.lightspeedhq.com/docs/rate_limiting
//
// How each sale is handled (idempotent: keyed by the Lightspeed sale id):
//   state "closed"           a sale: saved, items matched, revenue (and retail stock) counted.
//   state "parked"/"pending" not finished yet (a parked or on-account sale): skipped
//                            until it's closed.
//   state "voided"           cancelled: if NexGain already has it, it's reversed (revenue
//                            and stock back); if not, it's skipped.
//   a return                 Lightspeed rings it up as a NEW sale (return.is_return) with
//                            negative quantities and return.original_sale_id: saved as its own
//                            sale linked to the original; the database takes it off the
//                            original's revenue (and puts retail stock back).
import { ACCOUNT_COLUMNS, isDomainPrefix, lightspeedApi, ReconnectNeeded, workingAccessToken, type AccountRow, type adminDb } from '../connections.ts';
import { saveSale, type PaymentMethod, type SaleIn, type SaleLineIn } from './import.ts';

type Db = ReturnType<typeof adminDb>;

// ---------------------------------------------------------------------------
// Lightspeed's shapes (only the fields NexGain reads; all optional, never trusted)
// ---------------------------------------------------------------------------

type Num = number | string | null | undefined;

export type LsLine = {
  id?: string;
  quantity?: Num;
  product?: { id?: string; name?: string; sku?: string } | null;
  pricing?: { price?: Num; total?: Num; discount?: Num; discount_total?: Num } | null;
  tax?: { amount?: Num; total?: Num } | null;
  return?: { is_return?: boolean } | null;
};

export type LsPayment = {
  id?: string;
  amount?: Num;
  deleted_at?: string | null;
  type?: { id?: string | number; name?: string; label?: string; config_id?: string } | null;
};

export type LsSale = {
  id: string;
  date?: string;
  created_at?: string;
  deleted_at?: string | null;
  state?: string;
  /** Deprecated by Lightspeed but still sent: SAVED, CLOSED, VOIDED, LAYBY... */
  status?: string;
  invoice_number?: string;
  note?: string | null;
  source?: { outlet_id?: string; register_id?: string; author?: { id?: string; name?: string } } | null;
  totals?: { price?: Num; price_incl_tax?: Num; tax?: Num } | null;
  return?: { is_return?: boolean; original_sale_id?: string | null } | null;
  line_items?: LsLine[];
  payments?: LsPayment[];
};

type LsPaymentType = { id: string; name?: string; payment_type?: { name?: string; category?: string; subcategory?: string } | null };
type LsOutlet = { id: string; name?: string };
type LsRegister = { id: string; name?: string; outlet_id?: string; is_ecom?: boolean };

export type LsProduct = {
  id: string;
  family_id?: string;
  variant_name?: string | null;
  sku?: string | null;
  deleted_at?: string | null;
  active?: { in_store?: boolean } | null;
  codes?: { type?: string; code?: string }[];
  prices?: { price_excluding_tax?: Num; price_including_tax?: Num; tax?: Num } | null;
  variant_attributes?: string[];
};
type LsFamily = { id: string; name?: string; category_id?: string | null; deleted_at?: string | null };
type LsCategory = { id: string; name?: string };

/** What NexGain needs to make sense of a sale. */
export type Lookups = {
  outlets: Map<string, LsOutlet>;
  registers: Map<string, LsRegister>;
  paymentTypes: Map<string, LsPaymentType>;
};

// ---------------------------------------------------------------------------
// Turning a sale into NexGain's shape (pure: tested in lightspeed_test.ts)
// ---------------------------------------------------------------------------

const n = (v: Num) => {
  const x = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(x) ? x : 0;
};
const round2 = (x: number) => Math.round(x * 100) / 100;

/** Cash, card or something else, from the payment type's name (Lightspeed gives no fixed list). */
export function paymentKind(...names: (string | null | undefined)[]): 'cash' | 'card' | 'other' {
  const text = names.filter(Boolean).join(' ').toLowerCase();
  // Not new money from a card: gift cards, vouchers, store credit, account, loyalty, layby.
  if (/gift|voucher|store credit|on account|account|loyalty|layby|lay-by/.test(text)) return 'other';
  if (/\bcash\b/.test(text)) return 'cash';
  if (/card|eftpos|credit|debit|visa|master|amex|american express|tyro|square|stripe|zeller|smartpay|windcave|lightspeed pay|apple pay|google pay|tap/.test(text)) return 'card';
  return 'other';
}

/** One kind of payment, or "mixed". */
export function methodOf(kinds: ('cash' | 'card' | 'other')[]): PaymentMethod {
  const unique = [...new Set(kinds)];
  if (unique.length === 0) return 'other';
  return unique.length === 1 ? unique[0] : 'mixed';
}

/** "Cash $10.00 · Card $40.00" (never card numbers: Lightspeed doesn't send them). */
export function paymentText(parts: { name: string; amount: number }[]) {
  return parts
    .map((p) => `${p.name} ${p.amount < 0 ? '-' : ''}$${Math.abs(p.amount).toFixed(2)}`)
    .join(' · ')
    .slice(0, 100);
}

/**
 * The line's total including GST. Lightspeed keeps prices without tax and the tax
 * separately; the docs don't say which the line "total" is, so check against the
 * sale's own total and use whichever adds up.
 */
export function lineTotals(lines: LsLine[], saleTotalInclTax: number) {
  const ex = lines.map((l) => n(l.pricing?.total));
  const tax = lines.map((l) => n(l.tax?.total));
  const withTax = ex.map((x, i) => x + tax[i]);
  const sum = (a: number[]) => a.reduce((t, x) => t + x, 0);
  const totalIsInclusive = Math.abs(sum(withTax) - saleTotalInclTax) > 0.05 && Math.abs(sum(ex) - saleTotalInclTax) <= 0.05;
  return lines.map((_, i) => ({ total: round2(totalIsInclusive ? ex[i] : withTax[i]), gst: round2(tax[i]) }));
}

/** A closed or voided sale in NexGain's shape. null = not a sale yet (parked, pending, deleted). */
export function toSale(sale: LsSale, look: Lookups): SaleIn | null {
  const state = (sale.state ?? '').toLowerCase();
  const legacy = (sale.status ?? '').toUpperCase();
  const voided = state === 'voided' || legacy === 'VOIDED';
  const closed = state === 'closed' || /CLOSED$/.test(legacy);
  if (sale.deleted_at || (!voided && !closed)) return null;

  const register = look.registers.get(sale.source?.register_id ?? '');
  const outlet = look.outlets.get(sale.source?.outlet_id ?? register?.outlet_id ?? '');
  const total = n(sale.totals?.price_incl_tax);
  const items = (sale.line_items ?? []).filter((l) => n(l.quantity) !== 0);
  const money = lineTotals(items, total);
  const lines: SaleLineIn[] = items.map((l, i) => ({
    // The product's Lightspeed id: the same key the product import links (pos_item_links).
    itemKey: l.product?.id ? `ls:${l.product.id}` : `name:${(l.product?.name ?? 'item').toLowerCase()}`,
    name: (l.product?.name ?? '').trim() || 'Item',
    variation: '',
    sku: (l.product?.sku ?? '').trim(),
    quantity: n(l.quantity),
    total: money[i].total,
    gst: money[i].gst,
    discount: round2(n(l.pricing?.discount_total)),
  }));
  const payments = (sale.payments ?? [])
    .filter((p) => !p.deleted_at)
    .map((p) => {
      const t = look.paymentTypes.get(String(p.type?.config_id ?? ''));
      const name = (p.type?.label || p.type?.name || t?.name || 'Payment').trim();
      return { name, amount: n(p.amount), kind: paymentKind(name, t?.name, t?.payment_type?.name, t?.payment_type?.category, t?.payment_type?.subcategory) };
    });

  return {
    source: 'lightspeed',
    externalId: sale.id,
    channel: register?.is_ecom ? 'online' : 'in_person',
    paymentMethod: methodOf(payments.map((p) => p.kind)),
    paymentDetail: paymentText(payments),
    total: round2(total),
    gst: round2(n(sale.totals?.tax)),
    tip: 0,
    fees: 0,
    refunded: 0,
    staffName: (sale.source?.author?.name ?? '').trim(),
    locationName: [outlet?.name, register?.name].filter(Boolean).join(' · '),
    soldAt: sale.date || sale.created_at || new Date().toISOString(),
    description: [sale.invoice_number ? `Lightspeed sale ${sale.invoice_number}` : 'Lightspeed sale', sale.note ?? ''].filter(Boolean).join(' · '),
    status: voided ? 'voided' : 'completed',
    returnOfExternalId: sale.return?.is_return ? (sale.return.original_sale_id ?? null) : null,
    lines,
  };
}

/** A product (with its family and category) in the shape the database's catalog import wants. */
export function toCatalogItem(p: LsProduct, families: Map<string, LsFamily>, categories: Map<string, LsCategory>) {
  if (p.deleted_at) return null;
  const family = p.family_id ? families.get(p.family_id) : undefined;
  if (family?.deleted_at) return null;
  const variant = (p.variant_name ?? '').trim() || (p.variant_attributes ?? []).filter(Boolean).join(' / ');
  const name = (family?.name ?? '').trim() || (p.variant_name ?? '').trim() || (p.sku ?? '').trim();
  if (!name) return null;
  const incl = p.prices?.price_including_tax;
  const price = incl !== null && incl !== undefined && incl !== '' ? n(incl) : n(p.prices?.price_excluding_tax) + n(p.prices?.tax);
  // A real barcode first (EAN / UPC / ISBN...), then any custom code.
  const codes = p.codes ?? [];
  const barcode = (codes.find((c) => c.type && c.type !== 'CUSTOM' && c.code)?.code ?? codes.find((c) => c.code)?.code ?? '').trim();
  return {
    key: `ls:${p.id}`,
    family: p.family_id ? `ls:${p.family_id}` : `ls:${p.id}`,
    name: name.slice(0, 100),
    variant: name === variant ? '' : variant.slice(0, 40),
    sku: (p.sku ?? '').trim().slice(0, 60),
    barcode: barcode.slice(0, 64),
    price: round2(Math.max(price, 0)),
    category: (family?.category_id ? categories.get(family.category_id)?.name : '')?.trim().slice(0, 60) ?? '',
  };
}

// ---------------------------------------------------------------------------
// Talking to Lightspeed
// ---------------------------------------------------------------------------

export class LightspeedError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const PAGE_SIZE = 100;

export class LightspeedClient {
  private lookups: Lookups | null = null;

  constructor(
    private db: Db,
    readonly row: AccountRow,
    readonly prefix: string,
    readonly businessId: string,
  ) {}

  private static from(db: Db, row: (AccountRow & { business_id: string }) | null) {
    if (!row || !isDomainPrefix(row.external_id)) return null;
    return new LightspeedClient(db, row, row.external_id, row.business_id);
  }

  static async forBusiness(db: Db, businessId: string) {
    const { data } = await db.from('connected_accounts').select(`${ACCOUNT_COLUMNS}, business_id`).eq('business_id', businessId).eq('provider', 'lightspeed').maybeSingle();
    return LightspeedClient.from(db, data as (AccountRow & { business_id: string }) | null);
  }

  static async forConnection(db: Db, connectionId: string) {
    const { data } = await db.from('connected_accounts').select(`${ACCOUNT_COLUMNS}, business_id`).eq('id', connectionId).eq('provider', 'lightspeed').maybeSingle();
    return LightspeedClient.from(db, data as (AccountRow & { business_id: string }) | null);
  }

  /** GET with a working token. 401/403 = the owner needs to connect again; one wait on a 429. */
  async get<T>(path: string, query: Record<string, string | number | string[]> = {}): Promise<T> {
    const url = new URL(`${lightspeedApi(this.prefix)}${path}`);
    for (const [k, v] of Object.entries(query)) {
      if (Array.isArray(v)) for (const x of v) url.searchParams.append(k, x);
      else url.searchParams.set(k, String(v));
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await workingAccessToken(this.db, this.row);
      const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
      if (res.status === 401 || res.status === 403) throw new ReconnectNeeded();
      if (res.status === 429 && attempt === 0) {
        // Retry-After is a date (https://x-series-api.lightspeedhq.com/docs/rate_limiting); wait at most 10 seconds here.
        const at = Date.parse(res.headers.get('Retry-After') ?? '');
        const wait = Number.isFinite(at) ? Math.min(Math.max(at - Date.now(), 1000), 10_000) : 5000;
        await new Promise((r) => setTimeout(r, wait));
        continue;
      }
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new LightspeedError(res.status, `Lightspeed ${res.status}: ${JSON.stringify(body).slice(0, 200)}`);
      return body as T;
    }
    throw new LightspeedError(429, 'Lightspeed is busy (rate limit). Try again in a few minutes.');
  }

  /** One page of a version-paged list. version = where to carry on; empty data = the end. */
  page<T>(path: string, after: number, extra: Record<string, string | number | string[]> = {}) {
    return this.get<{ data?: T[]; version?: { max?: number | null }; includes?: Record<string, unknown> }>(path, { after, page_size: PAGE_SIZE, ...extra });
  }

  private async all<T>(path: string) {
    const out: T[] = [];
    let after = 0;
    for (let i = 0; i < 50; i++) {
      const p = await this.page<T>(path, after);
      const data = p.data ?? [];
      if (!data.length || p.version?.max == null) break;
      out.push(...data);
      after = p.version.max;
    }
    return out;
  }

  /** Outlets, registers and payment types (once per run). */
  async lookup(): Promise<Lookups> {
    if (this.lookups) return this.lookups;
    const [outlets, registers, paymentTypes] = await Promise.all([
      this.all<LsOutlet>('/outlets'),
      this.all<LsRegister>('/registers'),
      this.all<LsPaymentType>('/payment_types'),
    ]);
    this.lookups = {
      outlets: new Map(outlets.map((o) => [o.id, o])),
      registers: new Map(registers.map((r) => [r.id, r])),
      paymentTypes: new Map(paymentTypes.map((t) => [String(t.id), t])),
    };
    return this.lookups;
  }

  async sale(id: string) {
    const body = await this.get<{ data?: LsSale }>(`/sales/${encodeURIComponent(id)}`);
    return body.data ?? null;
  }
}

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------

/** Saves the sales that are finished (closed or voided). Returns how many were saved. */
export async function importSales(db: Db, client: LightspeedClient, sales: LsSale[], sinceIso?: string) {
  const look = await client.lookup();
  let saved = 0;
  for (const raw of sales) {
    const sale = toSale(raw, look);
    if (!sale) continue;
    if (sinceIso && sale.soldAt < sinceIso && sale.status !== 'voided') continue;
    if (sale.status === 'voided') {
      // Only matters if NexGain counted it before; a sale voided before NexGain saw it is skipped.
      const { data } = await db.from('pos_sales').select('id').eq('business_id', client.businessId).eq('source', 'lightspeed').eq('external_id', sale.externalId).maybeSingle();
      if (!data) continue;
    }
    await saveSale(db, client.businessId, sale);
    saved++;
  }
  return saved;
}

/**
 * Catches up from Lightspeed's change feed: every sale changed since `after`
 * (a version number), for up to `budgetMs`. Returns where to carry on next time.
 */
export async function syncSales(db: Db, client: LightspeedClient, after: number, budgetMs: number, sinceIso?: string) {
  const started = Date.now();
  let version = after;
  let imported = 0;
  let done = false;
  while (Date.now() - started < budgetMs) {
    const p = await client.page<LsSale>('/sales', version);
    const data = p.data ?? [];
    if (!data.length || p.version?.max == null) {
      done = true;
      break;
    }
    imported += await importSales(db, client, data, sinceIso);
    version = p.version.max;
  }
  return { imported, version, done };
}

/**
 * The store's products into NexGain (a page at a time, from version `after`):
 * retail -> matched to products by SKU / barcode, the rest created; leisure ->
 * menu items (drinks, snacks, games, entry passes...). Never creates duplicates
 * (the database remembers each Lightspeed product: pos_item_links).
 */
export async function importCatalog(db: Db, client: LightspeedClient, after: number, budgetMs: number) {
  const started = Date.now();
  let version = after;
  const totals = { matched: 0, created: 0, done: false, version };
  while (Date.now() - started < budgetMs) {
    const p = await client.page<LsProduct>('/products', version, { 'includes[]': ['families', 'categories'] });
    const data = p.data ?? [];
    if (!data.length || p.version?.max == null) {
      totals.done = true;
      break;
    }
    const inc = (p.includes ?? {}) as { product_families?: LsFamily[]; categories?: LsCategory[] };
    const families = new Map((inc.product_families ?? []).map((f) => [f.id, f]));
    const categories = new Map((inc.categories ?? []).map((c) => [c.id, c]));
    const items = data.map((x) => toCatalogItem(x, families, categories)).filter(Boolean);
    if (items.length) {
      const { data: r, error } = await db.rpc('pos_import_catalog', { p_business: client.businessId, p_source: 'lightspeed', p_items: items });
      if (error) throw new Error(`importing products: ${error.message}`);
      totals.matched += Number((r as { matched?: number })?.matched ?? 0);
      totals.created += Number((r as { created?: number })?.created ?? 0);
    }
    version = p.version.max;
  }
  totals.version = version;
  return totals;
}

/** Asks Lightspeed to tell NexGain about every sale change (sale.update). Fine to call again. */
export async function ensureLightspeedWebhook(connectionId: string, prefix: string, accessToken: string) {
  // The connection id in the address says which store it's from (Lightspeed's payload
  // doesn't promise to). The signature check proves it really came from Lightspeed.
  const url = `${Deno.env.get('SUPABASE_URL')}/functions/v1/lightspeed-webhook?c=${connectionId}`;
  const res = await fetch(`${lightspeedApi(prefix)}/webhooks`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ active: true, type: 'sale.update', url }),
  });
  // 409: already set up (same type and address).
  if (!res.ok && res.status !== 409) throw new Error(`Lightspeed webhook ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

// ---------------------------------------------------------------------------
// One sync run (used by "Sync now" in the app and the 5-minute timer)
// ---------------------------------------------------------------------------

const BACKFILL_DAYS = 90;

/**
 * Does up to `budgetMs` of work and remembers where it got to (pos_sync_state):
 *   1. the store's products (first time only; resumes where it stopped);
 *   2. sales: the first time, everything sold in the last 90 days; after that,
 *      every sale changed since last time (Lightspeed's change feed, by version),
 *      so missed webhooks never lose a sale.
 * done = caught up.
 */
export async function runLightspeedSync(db: Db, client: LightspeedClient, budgetMs: number) {
  const started = Date.now();
  const left = () => budgetMs - (Date.now() - started);
  const { data: st } = await db.from('pos_sync_state').select('*').eq('business_id', client.businessId).eq('source', 'lightspeed').maybeSingle();
  const note = (changes: Record<string, unknown>) =>
    db.from('pos_sync_state').upsert({ business_id: client.businessId, source: 'lightspeed', ...changes }, { onConflict: 'business_id,source' });

  // 1. Products.
  let products = { matched: 0, created: 0 };
  if (!st?.catalog_done_at) {
    const r = await importCatalog(db, client, Number(st?.catalog_cursor ?? 0) || 0, Math.max(left() * 0.6, 5000));
    products = { matched: r.matched, created: r.created };
    await note({ catalog_cursor: String(r.version), ...(r.done ? { catalog_done_at: new Date().toISOString() } : {}) });
    if (!r.done) return { done: false, imported: 0, products };
  }

  // 2. Sales.
  const backfilling = !st?.backfill_done_at;
  const since: string | undefined = backfilling ? (st?.synced_from ?? new Date(Date.now() - BACKFILL_DAYS * 86_400_000).toISOString()) : undefined;
  const r = await syncSales(db, client, Number(st?.sync_cursor ?? 0) || 0, Math.max(left(), 3000), since);
  await note({
    sync_cursor: String(r.version),
    last_synced_at: new Date().toISOString(),
    last_error: '',
    ...(backfilling ? { synced_from: since } : {}),
    ...(backfilling && r.done ? { backfill_done_at: new Date().toISOString() } : {}),
  });
  return { done: r.done, imported: r.imported, products };
}

// ---------------------------------------------------------------------------
// Webhook signatures (https://x-series-api.lightspeedhq.com/docs/webhooks)
// ---------------------------------------------------------------------------

function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** The X-Signature header checked against HMAC-SHA256(body, client secret), as hex or base64. */
export async function validSignature(raw: string, header: string | null, secret: string) {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.trim().split('=')).map(([k, ...v]) => [k.toLowerCase(), v.join('=')]));
  const given = (parts.signature ?? '').trim();
  const algorithm = (parts.algorithm ?? 'HMAC-SHA256').toUpperCase();
  if (!given || algorithm !== 'HMAC-SHA256') return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)));
  const hex = [...sig].map((b) => b.toString(16).padStart(2, '0')).join('');
  let bin = '';
  for (const b of sig) bin += String.fromCharCode(b);
  const b64 = btoa(bin);
  return sameText(hex, given.toLowerCase()) || sameText(b64, given) || sameText(b64.replace(/=+$/, ''), given.replace(/=+$/, ''));
}
