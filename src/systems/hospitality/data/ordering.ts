// NexGain Hospitality: Suppliers and ordering, for restaurants and cafes.
//
// NOT stock tracking: nothing here counts how much a business has left, shows
// stock levels or sends low-stock alerts. It only helps owners order food and
// supplies in from their suppliers:
//   - Suppliers (email required: orders are emailed there), each with the
//     "Products they sell" (name, unit, optional pack size and price). New
//     Order shows only the chosen supplier's products.
//   - Ingredients & supplies, saved once for the whole business (Burger Bun is
//     one ingredient, linked to every menu item that uses it), each with the
//     unit it's ordered in and the supplier(s) it's bought from (linking one
//     adds it to that supplier's products). Things not on the menu (napkins,
//     takeaway containers) are ingredients with no menu items.
//   - Orders: a supplier, the items with an amount and unit, notes and an
//     optional delivery date. Draft until really sent, then Pending, On the
//     way and Received (labels the owner moves along: the supplier doesn't use
//     the app). Each can have the supplier's invoice (a photo or PDF, amount,
//     due date): Unpaid, Overdue or Paid. "Mark as paid" records an expense
//     (Ingredients/Food), linked to the supplier. Bank payments are never matched to it automatically.
// Saved in the hospitality_* tables (supabase/migrations/20261203000000_hospitality_ordering.sql).
import { useEffect } from 'react';

import { businessStore, useBusiness, type BusinessProfile } from '@/data/business';
import { loadExpenses } from '@/data/finance';
import { createStore } from '@/data/store';
import { systemOf } from '@/data/systems';
import { supabase } from '@/lib/supabase';

// ---------------------------------------------------------------------------
// Who gets it
// ---------------------------------------------------------------------------

/** Suppliers and ordering is for restaurants and cafes (the type chosen at sign-up). */
export function hasOrdering(business: Pick<BusinessProfile, 'industry'> | null | undefined) {
  if (!business || systemOf(business as BusinessProfile) !== 'hospitality') return false;
  const type = business.industry.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  return type === 'restaurant' || type === 'cafe';
}
export const useHasOrdering = () => hasOrdering(useBusiness());

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export const UNITS = ['each', 'kg', 'g', 'L', 'mL', 'pack', 'box', 'carton', 'tray', 'bag', 'dozen'] as const;
export type Unit = (typeof UNITS)[number];
/** The units offered for a supplier's products (the others still work if already saved). */
export const PRODUCT_UNITS: Unit[] = ['each', 'kg', 'g', 'L', 'mL', 'pack', 'box'];

export type FoodSupplier = { id: string; name: string; contactName: string; email: string; phone: string; notes: string };

/** supplierId: the old single "usual supplier" (kept; the suppliers it's bought from are in hospitality_ingredient_suppliers). */
export type Ingredient = { id: string; name: string; unit: Unit; supplierId: string | null };

/** Which suppliers an ingredient is bought from (one or more). */
export type IngredientSupplierLink = { ingredientId: string; supplierId: string };

/** A product a supplier sells ("Products they sell"). */
export type SupplierProduct = {
  id: string;
  supplierId: string;
  /** The ingredient it is, when it came from one. */
  ingredientId: string | null;
  name: string;
  unit: Unit;
  /** e.g. "pack of 12" ('' = none). */
  packSize: string;
  price: number | null;
};

/** Which menu item uses which ingredient. */
export type IngredientLink = { menuItemId: string; ingredientId: string };

/** Draft = not sent yet. Pending = emailed to the supplier. Then On the way, Received (the owner moves it along). */
export type OrderStatus = 'draft' | 'pending' | 'on_the_way' | 'received';
export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = { draft: 'Not sent yet', pending: 'Pending', on_the_way: 'On the way', received: 'Received' };

/** The supplier's invoice for an order. */
export type OrderInvoice = {
  /** The photo or PDF, in the private business-files storage. */
  path: string;
  fileType: 'pdf' | 'image';
  amount: number | null;
  /** "YYYY-MM-DD" */
  dueDate: string | null;
  paid: boolean;
  paidAt: string | null;
  /** The expense "Mark as paid" recorded (Ingredients/Food). */
  expenseId: string | null;
};

/** No invoice yet, Unpaid, Overdue (unpaid and past its due date) or Paid. */
export type InvoiceState = 'none' | 'unpaid' | 'overdue' | 'paid';
export const INVOICE_STATE_LABELS: Record<InvoiceState, string> = { none: 'No invoice', unpaid: 'Unpaid', overdue: 'Overdue', paid: 'Paid' };

/** The category a paid supplier invoice is recorded under in Transactions. */
export const SUPPLIER_INVOICE_CATEGORY = 'Ingredients/Food';

export type FoodOrderItem = { ingredientId: string | null; productId?: string | null; name: string; unit: Unit; quantity: number };

export type FoodOrder = {
  id: string;
  /** PO-0001 */
  number: string;
  supplierId: string | null;
  /** The supplier's name when it was ordered (kept if they're deleted). */
  supplierName: string;
  status: OrderStatus;
  notes: string;
  /** "YYYY-MM-DD" */
  requestedDate: string | null;
  sentAt: string | null;
  onTheWayAt: string | null;
  receivedAt: string | null;
  createdAt: string;
  items: FoodOrderItem[];
  invoice: OrderInvoice | null;
};

// ---------------------------------------------------------------------------
// Working things out (pure, tested)
// ---------------------------------------------------------------------------

const PLURALS: Partial<Record<Unit, string>> = { carton: 'cartons', box: 'boxes', tray: 'trays', bag: 'bags' };

/** "5 kg", "48 each", "2 cartons", "1 box", "1.5 L". */
export function amountText(quantity: number, unit: Unit) {
  const n = Math.round(quantity * 1000) / 1000;
  const word = n === 1 ? unit : (PLURALS[unit] ?? unit);
  return `${n} ${word}`;
}

/** How much one tap of + or − changes the amount (a quarter-kilo of g is silly). */
export function stepFor(unit: Unit) {
  return unit === 'g' || unit === 'mL' ? 100 : 1;
}

const dayKeyOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The order's invoice: none yet, Unpaid, Overdue or Paid. */
export function invoiceState(order: Pick<FoodOrder, 'invoice'>, today = new Date()): InvoiceState {
  const inv = order.invoice;
  if (!inv) return 'none';
  if (inv.paid) return 'paid';
  return inv.dueDate && inv.dueDate < dayKeyOf(today) ? 'overdue' : 'unpaid';
}

/** For the Dashboard tile: how many are pending and on the way, and how many invoices are unpaid. */
export function orderCounts(orders: FoodOrder[], today = new Date()) {
  return {
    pending: orders.filter((o) => o.status === 'pending').length,
    onTheWay: orders.filter((o) => o.status === 'on_the_way').length,
    unpaid: orders.filter((o) => ['unpaid', 'overdue'].includes(invoiceState(o, today))).length,
  };
}

/** "6 items" (lines on the order). */
export const itemsText = (count: number) => `${count} item${count === 1 ? '' : 's'}`;

/** Ingredients matching every word typed (by name). */
export function searchIngredients(list: Ingredient[], query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((i) => words.every((w) => i.name.toLowerCase().includes(w)));
}

/** The ingredients a menu item uses, A–Z. */
export function ingredientsOf(menuItemId: string, ingredients: Ingredient[], links: IngredientLink[]) {
  const ids = new Set(links.filter((l) => l.menuItemId === menuItemId).map((l) => l.ingredientId));
  return ingredients.filter((i) => ids.has(i.id)).sort((a, b) => a.name.localeCompare(b.name));
}

/** The menu items an ingredient is in (their ids). */
export const menuItemsUsing = (ingredientId: string, links: IngredientLink[]) => links.filter((l) => l.ingredientId === ingredientId).map((l) => l.menuItemId);

/** The order list for a supplier: their usual ingredients first, then everything else, A–Z. */
export function orderList(ingredients: Ingredient[], supplierId: string | null) {
  const byName = (a: Ingredient, b: Ingredient) => a.name.localeCompare(b.name);
  const theirs = ingredients.filter((i) => supplierId && i.supplierId === supplierId).sort(byName);
  const rest = ingredients.filter((i) => !supplierId || i.supplierId !== supplierId).sort(byName);
  return { theirs, rest };
}

/** An ingredient with this name already (ignoring capitals and spaces), other than `exceptId`. */
export function sameName(list: { id: string; name: string }[], name: string, exceptId?: string | null) {
  const key = name.trim().replace(/\s+/g, ' ').toLowerCase();
  return list.find((i) => i.id !== exceptId && i.name.trim().replace(/\s+/g, ' ').toLowerCase() === key) ?? null;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type SupplierDraft = Omit<FoodSupplier, 'id'> & { id: string | null };
export type IngredientDraft = { id: string | null; name: string; unit: Unit; /** The suppliers it's bought from. */ supplierIds: string[] };
export type ProductDraft = Omit<SupplierProduct, 'id' | 'ingredientId'> & { id: string | null; ingredientId?: string | null };

/** The suppliers an ingredient is bought from (their ids). */
export const suppliersOf = (ingredientId: string, links: IngredientSupplierLink[]) => links.filter((l) => l.ingredientId === ingredientId).map((l) => l.supplierId);

/** Ingredients with no supplier yet ("Unassigned ingredients"), A–Z. */
export function unassignedIngredients(ingredients: Ingredient[], links: IngredientSupplierLink[]) {
  const linked = new Set(links.map((l) => l.ingredientId));
  return ingredients.filter((i) => !linked.has(i.id)).sort((a, b) => a.name.localeCompare(b.name));
}

/** A supplier's products, A–Z. */
export const productsOf = (supplierId: string | null, products: SupplierProduct[]) =>
  products.filter((p) => p.supplierId === supplierId).sort((a, b) => a.name.localeCompare(b.name));

/** "Burger Buns (pack of 12)": the name on the order and its PDF. */
export const productLabel = (p: Pick<SupplierProduct, 'name' | 'packSize'>) => (p.packSize.trim() ? `${p.name} (${p.packSize.trim()})` : p.name);

/** The last order sent to a supplier (not drafts), for "Repeat last order". */
export function lastOrderTo(supplierId: string, orders: FoodOrder[]) {
  return (
    orders
      .filter((o) => o.supplierId === supplierId && o.status !== 'draft')
      .sort((a, b) => (b.sentAt ?? b.createdAt).localeCompare(a.sentAt ?? a.createdAt))[0] ?? null
  );
}

/**
 * The items of a past order matched to the supplier's products now (by the
 * product, the ingredient, or the name), with the amounts ordered. Items that
 * aren't on their list any more are kept as they were.
 */
export function repeatItems(order: Pick<FoodOrder, 'items'>, products: SupplierProduct[]): FoodOrderItem[] {
  const key = (s: string) => s.trim().toLowerCase();
  return order.items.map((i) => {
    const p =
      (i.productId && products.find((x) => x.id === i.productId)) ||
      (i.ingredientId && products.find((x) => x.ingredientId === i.ingredientId)) ||
      products.find((x) => key(productLabel(x)) === key(i.name) || key(x.name) === key(i.name));
    return p ? { ingredientId: p.ingredientId, productId: p.id, name: productLabel(p), unit: p.unit, quantity: i.quantity } : { ...i, productId: null };
  });
}

/** What's stopping the product from being saved, or null. */
export function productProblem(d: ProductDraft, all: SupplierProduct[]) {
  if (!d.name.trim()) return 'Type the product’s name, e.g. Burger Buns.';
  if (!UNITS.includes(d.unit)) return 'Choose the unit it’s sold in.';
  if (d.price !== null && (!Number.isFinite(d.price) || d.price < 0)) return 'Enter the price as a number, e.g. 12.50 (or leave it empty).';
  if (sameName(productsOf(d.supplierId, all), d.name, d.id)) return `This supplier already has ${d.name.trim()}.`;
  return null;
}

/** What's stopping the supplier from being saved, or null. */
export function supplierProblem(d: SupplierDraft, others: FoodSupplier[]) {
  if (!d.name.trim()) return 'Type the supplier’s business name.';
  if (!d.email.trim()) return 'Type the supplier’s email. Your orders are sent there.';
  if (!EMAIL.test(d.email.trim())) return 'That email doesn’t look right. Check it, e.g. orders@supplier.com.';
  if (sameName(others, d.name, d.id)) return `You already have a supplier called ${d.name.trim()}.`;
  return null;
}

/** What's stopping the ingredient from being saved, or null. */
export function ingredientProblem(d: IngredientDraft, others: Ingredient[]) {
  if (!d.name.trim()) return 'Type the ingredient’s name, e.g. Burger Bun.';
  if (!UNITS.includes(d.unit)) return 'Choose the unit you order it in.';
  if (sameName(others, d.name, d.id)) return `${d.name.trim()} is already in your ingredients.`;
  return null;
}

/** What's stopping the order from being sent, or null. */
export function orderProblem(o: { supplierId: string | null; items: FoodOrderItem[] }, supplier: FoodSupplier | null) {
  if (!o.supplierId || !supplier) return 'Choose a supplier first.';
  if (o.items.length === 0) return 'Tick at least one item to order.';
  if (o.items.some((i) => !Number.isFinite(i.quantity) || i.quantity <= 0)) return 'Every ticked item needs an amount above 0.';
  if (!EMAIL.test(supplier.email.trim())) return `${supplier.name} has no email address. Add it in Suppliers, then send.`;
  return null;
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

export const foodSuppliersStore = createStore<FoodSupplier[]>([]);
export const ingredientsStore = createStore<Ingredient[]>([]);
export const ingredientLinksStore = createStore<IngredientLink[]>([]);
export const foodOrdersStore = createStore<FoodOrder[]>([]);
export const orderingLoadedStore = createStore(false);

export const useFoodSuppliers = () => foodSuppliersStore.use();
export const useIngredients = () => ingredientsStore.use();
export const useIngredientLinks = () => ingredientLinksStore.use();
export const useFoodOrders = () => foodOrdersStore.use();
export const useOrderingLoaded = () => orderingLoadedStore.use();

type SupplierRow = { id: string; name: string; contact_name: string; email: string; phone: string; notes: string };
type IngredientRow = { id: string; name: string; unit: Unit; supplier_id: string | null };
type OrderRow = {
  id: string;
  number: string;
  supplier_id: string | null;
  supplier_name: string;
  status: OrderStatus | 'sent';
  notes: string;
  requested_date: string | null;
  sent_at: string | null;
  on_the_way_at?: string | null;
  received_at: string | null;
  created_at: string;
  invoice_path?: string | null;
  invoice_file_type?: 'pdf' | 'image' | null;
  invoice_amount?: number | string | null;
  invoice_due_date?: string | null;
  invoice_paid?: boolean | null;
  invoice_paid_at?: string | null;
  invoice_expense_id?: string | null;
  hospitality_order_items: { ingredient_id: string | null; product_id?: string | null; name: string; unit: Unit; quantity: number | string; sort: number }[];
};

const supplierFromRow = (r: SupplierRow): FoodSupplier => ({ id: r.id, name: r.name, contactName: r.contact_name, email: r.email, phone: r.phone, notes: r.notes });
const ingredientFromRow = (r: IngredientRow): Ingredient => ({ id: r.id, name: r.name, unit: r.unit, supplierId: r.supplier_id });
const orderFromRow = (r: OrderRow): FoodOrder => ({
  id: r.id,
  number: r.number,
  supplierId: r.supplier_id,
  supplierName: r.supplier_name,
  // "sent" from before the database update means Pending.
  status: r.status === 'sent' ? 'pending' : r.status,
  notes: r.notes,
  requestedDate: r.requested_date,
  sentAt: r.sent_at,
  onTheWayAt: r.on_the_way_at ?? null,
  receivedAt: r.received_at,
  createdAt: r.created_at,
  items: [...(r.hospitality_order_items ?? [])]
    .sort((a, b) => a.sort - b.sort)
    .map((i) => ({ ingredientId: i.ingredient_id, productId: i.product_id ?? null, name: i.name, unit: i.unit, quantity: Number(i.quantity) })),
  invoice: r.invoice_path
    ? {
        path: r.invoice_path,
        fileType: r.invoice_file_type === 'pdf' ? 'pdf' : 'image',
        amount: r.invoice_amount === null || r.invoice_amount === undefined ? null : Number(r.invoice_amount),
        dueDate: r.invoice_due_date ?? null,
        paid: !!r.invoice_paid,
        paidAt: r.invoice_paid_at ?? null,
        expenseId: r.invoice_expense_id ?? null,
      }
    : null,
});

const SUPPLIER_COLUMNS = 'id, name, contact_name, email, phone, notes';
const INGREDIENT_COLUMNS = 'id, name, unit, supplier_id';
// Every column ('*'): orders still load before the database update that adds the invoice columns.
const ORDER_COLUMNS = '*, hospitality_order_items (*)';
const PRODUCT_COLUMNS = 'id, supplier_id, ingredient_id, name, unit, pack_size, price';

type ProductRow = { id: string; supplier_id: string; ingredient_id: string | null; name: string; unit: Unit; pack_size: string; price: number | string | null };
const productFromRow = (r: ProductRow): SupplierProduct => ({
  id: r.id,
  supplierId: r.supplier_id,
  ingredientId: r.ingredient_id,
  name: r.name,
  unit: r.unit,
  packSize: r.pack_size ?? '',
  price: r.price === null || r.price === undefined ? null : Number(r.price),
});

export const supplierProductsStore = createStore<SupplierProduct[]>([]);
export const ingredientSuppliersStore = createStore<IngredientSupplierLink[]>([]);
export const useSupplierProducts = () => supplierProductsStore.use();
export const useIngredientSuppliers = () => ingredientSuppliersStore.use();

/** Reloads every supplier's products (after links change: the database adds products for new links). */
async function loadProducts(businessIdValue: string) {
  const { data, error } = await supabase.from('hospitality_supplier_products').select(PRODUCT_COLUMNS).eq('business_id', businessIdValue);
  if (!error) supplierProductsStore.set(byNameList((data as ProductRow[]).map(productFromRow)));
}
const byNameList = <T extends { name: string }>(list: T[]) => [...list].sort((a, b) => a.name.localeCompare(b.name));

const byName = <T extends { name: string }>(list: T[]) => [...list].sort((a, b) => a.name.localeCompare(b.name));

export async function loadOrdering() {
  const id = businessStore.get()?.id;
  if (!id) return;
  const [suppliers, ingredients, links, orders, products, ingredientSuppliers] = await Promise.all([
    supabase.from('hospitality_suppliers').select(SUPPLIER_COLUMNS).eq('business_id', id),
    supabase.from('hospitality_ingredients').select(INGREDIENT_COLUMNS).eq('business_id', id),
    supabase.from('hospitality_menu_item_ingredients').select('menu_item_id, ingredient_id').eq('business_id', id),
    supabase.from('hospitality_orders').select(ORDER_COLUMNS).eq('business_id', id).order('created_at', { ascending: false }).limit(500),
    supabase.from('hospitality_supplier_products').select(PRODUCT_COLUMNS).eq('business_id', id),
    supabase.from('hospitality_ingredient_suppliers').select('ingredient_id, supplier_id').eq('business_id', id),
  ]);
  // Before the database update is run, these tables don't exist: everything just stays empty.
  if (!suppliers.error) foodSuppliersStore.set(byName((suppliers.data as SupplierRow[]).map(supplierFromRow)));
  if (!ingredients.error) ingredientsStore.set(byName((ingredients.data as IngredientRow[]).map(ingredientFromRow)));
  if (!links.error) ingredientLinksStore.set((links.data as { menu_item_id: string; ingredient_id: string }[]).map((l) => ({ menuItemId: l.menu_item_id, ingredientId: l.ingredient_id })));
  if (!orders.error) foodOrdersStore.set((orders.data as unknown as OrderRow[]).map(orderFromRow));
  if (!products.error) supplierProductsStore.set(byNameList((products.data as ProductRow[]).map(productFromRow)));
  if (!ingredientSuppliers.error) {
    ingredientSuppliersStore.set((ingredientSuppliers.data as { ingredient_id: string; supplier_id: string }[]).map((l) => ({ ingredientId: l.ingredient_id, supplierId: l.supplier_id })));
  } else {
    // Before the database update: the old single "usual supplier".
    ingredientSuppliersStore.set(ingredientsStore.get().filter((i) => i.supplierId).map((i) => ({ ingredientId: i.id, supplierId: i.supplierId! })));
  }
  orderingLoadedStore.set(true);
}

/** Loads suppliers, ingredients and orders for a restaurant or cafe owner. */
export function useOrderingSync() {
  const business = useBusiness();
  const id = business?.id ?? null;
  const on = hasOrdering(business);
  useEffect(() => {
    if (!id || !on) return;
    loadOrdering().catch(() => orderingLoadedStore.set(true));
    return () => {
      foodSuppliersStore.set([]);
      ingredientsStore.set([]);
      ingredientLinksStore.set([]);
      foodOrdersStore.set([]);
      supplierProductsStore.set([]);
      ingredientSuppliersStore.set([]);
      orderingLoadedStore.set(false);
    };
  }, [id, on]);
}

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------

function businessId() {
  const id = businessStore.get()?.id;
  if (!id) throw new Error('Your business hasn’t loaded yet. Please try again.');
  return id;
}

/** Friendly words for a database error. */
function problemText(error: { code?: string; message: string }, what: string) {
  if (error.code === '23505') return `${what} with that name is already saved.`;
  if (/network|fetch/i.test(error.message)) return 'Couldn’t save. Check your internet connection and try again.';
  if (/does not exist|schema cache/i.test(error.message)) return 'Ordering isn’t switched on yet (the database update hasn’t been run).';
  return 'Couldn’t save that. Please try again.';
}

export async function saveSupplier(d: SupplierDraft): Promise<{ supplier: FoodSupplier } | { error: string }> {
  const problem = supplierProblem(d, foodSuppliersStore.get());
  if (problem) return { error: problem };
  const cols = {
    name: d.name.trim().replace(/\s+/g, ' ').slice(0, 100),
    contact_name: d.contactName.trim().slice(0, 100),
    email: d.email.trim().toLowerCase().slice(0, 200),
    phone: d.phone.trim().slice(0, 40),
    notes: d.notes.trim().slice(0, 1000),
    updated_at: new Date().toISOString(),
  };
  const { data, error } = d.id
    ? await supabase.from('hospitality_suppliers').update(cols).eq('id', d.id).select(SUPPLIER_COLUMNS).single<SupplierRow>()
    : await supabase.from('hospitality_suppliers').insert({ ...cols, business_id: businessId() }).select(SUPPLIER_COLUMNS).single<SupplierRow>();
  if (error) return { error: problemText(error, 'A supplier') };
  const supplier = supplierFromRow(data);
  foodSuppliersStore.set((all) => byName([...all.filter((s) => s.id !== supplier.id), supplier]));
  return { supplier };
}

/** Deletes a supplier. Their ingredients stay (with no usual supplier) and past orders keep their name. */
export async function deleteSupplier(id: string): Promise<string | null> {
  const { error } = await supabase.from('hospitality_suppliers').delete().eq('id', id);
  if (error) return problemText(error, 'A supplier');
  foodSuppliersStore.set((all) => all.filter((s) => s.id !== id));
  ingredientsStore.set((all) => all.map((i) => (i.supplierId === id ? { ...i, supplierId: null } : i)));
  supplierProductsStore.set((all) => all.filter((p) => p.supplierId !== id));
  ingredientSuppliersStore.set((all) => all.filter((l) => l.supplierId !== id));
  foodOrdersStore.set((all) => all.map((o) => (o.supplierId === id ? { ...o, supplierId: null } : o)));
  return null;
}

export async function saveIngredient(d: IngredientDraft): Promise<{ ingredient: Ingredient } | { error: string }> {
  const problem = ingredientProblem(d, ingredientsStore.get());
  if (problem) return { error: problem };
  // supplier_id: the first supplier (the old single "usual supplier", kept up to date).
  const cols = { name: d.name.trim().replace(/\s+/g, ' ').slice(0, 100), unit: d.unit, supplier_id: d.supplierIds[0] ?? null, updated_at: new Date().toISOString() };
  const { data, error } = d.id
    ? await supabase.from('hospitality_ingredients').update(cols).eq('id', d.id).select(INGREDIENT_COLUMNS).single<IngredientRow>()
    : await supabase.from('hospitality_ingredients').insert({ ...cols, business_id: businessId() }).select(INGREDIENT_COLUMNS).single<IngredientRow>();
  if (error) return { error: problemText(error, 'An ingredient') };
  const ingredient = ingredientFromRow(data);
  ingredientsStore.set((all) => byName([...all.filter((i) => i.id !== ingredient.id), ingredient]));
  const linkProblem = await setIngredientSuppliers(ingredient.id, d.supplierIds);
  if (linkProblem) return { error: linkProblem };
  return { ingredient };
}

/**
 * Sets which suppliers an ingredient is bought from. Each new supplier gets it
 * in their "Products they sell" (the database adds it). Returns an error message, or null.
 */
export async function setIngredientSuppliers(ingredientId: string, supplierIds: string[]): Promise<string | null> {
  const biz = businessId();
  const now = suppliersOf(ingredientId, ingredientSuppliersStore.get());
  const add = supplierIds.filter((id) => !now.includes(id));
  const remove = now.filter((id) => !supplierIds.includes(id));
  if (add.length) {
    const { error } = await supabase
      .from('hospitality_ingredient_suppliers')
      .upsert(add.map((supplier_id) => ({ business_id: biz, ingredient_id: ingredientId, supplier_id })), { onConflict: 'ingredient_id,supplier_id', ignoreDuplicates: true });
    if (error) return problemText(error, 'That supplier');
  }
  if (remove.length) {
    const { error } = await supabase.from('hospitality_ingredient_suppliers').delete().eq('ingredient_id', ingredientId).in('supplier_id', remove);
    if (error) return problemText(error, 'That supplier');
  }
  ingredientSuppliersStore.set((all) => [...all.filter((l) => l.ingredientId !== ingredientId), ...supplierIds.map((supplierId) => ({ ingredientId, supplierId }))]);
  if (add.length) await loadProducts(biz);
  return null;
}

/** Adds or changes one of a supplier's products. Returns the product, or an error message. */
export async function saveProduct(d: ProductDraft): Promise<{ product: SupplierProduct } | { error: string }> {
  const problem = productProblem(d, supplierProductsStore.get());
  if (problem) return { error: problem };
  const cols = {
    supplier_id: d.supplierId,
    name: d.name.trim().replace(/\s+/g, ' ').slice(0, 100),
    unit: d.unit,
    pack_size: d.packSize.trim().slice(0, 40),
    price: d.price === null ? null : Math.round(d.price * 100) / 100,
    ...(d.ingredientId !== undefined ? { ingredient_id: d.ingredientId } : {}),
    updated_at: new Date().toISOString(),
  };
  const { data, error } = d.id
    ? await supabase.from('hospitality_supplier_products').update(cols).eq('id', d.id).select(PRODUCT_COLUMNS).single<ProductRow>()
    : await supabase.from('hospitality_supplier_products').insert({ ...cols, business_id: businessId() }).select(PRODUCT_COLUMNS).single<ProductRow>();
  if (error) return { error: problemText(error, 'A product') };
  const product = productFromRow(data);
  supplierProductsStore.set((all) => byNameList([...all.filter((p) => p.id !== product.id), product]));
  return { product };
}

/**
 * Takes a product off a supplier's list. If it's an ingredient, that
 * ingredient no longer comes from this supplier. Past orders keep it.
 */
export async function deleteProduct(p: SupplierProduct): Promise<string | null> {
  const { error } = await supabase.from('hospitality_supplier_products').delete().eq('id', p.id);
  if (error) return problemText(error, 'A product');
  supplierProductsStore.set((all) => all.filter((x) => x.id !== p.id));
  if (p.ingredientId) {
    const others = suppliersOf(p.ingredientId, ingredientSuppliersStore.get()).filter((id) => id !== p.supplierId);
    return setIngredientSuppliers(p.ingredientId, others);
  }
  return null;
}

/** Deletes an ingredient (from every menu item too). Past orders keep it. */
export async function deleteIngredient(id: string): Promise<string | null> {
  const { error } = await supabase.from('hospitality_ingredients').delete().eq('id', id);
  if (error) return problemText(error, 'An ingredient');
  ingredientsStore.set((all) => all.filter((i) => i.id !== id));
  ingredientLinksStore.set((all) => all.filter((l) => l.ingredientId !== id));
  ingredientSuppliersStore.set((all) => all.filter((l) => l.ingredientId !== id));
  supplierProductsStore.set((all) => all.map((p) => (p.ingredientId === id ? { ...p, ingredientId: null } : p)));
  return null;
}

/** Adds an ingredient to a menu item. Returns an error message, or null. */
export async function linkIngredient(menuItemId: string, ingredientId: string): Promise<string | null> {
  if (ingredientLinksStore.get().some((l) => l.menuItemId === menuItemId && l.ingredientId === ingredientId)) return null;
  const { error } = await supabase
    .from('hospitality_menu_item_ingredients')
    .upsert({ business_id: businessId(), menu_item_id: menuItemId, ingredient_id: ingredientId }, { onConflict: 'menu_item_id,ingredient_id', ignoreDuplicates: true });
  if (error) return problemText(error, 'That ingredient');
  ingredientLinksStore.set((all) => [...all, { menuItemId, ingredientId }]);
  return null;
}

/** Takes an ingredient off a menu item (the ingredient itself stays). */
export async function unlinkIngredient(menuItemId: string, ingredientId: string): Promise<string | null> {
  const { error } = await supabase.from('hospitality_menu_item_ingredients').delete().eq('menu_item_id', menuItemId).eq('ingredient_id', ingredientId);
  if (error) return problemText(error, 'That ingredient');
  ingredientLinksStore.set((all) => all.filter((l) => !(l.menuItemId === menuItemId && l.ingredientId === ingredientId)));
  return null;
}

export type OrderDraft = {
  /** Set when changing a saved draft. */
  id: string | null;
  supplierId: string | null;
  notes: string;
  requestedDate: string | null;
  items: FoodOrderItem[];
};

/**
 * Saves the order as a Draft (new, or replacing a saved draft's details and
 * items). It becomes Sent only once it's really been sent. Returns the order,
 * or an error message.
 */
export async function saveOrderDraft(d: OrderDraft): Promise<{ order: FoodOrder } | { error: string }> {
  const supplier = foodSuppliersStore.get().find((s) => s.id === d.supplierId) ?? null;
  const problem = orderProblem(d, supplier);
  if (problem) return { error: problem };
  const biz = businessId();
  const cols = {
    supplier_id: d.supplierId,
    supplier_name: supplier!.name,
    notes: d.notes.trim().slice(0, 1000),
    requested_date: d.requestedDate,
    status: 'draft' as const,
    updated_at: new Date().toISOString(),
  };
  const saved = d.id
    ? await supabase.from('hospitality_orders').update(cols).eq('id', d.id).select('id').single<{ id: string }>()
    : await supabase.from('hospitality_orders').insert({ ...cols, business_id: biz }).select('id').single<{ id: string }>();
  if (saved.error) return { error: problemText(saved.error, 'An order') };
  const orderId = saved.data.id;
  if (d.id) {
    const { error } = await supabase.from('hospitality_order_items').delete().eq('order_id', orderId);
    if (error) return { error: problemText(error, 'An order') };
  }
  const rows = d.items.map((i, sort) => ({
    order_id: orderId,
    business_id: biz,
    ingredient_id: i.ingredientId,
    ...(i.productId ? { product_id: i.productId } : {}),
    name: i.name.trim().slice(0, 100),
    unit: i.unit,
    quantity: Math.round(i.quantity * 1000) / 1000,
    sort,
  }));
  const { error } = await supabase.from('hospitality_order_items').insert(rows);
  if (error) return { error: problemText(error, 'An order') };
  const fresh = await supabase.from('hospitality_orders').select(ORDER_COLUMNS).eq('id', orderId).single();
  if (fresh.error) return { error: problemText(fresh.error, 'An order') };
  const order = orderFromRow(fresh.data as unknown as OrderRow);
  foodOrdersStore.set((all) => [order, ...all.filter((o) => o.id !== order.id)].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  return { order };
}

/**
 * Pending (just emailed), On the way, Received, or back to Draft. Only
 * labels: nothing else changes (no stock is counted). Returns an error message, or null.
 */
export async function setOrderStatus(id: string, status: OrderStatus): Promise<string | null> {
  const now = new Date().toISOString();
  const order = foodOrdersStore.get().find((o) => o.id === id);
  const changes = {
    status,
    updated_at: now,
    ...(status === 'pending' && !order?.sentAt ? { sent_at: now } : {}),
    ...(status === 'on_the_way' ? { on_the_way_at: now } : {}),
    ...(status === 'received' ? { received_at: now } : {}),
  };
  const { error } = await supabase.from('hospitality_orders').update(changes).eq('id', id);
  if (error) return problemText(error, 'An order');
  foodOrdersStore.set((all) =>
    all.map((o) =>
      o.id === id
        ? {
            ...o,
            status,
            sentAt: 'sent_at' in changes ? now : o.sentAt,
            onTheWayAt: status === 'on_the_way' ? now : o.onTheWayAt,
            receivedAt: status === 'received' ? now : o.receivedAt,
          }
        : o,
    ),
  );
  return null;
}

// ---------------------------------------------------------------------------
// The supplier's invoice for an order
// ---------------------------------------------------------------------------

const patchOrder = (id: string, changes: Partial<FoodOrder>) => foodOrdersStore.set((all) => all.map((o) => (o.id === id ? { ...o, ...changes } : o)));

/**
 * Adds (or replaces) the supplier's invoice: a photo or PDF, with the amount
 * and due date if the owner typed them. Saved privately at
 * <business>/supplier-invoices/. Returns an error message, or null.
 */
export async function addOrderInvoice(
  order: FoodOrder,
  file: { uri: string; name: string; mimeType: string },
  details: { amount: number | null; dueDate: string | null },
): Promise<string | null> {
  if (details.amount !== null && (!Number.isFinite(details.amount) || details.amount < 0)) return 'Enter the amount as a number, e.g. 245.50.';
  const biz = businessId();
  const pdf = /pdf/i.test(file.mimeType) || /\.pdf$/i.test(file.name);
  const safe = file.name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80) || (pdf ? 'invoice.pdf' : 'invoice.jpg');
  const path = `${biz}/supplier-invoices/${Date.now()}-${safe}`;
  try {
    const body = await (await fetch(file.uri)).arrayBuffer();
    const { error } = await supabase.storage.from('business-files').upload(path, body, { contentType: file.mimeType || (pdf ? 'application/pdf' : 'image/jpeg') });
    if (error) throw error;
  } catch {
    return 'Couldn’t upload the invoice. Check your internet connection and try again.';
  }
  const cols = {
    invoice_path: path,
    invoice_file_type: pdf ? 'pdf' : 'image',
    invoice_amount: details.amount === null ? null : Math.round(details.amount * 100) / 100,
    invoice_due_date: details.dueDate,
    invoice_paid: order.invoice?.paid ?? false,
    updated_at: new Date().toISOString(),
  };
  const { error } = await supabase.from('hospitality_orders').update(cols).eq('id', order.id);
  if (error) {
    supabase.storage.from('business-files').remove([path]).catch(() => {});
    return problemText(error, 'An invoice');
  }
  // The old file (replaced).
  if (order.invoice?.path) supabase.storage.from('business-files').remove([order.invoice.path]).catch(() => {});
  patchOrder(order.id, {
    invoice: {
      path,
      fileType: pdf ? 'pdf' : 'image',
      amount: cols.invoice_amount,
      dueDate: details.dueDate,
      paid: order.invoice?.paid ?? false,
      paidAt: order.invoice?.paidAt ?? null,
      expenseId: order.invoice?.expenseId ?? null,
    },
  });
  return null;
}

/** Changes the invoice's amount and due date. Returns an error message, or null. */
export async function updateOrderInvoice(order: FoodOrder, details: { amount: number | null; dueDate: string | null }): Promise<string | null> {
  if (!order.invoice) return 'Add the invoice first.';
  if (details.amount !== null && (!Number.isFinite(details.amount) || details.amount < 0)) return 'Enter the amount as a number, e.g. 245.50.';
  const amount = details.amount === null ? null : Math.round(details.amount * 100) / 100;
  const { error } = await supabase
    .from('hospitality_orders')
    .update({ invoice_amount: amount, invoice_due_date: details.dueDate, updated_at: new Date().toISOString() })
    .eq('id', order.id);
  if (error) return problemText(error, 'An invoice');
  patchOrder(order.id, { invoice: { ...order.invoice, amount, dueDate: details.dueDate } });
  return null;
}

/**
 * "Mark as paid": the owner says they've paid it. Records an expense (Food &
 * Supplies, dated today, with the invoice attached) so it counts in the
 * business's spending, and marks it Paid. Bank payments are never matched to
 * it automatically. Returns an error message, or null.
 */
export async function markOrderInvoicePaid(order: FoodOrder, supplierName: string): Promise<string | null> {
  const inv = order.invoice;
  if (!inv) return 'Add the supplier’s invoice first.';
  if (inv.amount === null) return 'Enter the invoice amount first (Change amount or due date), so the right amount is recorded.';
  const biz = businessId();
  const now = new Date();
  const { data: expense, error } = await supabase
    .from('expenses')
    .insert({
      business_id: biz,
      date: dayKeyOf(now),
      amount: inv.amount,
      category: SUPPLIER_INVOICE_CATEGORY,
      description: `Supplier invoice – ${supplierName} (${order.number})`.slice(0, 200),
      receipt_path: inv.path,
      // Linked to the supplier, so the Expenses page, Insights and the AI know who it was paid to.
      payee: supplierName.slice(0, 120),
      supplier_id: order.supplierId,
      source: 'invoice',
      payment_method: 'invoice',
      updated_at: now.toISOString(),
    })
    .select('id')
    .single<{ id: string }>();
  if (error) return 'Couldn’t record the payment. Please try again.';
  const paidAt = now.toISOString();
  const { error: updateError } = await supabase
    .from('hospitality_orders')
    .update({ invoice_paid: true, invoice_paid_at: paidAt, invoice_expense_id: expense.id, updated_at: paidAt })
    .eq('id', order.id);
  if (updateError) {
    await supabase.from('expenses').delete().eq('id', expense.id);
    return problemText(updateError, 'An invoice');
  }
  patchOrder(order.id, { invoice: { ...inv, paid: true, paidAt, expenseId: expense.id } });
  await loadExpenses().catch(() => {});
  return null;
}

/** Undo "Mark as paid" (the expense it recorded is removed). Returns an error message, or null. */
export async function markOrderInvoiceUnpaid(order: FoodOrder): Promise<string | null> {
  const inv = order.invoice;
  if (!inv) return null;
  if (inv.expenseId) {
    const { error } = await supabase.from('expenses').delete().eq('id', inv.expenseId);
    if (error) return 'Couldn’t remove the expense. Please try again.';
  }
  const { error } = await supabase
    .from('hospitality_orders')
    .update({ invoice_paid: false, invoice_paid_at: null, invoice_expense_id: null, updated_at: new Date().toISOString() })
    .eq('id', order.id);
  if (error) return problemText(error, 'An invoice');
  patchOrder(order.id, { invoice: { ...inv, paid: false, paidAt: null, expenseId: null } });
  await loadExpenses().catch(() => {});
  return null;
}

/** A private link to open the invoice (works for 10 minutes). */
export async function orderInvoiceUrl(path: string) {
  const { data, error } = await supabase.storage.from('business-files').createSignedUrl(path, 600);
  if (error) throw error;
  return data.signedUrl;
}

export async function deleteOrder(id: string): Promise<string | null> {
  const { error } = await supabase.from('hospitality_orders').delete().eq('id', id);
  if (error) return problemText(error, 'An order');
  foodOrdersStore.set((all) => all.filter((o) => o.id !== id));
  return null;
}
