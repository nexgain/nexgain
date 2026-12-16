// deno test supabase/functions/_shared/ecommerce/inbox_test.ts
import { assertEquals } from 'jsr:@std/assert@1';

import { emailOf, flowEmail, nameOf, stripQuoted } from './inbox.ts';

Deno.test('email addresses and names', () => {
  assertEquals(emailOf('"Jo Bloggs" <Jo@Example.com>'), 'jo@example.com');
  assertEquals(nameOf('"Jo Bloggs" <jo@example.com>'), 'Jo Bloggs');
});

Deno.test('quoted earlier replies are removed', () => {
  assertEquals(stripQuoted('Where is it?\n\nOn Mon, 1 Dec 2026, Shop wrote:\n> old text'), 'Where is it?');
  assertEquals(stripQuoted('Thanks!\n> quoted'), 'Thanks!');
});

Deno.test('flow emails fill in and always carry the unsubscribe line', () => {
  const m = flowEmail({ subject: 'Hi {first_name}', message: 'Use {discount_code} on {product}. {business_name}', firstName: 'Jo', businessName: 'Luna', discountCode: 'BACK10', product: 'Candle', unsubscribeUrl: 'https://x/u?t=abc' });
  assertEquals(m.subject, 'Hi Jo');
  assertEquals(m.body, 'Use BACK10 on Candle. Luna\n\n—\nDon’t want these emails? Unsubscribe: https://x/u?t=abc');
});
