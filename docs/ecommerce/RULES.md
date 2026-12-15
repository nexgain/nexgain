# NexGain E-commerce (System 7) — build rules

These rules apply to every E-commerce prompt (there are 8, starting with prompt 1).

1. **Work through the whole prompt without stopping to ask questions.** If something is unclear, choose the most sensible option, note it, and keep going.
2. **Reuse before building.** Before coding, study the existing systems and reuse what exists instead of rebuilding:
   - **Sign-up and team:** sign-up flow, business type selection, payroll, super, STP, leave, weekend and public holiday rates, rostering, employee availability, contractors page and contractor invoices, ABN rules.
   - **Messaging:** team messaging / inbox.
   - **Money:** Transactions and bank linking, Expenses, GST.
   - **AI and reports:** AI Assistant tab, AI insights, Analytics, Calendar.
   - **Customers:** Customers / follow-ups.
   - **Stock and suppliers:** stock tracking, barcodes and scanner, supplier ordering with emailed PDFs.
   - **Payments:** Square / Stripe / Tyro sales sync (`pos_sales`), Stripe Connect, "Request a payment", invoices.
   - **Account and settings:** Delete Account, the Integrations page, the unsubscribe function.

   Match the existing white-based design, navigation and code patterns.
3. **Don't break or change any existing system.** The e-commerce system only appears when the owner picks an e-commerce business type at sign-up. It never mixes in other systems' features (no quotes, bookings, menus etc.).
4. **Outside services:**
   - **The services covered:**
     - **Stores and marketplaces:** Shopify, WooCommerce, Etsy, eBay, Amazon, Wix, Squarespace, BigCommerce, TikTok Shop, Meta.
     - **Ads:** Google, TikTok Ads.
     - **Shipping:** Australia Post, Sendle, StarTrack, Aramex, CouriersPlease, ShipStation, Shippit.
     - **Dropshipping and print-on-demand:** CJ Dropshipping, AliExpress, Printful, Printify.
     - **Email marketing:** Klaviyo, Mailchimp.
     - **Payments:** Afterpay, Zip, PayPal.
     - **Analytics and messaging:** Google Analytics, Instagram / Facebook messaging.
   - Use **only their official API docs** and never guess endpoints.
   - All API calls and secrets go through Supabase Edge Functions, with keys in Supabase secrets, never in the Expo app.
   - Verify every webhook signature. Never count an order or payment twice. Handle refunds and failures.
   - Until a service's keys are added, show **"Coming soon"** instead of Connect (like Tyro).
   - Build every connection the same reusable way.
5. **Security:**
   - Row Level Security on every new table.
   - A business only ever sees its own data.
   - Employees only see what their permissions allow.
   - One external account (e.g. a Shopify store) can only connect to one NexGain business.
6. **Efficiency:**
   - Paginate long lists.
   - Add indexes for common filters (business, date, status, channel, product).
   - Do syncing in background jobs / cron.
   - Cache dashboard totals.
   - Only use Supabase Realtime where live updates matter (new orders, inboxes, packing queue).
7. **At the end of every prompt:** run the app and tests, fix all errors, and deploy the Edge Functions created (JWT verification off for webhooks, like `stripe-webhook`). Finish with a plain-English list of:
   - what was built and where to find it
   - the migration files to run in Supabase › SQL Editor (in order)
   - the webhook addresses for each service
   - the keys needed from each service, and the exact Supabase secret names
   - anything an API can't do
   - how to test it, including the employee side

## Where things live

- **Screens:** `src/app/ecommerce/(owner)` and `src/app/ecommerce/(employee)`.
  - Shared System 1 screens (Payroll, Transactions, GST, Team, Messages...) are re-exported there. Links stay under `/ecommerce` (see `src/lib/nav.ts`).
- **E-commerce code:** `src/systems/ecommerce` (constants, data, components, screens).
- **Database:** `supabase/migrations/*_ecommerce*.sql`.
  - It reuses the Retail stock tables: `products`, `product_variants`, `product_categories`, `store_locations` (stock locations), `stock_levels`, `stock_movements`, `suppliers`, `purchase_orders`.
  - It reuses `pos_customers` for customers.
  - New `ec_*` tables hold channels, orders and settings.
- **Decisions made without asking** are noted in each prompt's summary.
