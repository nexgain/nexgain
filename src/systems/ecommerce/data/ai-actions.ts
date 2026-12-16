// NexGain E-commerce: the changes the AI Assistant can offer, made only when
// the owner taps Yes on the card (the AI on the server never saves anything).
// Saved with the app's own functions (the same ones Products, Marketing and
// Purchase orders use) and the owner's own login, so Row Level Security keeps
// it to their business.
import type { ActionCard } from '@/data/ai-chat';
import { addCategory, categoriesStore } from '@/systems/retail/data/retail';
import { productsStore } from '@/systems/retail/data/stock';

import { catalogStore, DEFAULT_PRODUCT_EXTRA, saveEcProduct } from './catalog';
import { saveDiscount } from './customers';
import { ecommerceStore } from './ecommerce';
import { purchasingStore, savePurchaseOrder, supplierExtra } from './purchasing';

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const num = (v: unknown) => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const list = (v: unknown) => (typeof v === 'string' ? v.split(',').filter(Boolean) : []);

/** Makes the change. Returns what to tell the owner, or throws with a plain-English reason. */
export async function performEcommerceAction(action: ActionCard): Promise<string> {
  const p = action.payload;
  switch (action.kind) {
    case 'ec_add_product': {
      const name = text(p.name);
      const category = text(p.category);
      let categoryId: string | null = null;
      if (category) {
        const find = () => categoriesStore.get().find((c) => c.name.toLowerCase() === category.toLowerCase());
        if (!find()) await addCategory(category);
        categoryId = find()?.id ?? null;
      }
      const saved = await saveEcProduct(
        {
          id: null,
          name,
          sku: text(p.sku),
          barcode: '',
          barcodeGenerated: false,
          categoryId,
          brand: '',
          description: text(p.description),
          supplierId: null,
          costPrice: num(p.cost),
          sellPrice: num(p.price),
          gstIncluded: true,
          lowStockLevel: 5,
          storeId: null,
          photos: [],
          variants: [{ id: null, size: '', colour: '', sku: '', barcode: '', startingStock: 0, price: null, cost: null, compareAt: null, stockMode: null, weightGrams: null, channelPrices: {} }],
          ...DEFAULT_PRODUCT_EXTRA,
          bundle: [],
          materials: [],
        },
        null,
      );
      if ('error' in saved) throw new Error(saved.error);
      return `Done! “${name}” is in Products with no stock yet. Open it to add photos, sizes and stock, then publish it to your store.`;
    }
    case 'ec_create_discount': {
      const percent = num(p.percent);
      const shopify = ecommerceStore.get().channels.find((c) => c.kind === 'shopify' && c.status === 'connected') ?? null;
      const err = await saveDiscount(
        {
          code: text(p.code),
          title: '',
          kind: percent ? 'percent' : 'amount',
          value: percent ?? num(p.amount) ?? 0,
          startsAt: new Date().toISOString(),
          endsAt: text(p.ends) ? `${text(p.ends)}T23:59:59` : null,
          usageLimit: null,
          oncePerCustomer: false,
          minSubtotal: null,
          channelId: null,
          active: true,
        },
        shopify?.id ?? null,
      );
      if (err) throw new Error(err);
      return `Done! Code ${text(p.code).toUpperCase()} is saved in Marketing › Discounts${shopify ? ' and sent to your Shopify store' : ''}.`;
    }
    case 'ec_create_po': {
      const ids = list(p.product_ids);
      const qtys = list(p.quantities).map((q) => Math.max(1, Math.round(Number(q) || 1)));
      const supplierId = text(p.supplier_id) || null;
      if (!supplierId) throw new Error('Choose a supplier for these products first (Products › edit › Supplier), then ask again.');
      const purchasing = purchasingStore.get();
      const products = productsStore.get();
      const lines = ids.flatMap((id, i) => {
        const v = products.find((x) => x.id === id)?.variants[0];
        if (!v) return [];
        const price = purchasing.supplierProducts.find((sp) => sp.supplierId === supplierId && sp.variantId === v.id)?.supplierPrice;
        return [{ id: null, variantId: v.id, materialId: null, packagingId: null, description: '', quantity: qtys[i] ?? 1, unitCost: price ?? products.find((x) => x.id === id)?.costPrice ?? 0, receivedQty: 0, damagedQty: 0, landedUnitCost: null }];
      });
      if (!lines.length) throw new Error('Those products weren’t found. Pull down to refresh Products and try again.');
      const saved = await savePurchaseOrder({
        id: null,
        supplierId,
        currency: supplierExtra(purchasing, supplierId).currency,
        fxRate: 1,
        orderDate: new Date().toISOString().slice(0, 10),
        expectedDate: null,
        storeId: catalogStore.get().locations[0]?.id ?? null,
        freight: 0,
        duty: 0,
        importGst: 0,
        insurance: 0,
        otherFees: 0,
        importGstClaimable: true,
        depositPercent: 0,
        notes: 'Started by the AI Assistant.',
        tracking: '',
        lines,
        payments: [],
      });
      if ('error' in saved) throw new Error(saved.error);
      return 'Done! A draft purchase order is in Suppliers › Purchase orders. Check the prices, then tap “Email to supplier” to send it from your own email.';
    }
    default:
      throw new Error('I can’t make that change from here.');
  }
}
