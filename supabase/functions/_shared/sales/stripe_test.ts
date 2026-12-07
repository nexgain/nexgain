// Run with: npx deno test --allow-env supabase/functions/_shared/sales/stripe_test.ts
import { channelOf, detailOf, methodOf, toSale, type StripeCharge } from './stripe.ts';

function eq(actual: unknown, expected: unknown, what: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

// No invoice and no payment intent: Stripe isn't asked for items (no network needed).
const base: StripeCharge = {
  id: 'ch_1',
  amount: 4500,
  amount_refunded: 0,
  created: 1764633600, // 2025-12-02T00:00:00Z
  currency: 'aud',
  description: 'Payment for Table 4',
  paid: true,
  status: 'succeeded',
  invoice: null,
  payment_intent: null,
  balance_transaction: { fee: 92 },
  billing_details: { email: 'Sam@Example.com' },
  payment_method_details: { type: 'card', card: { brand: 'visa', last4: '4242' } },
};

Deno.test('an online payment with no items: a one-off sale named from its description', async () => {
  const sale = await toSale('acct_1', base);
  if (!sale) throw new Error('no sale');
  eq([sale.source, sale.externalId, sale.channel, sale.paymentMethod, sale.paymentDetail], ['stripe', 'ch_1', 'online', 'card', 'Visa ••4242'], 'basics');
  eq([sale.total, sale.fees, sale.refunded, sale.tip], [45, 0.92, 0, 0], 'money');
  eq(sale.soldAt, '2025-12-02T00:00:00.000Z', 'time');
  eq([sale.description, sale.customerEmail], ['Payment for Table 4', 'Sam@Example.com'], 'description and email');
  eq(sale.lines.map((l) => [l.itemKey, l.name, l.quantity, l.total, l.oneOff]), [['stripe:one-off', 'Payment for Table 4', 1, 45, true]], 'one-off line');
});

Deno.test('a Stripe card reader payment is in person; refunds are counted', async () => {
  const sale = await toSale('acct_1', {
    ...base,
    amount_refunded: 1500,
    payment_method_details: { type: 'card_present', card_present: { brand: 'mastercard', last4: '1111' } },
  });
  eq([sale?.channel, sale?.paymentDetail, sale?.refunded], ['in_person', 'Mastercard ••1111', 15], 'terminal');
});

Deno.test('wallets, other methods, and unfinished payments', async () => {
  eq(detailOf({ ...base, payment_method_details: { type: 'card', card: { brand: 'visa', last4: '4242', wallet: { type: 'apple_pay' } } } }), 'Apple Pay (Visa ••4242)', 'wallet');
  eq(methodOf({ ...base, payment_method_details: { type: 'afterpay_clearpay' } }), 'other', 'afterpay method');
  eq(detailOf({ ...base, payment_method_details: { type: 'afterpay_clearpay' } }), 'Afterpay clearpay', 'afterpay detail');
  eq(channelOf({ ...base, payment_method_details: { type: 'interac_present' } }), 'in_person', 'interac');
  eq(await toSale('acct_1', { ...base, status: 'pending' }), null, 'pending');
  eq(await toSale('acct_1', { ...base, status: 'failed', paid: false }), null, 'failed');
});

Deno.test('customers: only from payments with an email or phone; consent only from the checkout tick', async () => {
  const { customerOf } = await import('./stripe.ts');
  eq(customerOf({ ...base, billing_details: null, receipt_email: null }, false), null, 'anonymous');
  eq(
    customerOf(
      { ...base, billing_details: { email: 'sam@example.com', name: 'Sam', phone: null }, shipping: { name: 'Sam Smith', phone: '0412 345 678', address: { line1: '1 Main St', city: 'Brisbane', state: 'QLD', postal_code: '4000' } } },
      true,
    ),
    { name: 'Sam Smith', email: 'sam@example.com', phone: '0412 345 678', address: '1 Main St, Brisbane, QLD 4000', consent: true },
    'online order',
  );
});
