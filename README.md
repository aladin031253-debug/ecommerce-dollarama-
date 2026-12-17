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

All state is stored in your browser with `localStorage`. There is no server: accounts are not authenticated, no payment is processed, and data is not shared between devices. The UI says so wherever it matters.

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
assets/products/       generated SVG product artwork
```

The product artwork is generated as SVG, so the site has no binary image dependencies. The design uses the DOLLARAMA palette (warm yellow `#F5D76E`, beige `#E9DCC8`, cream `#FFFDF5`, charcoal `#292929`, gold `#E6B83F`).

## Notes

- The legal pages are clearly labelled templates, not legal advice.
- The interface is responsive, keyboard-accessible and respects `prefers-reduced-motion`.
- This preview is for demonstration. A production marketplace needs a server, a real database, authenticated sessions and a payment provider.
- `admin.html` is protected by a client-side password gate. The owner account (`aladin031253@gmail.com`, configured in `assets/data.js`) bypasses it; everyone else must enter the company password. The default password is compared as a SHA-256 hash (`GATE_HASH` in `assets/dash-admin.js`); company accounts can change it in **Company → Settings → Change company password**, which saves the new hash to `localStorage` (`dollarama-admin-password-hash`) for that browser. A static site cannot enforce real authorization, so treat this as a deterrent, not security.
- Company → Users & customers has a **Keep only my account** action that removes other browser-stored accounts and their saved data.
