// deno test supabase/functions/_shared/ecommerce/shopify_test.ts
import { assert, assertEquals } from 'jsr:@std/assert@1';

import { toBase64 } from '../connections.ts';
import { fulfilmentStatus, isExpress, normaliseShop, orderFromGraphql, orderFromRest, paymentStatus, productSetInput, verifyOAuthHmac, verifyWebhookHmac } from './shopify.ts';

async function mac(secret: string, msg: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg)));
}

Deno.test('shop addresses', () => {
  assertEquals(normaliseShop('My-Store'), 'my-store.myshopify.com');
  assertEquals(normaliseShop('https://my-store.myshopify.com/admin'), 'my-store.myshopify.com');
  assertEquals(normaliseShop('evil.com'), null);
  assertEquals(normaliseShop('-bad.myshopify.com'), null);
});

Deno.test('OAuth callback hmac (sorted params, hex or base64)', async () => {
  const p = new URLSearchParams({ shop: 'a.myshopify.com', code: 'abc', state: 's1', timestamp: '1700000000' });
  const m = await mac('secret', 'code=abc&shop=a.myshopify.com&state=s1&timestamp=1700000000');
  const hex = [...m].map((x) => x.toString(16).padStart(2, '0')).join('');
  p.set('hmac', hex);
  assert(await verifyOAuthHmac(p, 'secret'));
  p.set('hmac', toBase64(m));
  assert(await verifyOAuthHmac(p, 'secret'));
  p.set('hmac', hex.replace(/^./, '0'));
  assert(!(await verifyOAuthHmac(p, 'secret')) || hex.startsWith('0'));
  assert(!(await verifyOAuthHmac(p, 'other')));
});

Deno.test('webhook hmac', async () => {
  const body = '{"id":1}';
  assert(await verifyWebhookHmac(body, toBase64(await mac('k', body)), 'k'));
  assert(!(await verifyWebhookHmac(body + ' ', toBase64(await mac('k', body)), 'k')));
  assert(!(await verifyWebhookHmac(body, null, 'k')));
});

Deno.test('statuses', () => {
  assertEquals(paymentStatus('paid'), 'paid');
  assertEquals(paymentStatus('AUTHORIZED'), 'pending');
  assertEquals(paymentStatus('voided'), 'failed');
  assertEquals(fulfilmentStatus('fulfilled'), 'shipped');
  assertEquals(fulfilmentStatus(null), 'unfulfilled');
  assertEquals(fulfilmentStatus('PARTIALLY_FULFILLED'), 'unfulfilled');
  assert(isExpress('Express Post'));
  assert(!isExpress('Standard shipping'));
});

Deno.test('REST order payload -> import', () => {
  const o = orderFromRest({
    id: 820982911946154500,
    name: '#1001',
    email: 'jo@example.com',
    processed_at: '2026-12-01T10:00:00+10:00',
    updated_at: '2026-12-01T10:05:00+10:00',
    currency: 'AUD',
    financial_status: 'partially_refunded',
    fulfillment_status: null,
    cancelled_at: null,
    subtotal_price: '100.00',
    total_discounts: '10.00',
    total_tax: '9.09',
    total_price: '100.00',
    total_shipping_price_set: { shop_money: { amount: '10.00' } },
    discount_codes: [{ code: 'SPRING10', amount: '10.00', type: 'fixed_amount' }],
    shipping_lines: [{ title: 'Express Post', price: '10.00' }],
    shipping_address: { first_name: 'Jo', last_name: 'Bloggs', address1: '1 St', city: 'Brisbane', province_code: 'QLD', zip: '4000', country: 'Australia', country_code: 'AU' },
    billing_address: { country_code: 'NZ' },
    line_items: [{ id: 1, variant_id: 55, sku: 'TEE-M', title: 'Tee', variant_title: 'M', quantity: 2, price: '50.00', total_discount: '10.00', properties: [{ name: 'Engraving', value: 'Hi' }] }],
    refunds: [{ refund_line_items: [{ line_item_id: 1, quantity: 1, restock_type: 'return' }], transactions: [{ kind: 'refund', status: 'success', amount: '45.00' }] }],
  });
  assertEquals(o.external_id, '820982911946154500');
  assertEquals(o.payment_status, 'partially_refunded');
  assertEquals(o.fulfillment_status, 'unfulfilled');
  assertEquals(o.customer_name, 'Jo Bloggs');
  assertEquals(o.shipping, 10);
  assertEquals(o.refunded, 45);
  assertEquals(o.priority, true);
  assertEquals(o.billing_country, 'NZ');
  assertEquals(o.discount_codes, ['SPRING10']);
  assertEquals(o.items[0].external_variant_id, 'gid://shopify/ProductVariant/55');
  assertEquals(o.items[0].total, 90);
  assertEquals(o.items[0].properties, [{ name: 'Engraving', value: 'Hi' }]);
  assertEquals(o.restocked, [{ external_line_id: '1', quantity: 1 }]);
});

Deno.test('GraphQL order -> import (same ids as the webhook)', () => {
  const o = orderFromGraphql({
    id: 'gid://shopify/Order/77',
    name: '#1002',
    processedAt: '2026-12-02T00:00:00Z',
    updatedAt: '2026-12-02T01:00:00Z',
    currencyCode: 'AUD',
    displayFinancialStatus: 'PAID',
    displayFulfillmentStatus: 'FULFILLED',
    totalPriceSet: { shopMoney: { amount: '40.0' } },
    totalRefundedSet: { shopMoney: { amount: '0.0' } },
    risk: { recommendation: 'INVESTIGATE', assessments: [{ riskLevel: 'MEDIUM' }] },
    fulfillments: [{ trackingInfo: [{ number: 'AP123', url: 'https://auspost.com.au/t/AP123', company: 'Australia Post' }] }],
    lineItems: { nodes: [{ id: 'gid://shopify/LineItem/9', sku: 'MUG', name: 'Mug', quantity: 1, originalUnitPriceSet: { shopMoney: { amount: '40.0' } }, discountedTotalSet: { shopMoney: { amount: '40.0' } }, variant: { id: 'gid://shopify/ProductVariant/5', title: 'Default Title' } }] },
  });
  assertEquals(o.external_id, '77');
  assertEquals(o.payment_status, 'paid');
  assertEquals(o.fulfillment_status, 'shipped');
  assertEquals(o.risk_level, 'medium');
  assertEquals(o.tracking_number, 'AP123');
  assertEquals(o.items[0].external_line_id, '9');
  assertEquals(o.items[0].variant_name, '');
});

Deno.test('productSet input: options from sizes and colours', () => {
  const one = productSetInput({ title: 'Mug', descriptionHtml: '', status: 'ACTIVE', vendor: '', productType: '', productId: null, variants: [{ size: '', colour: '', sku: 'MUG', barcode: 'NX0000000001', price: 25, compareAtPrice: null }] });
  assertEquals(one.productOptions, [{ name: 'Title', values: [{ name: 'Default Title' }] }]);
  assertEquals(one.variants[0].optionValues, [{ optionName: 'Title', name: 'Default Title' }]);
  // NexGain's own barcodes stay in NexGain.
  assertEquals('barcodes' in one.variants[0], false);
  const tee = productSetInput({ title: 'Tee', descriptionHtml: '', status: 'DRAFT', vendor: 'Me', productType: '', productId: null, variants: [
    { size: 'S', colour: 'Black', sku: 'T-S-B', barcode: '9312345678901', price: 39.95, compareAtPrice: 49.95 },
    { size: 'M', colour: 'Black', sku: 'T-M-B', barcode: '', price: 39.95, compareAtPrice: null },
  ] });
  assertEquals(tee.productOptions.map((x) => x.name), ['Size', 'Colour']);
  assertEquals(tee.variants[0], { optionValues: [{ optionName: 'Size', name: 'S' }, { optionName: 'Colour', name: 'Black' }], price: '39.95', compareAtPrice: '49.95', sku: 'T-S-B', barcodes: [{ barcode: '9312345678901' }] });
});
