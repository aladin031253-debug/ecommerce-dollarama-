# DOLLARAMA

A complete, responsive front-end for a multi-vendor e-commerce marketplace, built with plain **HTML, CSS and JavaScript**. It opens directly in a browser and deploys to GitHub Pages with no build step.

## Open it

Double-click `index.html`, or serve the folder:

```bash
npx serve .
# or
python -m http.server 8000
```

## Publish on GitHub Pages

1. Push this repository to GitHub.
2. **Settings → Pages → Source: Deploy from a branch**.
3. Choose branch `main` and folder `/ (root)`, then **Save**.
4. Open `https://<your-user>.github.io/<your-repo>/`.

No build command, environment variables or server are required. (If you keep the files in a subfolder, choose that folder instead.)

## Pages

| Area | Pages |
| --- | --- |
| Shopping | `index.html`, `shop.html`, `categories.html`, `product.html`, `cart.html`, `wishlist.html` |
| Checkout | `checkout.html` (6 steps), `confirmation.html`, `track.html` |
| Account | `login.html`, `register.html`, `forgot-password.html`, `reset-password.html`, `verify-email.html`, `account.html`, `notifications.html`, `messages.html` |
| Sellers | `sellers.html`, `seller-apply.html`, `seller-dashboard.html` |
| Admin | `admin.html` |
| Help | `support.html`, `faq.html`, `sitemap.html`, `404.html` |
| Company | `about.html`, `about-us.html`, `our-story.html`, `careers.html`, `press.html` |
| Legal | privacy, terms, cookies, returns, shipping, cancellation, seller agreement, buyer protection, payments, accessibility |

## What is real in this preview

- Product browsing, search suggestions, category/brand/colour/size/price filters, sorting and pagination
- Product gallery, zoom, variants, quantity, related products, frequently-bought-together and reviews
- Cart, wishlist, coupon calculations, shipping/tax estimates and a working 6-step demo checkout
- Demo orders, confirmation, order tracking timelines and returns
- Account, seller and company dashboards with local interactive state
- Support tickets, live-chat preview, searchable FAQ and all policy pages
- Country and currency selectors, newsletter signup, notification centre and messages

All state is stored in your browser with `localStorage` as the instant local cache, and (when configured) synced to Supabase in real time — see **Backend sync** below. Accounts are still a preview login (no Supabase Auth), and no payment is processed.

## Backend sync (Supabase)

Every section of the site has its own Supabase table, so registrations, orders, loan/deposit requests, tickets, chat messages, payouts, returns, balances and seller catalog changes reach the admin dashboard on any device instantly.

**One-time setup**

1. Open your Supabase project → **SQL Editor** → paste and run `assets/supabase-schema.sql`. It is safe to re-run.
2. Confirm `assets/supabase-config.js` holds your project URL and anon key.
3. Deploy the site files (any static host, e.g. GitHub Pages). No build step.

**How it works**

- `assets/backend.js` keeps `localStorage` as the synchronous cache (keys stay `dollarama-preview-*`). Every write is diffed and pushed as row-level upserts/deletes to its section table; two devices never overwrite each other's items.
- One realtime channel subscribes to every table. Remote changes are pulled and dispatched as `drm:sync` events, so the admin, seller, account and storefront pages refresh the moment something changes. Polling is only a slow safety net.
- On first run after the SQL is installed, data from the old `kv_store` table is migrated once into the section tables (recorded by a marker row in `kv_store`).
- If the new tables are missing, the backend automatically falls back to the original `kv_store` sync so the site keeps working.
- Section tables (all use `scope`, `id`, `data jsonb`, `sort`, timestamps; PK `(scope, id)`):
  - Shared: `app_users`, `role_overrides`, `seller_applications`, `orders`, `payouts`, `returns`, `reviews`, `deposit_requests`, `loans`, `tickets`, `live_chat`, `balance_adjustments`, `balances`, `crypto_networks`, `coin_prices`, `commissions`, `newsletter_subscribers`, `order_status_global`
  - Per-account (`scope` = account email): `carts`, `wishlists`, `cart_coupons`, `user_preferences`, `profiles`, `addresses`, `cards`, `customer_orders`, `customer_returns`, `order_status_overrides`, `messages`, `customer_chat`, `customer_reviews`, `notifications`, `viewed_products`, `recent_searches`
  - Seller (`scope` = seller email): `seller_catalog`, `seller_payouts`, `store_profiles`, `seller_coupons`, `seller_messages`, `crypto_deposits`, `seller_spending`
- Security: the schema ships permissive **demo** RLS policies (anon key can read/write) to match the preview's password-only login. Tighten them before handling real customer data.

## Structure

```
*.html                 pages
robots.txt, sitemap.xml  SEO files (update the base URL if your Pages URL differs)
assets/styles.css      design system and responsive layout
assets/app.js          storefront, cart, wishlist, search, product pages
assets/pages.js        support, FAQ, checkout, tracking, legal and company pages
assets/dash-account.js customer account, notifications and messages
assets/dash-seller.js  seller dashboard
assets/dash-admin.js   admin dashboard
assets/data.js         catalogue, categories, FAQs, policies and demo data
assets/backend.js      Supabase sync engine (section tables + kv_store fallback)
assets/supabase-config.js   Supabase URL + anon key
assets/supabase-schema.sql  full backend schema (tables, RLS, realtime)
assets/products/       generated SVG product artwork
```

The product artwork is generated as SVG, so the site has no binary image dependencies. The design uses the DOLLARAMA palette (warm yellow `#F5D76E`, beige `#E9DCC8`, cream `#FFFDF5`, charcoal `#292929`, gold `#E6B83F`).

## Notes

- The legal pages are clearly labelled templates, not legal advice.
- The interface is responsive, keyboard-accessible and respects `prefers-reduced-motion`.
- This preview is for demonstration. A production marketplace needs a server, a real database, authenticated sessions and a payment provider.
- `admin.html` is protected by a client-side password gate. The owner account (`aladin031253@gmail.com`, configured in `assets/data.js`) bypasses it; everyone else must enter the company password. The default password is compared as a SHA-256 hash (`GATE_HASH` in `assets/dash-admin.js`); company accounts can change it in **Company → Settings → Change company password**, which saves the new hash to `localStorage` (`dollarama-admin-password-hash`) for that browser. A static site cannot enforce real authorization, so treat this as a deterrent, not security.
- Company → Users & customers has a **Keep only my account** action that removes other browser-stored accounts and their saved data.
