# DOLLARAMA static preview

This folder is a plain HTML/CSS/JS preview of the DOLLARAMA storefront, published with GitHub Pages.

**Enable it:** repository **Settings → Pages**. Either choose **Source: GitHub Actions** (the included workflow at `.github/workflows/pages.yml` deploys this folder on every push to `main`), or **Deploy from a branch → `main` → `/docs`**.

No build step is needed. Everything here is static; the cart and wishlist use `localStorage`.

For the full marketplace (accounts, checkout, orders, seller and admin dashboards), run the Next.js app from the repository root or deploy it to a Node host such as Render.
