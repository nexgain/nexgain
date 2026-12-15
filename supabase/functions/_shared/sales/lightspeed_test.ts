// Run with: npx deno test --allow-env supabase/functions/_shared/sales/lightspeed_test.ts
// Lightspeed sales shaped like the API 2026-10 docs (x-series-api.lightspeedhq.com/reference/listsales).
import { lineTotals, methodOf, paymentKind, toCatalogItem, toSale, type Lookups, type LsSale } from './lightspeed.ts';
import { validSignature } from './lightspeed.ts';

function eq(actual: unknown, expected: unknown, what: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const look: Lookups = {
  outlets: new Map([['o1', { id: 'o1', name: 'Main St' }]]),
  registers: new Map([
    ['r1', { id: 'r1', name: 'Front till', outlet_id: 'o1' }],
    ['web', { id: 'web', name: 'Online', outlet_id: 'o1', is_ecom: true }],
  ]),
  paymentTypes: new Map([
    ['pt-cash', { id: 'pt-cash', name: 'Cash' }],
    ['pt-eft', { id: 'pt-eft', name: 'Tyro EFTPOS' }],
  ]),
};

const closed: LsSale = {
  id: 'sale-1',
  date: '2026-12-08T01:00:00Z',
  state: 'closed',
  invoice_number: '1042',
  source: { outlet_id: 'o1', register_id: 'r1', author: { name: 'Alex' } },
  // Two tees at $30 (incl. GST) and a cap at $20 with $2 off: $78 incl. GST, GST $7.09.
  totals: { price: 70.91, price_incl_tax: 78, tax: 7.09 },
  line_items: [
    { product: { id: 'p1', name: 'Tee', sku: 'TEE-1' }, quantity: 2, pricing: { price: 27.27, total: 54.55, discount_total: 0 }, tax: { total: 5.45 } },
    { product: { id: 'p2', name: 'Cap', sku: 'CAP' }, quantity: 1, pricing: { price: 16.36, total: 16.36, discount_total: 1.82 }, tax: { total: 1.64 } },
  ],
  payments: [
    { amount: 50, type: { name: 'Tyro EFTPOS', config_id: 'pt-eft' } },
    { amount: 28, type: { name: 'Cash', config_id: 'pt-cash' } },
  ],
};

Deno.test('a closed sale: totals, GST, items, payments, till and staff', () => {
  const s = toSale(closed, look)!;
  eq([s.total, s.gst, s.status, s.channel], [78, 7.09, 'completed', 'in_person'], 'totals');
  eq(s.lines.map((l) => [l.itemKey, l.quantity, l.total, l.gst, l.discount]), [['ls:p1', 2, 60, 5.45, 0], ['ls:p2', 1, 18, 1.64, 1.82]], 'lines incl. GST');
  eq([s.paymentMethod, s.paymentDetail], ['mixed', 'Tyro EFTPOS $50.00 · Cash $28.00'], 'payments');
  eq([s.staffName, s.locationName, s.description], ['Alex', 'Main St · Front till', 'Lightspeed sale 1042'], 'who / where');
});

Deno.test('parked, pending and deleted sales are skipped; voided ones are marked', () => {
  eq(toSale({ ...closed, state: 'parked' }, look), null, 'parked');
  eq(toSale({ ...closed, state: 'pending' }, look), null, 'pending (on account / layby)');
  eq(toSale({ ...closed, deleted_at: '2026-12-08T02:00:00Z' }, look), null, 'deleted');
  eq(toSale({ ...closed, state: 'voided' }, look)?.status, 'voided', 'voided');
  // The older "status" field (still sent, deprecated) works too.
  eq(toSale({ ...closed, state: undefined, status: 'LAYBY_CLOSED' }, look)?.status, 'completed', 'legacy status');
});

Deno.test('a return is its own sale with negative quantities, linked to the original', () => {
  const ret = toSale(
    {
      ...closed,
      id: 'ret-1',
      totals: { price_incl_tax: -30, tax: -2.73 },
      return: { is_return: true, original_sale_id: 'sale-1' },
      line_items: [{ product: { id: 'p1', name: 'Tee' }, quantity: -1, pricing: { total: -27.27 }, tax: { total: -2.73 } }],
      payments: [{ amount: -30, type: { name: 'Cash', config_id: 'pt-cash' } }],
    },
    look,
  )!;
  eq([ret.total, ret.returnOfExternalId, ret.lines[0].quantity, ret.lines[0].total, ret.paymentDetail], [-30, 'sale-1', -1, -30, 'Cash -$30.00'], 'return');
});

Deno.test('online register sales are online; GST-inclusive line totals are spotted', () => {
  eq(toSale({ ...closed, source: { register_id: 'web' } }, look)?.channel, 'online', 'online');
  // If a line "total" already includes GST, the sum gives it away.
  eq(lineTotals([{ pricing: { total: 30 }, tax: { total: 2.73 } }], 30), [{ total: 30, gst: 2.73 }], 'inclusive');
});

Deno.test('payment kinds', () => {
  eq([paymentKind('Cash'), paymentKind('EFTPOS'), paymentKind('Lightspeed Payments'), paymentKind('Gift card'), paymentKind('Store credit')], ['cash', 'card', 'card', 'other', 'other'], 'kinds');
  eq([methodOf(['card']), methodOf(['cash', 'card']), methodOf([])], ['card', 'mixed', 'other'], 'method');
});

Deno.test('products: family name, variant, barcode, GST-inclusive price, category', () => {
  const families = new Map([['f1', { id: 'f1', name: 'Denim Jacket', category_id: 'c1' }]]);
  const categories = new Map([['c1', { id: 'c1', name: 'Jackets' }]]);
  const item = toCatalogItem(
    {
      id: 'p9',
      family_id: 'f1',
      variant_name: 'Small / Blue',
      sku: 'DJ-S-B',
      codes: [{ type: 'CUSTOM', code: 'X1' }, { type: 'EAN', code: '9300000000002' }],
      prices: { price_excluding_tax: '109.09', price_including_tax: '120.00' },
    },
    families,
    categories,
  );
  eq(item, { key: 'ls:p9', family: 'ls:f1', name: 'Denim Jacket', variant: 'Small / Blue', sku: 'DJ-S-B', barcode: '9300000000002', price: 120, category: 'Jackets' }, 'item');
  eq(toCatalogItem({ id: 'gone', deleted_at: '2026-01-01' }, families, categories), null, 'deleted product skipped');
});

Deno.test('webhook signature: HMAC-SHA256 of the body with the client secret (hex or base64)', async () => {
  const body = 'payload=%7B%22id%22%3A%22sale-1%22%7D&type=sale.update';
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('shh'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)));
  const hex = [...sig].map((b) => b.toString(16).padStart(2, '0')).join('');
  const b64 = btoa(String.fromCharCode(...sig));
  eq(await validSignature(body, `signature=${hex},algorithm=HMAC-SHA256`, 'shh'), true, 'hex');
  eq(await validSignature(body, `signature=${b64}, algorithm=HMAC-SHA256`, 'shh'), true, 'base64');
  eq(await validSignature(body, `signature=${hex},algorithm=HMAC-SHA256`, 'wrong'), false, 'wrong secret');
  eq(await validSignature(`${body}&x=1`, `signature=${hex},algorithm=HMAC-SHA256`, 'shh'), false, 'changed body');
  eq(await validSignature(body, null, 'shh'), false, 'no header');
});
