// NexGain Hospitality: the changes the AI Assistant can offer, made only when
// the owner taps Yes on the card ("Add Chicken Burger – $18.50? Yes / No").
//
// The AI on the server never saves anything: it only proposes. This file makes
// the change on the phone with the app's own save functions (the same ones the
// Menu, Expenses and Suppliers screens use), with the owner's own login, so
// the database's Row Level Security keeps it to their business.
import { businessStore } from '@/data/business';
import { saveExpense, type ExpensePaymentMethod } from '@/data/finance';
import { businessUsesGst } from '@/data/super-rules';
import type { ActionCard } from '@/data/ai-chat';
import { formatMoney } from '@/data/payroll';
import { systemOf } from '@/data/systems';
import { addCategory, menuCategoriesStore, menuItemsStore, saveItem } from '@/systems/hospitality/data/menu';
import { saveSupplier } from '@/systems/hospitality/data/ordering';
import { gstOf } from '@/systems/hospitality/data/profit';
import { performDeliveryAction } from '@/systems/delivery/data/ai-actions';
import { performEcommerceAction } from '@/systems/ecommerce/data/ai-actions';

const text = (v: unknown) => (typeof v === 'string' ? v : '');
const amount = (v: unknown) => (typeof v === 'number' ? v : Number(v));

/** Makes the change. Returns what to tell the owner, or throws with a plain-English reason. */
export async function performAction(action: ActionCard): Promise<string> {
  const p = action.payload;
  switch (action.kind) {
    case 'add_menu_item': {
      const categories = [...menuCategoriesStore.get()].sort((a, b) => a.sort - b.sort);
      const wanted = text(p.category).trim().toLowerCase();
      const category = categories.find((c) => c.name.toLowerCase() === wanted) ?? categories[0] ?? null;
      const saved = await saveItem({
        categoryId: category?.id ?? null,
        name: text(p.name),
        description: '',
        price: amount(p.price),
        cost: null,
        photoPath: null,
        active: true,
        isSpecial: false,
        specialStart: null,
        specialEnd: null,
      });
      return `Done! ${saved.name} is on your menu for ${formatMoney(saved.price)}${category ? ` (in ${category.name})` : ''}.`;
    }
    case 'change_price': {
      const item = menuItemsStore.get().find((i) => i.id === text(p.menu_item_id));
      if (!item) throw new Error('That menu item isn’t on your menu any more.');
      const saved = await saveItem({ ...item, price: amount(p.price) });
      return `Done! ${saved.name} is now ${formatMoney(saved.price)}. Past sales keep the price they sold at.`;
    }
    case 'add_expense': {
      const value = amount(p.amount);
      const payee = text(p.payee);
      const usesGst = businessUsesGst(businessStore.get());
      await saveExpense({
        date: text(p.date) || new Date().toISOString().slice(0, 10),
        amount: value,
        category: text(p.category) || 'Other',
        description: [payee, text(p.note)].filter(Boolean).join(' – '),
        payee,
        supplierId: text(p.supplier_id) || null,
        paymentMethod: (text(p.payment_method) || null) as ExpensePaymentMethod | null,
        gst: usesGst ? gstOf(value) : null,
        source: 'manual',
      });
      const page = systemOf(businessStore.get()) === 'leisure' ? 'Money tab' : 'Expenses page';
      return `Done! The ${formatMoney(value)} expense for ${payee} is saved. You can see it on the ${page}.`;
    }
    case 'add_supplier': {
      const r = await saveSupplier({
        id: null,
        name: text(p.name),
        email: text(p.email),
        contactName: text(p.contact_name),
        phone: text(p.phone),
        notes: text(p.notes),
      });
      if ('error' in r) throw new Error(r.error);
      return `Done! ${r.supplier.name} is saved in your Suppliers. You can now order from them.`;
    }
    // NexGain Entertainment & Leisure: a new sales type (saved like a menu section, see leisure/data/sales.ts).
    case 'add_sales_type': {
      const saved = await addCategory(text(p.name));
      return `Done! “${saved.name}” is now one of your sales types. You’ll see it on Record sale, End of day and Sales.`;
    }
    // NexGain Delivery & Logistics (assign parcels, approve timesheets, re-book failed parcels).
    case 'dl_assign_parcels':
    case 'dl_approve_shifts':
    case 'dl_rebook_failed':
      return performDeliveryAction(action);
    // NexGain E-commerce (add a product, create a discount code, start a purchase order).
    case 'ec_add_product':
    case 'ec_create_discount':
    case 'ec_create_po':
      return performEcommerceAction(action);
    default:
      throw new Error('I can’t make that change from here.');
  }
}
