// Run with: npx deno test --allow-env supabase/functions/_shared/sales/square_test.ts
import { channelOf, detailOf, methodOf, toSale, type SquareClient, type SquareOrder, type SquarePayment } from './square.ts';

function eq(actual: unknown, expected: unknown, what: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

// A stand-in for Square's API (names only).
const sq = { staffName: async () => 'Alex Smith', locationName: async () => 'Main St' } as unknown as SquareClient;

const card: SquarePayment = {
  id: 'pay1',
  status: 'COMPLETED',
  created_at: '2026-12-02T01:00:00Z',
  order_id: 'ord1',
  amount_money: { amount: 1150, currency: 'AUD' },
  tip_money: { amount: 200, currency: 'AUD' },
  refunded_money: { amount: 450, currency: 'AUD' },
  processing_fee: [{ amount_money: { amount: 18, currency: 'AUD' } }],
  source_type: 'CARD',
  team_member_id: 'tm1',
  card_details: { card: { card_brand: 'VISA', last_4: '4242' } },
  application_details: { square_product: 'SQUARE_POS' },
};

const order: SquareOrder = {
  id: 'ord1',
  state: 'COMPLETED',
  closed_at: '2026-12-02T01:01:00Z',
  line_items: [
    { name: 'Flat White', variation_name: 'Regular', quantity: '2', catalog_object_id: 'VAR1', total_money: { amount: 900 }, total_tax_money: { amount: 82 } },
    { name: 'Muffin', variation_name: 'Blueberry', quantity: '1', total_money: { amount: 250 }, total_tax_money: { amount: 23 } },
  ],
  total_tax_money: { amount: 105 },
};

Deno.test('a till sale: card, items, GST, tip, fees and refunds', async () => {
  const sale = await toSale(sq, order, [card], new Map([['VAR1', 'FW-REG']]));
  if (!sale) throw new Error('no sale');
  eq(sale.externalId, 'ord1', 'id');
  eq(sale.channel, 'in_person', 'channel');
  eq(sale.paymentMethod, 'card', 'method');
  eq(sale.paymentDetail, 'Visa ••4242', 'card');
  eq(sale.total, 11.5, 'total (no tip)');
  eq(sale.tip, 2, 'tip');
  eq(sale.gst, 1.05, 'gst');
  eq(sale.fees, 0.18, 'fees');
  eq(sale.refunded, 4.5, 'refunded');
  eq(sale.staffName, 'Alex Smith', 'staff');
  eq(sale.lines.map((l) => [l.itemKey, l.name, l.variation, l.sku, l.quantity, l.total]), [
    ['sq:VAR1', 'Flat White', '', 'FW-REG', 2, 9],
    ['name:muffin|blueberry', 'Muffin', 'Blueberry', '', 1, 2.5],
  ], 'lines');
});

Deno.test('channels: QR / table, pickup, online', () => {
  eq(channelOf({ id: 'a', fulfillments: [{ type: 'DINE_IN' }] }, []), 'qr_table', 'dine in');
  eq(channelOf({ id: 'b', ticket_name: 'Table 4' }, []), 'qr_table', 'table ticket');
  eq(channelOf({ id: 'c', fulfillments: [{ type: 'PICKUP' }] }, []), 'pickup_delivery', 'pickup');
  eq(channelOf({ id: 'd' }, [{ ...card, application_details: { square_product: 'ONLINE_STORE' } }]), 'online', 'online store');
  eq(channelOf({ id: 'e' }, [card]), 'in_person', 'till');
});

Deno.test('cash, mixed and unpaid', async () => {
  const cash: SquarePayment = { id: 'p2', status: 'COMPLETED', created_at: '2026-12-02T02:00:00Z', source_type: 'CASH', amount_money: { amount: 500 } };
  eq(methodOf([cash]), 'cash', 'cash');
  eq(methodOf([cash, card]), 'mixed', 'mixed');
  eq(detailOf([cash]), 'Cash', 'cash detail');
  // An open order with no completed payment isn't a sale yet.
  eq(await toSale(sq, { id: 'o', state: 'OPEN' }, [{ ...card, status: 'APPROVED' }], new Map()), null, 'unpaid');
  // A payment with no order: a sale with no items, keyed by the payment.
  const loose = await toSale(sq, null, [cash], new Map());
  eq([loose?.externalId, loose?.total, loose?.lines.length], ['p2', 5, 0], 'no order');
});

Deno.test('customers: an online order recipient, or a receipt email; never anonymous; never assumed consent', async () => {
  const { customerOf } = await import('./square.ts');
  eq(customerOf({ id: 'o1' }, [card]), null, 'anonymous till sale');
  eq(customerOf({ id: 'o2' }, [{ ...card, buyer_email_address: 'sam@example.com' }])?.email, 'sam@example.com', 'receipt email');
  const online = customerOf(
    { id: 'o3', fulfillments: [{ type: 'SHIPMENT', shipment_details: { recipient: { display_name: 'Sam Smith', email_address: 'sam@example.com', phone_number: '0412345678', address: { address_line_1: '1 Main St', locality: 'Brisbane', administrative_district_level_1: 'QLD', postal_code: '4000' } } } }] },
    [card],
  );
  eq(online, { name: 'Sam Smith', email: 'sam@example.com', phone: '0412345678', address: '1 Main St, Brisbane, QLD 4000', consent: false }, 'online order');
});
