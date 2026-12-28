// Card readers & tills: the till's sums, CSV uploads, provider search. FAKE data only.
import { describe, expect, it, jest } from '@jest/globals';

import { addToCart, cartTotal, guessColumns, parseCsv, parseWhen, refundableOf, rowsToSales, searchProviders, type Payment } from '../card-readers';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));

describe('the till', () => {
  it('a cheeseburger and a drink come to $13', () => {
    let cart = addToCart([], { key: 'menu:burger', menuItemId: 'burger', name: 'Cheeseburger', variation: '', sku: '', unitPrice: 9 });
    cart = addToCart(cart, { key: 'menu:drink', menuItemId: 'drink', name: 'Drink', variation: '', sku: '', unitPrice: 4 });
    expect(cartTotal(cart)).toBe(13);
    cart = addToCart(cart, { key: 'menu:drink', menuItemId: 'drink', name: 'Drink', variation: '', sku: '', unitPrice: 4 });
    expect(cart.find((l) => l.key === 'menu:drink')?.quantity).toBe(2);
    expect(cartTotal(cart)).toBe(17);
  });
  it('knows how much of a card payment can still be refunded', () => {
    const p = (x: Partial<Payment>): Payment => ({ id: 'p', tillOrderId: 'o', provider: 'linkly', kind: 'purchase', amount: 13, surcharge: 0, tip: 0, status: 'approved', cardType: '', last4: '', approvalCode: '', terminalId: '', message: '', question: null, createdAt: '', ...x });
    const sale = p({});
    expect(refundableOf(sale, [sale, p({ id: 'r', kind: 'refund', amount: 4 }), p({ id: 'x', kind: 'refund', amount: 9, status: 'declined' })])).toBe(9);
  });
});

describe('CSV uploads', () => {
  it('reads quotes, commas inside quotes and Windows line endings', () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi"""\r\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
    ]);
  });
  it('reads Australian dates and times', () => {
    expect(new Date(parseWhen('27/12/2026', '1:05 PM')!).getHours()).toBe(13);
    expect(new Date(parseWhen('2026-12-27 09:30')!).getMinutes()).toBe(30);
    expect(parseWhen('not a date')).toBeNull();
  });
  it('FPOS: one sale per receipt, with its items', () => {
    const rows = parseCsv('Date,Time,Receipt No,Item Name,Qty,Amount,Payment Type,Terminal\n27/12/2026,12:01,R1,Cheeseburger,1,9.00,EFTPOS,T1\n27/12/2026,12:01,R1,Drink,1,4.00,EFTPOS,T1\n27/12/2026,12:30,R2,Drink,2,8.00,Cash,T1\n');
    const map = guessColumns(rows[0]);
    expect(map).toMatchObject({ date: 0, time: 1, reference: 2, item: 3, quantity: 4, amount: 5, payment: 6, terminal: 7 });
    const { sales } = rowsToSales(rows.slice(1), map, 'till');
    expect(sales).toHaveLength(2);
    expect(sales[0]).toMatchObject({ external_id: 'R1', total: 13, payment_method: 'card', terminal_id: 'T1' });
    expect(sales[0].lines.map((l) => l.name)).toEqual(['Cheeseburger', 'Drink']);
    expect(sales[1]).toMatchObject({ total: 8, payment_method: 'cash' });
  });
  it('card report: one payment per row, rows without an amount skipped', () => {
    const rows = parseCsv('Transaction Date,Transaction Amount,Card Type,TID\n2026-12-27 12:02,13.00,VISA,T1\n2026-12-27 12:10,,VISA,T1\n');
    const { sales, skipped } = rowsToSales(rows.slice(1), guessColumns(rows[0]), 'card');
    expect(sales).toHaveLength(1);
    expect(sales[0]).toMatchObject({ total: 13, payment_detail: 'VISA', terminal_id: 'T1', lines: [] });
    expect(skipped).toBe(1);
  });
});

describe('finding your reader', () => {
  it('finds bank machines by bank name, and FPOS by its other name', () => {
    expect(searchProviders('commbank').map((p) => p.id)).toEqual(['linkly']);
    expect(searchProviders('future pos').map((p) => p.id)).toEqual(['fpos']);
    expect(searchProviders('').length).toBe(7);
  });
});
