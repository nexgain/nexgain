// =============================================================================
//  NexGain E-commerce (System 8): business types, where they sell, how they
//  fulfil orders. The ONE place to add or change these. Sign-up, Settings and
//  the dashboard read them. Ids are saved in ec_settings and must never change.
// =============================================================================
import type { SymbolViewProps } from 'expo-symbols';

type IconName = SymbolViewProps['name'];
const icon = (ios: string, android: string): IconName => ({ ios, android, web: android }) as IconName;

export type EcommerceType = {
  id: string;
  name: string;
  hint: string;
  icon: IconName;
  /** The product categories they start with (editable). */
  categories: string[];
  /** "Other online store": they type their own. */
  other?: boolean;
};

export const ECOMMERCE_TYPES: EcommerceType[] = [
  {
    id: 'fashion',
    name: 'Clothing / fashion brand',
    hint: 'Your own label or online boutique',
    icon: icon('tshirt.fill', 'checkroom'),
    categories: ['Tops', 'Bottoms', 'Dresses', 'Outerwear', 'Activewear', 'Accessories', 'Sale'],
  },
  {
    id: 'beauty',
    name: 'Beauty & skincare',
    hint: 'Skincare, makeup, haircare, fragrance',
    icon: icon('sparkles', 'face_retouching_natural'),
    categories: ['Skincare', 'Makeup', 'Haircare', 'Body', 'Fragrance', 'Gift sets'],
  },
  {
    id: 'supplements',
    name: 'Supplements & health',
    hint: 'Protein, vitamins, wellness',
    icon: icon('pills.fill', 'medication'),
    categories: ['Protein', 'Vitamins', 'Pre-workout', 'Wellness', 'Bundles', 'Merch'],
  },
  {
    id: 'homewares',
    name: 'Homewares',
    hint: 'Decor, kitchen, bedding, candles',
    icon: icon('sofa.fill', 'chair'),
    categories: ['Decor', 'Kitchen', 'Bedding', 'Bathroom', 'Candles', 'Gifts'],
  },
  {
    id: 'jewellery',
    name: 'Jewellery & accessories',
    hint: 'Rings, necklaces, bags, sunglasses',
    icon: icon('sparkle', 'diamond'),
    categories: ['Necklaces', 'Earrings', 'Rings', 'Bracelets', 'Bags', 'Sunglasses'],
  },
  {
    id: 'handmade',
    name: 'Handmade / crafts',
    hint: 'Made by you: art, ceramics, candles',
    icon: icon('paintbrush.fill', 'brush'),
    categories: ['Art', 'Ceramics', 'Candles', 'Textiles', 'Custom orders', 'Gifts'],
  },
  {
    id: 'dropshipping',
    name: 'Dropshipping store',
    hint: 'Suppliers ship straight to your customers',
    icon: icon('shippingbox.fill', 'local_shipping'),
    categories: ['Best sellers', 'New arrivals', 'Home', 'Tech', 'Lifestyle', 'Sale'],
  },
  {
    id: 'print-on-demand',
    name: 'Print-on-demand',
    hint: 'Designs printed when someone orders',
    icon: icon('printer.fill', 'print'),
    categories: ['T-shirts', 'Hoodies', 'Mugs', 'Posters', 'Phone cases', 'Stickers'],
  },
  {
    id: 'digital',
    name: 'Digital products',
    hint: 'Downloads, templates, courses, presets',
    icon: icon('arrow.down.doc.fill', 'download'),
    categories: ['Templates', 'E-books', 'Courses', 'Presets', 'Printables', 'Bundles'],
  },
  {
    id: 'subscription-box',
    name: 'Subscription box',
    hint: 'A box sent every month',
    icon: icon('gift.fill', 'redeem'),
    categories: ['Monthly box', 'Gift subscriptions', 'One-off boxes', 'Add-ons', 'Past boxes'],
  },
  {
    id: 'pet',
    name: 'Pet products',
    hint: 'Food, toys, beds, accessories',
    icon: icon('pawprint.fill', 'pets'),
    categories: ['Food & treats', 'Toys', 'Beds', 'Collars & leads', 'Grooming', 'Accessories'],
  },
  {
    id: 'kids-baby',
    name: 'Kids & baby',
    hint: 'Clothing, toys, nursery',
    icon: icon('figure.and.child.holdinghands', 'child_care'),
    categories: ['Baby clothing', 'Kids clothing', 'Toys', 'Nursery', 'Feeding', 'Gifts'],
  },
  {
    id: 'sports',
    name: 'Sports & fitness gear',
    hint: 'Equipment, activewear, accessories',
    icon: icon('figure.run', 'fitness_center'),
    categories: ['Equipment', 'Activewear', 'Accessories', 'Recovery', 'Nutrition', 'Bundles'],
  },
  {
    id: 'electronics',
    name: 'Electronics & accessories',
    hint: 'Chargers, cases, audio, gadgets',
    icon: icon('headphones', 'headphones'),
    categories: ['Phone accessories', 'Audio', 'Chargers & cables', 'Smart home', 'Gadgets', 'Cases'],
  },
  {
    id: 'other',
    name: 'Other online store',
    hint: 'Something else: type it in',
    icon: icon('cart.fill', 'shopping_cart'),
    categories: ['Best sellers', 'New arrivals', 'Sale'],
    other: true,
  },
];

export const findEcommerceType = (id: string | null | undefined) => ECOMMERCE_TYPES.find((t) => t.id === id) ?? null;

export type CategoryDraft = { key: string; name: string };

/** The preset categories for a business type, ready to edit at sign-up. */
export function presetEcCategories(typeId: string | null): CategoryDraft[] {
  return (findEcommerceType(typeId)?.categories ?? []).map((name, i) => ({ key: `${typeId}:${i}`, name }));
}

/** Where they sell (ec_settings.channels; also the sales channels they start with). */
export const SELLING_CHANNELS = [
  { id: 'shopify', name: 'Shopify' },
  { id: 'woocommerce', name: 'WooCommerce' },
  { id: 'wix', name: 'Wix' },
  { id: 'squarespace', name: 'Squarespace' },
  { id: 'bigcommerce', name: 'BigCommerce' },
  { id: 'etsy', name: 'Etsy' },
  { id: 'ebay', name: 'eBay' },
  { id: 'amazon_au', name: 'Amazon AU' },
  { id: 'meta_shop', name: 'Instagram / Facebook Shop' },
  { id: 'tiktok_shop', name: 'TikTok Shop' },
  { id: 'own_website', name: 'Own website' },
  { id: 'markets', name: 'Markets / pop-ups' },
  { id: 'other', name: 'Other' },
] as const;
export type ChannelKind = (typeof SELLING_CHANNELS)[number]['id'] | 'manual' | 'in_person';
export const channelName = (id: string) => (id === 'manual' ? 'Manual / phone' : id === 'in_person' ? 'In person' : SELLING_CHANNELS.find((c) => c.id === id)?.name ?? id);

/** How they fulfil orders (ec_settings.fulfilment). */
export const FULFILMENT_METHODS = [
  { id: 'own_stock', name: 'I hold my own stock' },
  { id: '3pl', name: '3PL warehouse' },
  { id: 'dropshipping', name: 'Dropshipping' },
  { id: 'print_on_demand', name: 'Print-on-demand' },
  { id: 'made_to_order', name: 'Made to order' },
  { id: 'digital', name: 'Digital only' },
  { id: 'pre_orders', name: 'Pre-orders' },
] as const;
export type FulfilmentMethod = (typeof FULFILMENT_METHODS)[number]['id'];

/** The fulfilment methods each business type usually starts with (they can change them). */
export function suggestedFulfilment(typeId: string | null): FulfilmentMethod[] {
  switch (typeId) {
    case 'dropshipping':
      return ['dropshipping'];
    case 'print-on-demand':
      return ['print_on_demand'];
    case 'digital':
      return ['digital'];
    case 'handmade':
      return ['made_to_order', 'own_stock'];
    default:
      return ['own_stock'];
  }
}

/** Cleans a category list before saving: trimmed, no blanks or repeats, 60 characters max. */
export function cleanEcCategories(list: { name: string }[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of list) {
    const name = c.name.trim().replace(/\s+/g, ' ').slice(0, 60);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push(name);
  }
  return out;
}
