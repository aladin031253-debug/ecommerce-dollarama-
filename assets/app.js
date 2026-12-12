/* DOLLARAMA static preview. All state lives in this browser (localStorage). */
(function () {
  "use strict";

  var PRODUCTS = window.PRODUCTS || [];
  var CATEGORIES = window.CATEGORIES || [];
  var CART_KEY = "dollarama-preview-cart";
  var WISH_KEY = "dollarama-preview-wishlist";
  var COUPON_KEY = "dollarama-preview-coupon";
  var FREE_SHIPPING = 5000;
  var STANDARD_SHIPPING = 599;

  function $(selector, root) { return (root || document).querySelector(selector); }
  function $$(selector, root) { return Array.prototype.slice.call((root || document).querySelectorAll(selector)); }
  function money(cents) { return "$" + (cents / 100).toFixed(2); }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (char) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
    });
  }

  function read(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (error) { return fallback; }
  }
  function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (error) { /* storage may be blocked */ }
  }

  var cart = read(CART_KEY, {});
  var wishlist = new Set(read(WISH_KEY, []));
  var coupon = read(COUPON_KEY, null);

  /* ── icons ─────────────────────────────────────────── */
  function icon(name, size) {
    var s = size || 18;
    var paths = {
      search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.35-4.35"/>',
      heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8Z"/>',
      bag: '<path d="M6 7h12l1 14H5L6 7Z"/><path d="M9 7V5a3 3 0 0 1 6 0v2"/>',
      menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
      truck: '<path d="M1 4h13v12H1z"/><path d="M14 8h4l3 3v5h-7"/><circle cx="5.5" cy="18" r="2"/><circle cx="17.5" cy="18" r="2"/>',
      shield: '<path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6l7-3Z"/><path d="m9 12 2 2 4-4"/>',
      refresh: '<path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M3 21v-5h5"/>',
      arrow: '<path d="M4 12h15"/><path d="m13 6 6 6-6 6"/>',
      check: '<path d="m5 12 4 4L19 6"/>',
      sparkles: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3Z"/><path d="M19 14l.9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9L19 14Z"/>',
      lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
      mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
      clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
      store: '<path d="M4 10v10h16V10"/><path d="M3 10l2-6h14l2 6"/><path d="M3 10a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0"/>'
    };
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (paths[name] || "") + "</svg>";
  }

  /* ── header / footer ──────────────────────────────── */
  function cartCount() {
    return Object.keys(cart).reduce(function (sum, id) { return sum + (cart[id] || 0); }, 0);
  }

  function updateBadges() {
    $$("[data-cart-badge]").forEach(function (badge) {
      badge.textContent = String(cartCount());
      badge.hidden = cartCount() === 0;
    });
    $$("[data-wish-badge]").forEach(function (badge) {
      badge.textContent = String(wishlist.size);
      badge.hidden = wishlist.size === 0;
    });
  }

  function renderHeader() {
    var mount = $("#site-header");
    if (!mount) return;
    var page = document.body.dataset.page;
    mount.innerHTML =
      '<div class="announce">Free shipping over <strong>$50</strong> · 30-day returns · Independent sellers, one checkout</div>' +
      '<header class="site-header"><div class="container header-inner">' +
        '<a class="logo" href="index.html" aria-label="DOLLARAMA home">' +
          '<span class="logo-mark">' + icon("bag", 20) + "</span>" +
          '<span class="logo-text">DOLLARA<span>MA</span></span>' +
        "</a>" +
        '<nav class="main-nav" id="main-nav" aria-label="Main">' +
          '<a href="index.html"' + (page === "home" ? ' aria-current="page"' : "") + ">Home</a>" +
          '<a href="shop.html"' + (page === "shop" ? ' aria-current="page"' : "") + ">Shop</a>" +
          '<a href="shop.html?cat=home-living">Home &amp; Living</a>' +
          '<a href="about.html"' + (page === "about" ? ' aria-current="page"' : "") + ">About this preview</a>" +
        "</nav>" +
        '<form class="header-search" action="shop.html" role="search">' +
          icon("search", 15) +
          '<label class="sr-only" for="header-q">Search products</label>' +
          '<input id="header-q" name="q" type="search" placeholder="Search products, stores…" autocomplete="off">' +
        "</form>" +
        '<div class="header-actions">' +
          '<a class="icon-btn" href="shop.html?wishlist=1" aria-label="Wishlist">' + icon("heart") + '<span class="icon-badge" data-wish-badge hidden>0</span></a>' +
          '<a class="icon-btn" href="cart.html" aria-label="Shopping cart">' + icon("bag") + '<span class="icon-badge" data-cart-badge hidden>0</span></a>' +
          '<button class="icon-btn menu-toggle" type="button" id="menu-toggle" aria-expanded="false" aria-controls="main-nav" aria-label="Open menu">' + icon("menu") + "</button>" +
        "</div>" +
      "</div></header>";

    var toggle = $("#menu-toggle");
    var nav = $("#main-nav");
    if (toggle && nav) {
      toggle.addEventListener("click", function () {
        var open = nav.classList.toggle("is-open");
        toggle.setAttribute("aria-expanded", String(open));
      });
    }
    updateBadges();
  }

  function renderFooter() {
    var mount = $("#site-footer");
    if (!mount) return;
    mount.innerHTML =
      '<div class="container">' +
        '<div class="footer-grid">' +
          '<div class="footer-brand">' +
            '<a class="logo" href="index.html"><span class="logo-mark">' + icon("bag", 20) + '</span><span class="logo-text">DOLLARA<span>MA</span></span></a>' +
            "<p>Everyday finds, extraordinary prices. This is the static preview of a multi-vendor marketplace built with Next.js and SQLite.</p>" +
          "</div>" +
          '<div class="footer-col"><h3>Shop</h3><ul>' +
            '<li><a href="shop.html">All products</a></li>' +
            '<li><a href="shop.html?sort=price-asc">Budget picks</a></li>' +
            '<li><a href="cart.html">Your cart</a></li>' +
            '<li><a href="shop.html?wishlist=1">Wishlist</a></li>' +
          "</ul></div>" +
          '<div class="footer-col"><h3>This preview</h3><ul>' +
            '<li><a href="about.html">What works here</a></li>' +
            '<li><a href="about.html#run">Run the full app</a></li>' +
            '<li><a href="about.html#deploy">Deploy it</a></li>' +
            '<li><a href="about.html#faq">Preview FAQ</a></li>' +
          "</ul></div>" +
          '<div class="footer-col"><h3>Project</h3><ul>' +
            '<li><a href="https://github.com/aladin031253-debug/ecommerce-dollarama-" target="_blank" rel="noreferrer">Source on GitHub</a></li>' +
            '<li><a href="https://render.com" target="_blank" rel="noreferrer">Deploy on Render</a></li>' +
            '<li><a href="sitemap.html">Sitemap</a></li>' +
          "</ul></div>" +
        "</div>" +
        '<div class="footer-bottom">' +
          "<span>© 2026 DOLLARAMA static preview · Demo only, no real payments.</span>" +
          '<span class="pay"><span>VISA</span><span>Mastercard</span><span>PayPal</span><span>COD</span></span>' +
        "</div>" +
      "</div>";
  }

  /* ── wishlist / cart ─────────────────────────────── */
  function saveWishlist() {
    write(WISH_KEY, Array.from(wishlist));
    updateBadges();
    $$("[data-wish]").forEach(function (button) {
      var id = Number(button.dataset.wish);
      button.setAttribute("aria-pressed", String(wishlist.has(id)));
    });
  }

  function toggleWish(id) {
    var product = PRODUCTS.find(function (item) { return item.id === id; });
    if (wishlist.has(id)) {
      wishlist.delete(id);
      toast((product ? product.name : "Item") + " removed from wishlist.");
    } else {
      wishlist.add(id);
      toast((product ? product.name : "Item") + " saved to wishlist.");
    }
    saveWishlist();
    if (document.body.dataset.page === "shop" && new URLSearchParams(location.search).get("wishlist") === "1") {
      renderShop();
    }
    if (document.body.dataset.page === "product") renderProduct();
  }

  function saveCart() {
    write(CART_KEY, cart);
    updateBadges();
  }

  function addToCart(id, quantity) {
    var product = PRODUCTS.find(function (item) { return item.id === id; });
    if (!product) return;
    var next = (cart[id] || 0) + (quantity || 1);
    cart[id] = Math.min(product.stock, next);
    saveCart();
    toast(product.name + " added to cart.");
    if (document.body.dataset.page === "cart") renderCart();
  }

  function setCartQty(id, quantity) {
    var product = PRODUCTS.find(function (item) { return item.id === id; });
    if (!product) return;
    if (quantity <= 0) delete cart[id];
    else cart[id] = Math.min(product.stock, quantity);
    saveCart();
    renderCart();
  }

  function cartEntries() {
    return Object.keys(cart).map(function (key) {
      var product = PRODUCTS.find(function (item) { return item.id === Number(key); });
      return product ? { product: product, quantity: cart[key] } : null;
    }).filter(Boolean);
  }

  function cartSubtotal() {
    return cartEntries().reduce(function (sum, entry) { return sum + entry.product.price * entry.quantity; }, 0);
  }

  function couponResult(subtotal) {
    if (!coupon) return { code: null, discount: 0, freeShipping: false, message: "" };
    if (coupon === "WELCOME10") {
      if (subtotal < 3000) return { code: coupon, discount: 0, freeShipping: false, message: "Add $30 of items to use WELCOME10." };
      return { code: coupon, discount: Math.round(subtotal * 0.1), freeShipping: false, message: "WELCOME10 applied: 10% off." };
    }
    if (coupon === "SAVE20") {
      if (subtotal < 15000) return { code: coupon, discount: 0, freeShipping: false, message: "SAVE20 needs a $150 subtotal." };
      return { code: coupon, discount: 2000, freeShipping: false, message: "SAVE20 applied: $20 off." };
    }
    if (coupon === "FREESHIP") {
      return { code: coupon, discount: 0, freeShipping: true, message: "FREESHIP applied: free standard shipping." };
    }
    return { code: null, discount: 0, freeShipping: false, message: "" };
  }

  /* ── shared bits ──────────────────────────────────── */
  function stars(rating) {
    var full = Math.round(rating);
    return "★★★★★".slice(0, full) + "☆☆☆☆☆".slice(0, 5 - full);
  }

  function discountPercent(product) {
    if (!product.compareAt || product.compareAt <= product.price) return 0;
    return Math.round((1 - product.price / product.compareAt) * 100);
  }

  function productCard(product) {
    var off = discountPercent(product);
    return '<article class="product-card">' +
      '<div class="product-art" style="--hue:' + product.hue + '">' +
        '<a class="art-link" href="product.html?id=' + product.id + '" aria-label="View ' + escapeHtml(product.name) + '"><span class="emoji">' + product.emoji + "</span></a>" +
        (off ? '<span class="badge badge-dark deal-badge">-' + off + "%</span>" : "") +
        '<button class="wish-btn" type="button" data-wish="' + product.id + '" aria-pressed="' + wishlist.has(product.id) + '" aria-label="Save ' + escapeHtml(product.name) + ' to wishlist">' + icon("heart", 14) + "</button>" +
      "</div>" +
      '<div class="product-body">' +
        '<p class="product-store">' + escapeHtml(product.store) + "</p>" +
        '<a class="product-name" href="product.html?id=' + product.id + '">' + escapeHtml(product.name) + "</a>" +
        '<div class="rating"><span class="stars" aria-hidden="true">' + stars(product.rating) + "</span><span>" + product.rating.toFixed(1) + " (" + product.reviews + ")</span></div>" +
        '<div class="price-row"><span class="price">' + money(product.price) + "</span>" +
          (product.compareAt ? '<span class="was">' + money(product.compareAt) + "</span>" : "") +
        "</div>" +
        '<button type="button" class="btn btn-outline btn-sm add-btn" data-add="' + product.id + '">Add to cart</button>' +
      "</div>" +
    "</article>";
  }

  var toastTimer = null;
  function toast(message) {
    var node = $("#toast");
    if (!node) {
      node = document.createElement("div");
      node.id = "toast";
      node.className = "toast";
      node.setAttribute("role", "status");
      node.setAttribute("aria-live", "polite");
      document.body.appendChild(node);
    }
    node.textContent = message;
    node.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { node.classList.remove("show"); }, 2400);
  }

  /* ── page: home ──────────────────────────────────── */
  function renderHome() {
    var categories = $("#home-categories");
    if (categories) {
      categories.innerHTML = CATEGORIES.map(function (category) {
        return '<a class="category-tile" href="shop.html?cat=' + category.slug + '">' +
          '<span class="emoji" aria-hidden="true">' + category.emoji + "</span>" + escapeHtml(category.name) + "</a>";
      }).join("");
    }
    var featured = $("#featured-grid");
    if (featured) featured.innerHTML = PRODUCTS.slice(0, 4).map(productCard).join("");
    var deals = $("#deals-grid");
    if (deals) {
      deals.innerHTML = PRODUCTS.slice().filter(function (p) { return p.compareAt; })
        .sort(function (a, b) { return discountPercent(b) - discountPercent(a); })
        .slice(0, 8).map(productCard).join("");
    }
    var fresh = $("#fresh-grid");
    if (fresh) fresh.innerHTML = PRODUCTS.slice(4, 12).map(productCard).join("");
  }

  /* ── page: shop ─────────────────────────────────── */
  function initShopFilters() {
    var params = new URLSearchParams(location.search);
    var search = $("#shop-q");
    var category = $("#shop-cat");
    var sort = $("#shop-sort");
    var wishFilter = $("#wish-filter");
    if (!search || !category || !sort || !wishFilter) return;

    category.innerHTML = '<option value="">All categories</option>' + CATEGORIES.map(function (item) {
      return '<option value="' + item.slug + '">' + escapeHtml(item.name) + "</option>";
    }).join("");

    search.value = params.get("q") || "";
    category.value = params.get("cat") || "";
    sort.value = params.get("sort") || "featured";
    wishFilter.setAttribute("aria-pressed", String(params.get("wishlist") === "1"));

    [search, category, sort].forEach(function (input) {
      input.addEventListener("input", renderShop);
      input.addEventListener("change", renderShop);
    });
    wishFilter.addEventListener("click", function () {
      var on = wishFilter.getAttribute("aria-pressed") !== "true";
      wishFilter.setAttribute("aria-pressed", String(on));
      renderShop();
    });

    renderShop();
  }

  function renderShop() {
    var grid = $("#shop-grid");
    if (!grid) return;
    var search = ($("#shop-q") || {}).value || "";
    var category = ($("#shop-cat") || {}).value || "";
    var sort = ($("#shop-sort") || {}).value || "featured";
    var wishOnly = ($("#wish-filter") || { getAttribute: function () { return "false"; } }).getAttribute("aria-pressed") === "true";

    var query = search.trim().toLowerCase();
    var results = PRODUCTS.filter(function (product) {
      var haystack = [product.name, product.brand, product.store, product.category].join(" ").toLowerCase();
      return (!query || haystack.indexOf(query) !== -1) &&
        (!category || product.categorySlug === category) &&
        (!wishOnly || wishlist.has(product.id));
    });

    if (sort === "price-asc") results.sort(function (a, b) { return a.price - b.price; });
    else if (sort === "price-desc") results.sort(function (a, b) { return b.price - a.price; });
    else if (sort === "rating") results.sort(function (a, b) { return b.rating - a.rating; });

    grid.innerHTML = results.map(productCard).join("");
    var empty = $("#shop-empty");
    if (empty) empty.hidden = results.length > 0;
    var count = $("#shop-count");
    if (count) count.textContent = results.length + " product" + (results.length === 1 ? "" : "s") + (wishOnly ? " in your wishlist" : "");

    var params = new URLSearchParams();
    if (search.trim()) params.set("q", search.trim());
    if (category) params.set("cat", category);
    if (sort !== "featured") params.set("sort", sort);
    if (wishOnly) params.set("wishlist", "1");
    var next = "shop.html" + (params.toString() ? "?" + params.toString() : "");
    try { history.replaceState(null, "", next); } catch (error) { /* file:// may block this */ }
  }

  /* ── page: product ──────────────────────────────── */
  function currentProduct() {
    var id = Number(new URLSearchParams(location.search).get("id"));
    return PRODUCTS.find(function (item) { return item.id === id; }) || PRODUCTS[0];
  }

  function renderProduct() {
    var mount = $("#product-detail");
    if (!mount || !PRODUCTS.length) return;
    var product = currentProduct();
    var off = discountPercent(product);
    document.title = product.name + " · DOLLARAMA preview";
    var crumb = $("#crumb-name");
    if (crumb) crumb.textContent = product.name;
    var crumbCat = $("#crumb-cat");
    if (crumbCat) {
      crumbCat.textContent = product.category;
      crumbCat.href = "shop.html?cat=" + product.categorySlug;
    }
    var related = PRODUCTS.filter(function (item) { return item.id !== product.id; })
      .sort(function (a, b) { return (b.categorySlug === product.categorySlug) - (a.categorySlug === product.categorySlug) || b.rating - a.rating; })
      .slice(0, 4);

    mount.innerHTML =
      '<div class="product-layout">' +
        "<div>" +
          '<div class="gallery-main" id="gallery-main" style="--hue:' + product.hue + '"><span class="emoji">' + product.emoji + "</span></div>" +
          '<div class="gallery-thumbs" role="group" aria-label="Artwork views">' +
            [0, 1, 2, 3].map(function (index) {
              return '<button type="button" class="gallery-thumb" data-thumb="' + index + '" aria-pressed="' + (index === 0) + '" style="--hue:' + (product.hue + index * 22) + '" aria-label="View ' + (index + 1) + '">' + product.emoji + "</button>";
            }).join("") +
          "</div>" +
          '<div class="pd-facts" style="margin-top:1.1rem">' +
            '<p class="pd-fact">' + icon("shield", 15) + " Buyer protection on every order</p>" +
            '<p class="pd-fact">' + icon("truck", 15) + " Free standard shipping over $50</p>" +
            '<p class="pd-fact">' + icon("refresh", 15) + " 30-day returns, seller-paid if faulty</p>" +
          "</div>" +
        "</div>" +
        "<div>" +
          '<a class="pd-store" href="shop.html?q=' + encodeURIComponent(product.store) + '">' + icon("store", 14) + " " + escapeHtml(product.store) + "</a>" +
          '<h1 class="pd-title display" id="pd-title">' + escapeHtml(product.name) + "</h1>" +
          '<p class="small muted" style="margin-top:.2rem">by ' + escapeHtml(product.brand) + " · " + escapeHtml(product.category) + "</p>" +
          '<div class="pd-rating"><span class="stars" aria-hidden="true">' + stars(product.rating) + "</span><span>" + product.rating.toFixed(1) + " out of 5 · " + product.reviews + " reviews</span></div>" +
          '<div class="pd-price"><span class="now">' + money(product.price) + "</span>" +
            (product.compareAt ? '<span class="was">' + money(product.compareAt) + "</span>" : "") +
            (off ? '<span class="badge badge-green">Save ' + off + "%</span>" : "") +
          "</div>" +
          '<p class="pd-desc">' + escapeHtml(product.description) + "</p>" +
          '<p class="small" style="margin-top:.5rem"><span class="badge ' + (product.stock > 0 ? "badge-green" : "badge-yellow") + '">' + (product.stock > 0 ? "In stock · " + product.stock + " available" : "Out of stock") + "</span></p>" +
          '<div class="pd-buy">' +
            '<div class="qty" role="group" aria-label="Quantity">' +
              '<button type="button" data-qty="-1" aria-label="Decrease quantity">−</button>' +
              '<output id="pd-qty" aria-live="polite">1</output>' +
              '<button type="button" data-qty="1" aria-label="Increase quantity">+</button>' +
            "</div>" +
            '<button type="button" class="btn btn-dark" id="pd-add">' + icon("bag", 15) + " Add to cart</button>" +
            '<button type="button" class="btn btn-outline" id="pd-wish" aria-pressed="' + wishlist.has(product.id) + '">' + icon("heart", 15) + " " + (wishlist.has(product.id) ? "Saved" : "Save") + "</button>" +
          "</div>" +
          '<div class="details">' +
            "<details open><summary>Product details</summary><div class=\"details-body\">" + escapeHtml(product.description) +
              "<br><br>Brand: " + escapeHtml(product.brand) + " · Category: " + escapeHtml(product.category) + " · Sold by " + escapeHtml(product.store) + ".</div></details>" +
            "<details><summary>Shipping &amp; delivery</summary><div class=\"details-body\">Standard delivery is 3–6 business days and free over $50; otherwise $5.99. Express is 1–3 business days. Each seller ships their own items, so a multi-store order can arrive in separate parcels.</div></details>" +
            "<details><summary>Returns &amp; refunds</summary><div class=\"details-body\">Most items can be returned within 30 days of delivery, unused and in their original packaging. If an item arrives faulty or incorrect, the seller covers return shipping. Refunds go back to the original payment method.</div></details>" +
            "<details><summary>About this preview</summary><div class=\"details-body\">This static page shows the real catalogue data. Cart and wishlist are saved in your browser only. Login, orders and payments need the full app server.</div></details>" +
          "</div>" +
        "</div>" +
      "</div>" +
      '<section class="section"><div class="section-head"><div><h2 class="display">You may also like</h2><p>More from independent DOLLARAMA stores.</p></div><a class="link-arrow" href="shop.html">Browse all ' + icon("arrow", 12) + "</a></div>" +
        '<div class="product-grid">' + related.map(productCard).join("") + "</div></section>";

    var quantity = 1;
    var output = $("#pd-qty");
    $$("[data-qty]", mount).forEach(function (button) {
      button.addEventListener("click", function () {
        quantity = Math.max(1, Math.min(product.stock, quantity + Number(button.dataset.qty)));
        output.textContent = String(quantity);
      });
    });
    $("#pd-add").addEventListener("click", function () { addToCart(product.id, quantity); });
    $("#pd-wish").addEventListener("click", function () { toggleWish(product.id); });
    $$("[data-thumb]", mount).forEach(function (thumb) {
      thumb.addEventListener("click", function () {
        $$("[data-thumb]", mount).forEach(function (other) { other.setAttribute("aria-pressed", "false"); });
        thumb.setAttribute("aria-pressed", "true");
        var main = $("#gallery-main");
        main.style.setProperty("--hue", String(product.hue + Number(thumb.dataset.thumb) * 22));
      });
    });
  }

  /* ── page: cart ────────────────────────────────── */
  function renderCart() {
    var list = $("#cart-items");
    var summary = $("#cart-summary");
    var empty = $("#cart-empty");
    var layout = $("#cart-layout");
    if (!list) return;
    var entries = cartEntries();

    if (!entries.length) {
      if (layout) layout.hidden = true;
      if (empty) empty.hidden = false;
      return;
    }
    if (layout) layout.hidden = false;
    if (empty) empty.hidden = true;

    list.innerHTML = entries.map(function (entry) {
      var product = entry.product;
      return '<article class="cart-item">' +
        '<a class="cart-art" style="--hue:' + product.hue + '" href="product.html?id=' + product.id + '" aria-label="' + escapeHtml(product.name) + '">' + product.emoji + "</a>" +
        '<div><h3><a href="product.html?id=' + product.id + '">' + escapeHtml(product.name) + "</a></h3>" +
          '<p class="meta">' + escapeHtml(product.store) + " · " + money(product.price) + " each</p>" +
          '<div class="row"><div class="qty"><button type="button" data-cart-qty="' + product.id + '" data-delta="-1" aria-label="Decrease quantity">−</button><output>' + entry.quantity + '</output><button type="button" data-cart-qty="' + product.id + '" data-delta="1" aria-label="Increase quantity">+</button></div>' +
            '<button type="button" class="link-danger" data-cart-remove="' + product.id + '">Remove</button></div>' +
        "</div>" +
        '<p class="line-total">' + money(product.price * entry.quantity) + "</p>" +
      "</article>";
    }).join("");

    var subtotal = cartSubtotal();
    var result = couponResult(subtotal);
    var shipping = result.freeShipping || subtotal >= FREE_SHIPPING ? 0 : STANDARD_SHIPPING;
    var total = Math.max(0, subtotal - result.discount + shipping);

    summary.innerHTML =
      "<h2>Order summary</h2>" +
      '<div class="coupon-row">' +
        '<label class="sr-only" for="coupon-input">Coupon code</label>' +
        '<input class="input" id="coupon-input" value="' + escapeHtml(coupon || "") + '" placeholder="Coupon code" autocomplete="off">' +
        '<button type="button" class="btn btn-dark btn-sm" id="coupon-apply">Apply</button>' +
      "</div>" +
      '<p class="coupon-msg ' + (result.discount || result.freeShipping ? "ok" : coupon ? "err" : "") + '">' + escapeHtml(result.message || "Try WELCOME10, SAVE20 or FREESHIP.") + "</p>" +
      '<div style="margin-top:.6rem">' +
        '<div class="summary-row"><span>Subtotal</span><span>' + money(subtotal) + "</span></div>" +
        (result.discount ? '<div class="summary-row" style="color:var(--green)"><span>Coupon ' + result.code + "</span><span>−" + money(result.discount) + "</span></div>" : "") +
        '<div class="summary-row"><span>Standard shipping</span><span>' + (shipping === 0 ? "Free" : money(shipping)) + "</span></div>" +
        '<div class="summary-row total"><span>Estimated total</span><span>' + money(total) + "</span></div>" +
      "</div>" +
      '<button type="button" class="btn btn-primary btn-block" id="checkout-btn" style="margin-top:.8rem">Proceed to checkout</button>' +
      '<p class="checkout-note">' + icon("lock", 11) + " Static preview: no payment is processed here. The full app has demo checkout with card, PayPal or cash on delivery.</p>";

    $$("[data-cart-qty]", list).forEach(function (button) {
      button.addEventListener("click", function () {
        setCartQty(Number(button.dataset.cartQty), (cart[button.dataset.cartQty] || 0) + Number(button.dataset.delta));
      });
    });
    $$("[data-cart-remove]", list).forEach(function (button) {
      button.addEventListener("click", function () { setCartQty(Number(button.dataset.cartRemove), 0); });
    });
    $("#coupon-apply").addEventListener("click", function () {
      var code = $("#coupon-input").value.trim().toUpperCase();
      if (!code) { coupon = null; write(COUPON_KEY, null); renderCart(); return; }
      if (["WELCOME10", "SAVE20", "FREESHIP"].indexOf(code) === -1) {
        toast("That code isn't valid in this preview.");
        return;
      }
      coupon = code;
      write(COUPON_KEY, coupon);
      renderCart();
      toast("Coupon " + code + " saved.");
    });
    $("#checkout-btn").addEventListener("click", function () {
      var dialog = $("#checkout-dialog");
      if (dialog && typeof dialog.showModal === "function") dialog.showModal();
      else toast("Checkout needs the full app server.");
    });
  }

  /* ── boot ──────────────────────────────────────── */
  function init() {
    renderHeader();
    renderFooter();
    document.addEventListener("click", function (event) {
      var add = event.target.closest("[data-add]");
      if (add) { addToCart(Number(add.dataset.add), 1); return; }
      var wish = event.target.closest("[data-wish]");
      if (wish) { toggleWish(Number(wish.dataset.wish)); }
    });

    var page = document.body.dataset.page;
    $$("[data-icon]").forEach(function (node) {
      node.innerHTML = icon(node.dataset.icon, Number(node.dataset.size) || 18);
    });
    if (page === "home") renderHome();
    if (page === "shop") initShopFilters();
    if (page === "product") renderProduct();
    if (page === "cart") renderCart();

    $$("[data-dialog-close]").forEach(function (button) {
      button.addEventListener("click", function () {
        var dialog = button.closest("dialog");
        if (dialog) dialog.close();
      });
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
