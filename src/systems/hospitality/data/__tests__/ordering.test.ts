// NexGain Hospitality: Suppliers and ordering (restaurants and cafes). FAKE data only.
import { describe, expect, it, jest } from '@jest/globals';

import { purchaseOrderEmail } from '@/components/purchase-order/purchase-order';
import { foodOrderHtml, poBusiness } from '@/systems/hospitality/components/owner/order-pdf';
import {
  amountText,
  hasOrdering,
  ingredientProblem,
  ingredientsOf,
  invoiceState,
  lastOrderTo,
  orderCounts,
  productLabel,
  productProblem,
  productsOf,
  repeatItems,
  unassignedIngredients,
  type SupplierProduct,
  menuItemsUsing,
  orderList,
  orderProblem,
  searchIngredients,
  stepFor,
  supplierProblem,
  type FoodOrder,
  type FoodSupplier,
  type Ingredient,
} from '@/systems/hospitality/data/ordering';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));

const fresh: FoodSupplier = { id: 's1', name: 'Fresh Produce Co.', contactName: 'Sam Lee', email: 'orders@fresh.example', phone: '', notes: '' };

const bun: Ingredient = { id: 'i1', name: 'Burger Bun', unit: 'each', supplierId: 's2' };
const chicken: Ingredient = { id: 'i2', name: 'Chicken Breast', unit: 'kg', supplierId: 's1' };
const mayo: Ingredient = { id: 'i3', name: 'Mayo', unit: 'L', supplierId: null };
const napkins: Ingredient = { id: 'i4', name: 'Napkins', unit: 'carton', supplierId: null };
const all = [bun, chicken, mayo, napkins];
const links = [
  { menuItemId: 'm-burger', ingredientId: 'i1' },
  { menuItemId: 'm-burger', ingredientId: 'i2' },
  { menuItemId: 'm-burger', ingredientId: 'i3' },
  { menuItemId: 'm-wrap', ingredientId: 'i2' },
];

describe('who gets ordering', () => {
  const biz = (industry: string, systemType = 'hospitality') => ({ industry, industryCategory: 'Hospitality / Food & Drink', systemType }) as never;
  it('restaurants and cafes only', () => {
    expect(hasOrdering(biz('Restaurant'))).toBe(true);
    expect(hasOrdering(biz('Cafe'))).toBe(true);
    expect(hasOrdering(biz('Café'))).toBe(true);
    expect(hasOrdering(biz('Bar / Pub'))).toBe(false);
    expect(hasOrdering(null)).toBe(false);
  });
});

describe('ingredients', () => {
  it('are saved once and shared by menu items', () => {
    expect(ingredientsOf('m-burger', all, links).map((i) => i.name)).toEqual(['Burger Bun', 'Chicken Breast', 'Mayo']);
    expect(menuItemsUsing('i2', links)).toEqual(['m-burger', 'm-wrap']);
    // Napkins: not on the menu, still orderable.
    expect(menuItemsUsing('i4', links)).toEqual([]);
  });

  it('can’t be saved twice under the same name', () => {
    expect(ingredientProblem({ id: null, name: ' burger  bun ', unit: 'each', supplierIds: [] }, all)).toMatch(/already in your ingredients/);
    expect(ingredientProblem({ id: 'i1', name: 'Burger Bun', unit: 'each', supplierIds: [] }, all)).toBeNull();
    expect(ingredientProblem({ id: null, name: '', unit: 'each', supplierIds: [] }, all)).toMatch(/Type the ingredient/);
  });

  it('searches by name', () => {
    expect(searchIngredients(all, 'chick').map((i) => i.id)).toEqual(['i2']);
    expect(searchIngredients(all, '')).toHaveLength(4);
  });
});

describe('suppliers', () => {
  it('need a name and an email (orders are sent there)', () => {
    expect(supplierProblem({ id: null, name: '', contactName: '', email: 'a@b.co', phone: '', notes: '' }, [])).toMatch(/business name/);
    expect(supplierProblem({ id: null, name: 'Meat Co', contactName: '', email: '', phone: '', notes: '' }, [])).toMatch(/email/);
    expect(supplierProblem({ id: null, name: 'Meat Co', contactName: '', email: 'not an email', phone: '', notes: '' }, [])).toMatch(/doesn’t look right/);
    expect(supplierProblem({ id: null, name: 'fresh produce co.', contactName: '', email: 'x@y.co', phone: '', notes: '' }, [fresh])).toMatch(/already have/);
    expect(supplierProblem({ id: null, name: 'Meat Co', contactName: '', email: 'x@y.co', phone: '', notes: '' }, [fresh])).toBeNull();
  });
});

describe('new order', () => {
  it('lists the supplier’s usual ingredients first', () => {
    const { theirs, rest } = orderList(all, 's1');
    expect(theirs.map((i) => i.name)).toEqual(['Chicken Breast']);
    expect(rest.map((i) => i.name)).toEqual(['Burger Bun', 'Mayo', 'Napkins']);
  });

  it('needs a supplier, a ticked item and amounts above 0', () => {
    const item = { ingredientId: 'i2', name: 'Chicken Breast', unit: 'kg' as const, quantity: 5 };
    expect(orderProblem({ supplierId: null, items: [item] }, null)).toMatch(/supplier/);
    expect(orderProblem({ supplierId: 's1', items: [] }, fresh)).toMatch(/Tick at least one/);
    expect(orderProblem({ supplierId: 's1', items: [{ ...item, quantity: 0 }] }, fresh)).toMatch(/above 0/);
    expect(orderProblem({ supplierId: 's1', items: [item] }, fresh)).toBeNull();
  });

  it('writes amounts simply', () => {
    expect(amountText(5, 'kg')).toBe('5 kg');
    expect(amountText(48, 'each')).toBe('48 each');
    expect(amountText(2, 'carton')).toBe('2 cartons');
    expect(amountText(1, 'box')).toBe('1 box');
    expect(amountText(3, 'box')).toBe('3 boxes');
    expect(amountText(1.5, 'L')).toBe('1.5 L');
    expect(stepFor('g')).toBe(100);
    expect(stepFor('kg')).toBe(1);
  });
});

describe('the purchase order PDF and email (same layout as NexGain Retail)', () => {
  const order: FoodOrder = {
    id: 'o1',
    number: 'PO-0003',
    supplierId: 's1',
    supplierName: 'Fresh Produce Co.',
    status: 'draft',
    notes: 'Back door, before 9am please.',
    requestedDate: '2030-07-12',
    sentAt: null,
    onTheWayAt: null,
    receivedAt: null,
    createdAt: '2030-07-10T01:00:00Z',
    invoice: null,
    items: [
      { ingredientId: 'i2', name: 'Chicken Breast', unit: 'kg', quantity: 5 },
      { ingredientId: null, name: 'Napkins', unit: 'carton', quantity: 2 },
    ],
  };
  const business = poBusiness({ businessName: 'Corner <Cafe>', ownerName: 'Alex', email: 'alex@cafe.example', businessEmail: '', phone: '0400 000 000', logo: null, abn: '' } as never);

  it('lists each item with its amount and unit, and no prices', () => {
    const html = foodOrderHtml(order, fresh, business);
    expect(html).toContain('PURCHASE ORDER');
    expect(html).toContain('PO-0003');
    expect(html).toContain('Corner &lt;Cafe&gt;');
    expect(html).toContain('Fresh Produce Co.');
    expect(html).toContain('<td>Chicken Breast</td>');
    expect(html).toContain('<td class="qty">5</td>');
    expect(html).toContain('<td>carton</td>');
    expect(html).toContain('Back door, before 9am please.');
    expect(html).toContain('Please send the invoice for these products to alex@cafe.example.');
    expect(html).not.toMatch(/\$\d/);
  });

  it('emails the supplier politely, with the order attached', () => {
    const email = purchaseOrderEmail({
      to: fresh.email,
      number: order.number,
      contactName: fresh.contactName,
      itemsText: '2 items',
      requestedDate: null,
      businessName: 'Corner Cafe',
      ownerName: 'Alex',
      ownerEmail: 'alex@cafe.example',
    });
    expect(email.to).toBe('orders@fresh.example');
    expect(email.subject).toBe('Purchase Order PO-0003 – Corner Cafe');
    expect(email.body).toContain('Hi Sam,');
    expect(email.body).toContain('Please find attached our purchase order PO-0003 (2 items).');
    expect(email.body.trim().endsWith('Alex\nCorner Cafe')).toBe(true);
  });
});

describe('order tracking and supplier invoices', () => {
  const TODAY = new Date(2030, 6, 15);
  const base = { id: 'x', number: 'PO-0001', supplierId: 's1', supplierName: 'Fresh', notes: '', requestedDate: null, sentAt: null, onTheWayAt: null, receivedAt: null, createdAt: '2030-07-01', items: [] };
  const inv = (extra: object) => ({ path: 'biz/supplier-invoices/a.pdf', fileType: 'pdf' as const, amount: 120, dueDate: '2030-07-20', paid: false, paidAt: null, expenseId: null, ...extra });
  const order = (status: FoodOrder['status'], invoice: FoodOrder['invoice']): FoodOrder => ({ ...base, status, invoice });

  it('shows No invoice, Unpaid, Overdue (past its due date) or Paid', () => {
    expect(invoiceState(order('pending', null), TODAY)).toBe('none');
    expect(invoiceState(order('pending', inv({})), TODAY)).toBe('unpaid');
    expect(invoiceState(order('pending', inv({ dueDate: '2030-07-14' })), TODAY)).toBe('overdue');
    expect(invoiceState(order('pending', inv({ dueDate: '2030-07-15' })), TODAY)).toBe('unpaid');
    expect(invoiceState(order('received', inv({ dueDate: '2030-07-01', paid: true })), TODAY)).toBe('paid');
  });

  it('counts the Dashboard tile: pending, on the way, and unpaid invoices', () => {
    const list = [
      order('pending', null),
      order('pending', inv({})),
      order('on_the_way', inv({ dueDate: '2030-07-01' })),
      order('received', inv({ paid: true })),
      order('draft', null),
    ];
    expect(orderCounts(list, TODAY)).toEqual({ pending: 2, onTheWay: 1, unpaid: 2 });
  });
});

describe('which supplier sells what', () => {
  const products: SupplierProduct[] = [
    { id: 'p1', supplierId: 's2', ingredientId: 'i1', name: 'Burger Bun', unit: 'pack', packSize: 'pack of 12', price: 6.5 },
    { id: 'p2', supplierId: 's1', ingredientId: 'i2', name: 'Chicken Breast', unit: 'kg', packSize: '', price: null },
    { id: 'p3', supplierId: 's1', ingredientId: null, name: 'Avocado', unit: 'each', packSize: '', price: 2 },
  ];
  const bought = [
    { ingredientId: 'i1', supplierId: 's2' },
    { ingredientId: 'i2', supplierId: 's1' },
    { ingredientId: 'i2', supplierId: 's2' },
  ];

  it('lists ingredients with no supplier as unassigned', () => {
    expect(unassignedIngredients(all, bought).map((i) => i.name)).toEqual(['Mayo', 'Napkins']);
  });

  it('shows only the chosen supplier’s products, A–Z', () => {
    expect(productsOf('s1', products).map((p) => p.name)).toEqual(['Avocado', 'Chicken Breast']);
    expect(productLabel(products[0])).toBe('Burger Bun (pack of 12)');
  });

  it('won’t add the same product twice to a supplier', () => {
    expect(productProblem({ id: null, supplierId: 's1', name: 'avocado', unit: 'each', packSize: '', price: null }, products)).toMatch(/already has/);
    // Another supplier can sell it too.
    expect(productProblem({ id: null, supplierId: 's2', name: 'Avocado', unit: 'each', packSize: '', price: null }, products)).toBeNull();
    expect(productProblem({ id: null, supplierId: 's1', name: '', unit: 'each', packSize: '', price: null }, products)).toMatch(/name/);
  });

  it('repeats the last order to a supplier (drafts don’t count)', () => {
    const mk = (id: string, status: FoodOrder['status'], sentAt: string | null, items: FoodOrder['items']): FoodOrder => ({
      id, number: id, supplierId: 's1', supplierName: 'Fresh', status, notes: '', requestedDate: null, sentAt, onTheWayAt: null, receivedAt: null, createdAt: sentAt ?? '2030-07-20', items, invoice: null,
    });
    const older = mk('PO-0001', 'received', '2030-07-01', []);
    const newer = mk('PO-0002', 'pending', '2030-07-10', [
      { ingredientId: 'i2', name: 'Chicken Breast', unit: 'kg', quantity: 5 },
      { ingredientId: null, productId: 'p3', name: 'Avocado', unit: 'each', quantity: 24 },
      { ingredientId: null, name: 'Old lemons', unit: 'bag', quantity: 2 },
    ]);
    const draft = mk('PO-0003', 'draft', null, []);
    const last = lastOrderTo('s1', [older, newer, draft])!;
    expect(last.number).toBe('PO-0002');
    const items = repeatItems(last, productsOf('s1', products));
    expect(items.map((i) => [i.productId, i.quantity])).toEqual([
      ['p2', 5],
      ['p3', 24],
      [null, 2],
    ]);
    expect(lastOrderTo('s2', [older, newer])).toBeNull();
  });
});
