/* DOLLARAMA storefront core. State is cached in this browser (localStorage) and synced to Supabase. */
(function () {
  "use strict";

  var SITE = window.SITE || {};
  var PRODUCTS = window.PRODUCTS || [];
  var CATEGORIES = window.CATEGORIES || [];
  var COUPONS = window.COUPONS || [];
  var CART_KEY = "dollarama-preview-cart";
  var WISH_KEY = "dollarama-preview-wishlist";
  var COUPON_KEY = "dollarama-preview-coupon";
  var CURRENCY_KEY = "dollarama-preview-currency";
  var COUNTRY_KEY = "dollarama-preview-country";
  var USER_KEY = "dollarama-preview-user";
  var NOTIF_KEY = "dollarama-preview-notifications";
  var VIEWED_KEY = "dollarama-preview-viewed";
  var RECENT_KEY = "dollarama-preview-searches";
  var NEWSLETTER_KEY = "dollarama-preview-newsletter";
  var REVIEWS_KEY = "dollarama-preview-reviews";

  /* Keys that belong to one signed-in account. The registry of accounts and the
     admin state stay global; everything else is namespaced by email so a
     newly created account starts with no history. */
  var SCOPED_KEYS = [
    CART_KEY, WISH_KEY, COUPON_KEY, CURRENCY_KEY, COUNTRY_KEY, NOTIF_KEY, VIEWED_KEY, RECENT_KEY, REVIEWS_KEY,
    "dollarama-preview-profile", "dollarama-preview-addresses", "dollarama-preview-cards",
    "dollarama-preview-returns", "dollarama-preview-privacy",
    "dollarama-preview-settings", "dollarama-preview-order-status", "dollarama-preview-messages",
    "dollarama-preview-orders", "dollarama-preview-chat", "dollarama-preview-seller-catalog",
    "dollarama-preview-seller-payouts", "dollarama-preview-store-profile",
    "dollarama-preview-seller-coupons", "dollarama-preview-seller-messages",
    "dollarama-preview-crypto-deposits", "dollarama-preview-seller-spending"
  ];

  function accountScope() {
    return user && user.email ? String(user.email).toLowerCase() : "guest";
  }
  function storageKey(key) {
    return SCOPED_KEYS.indexOf(key) === -1 ? key : key + "@@" + accountScope();
  }

  function $(selector, root) { return (root || document).querySelector(selector); }
  function $$(selector, root) { return Array.prototype.slice.call((root || document).querySelectorAll(selector)); }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (char) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
    });
  }

  function read(key, fallback) {
    try {
      var raw = localStorage.getItem(storageKey(key));
      return raw === null ? fallback : JSON.parse(raw);
    } catch (error) { return fallback; }
  }
  var lastStorageWarningAt = 0;
  function warnStorageFull() {
    if (Date.now() - lastStorageWarningAt < 8000) return;
    lastStorageWarningAt = Date.now();
    try { toast("This device's storage is full. Some changes could not be saved — free up space or try again."); } catch (e2) {}
  }
  function reportStorageFailure(key, error) {
    try {
      window.dispatchEvent(new CustomEvent("drm:storage-error", { detail: { key: key, error: error && error.message ? error.message : String(error || "") } }));
    } catch (e) {}
    warnStorageFull();
  }
  try { window.addEventListener("drm:storage-error", function () { warnStorageFull(); }); } catch (eStorageListener) {}
  function write(key, value) {
    var actualKey = storageKey(key);
    var saved = true;
    try { localStorage.setItem(actualKey, JSON.stringify(value)); } catch (error) { saved = false; reportStorageFailure(actualKey, error); }
    try {
      if (window.DRM_BACKEND && window.DRM_BACKEND.queuePush) window.DRM_BACKEND.queuePush(actualKey, value);
    } catch (error) { /* backend sync optional */ }
    return saved;
  }

  /* ── marketplace commission & seller resale settings (global) ── */
  var COMMISSION_KEY = "dollarama-preview-commissions";
  var DEFAULT_COMMISSIONS = { seller: 10, admin: 5, resaleDiscount: 15 };
  function commissionPct(value, fallback, max) {
    if (value === undefined || value === null || value === "") return fallback;
    var number = Number(value);
    if (!isFinite(number)) return fallback;
    return Math.round(Math.max(0, Math.min(max, number)) * 100) / 100;
  }
  function commissionSettings() {
    var stored = read(COMMISSION_KEY, null) || {};
    var seller = commissionPct(stored.seller, DEFAULT_COMMISSIONS.seller, 60);
    var admin = commissionPct(stored.admin, DEFAULT_COMMISSIONS.admin, 60);
    if (seller + admin > 95) { seller = DEFAULT_COMMISSIONS.seller; admin = DEFAULT_COMMISSIONS.admin; }
    return {
      seller: seller,
      admin: admin,
      resaleDiscount: commissionPct(stored.resaleDiscount, DEFAULT_COMMISSIONS.resaleDiscount, 90)
    };
  }
  function saveCommissionSettings(next) {
    var seller = commissionPct(next && next.seller, DEFAULT_COMMISSIONS.seller, 60);
    var admin = commissionPct(next && next.admin, DEFAULT_COMMISSIONS.admin, 60);
    if (seller + admin > 95) return null;
    var settings = {
      seller: seller,
      admin: admin,
      resaleDiscount: commissionPct(next && next.resaleDiscount, DEFAULT_COMMISSIONS.resaleDiscount, 90)
    };
    write(COMMISSION_KEY, settings);
    return settings;
  }

  /* ── order economics shared by wallet, seller and admin dashboards ── */
  function orderProduct(id) {
    var pid = Number(id);
    if (!isFinite(pid)) return null;
    for (var i = 0; i < PRODUCTS.length; i++) {
      if (Number(PRODUCTS[i].id) === pid) return PRODUCTS[i];
    }
    return null;
  }
  function orderItemPriceCents(item) {
    if (!item) return 0;
    var raw = item.price;
    if (raw !== undefined && raw !== null && raw !== "") {
      var price = Number(raw);
      if (isFinite(price) && price > 0) return price;
    }
    var product = orderProduct(item.productId !== undefined && item.productId !== null && item.productId !== "" ? item.productId : item.id);
    return product ? Number(product.price || 0) : 0;
  }
  /* Weighted-average cost (cents per unit) the seller actually paid in Buy
     products. Spending rows are the same rows walletSummary subtracts, so order
     profit uses the real purchase cost instead of assuming the current resale
     discount applied to every historical order. */
  function sellerPurchaseCostIndex(email) {
    var key = String(email || "").trim().toLowerCase();
    var index = {};
    if (!key) return index;
    var rows = read("dollarama-preview-seller-spending@@" + key, []);
    (Array.isArray(rows) ? rows : []).forEach(function (row) {
      if (!row) return;
      var pidRaw = row.productId !== undefined && row.productId !== null && row.productId !== "" ? row.productId : row.product_id;
      var pid = Number(pidRaw);
      if (!isFinite(pid)) return;
      var qty = Math.max(1, Number(row.qty) || 1);
      var cash = Number(row.cost);
      if (!isFinite(cash) || cash <= 0) return;
      var entry = index[pid] || { units: 0, cash: 0 };
      entry.units += qty;
      entry.cash += cash;
      index[pid] = entry;
    });
    return index;
  }
  function sellerUnitCostCents(email, item, costIndex, resaleRate) {
    var pidRaw = item && (item.productId !== undefined && item.productId !== null && item.productId !== "" ? item.productId : item.id);
    var pid = Number(pidRaw);
    if (isFinite(pid) && costIndex) {
      var purchased = costIndex[pid];
      if (purchased && purchased.units > 0) return Math.max(0, Math.round(purchased.cash / purchased.units));
    }
    var product = orderProduct(pidRaw);
    if (product) {
      var rate = isFinite(Number(resaleRate)) ? Number(resaleRate) : 0.8;
      return Math.max(0, Math.round(Number(product.price || 0) * rate));
    }
    var itemCost = Number(item && item.cost);
    return isFinite(itemCost) && itemCost > 0 ? Math.round(itemCost) : 0;
  }

  /* Everything a seller earns/costs from one order (cents):
     - only the seller's own lines count (assigned order → all lines, otherwise
       only lines tagged with their sellerEmail);
     - the seller's share of any order-level coupon discount is deducted, while
       shipping and tax are never treated as seller revenue;
     - resale cost uses the seller's actual Buy-products purchase price, with
       the current resale price as fallback for older/missing purchase rows;
     - profit = net revenue after company commission − resale cost. */
  function orderSellerBreakdown(order, email, options) {
    var key = String(email || "").trim().toLowerCase();
    var result = {
      email: key, assigned: false, matched: false, items: [], subtotal: 0, discount: 0,
      gross: 0, net: 0, cost: 0, profit: 0, shipping: 0, tax: 0, total: 0
    };
    if (!order || !key) return result;
    var commission = commissionSettings();
    var netRate = Math.max(0, (100 - (Number(commission.admin) || 0)) / 100);
    var resaleRate = Math.max(0, (100 - (Number(commission.resaleDiscount) || 0)) / 100);
    var assignedEmail = String(order.sellerEmail || order.seller_email || "").trim().toLowerCase();
    result.assigned = assignedEmail === key;
    if (assignedEmail && !result.assigned) return result; // belongs to another seller
    var items = Array.isArray(order.items) ? order.items : [];
    var matching = result.assigned ? items.slice() : items.filter(function (item) {
      return String((item && (item.sellerEmail || item.seller_email)) || "").trim().toLowerCase() === key;
    });
    if (!matching.length) return result;
    result.matched = true;
    result.items = matching;
    var orderSubtotal = items.reduce(function (sum, item) {
      return sum + orderItemPriceCents(item) * (Number(item && item.qty) || 0);
    }, 0);
    var sellerSubtotal = matching.reduce(function (sum, item) {
      return sum + orderItemPriceCents(item) * (Number(item && item.qty) || 0);
    }, 0);
    if (!orderSubtotal) {
      var explicitSubtotal = Number(order.subtotal);
      if (isFinite(explicitSubtotal) && explicitSubtotal > 0) orderSubtotal = explicitSubtotal;
    }
    if (!sellerSubtotal && result.assigned) {
      // Legacy rows that only stored the order total: reconstruct the item
      // subtotal from total minus shipping/tax plus discount so shipping and
      // tax are never credited to the seller.
      var orderTotalNum = Number(order.total);
      if (isFinite(orderTotalNum) && orderTotalNum > 0) {
        var shipRaw = Number(order.shipping);
        var taxRaw = Number(order.tax);
        var discRaw = Number(order.discount);
        sellerSubtotal = Math.max(0, orderTotalNum
          - (isFinite(shipRaw) ? shipRaw : 0)
          - (isFinite(taxRaw) ? taxRaw : 0)
          + (isFinite(discRaw) && discRaw > 0 ? discRaw : 0));
        if (!orderSubtotal) orderSubtotal = sellerSubtotal;
      }
    }
    var discountRaw = Number(order.discount);
    var discount = isFinite(discountRaw) && discountRaw > 0 ? discountRaw : 0;
    var discountShare = 0;
    if (discount > 0 && sellerSubtotal > 0) {
      if (result.assigned || !orderSubtotal || matching.length === items.length) {
        discountShare = Math.min(sellerSubtotal, discount);
      } else {
        discountShare = Math.min(sellerSubtotal, Math.round(discount * sellerSubtotal / orderSubtotal));
      }
    }
    var gross = Math.max(0, sellerSubtotal - discountShare);
    var costIndex = options && options.costIndex ? options.costIndex : sellerPurchaseCostIndex(key);
    var cost = matching.reduce(function (sum, item) {
      var qty = Number(item && item.qty) || 0;
      var unitCost = sellerUnitCostCents(key, item, costIndex, resaleRate);
      return sum + unitCost * qty;
    }, 0);
    var net = Math.round(gross * netRate);
    var share = (orderSubtotal > 0 && matching.length !== items.length) ? Math.min(1, sellerSubtotal / orderSubtotal) : 1;
    var shippingRaw = Number(order.shipping);
    var taxRaw2 = Number(order.tax);
    var shipping = isFinite(shippingRaw) && shippingRaw > 0 ? shippingRaw : 0;
    var tax = isFinite(taxRaw2) && taxRaw2 > 0 ? taxRaw2 : 0;
    result.subtotal = sellerSubtotal;
    result.discount = discountShare;
    result.gross = gross;
    result.net = net;
    result.cost = cost;
    result.profit = net - cost;
    result.shipping = Math.round(shipping * share);
    result.tax = Math.round(tax * share);
    result.total = result.gross + result.shipping + result.tax;
    return result;
  }

  /* Single source of truth for an account's wallet amount (cents).
     Used by the seller dashboard (overview / funds / withdraw) and by the
     admin Users & customers table so all three always show the same number.
     Wallet = approved deposits + delivered sales (net of company commission)
     + balance adjustments - reserved/paid withdrawals - inventory purchases.
     The account balance never goes below $0.00: a debit larger than the
     balance is capped at $0.00 so the wallet is never displayed negative.
     For each delivered order the wallet credit is the seller's net sale
     amount, which equals the invested stock cost plus the order's profit. */
  function walletSummary(email) {
    var key = String(email || "").trim().toLowerCase();
    var commission = commissionSettings();
    var sellerRate = Math.max(0, (Number(commission.seller) || 0) / 100);
    var result = {
      email: key, deposits: 0, adjustments: 0, deliveredGross: 0, deliveredNet: 0,
      deliveredCost: 0, deliveredProfit: 0,
      commissionEarned: 0, reserved: 0, withdrawn: 0, spent: 0, wallet: 0, raw: 0
    };
    if (!key) return result;
    var orders = read("dollarama-preview-all-orders", []);
    var statusOverrides = read("dollarama-preview-order-status-global", {});
    var spending = read("dollarama-preview-seller-spending@@" + key, []);
    var deposits = read("dollarama-preview-deposit-requests", []);
    var adjustments = read("dollarama-preview-balance-adjustments", []);
    var payoutsAll = read("dollarama-preview-all-payouts", []);
    var payoutsScoped = read("dollarama-preview-seller-payouts@@" + key, []);
    var costIndex = sellerPurchaseCostIndex(key);
    function stampOf(value, fallback) {
      var time = Date.parse(String(value || ""));
      if (isFinite(time)) return time;
      time = Number(fallback);
      return isFinite(time) ? time : 0;
    }
    var events = [];
    (Array.isArray(orders) ? orders : []).forEach(function (order) {
      if (!order) return;
      // Only credit orders that explicitly belong to this seller: either the
      // whole order is addressed to them, or individual lines carry their
      // sellerEmail (mixed-store carts). Untagged marketplace orders must never
      // be attributed to a seller just because they listed the same catalog
      // product — that made brand-new sellers appear to have phantom earnings.
      var b = orderSellerBreakdown(order, key, { costIndex: costIndex });
      if (!b.matched) return;
      // The shared global order-status map is authoritative: admin delivery
      // updates it immediately, even when another device still has an older
      // copy of the order row cached locally.
      var overrideStatus = statusOverrides && order.number != null ? statusOverrides[order.number] : "";
      var status = String(overrideStatus || order.status || order.adminStatus || "").toLowerCase();
      if (status !== "delivered") return;
      if (b.gross <= 0) return;
      result.deliveredGross += b.gross;
      result.deliveredNet += b.net;
      result.deliveredCost += b.cost;
      // Crediting the seller's net sale returns the invested stock cost
      // (b.cost) plus the order profit (b.profit); b.net === b.cost + b.profit.
      events.push({ at: stampOf(order.date, order.id), id: String(order.number || order.id || ""), delta: b.profit + b.cost });
    });
    result.deliveredProfit = result.deliveredNet - result.deliveredCost;
    result.commissionEarned = Math.round(result.deliveredGross * sellerRate);
    (Array.isArray(deposits) ? deposits : []).forEach(function (item) {
      if (!item || String(item.email || "").trim().toLowerCase() !== key) return;
      if (String(item.status || "").toLowerCase() !== "approved") return;
      var amount = Number(item.amount) || 0;
      if (!amount) return;
      result.deposits += amount;
      events.push({ at: stampOf(item.reviewedAt || item.date, item.id), id: String(item.id || ""), delta: amount });
    });
    (Array.isArray(adjustments) ? adjustments : []).forEach(function (item) {
      if (!item || String(item.email || "").trim().toLowerCase() !== key) return;
      var amount = Number(item.amount) || 0;
      if (!amount) return;
      result.adjustments += amount;
      events.push({ at: stampOf(item.date, item.id), id: String(item.id || ""), delta: amount });
    });
    (Array.isArray(spending) ? spending : []).forEach(function (item) {
      if (!item) return;
      var cost = Number(item.cost) || 0;
      if (!cost) return;
      result.spent += cost;
      events.push({ at: stampOf(item.date, item.id), id: String(item.id || ""), delta: -cost });
    });
    var payoutMap = {};
    (Array.isArray(payoutsScoped) ? payoutsScoped : []).forEach(function (item) {
      if (!item) return;
      var sid = String(item.id != null ? item.id : "");
      if (sid) payoutMap[sid] = item;
    });
    (Array.isArray(payoutsAll) ? payoutsAll : []).forEach(function (item) {
      if (!item || String(item.email || "").trim().toLowerCase() !== key) return;
      var pid = String(item.id != null ? item.id : "");
      if (!pid) return;
      // The shared payout list is authoritative for status changes (admin
      // mark paid / rejected); the seller-scoped copy can be stale.
      payoutMap[pid] = item;
    });
    var activePayoutStatuses = { requested: true, processing: true, approved: true, paid: true };
    Object.keys(payoutMap).forEach(function (pid) {
      var item = payoutMap[pid];
      var status = String(item.status || "").toLowerCase();
      if (!activePayoutStatuses[status]) return;
      var amount = Number(item.amount) || 0;
      if (!amount) return;
      result.reserved += amount;
      if (status === "paid") result.withdrawn += amount;
      events.push({ at: stampOf(item.date || item.updatedAt, item.id), id: String(item.id || ""), delta: -amount });
    });
    events.sort(function (a, b) {
      if (a.at !== b.at) return a.at - b.at;
      return String(a.id).localeCompare(String(b.id));
    });
    var raw = 0;
    var balance = 0;
    events.forEach(function (ev) {
      raw += ev.delta;
      balance = Math.max(0, balance + ev.delta);
    });
    result.wallet = Math.max(0, balance);
    result.raw = raw;
    return result;
  }
  function isNewAccount() {
    if (!user || !user.email) return false;
    var email = String(user.email).toLowerCase();
    return read("dollarama-preview-registered-users", []).some(function (account) {
      return String(account.email).toLowerCase() === email;
    });
  }
  function sellerApplicationFor(email) {
    var key = String(email || "").toLowerCase().trim();
    if (!key) return null;
    function matches(app) {
      return !!(app && typeof app === "object" && String(app.email || "").toLowerCase().trim() === key);
    }
    // Approvals are written to the per-email mirror. The plain key is a single
    // shared "current" document and can belong to a different applicant.
    var scoped = read("dollarama-preview-seller-application@@" + key, null);
    if (matches(scoped)) return scoped;
    var application = read("dollarama-preview-seller-application", null);
    if (matches(application)) return application;
    var legacy = read("dollarama-preview-seller-applications", []);
    if (Array.isArray(legacy)) {
      var found = legacy.find(function (app) { return matches(app); });
      if (found) return found;
    }
    return null;
  }
  function roleForEmail(email) {
    var key = String(email || "").toLowerCase().trim();
    if (!key) return "guest";
    var override = read("dollarama-preview-role-overrides", {})[key];
    if (override) return override;
    if (key === String((SITE.ownerEmail || "")).toLowerCase()) return "admin";
    var account = read("dollarama-preview-registered-users", []).find(function (entry) {
      return String(entry.email || "").toLowerCase().trim() === key;
    });
    var application = sellerApplicationFor(key);
    if (application && String(application.status || "").toLowerCase() === "approved") return "seller";
    if (account && String(account.sellerApplicationStatus || "").toLowerCase() === "approved") return "seller";
    return account && account.role ? account.role : "customer";
  }
  function currentRole() { return user && user.email ? roleForEmail(user.email) : "guest"; }

  /* ── currency / country ───────────────────────────── */
  function currentCurrency() { return read(CURRENCY_KEY, "USD"); }
  function currentCountry() { return read(COUNTRY_KEY, "US"); }
  function countryConfig() {
    var countries = SITE.countries || {};
    return countries[currentCountry()] || { label: "United States", shipping: 599, tax: 0.075 };
  }
  function money(cents) {
    var code = currentCurrency();
    var config = (SITE.currencies || {})[code];
    var rate = config ? config.rate : 1;
    try {
      return new Intl.NumberFormat("en-US", { style: "currency", currency: code }).format((cents / 100) * rate);
    } catch (error) {
      return "$" + (cents / 100).toFixed(2);
    }
  }
  function shippingCost(subtotal, method) {
    if (method === "express") return Number(SITE.expressShipping || 1499);
    if (subtotal >= Number(SITE.freeShipping || 5000)) return 0;
    return countryConfig().shipping;
  }

  /* ── cart (keyed by product id + variant) ──────────── */
  function normalizeCart(raw) {
    var next = {};
    Object.keys(raw || {}).forEach(function (key) {
      var value = raw[key];
      if (typeof value === "number") next[key] = { qty: value, variant: null };
      else if (value && typeof value.qty === "number") next[key] = { qty: value.qty, variant: value.variant || null };
    });
    return next;
  }
  var user = read(USER_KEY, null);
  var cart = normalizeCart(read(CART_KEY, {}));
  var wishlist = new Set(read(WISH_KEY, []));
  var coupon = read(COUPON_KEY, null);
  var notifications = read(NOTIF_KEY, []);

  function reloadScopedState() {
    cart = normalizeCart(read(CART_KEY, {}));
    wishlist = new Set(read(WISH_KEY, []));
    coupon = read(COUPON_KEY, null);
    notifications = read(NOTIF_KEY, []);
  }

  /* Cart keys are "<productId>" or "<productId>|variant". Seller storefront
     listings add "@@<seller email>" before the optional variant so the same
     static product bought from different sellers keeps its own price/stock. */
  function productIdFromKey(key) { return Number(String(key).split("|")[0].split("@@")[0]); }
  function sellerEmailFromKey(key) {
    var base = String(key).split("|")[0];
    var at = base.indexOf("@@");
    return at === -1 ? "" : base.slice(at + 2).trim().toLowerCase();
  }
  function cartKeyFor(id, variant, sellerEmail) {
    var base = sellerEmail ? id + "@@" + String(sellerEmail).trim().toLowerCase() : String(id);
    return variant ? base + "|" + variant : base;
  }
  function productForKey(key) {
    var id = productIdFromKey(key);
    var seller = sellerEmailFromKey(key);
    if (seller) {
      var listing = findSellerListing(id, seller);
      if (listing) return listing;
    }
    return PRODUCTS.find(function (item) { return item.id === id; }) || null;
  }
  function cartQtyCap(product) {
    if (!product) return 0;
    var stock = Number(product.stock) || 0;
    if (product._sellerListing && stock <= 0) return 99; // On demand: seller sources after the order.
    return Math.max(0, Math.floor(stock));
  }
  function cartCount() {
    return Object.keys(cart).reduce(function (sum, key) { return sum + (cart[key].qty || 0); }, 0);
  }
  function cartEntries() {
    return Object.keys(cart).map(function (key) {
      var product = productForKey(key);
      if (!product) return null;
      return { key: key, product: product, qty: cart[key].qty, variant: cart[key].variant };
    }).filter(Boolean);
  }
  function cartSubtotal() {
    return cartEntries().reduce(function (sum, entry) { return sum + entry.product.price * entry.qty; }, 0);
  }
  function saveCart() { write(CART_KEY, cart); }

  function addToCart(id, quantity, variant, sellerEmail) {
    var seller = String(sellerEmail || "").trim().toLowerCase();
    var product = seller ? findSellerListing(Number(id), seller) : null;
    if (!product && !seller) product = PRODUCTS.find(function (item) { return item.id === Number(id); });
    if (!product) return;
    var cap = cartQtyCap(product);
    if (cap <= 0) { toast(product.name + " is out of stock."); return; }
    var key = cartKeyFor(product.id, variant, product._sellerListing ? seller : "");
    var entry = cart[key] || { qty: 0, variant: variant || null };
    entry.qty = Math.min(cap, entry.qty + (quantity || 1));
    entry.variant = variant || entry.variant || null;
    cart[key] = entry;
    saveCart();
    updateBadges();
    toast(product.name + " added to cart.");
    if (document.body.dataset.page === "cart") renderCart();
  }

  function setCartQty(key, quantity) {
    var product = productForKey(key);
    if (!product) { delete cart[key]; saveCart(); updateBadges(); return; }
    var cap = cartQtyCap(product);
    if (quantity <= 0 || cap <= 0) delete cart[key];
    else cart[key].qty = Math.min(cap, quantity);
    saveCart();
    updateBadges();
    if (document.body.dataset.page === "cart") renderCart();
  }

  function couponResult(subtotal) {
    if (!coupon) return { code: null, discount: 0, freeShipping: false, message: "" };
    var found = COUPONS.find(function (item) { return item.code === coupon; });
    if (!found) return { code: coupon, discount: 0, freeShipping: false, message: "That coupon is no longer available." };
    if (found.expires && new Date(found.expires + "T23:59:59") < new Date()) {
      return { code: coupon, discount: 0, freeShipping: false, message: "That coupon has expired." };
    }
    if (found.categories && found.categories.length) {
      var eligible = cartEntries().reduce(function (sum, entry) {
        return found.categories.indexOf(entry.product.categorySlug) !== -1 ? sum + entry.product.price * entry.qty : sum;
      }, 0);
      if (!eligible) {
        return { code: coupon, discount: 0, freeShipping: false, message: coupon + " only applies to " + found.categories.join(" / ") + " items." };
      }
      subtotal = eligible;
    }
    if (subtotal < found.min) {
      return { code: coupon, discount: 0, freeShipping: false, message: "Add " + money(found.min - subtotal) + " more to use " + coupon + "." };
    }
    if (found.type === "free_shipping") {
      return { code: coupon, discount: 0, freeShipping: true, message: coupon + " applied: free standard shipping." };
    }
    var discount = found.type === "percent" ? Math.round(subtotal * (found.value / 100)) : Math.min(found.value, subtotal);
    return { code: coupon, discount: discount, freeShipping: false, message: coupon + " applied: " + (found.type === "percent" ? found.value + "% off" : money(found.value) + " off") + "." };
  }

  /* ── wishlist ─────────────────────────────────────── */
  function saveWishlist() {
    write(WISH_KEY, Array.from(wishlist));
    updateBadges();
    $$("[data-wish]").forEach(function (button) {
      button.setAttribute("aria-pressed", String(wishlist.has(Number(button.dataset.wish))));
    });
  }
  function toggleWish(id) {
    var product = PRODUCTS.find(function (item) { return item.id === id; });
    if (wishlist.has(id)) { wishlist.delete(id); toast((product ? product.name : "Item") + " removed from wishlist."); }
    else { wishlist.add(id); toast((product ? product.name : "Item") + " saved to wishlist."); }
    saveWishlist();
    if (document.body.dataset.page === "shop" && new URLSearchParams(location.search).get("wishlist") === "1") renderShop(true);
    if (document.body.dataset.page === "product") renderProduct();
    if (document.body.dataset.page === "wishlist") renderWishlist();
  }

  /* ── icons ───────────────────────────────────────── */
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
      "arrow-left": '<path d="M20 12H5"/><path d="m11 18-6-6 6-6"/>',
      check: '<path d="m5 12 4 4L19 6"/>',
      "check-circle": '<circle cx="12" cy="12" r="9"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
      sparkles: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3Z"/><path d="M19 14l.9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9L19 14Z"/>',
      lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
      mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
      clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
      store: '<path d="M4 10v10h16V10"/><path d="M3 10l2-6h14l2 6"/><path d="M3 10a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0"/>',
      user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/>',
      users: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20c0-3.8 3.1-6 7-6s7 2.2 7 6"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7"/><path d="M18 14c2.4.5 4 2.5 4 5"/>',
      bell: '<path d="M18 8a6 6 0 1 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9Z"/><path d="M10 21h4"/>',
      "chevron-down": '<path d="m6 9 6 6 6-6"/>',
      "chevron-right": '<path d="m9 6 6 6-6 6"/>',
      "chevron-left": '<path d="m15 6-6 6 6 6"/>',
      eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
      plus: '<path d="M12 5v14M5 12h14"/>',
      minus: '<path d="M5 12h14"/>',
      close: '<path d="M6 6l12 12M18 6 6 18"/>',
      trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M6 6l1 15h10l1-15"/><path d="M10 11v6M14 11v6"/>',
      edit: '<path d="M4 20h4L20 8l-4-4L4 16v4Z"/><path d="m14 6 4 4"/>',
      logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
      send: '<path d="m22 2-7 20-4-9-9-4 20-7Z"/><path d="M22 2 11 13"/>',
      paperclip: '<path d="m21.44 11.05-9.19 9.19a6 6 0 1 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 1 1-2.83-2.83l8.49-8.48"/>',
      star: '<path d="m12 3 2.7 5.8 6.3.8-4.6 4.4 1.2 6.2-5.6-3.1-5.6 3.1 1.2-6.2L3 9.6l6.3-.8L12 3Z"/>',
      wallet: '<path d="M3 6h16a2 2 0 0 1 2 2v11H5a2 2 0 0 1-2-2V6Z"/><path d="M3 6V5a2 2 0 0 1 2-2h12"/><path d="M16 12h5v4h-5a2 2 0 0 1 0-4Z"/>',
      chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
      package: '<path d="M21 8 12 3 3 8v8l9 5 9-5V8Z"/><path d="m3 8 9 5 9-5"/><path d="M12 13v8"/>',
      settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',
      help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 0 1 4.8 1c0 1.7-2.3 2-2.3 3.5"/><path d="M12 17h.01"/>',
      file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/><path d="M9 13h6M9 17h6"/>',
      megaphone: '<path d="m3 11 18-6v14L3 13v-2Z"/><path d="M7 13v5a2 2 0 0 0 4 0v-4"/>',
      tag: '<path d="M20.6 13.4 12 22l-9-9V3h10l7.6 7.6a2 2 0 0 1 0 2.8Z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
      filter: '<path d="M3 5h18l-7 8v6l-4 2v-8L3 5Z"/>',
      list: '<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3 6h.01M3 12h.01M3 18h.01"/>',
      "map-pin": '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
      card: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>',
      gift: '<rect x="3" y="8" width="18" height="13" rx="2"/><path d="M12 8v13M3 12h18"/><path d="M12 8c-4 0-5-1.5-5-3a2.5 2.5 0 0 1 5 0c0-1.5 1-3 2.5-3A2.5 2.5 0 0 1 17 5c0 1.5-1 3-5 3Z"/>',
      home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1V10Z"/>',
      external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/>',
      share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
      phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.5 2.1L8 10a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.9.6 2.9.7a2 2 0 0 1 1.7 2Z"/>',
      info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
      box: '<path d="M21 8 12 3 3 8v8l9 5 9-5V8Z"/><path d="m3 8 9 5 9-5"/><path d="M12 13v8"/>',
      layers: '<path d="m12 2 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5"/><path d="m3 17 9 5 9-5"/>',
      alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/>',
      grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
      message: '<path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10Z"/>',
      ban: '<circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/>'
    };
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (paths[name] || "") + "</svg>";
  }

  /* ── shared product helpers ─────────────────────── */
    function productImage(product, index) {
    var photos = window.PRODUCT_PHOTOS || {};
    var idx = index || 1;
    if ((!index || idx === 1) && product && photos[product.id]) return photos[product.id];
    var art = window.PRODUCT_ART || {};
    var key = (product && product.id ? product.id : 0) + "-" + idx;
    if (art[key]) return art[key];
    // fallback: generate branded SVG so every product always has a visible image/logo
    var name = (product && (product.name || product.brand)) || "Product";
    var brand = (product && product.brand) || "DOLLARAMA";
    var emoji = (product && product.emoji) || "🛍️";
    var hue = Number(product && product.hue);
    if (!isFinite(hue)) hue = 120;
    var bg1 = "hsl(" + hue + " 55% 96%)";
    var bg2 = "hsl(" + ((hue + 35) % 360) + " 45% 88%)";
    var accent = "hsl(" + hue + " 45% 42%)";
    var safeName = String(name).slice(0, 28).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
    var safeBrand = String(brand).slice(0, 24).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
    var safeEmoji = String(emoji).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600" role="img" aria-label="' + safeName + '">'
      + '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + bg1 + '"/><stop offset="1" stop-color="' + bg2 + '"/></linearGradient></defs>'
      + '<rect width="600" height="600" fill="url(#g)"/>'
      + '<circle cx="300" cy="270" r="150" fill="rgba(255,255,255,.72)"/>'
      + '<circle cx="470" cy="130" r="70" fill="rgba(0,125,71,.08)"/>'
      + '<circle cx="120" cy="500" r="90" fill="rgba(0,125,71,.06)"/>'
      + '<text x="300" y="315" text-anchor="middle" font-size="170" font-family="Segoe UI Emoji, Apple Color Emoji, Noto Color Emoji, sans-serif">' + safeEmoji + '</text>'
      + '<text x="300" y="500" text-anchor="middle" font-size="28" font-weight="700" fill="#1f2937" font-family="Arial, Helvetica, sans-serif">' + safeName + '</text>'
      + '<text x="300" y="545" text-anchor="middle" font-size="20" fill="' + accent + '" font-family="Arial, Helvetica, sans-serif">' + safeBrand + '</text>'
      + '</svg>';
    return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
  }
function stars(rating) {
    var full = Math.round(rating);
    return "★★★★★".slice(0, full) + "☆☆☆☆☆".slice(0, 5 - full);
  }
  function discountPercent(product) {
    if (!product.compareAt || product.compareAt <= product.price) return 0;
    return Math.round((1 - product.price / product.compareAt) * 100);
  }
  function localReviewsFor(productId) {
    return read(REVIEWS_KEY, []).filter(function (review) { return review.productId === productId; });
  }
  function ratingSummary(product) {
    var baseCount = Number(product.reviews) || 0;
    var baseRating = Number(product.rating) || 0;
    var local = localReviewsFor(product.id);
    var total = baseRating * baseCount;
    local.forEach(function (review) { total += Number(review.rating) || 0; });
    var count = baseCount + local.length;
    return { rating: count ? total / count : baseRating, count: count };
  }
  function reviewCountLabel(count) {
    return count + " review" + (count === 1 ? "" : "s");
  }
  function productCard(product) {
    var off = discountPercent(product);
    var summary = ratingSummary(product);
    var href = productHref(product);
    var onDemand = !!(product._sellerListing && !(Number(product.stock) > 0));
    return '<article class="product-card reveal">' +
      '<div class="product-art" style="--hue:' + product.hue + '">' +
        '<a class="art-link" href="' + href + '" aria-label="View ' + escapeHtml(product.name) + '">' +
          '<img src="' + productImage(product, 1) + '" alt="" loading="lazy" width="600" height="600">' +
        "</a>" +
        (off ? '<span class="badge badge-dark deal-badge">-' + off + "%</span>" : "") +
        '<button class="wish-btn" type="button" data-wish="' + product.id + '" aria-pressed="' + wishlist.has(product.id) + '" aria-label="Save ' + escapeHtml(product.name) + ' to wishlist">' + icon("heart", 14) + "</button>" +
        '<button class="quick-btn" type="button" data-quick="' + product.id + '"' + (product._sellerListing && product.sellerEmail ? ' data-quick-seller="' + escapeHtml(product.sellerEmail) + '"' : "") + ' aria-label="Quick view ' + escapeHtml(product.name) + '">' + icon("eye", 14) + "</button>" +
      "</div>" +
      '<div class="product-body">' +
        '<p class="product-store">' + escapeHtml(product.store) + "</p>" +
        '<a class="product-name" href="' + href + '">' + escapeHtml(product.name) + "</a>" +
        '<div class="rating"><span class="stars" aria-hidden="true">' + stars(summary.rating) + "</span><span>" + summary.rating.toFixed(1) + " (" + summary.count + ")</span></div>" +
        '<div class="price-row"><span class="price">' + money(product.price) + "</span>" +
          (product.compareAt ? '<span class="was">' + money(product.compareAt) + "</span>" : "") +
          (onDemand ? '<span class="badge badge-yellow" style="margin-left:auto">On demand</span>' : "") +
        "</div>" +
        '<button type="button" class="btn btn-outline btn-sm add-btn" data-add="' + product.id + '"' + (product._sellerListing && product.sellerEmail ? ' data-add-seller="' + escapeHtml(product.sellerEmail) + '"' : "") + '>Add to cart</button>' +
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
    toastTimer = setTimeout(function () { node.classList.remove("show"); }, 2600);
  }

  function revealAll(root) {
    var nodes = $$(".reveal", root || document);
    var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!("IntersectionObserver" in window) || reduce) {
      nodes.forEach(function (node) { node.classList.add("in"); });
      return;
    }
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) { entry.target.classList.add("in"); observer.unobserve(entry.target); }
      });
    }, { threshold: 0.06 });
    nodes.forEach(function (node) { observer.observe(node); });
  }

  /* ── accounts & passwords ─────────────────────────
     Accounts live in the shared "dollarama-preview-registered-users" registry
     (synced to the app_users table). Passwords are never stored in plain text:
     each account keeps a salted PBKDF2-SHA256 hash (falling back to an
     iterated hash only when Web Crypto is unavailable). */
  var REGISTRY_KEY = "dollarama-preview-registered-users";
  var PASSWORD_SCHEME = "pbkdf2-sha256";
  var PASSWORD_ITERATIONS = 120000;
  var FALLBACK_ITERATIONS = 2000;

  function bytesToHex(bytes) {
    var out = "";
    for (var i = 0; i < bytes.length; i++) out += ("0" + bytes[i].toString(16)).slice(-2);
    return out;
  }
  function randomHex(length) {
    var bytes = new Uint8Array(Math.ceil(length / 2));
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
    else for (var i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    return bytesToHex(bytes).slice(0, length);
  }
  function fallbackDigest(text) {
    var h1 = 0xdeadbeef ^ text.length, h2 = 0x41c6ce57 ^ text.length;
    for (var i = 0; i < text.length; i++) {
      var ch = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return ("00000000" + (h2 >>> 0).toString(16)).slice(-8) + ("00000000" + (h1 >>> 0).toString(16)).slice(-8);
  }
  function webCryptoAvailable() {
    return !!(window.crypto && window.crypto.subtle && window.TextEncoder && window.isSecureContext !== false);
  }
  async function derivePasswordDigest(password, salt, iterations) {
    if (webCryptoAvailable()) {
      try {
        var enc = new TextEncoder();
        var material = await window.crypto.subtle.importKey("raw", enc.encode(String(password)), { name: "PBKDF2" }, false, ["deriveBits"]);
        var bits = await window.crypto.subtle.deriveBits({ name: "PBKDF2", salt: enc.encode(salt), iterations: iterations, hash: "SHA-256" }, material, 256);
        return bytesToHex(new Uint8Array(bits));
      } catch (error) { /* fall back to the JS digest below */ }
    }
    var acc = salt + ":" + String(password);
    for (var i = 0; i < FALLBACK_ITERATIONS; i++) acc = fallbackDigest(acc + ":" + i + ":" + salt);
    return "fb" + acc;
  }
  async function hashPassword(password) {
    var salt = randomHex(32);
    if (webCryptoAvailable()) {
      try {
        var enc = new TextEncoder();
        var material = await window.crypto.subtle.importKey("raw", enc.encode(String(password)), { name: "PBKDF2" }, false, ["deriveBits"]);
        var bits = await window.crypto.subtle.deriveBits({ name: "PBKDF2", salt: enc.encode(salt), iterations: PASSWORD_ITERATIONS, hash: "SHA-256" }, material, 256);
        return PASSWORD_SCHEME + "$" + PASSWORD_ITERATIONS + "$" + salt + "$" + bytesToHex(new Uint8Array(bits));
      } catch (error) { /* fall through */ }
    }
    return "fallback$" + FALLBACK_ITERATIONS + "$" + salt + "$" + (await derivePasswordDigest(password, salt, 0));
  }
  async function verifyPasswordHash(password, stored) {
    var parts = String(stored || "").split("$");
    if (parts.length !== 4) return false;
    var scheme = parts[0], iterations = Number(parts[1]) || 0, salt = parts[2], expected = parts[3];
    if (scheme !== PASSWORD_SCHEME && scheme !== "fallback") return false;
    if (!salt || !expected) return false;
    var actual = await derivePasswordDigest(password, salt, scheme === "fallback" ? FALLBACK_ITERATIONS : iterations);
    if (actual.length !== expected.length) return false;
    var diff = 0;
    for (var i = 0; i < actual.length; i++) diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
    return diff === 0;
  }
  function passwordPolicyProblem(password, email) {
    var value = String(password || "");
    if (value.length < 8 || !/[A-Za-z]/.test(value) || !/\d/.test(value)) return "Use at least 8 characters with a letter and a number.";
    if (email && value.toLowerCase() === String(email).trim().toLowerCase()) return "Your password can't be your email address.";
    return "";
  }
  function accountFor(email) {
    var key = String(email || "").trim().toLowerCase();
    if (!key) return null;
    var registry = read(REGISTRY_KEY, []);
    if (!Array.isArray(registry)) registry = [];
    return registry.find(function (account) { return String((account && account.email) || "").trim().toLowerCase() === key; }) || null;
  }
  function withTimeout(promise, ms) {
    return new Promise(function (resolve) {
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        resolve({ timedOut: true });
      }, ms);
      Promise.resolve(promise).then(function (value) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value === undefined ? { ok: true } : value);
      }, function () {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ failed: true });
      });
    });
  }
  /* Pull the shared registry (and account blocks) from the backend.
     When options.timeoutMs is given the wait is capped so a slow or
     unreachable backend never blocks sign-in/registration: the request keeps
     running in the background and the local cache is used right away. */
  async function refreshAccountsFromRemote(options) {
    options = options || {};
    var timeoutMs = Number(options.timeoutMs) || 0;
    var keysToPull = [REGISTRY_KEY, "dollarama-preview-account-blocks"];
    var work = (async function () {
      try {
        if (window.DRM_BACKEND && window.DRM_BACKEND.pullKeys) await window.DRM_BACKEND.pullKeys(keysToPull);
      } catch (error) { /* offline: use the local registry */ }
    })();
    if (timeoutMs > 0) { await withTimeout(work, timeoutMs); return; }
    await work;
  }
  function newAccountUid(registry) {
    var used = {};
    (registry || []).forEach(function (account) { if (account && account.uid) used[String(account.uid)] = true; });
    var uid;
    do { uid = String(Math.floor(100000 + Math.random() * 900000)); } while (used[uid]);
    return uid;
  }
  function wipeAccountLocalData(email) {
    var key = String(email || "").trim().toLowerCase();
    if (!key) return [];
    var suffix = "@@" + key;
    var keys = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k) continue;
        if (k.slice(-suffix.length) === suffix) keys.push(k);
      }
    } catch (e) {}
    keys.forEach(function (k) {
      try { localStorage.removeItem(k); } catch (e) {}
      try { localStorage.removeItem("drm-sync-meta::" + k); } catch (e) {}
      try { localStorage.removeItem("drm-sync-cursor::" + k); } catch (e) {}
      try { localStorage.removeItem("drm-sync-cursor::table::" + k); } catch (e) {}
    });
    return keys;
  }
  async function wipeAccountDataEverywhere(email, options) {
    options = options || {};
    var key = String(email || "").trim().toLowerCase();
    if (!key) return;
    var keys = wipeAccountLocalData(key);
    // also remove any known scoped keys even if not present locally
    [
      "dollarama-preview-seller-application@@" + key,
      "dollarama-preview-seller-catalog@@" + key,
      "dollarama-preview-store-profile@@" + key,
      "dollarama-preview-notifications@@" + key,
      "dollarama-preview-messages@@" + key,
      "dollarama-preview-seller-messages@@" + key,
      "dollarama-preview-chat@@" + key,
      "dollarama-preview-customer-orders@@" + key,
      "dollarama-preview-seller-spending@@" + key,
      "dollarama-preview-seller-payouts@@" + key,
      "dollarama-preview-spending@@" + key,
      "dollarama-preview-payouts@@" + key,
      "dollarama-preview-wallet@@" + key,
      "dollarama-preview-cart@@" + key,
      "dollarama-preview-wishlist@@" + key,
      "dollarama-preview-recently-viewed@@" + key,
      "dollarama-preview-addresses@@" + key
    ].forEach(function (k) { if (keys.indexOf(k) === -1) keys.push(k); });
    var backend = window.DRM_BACKEND;
    if (!options.localOnly && backend && typeof backend.tombstoneDelete === "function") {
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        try {
          // Best effort: delete common ids for doc/map/array shapes. During
          // registration the remote cleanup is queued (persisted locally) and
          // flushed in the background so it never slows the sign-up form.
          await backend.tombstoneDelete(k, ["current"], options.deferRemote ? { deferFlush: true } : undefined);
        } catch (e) {}
      }
    }
    // Remove role/balance entries
    var overrides = read("dollarama-preview-role-overrides", {});
    if (overrides && typeof overrides === "object" && overrides[key]) { delete overrides[key]; write("dollarama-preview-role-overrides", overrides); }
    var bals = read("dollarama-preview-balances", {});
    if (bals && typeof bals === "object" && Object.prototype.hasOwnProperty.call(bals, key)) { delete bals[key]; write("dollarama-preview-balances", bals); }
  }
  async function createAccount(input) {
    var name = String((input && input.name) || "").trim();
    var email = String((input && input.email) || "").trim().toLowerCase();
    var password = String((input && input.password) || "");
    var policy = passwordPolicyProblem(password, email);
    if (policy) return { ok: false, error: policy };
    if (accountFor(email)) return { ok: false, error: "An account with that email already exists. Sign in instead." };
    // On a brand-new device with no cached registry, check the shared one for
    // an existing account with this email — but cap the wait so a slow network
    // can never stall registration.
    var localRegistry = read(REGISTRY_KEY, []);
    if (!Array.isArray(localRegistry) || !localRegistry.length) {
      await refreshAccountsFromRemote({ timeoutMs: 1800 });
      if (accountFor(email)) return { ok: false, error: "An account with that email already exists. Sign in instead." };
    }
    // A deliberate new registration re-creates an account that an admin removed.
    // Clear the deleted block locally and on the server (queued in the
    // background) so the fresh account is never mistaken for the deleted one.
    var hadDeletedBlock = false;
    try {
      var blocks = read("dollarama-preview-account-blocks", {});
      if (blocks && typeof blocks === "object" && blocks[email] && String(blocks[email].status || "").toLowerCase() === "deleted") {
        delete blocks[email];
        write("dollarama-preview-account-blocks", blocks);
        hadDeletedBlock = true;
      }
    } catch (e) {}
    if (hadDeletedBlock) {
      try {
        var backendBlocks = window.DRM_BACKEND;
        if (backendBlocks && typeof backendBlocks.removeEntries === "function") {
          var blockRemovePromise = backendBlocks.removeEntries("dollarama-preview-account-blocks", [email], { deferFlush: true });
          if (blockRemovePromise && typeof blockRemovePromise.catch === "function") blockRemovePromise.catch(function () {});
        }
      } catch (eRemoveBlock) {}
    }
    // Wipe any stale local data for this email synchronously. Remote cleanup
    // of a previously deleted account is handled by the admin delete flow; a
    // fresh registration only needs the shared registry tombstone cleared.
    try { await wipeAccountDataEverywhere(email, { localOnly: true }); } catch (eW) {}
    try {
      var backendClear = window.DRM_BACKEND;
      if (backendClear && typeof backendClear.clearTombstones === "function") {
        var clearPromise = backendClear.clearTombstones(REGISTRY_KEY, [email], { deferFlush: true });
        if (clearPromise && typeof clearPromise.catch === "function") clearPromise.catch(function () {});
      }
    } catch (e) {}
    var passwordHash = await hashPassword(password);
    var registry = read(REGISTRY_KEY, []);
    if (!Array.isArray(registry)) registry = [];
    var account = {
      id: Date.now(), uid: newAccountUid(registry), name: name, email: email, role: "customer",
      status: "active", joined: new Date().toISOString(), orders: 0, spent: 0, store: null,
      passwordHash: passwordHash
    };
    registry.push(account);
    write(REGISTRY_KEY, registry);
    // Kick off the upload right away, but don't hold the button hostage to a
    // slow connection: if it hasn't finished quickly the queued write is
    // pushed by the next page's bootstrap (and the background request itself
    // keeps running where the browser allows it).
    try {
      var backendPush = window.DRM_BACKEND;
      if (backendPush && backendPush.flushPush) await withTimeout(backendPush.flushPush(), 1400);
    } catch (ePush) {}
    return { ok: true, account: account };
  }
  async function setAccountPassword(email, password) {
    var key = String(email || "").trim().toLowerCase();
    await refreshAccountsFromRemote({ timeoutMs: 2000 });
    var registry = read(REGISTRY_KEY, []);
    if (!Array.isArray(registry)) registry = [];
    if (!registry.some(function (account) { return String((account && account.email) || "").toLowerCase() === key; })) return null;
    var passwordHash = await hashPassword(password);
    write(REGISTRY_KEY, registry.map(function (account) {
      if (String((account && account.email) || "").toLowerCase() !== key) return account;
      return Object.assign({}, account, { passwordHash: passwordHash });
    }));
    return passwordHash;
  }
  async function verifyAccountPassword(email, password) {
    var key = String(email || "").trim().toLowerCase();
    function blockedNow() {
      var blockMap = read("dollarama-preview-account-blocks", {});
      var block = blockMap && typeof blockMap === "object" ? blockMap[key] : null;
      var status = String((block && block.status) || "").toLowerCase();
      return (status === "suspended" || status === "deleted") ? status : "";
    }
    var preBlocked = blockedNow();
    if (preBlocked) return { ok: false, reason: "suspended", blockStatus: preBlocked };
    var account = accountFor(key);
    var refreshed = false;
    async function pullAccounts(ms) {
      if (refreshed) return;
      refreshed = true;
      try { await refreshAccountsFromRemote({ timeoutMs: ms }); } catch (e) {}
    }
    if (!account) {
      // Not cached on this device yet (new device / fresh browser): do one
      // bounded remote lookup instead of blocking on a full sync.
      await pullAccounts(4000);
      var refreshedBlock = blockedNow();
      if (refreshedBlock) return { ok: false, reason: "suspended", blockStatus: refreshedBlock };
      account = accountFor(key);
    }
    var ownerEmail = String((SITE && SITE.ownerEmail) || "").toLowerCase();
    if (!account) {
      if (ownerEmail && key === ownerEmail) {
        // The configured owner email always has an admin account.
        var ownerPolicy = passwordPolicyProblem(password, key);
        if (ownerPolicy) return { ok: false, reason: "policy", message: ownerPolicy };
        var ownerHash = await hashPassword(password);
        var ownerRegistry = read(REGISTRY_KEY, []);
        if (!Array.isArray(ownerRegistry)) ownerRegistry = [];
        account = {
          id: Date.now(), uid: newAccountUid(ownerRegistry), name: SITE.ownerName || "Owner", email: key, role: "admin",
          status: "active", joined: new Date().toISOString(), orders: 0, spent: 0, store: null, passwordHash: ownerHash
        };
        ownerRegistry.push(account);
        write(REGISTRY_KEY, ownerRegistry);
        return { ok: true, claimed: true, account: account };
      }

      // Known seller/application record exists but registry account was never created.
      // Allow first sign-in to create/claim the account with a real password.
      var knownApp = read("dollarama-preview-seller-application@@" + key, null);
      if (!knownApp || typeof knownApp !== "object") {
        var apps = read("dollarama-preview-seller-applications", []);
        if (Array.isArray(apps)) knownApp = apps.find(function (a) { return String((a && a.email) || "").trim().toLowerCase() === key; }) || null;
      }
      var knownRole = null;
      try { var roles = read("dollarama-preview-role-overrides", {}); knownRole = roles && roles[key]; } catch (e2) {}
      if (knownApp || knownRole) {
        var claimPolicy2 = passwordPolicyProblem(password, key);
        if (claimPolicy2) return { ok: false, reason: "policy", message: claimPolicy2 };
        var claimHash2 = await hashPassword(password);
        var reg2 = read(REGISTRY_KEY, []);
        if (!Array.isArray(reg2)) reg2 = [];
        var existing2 = reg2.find(function (a) { return String((a && a.email) || "").trim().toLowerCase() === key; });
        if (existing2) {
          account = existing2;
        } else {
          account = {
            id: Date.now(),
            uid: newAccountUid(reg2),
            name: (knownApp && (knownApp.name || knownApp.fullName || knownApp.storeName)) || nameFromEmail(key),
            email: key,
            role: (knownRole === "admin" ? "admin" : (knownRole === "seller" || (knownApp && String(knownApp.status||"").toLowerCase()==="approved") ? "seller" : "customer")),
            status: "active",
            joined: (knownApp && knownApp.date) || new Date().toISOString(),
            orders: 0,
            spent: 0,
            store: (knownApp && (knownApp.storeName || knownApp.name)) || null,
            passwordHash: claimHash2
          };
          reg2.push(account);
          write(REGISTRY_KEY, reg2);
          return { ok: true, claimed: true, account: account };
        }
      }
      return { ok: false, reason: "not_found" };
    }
    var blockedStatus = blockedNow() || String(account.status || "").toLowerCase();
    if (blockedStatus === "suspended" || blockedStatus === "deleted") return { ok: false, reason: "suspended", blockStatus: blockedStatus };
    if (!account.passwordHash) {
      // Account created before passwords were stored: the first sign-in sets it.
      var claimPolicy = passwordPolicyProblem(password, key);
      if (claimPolicy) return { ok: false, reason: "policy", message: claimPolicy };
      var claimHash = await setAccountPassword(key, password);
      if (!claimHash) return { ok: false, reason: "error" };
      return { ok: true, claimed: true, account: Object.assign({}, account, { passwordHash: claimHash }) };
    }
    // Fast path: verify against the locally cached account immediately. The
    // shared registry is only re-fetched when the local check fails (password
    // changed on another device) or when the account wasn't cached at all.
    var valid = await verifyPasswordHash(password, account.passwordHash);
    if (!valid && !refreshed) {
      await pullAccounts(3200);
      var refreshedBlock2 = blockedNow();
      if (refreshedBlock2) return { ok: false, reason: "suspended", blockStatus: refreshedBlock2 };
      var freshAccount = accountFor(key);
      if (freshAccount && freshAccount.passwordHash && freshAccount.passwordHash !== account.passwordHash) {
        account = freshAccount;
        valid = await verifyPasswordHash(password, account.passwordHash);
      }
    }
    if (!valid) return { ok: false, reason: "wrong_password" };
    // Refresh registry + account blocks in the background so remote suspensions
    // or profile edits arrive without delaying the sign-in itself.
    if (!refreshed) {
      try { refreshAccountsFromRemote().catch(function () {}); } catch (eRefresh) {}
    }
    return { ok: true, account: account };
  }
  async function resetAccountPassword(email, password) {
    var key = String(email || "").trim().toLowerCase();
    await refreshAccountsFromRemote({ timeoutMs: 3000 });
    var account = accountFor(key);
    if (!account) return { ok: false, error: "We couldn't find an account with that email address." };
    var policy = passwordPolicyProblem(password, key);
    if (policy) return { ok: false, error: policy };
    var hash = await setAccountPassword(key, password);
    if (!hash) return { ok: false, error: "Could not update the password. Please try again." };
    return { ok: true, account: account };
  }

  /* ── user session ─────────────────────────────────── */
  function currentUser() { return user; }
  function setUser(next) {
    if (next && next.email && !next.role) next = Object.assign({}, next, { role: roleForEmail(next.email) });
    user = next;
    write(USER_KEY, next);
    reloadScopedState();
    renderHeader();
    try { renderFooter(); } catch (e) {}
  }
  function enforceSessionStatus() {
    var u = currentUser();
    if (!u || !u.email) return;
    var email = String(u.email || "").trim().toLowerCase();
    var acc = accountFor(email);
    var blockMap = read("dollarama-preview-account-blocks", {});
    var block = blockMap && typeof blockMap === "object" ? blockMap[email] : null;
    var blockedStatus = String((block && block.status) || (acc && acc.status) || "").toLowerCase();
    // Deleted: if registry has loaded (has entries) and this account is gone, treat as blocked.
    var reg = read(REGISTRY_KEY, []);
    var registryLoaded = Array.isArray(reg) && reg.length > 0;
    var missingFromRegistry = registryLoaded && !acc;
    var isBlocked = blockedStatus === "suspended" || blockedStatus === "deleted" || missingFromRegistry;
    if (isBlocked) {
      user = null;
      try { localStorage.removeItem(USER_KEY); } catch (e) {}
      try { sessionStorage.setItem("dollarama-auth-notice", "suspended"); } catch (e) {}
      try { reloadScopedState(); } catch (e2) {}
      try { renderHeader(); } catch (e3) {}
      try { renderFooter(); } catch (e3b) {}
      var page = document.body && document.body.dataset ? document.body.dataset.page : "";
      if (page !== "auth") {
        try { window.location.href = "login.html?suspended=1"; } catch (e4) {}
      }
    }
  }

  function signOut() {
    user = null;
    write(USER_KEY, null);
    reloadScopedState();
    renderHeader();
    try { renderFooter(); } catch (e) {}
    toast("Signed out.");
  }
  function clearAccount() {
    var suffix = "@@" + accountScope();
    Object.keys(localStorage).forEach(function (key) {
      if (key.indexOf("dollarama-preview-") === 0 && (key.slice(-suffix.length) === suffix || key === USER_KEY)) {
        localStorage.removeItem(key);
        // forget the sync snapshot too so a wiped account starts clean
        localStorage.removeItem("drm-sync-meta::" + key);
        localStorage.removeItem("drm-sync-cursor::" + key);
      } else if (key.indexOf("drm-sync-cursor::dollarama-preview-") === 0 && key.slice(-suffix.length) === suffix) {
        localStorage.removeItem(key);
      }
    });
    user = null;
    cart = {};
    wishlist = new Set();
    coupon = null;
    notifications = [];
  }

  /* ── notifications ───────────────────────────────── */
  function getNotifications() {
    var fresh = read(NOTIF_KEY, []);
    if (Array.isArray(fresh)) notifications = fresh;
    return notifications.slice();
  }
  function setNotifications(next) {
    notifications = next;
    write(NOTIF_KEY, next);
    updateBadges();
  }
  function unreadNotifications() { return getNotifications().filter(function (item) { return !item.read; }).length; }

  /* ── header / footer ─────────────────────────────── */
  function updateBadges() {
    function setIconLabel(badge, label, count, unit) {
      var link = badge.closest ? badge.closest("a.icon-btn") : null;
      if (link) link.setAttribute("aria-label", count ? label + ", " + count + " " + (unit === "unread" ? "unread" : unit + (count === 1 ? "" : "s")) : label);
    }
    $$("[data-cart-badge]").forEach(function (badge) {
      var count = cartCount();
      badge.textContent = String(count);
      badge.hidden = count === 0;
      setIconLabel(badge, "Shopping cart", count, "item");
    });
    $$("[data-wish-badge]").forEach(function (badge) {
      var count = wishlist.size;
      badge.textContent = String(count);
      badge.hidden = count === 0;
      setIconLabel(badge, "Wishlist", count, "saved item");
    });
    $$("[data-notif-badge]").forEach(function (badge) {
      var count = unreadNotifications();
      badge.textContent = String(count);
      badge.hidden = count === 0;
      setIconLabel(badge, "Notifications", count, "unread");
    });
  }

  // Single source of truth for "this account has seller access": role
  // overrides, owner/admin, registered role and approved applications (plain
  // + per-email mirror) are all folded into currentRole().
  function sellerApplicationApproved() {
    try {
      var role = currentRole();
      return role === "seller" || role === "admin";
    } catch (e) { return false; }
  }
  function accountLinksForRole(role) {
    var approvedSeller = sellerApplicationApproved();
    var sellerLink = (role === "seller" || role === "admin")
      ? null
      : (approvedSeller ? ["Seller dashboard", "seller-dashboard.html"] : ["Become a seller", "seller-apply.html"]);
    var links = [
      ["My profile", "account.html"],
      sellerLink,
      ["Shopping cart", "cart.html"],
      ["Messages", "messages.html"],
      ["Notifications", "notifications.html"],
      ["Customer support", "support.html"],
      ["Account settings", "account.html#settings"],
      ["Change password", "account.html#security"]
    ];
    return links.filter(Boolean);
  }
  var ACCOUNT_LINKS = accountLinksForRole("customer");
  var lastHeaderRoleKey = "";
  function headerRoleKey() {
    var u = currentUser();
    return u && u.email ? String(u.email).toLowerCase() + "|" + currentRole() : "guest";
  }
  // Re-render the header/footer when synced role data changes (for example an
  // approval arriving while the page is already open), without flickering on
  // every unrelated sync tick.
  function syncRoleUi() {
    var key = headerRoleKey();
    if (key === lastHeaderRoleKey) return;
    renderHeader();
    try { renderFooter(); } catch (e) {}
  }

  function renderHeader() {
    var mount = $("#site-header");
    if (!mount) return;
    lastHeaderRoleKey = headerRoleKey();
    var page = document.body.dataset.page;
    var role = currentRole();
    var signedIn = !!(user && user.email);

    if (page === "admin") {
      mount.innerHTML =
        '<a class="skip-link" href="#main">Skip to main content</a>' +
        '<header class="site-header site-header-admin"><div class="container header-inner" style="gap:.75rem">' +
          '<a class="logo" href="admin.html" aria-label="DOLLARAMA company dashboard">' +
            '<img src="assets/dollarama-logo.png" alt="DOLLARAMA $1 plus" width="191" height="40">' +
          "</a>" +
          '<div style="margin-left:auto;display:flex;align-items:center;gap:.5rem">' +
            '<div class="admin-notif-wrap">' +
              '<button type="button" class="icon-btn admin-notif-btn" id="admin-notif-btn" data-admin-notif-toggle aria-label="Notifications" aria-haspopup="true" aria-expanded="false">' + icon("bell", 20) + '<span class="icon-badge" id="admin-notif-badge" data-admin-notif-badge hidden>0</span></button>' +
              '<div class="admin-notif-panel" id="admin-notif-panel" role="region" aria-label="Admin notifications" hidden></div>' +
            '</div>' +
            '<a class="btn btn-outline btn-sm" href="index.html">' + icon("arrow-left", 14) + " Back to store</a>" +
          '</div>' +
        "</div></header>";
      return;
    }

    // Minimal storefront header (matches the Dollarama mobile layout):
    // official logo on the left, Login button on the right for guests, and
    // account/cart icons for signed-in shoppers. No search bar, no hamburger
    // menu and no secondary navigation.
    mount.innerHTML =
      '<a class="skip-link" href="#main">Skip to main content</a>' +
      '<header class="site-header">' +
        '<div class="container header-inner">' +
        '<a class="logo" href="index.html" aria-label="DOLLARAMA home">' +
          '<img src="assets/dollarama-logo.png" alt="DOLLARAMA $1 plus" width="191" height="40">' +
        "</a>" +
        (signedIn ? '<div class="header-actions">' +
          (role === "admin" ? '<a class="btn btn-primary btn-sm admin-link" href="admin.html">' + icon("shield", 13) + " Company</a>" : "") +
          '<a class="icon-btn" href="notifications.html" aria-label="Notifications">' + icon("bell") + '<span class="icon-badge" data-notif-badge hidden>0</span></a>' +
          '<details class="menu-pop account-pop"><summary class="icon-btn account-icon-btn" aria-label="Account menu">' + icon("user") + "</summary>" +
            '<div class="menu-panel account-panel">' +
              '<div class="menu-user">' +
                '<p class="menu-name">Hi, ' + escapeHtml(String(user.name).split(" ")[0]) + '</p><p class="menu-email">' + escapeHtml(user.email) + "</p>" +
              "</div>" +
              '<ul class="menu-links">' + ((role === "admin" ? [["Company dashboard", "admin.html"], ["Seller dashboard", "seller-dashboard.html"]] : role === "seller" ? [["Seller dashboard", "seller-dashboard.html"]] : []).concat(accountLinksForRole(role))).map(function (link) {
                return '<li><a href="' + link[1] + '">' + escapeHtml(link[0]) + "</a></li>";
              }).join("") + "</ul>" +
              '<button type="button" class="menu-signout" data-signout>' + icon("logout", 13) + " Sign out</button>" +
            "</div></details>" +
        "</div>" : '<a class="header-login" href="login.html">Login</a>') +
      "</div></header>" +
      (signedIn ? '<nav class="mobile-tabbar" aria-label="Quick navigation">' +
        '<a href="index.html"' + (page === "home" ? ' class="is-active" aria-current="page"' : "") + ">" + icon("home", 19) + "<span>Home</span></a>" +
        '<a href="shop.html?wishlist=1"' + (page === "wishlist" ? ' class="is-active" aria-current="page"' : "") + ">" + icon("heart", 19) + "<span>Wishlist</span></a>" +
        '<a href="cart.html"' + (page === "cart" ? ' class="is-active" aria-current="page"' : "") + ">" + icon("bag", 19) + '<span class="tab-badge" data-cart-badge hidden>0</span><span>Cart</span></a>' +
        '<a href="account.html"' + (page === "account" ? ' class="is-active" aria-current="page"' : "") + ">" + icon("user", 19) + "<span>Account</span></a>" +
      "</nav>" : "");

    document.body.classList.toggle("has-tabbar", signedIn && page !== "admin");
    var header = mount.querySelector(".site-header");
    var accountPop = mount.querySelector(".account-pop");
    if (header && accountPop) {
      var accountPanel = accountPop.querySelector(".account-panel");
      var accountSummary = accountPop.querySelector("summary");
      var placeAccountMenu = function () {
        if (!accountPanel || !accountSummary) return;
        var rect = accountSummary.getBoundingClientRect();
        var margin = 8;
        var viewportWidth = document.documentElement.clientWidth || window.innerWidth;
        var panelWidth = Math.min(21 * 16, viewportWidth - margin * 2);
        var centered = rect.left + rect.width / 2 - panelWidth / 2;
        var left = Math.max(margin, Math.min(centered, viewportWidth - panelWidth - margin));
        accountPanel.style.setProperty("--account-menu-top", Math.round(rect.bottom + 8) + "px");
        accountPanel.style.setProperty("--account-menu-left", Math.round(left) + "px");
      };
      if (accountSummary) accountSummary.addEventListener("click", placeAccountMenu);
      accountPop.addEventListener("toggle", function () {
        header.classList.toggle("account-open", accountPop.open);
        if (accountPop.open) placeAccountMenu();
      });
      window.addEventListener("resize", function () {
        if (accountPop.open) placeAccountMenu();
      });
      document.addEventListener("click", function (event) {
        if (!accountPop.open || accountPop.contains(event.target)) return;
        accountPop.open = false;
      });
      document.addEventListener("keydown", function (event) {
        if (event.key !== "Escape" || !accountPop.open) return;
        accountPop.open = false;
        var summary = accountPop.querySelector("summary");
        if (summary) summary.focus();
      });
    }
    initSearchSuggest();
    updateBadges();
  }

  function initSearchSuggest() {
    var form = $("#header-search");
    var input = $("#header-q");
    var box = $("#search-suggest");
    if (!form || !input || !box) return;

    function close() {
      box.hidden = true;
      box.innerHTML = "";
      input.setAttribute("aria-expanded", "false");
    }

    function render() {
      var query = input.value.trim().toLowerCase();
      var html = "";
      if (!query) {
        var recent = read(RECENT_KEY, []);
        if (recent.length) {
          html += '<p class="suggest-label">Recent searches</p>' + recent.map(function (term) {
            return '<button type="button" class="suggest-term" data-term="' + escapeHtml(term) + '">' + icon("clock", 12) + " " + escapeHtml(term) + "</button>";
          }).join("");
        }
        html += '<p class="suggest-label">Popular right now</p><div class="suggest-chips">' +
          ["headphones", "accent chair", "serum", "backpack", "notebook", "lamp"].map(function (term) {
            return '<button type="button" class="chip" data-term="' + escapeHtml(term) + '">' + escapeHtml(term) + "</button>";
          }).join("") + "</div>";
      } else {
        var matches = PRODUCTS.filter(function (product) {
          return [product.name, product.brand, product.store, product.category].join(" ").toLowerCase().indexOf(query) !== -1;
        }).slice(0, 6);
        html = matches.length
          ? matches.map(function (product) {
              return '<a class="suggest-item" href="product.html?id=' + product.id + '">' +
                '<img src="' + productImage(product, 1) + '" alt="" width="44" height="44">' +
                '<span class="suggest-text"><span class="suggest-name">' + escapeHtml(product.name) + '</span><span class="suggest-meta">' + escapeHtml(product.store) + " · " + escapeHtml(product.category) + "</span></span>" +
                '<span class="suggest-price">' + money(product.price) + "</span></a>";
            }).join("")
          : '<p class="suggest-empty">No matches for “' + escapeHtml(input.value.trim()) + '”. Try a broader word.</p>';
      }
      box.innerHTML = html;
      box.hidden = false;
      input.setAttribute("aria-expanded", "true");
    }

    input.addEventListener("input", render);
    input.addEventListener("focus", render);
    input.addEventListener("keydown", function (event) { if (event.key === "Escape") close(); });
    form.addEventListener("submit", function () {
      var query = input.value.trim();
      if (!query) return;
      var recent = read(RECENT_KEY, []);
      recent = [query].concat(recent.filter(function (term) { return term !== query; })).slice(0, 5);
      write(RECENT_KEY, recent);
    });
    box.addEventListener("click", function (event) {
      var term = event.target.closest("[data-term]");
      if (term) {
        input.value = term.dataset.term;
        render();
        input.focus();
      }
    });
    document.addEventListener("click", function (event) {
      if (!form.contains(event.target)) close();
    });
  }

  function renderFooter() {
    var mount = $("#site-footer");
    if (!mount) return;
    var role = currentRole();
    var signedIn = !!currentUser();

    if (document.body.dataset.compactFooter === "true") {
      mount.innerHTML =
        '<div class="container footer-compact">' +
          "<span>© 2019 DOLLARAMA. All rights reserved.</span>" +
          '<span><a href="privacy-policy.html">Privacy</a> · <a href="terms-and-conditions.html">Terms</a> · <a href="support.html">Support</a></span>' +
        "</div>";
      return;
    }

    var accountColumn = signedIn
      ? '<div class="footer-col footer-account-col"><h3>My account</h3><ul>' +
          '<li><a href="account.html">My profile</a></li>' +
          '<li><a href="cart.html">Shopping cart</a></li>' +
          '<li><a href="notifications.html">Notifications</a></li>' +
          '<li><a href="support.html">Customer support</a></li>' +
          '<li><a href="account.html#settings">Account settings</a></li>' +
          (role === "seller" ? '<li><a href="seller-dashboard.html">Seller dashboard</a></li>' : "") +
          (role === "admin" ? '<li><a href="admin.html">Company dashboard</a></li>' : "") +
        "</ul></div>"
      : "";

    mount.innerHTML =
      '<div class="container">' +
        '<div class="footer-grid' + (signedIn ? "" : " no-account") + '">' +
          '<div class="footer-brand">' +
            '<a class="logo" href="index.html" aria-label="DOLLARAMA home"><img src="assets/dollarama-logo.png" alt="DOLLARAMA $1 plus" width="191" height="40"></a>' +
            "<p>Everyday finds, extraordinary prices. A multi-vendor marketplace with independent stores, one cart and one checkout.</p>" +
          "</div>" +
          '<div class="footer-col"><h3>About DOLLARAMA</h3><ul>' +
            '<li><a href="about-us.html">About us</a></li>' +
            '<li><a href="our-story.html">Our story</a></li>' +
            '<li><a href="careers.html">Careers</a></li>' +
            '<li><a href="press.html">Press &amp; media</a></li>' +
            (role === "seller" || role === "admin" || sellerApplicationApproved() ? '<li><a href="seller-dashboard.html">Seller dashboard</a></li>' : role === "customer" ? '<li><a href="seller-apply.html">Become a seller</a></li>' : "") +
          "</ul></div>" +
          '<div class="footer-col"><h3>Customer service</h3><ul>' +
            '<li><a href="support.html">Contact us</a></li>' +
            '<li><a href="faq.html">Help centre &amp; FAQs</a></li>' +
            '<li><a href="track.html">Order tracking</a></li>' +
            '<li><a href="return-refund-policy.html">Returns &amp; refunds</a></li>' +
            '<li><a href="shipping-delivery-policy.html">Shipping information</a></li>' +
          "</ul></div>" +
          '<div class="footer-col"><h3>Legal &amp; policies</h3><ul>' +
            '<li><a href="privacy-policy.html">Privacy policy</a></li>' +
            '<li><a href="terms-and-conditions.html">Terms &amp; conditions</a></li>' +
            '<li><a href="cookie-policy.html">Cookie policy</a></li>' +
            '<li><a href="return-refund-policy.html">Return policy</a></li>' +
            '<li><a href="seller-agreement.html">Seller agreement</a></li>' +
            '<li><a href="accessibility-statement.html">Accessibility statement</a></li>' +
          "</ul></div>" +
          accountColumn +
        "</div>" +
        '<div class="footer-bottom">' +
          "<span>© 2019 DOLLARAMA. All rights reserved.</span>" +
          '<span><a href="sitemap.html">Sitemap</a> · <a href="privacy-policy.html">Privacy</a> · <a href="terms-and-conditions.html">Terms</a> · <a href="cookie-policy.html">Cookies</a> · <a href="accessibility-statement.html">Accessibility</a></span>' +
        "</div>" +
      "</div>";
  }

  /* ── quick view ──────────────────────────────────── */
  function openQuickView(id, sellerEmail) {
    var product = sellerEmail ? findSellerListing(id, sellerEmail) : null;
    if (!product) product = PRODUCTS.find(function (item) { return item.id === id; });
    if (!product) return;
    var dialog = $("#quick-dialog");
    if (!dialog) {
      dialog = document.createElement("dialog");
      dialog.id = "quick-dialog";
      dialog.className = "preview-dialog quick-dialog";
      document.body.appendChild(dialog);
    }
    var quantity = 1;
    var summary = ratingSummary(product);
    dialog.innerHTML =
      '<div class="quick-body">' +
        '<button type="button" class="icon-btn quick-close" data-dialog-close aria-label="Close quick view">' + icon("close", 16) + "</button>" +
        '<div class="quick-art"><img src="' + productImage(product, 1) + '" alt="" width="600" height="600"></div>' +
        '<div class="quick-info">' +
          '<p class="product-store">' + escapeHtml(product.store) + "</p>" +
          '<h2 class="display" style="font-size:1.35rem">' + escapeHtml(product.name) + "</h2>" +
          '<div class="rating" style="margin-top:.3rem"><span class="stars" aria-hidden="true">' + stars(summary.rating) + "</span><span>" + summary.rating.toFixed(1) + " (" + reviewCountLabel(summary.count) + ")</span></div>" +
          '<div class="pd-price" style="margin-top:.6rem"><span class="now" style="font-size:1.5rem">' + money(product.price) + "</span>" + (product.compareAt ? '<span class="was">' + money(product.compareAt) + "</span>" : "") + "</div>" +
          '<p class="small muted" style="margin-top:.5rem">' + escapeHtml(product.description) + "</p>" +
          '<p class="small" style="margin-top:.4rem"><span class="badge ' + (product.stock > 0 ? "badge-green" : "badge-yellow") + '">' + (product.stock > 0 ? product.stock + " in stock" : (product._sellerListing ? "On demand" : "Out of stock")) + "</span></p>" +
          '<div class="pd-buy">' +
            '<div class="qty" role="group" aria-label="Quantity"><button type="button" data-quick-qty="-1" aria-label="Decrease quantity">−</button><output id="quick-qty">1</output><button type="button" data-quick-qty="1" aria-label="Increase quantity">+</button></div>' +
            '<button type="button" class="btn btn-dark btn-sm" id="quick-add">Add to cart</button>' +
          "</div>" +
          '<a class="link-arrow" href="' + productHref(product) + '" style="margin-top:.8rem;display:inline-flex">Full details ' + icon("arrow", 12) + "</a>" +
        "</div>" +
      "</div>";
    var maxQty = product._sellerListing && !(Number(product.stock) > 0) ? 99 : Math.max(1, Number(product.stock) || 1);
    $$("[data-quick-qty]", dialog).forEach(function (button) {
      button.addEventListener("click", function () {
        quantity = Math.max(1, Math.min(maxQty, quantity + Number(button.dataset.quickQty)));
        $("#quick-qty", dialog).textContent = String(quantity);
      });
    });
    $("#quick-add", dialog).addEventListener("click", function () {
      addToCart(product.id, quantity, null, product.sellerEmail || "");
      dialog.close();
    });
    $$("[data-dialog-close]", dialog).forEach(function (button) {
      button.addEventListener("click", function () { dialog.close(); });
    });
    if (typeof dialog.showModal === "function") dialog.showModal();
  }

  /* ── recently viewed ────────────────────────────── */
  function recordViewed(id) {
    var list = read(VIEWED_KEY, []);
    list = [id].concat(list.filter(function (item) { return item !== id; })).slice(0, 10);
    write(VIEWED_KEY, list);
  }
  function viewedProducts() {
    return read(VIEWED_KEY, []).map(function (id) {
      return PRODUCTS.find(function (product) { return product.id === id; });
    }).filter(Boolean);
  }

  /* ── home ───────────────────────────────────────── */
  function syncHomeSellerButtons() {
    var apply = $("#hero-seller-apply");
    var dash = $("#hero-seller-dashboard");
    if (!apply && !dash) return;
    var r = currentRole();
    var signedIn = !!currentUser();
    var isSeller = r === "seller" || r === "admin";
    if (dash) dash.hidden = !isSeller;
    if (apply) apply.hidden = !signedIn || isSeller;
  }

  /* ── marketplace storefront index (static catalog + seller stores) ──
     Every seller gets a scoped store profile and catalog (for example
     dollarama-preview-store-profile@@seller@example.com). Those scopes are
     synchronized to every device by assets/backend.js. The store search, shop
     and product pages read them live so seller-created stores such as
     "Azmat mart" are discoverable and show all of their listed products. */
  function localJson(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (error) { return fallback; }
  }
  function scopedStorageEntries(base) {
    var prefix = base + "@@";
    var out = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var key = localStorage.key(i);
        if (!key || key.indexOf(prefix) !== 0) continue;
        var email = key.slice(prefix.length).trim().toLowerCase();
        if (!email || email === "guest") continue;
        var raw = localStorage.getItem(key);
        if (raw === null) continue;
        try { out.push({ email: email, value: JSON.parse(raw) }); } catch (error) { /* ignore corrupt slice */ }
      }
    } catch (error) { /* storage may be blocked */ }
    return out;
  }
  function storeSlugify(value) {
    return String(value || "store").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "store";
  }
  function storeHue(value) {
    var text = String(value || "store");
    var hash = 0;
    for (var i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) % 360;
    return hash;
  }
  function categorySlugFor(name, fallback) {
    var value = String(name || "").trim();
    if (!value) return fallback || "general";
    var lower = value.toLowerCase();
    var found = (CATEGORIES || []).find(function (cat) {
      return String(cat.slug || "").toLowerCase() === lower || String(cat.name || "").toLowerCase() === lower;
    });
    return found ? found.slug : (fallback || storeSlugify(value));
  }
  function storeNameForScope(email, profile) {
    var name = profile && String(profile.name || "").trim();
    if (name) return name;
    var application = sellerApplicationFor(email);
    if (application && String(application.store || "").trim()) return String(application.store).trim();
    var account = read("dollarama-preview-registered-users", []).find(function (entry) {
      return String((entry && entry.email) || "").trim().toLowerCase() === email;
    });
    if (account) {
      var accountStore = String(account.storeName || account.store || account.name || "").trim();
      if (accountStore) return accountStore;
    }
    return "Seller store";
  }
  function sellerListingProduct(item, store, email) {
    if (!item || typeof item !== "object") return null;
    var baseId = Number(item.id);
    var base = isFinite(baseId) ? (PRODUCTS || []).find(function (product) { return Number(product.id) === baseId; }) : null;
    var name = String(item.name || (base && base.name) || "").trim();
    if (!name) return null;
    var price = Number(item.price);
    if (!isFinite(price) || price < 0) price = base ? Number(base.price) || 0 : 0;
    var stock = Number(item.stock);
    if (!isFinite(stock) || stock < 0) stock = 0;
    var category = String(item.category || (base && base.category) || "General").trim() || "General";
    return Object.assign({}, base || {}, {
      id: isFinite(baseId) ? baseId : (base ? base.id : 0),
      name: name,
      price: Math.round(price),
      compareAt: base && base.compareAt && Number(base.compareAt) > Math.round(price) ? base.compareAt : 0,
      stock: Math.floor(stock),
      category: category,
      categorySlug: categorySlugFor(category, base && base.categorySlug),
      store: store.name,
      storeSlug: store.slug,
      sellerEmail: email,
      brand: (base && base.brand) || store.name,
      description: String(item.description || (base && base.description) || "").trim(),
      colors: (base && base.colors) || [],
      sizes: (base && base.sizes) || [],
      rating: (base && Number(base.rating)) || 0,
      reviews: (base && Number(base.reviews)) || 0,
      hue: base && isFinite(Number(base.hue)) ? Number(base.hue) : store.hue,
      emoji: (base && base.emoji) || store.emoji,
      images: item.image ? [item.image] : ((base && base.images) || []),
      _storeId: store.id,
      _sellerListing: true
    });
  }
  function storefrontIndex() {
    var stores = [];
    var staticMap = {};
    (PRODUCTS || []).forEach(function (product) {
      var slug = product.storeSlug || storeSlugify(product.store);
      var id = "static:" + slug;
      var store = staticMap[id];
      if (!store) {
        store = staticMap[id] = {
          id: id, key: id, name: product.store || "Independent store", slug: slug,
          source: "static", hue: Number(product.hue) || 45, emoji: product.emoji || "S", products: []
        };
        stores.push(store);
      }
      store.products.push(Object.assign({}, product, { _storeId: id }));
    });
    var profiles = {};
    var catalogs = {};
    var emails = [];
    function addEmail(value) {
      var email = String(value || "").trim().toLowerCase();
      if (email && emails.indexOf(email) === -1) emails.push(email);
    }
    scopedStorageEntries("dollarama-preview-store-profile").forEach(function (entry) {
      if (entry.value && typeof entry.value === "object" && !Array.isArray(entry.value)) {
        profiles[entry.email] = entry.value;
        addEmail(entry.email);
      }
    });
    scopedStorageEntries("dollarama-preview-seller-catalog").forEach(function (entry) {
      if (Array.isArray(entry.value)) {
        catalogs[entry.email] = entry.value;
        addEmail(entry.email);
      }
    });
    function addApprovedApplication(app) {
      if (!app || typeof app !== "object") return;
      if (String(app.status || "").toLowerCase() !== "approved") return;
      addEmail(app.email);
    }
    scopedStorageEntries("dollarama-preview-seller-application").forEach(function (entry) {
      addApprovedApplication(entry.value);
    });
    addApprovedApplication(localJson("dollarama-preview-seller-application", null));
    var legacyApplications = localJson("dollarama-preview-seller-applications", []);
    if (Array.isArray(legacyApplications)) legacyApplications.forEach(addApprovedApplication);

    emails.forEach(function (email) {
      var profile = profiles[email] || null;
      var catalog = catalogs[email] || [];
      var application = sellerApplicationFor(email);
      var approved = !!(application && String(application.status || "").toLowerCase() === "approved");
      if (!profile && !catalog.length && !approved) return;
      var name = storeNameForScope(email, profile);
      var store = {
        id: "seller:" + email, key: "seller:" + email, name: name,
        slug: "seller-" + storeSlugify(name), source: "seller",
        sellerEmail: email, ownerEmail: email,
        tagline: String((profile && profile.tagline) || "").trim(),
        description: String((profile && profile.description) || "").trim(),
        hue: storeHue(email || name),
        emoji: (name.trim().slice(0, 2) || "S").toUpperCase(),
        products: []
      };
      catalog.forEach(function (item) {
        var listing = sellerListingProduct(item, store, email);
        if (listing) store.products.push(listing);
      });
      stores.push(store);
    });

    var products = [];
    stores.forEach(function (store) {
      var categories = {};
      store.products.forEach(function (product) {
        if (product.category) categories[product.category] = true;
        products.push(product);
      });
      store.count = store.products.length;
      store.categories = categories;
      store.categoryList = Object.keys(categories).sort();
      var ratingTotal = store.products.reduce(function (sum, product) { return sum + (Number(product.rating) || 0); }, 0);
      store.average = store.products.length ? ratingTotal / store.products.length : 0;
    });
    return { stores: stores, products: products };
  }
  function marketplaceStores() { return storefrontIndex().stores; }
  function storefrontProducts() { return storefrontIndex().products; }
  function storesForQuery(query) {
    var value = String(query || "").trim().toLowerCase();
    if (!value) return [];
    return marketplaceStores().filter(function (store) {
      return String(store.name || "").toLowerCase().indexOf(value) !== -1 ||
        String(store.slug || "").toLowerCase().indexOf(value) !== -1;
    });
  }
  function findSellerListing(id, sellerEmail) {
    var email = String(sellerEmail || "").trim().toLowerCase();
    var pid = Number(id);
    if (!email) return null;
    var store = marketplaceStores().find(function (entry) { return entry.source === "seller" && entry.sellerEmail === email; });
    if (!store) return null;
    return store.products.find(function (product) { return Number(product.id) === pid; }) || null;
  }
  function productHref(product) {
    var id = product && product.id !== undefined ? product.id : "";
    var href = "product.html?id=" + encodeURIComponent(id);
    if (product && product._sellerListing && product.sellerEmail) href += "&seller=" + encodeURIComponent(product.sellerEmail);
    return href;
  }
  function heroStores() { return marketplaceStores(); }
  function storeMessageHref(store) {
    if (!store) return "messages.html";
    var target = store.source === "seller" && store.sellerEmail ? store.sellerEmail : store.slug;
    return "messages.html?seller=" + encodeURIComponent(target);
  }

  /* Seller inbox messages live under the seller's own scoped key
     (dollarama-preview-seller-messages@@<sellerEmail>), so a customer's
     store-page message is delivered straight to that seller's dashboard on
     every device. Customers/guests read and append the same slice. */
  function sellerMessageKey(email) {
    return "dollarama-preview-seller-messages@@" + String(email || "").trim().toLowerCase();
  }
  function readSellerMessages(email) {
    var clean = String(email || "").trim().toLowerCase();
    if (!clean) return [];
    try {
      var raw = localStorage.getItem(sellerMessageKey(clean));
      var list = raw === null ? [] : JSON.parse(raw);
      return Array.isArray(list) ? list : [];
    } catch (error) { return []; }
  }
  function writeSellerMessages(email, list) {
    var clean = String(email || "").trim().toLowerCase();
    if (!clean) return false;
    var actualKey = sellerMessageKey(clean);
    var value = Array.isArray(list) ? list : [];
    var saved = true;
    try { localStorage.setItem(actualKey, JSON.stringify(value)); } catch (error) { saved = false; reportStorageFailure(actualKey, error); }
    try {
      if (window.DRM_BACKEND && window.DRM_BACKEND.queuePush) window.DRM_BACKEND.queuePush(actualKey, value);
    } catch (error) { /* backend sync optional */ }
    return saved;
  }

  function initHeroSearch() {
    var form = $("#hero-search");
    var input = $("#hero-q");
    var box = $("#hero-search-results");
    if (!form || !input || !box || form.dataset.bound === "1") return;
    form.dataset.bound = "1";

    function close() {
      box.hidden = true;
      box.innerHTML = "";
      input.setAttribute("aria-expanded", "false");
    }

    function render() {
      var raw = input.value.trim();
      var query = raw.toLowerCase();
      if (!query) { close(); return; }
      var html = "";
      function storeRank(store) {
        var storeName = String(store.name || "").toLowerCase();
        if (storeName === query) return 0;
        if (storeName.indexOf(query) === 0) return 1;
        return 2;
      }
      var stores = heroStores().filter(function (store) {
        return String(store.name || "").toLowerCase().indexOf(query) !== -1;
      }).sort(function (a, b) {
        return (storeRank(a) - storeRank(b)) || ((b.count || 0) - (a.count || 0)) || String(a.name).localeCompare(String(b.name));
      }).slice(0, 6);
      if (stores.length) {
        html += '<p class="suggest-label">Stores</p>' + stores.map(function (store) {
          return '<a class="suggest-item hero-store-item" href="shop.html?q=' + encodeURIComponent(store.name) + '">' +
            '<span class="seller-avatar hero-store-avatar" style="--hue:' + (store.hue || 45) + '">' + escapeHtml(store.emoji || "S") + "</span>" +
            '<span class="suggest-text"><span class="suggest-name">' + escapeHtml(store.name) + '</span><span class="suggest-meta">Store · ' + store.count + " product" + (store.count === 1 ? "" : "s") + (store.categoryList.length ? " · " + escapeHtml(store.categoryList.slice(0, 2).join(", ")) : "") + "</span></span>" +
            '<span class="suggest-price hero-store-visit">Visit ' + icon("arrow", 12) + "</span></a>";
        }).join("");
      }
      if (currentRole() === "admin") {
        var products = storefrontProducts().filter(function (product) {
          return [product.name, product.brand, product.store, product.category].join(" ").toLowerCase().indexOf(query) !== -1;
        }).slice(0, 6);
        if (products.length) {
          html += '<p class="suggest-label">Products</p>' + products.map(function (product) {
            return '<a class="suggest-item" href="' + productHref(product) + '">' +
              '<img src="' + productImage(product, 1) + '" alt="" width="44" height="44">' +
              '<span class="suggest-text"><span class="suggest-name">' + escapeHtml(product.name) + '</span><span class="suggest-meta">' + escapeHtml(product.store) + " · " + escapeHtml(product.category) + "</span></span>" +
              '<span class="suggest-price">' + money(product.price) + "</span></a>";
          }).join("");
        }
      }
      if (!html) {
        html = '<p class="suggest-empty">' + (currentRole() === "admin" ? "No stores or products match" : "No stores match") + " “" + escapeHtml(raw) + "”. Try a store name such as NovaTech or Hearth &amp; Home.</p>";
      }
      box.innerHTML = html;
      box.hidden = false;
      input.setAttribute("aria-expanded", "true");
    }

    input.addEventListener("input", render);
    input.addEventListener("search", render);
    input.addEventListener("focus", function () { if (input.value.trim()) render(); });
    input.addEventListener("keydown", function (event) { if (event.key === "Escape") { close(); input.blur(); } });
    form.addEventListener("submit", function (event) {
      var query = input.value.trim();
      if (!query) { event.preventDefault(); return; }
      var recent = read(RECENT_KEY, []);
      recent = [query].concat(recent.filter(function (term) { return term !== query; })).slice(0, 5);
      write(RECENT_KEY, recent);
    });
    document.addEventListener("click", function (event) {
      if (!form.contains(event.target)) close();
    });
    function refreshIfOpen() {
      if (box.hidden || !input.value.trim()) return;
      render();
    }
    window.addEventListener("drm:sync", refreshIfOpen);
    window.addEventListener("drm:sync-ready", refreshIfOpen);
    window.addEventListener("storage", function (event) {
      var key = event && event.key ? String(event.key) : "";
      if (!key || key === "dollarama-preview-registered-users" || key.indexOf("dollarama-preview-role-overrides") === 0 || key.indexOf("dollarama-preview-seller-application") === 0 || key.indexOf("dollarama-preview-store-profile") === 0 || key.indexOf("dollarama-preview-seller-catalog") === 0) refreshIfOpen();
    });
  }

  function renderHome() {
    // The landing page is intentionally limited to the official Dollarama-style
    // hero, trust strip, testimonials, careers and store-finder blocks. No
    // product listings or category grids are rendered here.
    initHeroSearch();
    syncHomeSellerButtons();
    var testimonialMount = $("#testimonials-grid");
    if (testimonialMount) {
      testimonialMount.innerHTML = (window.TESTIMONIALS || []).map(function (item) {
        return '<figure class="testimonial reveal"><span class="stars" aria-hidden="true">' + stars(item.rating) + "</span>" +
          '<blockquote>“' + escapeHtml(item.text) + '”</blockquote>' +
          '<figcaption>' + escapeHtml(item.name) + " · " + escapeHtml(item.location) + "</figcaption></figure>";
      }).join("");
    }
    revealAll();
  }

  function startCountdown() {
    var nodes = $$("[data-countdown]");
    if (!nodes.length) return;
    var end = new Date();
    end.setHours(23, 59, 59, 999);
    function tick() {
      var left = Math.max(0, end.getTime() - Date.now());
      var hours = Math.floor(left / 3600000);
      var minutes = Math.floor((left % 3600000) / 60000);
      var seconds = Math.floor((left % 60000) / 1000);
      nodes.forEach(function (node) {
        node.textContent = String(hours).padStart(2, "0") + ":" + String(minutes).padStart(2, "0") + ":" + String(seconds).padStart(2, "0");
      });
    }
    tick();
    setInterval(tick, 1000);
  }

  /* ── shop ───────────────────────────────────────── */
  var shopLimit = 8;

  function initShopFilters() {
    var params = new URLSearchParams(location.search);
    var category = $("#shop-cat");
    var brand = $("#shop-brand");
    var color = $("#shop-color");
    var size = $("#shop-size");
    var stock = $("#shop-stock");
    var minInput = $("#shop-min");
    var maxInput = $("#shop-max");
    if (!category) return;

    function populateOptions(values) {
      values = values || {};
      var all = storefrontProducts();
      var catMap = {};
      var catList = [];
      (CATEGORIES || []).forEach(function (item) {
        if (!item || !item.slug || catMap[item.slug]) return;
        catMap[item.slug] = item.name;
        catList.push({ slug: item.slug, name: item.name });
      });
      all.forEach(function (product) {
        var slug = product.categorySlug || storeSlugify(product.category);
        if (!slug || catMap[slug]) return;
        catMap[slug] = product.category || slug;
        catList.push({ slug: slug, name: product.category || slug });
      });
      var currentCategory = values.category !== undefined ? values.category : category.value;
      category.innerHTML = '<option value="">All categories</option>' + catList.map(function (item) {
        return '<option value="' + escapeHtml(item.slug) + '">' + escapeHtml(item.name) + "</option>";
      }).join("");
      category.value = catMap[currentCategory] ? currentCategory : "";

      function fillSelect(select, placeholder, list, current) {
        if (!select) return;
        select.innerHTML = '<option value="">' + placeholder + "</option>" + list.map(function (name) {
          return '<option value="' + escapeHtml(name) + '">' + escapeHtml(name) + "</option>";
        }).join("");
        select.value = list.indexOf(current) !== -1 ? current : "";
      }
      var brands = Array.from(new Set(all.map(function (product) { return product.brand; }).filter(Boolean))).sort();
      fillSelect(brand, "All brands", brands, values.brand !== undefined ? values.brand : (brand ? brand.value : ""));
      var colors = Array.from(new Set(all.reduce(function (list, product) { return list.concat(product.colors || []); }, []).filter(Boolean))).sort();
      fillSelect(color, "Any colour", colors, values.color !== undefined ? values.color : (color ? color.value : ""));
      var sizes = Array.from(new Set(all.reduce(function (list, product) { return list.concat(product.sizes || []); }, []).filter(Boolean))).sort();
      fillSelect(size, "Any size", sizes, values.size !== undefined ? values.size : (size ? size.value : ""));
    }

    var search = $("#shop-q");
    var sort = $("#shop-sort");
    var wishFilter = $("#wish-filter");
    if (search) search.value = params.get("q") || "";
    populateOptions({
      category: params.get("cat") || "",
      brand: params.get("brand") || "",
      color: params.get("color") || "",
      size: params.get("size") || ""
    });
    if (stock) stock.value = params.get("stock") || "";
    if (minInput) minInput.value = params.get("min") || "";
    if (maxInput) maxInput.value = params.get("max") || "";
    if (sort) sort.value = params.get("sort") || "featured";
    if (wishFilter) wishFilter.setAttribute("aria-pressed", String(params.get("wishlist") === "1"));

    var currencyCode = read(CURRENCY_KEY, "USD");
    var minLabel = $('label[for="shop-min"]');
    var maxLabel = $('label[for="shop-max"]');
    if (minLabel) minLabel.textContent = "Min price (" + currencyCode + ")";
    if (maxLabel) maxLabel.textContent = "Max price (" + currencyCode + ")";

    ["#shop-q", "#shop-cat", "#shop-brand", "#shop-color", "#shop-size", "#shop-sort", "#shop-min", "#shop-max", "#shop-stock"].forEach(function (selector) {
      var input = $(selector);
      if (!input) return;
      input.addEventListener("input", function () { renderShop(true); });
      input.addEventListener("change", function () { renderShop(true); });
    });
    if (wishFilter) {
      wishFilter.addEventListener("click", function () {
        wishFilter.setAttribute("aria-pressed", String(wishFilter.getAttribute("aria-pressed") !== "true"));
        renderShop(true);
      });
    }
    var clear = $("#clear-filters");
    if (clear) {
      clear.addEventListener("click", function () {
        ["#shop-q", "#shop-cat", "#shop-brand", "#shop-color", "#shop-size", "#shop-min", "#shop-max", "#shop-stock"].forEach(function (selector) {
          var input = $(selector);
          if (input) input.value = "";
        });
        if (sort) sort.value = "featured";
        if (wishFilter) wishFilter.setAttribute("aria-pressed", "false");
        renderShop(true);
      });
    }
    var loadMore = $("#load-more");
    if (loadMore) loadMore.addEventListener("click", function () { shopLimit += 8; renderShop(false); });

    // Seller storefront data arrives asynchronously from Supabase; rebuild the
    // filter lists and results when store profiles / catalogs sync in.
    var refreshTimer = null;
    function scheduleRefresh() {
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(function () {
        refreshTimer = null;
        populateOptions();
        renderShop(false);
      }, 60);
    }
    window.addEventListener("drm:sync", scheduleRefresh);
    window.addEventListener("drm:sync-ready", scheduleRefresh);
    window.addEventListener("storage", function (event) {
      var key = event && event.key ? String(event.key) : "";
      if (!key || key === "dollarama-preview-registered-users" || key.indexOf("dollarama-preview-role-overrides") === 0 || key.indexOf("dollarama-preview-seller-application") === 0 || key.indexOf("dollarama-preview-store-profile") === 0 || key.indexOf("dollarama-preview-seller-catalog") === 0) scheduleRefresh();
    });

    renderShop(true);
  }

  function renderShopStoreBanner(matchedStores) {
    var banner = $("#shop-store-banner");
    var head = document.querySelector("#main .page-head");
    var store = matchedStores && matchedStores[0];
    if (banner) {
      if (!store) {
        banner.hidden = true;
        banner.innerHTML = "";
      } else {
        var count = Number(store.count) || 0;
        var kind = store.source === "seller" ? "Independent seller store" : "DOLLARAMA catalogue store";
        var meta = kind + " · " + count + " product" + (count === 1 ? "" : "s") + (store.tagline ? " · " + store.tagline : "");
        banner.innerHTML =
          '<div class="store-banner-main">' +
            '<span class="store-banner-avatar" aria-hidden="true">' + escapeHtml(String(store.emoji || "S").slice(0, 2)) + "</span>" +
            '<div class="store-banner-copy">' +
              '<p class="eyebrow">' + (store.source === "seller" ? "Seller store" : "Store") + "</p>" +
              '<h2 class="store-banner-name display"><mark class="store-name-highlight">' + escapeHtml(store.name) + "</mark></h2>" +
              '<p class="store-banner-meta">' + escapeHtml(meta) + "</p>" +
            "</div>" +
            '<div class="store-banner-actions">' +
              '<a class="btn btn-dark btn-sm store-message-btn" id="shop-message-seller" href="' + escapeHtml(storeMessageHref(store)) + '">' + icon("message", 15) + " Message seller</a>" +
            "</div>" +
          "</div>";
        banner.hidden = false;
      }
    }
    if (head) head.hidden = !!store;
    document.title = store ? (store.name + " · DOLLARAMA") : "Shop all products - DOLLARAMA";
  }

  function renderShop(reset) {
    var grid = $("#shop-grid");
    if (!grid) return;
    if (reset) shopLimit = 8;
    var rawQuery = (($("#shop-q") || {}).value || "").trim();
    var query = rawQuery.toLowerCase();
    var matchedStores = query ? storesForQuery(query) : [];
    renderShopStoreBanner(matchedStores);
    if (currentRole() !== "admin" && !matchedStores.length) {
      grid.innerHTML = "";
      var sk = $("#shop-skeleton"); if (sk) sk.hidden = true;
      var em = $("#shop-empty"); if (em) { em.hidden = false; em.innerHTML = '<p class="empty-title">Products are not available right now.</p><p class="small muted">Please check back later, or search for a store from the home page.</p>'; }
      var cn = $("#shop-count"); if (cn) cn.textContent = "0 products";
      var sh = $("#shop-shown"); if (sh) sh.textContent = "Showing 0 of 0";
      var lm = $("#load-more"); if (lm) lm.hidden = true;
      return;
    }
    var category = (($("#shop-cat") || {}).value || "");
    var brand = (($("#shop-brand") || {}).value || "");
    var color = (($("#shop-color") || {}).value || "");
    var size = (($("#shop-size") || {}).value || "");
    var stockOnly = (($("#shop-stock") || {}).value || "") === "in";
    var rawMin = (($("#shop-min") || {}).value || "").trim();
    var rawMax = (($("#shop-max") || {}).value || "").trim();
    var currencyRate = ((SITE.currencies || {})[currentCurrency()] || {}).rate || 1;
    var minNumber = Number(rawMin);
    var maxNumber = Number(rawMax);
    var min = rawMin && isFinite(minNumber) ? Math.round(minNumber * 100 / currencyRate) : 0;
    var max = rawMax && isFinite(maxNumber) ? Math.round(maxNumber * 100 / currencyRate) : 0;
    var sort = (($("#shop-sort") || {}).value || "featured");
    var wishOnly = ($("#wish-filter") || { getAttribute: function () { return "false"; } }).getAttribute("aria-pressed") === "true";

    // Static catalogue plus every seller's listed products. A store search
    // ("shop.html?q=Azmat mart") matches on product.store so all of that
    // store's listings are shown, including items priced/stocked by the seller.
    var storeMatchIds = {};
    matchedStores.forEach(function (store) { storeMatchIds[store.id] = true; });
    var results = storefrontProducts().filter(function (product) {
      var haystack = [product.name, product.brand, product.store, product.category].join(" ").toLowerCase();
      return (!query || haystack.indexOf(query) !== -1 || storeMatchIds[product._storeId]) &&
        (!category || product.categorySlug === category) &&
        (!brand || product.brand === brand) &&
        (!color || (product.colors || []).indexOf(color) !== -1) &&
        (!size || (product.sizes || []).indexOf(size) !== -1) &&
        (!stockOnly || product.stock > 0) &&
        (!min || product.price >= min) &&
        (!max || product.price <= max) &&
        (!wishOnly || wishlist.has(product.id));
    });

    if (sort === "price-asc") results.sort(function (a, b) { return a.price - b.price; });
    else if (sort === "price-desc") results.sort(function (a, b) { return b.price - a.price; });
    else if (sort === "rating") results.sort(function (a, b) { return b.rating - a.rating; });
    else if (sort === "newest") results.sort(function (a, b) { return b.id - a.id; });
    else if (sort === "discount") results.sort(function (a, b) { return discountPercent(b) - discountPercent(a); });
    else if (sort === "popularity") results.sort(function (a, b) { return b.reviews - a.reviews; });

    var visible = results.slice(0, shopLimit);
    grid.innerHTML = visible.map(productCard).join("");
    var skeleton = $("#shop-skeleton");
    if (skeleton) skeleton.hidden = true;
    var empty = $("#shop-empty");
    if (empty) {
      empty.innerHTML = results.length === 0 && matchedStores.length
        ? '<div class="big" aria-hidden="true">🏪</div><h2>No products in this store yet</h2><p>' + escapeHtml(matchedStores[0].name) + " hasn&rsquo;t listed any products that match these filters.</p>"
        : '<div class="big" aria-hidden="true">404</div><h2>Nothing on this shelf</h2><p>Try a different search or category. Wishlist-only mode hides products you haven&rsquo;t saved.</p><a class="btn btn-outline btn-sm" href="shop.html" style="margin-top:.8rem">Clear filters</a>';
      empty.hidden = results.length > 0;
    }
    var count = $("#shop-count");
    if (count) {
      var storeLabel = matchedStores.length ? matchedStores[0].name + " · " : "";
      count.textContent = storeLabel + results.length + " product" + (results.length === 1 ? "" : "s") + (wishOnly ? " in your wishlist" : "");
    }
    var shown = $("#shop-shown");
    if (shown) shown.textContent = "Showing " + visible.length + " of " + results.length;
    var loadMore = $("#load-more");
    if (loadMore) loadMore.hidden = visible.length >= results.length;

    var params = new URLSearchParams();
    if (rawQuery) params.set("q", rawQuery);
    if (category) params.set("cat", category);
    if (brand) params.set("brand", brand);
    if (color) params.set("color", color);
    if (size) params.set("size", size);
    if (stockOnly) params.set("stock", "in");
    if (min) params.set("min", rawMin);
    if (max) params.set("max", rawMax);
    if (sort !== "featured") params.set("sort", sort);
    if (wishOnly) params.set("wishlist", "1");
    var next = "shop.html" + (params.toString() ? "?" + params.toString() : "");
    try { history.replaceState(null, "", next); } catch (error) { /* file:// may block this */ }
    revealAll(grid);
  }

  /* ── product ────────────────────────────────────── */
  function currentProduct() {
    var params = new URLSearchParams(location.search);
    var id = Number(params.get("id"));
    var seller = String(params.get("seller") || "").trim();
    if (seller) {
      var listing = findSellerListing(id, seller);
      if (listing) return listing;
    }
    return PRODUCTS.find(function (item) { return item.id === id; }) || PRODUCTS[0];
  }

  function productReviews(productId) {
    var seeded = (window.REVIEWS || []).filter(function (review) { return review.productId === productId; });
    var local = read(REVIEWS_KEY, []).filter(function (review) { return review.productId === productId; });
    return seeded.concat(local);
  }

  function renderProduct() {
    var mount = $("#product-detail");
    if (!mount || !PRODUCTS.length) return;
    var product = currentProduct();
    recordViewed(product.id);
    var off = discountPercent(product);
    document.title = product.name + " · DOLLARAMA";
    var metaOgTitle = $('meta[property="og:title"]');
    var metaOgDesc = $('meta[property="og:description"]');
    var metaTwTitle = $('meta[name="twitter:title"]');
    var metaTwDesc = $('meta[name="twitter:description"]');
    if (metaOgTitle) metaOgTitle.setAttribute("content", product.name + " · DOLLARAMA");
    if (metaTwTitle) metaTwTitle.setAttribute("content", product.name + " · DOLLARAMA");
    if (metaOgDesc) metaOgDesc.setAttribute("content", product.description);
    if (metaTwDesc) metaTwDesc.setAttribute("content", product.description);
    var crumb = $("#crumb-name");
    if (crumb) crumb.textContent = product.name;
    var crumbCat = $("#crumb-cat");
    if (crumbCat) { crumbCat.textContent = product.category; crumbCat.href = "shop.html?q=" + encodeURIComponent(product.category); }
    var related = PRODUCTS.filter(function (item) { return item.id !== product.id; })
      .sort(function (a, b) {
        return ((b.categorySlug === product.categorySlug) - (a.categorySlug === product.categorySlug)) || (b.rating - a.rating);
      }).slice(0, 4);
    var bundle = PRODUCTS.filter(function (item) { return item.id !== product.id; }).slice(0, 2);
    var reviews = productReviews(product.id);
    var reviewSummary = ratingSummary(product);
    var average = reviewSummary.rating;
    var totalReviews = reviewSummary.count;
    var delivery = new Date(Date.now() + 5 * 86400000);

    mount.innerHTML =
      '<div class="product-layout">' +
        "<div>" +
          '<div class="gallery-main" id="gallery-main" style="--hue:' + product.hue + '">' +
            '<button type="button" class="zoom-btn" id="zoom-btn" aria-label="Zoom product image"><img id="gallery-img" src="' + productImage(product, 1) + '" alt="' + escapeHtml(product.name) + '" width="600" height="600"></button>' +
          "</div>" +
          '<div class="gallery-thumbs" role="group" aria-label="Product images">' +
            [1, 2, 3].map(function (index) {
              return '<button type="button" class="gallery-thumb" data-thumb="' + index + '" aria-pressed="' + (index === 1) + '" aria-label="View image ' + index + '"><img src="' + productImage(product, index) + '" alt="" width="600" height="600"></button>';
            }).join("") +
          "</div>" +
          '<div class="pd-facts" style="margin-top:1.1rem">' +
            '<p class="pd-fact">' + icon("shield", 15) + " Buyer protection on every order</p>" +
            '<p class="pd-fact">' + icon("truck", 15) + " Free standard shipping over " + money(SITE.freeShipping || 5000) + "</p>" +
            '<p class="pd-fact">' + icon("refresh", 15) + " 30-day returns, seller-paid if faulty</p>" +
            '<p class="pd-fact">' + icon("clock", 15) + " Estimated delivery " + delivery.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) + "</p>" +
          "</div>" +
        "</div>" +
        "<div>" +
          '<a class="pd-store" href="shop.html?q=' + encodeURIComponent(product.store) + '">' + icon("store", 14) + " " + escapeHtml(product.store) + "</a>" +
          '<h1 class="pd-title display" id="pd-title">' + escapeHtml(product.name) + "</h1>" +
          '<p class="small muted" style="margin-top:.2rem">by ' + escapeHtml(product.brand) + " · " + escapeHtml(product.category) + "</p>" +
          '<div class="pd-rating"><span class="stars" aria-hidden="true">' + stars(average) + "</span><span>" + average.toFixed(1) + " out of 5 · " + reviewCountLabel(totalReviews) + "</span></div>" +
          '<div class="pd-price"><span class="now" id="pd-price">' + money(product.price) + "</span>" +
            (product.compareAt ? '<span class="was">' + money(product.compareAt) + "</span>" : "") +
            (off ? '<span class="badge badge-green">Save ' + off + "%</span>" : "") +
          "</div>" +
          '<p class="pd-desc">' + escapeHtml(product.description) + "</p>" +
          '<p class="small" style="margin-top:.5rem"><span class="badge ' + (product.stock > 0 ? "badge-green" : "badge-yellow") + '">' + (product.stock > 0 ? "In stock · " + product.stock + " available" : (product._sellerListing ? "On demand" : "Out of stock")) + "</span></p>" +
          ((product.colors || []).length ? '<div class="variant-group"><p class="variant-label">Colour</p><div class="chip-row" data-variant="color">' + product.colors.map(function (color, index) {
            return '<button type="button" class="chip" data-value="' + escapeHtml(color) + '" aria-pressed="' + (index === 0) + '">' + escapeHtml(color) + "</button>";
          }).join("") + "</div></div>" : "") +
          ((product.sizes || []).length ? '<div class="variant-group"><p class="variant-label">Size / model</p><div class="chip-row" data-variant="size">' + product.sizes.map(function (size, index) {
            return '<button type="button" class="chip" data-value="' + escapeHtml(size) + '" aria-pressed="' + (index === 0) + '">' + escapeHtml(size) + "</button>";
          }).join("") + "</div></div>" : "") +
          '<p class="small muted" id="variant-summary" style="margin-top:.5rem"></p>' +
          '<div class="pd-buy">' +
            '<div class="qty" role="group" aria-label="Quantity">' +
              '<button type="button" data-qty="-1" aria-label="Decrease quantity">−</button>' +
              '<output id="pd-qty" aria-live="polite">1</output>' +
              '<button type="button" data-qty="1" aria-label="Increase quantity">+</button>' +
            "</div>" +
            '<button type="button" class="btn btn-dark" id="pd-add">' + icon("bag", 15) + " Add to cart</button>" +
            '<button type="button" class="btn btn-primary" id="pd-buy">Buy now</button>' +
            '<button type="button" class="btn btn-outline" id="pd-wish" aria-pressed="' + wishlist.has(product.id) + '">' + icon("heart", 15) + " " + (wishlist.has(product.id) ? "Saved" : "Save") + "</button>" +
          "</div>" +
          '<div class="details">' +
            "<details open><summary>Product specifications</summary><div class=\"details-body\"><table class=\"spec-table\"><tbody>" +
              "<tr><th>Brand</th><td>" + escapeHtml(product.brand) + "</td></tr>" +
              "<tr><th>Category</th><td>" + escapeHtml(product.category) + "</td></tr>" +
              "<tr><th>SKU</th><td>DRM-" + product.id + "-01</td></tr>" +
              "<tr><th>Sold by</th><td>" + escapeHtml(product.store) + "</td></tr>" +
              "<tr><th>Stock</th><td>" + (product.stock > 0 ? product.stock + " available" : (product._sellerListing ? "On demand" : "Out of stock")) + "</td></tr>" +
              "<tr><th>Shipping</th><td>Tracked, 3–6 business days</td></tr>" +
            "</tbody></table></div></details>" +
            "<details><summary>Shipping &amp; delivery</summary><div class=\"details-body\">Standard delivery is 3–6 business days and free over " + money(SITE.freeShipping || 5000) + "; otherwise " + money(shippingCost(product.price)) + ". Express is 1–3 business days. Each seller ships their own items, so a multi-store order can arrive in separate parcels. Estimated delivery: " + delivery.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }) + ".</div></details>" +
            "<details><summary>Returns &amp; refunds</summary><div class=\"details-body\">Most items can be returned within 30 days of delivery, unused and in original packaging. If an item arrives faulty or incorrect, the seller covers return shipping. Refunds are issued as described in Returns &amp; refunds.</div></details>" +
          "</div>" +
        "</div>" +
      "</div>" +
      '<section class="section"><div class="section-head"><div><h2 class="display">Frequently bought together</h2><p>Add the set to your cart in one click.</p></div></div>' +
        '<div class="fbt-card"><div class="fbt-items">' +
          [product].concat(bundle).map(function (item, index) {
            return '<label class="fbt-item"><input type="checkbox" data-bundle="' + item.id + '"' + (index === 0 && item._sellerListing && item.sellerEmail ? ' data-bundle-seller="' + escapeHtml(item.sellerEmail) + '"' : "") + (index === 0 ? " checked disabled" : " checked") + ">" +
              '<img src="' + productImage(item, 1) + '" alt="" width="600" height="600">' +
              '<span><span class="fbt-name">' + escapeHtml(item.name) + '</span><span class="fbt-price">' + money(item.price) + "</span></span></label>" +
              (index < 2 ? '<span class="fbt-plus" aria-hidden="true">+</span>' : "");
          }).join("") +
        '</div><div class="fbt-total"><span>Bundle total</span><strong id="fbt-total">' + money([product].concat(bundle).reduce(function (sum, item) { return sum + item.price; }, 0)) + '</strong><button type="button" class="btn btn-dark btn-sm" id="fbt-add">Add bundle to cart</button></div></div></section>' +
      '<section class="section" id="reviews"><div class="section-head"><div><h2 class="display">Customer reviews</h2><p>' + average.toFixed(1) + " out of 5 · " + reviewCountLabel(totalReviews) + " · only verified buyers can write a review.</p></div></div>" +
        '<div class="reviews-layout"><div class="review-list" id="review-list">' +
          (reviews.length === 0
            ? '<p class="small muted">No written reviews yet — ratings reflect verified buyers. Be the first to share one.</p>'
            : (reviews.length < totalReviews ? '<p class="small muted">Showing ' + reviews.length + " written review" + (reviews.length === 1 ? "" : "s") + " of " + totalReviews + " verified ratings.</p>" : "") +
              reviews.map(function (review) {
                return '<article class="review-card"><div class="review-head"><span class="review-avatar">' + escapeHtml(review.author.slice(0, 1)) + '</span><span><span class="review-author">' + escapeHtml(review.author) + "</span>" +
                  '<span class="review-date">' + escapeHtml(review.date) + (review.verified ? " · Verified purchase" : " · Customer review") + "</span></span>" +
                  '<span class="stars" aria-hidden="true" style="margin-left:auto">' + stars(review.rating) + "</span></div>" +
                  (review.title ? '<p class="review-title">' + escapeHtml(review.title) + "</p>" : "") +
                  '<p class="review-body">' + escapeHtml(review.body) + "</p></article>";
              }).join("")) +
          "</div>" +
        '<form class="review-form" id="review-form"><h3>Write a review</h3><p class="small muted">Share your experience with other shoppers.</p>' +
          '<div class="rating-input" role="radiogroup" aria-label="Rating">' + [1, 2, 3, 4, 5].map(function (n) {
            return '<button type="button" role="radio" aria-checked="' + (n === 5) + '" data-rate="' + n + '" aria-label="' + n + ' star' + (n === 1 ? "" : "s") + '">★</button>';
          }).join("") + "</div>" +
          '<label class="label" for="review-title">Title</label><input class="input" id="review-title" maxlength="120" placeholder="What stood out?">' +
          '<label class="label" for="review-body">Your review</label><textarea class="textarea" id="review-body" rows="4" maxlength="2000" placeholder="What did you like or dislike?" required></textarea>' +
          '<button class="btn btn-dark btn-sm" type="submit">Submit review</button>' +
        "</form></div></section>" +
      '<section class="section"><div class="section-head"><div><h2 class="display">You may also like</h2><p>More from independent DOLLARAMA stores.</p></div><a class="link-arrow" href="shop.html">Browse all ' + icon("arrow", 12) + "</a></div>" +
        '<div class="product-grid">' + related.map(productCard).join("") + "</div></section>" +
      '<section class="section"><div class="seller-strip"><span class="seller-avatar" style="--hue:' + product.hue + '">' + product.emoji + "</span>" +
        '<div><p class="seller-name">' + escapeHtml(product.store) + '</p><p class="seller-meta">Independent seller · ships from the ' + (countryConfig().label === "United States" ? "US" : countryConfig().label) + "</p></div>" +
        '<a class="btn btn-outline btn-sm" href="shop.html?q=' + encodeURIComponent(product.store) + '">Visit store</a>' +
        '<a class="btn btn-dark btn-sm" href="' + escapeHtml(storeMessageHref({ source: product._sellerListing && product.sellerEmail ? "seller" : "static", sellerEmail: product.sellerEmail || "", slug: product.storeSlug })) + '">' + icon("message", 14) + ' Message seller</a></div></section>';

    var quantity = 1;
    var output = $("#pd-qty");
    var maxQty = product._sellerListing && !(Number(product.stock) > 0) ? 99 : Math.max(1, Number(product.stock) || 1);
    $$("[data-qty]", mount).forEach(function (button) {
      button.addEventListener("click", function () {
        quantity = Math.max(1, Math.min(maxQty, quantity + Number(button.dataset.qty)));
        output.textContent = String(quantity);
      });
    });

    function selectedVariant() {
      var parts = [];
      $$("[data-variant]", mount).forEach(function (group) {
        var active = $("[aria-pressed='true']", group);
        if (active) parts.push(active.dataset.value);
      });
      return parts.join(" / ");
    }
    function updateVariantSummary() {
      var summary = $("#variant-summary");
      if (summary) summary.textContent = "Selected: " + (selectedVariant() || "default option");
    }
    $$("[data-variant] .chip", mount).forEach(function (chip) {
      chip.addEventListener("click", function () {
        $$(".chip", chip.parentElement).forEach(function (other) { other.setAttribute("aria-pressed", "false"); });
        chip.setAttribute("aria-pressed", "true");
        updateVariantSummary();
      });
    });
    updateVariantSummary();

    $("#pd-add").addEventListener("click", function () { addToCart(product.id, quantity, selectedVariant(), product.sellerEmail || ""); });
    $("#pd-buy").addEventListener("click", function () {
      addToCart(product.id, quantity, selectedVariant(), product.sellerEmail || "");
      location.href = "checkout.html";
    });
    $("#pd-wish").addEventListener("click", function () { toggleWish(product.id); });

    $$("[data-thumb]", mount).forEach(function (thumb) {
      thumb.addEventListener("click", function () {
        $$("[data-thumb]", mount).forEach(function (other) { other.setAttribute("aria-pressed", "false"); });
        thumb.setAttribute("aria-pressed", "true");
        var index = Number(thumb.dataset.thumb);
        $("#gallery-img").src = productImage(product, index);
      });
    });
    $("#zoom-btn").addEventListener("click", function () {
      var dialog = $("#zoom-dialog");
      if (!dialog) {
        dialog = document.createElement("dialog");
        dialog.id = "zoom-dialog";
        dialog.className = "preview-dialog zoom-dialog";
        document.body.appendChild(dialog);
      }
      dialog.innerHTML = '<div class="dialog-body"><div class="zoom-inner"><img src="' + $("#gallery-img").src + '" alt="' + escapeHtml(product.name) + '"></div>' +
        '<div class="dialog-actions"><button type="button" class="btn btn-dark btn-sm" data-dialog-close>Close</button></div></div>';
      $("[data-dialog-close]", dialog).addEventListener("click", function () { dialog.close(); });
      if (typeof dialog.showModal === "function") dialog.showModal();
    });

    var bundleTotal = $("#fbt-total");
    function bundleProduct(box) {
      if (box.dataset.bundleSeller) {
        var listing = findSellerListing(Number(box.dataset.bundle), box.dataset.bundleSeller);
        if (listing) return listing;
      }
      return PRODUCTS.find(function (p) { return p.id === Number(box.dataset.bundle); });
    }
    function updateBundle() {
      var total = $$("[data-bundle]", mount).filter(function (box) { return box.checked; }).reduce(function (sum, box) {
        var item = bundleProduct(box);
        return sum + (item ? item.price : 0);
      }, 0);
      if (bundleTotal) bundleTotal.textContent = money(total);
    }
    $$("[data-bundle]", mount).forEach(function (box) { box.addEventListener("change", updateBundle); });
    $("#fbt-add").addEventListener("click", function () {
      $$("[data-bundle]", mount).filter(function (box) { return box.checked; }).forEach(function (box) { addToCart(Number(box.dataset.bundle), 1, null, box.dataset.bundleSeller || ""); });
    });

    var selectedRating = 5;
    $$("[data-rate]", mount).forEach(function (button) {
      button.addEventListener("click", function () {
        selectedRating = Number(button.dataset.rate);
        $$("[data-rate]", mount).forEach(function (other) { other.setAttribute("aria-checked", String(Number(other.dataset.rate) === selectedRating)); });
      });
    });
    var reviewForm = $("#review-form");
    if (reviewForm) {
      reviewForm.addEventListener("submit", function (event) {
        event.preventDefault();
        var body = $("#review-body").value.trim();
        if (body.length < 10) { toast("Write at least a sentence about your experience."); return; }
        var list = read(REVIEWS_KEY, []);
        list.push({
          productId: product.id, author: (currentUser() && currentUser().name) || "You",
          rating: selectedRating, title: $("#review-title").value.trim(), body: body,
          date: new Date().toISOString().slice(0, 10), verified: false
        });
        write(REVIEWS_KEY, list);
        var globalReviews = read("dollarama-preview-all-reviews", []);
        globalReviews.unshift({
          id: Date.now(), product: product.name, author: (currentUser() && currentUser().name) || "You",
          rating: selectedRating, title: $("#review-title").value.trim(), body: body,
          status: "published", date: new Date().toISOString().slice(0, 10)
        });
        write("dollarama-preview-all-reviews", globalReviews);
        toast("Review saved.");
        renderProduct();
        var reviewsSection = $("#reviews");
        if (reviewsSection) reviewsSection.scrollIntoView({ behavior: "smooth" });
      });
    }

    revealAll(mount);
  }

  /* ── cart ───────────────────────────────────────── */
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
      if (summary) summary.innerHTML = "";
      return;
    }
    if (layout) layout.hidden = false;
    if (empty) empty.hidden = true;

    list.innerHTML = entries.map(function (entry) {
      var product = entry.product;
      return '<li class="cart-item">' +
        '<a class="cart-art" href="' + productHref(product) + '" aria-label="' + escapeHtml(product.name) + '"><img src="' + productImage(product, 1) + '" alt="" loading="lazy" width="600" height="600"></a>' +
        '<div><h3><a href="' + productHref(product) + '">' + escapeHtml(product.name) + "</a></h3>" +
          '<p class="meta">' + escapeHtml(product.store) + " · " + money(product.price) + " each</p>" +
          (entry.variant ? '<p class="meta">Option: ' + escapeHtml(entry.variant) + ' · <a class="link-inline" href="' + productHref(product) + '">Change</a></p>' : "") +
          '<div class="row"><div class="qty"><button type="button" data-cart-key="' + escapeHtml(entry.key) + '" data-delta="-1" aria-label="Decrease quantity">−</button><output>' + entry.qty + '</output><button type="button" data-cart-key="' + escapeHtml(entry.key) + '" data-delta="1" aria-label="Increase quantity">+</button></div>' +
            '<button type="button" class="link-danger" data-cart-remove="' + escapeHtml(entry.key) + '">Remove</button></div>' +
        "</div>" +
        '<p class="line-total">' + money(product.price * entry.qty) + "</p>" +
      "</li>";
    }).join("");

    var subtotal = cartSubtotal();
    var result = couponResult(subtotal);
    var shipping = result.freeShipping ? 0 : shippingCost(subtotal);
    var discounted = Math.max(0, subtotal - result.discount);
    var total = discounted + shipping;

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
        '<div class="summary-row"><span>Shipping (' + escapeHtml(countryConfig().label) + ")</span><span>" + (shipping === 0 ? "Free" : money(shipping)) + "</span></div>" +
        '<div class="summary-row total"><span>Estimated total</span><span>' + money(total) + "</span></div>" +
      "</div>" +
      '<a class="btn btn-primary btn-block" href="checkout.html" style="margin-top:.8rem">Proceed to checkout</a>' +
      '<p class="checkout-note">' + icon("lock", 11) + " Shipping is estimated and confirmed at checkout.</p>";

    $$("[data-cart-key]", list).forEach(function (button) {
      button.addEventListener("click", function () {
        var key = button.dataset.cartKey;
        setCartQty(key, (cart[key] ? cart[key].qty : 0) + Number(button.dataset.delta));
      });
    });
    $$("[data-cart-remove]", list).forEach(function (button) {
      button.addEventListener("click", function () { setCartQty(button.dataset.cartRemove, 0); });
    });
    $("#coupon-apply").addEventListener("click", function () {
      var code = $("#coupon-input").value.trim().toUpperCase();
      if (!code) { coupon = null; write(COUPON_KEY, null); renderCart(); return; }
      var found = COUPONS.some(function (item) { return item.code === code; });
      if (!found) { toast("That code isn't valid."); return; }
      coupon = code;
      write(COUPON_KEY, coupon);
      renderCart();
      toast("Coupon " + code + " saved.");
    });
  }

  /* ── wishlist page ──────────────────────────────── */
  function renderWishlist() {
    var mount = $("#wishlist-grid");
    if (!mount) return;
    var items = Array.from(wishlist).map(function (id) {
      return PRODUCTS.find(function (product) { return product.id === id; });
    }).filter(Boolean);
    mount.innerHTML = items.map(productCard).join("");
    var empty = $("#wishlist-empty");
    if (empty) empty.hidden = items.length > 0;
    var count = $("#wishlist-count");
    if (count) count.textContent = items.length + " saved item" + (items.length === 1 ? "" : "s");
    var clear = $("#wishlist-clear");
    if (clear) {
      clear.hidden = items.length === 0;
      clear.addEventListener("click", function () {
        wishlist.clear();
        saveWishlist();
        renderWishlist();
        toast("Wishlist cleared.");
      });
    }
    revealAll(mount);
  }

  /* ── share ──────────────────────────────────────── */
  /* ── live chat ──────────────────────────────────── */
  var LIVE_CHAT_KEY = "dollarama-preview-live-chat";
  var CHAT_GUEST_KEY = "dollarama-preview-chat-guest";
  var chatTimer = null;

  function chatIdentity() {
    if (user && user.email) {
      return { thread: String(user.email).toLowerCase(), name: user.name || user.email, email: user.email };
    }
    var guest = read(CHAT_GUEST_KEY, null);
    if (!guest) {
      guest = { id: "guest-" + Math.random().toString(36).slice(2, 8), name: "Guest shopper", email: "" };
      write(CHAT_GUEST_KEY, guest);
    }
    return { thread: guest.id, name: guest.name, email: guest.email };
  }
  function chatMessages() { return read(LIVE_CHAT_KEY, []); }
  function saveChatMessages(list) { write(LIVE_CHAT_KEY, list); }
  function chatTime(value) {
    var date = new Date(value);
    if (isNaN(date.getTime())) return "";
    return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  function mountLiveChat() {
    if ($("#live-chat-panel") || $("#live-chat-launcher")) return;
    var identity = chatIdentity();
    var launcher = document.createElement("button");
    launcher.type = "button";
    launcher.className = "chat-launcher live-chat-launcher";
    launcher.id = "live-chat-launcher";
    launcher.setAttribute("aria-expanded", "false");
    launcher.innerHTML = '<img src="assets/dollarama-badge.svg" alt="" width="22" height="22" style="display:block;flex:0 0 22px">' + "<span>Live chat</span><span class=\"chat-unread\" id=\"live-chat-badge\" hidden>0</span>";

    var panel = document.createElement("section");
    panel.className = "chat-panel live-chat-panel";
    panel.id = "live-chat-panel";
    panel.setAttribute("aria-label", "Live chat");
    panel.innerHTML =
      '<div class="chat-head"><span class="chat-brand-mark"><img src="assets/dollarama-badge.svg" alt="DOLLARAMA $1" width="36" height="36"></span>' +
        "<div><strong>DOLLARAMA live chat</strong><span>Ask about an order, return or account</span></div>" +
        '<button type="button" id="live-chat-close" aria-label="Close chat">' + icon("close", 14) + "</button></div>" +
      '<div class="chat-log" id="live-chat-log" aria-live="polite"></div>' +
      '<form class="chat-form" id="live-chat-form" style="flex-wrap:wrap;align-items:flex-end">' +
        '<label class="sr-only" for="live-chat-input">Message</label>' +
        '<textarea id="live-chat-input" class="input" rows="2" placeholder="" style="resize:vertical;min-height:2.6rem;max-height:8rem;flex:1 1 10rem"></textarea>' +
        '<div style="display:flex;gap:.35rem;align-items:center">' +
          '<label class="btn btn-outline btn-sm" for="live-chat-attachment" style="cursor:pointer;margin:0;padding:.45rem .6rem;line-height:1" title="Attach image" aria-label="Attach image"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21.44 11.05l-8.49 8.49a5 5 0 01-7.07-7.07l8.49-8.49a3.5 3.5 0 014.95 4.95l-8.49 8.49a2 2 0 01-2.83-2.83l7.78-7.78"/></svg></label>' +
          '<input id="live-chat-attachment" type="file" accept="image/*" class="sr-only">' +
          '<button class="btn btn-dark btn-sm" type="submit">Send</button>' +
        '</div>' +
        '<div id="live-chat-attachment-name" class="small muted" style="width:100%;display:none"></div>' +
      '</form>' +
      '<p class="chat-foot">Your message is sent to our customer service team.</p>';

    document.body.appendChild(launcher);
    document.body.appendChild(panel);

    function linkifyEscaped(escaped) {
      return String(escaped || "").replace(/(https?:\/\/[^\s<]+)/g, function (url) {
        return '<a href="' + url + '" target="_blank" rel="noopener" style="text-decoration:underline;word-break:break-all">' + url + '</a>';
      });
    }
    function chatAttachmentHtml(message) {
      var src = message.attachment || message.image || "";
      if (!src) return "";
      var name = escapeHtml(message.attachmentName || "Attachment");
      return '<div style="margin-top:.35rem"><a href="' + escapeHtml(src) + '" data-open-image="' + escapeHtml(src) + '" title="Open attachment"><img src="' + escapeHtml(src) + '" alt="' + name + '" style="max-width:180px;max-height:140px;border-radius:.55rem;border:1px solid rgba(0,0,0,.08);display:block;object-fit:cover"></a><span class="chat-time" style="display:block;margin-top:.15rem;opacity:.85">' + name + "</span></div>";
    }
    function renderChat(force) {
      var log = $("#live-chat-log");
      if (!log) return;
      try {
      var panel = document.getElementById("live-chat-panel");
      var active = document.activeElement;
      // Don't re-render while the user is interacting with a form inside the log
      // (e.g. seller application form). The chat input is outside the log, so
      // incoming messages can still render while the user is typing a reply.
      if (!force && log && active && log.contains(active)) {
        var tag = (active.tagName || "").toLowerCase();
        if (tag === "input" || tag === "textarea" || tag === "select" || tag === "button" || tag === "label") return;
      }
      if (!force && log.querySelector('[data-chat-seller-form]')) {
        var draftForm = log.querySelector('[data-chat-seller-form]');
        var hasDraft = false;
        (draftForm.querySelectorAll('input,textarea,select') || []).forEach(function (el) {
          if (el.type === 'checkbox') { if (el.checked) hasDraft = true; }
          else if (el.type === 'file') { if (el.files && el.files.length) hasDraft = true; }
          else if ((el.value || '').trim()) hasDraft = true;
        });
        if (hasDraft) return;
      }
      var messages = chatMessages().filter(function (message) { return message.thread === identity.thread; });
      function sellerFormHtml(message) {
        var current = sellerApplicationFor(identity.email);
        var uid = "chat-sa-" + String(message.id || Date.now());
        var countries = Object.keys((SITE && SITE.countries) || {}).sort(function (a, b) {
          var la = ((SITE.countries[a] || {}).label) || a;
          var lb = ((SITE.countries[b] || {}).label) || b;
          return la.localeCompare(lb);
        }).map(function (code) {
          var label = (SITE.countries[code] || {}).label || code;
          return '<option value="' + escapeHtml(label) + '">' + escapeHtml(label) + '</option>';
        }).join("");
        if (current && String(current.email || "").toLowerCase() === String(identity.email || "").toLowerCase()) {
          var status = escapeHtml(current.status || "pending");
          return '<div class="chat-msg"><strong>Seller application form</strong><p style="margin:.35rem 0 0">Application status for <b>' + escapeHtml(current.store || "your store") + '</b>: <b>' + status + '</b>.</p></div>';
        }
        return '<div class="chat-msg" style="max-width:100%">' +
          '<strong>Seller application form</strong>' +
          '<p style="margin:.3rem 0 .6rem">Complete this form to apply as a seller.</p>' +
          '<form class="chat-seller-apply" data-chat-seller-form="' + escapeHtml(String(message.id)) + '" style="display:grid;gap:.45rem">' +
            '<label class="small">Full name<input class="input" name="name" required value="' + escapeHtml((currentUser() && currentUser().name) || identity.name || "") + '"></label>' +
            '<label class="small">Business email<input class="input" name="email" type="email" required value="' + escapeHtml(identity.email || "") + '"></label>' +
            '<label class="small">Phone number<input class="input" name="phone" type="tel" required placeholder="+1 555 000 0000"></label>' +
            '<label class="small">Country<select class="select" name="country">' + countries + '</select></label>' +
            '<label class="small">Store name<input class="input" name="store" maxlength="90" required></label>' +
            '<label class="small">Verification document<select class="select" name="docType"><option>Passport</option><option>Driver\'s license</option><option>ID card</option></select></label>' +
            '<div class="small" style="display:grid;gap:.35rem"><span>Front side picture (optional)</span>' +
              '<div class="upload-card" data-upload-card="chat-front-' + escapeHtml(String(message.id)) + '">' +
                '<input class="upload-input sr-only" id="chat-sa-front-' + escapeHtml(String(message.id)) + '" name="front" type="file" accept="image/png,image/jpeg,image/webp" aria-describedby="chat-sa-front-hint-' + escapeHtml(String(message.id)) + '">' +
                '<label class="upload-drop" for="chat-sa-front-' + escapeHtml(String(message.id)) + '">' +
                  '<span class="upload-thumb-wrap" aria-hidden="true"><img class="upload-thumb" alt=""></span>' +
                  '<span class="upload-glyph" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="4.5" width="19" height="15" rx="2.5"/><circle cx="8.5" cy="11" r="2"/><path d="M5.5 16c.6-1.5 1.8-2.2 3-2.2s2.4.7 3 2.2M14.5 9.5h4M14.5 13h4"/></svg></span>' +
                  '<span class="upload-copy"><span class="upload-title">Front side picture <span class="upload-ready">Ready</span></span><span class="upload-hint small muted" id="chat-sa-front-hint-' + escapeHtml(String(message.id)) + '">Photo page or front of the card.</span></span>' +
                  '<span class="upload-cta" aria-hidden="true">Upload</span>' +
                '</label>' +
                '<button type="button" class="upload-remove" data-upload-remove="chat-front-' + escapeHtml(String(message.id)) + '" aria-label="Remove front side picture">Remove</button>' +
              '</div>' +
            '</div>' +
            '<div class="small" style="display:grid;gap:.35rem"><span>Back side picture (optional)</span>' +
              '<div class="upload-card" data-upload-card="chat-back-' + escapeHtml(String(message.id)) + '">' +
                '<input class="upload-input sr-only" id="chat-sa-back-' + escapeHtml(String(message.id)) + '" name="back" type="file" accept="image/png,image/jpeg,image/webp" aria-describedby="chat-sa-back-hint-' + escapeHtml(String(message.id)) + '">' +
                '<label class="upload-drop" for="chat-sa-back-' + escapeHtml(String(message.id)) + '">' +
                  '<span class="upload-thumb-wrap" aria-hidden="true"><img class="upload-thumb" alt=""></span>' +
                  '<span class="upload-glyph" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="4.5" width="19" height="15" rx="2.5"/><path d="M2.5 9h19"/><path d="M6 13.5h5M6 16.5h3.5M15 13.5h3M15 16.5h3"/></svg></span>' +
                  '<span class="upload-copy"><span class="upload-title">Back side picture <span class="upload-ready">Ready</span></span><span class="upload-hint small muted" id="chat-sa-back-hint-' + escapeHtml(String(message.id)) + '">Signature page or back of the card.</span></span>' +
                  '<span class="upload-cta" aria-hidden="true">Upload</span>' +
                '</label>' +
                '<button type="button" class="upload-remove" data-upload-remove="chat-back-' + escapeHtml(String(message.id)) + '" aria-label="Remove back side picture">Remove</button>' +
              '</div>' +
            '</div>' +
            '<label class="small" style="display:flex;gap:.4rem;align-items:flex-start"><input type="checkbox" name="agree" required style="margin-top:.2rem"><span>I agree to the seller agreement and confirm the details are accurate.</span></label>' +
            '<button class="btn btn-dark btn-sm" type="submit">Submit seller application</button>' +
          '</form>' +
        '</div>';
      }
      log.innerHTML = '<div class="chat-msg">Hi' + (identity.name ? " " + escapeHtml(String(identity.name).split(" ")[0]) : "") + "! Ask about an order, a return or anything else. The company can reply from the customer service inbox.</div>" +
        messages.map(function (message) {
          if (message.type === "seller_application_form") {
            return sellerFormHtml(message);
          }
          return '<div class="chat-msg ' + (message.role === "customer" ? "me" : message.role === "system" ? "system" : "") + '">' +
            linkifyEscaped(escapeHtml(message.body || "")) + chatAttachmentHtml(message) +
            '<span class="chat-time">' + (message.role === "admin" ? "Support · " : "") + chatTime(message.date) + "</span></div>";
        }).join("");
      function wireChatSellerUploads(root) {
        $$(".upload-card", root).forEach(function (card) {
          if (card.dataset.wired === "1") return;
          card.dataset.wired = "1";
          var input = card.querySelector(".upload-input");
          var thumb = card.querySelector(".upload-thumb");
          var hint = card.querySelector(".upload-hint");
          var removeBtn = card.querySelector(".upload-remove");
          if (!input) return;
          var defaultHint = hint ? hint.textContent : "";
          function resetPreview() {
            card.classList.remove("has-file");
            if (thumb) thumb.removeAttribute("src");
            if (hint) hint.textContent = defaultHint;
            input.value = "";
          }
          function applyFile(file) {
            if (!file) return resetPreview();
            if (!/^image\/(png|jpeg|webp)$/i.test(file.type)) { toast("Choose a JPG, PNG or WebP image."); return resetPreview(); }
            if (file.size > 5 * 1024 * 1024) { toast("Choose an image under 5 MB."); return resetPreview(); }
            var reader = new FileReader();
            reader.onload = function () {
              if (thumb) thumb.src = reader.result;
              if (hint) hint.textContent = file.name;
              card.classList.add("has-file");
            };
            reader.onerror = function () { toast("Couldn't read that image."); resetPreview(); };
            reader.readAsDataURL(file);
          }
          input.addEventListener("change", function () { applyFile(input.files && input.files[0]); });
          if (removeBtn) removeBtn.addEventListener("click", function () { resetPreview(); input.focus(); });
          ["dragenter","dragover"].forEach(function (type) { card.addEventListener(type, function (event) { event.preventDefault(); card.classList.add("is-dragging"); }); });
          card.addEventListener("dragleave", function (event) { if (event.relatedTarget && card.contains(event.relatedTarget)) return; card.classList.remove("is-dragging"); });
          card.addEventListener("drop", function (event) {
            event.preventDefault(); card.classList.remove("is-dragging");
            var file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
            if (!file) return;
            try { var dt = new DataTransfer(); dt.items.add(file); input.files = dt.files; } catch (e) {}
            applyFile(file);
          });
        });
      }
      wireChatSellerUploads(log);
      log.scrollTop = log.scrollHeight;
      var badge = $("#live-chat-badge");
      var unread = messages.filter(function (message) { return message.role === "admin" && !message.readByCustomer; }).length;
      if (badge) { badge.textContent = String(unread); badge.hidden = unread === 0; }
      } catch (e) {
        console.error("Live chat render error", e);
        log.innerHTML = '<div class="chat-msg">Hi! Ask about an order, a return or anything else.</div>';
      }
    }
    function markChatRead() {
      var all = chatMessages();
      var changed = false;
      all.forEach(function (message) {
        if (message.thread === identity.thread && message.role === "admin" && !message.readByCustomer) {
          message.readByCustomer = true;
          changed = true;
        }
      });
      if (changed) saveChatMessages(all);
      renderChat();
    }

    launcher.addEventListener("click", function () {
      var open = panel.classList.toggle("open");
      launcher.setAttribute("aria-expanded", String(open));
      if (open) {
        markChatRead();
        try { if (window.DRM_BACKEND && window.DRM_BACKEND.pullKeys) window.DRM_BACKEND.pullKeys([LIVE_CHAT_KEY]).then(function(){ renderChat(true); }).catch(function(){ renderChat(true); }); } catch (e) {}
        renderChat(true);
        var input = $("#live-chat-input"); if (input) input.focus();
      }
    });
    $("#live-chat-close").addEventListener("click", function () {
      panel.classList.remove("open");
      launcher.setAttribute("aria-expanded", "false");
    });
    function readChatAttachment(input) {
      var file = input && input.files && input.files[0];
      if (!file || !/^image\//.test(file.type)) return Promise.resolve(null);
      return new Promise(function (resolve) {
        var reader = new FileReader();
        reader.onerror = function () { resolve(null); };
        reader.onload = function () {
          var img = new Image();
          img.onerror = function () { resolve({ src: reader.result, name: file.name }); };
          img.onload = function () {
            try {
              var max = 1200, w = img.width, h = img.height;
              if (w > max || h > max) { if (w > h) { h = Math.round(h * max / w); w = max; } else { w = Math.round(w * max / h); h = max; } }
              var canvas = document.createElement("canvas");
              canvas.width = w; canvas.height = h;
              canvas.getContext("2d").drawImage(img, 0, 0, w, h);
              resolve({ src: canvas.toDataURL("image/jpeg", 0.72), name: file.name });
            } catch (e) { resolve({ src: reader.result, name: file.name }); }
          };
          img.src = reader.result;
        };
        reader.readAsDataURL(file);
      });
    }
    var chatInput = $("#live-chat-input");
    var chatAttachment = $("#live-chat-attachment");
    var chatAttachmentName = $("#live-chat-attachment-name");
    if (chatAttachment && chatAttachmentName) {
      chatAttachment.addEventListener("change", function () {
        var file = chatAttachment.files && chatAttachment.files[0];
        if (file) { chatAttachmentName.textContent = "Attachment: " + file.name; chatAttachmentName.style.display = "block"; }
        else { chatAttachmentName.textContent = ""; chatAttachmentName.style.display = "none"; }
      });
    }
    if (chatInput) chatInput.addEventListener("keydown", function (event) {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        var form = $("#live-chat-form");
        if (form) form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
      }
    });
    $("#live-chat-form").addEventListener("submit", function (event) {
      event.preventDefault();
      var input = $("#live-chat-input");
      var body = input.value.trim();
      var hasAttachment = chatAttachment && chatAttachment.files && chatAttachment.files.length;
      if (body.length < 2 && !hasAttachment) return;
      var send = function (attachment) {
        var all = chatMessages();
        all.push({
          id: Date.now(), thread: identity.thread, name: identity.name, email: identity.email,
          role: "customer", body: body, attachment: attachment ? attachment.src : "", attachmentName: attachment ? attachment.name : "",
          date: new Date().toISOString(), readByCustomer: true, readByAdmin: false
        });
        saveChatMessages(all);
        input.value = "";
        if (chatAttachment) { chatAttachment.value = ""; }
        if (chatAttachmentName) { chatAttachmentName.textContent = ""; chatAttachmentName.style.display = "none"; }
        renderChat(true);
        toast("Message sent to the support inbox.");
      };
      if (hasAttachment) {
        readChatAttachment(chatAttachment).then(send).catch(function () { send(null); });
      } else {
        send(null);
      }
    });
    renderChat();
    if (chatTimer) clearInterval(chatTimer);
    document.addEventListener("submit", function (event) {
      var form = event.target.closest("[data-chat-seller-form]");
      if (!form) return;
      event.preventDefault();
      var session = currentUser();
      if (!session || !session.email) { toast("Please sign in first."); return; }
      var name = (form.querySelector('[name="name"]') || {}).value || "";
      var email = (form.querySelector('[name="email"]') || {}).value || "";
      var phone = (form.querySelector('[name="phone"]') || {}).value || "";
      var country = (form.querySelector('[name="country"]') || {}).value || "";
      var store = (form.querySelector('[name="store"]') || {}).value || "";
      var docType = (form.querySelector('[name="docType"]') || {}).value || "Passport";
      var frontInput = form.querySelector('[name="front"]');
      var backInput = form.querySelector('[name="back"]');
      var agree = form.querySelector('[name="agree"]');
      name = String(name).trim();
      email = String(email).trim().toLowerCase();
      phone = String(phone).trim();
      store = String(store).trim();
      if (name.length < 2) return toast("Enter your full name.");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return toast("Enter a valid email address.");
      if (phone.length < 7) return toast("Enter a valid phone number.");
      if (store.length < 2) return toast("Enter your store name.");
      if (!agree || !agree.checked) return toast("Please agree to the seller agreement.");
      var frontFile = frontInput && frontInput.files && frontInput.files[0] ? frontInput.files[0] : null;
      var backFile = backInput && backInput.files && backInput.files[0] ? backInput.files[0] : null;
      function readAsData(file) {
        return new Promise(function (resolve) {
          if (!file) return resolve("");
          var reader = new FileReader();
          reader.onerror = function () { resolve(""); };
          reader.onload = function () {
            var img = new Image();
            img.onerror = function () { resolve(String(reader.result || "")); };
            img.onload = function () {
              try {
                var max = 1400, w = img.width, h = img.height;
                if (w > max || h > max) { if (w > h) { h = Math.round(h * max / w); w = max; } else { w = Math.round(w * max / h); h = max; } }
                var canvas = document.createElement("canvas");
                canvas.width = w; canvas.height = h;
                canvas.getContext("2d").drawImage(img, 0, 0, w, h);
                resolve(canvas.toDataURL("image/jpeg", 0.82));
              } catch (e) { resolve(String(reader.result || "")); }
            };
            img.src = String(reader.result || "");
          };
          reader.readAsDataURL(file);
        });
      }
      var submitBtn = form.querySelector('[type="submit"]');
      if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = "Submitting…"; }
      Promise.all([readAsData(frontFile), readAsData(backFile)]).then(function (results) {
        var application = {
          id: Date.now(),
          name: name, email: email, phone: phone, country: country, store: store,
          documents: [frontFile ? frontFile.name : "", backFile ? backFile.name : ""].filter(Boolean),
          verification: { type: docType, front: frontFile ? frontFile.name : "", back: backFile ? backFile.name : "", frontData: results[0] || "", backData: results[1] || "" },
          status: "pending", date: new Date().toISOString(), note: "", reviewedAt: ""
        };
        write("dollarama-preview-seller-application", application);
        // Also mirror the application under the email-scoped key so the admin
        // dashboard (and any device) sees it immediately, even before sync.
        try { write("dollarama-preview-seller-application@@" + email, application); } catch (e) {}
        var reg = read("dollarama-preview-registered-users", []);
        reg = reg.map(function (entry) {
          if (String(entry.email || "").toLowerCase() !== email) return entry;
          return Object.assign({}, entry, { name: name, phone: phone, country: country, store: store, sellerApplicationStatus: "pending" });
        });
        write("dollarama-preview-registered-users", reg);
        var all = chatMessages();
        all.push({
          id: Date.now(), thread: identity.thread, name: identity.name, email: identity.email,
          role: "customer", body: "I submitted the seller application form.", date: new Date().toISOString(),
          readByCustomer: true, readByAdmin: false
        });
        all.push({
          id: Date.now() + 1, thread: identity.thread, name: "Support", email: "",
          role: "admin", body: "Thank you! Your seller application has been received and is pending review.", date: new Date().toISOString(),
          readByCustomer: false, readByAdmin: true
        });
        saveChatMessages(all);
        toast("Seller application submitted.");
        var staleForm = document.querySelector('[data-chat-seller-form]');
        if (staleForm) staleForm.remove();
        renderChat(true);
      }).catch(function () {
        if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = "Submit application"; }
        toast("Could not read the document images. Please try again.");
      });
    });

    window.addEventListener("storage", function (event) {
      if (!event || event.key !== LIVE_CHAT_KEY) return;
      renderChat();
    });
    // New chat messages arrive from Supabase via the backend's realtime pull.
    window.addEventListener("drm:sync", function (event) {
      var changed = event && event.detail && event.detail.changed;
      if (document.body.dataset.page === "home") syncHomeSellerButtons();
      if (changed && changed.indexOf(LIVE_CHAT_KEY) === -1) return;
      renderChat();
    });
    window.addEventListener("drm:sync-ready", function () { renderChat(); syncHomeSellerButtons(); });
    document.addEventListener("visibilitychange", function () { if (!document.hidden) renderChat(); });
    // Safety net: poll faster while chat is open, slower when closed.
    chatTimer = setInterval(function () {
      if (document.hidden) return;
      if (!panel.classList.contains("open") && !window.__drmForceChatPoll) return;
      try {
        if (window.DRM_BACKEND && window.DRM_BACKEND.pullKeys) {
          window.DRM_BACKEND.pullKeys([LIVE_CHAT_KEY]).catch(function () {});
        }
      } catch (e) {}
      renderChat();
    }, 2500);
    setInterval(function () {
      if (document.hidden) return;
      try {
        if (window.DRM_BACKEND && window.DRM_BACKEND.pullKeys) {
          window.DRM_BACKEND.pullKeys([LIVE_CHAT_KEY]).catch(function () {});
        }
      } catch (e) {}
      renderChat();
    }, 5000);
  }

  /* ── dashboard sidebars → mobile hamburger drawer ── */
  function initDashMenus() {
    $$(".dash-layout").forEach(function (layout) {
      if (layout.dataset.dashMenuReady === "true") return;
      var side = $(".dash-side", layout);
      var main = $(".dash-main", layout);
      if (!side || !main) return;
      layout.dataset.dashMenuReady = "true";

      var label = side.getAttribute("aria-label") || "Dashboard";
      var menuTitle = label + " menu";
      if (!side.id) side.id = "dash-side-menu";
      if (!main.id) main.id = "dash-main-content";

      var head = document.createElement("div");
      head.className = "dash-side-mobile-head";
      head.innerHTML = "<strong>" + escapeHtml(menuTitle) + '</strong><button type="button" class="dash-side-close" aria-label="Close menu">' + icon("close", 16) + "</button>";
      side.insertBefore(head, side.firstChild);

      var toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "dash-menu-toggle btn btn-outline btn-sm";
      toggle.setAttribute("aria-controls", side.id);
      toggle.setAttribute("aria-expanded", "false");
      toggle.innerHTML = icon("menu", 16) + "<span>" + escapeHtml(menuTitle) + "</span>" + icon("chevron-down", 14).replace("<svg ", '<svg class="dash-menu-caret" ');
      main.insertBefore(toggle, main.firstChild);

      var scrim = document.createElement("div");
      scrim.className = "dash-menu-scrim";
      scrim.setAttribute("aria-hidden", "true");
      layout.appendChild(scrim);

      var closeBtn = head.querySelector(".dash-side-close");

      function openMenu() {
        side.classList.add("is-open");
        scrim.classList.add("is-open");
        toggle.setAttribute("aria-expanded", "true");
        document.body.classList.add("dash-menu-open");
        closeBtn.focus();
      }
      function closeMenu(restoreFocus) {
        if (!side.classList.contains("is-open")) return;
        side.classList.remove("is-open");
        scrim.classList.remove("is-open");
        toggle.setAttribute("aria-expanded", "false");
        document.body.classList.remove("dash-menu-open");
        if (restoreFocus) toggle.focus();
      }

      toggle.addEventListener("click", function () {
        if (side.classList.contains("is-open")) closeMenu(true);
        else openMenu();
      });
      closeBtn.addEventListener("click", function () { closeMenu(true); });
      scrim.addEventListener("click", function () { closeMenu(true); });
      side.addEventListener("click", function (event) {
        if (event.target.closest("a")) closeMenu(false);
      });
      document.addEventListener("keydown", function (event) {
        if (event.key === "Escape" && side.classList.contains("is-open")) {
          event.preventDefault();
          closeMenu(true);
        }
      });
      window.addEventListener("resize", function () {
        if (window.innerWidth > 1020) closeMenu(false);
      });
    });
  }

  /* ── boot ──────────────────────────────────────── */
  function openImageSrc(src) {
    if (!src) return;
    if (src.indexOf("data:") === 0) {
      try {
        var comma = src.indexOf(",");
        var meta = src.slice(0, comma);
        var b64 = src.slice(comma + 1);
        var mime = (meta.match(/data:([^;]+)/) || [null, "image/png"])[1];
        var bin = atob(b64);
        var bytes = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        var url = URL.createObjectURL(new Blob([bytes], { type: mime }));
        window.open(url, "_blank", "noopener");
        setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
        return;
      } catch (e) { /* fall through */ }
    }
    window.open(src, "_blank", "noopener");
  }

  function ensureAccountUids() {
    var registry = read("dollarama-preview-registered-users", []);
    var changed = false;
    var used = {};
    registry.forEach(function (a) { if (a && a.uid) used[String(a.uid)] = true; });
    registry = registry.map(function (a) {
      if (!a || a.uid) return a;
      var uid;
      do { uid = String(Math.floor(100000 + Math.random() * 900000)); } while (used[uid]);
      used[uid] = true;
      changed = true;
      return Object.assign({}, a, { uid: uid });
    });
    if (changed) write("dollarama-preview-registered-users", registry);
    return registry;
  }
  function uidForEmail(email) {
    var key = String(email || "").toLowerCase();
    if (!key) return "";
    var registry = ensureAccountUids();
    var found = registry.find(function (a) { return String((a && a.email) || "").toLowerCase() === key; });
    return found && found.uid ? String(found.uid) : "";
  }

  function init() {
    document.addEventListener("error", function (event) {
      var target = event.target;
      if (target && target.tagName === "IMG" && target.src && target.src.indexOf("/assets/products/") !== -1) {
        target.src = target.src.replace("/assets/products/", "/products/");
      }
    }, true);
    ensureAccountUids();
    renderHeader();
    renderFooter();
    enforceSessionStatus();
    window.addEventListener("drm:sync", function () { enforceSessionStatus(); syncRoleUi(); });
    window.addEventListener("drm:sync-ready", function () { syncRoleUi(); });
    window.addEventListener("storage", function (e) {
      var key = e && e.key ? String(e.key) : "";
      if (!e || !key || key === "dollarama-preview-registered-users" || key.indexOf("dollarama-preview-role-overrides") === 0 || key.indexOf("dollarama-preview-seller-application") === 0) {
        enforceSessionStatus();
        syncRoleUi();
      }
    });
    var bootPage = document.body.dataset.page;
    if (bootPage !== "admin" && bootPage !== "seller-dashboard") mountLiveChat();

    document.addEventListener("click", function (event) {
      var openImg = event.target.closest("[data-open-image]");
      if (openImg) {
        event.preventDefault();
        openImageSrc(openImg.getAttribute("data-open-image") || openImg.getAttribute("href") || openImg.querySelector("img") && openImg.querySelector("img").src || "");
        return;
      }
      var add = event.target.closest("[data-add]");
      if (add) { addToCart(Number(add.dataset.add), 1, null, add.dataset.addSeller || ""); return; }
      var wish = event.target.closest("[data-wish]");
      if (wish) { toggleWish(Number(wish.dataset.wish)); return; }
      var quick = event.target.closest("[data-quick]");
      if (quick) { openQuickView(Number(quick.dataset.quick), quick.dataset.quickSeller || ""); return; }
      var signout = event.target.closest("[data-signout]");
      if (signout) { signOut(); return; }
      var close = event.target.closest("[data-dialog-close]");
      if (close) {
        var dialog = close.closest("dialog");
        if (dialog) dialog.close();
      }
    });

    var page = document.body.dataset.page;
    var mainNode = $("#main");
    if (mainNode && !mainNode.hasAttribute("tabindex")) mainNode.setAttribute("tabindex", "-1");
    $$("[data-icon]").forEach(function (node) {
      node.innerHTML = icon(node.dataset.icon, Number(node.dataset.size) || 18);
    });
    if (page === "home") renderHome();
    if (page === "shop") initShopFilters();
    if (page === "product") renderProduct();
    if (page === "cart") renderCart();
    if (page === "wishlist") renderWishlist();

    revealAll();
  }

  window.DRM = {
    SITE: SITE,
    PRODUCTS: PRODUCTS,
    CATEGORIES: CATEGORIES,
    COUPONS: COUPONS,
    $: $, $$: $$,
    money: money,
    ensureAccountUids: ensureAccountUids,
    uidForEmail: uidForEmail,
    openImageSrc: openImageSrc, escapeHtml: escapeHtml, icon: icon, stars: stars,
    discountPercent: discountPercent, productImage: productImage, productCard: productCard,
    toast: toast, read: read, write: write,
    commissionSettings: commissionSettings, saveCommissionSettings: saveCommissionSettings,
    orderItemPriceCents: orderItemPriceCents,
    sellerPurchaseCostIndex: sellerPurchaseCostIndex,
    orderSellerBreakdown: orderSellerBreakdown,
    walletSummary: walletSummary,
    walletAmount: function (email) { return walletSummary(email).wallet; },
    keys: {
      cart: CART_KEY, wishlist: WISH_KEY, coupon: COUPON_KEY, currency: CURRENCY_KEY,
      country: COUNTRY_KEY, user: USER_KEY, notifications: NOTIF_KEY, viewed: VIEWED_KEY,
      searches: RECENT_KEY, newsletter: NEWSLETTER_KEY, reviews: REVIEWS_KEY
    },
    cartEntries: cartEntries, cartSubtotal: cartSubtotal, cartCount: cartCount,
    addToCart: addToCart, setCartQty: setCartQty, couponResult: couponResult,
    shippingCost: shippingCost, countryConfig: countryConfig,
    wishlistHas: function (id) { return wishlist.has(Number(id)); },
    toggleWish: toggleWish,
    currentUser: currentUser, setUser: setUser, signOut: signOut, isNewAccount: isNewAccount, clearAccount: clearAccount,
    roleForEmail: roleForEmail, currentRole: currentRole,
    marketplaceStores: marketplaceStores, storefrontProducts: storefrontProducts,
    storesForQuery: storesForQuery, productHref: productHref, storeMessageHref: storeMessageHref,
    sellerMessageKey: sellerMessageKey, readSellerMessages: readSellerMessages, writeSellerMessages: writeSellerMessages,
    sellerApplicationFor: sellerApplicationFor, isApprovedSeller: sellerApplicationApproved,
    accountFor: accountFor, refreshAccountsFromRemote: refreshAccountsFromRemote,
    createAccount: createAccount, setAccountPassword: setAccountPassword,
    verifyAccountPassword: verifyAccountPassword, resetAccountPassword: resetAccountPassword,
    verifyPasswordHash: verifyPasswordHash, hashPassword: hashPassword, passwordPolicyProblem: passwordPolicyProblem,
    getNotifications: getNotifications, setNotifications: setNotifications,
    refreshBadges: updateBadges,
    renderHeader: renderHeader, renderFooter: renderFooter,
    reveal: revealAll, quickView: openQuickView,
    viewedProducts: viewedProducts, initDashMenus: initDashMenus
  };
  window.DRM.renderWishlist = renderWishlist;

  // Service worker: lets pages (especially the admin dashboard) reopen and
  // show cached data even when the browser is offline. Network-first for
  // navigations, cache-first for versioned same-origin assets.
  function registerOfflineShell() {
    try {
      if (!("serviceWorker" in navigator)) return;
      if (location.protocol !== "https:" && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") return;
      window.addEventListener("load", function () {
        var hadController = !!navigator.serviceWorker.controller;
        var lastReload = 0;
        try { lastReload = Number(sessionStorage.getItem("drm-sw-reload-at") || 0); } catch (e) {}
        // When a newly deployed service worker takes over, reload once so the
        // fresh JS/CSS in the new versioned cache are used immediately. Guard
        // against reload loops with a timestamp stored in sessionStorage.
        navigator.serviceWorker.addEventListener("controllerchange", function () {
          if (!hadController) return;
          if (Date.now() - lastReload < 15000) return;
          try { sessionStorage.setItem("drm-sw-reload-at", String(Date.now())); } catch (e2) {}
          window.location.reload();
        });
        navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then(function (reg) {
          if (!reg) return;
          var checkForUpdate = function () {
            if (document.hidden) return;
            try { if (reg.update) reg.update(); } catch (e3) {}
            try { if (reg.waiting && reg.waiting.postMessage) reg.waiting.postMessage({ type: "SKIP_WAITING" }); } catch (e4) {}
          };
          checkForUpdate();
          // Dashboards often stay open for hours. Poll for a new deployment so a
          // stale tab picks up the latest JS automatically instead of showing
          // old calculations next to another device's updated dashboard.
          setInterval(checkForUpdate, 30000);
          document.addEventListener("visibilitychange", function () { if (!document.hidden) checkForUpdate(); });
          window.addEventListener("focus", checkForUpdate);
        }).catch(function () {});
      });
    } catch (e) {}
  }
  registerOfflineShell();

  // Visible notice if the Supabase project is restricted (e.g. egress quota /
  // spend cap). Without it, pages look "offline" because nothing syncs.
  function initBackendStatusBanner() {
    var banner = null;
    function renderRestricted(show, detail) {
      if (!show) {
        if (banner && banner.parentNode) banner.parentNode.removeChild(banner);
        banner = null;
        return;
      }
      if (!banner) {
        banner = document.createElement("div");
        banner.id = "drm-backend-status-banner";
        banner.setAttribute("role", "alert");
        banner.style.cssText = "position:fixed;left:50%;transform:translateX(-50%);bottom:1rem;z-index:100000;max-width:min(34rem,calc(100vw - 1.5rem));background:#b42318;color:#fff;padding:.7rem .9rem;border-radius:.75rem;box-shadow:0 10px 28px rgba(0,0,0,.25);font:600 .8rem/1.4 system-ui,-apple-system,Segoe UI,sans-serif;display:flex;gap:.6rem;align-items:flex-start";
        var text = document.createElement("span");
        text.style.cssText = "flex:1;min-width:0";
        text.textContent = "Sync is paused: the database project is temporarily restricted (quota/spend cap). New requests and messages cannot reach other devices until the project owner restores it. Your local data is safe and will sync automatically once it is back.";
        var closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.setAttribute("aria-label", "Dismiss sync notice");
        closeBtn.textContent = "Dismiss";
        closeBtn.style.cssText = "background:rgba(255,255,255,.18);border:0;color:#fff;font:inherit;padding:.25rem .5rem;border-radius:.45rem;cursor:pointer;flex:0 0 auto";
        closeBtn.addEventListener("click", function () { renderRestricted(false); });
        banner.appendChild(text);
        banner.appendChild(closeBtn);
        (document.body || document.documentElement).appendChild(banner);
      }
    }
    window.addEventListener("drm:backend-status", function (event) {
      var detail = event && event.detail;
      renderRestricted(!!(detail && detail.restricted), detail);
    });
    try {
      var st = window.DRM_BACKEND && window.DRM_BACKEND.getStatus ? window.DRM_BACKEND.getStatus() : null;
      if (st && st.restricted) renderRestricted(true, st);
    } catch (e) {}
    try {
      (document.body || document.documentElement).setAttribute("data-backend-status", "ready");
    } catch (e2) {}
  }
  initBackendStatusBanner();

  // Supabase backend sync (localStorage cache + remote kv_store)
  function startBackendSync() {
    if (!(window.DRM_BACKEND && window.DRM_BACKEND.startAutoSync)) return;
    window.DRM_BACKEND.startAutoSync({
      intervalMs: 5000,
      onChange: function (changedKeys) {
        try {
          (changedKeys || []).forEach(function (key) {
            window.dispatchEvent(new StorageEvent("storage", { key: key, newValue: localStorage.getItem(key), storageArea: localStorage }));
          });
        } catch (e) {
          try { window.dispatchEvent(new CustomEvent("drm:sync", { detail: { changed: changedKeys || [] } })); } catch (e2) {}
        }
        try { window.dispatchEvent(new CustomEvent("drm:sync", { detail: { changed: changedKeys || [] } })); } catch (e4) {}
        try { if (typeof updateBadges === "function") updateBadges(); } catch (e3) {}
      }
    }).then(function () {
      try { window.dispatchEvent(new CustomEvent("drm:sync-ready")); } catch (e) {}
      try { if (typeof updateBadges === "function") updateBadges(); } catch (e2) {}
      // Re-dispatch after page scripts have attached listeners.
      setTimeout(function () {
        try { window.dispatchEvent(new CustomEvent("drm:sync-ready")); } catch (e) {}
      }, 100);
      setTimeout(function () {
        try { window.dispatchEvent(new CustomEvent("drm:sync-ready")); } catch (e) {}
      }, 300);
    }).catch(function () {});
  }
  startBackendSync();

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
