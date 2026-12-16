// NexGain E-commerce: every outside service it can connect to, in one list
// (the reusable pattern from docs/ecommerce/RULES.md). Each service names the
// Supabase secrets it needs; until they're added it shows "Coming soon".
// A service is only offered once NexGain's connection for it is built and
// checked against its official API docs (`built: true`).
//
// To add one later: build its connector (like ./shopify.ts), set built: true,
// and add its secrets in Supabase > Edge Functions > Secrets.

export type ServiceGroup = 'store' | 'payout' | 'courier' | 'dropship' | 'marketing' | 'ads' | 'analytics' | 'inbox';

export type Service = {
  id: string;
  name: string;
  group: ServiceGroup;
  /** Supabase secret names that must be set for it to work. */
  secrets: string[];
  /** NexGain's connection for it is built. */
  built: boolean;
};

export const SERVICES: Service[] = [
  // Stores and marketplaces
  { id: 'shopify', name: 'Shopify', group: 'store', secrets: ['SHOPIFY_CLIENT_ID', 'SHOPIFY_CLIENT_SECRET'], built: true },
  { id: 'woocommerce', name: 'WooCommerce', group: 'store', secrets: ['WOOCOMMERCE_APP_NAME'], built: false },
  { id: 'etsy', name: 'Etsy', group: 'store', secrets: ['ETSY_API_KEY', 'ETSY_SHARED_SECRET'], built: false },
  { id: 'ebay', name: 'eBay', group: 'store', secrets: ['EBAY_CLIENT_ID', 'EBAY_CLIENT_SECRET', 'EBAY_RU_NAME'], built: false },
  { id: 'amazon_au', name: 'Amazon AU', group: 'store', secrets: ['AMAZON_SP_CLIENT_ID', 'AMAZON_SP_CLIENT_SECRET', 'AMAZON_SP_APP_ID'], built: false },
  { id: 'wix', name: 'Wix', group: 'store', secrets: ['WIX_APP_ID', 'WIX_APP_SECRET'], built: false },
  { id: 'squarespace', name: 'Squarespace', group: 'store', secrets: ['SQUARESPACE_CLIENT_ID', 'SQUARESPACE_CLIENT_SECRET'], built: false },
  { id: 'bigcommerce', name: 'BigCommerce', group: 'store', secrets: ['BIGCOMMERCE_CLIENT_ID', 'BIGCOMMERCE_CLIENT_SECRET'], built: false },
  { id: 'tiktok_shop', name: 'TikTok Shop', group: 'store', secrets: ['TIKTOK_SHOP_APP_KEY', 'TIKTOK_SHOP_APP_SECRET'], built: false },
  { id: 'meta_shop', name: 'Instagram / Facebook Shop', group: 'store', secrets: ['META_APP_ID', 'META_APP_SECRET'], built: false },
  // Payouts
  { id: 'shopify_payments', name: 'Shopify Payments', group: 'payout', secrets: ['SHOPIFY_CLIENT_ID', 'SHOPIFY_CLIENT_SECRET'], built: true },
  { id: 'paypal', name: 'PayPal', group: 'payout', secrets: ['PAYPAL_CLIENT_ID', 'PAYPAL_CLIENT_SECRET'], built: false },
  { id: 'afterpay', name: 'Afterpay', group: 'payout', secrets: ['AFTERPAY_MERCHANT_ID', 'AFTERPAY_SECRET_KEY'], built: false },
  { id: 'zip', name: 'Zip', group: 'payout', secrets: ['ZIP_API_KEY'], built: false },
  // Couriers
  { id: 'auspost', name: 'Australia Post (MyPost Business)', group: 'courier', secrets: ['AUSPOST_API_KEY', 'AUSPOST_API_SECRET'], built: false },
  { id: 'sendle', name: 'Sendle', group: 'courier', secrets: ['SENDLE_ID', 'SENDLE_API_KEY'], built: false },
  { id: 'startrack', name: 'StarTrack', group: 'courier', secrets: ['STARTRACK_API_KEY', 'STARTRACK_API_SECRET'], built: false },
  { id: 'aramex', name: 'Aramex', group: 'courier', secrets: ['ARAMEX_CLIENT_ID', 'ARAMEX_CLIENT_SECRET'], built: false },
  { id: 'couriersplease', name: 'CouriersPlease', group: 'courier', secrets: ['COURIERSPLEASE_ACCOUNT', 'COURIERSPLEASE_API_KEY'], built: false },
  { id: 'shipstation', name: 'ShipStation', group: 'courier', secrets: ['SHIPSTATION_API_KEY'], built: false },
  { id: 'shippit', name: 'Shippit', group: 'courier', secrets: ['SHIPPIT_API_KEY'], built: false },
  // Dropshipping / print-on-demand
  { id: 'cj', name: 'CJ Dropshipping', group: 'dropship', secrets: ['CJ_API_KEY'], built: false },
  { id: 'aliexpress', name: 'AliExpress', group: 'dropship', secrets: ['ALIEXPRESS_APP_KEY', 'ALIEXPRESS_APP_SECRET'], built: false },
  { id: 'printful', name: 'Printful', group: 'dropship', secrets: ['PRINTFUL_CLIENT_ID', 'PRINTFUL_CLIENT_SECRET'], built: false },
  { id: 'printify', name: 'Printify', group: 'dropship', secrets: ['PRINTIFY_CLIENT_ID', 'PRINTIFY_CLIENT_SECRET'], built: false },
  // Marketing, ads, analytics, inbox
  { id: 'klaviyo', name: 'Klaviyo', group: 'marketing', secrets: ['KLAVIYO_CLIENT_ID', 'KLAVIYO_CLIENT_SECRET'], built: false },
  { id: 'mailchimp', name: 'Mailchimp', group: 'marketing', secrets: ['MAILCHIMP_CLIENT_ID', 'MAILCHIMP_CLIENT_SECRET'], built: false },
  { id: 'meta_ads', name: 'Meta Ads (Facebook / Instagram)', group: 'ads', secrets: ['META_APP_ID', 'META_APP_SECRET', 'META_LOGIN_CONFIG_ID'], built: true },
  { id: 'google_ads', name: 'Google Ads', group: 'ads', secrets: ['GOOGLE_ADS_DEVELOPER_TOKEN'], built: false },
  { id: 'tiktok_ads', name: 'TikTok Ads', group: 'ads', secrets: ['TIKTOK_ADS_APP_ID', 'TIKTOK_ADS_SECRET'], built: false },
  { id: 'google_analytics', name: 'Google Analytics', group: 'analytics', secrets: ['GA_CLIENT_ID', 'GA_CLIENT_SECRET'], built: false },
  { id: 'meta_messaging', name: 'Instagram / Facebook messages', group: 'inbox', secrets: ['META_APP_ID', 'META_APP_SECRET'], built: false },
  { id: 'tiktok_messages', name: 'TikTok messages', group: 'inbox', secrets: ['TIKTOK_SHOP_APP_KEY', 'TIKTOK_SHOP_APP_SECRET'], built: false },
];

/** Whether each service can be connected now: built and its secrets added. */
export function serviceStatus(): Record<string, 'ready' | 'coming_soon'> {
  const out: Record<string, 'ready' | 'coming_soon'> = {};
  for (const s of SERVICES) out[s.id] = s.built && s.secrets.every((n) => !!Deno.env.get(n)) ? 'ready' : 'coming_soon';
  return out;
}
