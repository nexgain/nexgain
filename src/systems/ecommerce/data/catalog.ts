// =============================================================================
//  NexGain E-commerce: products, stock, materials, packaging, batches.
//
//  Built on NexGain Retail's stock system (products, variants, barcodes,
//  stock levels and history, stock locations, categories), with e-commerce's
//  extras on top (supabase/migrations/20270101000000_ec_products_stock.sql):
//  status, compare-at price, landed cost, stock mode, digital link, pre-orders,
//  bundles, raw materials, packaging, batches / expiry, price per channel and
//  stock write-offs counted as costs.
//
//  Retail's loaders are reused as they are (they only read this business's
//  rows); this file never changes how NexGain Retail works.
// =============================================================================
import { useEffect } from 'react';

import { businessStore, useBusiness } from '@/data/business';
import { createStore } from '@/data/store';
import { systemOf } from '@/data/systems';
import { supabase } from '@/lib/supabase';
import { loadRetailData } from '@/systems/retail/data/retail';
import {
  loadStockData,
  productsStore,
  refreshStock,
  saveProduct,
  stockError,
  type Product,
  type ProductDraft,
  type StockLevels,
  type Supplier,
  type VariantDraft,
  variantStock,
} from '@/systems/retail/data/stock';

type Row = Record<string, unknown>;
const num = (v: unknown): number | null => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const businessId = () => businessStore.get()?.id ?? null;

// ---------------------------------------------------------------------------
// Kinds
// ---------------------------------------------------------------------------

export type StockMode = 'tracked' | 'supplier' | 'print_on_demand' | 'made_to_order' | 'digital' | 'preorder';
export const STOCK_MODES: { id: StockMode; label: string; hint: string }[] = [
  { id: 'tracked', label: 'Track my stock', hint: 'You hold it. Selling takes it off your stock.' },
  { id: 'supplier', label: 'Supplier / dropshipper holds it', hint: 'No stock of your own. The supplier ships it.' },
  { id: 'print_on_demand', label: 'Print-on-demand', hint: 'Made and shipped by a print partner when ordered.' },
  { id: 'made_to_order', label: 'Made to order', hint: 'You make it when ordered: selling uses its raw materials.' },
  { id: 'digital', label: 'Digital (no stock)', hint: 'A download or link. No shipping, no stock.' },
  { id: 'preorder', label: 'Pre-order', hint: 'Can sell below zero, with an expected ship date.' },
];
export const stockModeLabel = (m: StockMode) => STOCK_MODES.find((x) => x.id === m)?.label ?? 'Track my stock';
/** Modes where selling takes stock off the shelf (pre-orders take it when the stock arrives and the order ships). */
export const usesOwnStock = (m: StockMode) => m === 'tracked' || m === 'preorder';

export type EcStatus = 'active' | 'draft' | 'archived';
export const STATUS_LABEL: Record<EcStatus, string> = { active: 'Active', draft: 'Draft', archived: 'Archived' };

export type LocationKind = 'own' | '3pl' | 'supplier' | 'market' | 'other';
export const LOCATION_KINDS: { id: LocationKind; label: string }[] = [
  { id: 'own', label: 'Home / office' },
  { id: 'other', label: 'Warehouse' },
  { id: '3pl', label: '3PL warehouse' },
  { id: 'market', label: 'Market / pop-up' },
  { id: 'supplier', label: 'At the supplier' },
];

export type AdjustReason = 'damaged' | 'lost' | 'gift' | 'sample' | 'stocktake' | 'expired';
export const ADJUST_REASONS: { id: AdjustReason; label: string }[] = [
  { id: 'damaged', label: 'Damaged' },
  { id: 'lost', label: 'Lost' },
  { id: 'gift', label: 'Influencer gift' },
  { id: 'sample', label: 'Sample' },
  { id: 'expired', label: 'Expired' },
  { id: 'stocktake', label: 'Stocktake correction' },
];

export const PACKAGING_KINDS = ['mailer', 'box', 'tissue', 'sticker', 'label', 'filler', 'tape', 'card', 'other'] as const;
export type PackagingKind = (typeof PACKAGING_KINDS)[number];

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ProductExtra = {
  status: EcStatus;
  compareAt: number | null;
  landedCost: number | null;
  stockMode: StockMode;
  digitalUrl: string;
  preorderShipDate: string | null;
  isBundle: boolean;
  productType: string;
  weightGrams: number | null;
};

export type VariantExtra = {
  price: number | null;
  cost: number | null;
  compareAt: number | null;
  landedCost: number | null;
  /** null = the product's stock mode. */
  stockMode: StockMode | null;
  weightGrams: number | null;
};

export type ChannelPrice = { id: string; variantId: string; channelId: string; price: number };
export type BundleItem = { id: string; bundleProductId: string; variantId: string; quantity: number };
export type ProductMaterial = { id: string; productId: string; variantId: string | null; materialId: string; quantity: number };
export type Material = { id: string; name: string; unit: string; quantity: number; reorderLevel: number; unitCost: number | null; supplierId: string | null; notes: string; archived: boolean };
export type Packaging = {
  id: string;
  name: string;
  kind: PackagingKind;
  quantity: number;
  reorderLevel: number;
  unitCost: number | null;
  perOrder: number;
  supplierId: string | null;
  archived: boolean;
};
export type EcLocation = { id: string; name: string; address: string; kind: LocationKind; sort: number };
export type Batch = { id: string; variantId: string; storeId: string | null; batchNumber: string; expiryDate: string | null; quantity: number };

export const DEFAULT_PRODUCT_EXTRA: ProductExtra = {
  status: 'active',
  compareAt: null,
  landedCost: null,
  stockMode: 'tracked',
  digitalUrl: '',
  preorderShipDate: null,
  isBundle: false,
  productType: 'physical',
  weightGrams: null,
};
export const DEFAULT_VARIANT_EXTRA: VariantExtra = { price: null, cost: null, compareAt: null, landedCost: null, stockMode: null, weightGrams: null };

export type CatalogState = {
  loaded: boolean;
  products: Map<string, ProductExtra>;
  variants: Map<string, VariantExtra>;
  channelPrices: ChannelPrice[];
  bundles: BundleItem[];
  productMaterials: ProductMaterial[];
  materials: Material[];
  packaging: Packaging[];
  locations: EcLocation[];
  batches: Batch[];
};

const EMPTY: CatalogState = {
  loaded: false,
  products: new Map(),
  variants: new Map(),
  channelPrices: [],
  bundles: [],
  productMaterials: [],
  materials: [],
  packaging: [],
  locations: [],
  batches: [],
};
export const catalogStore = createStore<CatalogState>(EMPTY);
export const useCatalog = () => catalogStore.use();

const modeOf = (v: unknown): StockMode => (STOCK_MODES.some((m) => m.id === v) ? (v as StockMode) : 'tracked');
const statusOf = (v: unknown): EcStatus => (v === 'draft' || v === 'archived' ? v : 'active');

export function productExtraFrom(r: Row): ProductExtra {
  return {
    status: statusOf(r.ec_status ?? (r.archived ? 'archived' : 'active')),
    compareAt: num(r.compare_at_price),
    landedCost: num(r.landed_cost),
    stockMode: modeOf(r.stock_mode),
    digitalUrl: str(r.digital_url),
    preorderShipDate: (r.preorder_ship_date as string | null) ?? null,
    isBundle: r.is_bundle === true,
    productType: str(r.product_type) || 'physical',
    weightGrams: num(r.weight_grams),
  };
}

export function variantExtraFrom(r: Row): VariantExtra {
  return {
    price: num(r.price),
    cost: num(r.cost),
    compareAt: num(r.compare_at_price),
    landedCost: num(r.landed_cost),
    stockMode: r.stock_mode == null ? null : modeOf(r.stock_mode),
    weightGrams: num(r.weight_grams),
  };
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

export async function loadEcCatalog() {
  const id = businessId();
  if (!id) return;
  const q = (table: string, cols = '*') => supabase.from(table).select(cols).eq('business_id', id);
  const [products, variants, prices, bundles, pm, materials, packaging, locations, batches] = await Promise.all([
    q('products', 'id, ec_status, archived, compare_at_price, landed_cost, stock_mode, digital_url, preorder_ship_date, is_bundle, product_type, weight_grams'),
    q('product_variants', 'id, price, cost, compare_at_price, landed_cost, stock_mode, weight_grams'),
    q('ec_channel_prices', 'id, variant_id, channel_id, price'),
    q('ec_bundle_items', 'id, bundle_product_id, variant_id, quantity'),
    q('ec_product_materials', 'id, product_id, variant_id, material_id, quantity'),
    q('ec_materials').order('name'),
    q('ec_packaging').order('name'),
    q('store_locations', 'id, name, address, kind, sort').order('sort'),
    q('ec_batches', 'id, variant_id, store_id, batch_number, expiry_date, quantity').gt('quantity', 0).order('expiry_date', { nullsFirst: false }).limit(2000),
  ]);
  const rows = (r: { data: unknown; error: unknown }) => (r.error ? [] : ((r.data ?? []) as Row[]));
  catalogStore.set({
    loaded: true,
    products: new Map(rows(products).map((r) => [str(r.id), productExtraFrom(r)])),
    variants: new Map(rows(variants).map((r) => [str(r.id), variantExtraFrom(r)])),
    channelPrices: rows(prices).map((r) => ({ id: str(r.id), variantId: str(r.variant_id), channelId: str(r.channel_id), price: num(r.price) ?? 0 })),
    bundles: rows(bundles).map((r) => ({ id: str(r.id), bundleProductId: str(r.bundle_product_id), variantId: str(r.variant_id), quantity: num(r.quantity) ?? 1 })),
    productMaterials: rows(pm).map((r) => ({
      id: str(r.id),
      productId: str(r.product_id),
      variantId: (r.variant_id as string | null) ?? null,
      materialId: str(r.material_id),
      quantity: num(r.quantity) ?? 0,
    })),
    materials: rows(materials).map((r) => ({
      id: str(r.id),
      name: str(r.name),
      unit: str(r.unit) || 'each',
      quantity: num(r.quantity) ?? 0,
      reorderLevel: num(r.reorder_level) ?? 0,
      unitCost: num(r.unit_cost),
      supplierId: (r.supplier_id as string | null) ?? null,
      notes: str(r.notes),
      archived: r.archived === true,
    })),
    packaging: rows(packaging).map((r) => ({
      id: str(r.id),
      name: str(r.name),
      kind: (PACKAGING_KINDS as readonly string[]).includes(str(r.kind)) ? (str(r.kind) as PackagingKind) : 'other',
      quantity: num(r.quantity) ?? 0,
      reorderLevel: num(r.reorder_level) ?? 0,
      unitCost: num(r.unit_cost),
      perOrder: num(r.per_order) ?? 0,
      supplierId: (r.supplier_id as string | null) ?? null,
      archived: r.archived === true,
    })),
    locations: rows(locations).map((r) => ({
      id: str(r.id),
      name: str(r.name),
      address: str(r.address),
      kind: (LOCATION_KINDS.some((k) => k.id === r.kind) ? r.kind : 'own') as LocationKind,
      sort: num(r.sort) ?? 0,
    })),
    batches: rows(batches).map((r) => ({
      id: str(r.id),
      variantId: str(r.variant_id),
      storeId: (r.store_id as string | null) ?? null,
      batchNumber: str(r.batch_number),
      expiryDate: (r.expiry_date as string | null) ?? null,
      quantity: num(r.quantity) ?? 0,
    })),
  });
}

/**
 * Loads products, stock and the e-commerce extras for an e-commerce business
 * (owner layout), and keeps stock live: a change anywhere (another phone, a
 * packer, an order coming in) shows straight away.
 */
export function useEcStockSync() {
  const business = useBusiness();
  const id = business?.id ?? null;
  const on = systemOf(business) === 'ecommerce';
  useEffect(() => {
    if (!id || !on) return;
    loadRetailData().catch(() => {});
    loadStockData().catch(() => {});
    loadEcCatalog().catch(() => {});
    // Which products are listed on which channel (listing manager, matching).
    import('./channels').then((m) => m.loadChannelProducts()).catch(() => {});
    let timer: ReturnType<typeof setTimeout> | null = null;
    const reload = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        refreshStock().catch(() => {});
        loadEcCatalog().catch(() => {});
      }, 500);
    };
    const channel = supabase
      .channel(`ec-stock-${id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'stock_movements', filter: `business_id=eq.${id}` }, reload)
      .subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      supabase.removeChannel(channel);
      catalogStore.set(EMPTY);
    };
  }, [id, on]);
}

// ---------------------------------------------------------------------------
// Working things out (pure, tested)
// ---------------------------------------------------------------------------

export const productExtra = (c: Pick<CatalogState, 'products'>, productId: string) => c.products.get(productId) ?? DEFAULT_PRODUCT_EXTRA;
export const variantExtra = (c: Pick<CatalogState, 'variants'>, variantId: string) => c.variants.get(variantId) ?? DEFAULT_VARIANT_EXTRA;

/** A variant's stock mode: its own, or its product's. */
export function variantMode(c: Pick<CatalogState, 'products' | 'variants'>, productId: string, variantId: string): StockMode {
  return variantExtra(c, variantId).stockMode ?? productExtra(c, productId).stockMode;
}

/** A variant's price: its own, or the product's sell price. */
export function variantPrice(c: Pick<CatalogState, 'variants'>, product: Pick<Product, 'sellPrice'>, variantId: string) {
  return variantExtra(c, variantId).price ?? product.sellPrice;
}

/** A variant's real cost: its landed cost, its cost, the product's landed cost, then cost price. */
export function variantCost(c: Pick<CatalogState, 'products' | 'variants'>, product: Pick<Product, 'id' | 'costPrice'>, variantId: string) {
  const v = variantExtra(c, variantId);
  const p = productExtra(c, product.id);
  return v.landedCost ?? v.cost ?? p.landedCost ?? product.costPrice;
}

/** Profit on one sale (ex GST) and the margin %. null when price or cost is missing. */
export function unitProfit(price: number | null, cost: number | null, gstIncluded: boolean, usesGst: boolean) {
  if (price === null || cost === null || price <= 0) return null;
  const sell = usesGst && gstIncluded ? price / 1.1 : price;
  const profit = Math.round((sell - cost) * 100) / 100;
  return { profit, margin: Math.round((profit / sell) * 1000) / 10 };
}

export type CalculatorInput = {
  price: number;
  gstIncluded: boolean;
  usesGst: boolean;
  /** Product cost (landed). */
  cost: number;
  /** Shipping you pay per order, less what the customer pays for shipping. */
  shipping: number;
  packaging: number;
  /** Payment / platform fee: percent of the price and a fixed amount. */
  feePercent: number;
  feeFixed: number;
  /** Ad cost per sale (spend / sales). */
  adCost: number;
  /** One-off costs to recover (photos, samples, first stock...). */
  setupCost: number;
};

/** The new product profit calculator: profit per sale, margin, and sales needed to break even. */
export function profitCalculator(i: CalculatorInput) {
  const sell = i.usesGst && i.gstIncluded ? i.price / 1.1 : i.price;
  const fees = (i.price * i.feePercent) / 100 + i.feeFixed;
  const costs = i.cost + i.shipping + i.packaging + fees + i.adCost;
  const profit = Math.round((sell - costs) * 100) / 100;
  const margin = sell > 0 ? Math.round((profit / sell) * 1000) / 10 : 0;
  const breakEvenSales = profit > 0 ? Math.ceil(i.setupCost / profit) : null;
  // The highest ad cost per sale before you start losing money.
  const breakEvenAdCost = Math.round((sell - (i.cost + i.shipping + i.packaging + fees)) * 100) / 100;
  // Return on ad spend needed to break even (sales / ad spend).
  const breakEvenRoas = breakEvenAdCost > 0 ? Math.round((i.price / breakEvenAdCost) * 100) / 100 : null;
  return { sell: Math.round(sell * 100) / 100, fees: Math.round(fees * 100) / 100, costs: Math.round(costs * 100) / 100, profit, margin, breakEvenSales, breakEvenAdCost, breakEvenRoas };
}

/** On hand at one location (or all), from Retail's stock levels. */
export function onHand(levels: StockLevels, variantId: string, storeId?: string | null) {
  return variantStock(levels, variantId, storeId);
}

/** How many of a bundle can be sold: the fewest sets its items make. */
export function bundleAvailable(bundles: BundleItem[], levels: StockLevels, bundleProductId: string) {
  const items = bundles.filter((b) => b.bundleProductId === bundleProductId);
  if (items.length === 0) return 0;
  return Math.max(0, Math.min(...items.map((b) => Math.floor(onHand(levels, b.variantId) / Math.max(1, b.quantity)))));
}

/** How many of a made-to-order product the materials can make (null = no materials set). */
export function materialsAvailable(c: Pick<CatalogState, 'productMaterials' | 'materials'>, productId: string, variantId: string) {
  const uses = c.productMaterials.filter((m) => m.productId === productId && (m.variantId === null || m.variantId === variantId));
  if (uses.length === 0) return null;
  return Math.max(
    0,
    Math.min(
      ...uses.map((u) => {
        const m = c.materials.find((x) => x.id === u.materialId);
        return m ? Math.floor(m.quantity / u.quantity) : 0;
      }),
    ),
  );
}

/** What can be sold of a variant right now: null = no limit (supplier, print-on-demand, digital, pre-order). */
export function sellable(c: CatalogState, levels: StockLevels, product: Pick<Product, 'id'>, variantId: string): number | null {
  const mode = variantMode(c, product.id, variantId);
  if (productExtra(c, product.id).isBundle) return bundleAvailable(c.bundles, levels, product.id);
  if (mode === 'tracked') return onHand(levels, variantId);
  if (mode === 'made_to_order') return materialsAvailable(c, product.id, variantId);
  return null;
}

/** The cost of the packaging that goes in every order. */
export function packagingPerOrder(packaging: Packaging[]) {
  return Math.round(packaging.filter((k) => !k.archived && k.perOrder > 0).reduce((t, k) => t + k.perOrder * (k.unitCost ?? 0), 0) * 100) / 100;
}

export type ReportRow = {
  variantId: string;
  productId: string;
  onHand: number;
  unitCost: number;
  stockValue: number;
  sold: number;
  lastSoldAt: string | null;
  sellThrough: number;
};

/** Products that haven't sold in `days` (or never) but still have stock. */
export function deadStock(rows: ReportRow[], days: number, now = new Date()) {
  const cutoff = now.getTime() - days * 86_400_000;
  return rows.filter((r) => r.onHand > 0 && (!r.lastSoldAt || new Date(r.lastSoldAt).getTime() < cutoff)).sort((a, b) => b.stockValue - a.stockValue);
}

export type ReorderSuggestion = {
  variantId: string;
  productId: string;
  onHand: number;
  perDay: number;
  /** Days of stock left at the current sales speed (null = not selling). */
  daysLeft: number | null;
  leadTimeDays: number;
  /** Order this many now to cover the lead time plus `coverDays` of sales. */
  orderQty: number;
  /** "Reorder now" when stock runs out before a new order would arrive. */
  urgent: boolean;
};

/**
 * Reorder suggestions from sales speed and the supplier's lead time: stock
 * that will run out before a new order would arrive (plus a week's buffer),
 * or that's already at its low-stock level. Orders enough for the lead time
 * plus `coverDays` of sales.
 */
export function reorderSuggestions(
  rows: ReportRow[],
  products: Pick<Product, 'id' | 'supplierId' | 'lowStockLevel'>[],
  suppliers: Pick<Supplier, 'id' | 'leadTimeDays'>[],
  periodDays: number,
  coverDays = 30,
): ReorderSuggestion[] {
  const out: ReorderSuggestion[] = [];
  for (const r of rows) {
    const p = products.find((x) => x.id === r.productId);
    if (!p) continue;
    const lead = suppliers.find((s) => s.id === p.supplierId)?.leadTimeDays ?? 14;
    const perDay = r.sold / Math.max(1, periodDays);
    const daysLeft = perDay > 0 ? Math.floor(r.onHand / perDay) : null;
    const runsOutSoon = daysLeft !== null && daysLeft <= lead + 7;
    const low = r.onHand <= p.lowStockLevel && (perDay > 0 || r.sold > 0);
    if (!runsOutSoon && !low) continue;
    const want = Math.ceil(perDay * (lead + coverDays)) - r.onHand;
    out.push({
      variantId: r.variantId,
      productId: r.productId,
      onHand: r.onHand,
      perDay: Math.round(perDay * 100) / 100,
      daysLeft,
      leadTimeDays: lead,
      orderQty: Math.max(want, Math.max(1, p.lowStockLevel * 2 - r.onHand)),
      urgent: daysLeft !== null ? daysLeft <= lead : r.onHand === 0,
    });
  }
  return out.sort((a, b) => (a.daysLeft ?? 9999) - (b.daysLeft ?? 9999));
}

/** Batches expiring within `days` (soonest first). */
export function expiringBatches(batches: Batch[], days: number, today: string) {
  const [y, m, d] = today.split('-').map(Number);
  const limit = new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
  return batches.filter((b) => b.quantity > 0 && b.expiryDate && b.expiryDate <= limit).sort((a, b) => (a.expiryDate ?? '').localeCompare(b.expiryDate ?? ''));
}

// ---------------------------------------------------------------------------
// Saving products
// ---------------------------------------------------------------------------

export type EcVariantDraft = VariantDraft & {
  price: number | null;
  cost: number | null;
  compareAt: number | null;
  stockMode: StockMode | null;
  weightGrams: number | null;
  /** Price per channel (channel id -> price). */
  channelPrices: Record<string, number | null>;
};

export type EcProductDraft = Omit<ProductDraft, 'variants'> & {
  variants: EcVariantDraft[];
  status: EcStatus;
  compareAt: number | null;
  landedCost: number | null;
  stockMode: StockMode;
  digitalUrl: string;
  preorderShipDate: string | null;
  isBundle: boolean;
  productType: string;
  weightGrams: number | null;
  bundle: { variantId: string; quantity: number }[];
  materials: { materialId: string; quantity: number }[];
};

/** What's stopping the e-commerce details being saved (the rest is Retail's productProblem). */
export function ecProductProblem(d: EcProductDraft) {
  if (d.isBundle && d.bundle.length === 0) return 'Add the products that are in this bundle.';
  if (d.isBundle && d.bundle.some((b) => !Number.isInteger(b.quantity) || b.quantity < 1)) return 'Each bundle item needs a quantity of 1 or more.';
  if (d.stockMode === 'digital' && d.digitalUrl.trim() && !/^https?:\/\//i.test(d.digitalUrl.trim())) return 'The download link must start with https://';
  if (d.stockMode === 'preorder' && d.preorderShipDate && !/^\d{4}-\d{2}-\d{2}$/.test(d.preorderShipDate)) return 'Enter the expected ship date as YYYY-MM-DD.';
  if (d.compareAt !== null && d.sellPrice !== null && d.compareAt > 0 && d.compareAt < d.sellPrice) return 'The compare-at price should be higher than the price (it’s the “was” price).';
  if (d.materials.some((m) => !(m.quantity > 0))) return 'Each material needs an amount used per product.';
  return null;
}

/**
 * Saves a product: Retail's saveProduct does the product, its variants,
 * barcodes and starting stock; then the e-commerce details, variant prices,
 * channel prices, bundle contents and materials are saved.
 */
export async function saveEcProduct(d: EcProductDraft, startingStore: string | null): Promise<{ id: string } | { error: string }> {
  const biz = businessId();
  if (!biz) return { error: 'Please log in again.' };
  const problem = ecProductProblem(d);
  if (problem) return { error: problem };
  // Stock that isn't yours (or a digital file) starts at none.
  const ownStock = usesOwnStock(d.stockMode) && !d.isBundle;
  const base: ProductDraft = { ...d, variants: d.variants.map((v) => ({ ...v, startingStock: ownStock ? v.startingStock : 0 })) };
  const saved = await saveProduct(base, startingStore);
  if ('error' in saved) return saved;
  const productId = saved.id;

  const { error: pError } = await supabase
    .from('products')
    .update({
      ec_status: d.status,
      compare_at_price: d.compareAt,
      landed_cost: d.landedCost,
      stock_mode: d.isBundle ? 'tracked' : d.stockMode,
      digital_url: d.digitalUrl.trim().slice(0, 1000),
      preorder_ship_date: d.stockMode === 'preorder' ? d.preorderShipDate : null,
      is_bundle: d.isBundle,
      product_type: d.isBundle ? 'bundle' : d.stockMode === 'digital' ? 'digital' : d.productType,
      weight_grams: d.weightGrams,
    })
    .eq('id', productId);
  if (pError) return { error: stockError(pError) };

  // Variant details: matched by size and colour (Retail's save gave new variants their ids).
  const savedVariants = productsStore.get().find((p) => p.id === productId)?.variants ?? [];
  const key = (s: string, c: string) => `${s.trim().toLowerCase()}|${c.trim().toLowerCase()}`;
  const priceRows: { business_id: string; variant_id: string; channel_id: string; price: number }[] = [];
  const clearPrices: string[] = [];
  for (const dv of d.variants) {
    const v = savedVariants.find((x) => (dv.id ? x.id === dv.id : key(x.size, x.colour) === key(dv.size, dv.colour)));
    if (!v) continue;
    const { error } = await supabase
      .from('product_variants')
      .update({ price: dv.price, cost: dv.cost, compare_at_price: dv.compareAt, stock_mode: dv.stockMode, weight_grams: dv.weightGrams })
      .eq('id', v.id);
    if (error) return { error: stockError(error) };
    for (const [channelId, price] of Object.entries(dv.channelPrices)) {
      if (price === null || !(price >= 0)) clearPrices.push(`${v.id}|${channelId}`);
      else priceRows.push({ business_id: biz, variant_id: v.id, channel_id: channelId, price });
    }
  }
  if (priceRows.length) {
    const { error } = await supabase.from('ec_channel_prices').upsert(priceRows, { onConflict: 'variant_id,channel_id' });
    if (error) return { error: stockError(error) };
  }
  for (const k of clearPrices) {
    const [variantId, channelId] = k.split('|');
    await supabase.from('ec_channel_prices').delete().eq('variant_id', variantId).eq('channel_id', channelId);
  }

  // Bundle contents and materials: replaced as a whole.
  await supabase.from('ec_bundle_items').delete().eq('bundle_product_id', productId);
  if (d.isBundle && d.bundle.length) {
    const { error } = await supabase
      .from('ec_bundle_items')
      .insert(d.bundle.map((b) => ({ business_id: biz, bundle_product_id: productId, variant_id: b.variantId, quantity: b.quantity })));
    if (error) return { error: stockError(error) };
  }
  await supabase.from('ec_product_materials').delete().eq('product_id', productId);
  if (d.materials.length) {
    const { error } = await supabase
      .from('ec_product_materials')
      .insert(d.materials.map((m) => ({ business_id: biz, product_id: productId, material_id: m.materialId, quantity: m.quantity })));
    if (error) return { error: stockError(error) };
  }
  await loadEcCatalog();
  return { id: productId };
}

export type BulkChange = { status?: EcStatus; categoryId?: string | null; price?: { mode: 'set' | 'percent'; value: number } };

/** Bulk edit: status, category and price (a new price, or up / down by a percent) for many products. */
export async function bulkEditProducts(productIds: string[], change: BulkChange): Promise<string | null> {
  if (productIds.length === 0) return 'Choose some products first.';
  const cols: Row = { updated_at: new Date().toISOString() };
  if (change.status) cols.ec_status = change.status;
  if (change.categoryId !== undefined) cols.category_id = change.categoryId;
  if (Object.keys(cols).length > 1) {
    const { error } = await supabase.from('products').update(cols).in('id', productIds);
    if (error) return stockError(error);
  }
  if (change.price) {
    const { mode, value } = change.price;
    if (!Number.isFinite(value) || (mode === 'set' && value < 0) || (mode === 'percent' && value <= -100)) return 'Check the price change.';
    for (const p of productsStore.get().filter((x) => productIds.includes(x.id))) {
      const next = mode === 'set' ? value : p.sellPrice === null ? null : Math.round(p.sellPrice * (1 + value / 100) * 100) / 100;
      if (next === null) continue;
      const { error } = await supabase.from('products').update({ sell_price: next }).eq('id', p.id);
      if (error) return stockError(error);
      // Variant prices move by the same percent.
      if (mode === 'percent') {
        for (const v of p.variants) {
          const own = catalogStore.get().variants.get(v.id)?.price;
          if (own != null) await supabase.from('product_variants').update({ price: Math.round(own * (1 + value / 100) * 100) / 100 }).eq('id', v.id);
        }
      }
    }
  }
  await loadStockData();
  await loadEcCatalog();
  return null;
}

// ---------------------------------------------------------------------------
// CSV export (import reuses Retail's CSV reader)
// ---------------------------------------------------------------------------

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const CSV_HEADINGS = [
  'Name', 'Category', 'Brand', 'Description', 'Supplier', 'Cost price', 'Sell price', 'GST included', 'Size', 'Colour', 'SKU', 'Barcode', 'Stock',
  'Low stock alert', 'Status', 'Stock mode', 'Compare-at price', 'Landed cost', 'Variant price', 'Variant cost',
];

/** Every product and variant as CSV (opens in Excel / Google Sheets; re-importable). */
export function productsCsv(
  products: Product[],
  c: Pick<CatalogState, 'products' | 'variants'>,
  levels: StockLevels,
  names: { category: (id: string | null) => string; supplier: (id: string | null) => string },
) {
  const lines = [CSV_HEADINGS.join(',')];
  for (const p of products) {
    const x = productExtra(c, p.id);
    for (const v of p.variants) {
      const vx = variantExtra(c, v.id);
      lines.push(
        [
          p.name, names.category(p.categoryId), p.brand, p.description, names.supplier(p.supplierId), p.costPrice, p.sellPrice, p.gstIncluded ? 'Yes' : 'No',
          v.size, v.colour, v.sku || p.sku, v.barcode || p.barcode, onHand(levels, v.id), p.lowStockLevel, STATUS_LABEL[x.status], x.stockMode,
          x.compareAt, x.landedCost, vx.price, vx.cost,
        ]
          .map(csvCell)
          .join(','),
      );
    }
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Stock: locations, adjustments, batches
// ---------------------------------------------------------------------------

export async function saveLocation(l: { id: string | null; name: string; address: string; kind: LocationKind }): Promise<string | null> {
  const biz = businessId();
  if (!biz) return 'Please log in again.';
  if (!l.name.trim()) return 'Enter a name for the location.';
  const cols = { name: l.name.trim().slice(0, 80), address: l.address.trim().slice(0, 200), kind: l.kind, updated_at: new Date().toISOString() };
  const { error } = l.id
    ? await supabase.from('store_locations').update(cols).eq('id', l.id)
    : await supabase.from('store_locations').insert({ ...cols, business_id: biz, sort: catalogStore.get().locations.length });
  if (error) return stockError(error);
  await Promise.all([loadEcCatalog(), loadRetailData()]);
  return null;
}

/** Stock taken away (or a stocktake correction) with a reason; write-offs count as costs in profit. */
export async function adjustStock(variantId: string, storeId: string | null, reason: AdjustReason, change: number, note = ''): Promise<string | null> {
  const { error } = await supabase.rpc('ec_adjust_stock', { p_variant: variantId, p_store: storeId, p_reason: reason, p_quantity: change, p_note: note });
  if (error) return stockError(error);
  await refreshStock();
  return null;
}

/** A batch (number and expiry) for stock already counted in. */
export async function saveBatch(b: { id: string | null; variantId: string; storeId: string | null; batchNumber: string; expiryDate: string | null; quantity: number }) {
  const biz = businessId();
  if (!biz) return 'Please log in again.';
  if (b.expiryDate && !/^\d{4}-\d{2}-\d{2}$/.test(b.expiryDate)) return 'Enter the expiry date as YYYY-MM-DD.';
  if (!Number.isInteger(b.quantity) || b.quantity < 0) return 'Enter how many are in this batch.';
  const cols = { variant_id: b.variantId, store_id: b.storeId, batch_number: b.batchNumber.trim().slice(0, 60), expiry_date: b.expiryDate, quantity: b.quantity, alerted_at: null };
  const { error } = b.id ? await supabase.from('ec_batches').update(cols).eq('id', b.id) : await supabase.from('ec_batches').insert({ ...cols, business_id: biz });
  if (error) return stockError(error);
  await loadEcCatalog();
  return null;
}

export async function loadStockReport(days: number): Promise<ReportRow[]> {
  const { data, error } = await supabase.rpc('ec_stock_report', { p_days: days });
  if (error) return [];
  return ((data ?? []) as Row[]).map((r) => ({
    variantId: str(r.variant_id),
    productId: str(r.product_id),
    onHand: num(r.on_hand) ?? 0,
    unitCost: num(r.unit_cost) ?? 0,
    stockValue: num(r.stock_value) ?? 0,
    sold: num(r.sold) ?? 0,
    lastSoldAt: (r.last_sold_at as string | null) ?? null,
    sellThrough: num(r.sell_through) ?? 0,
  }));
}

// ---------------------------------------------------------------------------
// Materials and packaging
// ---------------------------------------------------------------------------

export async function saveMaterial(m: Omit<Material, 'id' | 'quantity'> & { id: string | null; quantity?: number }): Promise<string | null> {
  const biz = businessId();
  if (!biz) return 'Please log in again.';
  if (!m.name.trim()) return 'Enter the material’s name.';
  const cols = {
    name: m.name.trim().slice(0, 100),
    unit: m.unit.trim().slice(0, 20) || 'each',
    reorder_level: Math.max(0, m.reorderLevel),
    unit_cost: m.unitCost,
    supplier_id: m.supplierId,
    notes: m.notes.trim().slice(0, 500),
    archived: m.archived,
    updated_at: new Date().toISOString(),
  };
  const { error } = m.id
    ? await supabase.from('ec_materials').update(cols).eq('id', m.id)
    : await supabase.from('ec_materials').insert({ ...cols, business_id: biz, quantity: m.quantity ?? 0 });
  if (error) return stockError(error);
  await loadEcCatalog();
  return null;
}

export async function changeMaterial(id: string, reason: 'received' | 'used' | 'adjusted' | 'damaged', change: number, note = '') {
  const { error } = await supabase.rpc('ec_material_change', { p_material: id, p_reason: reason, p_change: change, p_note: note });
  if (error) return stockError(error);
  await loadEcCatalog();
  return null;
}

export async function savePackaging(k: Omit<Packaging, 'id' | 'quantity'> & { id: string | null; quantity?: number }): Promise<string | null> {
  const biz = businessId();
  if (!biz) return 'Please log in again.';
  if (!k.name.trim()) return 'Enter the packaging’s name.';
  const cols = {
    name: k.name.trim().slice(0, 100),
    kind: k.kind,
    reorder_level: Math.max(0, Math.round(k.reorderLevel)),
    unit_cost: k.unitCost,
    per_order: Math.max(0, Math.min(100, Math.round(k.perOrder))),
    supplier_id: k.supplierId,
    archived: k.archived,
    updated_at: new Date().toISOString(),
  };
  const { error } = k.id
    ? await supabase.from('ec_packaging').update(cols).eq('id', k.id)
    : await supabase.from('ec_packaging').insert({ ...cols, business_id: biz, quantity: Math.max(0, Math.round(k.quantity ?? 0)) });
  if (error) return stockError(error);
  await loadEcCatalog();
  return null;
}

export async function changePackaging(id: string, reason: 'received' | 'used' | 'adjusted' | 'damaged', change: number, note = '') {
  const { error } = await supabase.rpc('ec_packaging_change', { p_item: id, p_reason: reason, p_change: Math.round(change), p_note: note });
  if (error) return stockError(error);
  await loadEcCatalog();
  return null;
}
