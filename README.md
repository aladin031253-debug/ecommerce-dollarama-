# DOLLARAMA

A complete multi-vendor marketplace: customers shop across independent stores, sellers manage their own catalogue and fulfilment, and admins moderate the whole marketplace from one control room.

Built with **Next.js 16 (App Router)**, **React 19**, **TypeScript**, **Tailwind CSS 4**, `jose` sessions, `bcryptjs` password hashing, and the built-in **`node:sqlite`** database.

---

## Quick start

Requirements: **Node.js 22.5+** (this repo was built on Node 26) and npm.

```bash
npm install
npm run dev          # http://localhost:3000
```

The demo database is created and seeded automatically on the first request. Nothing else is needed to try the app.

```bash
npm run build && npm start   # production build
npm run seed                 # clear the demo DB; it re-seeds on the next request
```

### Environment

| Variable | Default | Purpose |
| --- | --- | --- |
| `AUTH_SECRET` | a development fallback | Signs session JWTs. **Set a long random value in production** (`openssl rand -base64 48`). |
| `DATABASE_PATH` | `data/dollarama.db` | Location of the SQLite file. |

Create `.env.local` with:

```
AUTH_SECRET=replace-with-a-long-random-secret
```

> The session cookie is `Secure` in production builds, so serve the app over **HTTPS** in production (localhost is treated as secure by browsers).

## Deploy

**GitHub Pages cannot host this app.** Pages serves static files only, while DOLLARAMA needs a Node server (API routes, sessions, SQLite). The repo itself is fine to publish; the `github.io` URL will 404.

**Render (recommended, one click):** create a new Blueprint on Render and point it at this repo. `render.yaml` defines a Docker web service, a generated `AUTH_SECRET`, `DATABASE_PATH=/var/data/dollarama.db`, and a 1 GB persistent disk mounted at `/var/data`. A disk requires a paid instance type. Without the disk the database is wiped on every deploy.

**Docker anywhere:**

```bash
docker build -t dollarama .
docker run -p 3000:3000 -e AUTH_SECRET=... -v dollarama-data:/var/data -e DATABASE_PATH=/var/data/dollarama.db dollarama
```

**Railway / Fly.io / a VPS:** run `npm ci && npm run build` then `npm start`, set `AUTH_SECRET`, and point `DATABASE_PATH` at a persistent volume. Node 22.5+ is required.

**Vercel:** it will build, but SQLite does not persist on serverless. Migrate the database to Supabase/Postgres first (see below).

---

## Demo accounts

All demo passwords are `Demo1234!`.

| Role | Email |
| --- | --- |
| Customer | `customer@dollarama.com` |
| Seller (NovaTech Electronics) | `seller@dollarama.com` |
| Admin | `admin@dollarama.com` |

New accounts can also be registered. In demo mode the email-verification and password-reset links are shown in the app instead of being emailed.

---

## What is included

**Storefront**
- Home page with hero banners, category rails, deals, new arrivals, best sellers, testimonials and newsletter signup.
- 12 top-level categories with 62 subcategories, product listing pages with sort/filter/pagination, search with autocomplete, product details with gallery, variants, reviews, frequently-bought-together and related products.
- Seller storefronts, seller directory, FAQ help centre, support hub, order tracking, sitemap, legal and company pages.
- Responsive yellow/beige design system with a sticky header, animations, skeleton loading states, accessible focus styles and a custom SVG icon set.

**Customer account**
- Dashboard with orders, returns, addresses, payment methods, profile, security, notifications, reviews, coupons, recently viewed, messages, support tickets and wishlist.
- Cart and six-step checkout (address, delivery, payment, review, confirmation), demo card/PayPal/cash-on-delivery payments, order confirmation and tracking timeline.

**Seller dashboard**
- Application/approval flow, overview, products (create, edit, archive/delete), inventory, orders and fulfilment with tracking, earnings and payout requests, reviews, customer messages and store settings.

**Admin dashboard**
- Overview with moderation queues, customers, sellers and applications, products, orders (status, tracking, timeline, refunds), payouts, refunds/returns, coupons, categories, reviews, reports, support tickets, CMS pages, FAQs, banners and marketplace settings.

**Auth & APIs**
- Register, login, logout, email verification, password reset, server-side role checks, rate limiting, audit logging, and a REST API for every dashboard action.

---

## Architecture

```
app/
  page.tsx                  storefront pages (products, product, category, store, search…)
  account/ seller/ admin/   role dashboards
  api/                      route handlers (auth, cart, checkout, reviews, dashboards…)
  art/                      generated SVG product/category artwork
components/                 server + client UI (store, cart, checkout, account, seller, admin)
lib/
  db.ts                     node:sqlite connection, auto-seed, plain-object rows
  schema.ts                 full SQL schema (~40 tables, constraints, indexes)
  seed.ts / demo/           demo dataset
  auth.ts                   session JWT, password hashing, role guards
  cart.ts                   cart, variants, coupons and totals
  api.ts                    request helpers, validation, rate limiting
data/dollarama.db           demo database (gitignored)
```

### Design decisions

- **Money** is stored as integer cents everywhere.
- **Rows** returned by `node:sqlite` have a null prototype, so `lib/db.ts` spreads them into plain objects before they cross the server → client boundary.
- **Product artwork** is generated as SVG from each product's emoji and hue, so the demo has no binary image dependencies.
- **Uploads** are validated (type, 1.5 MB limit) and returned as data URLs in this demo.

---

## Security model

- Passwords are hashed with bcrypt (cost 11); the plaintext is never stored.
- Sessions are signed HS256 JWTs in an `HttpOnly`, `SameSite=Lax` cookie, with a per-user `token_version` so suspensions and password changes invalidate existing sessions.
- Every dashboard page and API route re-checks the signed-in user and role **server-side** (`requireUser`, `requireRole`, `requireSeller`, `apiRequireRole`). Seller and admin APIs also check record ownership.
- **No raw card data is stored.** Demo checkout validates the card (Luhn, expiry, CVV) in memory and saves only the brand and last four digits.
- Checkout runs in a transaction: stock is re-checked, order/items/payment/shipment/commission rows are written together, and the cart is cleared only on success.
- Support, reviews, returns and messages are scoped to the signed-in user.
- Login, registration and checkout are rate limited; admin actions are written to `audit_logs`.
- Legal pages are templates, not legal advice, and are labelled as such.

### Demo limitations

This is a self-contained demo, not a production payment system:

- Payments are simulated (`payments_mode: demo`). No money moves.
- Verification/reset emails are surfaced in the UI instead of sent over SMTP.
- SQLite runs in a single Node process; there is no row-level security database layer.

---

## Production migration path

The app was requested with Supabase + Stripe. Without external credentials, this build uses equivalent self-hosted pieces so every flow is real and testable. To move to the requested stack:

1. **Database/Auth → Supabase**: create the tables from `lib/schema.ts` in Postgres (translate `INTEGER PRIMARY KEY AUTOINCREMENT` → `IDENTITY`, `TEXT` timestamps → `timestamptz`). Replace `lib/db.ts` with a Postgres client, and swap `lib/auth.ts` sessions for Supabase Auth. Enable **RLS** on every table with policies for customer (`user_id = auth.uid()`), seller (`seller_id` owned by the user) and admin (`role = 'admin'`) access. The server-side guards in this repo map one-to-one to those policies.
2. **Storage**: replace the data-URL upload route with Supabase Storage (or S3) signed uploads; store the public URL in `product_images.url`.
3. **Payments → Stripe**: create a PaymentIntent server-side at checkout, confirm it with Stripe.js Elements on the client, and store only `provider_ref`, amount, status, brand and last4. Add a webhook route to mark orders paid/refunded. Keep the existing transaction logic for stock, commissions and notifications.
4. **Email**: send verification/reset/order emails through a transactional provider instead of displaying links.
5. **Deployment**: Vercel + Supabase + Stripe, with `AUTH_SECRET`/Stripe/Supabase keys in environment variables and HTTPS enforced.

The demo data lives only in `data/dollarama.db` (gitignored) and is regenerated from `lib/seed.ts`, so it is cleanly separated from application code.

---

## Verification

- `npx tsc --noEmit` passes.
- `npm run build` passes.
- HTTP smoke tests covered every public page, every customer/seller/admin dashboard route, role-based redirects, and the auth API.
- Functional API tests covered wishlist, cart, coupon validation, checkout (order created, cart cleared, confirmation page), support ticket create/reply/close, review creation, notification read-all, seller product create/update/delete, seller fulfilment, seller settings, seller messages, admin order status, payout processing, refund approval, product feature toggle, category/banner/FAQ visibility toggles, settings, support reply, and a full new-user → verify → seller application → admin approval → seller dashboard onboarding flow.
