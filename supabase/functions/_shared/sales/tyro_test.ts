// Run with: npx deno test --allow-env supabase/functions/_shared/sales/tyro_test.ts
import { verifyTyroSignature } from '../tyro.ts';
import { cardText, localToIso, nextDay, todayIn, toSale, type TyroTransaction } from './tyro.ts';

function eq(actual: unknown, expected: unknown, what: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const base: TyroTransaction = {
  transactionId: 'txn-1',
  transactionLocalDateTime: '2026-12-07T14:30:15',
  transactionStatus: 'APPROVED',
  paymentType: 'GOODS_AND_SERVICES',
  tid: 123,
  card: { type: 'VISA', cardEntryMode: 'CONTACTLESS' },
  amountDetails: { saleAmount: 12550, tipAmount: 500, cashOutAmount: 0, surchargeAmount: 150 },
  totalAmount: 13200,
  merchantAcquiringFee: 120,
};

Deno.test('an EFTPOS sale: amount only, a one-off line, in the business’s time zone', () => {
  const sale = toSale(base, 'Australia/Brisbane', 'Front counter');
  if (!sale) throw new Error('no sale');
  eq([sale.source, sale.externalId, sale.channel, sale.paymentMethod, sale.paymentDetail], ['tyro', 'txn-1', 'in_person', 'card', 'Visa (tap)'], 'basics');
  // The goods with the surcharge; tips and cash out aren't sales.
  eq([sale.total, sale.tip, sale.fees, sale.refunded], [127, 5, 1.2, 0], 'money');
  // Brisbane is UTC+10 all year.
  eq(sale.soldAt, '2026-12-07T04:30:15.000Z', 'time');
  eq(sale.locationName, 'Front counter', 'terminal name');
  eq(sale.lines.map((l) => [l.itemKey, l.name, l.quantity, l.total, l.oneOff]), [['tyro:one-off', 'EFTPOS sale', 1, 127, true]], 'line');
});

Deno.test('refunds, voids, and what isn’t a sale', () => {
  const refund = toSale({ ...base, transactionId: 'r1', paymentType: 'REFUND_GOODS_AND_SERVICES', amountDetails: { refundAmount: -550 } }, 'Australia/Brisbane');
  eq([refund?.total, refund?.refunded, refund?.lines[0].quantity], [0, 5.5, 0], 'refund');
  const voided = toSale({ ...base, transactionStatus: 'VOIDED' }, 'Australia/Brisbane');
  eq([voided?.total, voided?.refunded], [127, 127], 'voided');
  eq(toSale({ ...base, transactionStatus: 'DECLINED' }, 'Australia/Brisbane'), null, 'declined');
  eq(toSale({ ...base, paymentType: 'CASH_WITHDRAWAL' }, 'Australia/Brisbane'), null, 'cash withdrawal');
  eq(toSale({ ...base, transactionLocalDateTime: 'soon' }, 'Australia/Brisbane'), null, 'bad date');
});

Deno.test('local times with daylight saving (Sydney)', () => {
  eq(localToIso('2026-12-07T09:00:00', 'Australia/Sydney'), '2026-12-06T22:00:00.000Z', 'summer (+11)');
  eq(localToIso('2026-07-07T09:00:00', 'Australia/Sydney'), '2026-07-06T23:00:00.000Z', 'winter (+10)');
  eq(todayIn('Australia/Brisbane', Date.parse('2026-12-07T15:00:00Z')), '2026-12-08', 'today in Brisbane');
  eq(nextDay('2026-12-31'), '2027-01-01', 'next day');
});

Deno.test('card wording', () => {
  eq(cardText({ type: 'EFTPOS', cardEntryMode: 'CHIP' }), 'EFTPOS (chip)', 'chip');
  eq(cardText({ type: 'AMEX', cardEntryMode: 'MANUAL' }), 'Amex (keyed)', 'keyed');
  eq(cardText(null), 'Card', 'unknown');
});

Deno.test('webhook signatures: HMAC-SHA256 of the body (hex or base64); anything else refused', async () => {
  const body = '{"type":"PAY_REQUEST_SUCCESS","data":{"id":"pr_1"}}';
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('secret'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)));
  const hex = [...mac].map((b) => b.toString(16).padStart(2, '0')).join('');
  const b64 = btoa(String.fromCharCode(...mac));
  eq(await verifyTyroSignature(body, hex, 'secret'), true, 'hex');
  eq(await verifyTyroSignature(body, b64, 'secret'), true, 'base64');
  eq(await verifyTyroSignature(body + ' ', hex, 'secret'), false, 'changed body');
  eq(await verifyTyroSignature(body, hex, 'other'), false, 'wrong key');
  eq(await verifyTyroSignature(body, null, 'secret'), false, 'no header');
  eq(await verifyTyroSignature(body, hex, undefined), false, 'no key set');
});
