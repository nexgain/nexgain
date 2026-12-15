// =============================================================================
//  NexGain E-commerce: the sections that later prompts fill in. Each one has
//  its own page now (so the navigation is complete) showing what it will do.
//  When a section is built, its route file switches to the real screen and
//  its entry here can be removed.
// =============================================================================
import type { IconName } from '@/components/owner/ui';

const i = (ios: string, android: string) => ({ ios, android, web: android }) as IconName;

export type EcSection = {
  title: string;
  icon: IconName;
  /** One line under the title. */
  subtitle: string;
  /** What the page will do, in plain words (a short list). */
  coming: string[];
};

export const EC_SECTIONS = {
  customers: {
    title: 'Customers',
    icon: i('person.2.fill', 'group'),
    subtitle: 'Everyone who has bought from you, on every channel.',
    coming: ['One list of customers from all your stores and marketplaces', 'What each customer has bought and spent', 'Follow-ups and email marketing lists'],
  },
  suppliers: {
    title: 'Suppliers & Purchase Orders',
    icon: i('building.columns.fill', 'factory'),
    subtitle: 'Who you buy stock from, and what’s on order.',
    coming: ['Your suppliers and their contact details', 'Purchase orders emailed to suppliers as a PDF', 'Deliveries due, and stock added when they arrive'],
  },
  shipping: {
    title: 'Shipping',
    icon: i('truck.box.fill', 'local_shipping'),
    subtitle: 'Labels, tracking and carriers.',
    coming: ['Australia Post, Sendle, StarTrack and other carriers', 'Print labels and send tracking to customers', 'What shipping really costs you per order'],
  },
  marketing: {
    title: 'Marketing',
    icon: i('envelope.open.fill', 'mark_email_read'),
    subtitle: 'Email campaigns and discount codes.',
    coming: ['Klaviyo and Mailchimp', 'Discount codes and how much they earn', 'Unsubscribe handled for you'],
  },
  ads: {
    title: 'Ads',
    icon: i('megaphone.fill', 'campaign'),
    subtitle: 'Ad spend compared with real profit.',
    coming: ['Meta (Facebook / Instagram), Google and TikTok ads', 'Spend, sales and profit per campaign', 'Return on ad spend after product costs'],
  },
  'customer-inbox': {
    title: 'Customer Inbox',
    icon: i('bubble.left.and.bubble.right.fill', 'forum'),
    subtitle: 'Customer messages from every channel in one place.',
    coming: ['Instagram and Facebook messages, marketplace messages', 'See the customer’s orders while you reply', 'Unanswered messages on your Home page'],
  },
  reviews: {
    title: 'Reviews',
    icon: i('star.fill', 'star'),
    subtitle: 'What customers say about your products.',
    coming: ['Reviews from your stores and marketplaces', 'Reply to reviews', 'Spot products with problems early'],
  },
  content: {
    title: 'Content',
    icon: i('photo.on.rectangle.angled', 'photo_library'),
    subtitle: 'Product photos, videos and posts.',
    coming: ['A content calendar for posts and launches', 'Photos and videos for each product', 'AI help writing product descriptions'],
  },
  analytics: {
    title: 'Analytics',
    icon: i('chart.bar.xaxis', 'insights'),
    subtitle: 'Sales by channel, product and customer.',
    coming: ['Sales and profit by channel and product', 'Best sellers and slow movers', 'Google Analytics traffic and conversion'],
  },
  profit: {
    title: 'Profit',
    icon: i('chart.line.uptrend.xyaxis', 'trending_up'),
    subtitle: 'Your real profit after every cost.',
    coming: ['Sales less product costs, fees, shipping, ads and expenses', 'Profit per order, product and channel', 'Month-by-month profit'],
  },
  payouts: {
    title: 'Payouts',
    icon: i('banknote.fill', 'payments'),
    subtitle: 'Money paid out by Shopify, PayPal, Afterpay and others.',
    coming: ['Each payout matched to its orders and fees', 'Payouts matched to your bank account', 'Payouts that haven’t arrived yet'],
  },
  'cash-flow': {
    title: 'Cash Flow',
    icon: i('arrow.left.arrow.right.circle.fill', 'swap_horiz'),
    subtitle: 'Money coming in and going out.',
    coming: ['Payouts due, supplier bills and wages ahead', 'Weeks when cash will be tight', 'How much stock you can afford to reorder'],
  },
  calendar: {
    title: 'Calendar',
    icon: i('calendar', 'calendar_month'),
    subtitle: 'Launches, sales events, deliveries and markets.',
    coming: ['Product launches and sale dates', 'Supplier deliveries due', 'Markets and pop-ups'],
  },
  tasks: {
    title: 'Tasks & SOPs',
    icon: i('checklist', 'checklist'),
    subtitle: 'To-dos and step-by-step guides for your team.',
    coming: ['Tasks for you and your team', 'Standard operating procedures (how to pack, how to process returns...)', 'Daily and weekly checklists'],
  },
  events: {
    title: 'Events & Markets',
    icon: i('tent.fill', 'storefront'),
    subtitle: 'Markets, pop-ups and in-person sales.',
    coming: ['Upcoming markets and stall fees', 'Stock to take, and what sold on the day', 'Card machine sales (Square, Stripe, Tyro)'],
  },
  wholesale: {
    title: 'Wholesale',
    icon: i('shippingbox.and.arrow.backward.fill', 'inventory_2'),
    subtitle: 'Selling to shops and stockists.',
    coming: ['Your stockists and their price lists', 'Wholesale orders and invoices', 'Minimum order quantities'],
  },
  subscriptions: {
    title: 'Subscriptions',
    icon: i('arrow.triangle.2.circlepath', 'autorenew'),
    subtitle: 'Repeat orders and subscription boxes.',
    coming: ['Active subscribers and monthly recurring revenue', 'Upcoming renewals and boxes to pack', 'Cancellations and why'],
  },
  documents: {
    title: 'Documents',
    icon: i('folder.fill', 'folder'),
    subtitle: 'Contracts, certificates and files.',
    coming: ['Supplier agreements and product certificates', 'Invoices and receipts', 'Files your team needs'],
  },
  'new-order': {
    title: 'New order',
    icon: i('cart.badge.plus', 'add_shopping_cart'),
    subtitle: 'Add a phone, email or in-person order.',
    coming: ['Choose the customer and products', 'Stock comes off straight away', 'It shows in Orders with your other channels'],
  },
  'new-product': {
    title: 'Add product',
    icon: i('tag.fill', 'sell'),
    subtitle: 'A product with its sizes, colours and stock.',
    coming: ['Name, price, cost, photos and category', 'Variants (size, colour...) with barcodes', 'Stock in each location, synced to your stores'],
  },
  'new-purchase-order': {
    title: 'New purchase order',
    icon: i('doc.text.fill', 'receipt_long'),
    subtitle: 'Order stock from a supplier.',
    coming: ['Pick the supplier and products', 'Emailed to the supplier as a PDF', 'Stock added when the delivery arrives'],
  },
  'new-discount': {
    title: 'Create discount',
    icon: i('percent', 'percent'),
    subtitle: 'A discount code for your stores.',
    coming: ['Percent or dollar off, free shipping', 'Start and end dates, usage limits', 'Sent to your connected stores'],
  },
} satisfies Record<string, EcSection>;

export type EcSectionId = keyof typeof EC_SECTIONS;
