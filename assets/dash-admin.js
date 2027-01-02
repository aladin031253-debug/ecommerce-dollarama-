/* DOLLARAMA admin dashboard. */
(function () {
  "use strict";

  var D = window.DRM;
  if (!D) return;

  var $ = D.$, $$ = D.$$;
  var money = D.money;
  var esc = D.escapeHtml;
  var icon = D.icon;
  var toast = D.toast;
  var read = D.read;
  var write = D.write;

  var STATE_KEY = "dollarama-preview-admin-state";
  var GATE_KEY = "dollarama-admin-gate";
  var GATE_HASH = "c821582b2be1c841675b1ef71f6ff1e093f14278a7d5e28da51aae217789fcc3";
  var PASSWORD_KEY = "dollarama-admin-password-hash";
  var COMPANY_KEY = "dollarama-preview-company-config";
  var LIVE_CHAT_KEY = "dollarama-preview-live-chat";
  var ADJUST_KEY = "dollarama-preview-balance-adjustments";
  var activeChatThread = null;
  var chatMobileShowThread = false;
  var balanceTargetEmail = null;
  var balanceSearchQuery = "";
  var userFilterRole = "all";
  var userFilterSuspended = false;
  var userFilterQuery = "";
  var APPLICATION_KEY = "dollarama-preview-seller-application";
  var TICKETS_KEY = "dollarama-preview-tickets";
  var ORDER_STATUS_KEY = "dollarama-preview-order-status";
  var GLOBAL_STATUS_KEY = "dollarama-preview-order-status-global";
  var ORDER_FLOW = ["placed", "processing", "packed", "shipped", "out_for_delivery", "delivered"];
  var ADMIN_NOTIF_STATE_KEY = "drm-admin-notif-state";
  var adminNotifState = null;
  var adminNotifPanelOpen = false;
  var SELLER_MESSAGES_BASE = "dollarama-preview-seller-messages";
  var STORE_CHAT_PREFIX = "store::";

  /* ── store conversations (customer <-> seller messages) ──────────────
     Each seller's inbox lives in its own scoped slice
     dollarama-preview-seller-messages@@<sellerEmail>. Admins pull every
     scope (see backend pullAllSellerMessageScopes) and supervise them in
     the same Customer service inbox as live chat. */
  function sellerMessageStorageKey(sellerEmail) {
    return SELLER_MESSAGES_BASE + "@@" + String(sellerEmail || "").trim().toLowerCase();
  }
  function sellerMessageScopes() {
    var prefix = SELLER_MESSAGES_BASE + "@@";
    var out = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k || k.indexOf(prefix) !== 0) continue;
        var scope = k.slice(prefix.length).trim().toLowerCase();
        if (scope && out.indexOf(scope) === -1) out.push(scope);
      }
    } catch (e) {}
    return out;
  }
  function readStoreSellerMessages(sellerEmail) {
    var clean = String(sellerEmail || "").trim().toLowerCase();
    if (!clean) return [];
    try {
      var raw = localStorage.getItem(sellerMessageStorageKey(clean));
      var list = raw === null ? [] : JSON.parse(raw);
      return Array.isArray(list) ? list.filter(function (m) { return m && typeof m === "object"; }) : [];
    } catch (e) { return []; }
  }
  function writeStoreSellerMessages(sellerEmail, list) {
    var key = sellerMessageStorageKey(sellerEmail);
    var value = Array.isArray(list) ? list : [];
    var saved = true;
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { saved = false; }
    try {
      if (window.DRM_BACKEND && window.DRM_BACKEND.queuePush) window.DRM_BACKEND.queuePush(key, value);
    } catch (e2) {}
    return saved;
  }
  function storeThreadKey(sellerEmail, thread) {
    return STORE_CHAT_PREFIX + encodeURIComponent(String(sellerEmail || "").trim().toLowerCase()) + "::" + encodeURIComponent(String(thread || "legacy"));
  }
  function storeSellerName(sellerEmail) {
    var profile = read("dollarama-preview-store-profile@@" + String(sellerEmail || "").toLowerCase(), null);
    if (profile && profile.name) return String(profile.name);
    var registry = read("dollarama-preview-registered-users", []);
    var account = Array.isArray(registry) ? registry.find(function (entry) { return String(entry.email || "").toLowerCase() === String(sellerEmail || "").toLowerCase(); }) : null;
    if (account && account.store) return String(account.store);
    return String(sellerEmail || "Store");
  }
  function serviceConversations() {
    var list = [];
    var byId = {};
    var liveAll = read(LIVE_CHAT_KEY, []);
    var liveThreads = {};
    (Array.isArray(liveAll) ? liveAll : []).forEach(function (message) {
      if (!message || typeof message !== "object") return;
      var thread = String(message.thread || message.email || message.name || "chat");
      var entry = liveThreads[thread] || (liveThreads[thread] = {
        id: thread, kind: "live", thread: thread, name: message.name || "Guest", email: message.email || "",
        sub: message.email || thread, last: message.date || "", count: 0, unread: 0, messages: []
      });
      entry.messages.push(message);
      entry.count += 1;
      if (message.date && (!entry.last || String(message.date) >= String(entry.last))) entry.last = message.date;
      if (message.name) entry.name = message.name;
      if (message.email) { entry.email = message.email; entry.sub = message.email; }
      if (message.role === "customer" && !message.readByAdmin) entry.unread += 1;
    });
    Object.keys(liveThreads).forEach(function (key) {
      var entry = liveThreads[key];
      list.push(entry);
      byId[entry.id] = entry;
    });
    sellerMessageScopes().forEach(function (sellerEmail) {
      var messages = readStoreSellerMessages(sellerEmail);
      var storeName = storeSellerName(sellerEmail);
      var groups = {};
      messages.forEach(function (message) {
        var thread = String(message.thread || "legacy");
        var id = storeThreadKey(sellerEmail, thread);
        var entry = groups[id] || (groups[id] = {
          id: id, kind: "store", thread: thread, sellerEmail: sellerEmail, sellerName: storeName,
          name: "Customer", email: "", customerEmail: "", customerName: "", sub: "", last: "", count: 0, unread: 0, messages: []
        });
        entry.messages.push(message);
        entry.count += 1;
        if (message.date && (!entry.last || String(message.date) >= String(entry.last))) entry.last = message.date;
        if (message.role !== "admin" && message.role !== "seller") {
          if (message.customerName) { entry.customerName = String(message.customerName); entry.name = String(message.customerName); }
          if (message.customerEmail) entry.customerEmail = String(message.customerEmail);
          if (message.seller) entry.sellerName = String(message.seller);
        } else if (message.role === "seller" && message.seller) {
          entry.sellerName = String(message.seller);
        }
        if (!message.readByAdmin && message.role !== "admin") entry.unread += 1;
      });
      Object.keys(groups).forEach(function (id) {
        var entry = groups[id];
        if (!entry.customerEmail && entry.thread.indexOf("@") !== -1) entry.customerEmail = entry.thread;
        if (!entry.customerName) entry.name = entry.customerEmail || (entry.thread.indexOf("@") !== -1 ? entry.thread : "Guest shopper");
        if (!entry.email) entry.email = entry.customerEmail || (entry.thread.indexOf("@") !== -1 ? entry.thread : entry.thread);
        entry.sub = "Store: " + entry.sellerName + " · " + (entry.customerEmail || entry.thread);
        list.push(entry);
        byId[entry.id] = entry;
      });
    });
    list.sort(function (a, b) {
      var tb = Date.parse(b.last || "") || 0;
      var ta = Date.parse(a.last || "") || 0;
      if (tb !== ta) return tb - ta;
      return String(a.name || "").localeCompare(String(b.name || ""));
    });
    return { list: list, byId: byId };
  }
  function serviceUnreadCount() {
    var unread = read(LIVE_CHAT_KEY, []).filter(function (message) { return message && message.role === "customer" && !message.readByAdmin; }).length;
    sellerMessageScopes().forEach(function (sellerEmail) {
      readStoreSellerMessages(sellerEmail).forEach(function (message) {
        if (message && message.role !== "admin" && !message.readByAdmin) unread += 1;
      });
    });
    return unread;
  }
  /* Admin state is a cache of derived sections; never persist bulky document
     images inside it (they already live in the seller application doc). */
  function persistedStateSnapshot(src) {
    var source = src || state || {};
    var snapshot = Object.assign({}, source);
    snapshot.applications = (source.applications || []).map(function (app) {
      if (!app || !app.verification || typeof app.verification !== "object") return app;
      var v = app.verification;
      if (!v.frontData && !v.backData) return app;
      return Object.assign({}, app, { verification: Object.assign({}, v, { frontData: "", backData: "" }) });
    });
    return snapshot;
  }

  function proofOfDepositHtml(proof) {
    var images = [];
    if (proof && proof.proofImages && proof.proofImages.length) images = proof.proofImages;
    else if (proof && proof.proofImage) images = [proof.proofImage];
    images = (images || []).map(function (img) {
      if (typeof img === "string") return img;
      if (img && typeof img === "object") return img.dataUrl || img.url || (img.data ? ('data:image/jpeg;base64,' + img.data) : "");
      return "";
    }).filter(Boolean);
    if (!images.length) return '<span class="small muted">No proof attached</span>';
    return '<div style="display:flex;gap:.3rem;flex-wrap:wrap">' + images.map(function (src, i) {
      return '<a href="' + esc(src) + '" data-open-image="' + esc(src) + '" title="Open proof">' +
        '<img src="' + esc(src) + '" alt="Proof ' + (i + 1) + '" style="width:44px;height:44px;object-fit:cover;border-radius:6px;border:1px solid #e5ddd0;display:block"></a>';
    }).join("") + '</div>';
  }

  function productById(id) { return D.PRODUCTS.find(function (product) { return product.id === Number(id); }); }
  function validPasswordHash(value) { return typeof value === "string" && /^[a-f0-9]{64}$/i.test(value.trim()); }
  function readCompanyConfig() {
    var config = read(COMPANY_KEY, null);
    return (config && typeof config === "object" && !Array.isArray(config)) ? config : null;
  }
  function adminGateHash() {
    var config = readCompanyConfig();
    // A shared config with a password is authoritative; otherwise fall back to
    // a custom password that only existed on this device, then the default.
    if (config && config.password && validPasswordHash(config.password.hash)) return config.password.hash.trim().toLowerCase();
    var stored = read(PASSWORD_KEY, "");
    return validPasswordHash(stored) ? stored.trim().toLowerCase() : GATE_HASH;
  }
  function configFieldsFromState(source) {
    source = source || {};
    var settings = (source.settings && typeof source.settings === "object" && !Array.isArray(source.settings)) ? source.settings : {};
    return {
      settings: settings,
      logs: Array.isArray(source.logs) ? source.logs : [],
      coupons: Array.isArray(source.coupons) ? source.coupons : [],
      categories: Array.isArray(source.categories) ? source.categories : [],
      reports: Array.isArray(source.reports) ? source.reports : [],
      products: Array.isArray(source.products) ? source.products.map(function (product) {
        return { id: product.id, status: product.status || "active", featured: !!product.featured };
      }) : [],
      banners: Array.isArray(source.banners) ? source.banners : [],
      faqs: Array.isArray(source.faqs) ? source.faqs : []
    };
  }
  function legacyCompanyTimestamp(persisted) {
    var best = 0;
    function consider(value) {
      if (!value) return;
      var parsed = Date.parse(String(value));
      if (isFinite(parsed) && parsed > best) best = parsed;
    }
    if (persisted && typeof persisted === "object") {
      if (persisted.settings) consider(persisted.settings.updatedAt);
      (Array.isArray(persisted.logs) ? persisted.logs : []).forEach(function (entry) {
        if (entry) { consider(entry.date); consider(entry.updatedAt); }
      });
      ["coupons", "categories", "reports", "products", "banners", "faqs"].forEach(function (field) {
        (Array.isArray(persisted[field]) ? persisted[field] : []).forEach(function (item) {
          if (item) { consider(item.updatedAt); consider(item.reviewedAt); }
        });
      });
    }
    return best ? new Date(best).toISOString() : new Date(0).toISOString();
  }
  function applyCompanyConfigToState() {
    var config = readCompanyConfig();
    if (!config) return;
    if (config.settings && typeof config.settings === "object" && !Array.isArray(config.settings)) {
      state.settings = Object.assign({}, state.settings || {}, config.settings);
    }
    if (Array.isArray(config.logs)) state.logs = config.logs;
    if (Array.isArray(config.coupons) && config.coupons.length) state.coupons = config.coupons;
    if (Array.isArray(config.categories) && config.categories.length) state.categories = config.categories;
    if (Array.isArray(config.reports)) state.reports = config.reports;
    if (Array.isArray(config.products) && config.products.length) {
      state.products = config.products.map(function (product) { return Object.assign({}, product); });
    }
    if (Array.isArray(config.banners) && config.banners.length) state.banners = config.banners;
    if (Array.isArray(config.faqs) && config.faqs.length) state.faqs = config.faqs;
    if (config.password && validPasswordHash(config.password.hash)) {
      var hash = config.password.hash.trim().toLowerCase();
      if (read(PASSWORD_KEY, "") !== hash) {
        try { localStorage.setItem(PASSWORD_KEY, JSON.stringify(hash)); } catch (e) {}
      }
    }
  }
  function writeCompanyConfigFromState(extra) {
    var current = readCompanyConfig() || {};
    var next = Object.assign({}, current, extra || {});
    var fields = configFieldsFromState(state);
    next.version = 1;
    next.settings = fields.settings;
    next.logs = fields.logs;
    next.coupons = fields.coupons;
    next.categories = fields.categories;
    next.reports = fields.reports;
    next.products = fields.products;
    next.banners = fields.banners;
    next.faqs = fields.faqs;
    next.updatedAt = new Date().toISOString();
    write(COMPANY_KEY, next);
    return next;
  }
  /* One-time upgrade: move admin settings / audit log / coupon + category
     state / product overrides / company password that only existed on this
     device into the shared config. The upload waits for a pull + timestamp
     merge first so an older local copy can never overwrite a newer remote doc. */
  function scheduleMigratedCompanyUpload(raw) {
    var finished = false;
    var busy = false;
    var timer = null;
    var delay = 1500;
    function stop() {
      finished = true;
      if (timer) { clearTimeout(timer); timer = null; }
      window.removeEventListener("drm:sync-ready", attempt);
      window.removeEventListener("online", onOnline);
    }
    function localStillMatches() {
      try { return localStorage.getItem(COMPANY_KEY) === raw; } catch (e) { return false; }
    }
    function retry() {
      if (finished) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () { timer = null; attempt(); }, delay);
      delay = Math.min(15000, Math.round(delay * 1.6));
    }
    function onOnline() { delay = 1500; attempt(); }
    function attempt() {
      if (finished || busy) return;
      if (!localStillMatches()) { stop(); return; }
      if (!(window.DRM_BACKEND && window.DRM_BACKEND.pullKeys && window.DRM_BACKEND.queuePush)) { retry(); return; }
      busy = true;
      window.DRM_BACKEND.pullKeys([COMPANY_KEY]).then(function (result) {
        busy = false;
        if (finished) return;
        if (!result || !result.ok) { retry(); return; }
        if (localStillMatches()) {
          try { window.DRM_BACKEND.queuePush(COMPANY_KEY, JSON.parse(raw)); } catch (e) {}
        }
        stop();
      }, function () { busy = false; retry(); });
    }
    window.addEventListener("drm:sync-ready", attempt);
    window.addEventListener("online", onOnline);
    timer = setTimeout(function () { timer = null; attempt(); }, 1200);
  }
  function migrateLegacyCompanyConfig(persisted) {
    var legacyPassword = "";
    try { legacyPassword = read(PASSWORD_KEY, ""); } catch (e) {}
    var legacyHash = validPasswordHash(legacyPassword) ? legacyPassword.trim().toLowerCase() : "";
    var hasLegacyPassword = !!legacyHash && legacyHash !== GATE_HASH;
    if (!persisted && !hasLegacyPassword) return;
    var defaults = seedState();
    var source = (persisted && persisted.version === 2) ? persisted : defaults;
    var snapshot = configFieldsFromState(source);
    var differs = JSON.stringify(snapshot) !== JSON.stringify(configFieldsFromState(defaults));
    if (!differs && !hasLegacyPassword) return;
    var stamp = legacyCompanyTimestamp(persisted);
    var stampMs = Date.parse(stamp) || 0;
    var existing = readCompanyConfig();
    if (existing) {
      // The shared config already exists. Only fold in legacy local data when
      // it was changed after the shared config was last updated (so a stale
      // device cannot roll it back), and fill in a company password when the
      // shared config does not have one yet.
      var existingHasPassword = !!(existing.password && validPasswordHash(existing.password.hash));
      var existingStampMs = Date.parse(String(existing.updatedAt || "")) || 0;
      var next = Object.assign({}, existing);
      var adopt = false;
      if (hasLegacyPassword && !existingHasPassword) {
        next.password = { hash: legacyHash, updatedAt: new Date().toISOString() };
        adopt = true;
      }
      if (differs && persisted && persisted.version === 2 && stampMs > existingStampMs) {
        Object.assign(next, snapshot);
        if (existingHasPassword) next.password = existing.password;
        adopt = true;
      }
      if (!adopt) return;
      // Ensure the merged local doc carries the newest timestamp so the pull
      // merge keeps it and uploads it to Supabase.
      next.updatedAt = new Date(Math.max(Date.now(), existingStampMs + 1, (differs && persisted && persisted.version === 2 && stampMs > existingStampMs) ? stampMs : 0)).toISOString();
      var nextRaw = JSON.stringify(next);
      try { localStorage.setItem(COMPANY_KEY, nextRaw); } catch (e) { return; }
      scheduleMigratedCompanyUpload(nextRaw);
      return;
    }
    var doc = Object.assign({ version: 1, updatedAt: stamp }, snapshot);
    if (hasLegacyPassword) doc.password = { hash: legacyHash, updatedAt: stamp };
    var raw = JSON.stringify(doc);
    try { localStorage.setItem(COMPANY_KEY, raw); } catch (e) { return; }
    scheduleMigratedCompanyUpload(raw);
  }
  function pullCompanyConfigQuick(maxMs) {
    return new Promise(function (resolve) {
      var done = false;
      function finish(value) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(value);
      }
      var timer = setTimeout(function () { finish(false); }, maxMs || 2500);
      try {
        if (!(window.DRM_BACKEND && window.DRM_BACKEND.pullKeys)) { finish(false); return; }
        window.DRM_BACKEND.pullKeys([COMPANY_KEY]).then(function (result) { finish(!!(result && result.ok)); }, function () { finish(false); });
      } catch (e) { finish(false); }
    });
  }
  function orderTotal(order) {
    if (typeof order.total === "number") return order.total;
    return (order.items || []).reduce(function (sum, item) {
      if (typeof D.orderItemPriceCents === "function") return sum + D.orderItemPriceCents(item) * (Number(item && item.qty) || 0);
      var product = productById(item && (item.productId !== undefined && item.productId !== null && item.productId !== "" ? item.productId : item.id));
      return sum + (product ? product.price * item.qty : 0);
    }, 0);
  }
  function payoutMethodText(payout) {
    if (payout.method === "crypto") {
      return "crypto · " + esc(payout.network || "network") + (payout.address ? " · " + esc(payout.address) : "");
    }
    return esc(String(payout.method || "bank_transfer").replace(/_/g, " "));
  }
  function adminCoinAmount(value) {
    return Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 8 });
  }
  function adminUsdt(cents) {
    return Number(Number(cents || 0) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " USDT";
  }
  function newestFirst(list, getDate) {
    return (list || []).slice().sort(function (a, b) {
      var da = new Date(getDate ? getDate(a) : (a && (a.date || a.createdAt || a.joined || a.requestedAt || a.updatedAt || 0)) || 0).getTime() || 0;
      var db = new Date(getDate ? getDate(b) : (b && (b.date || b.createdAt || b.joined || b.requestedAt || b.updatedAt || 0)) || 0).getTime() || 0;
      if (db !== da) return db - da;
      return (Number(b && b.id) || 0) - (Number(a && a.id) || 0);
    });
  }
  function formatDate(value) {
    if (!value) return "—";
    var date = new Date(String(value).replace(" ", "T"));
    return isNaN(date.getTime()) ? String(value) : date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  }
  function formatDateTime(value) {
    if (!value) return "—";
    var date = new Date(String(value).replace(" ", "T"));
    return isNaN(date.getTime()) ? String(value) : date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }
  function badge(text, tone) { return '<span class="badge ' + (tone || "badge-yellow") + '">' + esc(text) + "</span>"; }
  function notice(text, tone) { return '<div class="notice ' + (tone || "") + '">' + icon(tone === "warn" ? "alert" : "info", 14) + "<span>" + text + "</span></div>"; }
  function emptyRow(cols, text) { return '<tr><td colspan="' + cols + '" class="muted" style="text-align:center;padding:1.2rem">' + (text || "Nothing here yet.") + "</td></tr>"; }

  function seedState() {
    return {
      version: 2,
      customers: [],
      applications: [],
      products: D.PRODUCTS.map(function (product) {
        return { id: product.id, name: product.name, store: product.store, price: product.price, stock: product.stock, status: "active", featured: false };
      }),
      orders: [],
      payouts: [],
      refunds: [],
      coupons: D.COUPONS.map(function (coupon, index) {
        return Object.assign({}, coupon, { id: index + 1, active: true, used: [38, 12, 21, 6, 9][index] || 0 });
      }),
      categories: D.CATEGORIES.map(function (category) {
        var count = D.PRODUCTS.filter(function (product) { return product.categorySlug === category.slug; }).length;
        return { slug: category.slug, name: category.name, emoji: category.emoji, children: category.children.length, products: count, active: true };
      }),
      reviews: [],
      reports: [],
      tickets: [],
      faqs: (window.FAQ_GROUPS || []).reduce(function (list, group) {
        return list.concat(group.items.map(function (item, index) {
          return { id: group.category + "-" + index, category: group.category, question: item[0], answer: item[1], active: true };
        }));
      }, []),
      banners: [
        { id: 1, title: "Everyday finds, extraordinary prices.", active: true },
        { id: 2, title: "The tech desk refresh.", active: true },
        { id: 3, title: "Small joys for home.", active: true }
      ],
      settings: { site_name: "DOLLARAMA", tagline: "Everyday finds, extraordinary prices.", support_email: "support@dollarama.example", commission: 10 },
      logs: []
    };
  }

  var state = null;

  /* Rebuilds the admin state from the persisted admin doc + latest live
     sections (registrations, orders, payouts, returns, reviews, tickets,
     applications). Called once at boot and again on every sync / storage
     event so new registrations and requests appear in the panel instantly. */
  function hydrateState() {
  var __persistedHeavy = false;
  if (!state || state.version !== 2) {
    var persistedState = read(STATE_KEY, null);
    var persistedLegacy = (persistedState && persistedState.version === 2) ? persistedState : null;
    state = persistedLegacy || seedState();
    if (persistedLegacy) {
      try { __persistedHeavy = JSON.stringify(persistedLegacy) !== JSON.stringify(persistedStateSnapshot(persistedLegacy)); } catch (e) { __persistedHeavy = false; }
    }
    migrateLegacyCompanyConfig(persistedLegacy);
  }
  applyCompanyConfigToState();
  var __beforeHydrate = JSON.stringify(state);
  // Live data synced since the admin state was last opened.
  var initialStatusOverrides = read(GLOBAL_STATUS_KEY, {});
  state.orders = read("dollarama-preview-all-orders", []).map(function (order) {
    return Object.assign({}, order, { adminStatus: initialStatusOverrides[order.number] || order.status });
  });
  state.tickets = read(TICKETS_KEY, []).map(function (ticket) {
    return { id: ticket.id, number: ticket.number, subject: ticket.subject, customer: ticket.name, status: ticket.status, priority: "normal", date: ticket.date };
  });
  state.payouts = read("dollarama-preview-all-payouts", []);
  state.refunds = read("dollarama-preview-all-returns", []).map(function (item) {
    var relatedOrder = read("dollarama-preview-all-orders", []).find(function (order) { return order.number === item.order; });
    return { id: item.id, order: item.order, customer: item.customer, amount: item.amount || (relatedOrder ? relatedOrder.total : 0), kind: "return", status: item.status, reason: item.reason, date: item.date };
  });
  state.reviews = read("dollarama-preview-all-reviews", []);
  function readAllSellerApplications() {
    var apps = [];
    var seen = {};
    function add(app) {
      if (!app || !app.email) return;
      var email = String(app.email).toLowerCase();
      if (seen[email]) {
        // merge: prefer one with status/date changes (newer)
        var prev = seen[email];
        if ((app.date || "") >= (prev.date || "")) { Object.assign(prev, app); }
        return;
      }
      var entry = {
        id: app.id || (900 + apps.length), store: app.store, applicant: app.name || app.applicant,
        email: app.email, country: app.country || "", status: app.status || "pending",
        date: app.date, description: app.description || "", phone: app.phone || "",
        verification: app.verification || null
      };
      seen[email] = entry;
      apps.push(entry);
    }
    // scan all scoped keys in localStorage
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k || k.indexOf(APPLICATION_KEY) !== 0) continue;
        try { add(JSON.parse(localStorage.getItem(k))); } catch (e) {}
      }
    } catch (e) {}
    // also read unscoped
    try { add(read(APPLICATION_KEY, null)); } catch (e) {}
    return apps;
  }
  readAllSellerApplications().forEach(function (localApplication) {
    var existingApplication = state.applications.find(function (item) {
      return String(item.email || "").toLowerCase() === String(localApplication.email || "").toLowerCase() || (item.store && item.store === localApplication.store);
    });
    if (existingApplication) {
      existingApplication.status = localApplication.status || existingApplication.status;
      existingApplication.verification = localApplication.verification || existingApplication.verification;
      existingApplication.email = localApplication.email || existingApplication.email;
      existingApplication.applicant = localApplication.applicant || existingApplication.applicant;
      existingApplication.store = localApplication.store || existingApplication.store;
      existingApplication.phone = localApplication.phone || existingApplication.phone;
      existingApplication.date = localApplication.date || existingApplication.date;
    } else {
      state.applications.push(localApplication);
    }
  });
  // Registered accounts (register page) plus the current session.
  read("dollarama-preview-registered-users", []).forEach(function (account) {
    var email = String(account.email || "").toLowerCase();
    if (!email) return;
    var existing = state.customers.find(function (user) { return String(user.email).toLowerCase() === email; });
    if (existing) {
      existing.name = account.name || existing.name;
      // The shared registry is authoritative for UID and account state; keep a
      // cached admin state row from showing an old randomly-assigned UID.
      if (account.uid) existing.uid = account.uid;
      if (!existing.uid) existing.uid = account.uid || "";
      if (account.role) existing.role = account.role;
      if (account.status) existing.status = account.status;
      if (account.store) existing.store = account.store;
      if (account.joined) existing.joined = account.joined;
      existing.orders = Math.max(Number(existing.orders) || 0, Number(account.orders) || 0);
      existing.spent = Math.max(Number(existing.spent) || 0, Number(account.spent) || 0);
      // Never copy credential hashes into the admin cache/doc.
      if (Object.prototype.hasOwnProperty.call(existing, "passwordHash")) delete existing.passwordHash;
    } else {
      var customerCopy = Object.assign({ store: null }, account);
      if (Object.prototype.hasOwnProperty.call(customerCopy, "passwordHash")) delete customerCopy.passwordHash;
      state.customers.push(customerCopy);
    }
  });
  var sessionUser = read(D.keys.user, null);
  if (sessionUser && sessionUser.email) {
    var sessionEmail = String(sessionUser.email).toLowerCase();
    if (!state.customers.some(function (user) { return String(user.email).toLowerCase() === sessionEmail; })) {
      state.customers.push({
        id: Date.now(), uid: (D.uidForEmail ? D.uidForEmail(sessionUser.email) : ""), name: sessionUser.name, email: sessionUser.email, role: D.roleForEmail ? D.roleForEmail(sessionUser.email) : "customer",
        status: "active", joined: new Date().toISOString(), orders: 0, spent: 0, store: null
      });
    }
  }
  // Approved sellers should be visibly sellers, not customers.
  state.applications.forEach(function (application) {
    var email = String(application.email || "").toLowerCase();
    var match = state.customers.find(function (user) { return String(user.email).toLowerCase() === email; });
    if (application.status === "approved") {
      if (match) { match.role = "seller"; match.store = application.store; match.sellerPending = null; }
      else {
        state.customers.push({
          id: 8000 + Number(application.id), uid: (D.uidForEmail ? D.uidForEmail(application.email) : ""), name: application.applicant, email: application.email,
          role: "seller", status: "active", joined: application.date, orders: 0, spent: 0, store: application.store
        });
      }
    } else if (application.status === "pending" && match) {
      match.sellerPending = application.store;
    }
  });
  state.products = D.PRODUCTS.map(function (product) {
    var existing = state.products.find(function (item) { return item.id === product.id; });
    return {
      id: product.id, name: product.name, store: product.store, price: product.price, stock: product.stock,
      status: existing ? existing.status : "active",
      featured: existing ? existing.featured : false
    };
  });
  var roleOverrides = read("dollarama-preview-role-overrides", {});
  state.customers.forEach(function (account) {
    var override = roleOverrides[String(account.email).toLowerCase()];
    if (override) account.role = override;
  });
  var ownerEmail = String((D.SITE && D.SITE.ownerEmail) || "").toLowerCase();
  state.customers.forEach(function (account) {
    if (String(account.email).toLowerCase() === ownerEmail) {
      account.role = "admin";
      account.owner = true;
    }
  });
  // Ensure every customer has a 6-digit UID for admin identification.
  var uidUsed = {};
  state.customers.forEach(function (account) { if (account.uid) uidUsed[String(account.uid)] = true; });
  var uidChanged = false;
  state.customers.forEach(function (account) {
    if (account.uid) return;
    var uid;
    do { uid = String(Math.floor(100000 + Math.random() * 900000)); } while (uidUsed[uid]);
    uidUsed[uid] = true;
    account.uid = uid;
    uidChanged = true;
  });
  if (uidChanged) {
    var reg = read("dollarama-preview-registered-users", []);
    var regChanged = false;
    state.customers.forEach(function (account) {
      var email = String(account.email || "").toLowerCase();
      var rec = reg.find(function (r) { return String(r.email || "").toLowerCase() === email; });
      if (rec && !rec.uid && account.uid) { rec.uid = account.uid; regChanged = true; }
    });
    if (regChanged) write("dollarama-preview-registered-users", reg);
  }
  // Persist only when hydration actually added/changed something (avoids
  // write loops between open admin tabs).
  var __hydratedChanged = JSON.stringify(state) !== __beforeHydrate;
  if (__hydratedChanged || __persistedHeavy) write(STATE_KEY, persistedStateSnapshot());
  return __hydratedChanged;
  }
  hydrateState();
  function save(extra) {
    write(STATE_KEY, persistedStateSnapshot());
    writeCompanyConfigFromState(extra);
  }
  function log(action, entity) {
    state.logs.unshift({ action: action, entity: entity || "marketplace", actor: "Admin", date: new Date().toISOString() });
    state.logs = state.logs.slice(0, 60);
  }
  function syncGlobalOrderStatus(number, status, message) {
    var list = read("dollarama-preview-all-orders", []);
    var now = new Date().toISOString();
    write("dollarama-preview-all-orders", list.map(function (order) {
      if (order.number !== number) return order;
      var timeline = (order.timeline || []).slice();
      if (!timeline.some(function (event) { return event.status === status; })) {
        timeline.push({ status: status, message: message || ("Order marked " + status + "."), date: now });
      }
      return Object.assign({}, order, { status: status, adminStatus: status, updatedAt: now, timeline: timeline });
    }));
  }
  function adminOrderStatus(order) {
    var overrides = read(GLOBAL_STATUS_KEY, {});
    return overrides[order.number] || order.adminStatus || order.status;
  }
  function applyOrderStatus(number, status, message) {
    var now = new Date().toISOString();
    var overrides = read(GLOBAL_STATUS_KEY, {});
    overrides[number] = status;
    write(GLOBAL_STATUS_KEY, overrides);
    var scoped = read(ORDER_STATUS_KEY, {});
    scoped[number] = status;
    write(ORDER_STATUS_KEY, scoped);
    state.orders = newestFirst(state.orders).map(function (order) {
      return order.number === number ? Object.assign({}, order, { status: status, adminStatus: status, updatedAt: now }) : order;
    });
    syncGlobalOrderStatus(number, status, message);
  }
  function commissionConfig() {
    return D.commissionSettings ? D.commissionSettings() : { seller: 10, admin: 5, resaleDiscount: 15 };
  }
  function feeSummary() {
    var cfg = commissionConfig();
    var seller = Number(cfg.seller) || 0;
    var admin = Number(cfg.admin) || 0;
    var total = Math.min(100, Math.round((seller + admin) * 100) / 100);
    // Seller receives gross minus company (admin) commission only.
    var net = Math.max(0, Math.round((100 - admin) * 100) / 100);
    return {
      seller: seller, admin: admin, total: total, net: net,
      resaleDiscount: Number(cfg.resaleDiscount) || 0
    };
  }
  function sellerNetCents(total) {
    return Math.round(total * feeSummary().net / 100);
  }
  /* Seller credit for one order, using the same breakdown as the seller's
     wallet (own lines only, coupon discount applied, shipping/tax excluded).
     Mixed-store orders can carry a different sellerEmail on each line. */
  function orderSellerEmails(order) {
    var emails = [];
    function add(value) {
      var email = String(value || "").trim().toLowerCase();
      if (email && emails.indexOf(email) === -1) emails.push(email);
    }
    if (order) {
      add(order.sellerEmail || order.seller_email);
      (Array.isArray(order.items) ? order.items : []).forEach(function (item) {
        add(item && (item.sellerEmail || item.seller_email));
      });
    }
    return emails;
  }
  function orderSellerBreakdowns(order) {
    if (!order || typeof D.orderSellerBreakdown !== "function") return [];
    return orderSellerEmails(order).map(function (email) {
      return D.orderSellerBreakdown(order, email);
    }).filter(function (b) { return b && b.matched; });
  }
  function orderSellerNetCents(order) {
    if (!order) return 0;
    if (typeof D.orderSellerBreakdown === "function") {
      return orderSellerBreakdowns(order).reduce(function (sum, b) {
        return sum + (Number(b.net) || 0);
      }, 0);
    }
    var email = String(order.sellerEmail || order.seller_email || "").trim().toLowerCase();
    return email ? sellerNetCents(orderTotal(order)) : 0;
  }
  function sellerEconomicsForOrders(orders, includeOrder) {
    var totals = { orders: 0, gross: 0, net: 0, cost: 0, profit: 0, commissionTarget: 0 };
    (Array.isArray(orders) ? orders : []).forEach(function (order) {
      if (!order || (includeOrder && !includeOrder(order))) return;
      var breakdowns = orderSellerBreakdowns(order);
      if (!breakdowns.length) return;
      totals.orders += 1;
      breakdowns.forEach(function (b) {
        totals.gross += Number(b.gross) || 0;
        totals.net += Number(b.net) || 0;
        totals.cost += Number(b.cost) || 0;
        totals.profit += Number(b.profit) || 0;
      });
    });
    totals.commissionTarget = Math.round(totals.gross * feeSummary().seller / 100);
    return totals;
  }
  function markAllOrdersDelivered() {
    var pending = state.orders.filter(function (order) {
      var st = adminOrderStatus(order);
      return st !== "delivered" && st !== "cancelled" && st !== "refunded";
    });
    if (!pending.length) return { count: 0, credited: 0, skipped: 0 };
    var now = new Date().toISOString();
    var overrides = read(GLOBAL_STATUS_KEY, {});
    var scoped = read(ORDER_STATUS_KEY, {});
    var numbers = {};
    var credited = 0;
    var skipped = 0;
    pending.forEach(function (order) {
      var status = adminOrderStatus(order);
      var closed = status === "cancelled" || status === "refunded";
      var sellerApproved = !!(order && (order.sellerApprovedAt || (order.sellerApprovals && order.sellerEmail && order.sellerApprovals[String(order.sellerEmail).toLowerCase()])));
      var waitingSeller = !!order.sellerEmail && !sellerApproved && !closed;
      if (waitingSeller) { skipped += 1; return; }
      numbers[order.number] = true;
      overrides[order.number] = "delivered";
      scoped[order.number] = "delivered";
      if (order.sellerEmail) credited += orderSellerNetCents(order);
    });
    write(GLOBAL_STATUS_KEY, overrides);
    write(ORDER_STATUS_KEY, scoped);
    state.orders = state.orders.map(function (order) {
      if (!numbers[order.number]) return order;
      return Object.assign({}, order, { status: "delivered", adminStatus: "delivered", updatedAt: now });
    });
    write("dollarama-preview-all-orders", read("dollarama-preview-all-orders", []).map(function (order) {
      if (!numbers[order.number]) return order;
      var timeline = (order.timeline || []).slice();
      if (!timeline.some(function (event) { return event.status === "delivered"; })) {
        timeline.push({ status: "delivered", message: "Delivered by the company.", date: now });
      }
      return Object.assign({}, order, { status: "delivered", updatedAt: now, timeline: timeline });
    }));
    return { count: Object.keys(numbers).length, credited: credited, skipped: skipped };
  }
  function adminSellers() {
    var seen = {};
    var list = [];
    function add(name, email, store) {
      var key = String(email || "").trim().toLowerCase();
      if (!key || seen[key]) return;
      seen[key] = true;
      list.push({ name: name || store || key, email: key, store: store || name || key });
    }
    state.customers.filter(function (user) { return user.role === "seller"; }).forEach(function (user) {
      add(user.store || user.name, user.email, user.store || user.name);
    });
    read("dollarama-preview-registered-users", []).filter(function (user) { return user.role === "seller"; }).forEach(function (user) {
      add(user.store || user.name, user.email, user.store || user.name);
    });
    return list;
  }

  function sellerInventoryItems(sellerEmail) {
    var email = String(sellerEmail || "").trim().toLowerCase();
    if (!email) return [];
    // Seller products are stored per-seller (scoped catalog key).
    var scoped = read("dollarama-preview-seller-catalog@@" + email, null);
    var legacy = null;
    try { legacy = JSON.parse(localStorage.getItem("dollarama-preview-seller-catalog")); } catch (e) {}
    var list = Array.isArray(scoped) ? scoped : (Array.isArray(legacy) ? legacy : []);
    var filtered = list.filter(function (item) {
      if (!item) return false;
      if (item.sellerEmail) return String(item.sellerEmail).toLowerCase() === email;
      return true;
    });
    // Fallback: if no catalog products found, show storefront products that match this seller's store.
    if (!filtered.length) {
      filtered = D.PRODUCTS.filter(function (product) {
        var seller = adminSellers().find(function (s) { return s.email === email; });
        if (!seller) return false;
        return String(product.store || "").toLowerCase() === String(seller.store || "").toLowerCase();
      });
    }
    // Show every product in the seller's store, including out-of-stock ones
    // (stock 0 is labelled in the dropdown; in-stock items are listed first).
    var seen = {};
    var out = filtered.filter(function (item) {
      var id = String(item.id || item.productId || item.name || "");
      if (!id || seen[id]) return false;
      seen[id] = true;
      return true;
    });
    out.sort(function (a, b) {
      var as = Number(a.stock) > 0 ? 0 : 1;
      var bs = Number(b.stock) > 0 ? 0 : 1;
      return as - bs;
    });
    return out;
  }

  var GROUPS = [
    { title: "Overview", items: [["overview", "Dashboard", "home"]] },
    { title: "Marketplace", items: [["customers", "Users & customers", "users"], ["sellers", "Sellers & applications", "store"], ["products", "Products", "box"], ["orders", "Orders", "package"], ["sendorder", "Send order", "send"], ["deliverall", "Deliver all & fees", "check-circle"], ["reviews", "Reviews", "star"], ["reports", "Reports", "alert"]] },
    { title: "Finance", items: [["payouts", "Seller payouts", "wallet"], ["deposits", "Deposit requests", "wallet"], ["loans", "Loan requests", "wallet"], ["balances", "Balance adjuster", "chart"], ["crypto", "Crypto addresses", "card"], ["refunds", "Refunds & returns", "refresh"], ["coupons", "Coupons", "tag"]] },
    { title: "Content", items: [["categories", "Categories", "grid"]] },
    { title: "Support", items: [["livechat", "Customer service", "message"], ["support", "Support tickets", "help"]] },
    { title: "System", items: [["settings", "Settings", "settings"], ["audit", "Audit logs", "list"]] }
  ];
  var TITLES = {};
  GROUPS.forEach(function (group) { group.items.forEach(function (item) { TITLES[item[0]] = item[1]; }); });

  function adminCounts() {
    var pendingApps = state.applications.filter(function (application) { return application.status === "pending"; }).length;
    var openTickets = state.tickets.filter(function (ticket) { return ticket.status === "open" || ticket.status === "pending"; }).length;
    var openReports = state.reports.filter(function (report) { return report.status === "open"; }).length;
    var chatUnread = serviceUnreadCount();
    var pendingDeposits = read("dollarama-preview-deposit-requests", []).filter(function (request) { return request.status === "pending"; }).length;
    var pendingPayouts = state.payouts.filter(function (payout) { return payout.status === "requested"; }).length;
    var pendingLoans = read("dollarama-preview-loans", []).filter(function (loan) { return loan.status === "pending"; }).length;
    var pendingRefunds = (state.refunds || []).filter(function (refund) { return refund.status === "requested"; }).length;
    var newOrders = (state.orders || []).filter(function (order) {
      var st = adminOrderStatus(order);
      return st === "placed" || st === "pending";
    }).length;
    var awaitingDelivery = (state.orders || []).filter(function (order) {
      var st = adminOrderStatus(order);
      return st !== "delivered" && st !== "cancelled" && st !== "refunded";
    }).length;
    return {
      sellers: pendingApps,
      support: openTickets,
      reports: openReports,
      livechat: chatUnread,
      deposits: pendingDeposits,
      payouts: pendingPayouts,
      loans: pendingLoans,
      refunds: pendingRefunds,
      orders: newOrders,
      deliverall: awaitingDelivery
    };
  }

  /* ── live admin notifications ─────────────────────
     The admin bell derives its feed from the same synced sections the
     dashboard already reads (accounts, applications, orders, requests,
     tickets, chats, reports) so every device sees new activity without a
     reload. A small per-browser map remembers which events were already seen
     so the unread badge only counts activity that arrived after this admin
     last looked, and newly arriving events raise it immediately. */
  function adminNotifTime(value) {
    if (!value) return 0;
    var t = Date.parse(String(value));
    return isFinite(t) ? t : 0;
  }
  function adminNotifSnippet(text, max) {
    var str = String(text || "").replace(/\s+/g, " ").trim();
    var limit = max || 90;
    return str.length > limit ? str.slice(0, limit - 1) + "…" : str;
  }
  function adminOrderEventIso(order) {
    if (!order) return "";
    if (order.updatedAt || order.createdAt) return order.updatedAt || order.createdAt;
    var timeline = Array.isArray(order.timeline) ? order.timeline : [];
    if (timeline.length && timeline[0] && timeline[0].date) return timeline[0].date;
    return order.date || "";
  }
  function adminNotificationEvents() {
    var events = [];
    function push(ev) {
      if (!ev || !ev.id) return;
      var isoText = ev.iso === undefined || ev.iso === null ? "" : String(ev.iso);
      ev.at = adminNotifTime(isoText);
      ev.atReliable = ev.at > 0 && /T|\d{1,2}:\d{2}/.test(isoText);
      events.push(ev);
    }
    // Newly registered accounts (customers and sellers; company accounts excluded).
    var registry = read("dollarama-preview-registered-users", []);
    var seenUsers = {};
    (Array.isArray(registry) ? registry : []).forEach(function (account) {
      if (!account || !account.email) return;
      var email = String(account.email).trim().toLowerCase();
      if (!email || seenUsers[email]) return;
      seenUsers[email] = true;
      if (String(account.role || "").toLowerCase() === "admin") return;
      push({
        id: "user:" + email, iso: account.joined || "", icon: "user", panel: "customers",
        title: "New account registered",
        body: (account.name || email) + " · " + (account.role || "customer") + (account.store ? " · " + account.store : "")
      });
    });
    // Pending seller applications.
    (state.applications || []).forEach(function (app) {
      if (!app || String(app.status || "").toLowerCase() !== "pending") return;
      var email = String(app.email || "").trim().toLowerCase();
      push({
        id: "app:" + (email || app.id), iso: app.date || "", icon: "store", panel: "sellers",
        title: "Seller application waiting",
        body: (app.store || "Store") + " · " + (app.applicant || email) + (app.country ? " · " + app.country : "")
      });
    });
    // New orders awaiting attention.
    var overrides = read(GLOBAL_STATUS_KEY, {});
    (state.orders || []).forEach(function (order) {
      if (!order) return;
      var status = String((overrides && order.number != null ? overrides[order.number] : "") || order.adminStatus || order.status || "").toLowerCase();
      if (status !== "placed" && status !== "pending") return;
      var customer = (order.customer && order.customer.name) || order.customerName || "Customer";
      push({
        id: "order:" + String(order.number || order.id), iso: adminOrderEventIso(order), icon: "package", panel: "orders",
        title: "New order " + (order.number || ""),
        body: customer + " · " + money(orderTotal(order))
      });
    });
    // Pending deposit requests.
    (read("dollarama-preview-deposit-requests", []) || []).forEach(function (deposit) {
      if (!deposit || String(deposit.status || "").toLowerCase() !== "pending") return;
      push({
        id: "deposit:" + String(deposit.id != null ? deposit.id : (deposit.email || "") + (deposit.date || "")), iso: deposit.date || "", icon: "wallet", panel: "deposits",
        title: "Deposit request waiting",
        body: (deposit.name || deposit.email || "Seller") + " · " + adminUsdt(deposit.amount)
      });
    });
    // Pending loan requests.
    (read("dollarama-preview-loans", []) || []).forEach(function (loan) {
      if (!loan || String(loan.status || "").toLowerCase() !== "pending") return;
      var reqCents = Number(loan.amountCents || 0) || Math.round(Number(loan.amount || 0) * 100);
      push({
        id: "loan:" + String(loan.id != null ? loan.id : (loan.email || "") + (loan.date || "")), iso: loan.date || "", icon: "wallet", panel: "loans",
        title: "Loan request waiting",
        body: (loan.sellerName || loan.store || loan.email || "Seller") + " · " + money(reqCents)
      });
    });
    // Withdrawal requests.
    (state.payouts || []).forEach(function (payout) {
      if (!payout || String(payout.status || "").toLowerCase() !== "requested") return;
      push({
        id: "payout:" + String(payout.id != null ? payout.id : (payout.email || "") + (payout.date || "")), iso: payout.date || payout.requestedAt || "", icon: "wallet", panel: "payouts",
        title: "Withdrawal request waiting",
        body: (payout.store || payout.name || payout.email || "Seller") + " · " + money(payout.amount)
      });
    });
    // Return / refund requests.
    (state.refunds || []).forEach(function (refund) {
      if (!refund || String(refund.status || "").toLowerCase() !== "requested") return;
      push({
        id: "refund:" + String(refund.id != null ? refund.id : (refund.order || "") + (refund.date || "")), iso: refund.date || "", icon: "refresh", panel: "refunds",
        title: "Return request waiting",
        body: (refund.customer || "Customer") + " · " + (refund.order || "") + (refund.reason ? " · " + refund.reason : "")
      });
    });
    // Open support tickets.
    (state.tickets || []).forEach(function (ticket) {
      if (!ticket) return;
      var status = String(ticket.status || "").toLowerCase();
      if (status !== "open" && status !== "pending") return;
      push({
        id: "ticket:" + String(ticket.id != null ? ticket.id : ticket.number || ticket.date || ""), iso: ticket.date || "", icon: "help", panel: "support",
        title: "Support ticket open",
        body: (ticket.subject || ticket.number || "Ticket") + (ticket.customer ? " · " + ticket.customer : "")
      });
    });
    // Unread customer service messages, grouped by chat thread.
    var chatThreads = {};
    (read(LIVE_CHAT_KEY, []) || []).forEach(function (message) {
      if (!message || message.role !== "customer" || message.readByAdmin) return;
      var thread = String(message.thread || message.email || message.name || "chat");
      var entry = chatThreads[thread];
      if (!entry) entry = chatThreads[thread] = { count: 0, latest: null, latestAt: -1 };
      entry.count += 1;
      var t = adminNotifTime(message.date);
      if (!entry.latest || t >= entry.latestAt) { entry.latest = message; entry.latestAt = t; }
    });
    Object.keys(chatThreads).forEach(function (thread) {
      var entry = chatThreads[thread];
      var msg = entry.latest || {};
      push({
        id: "chat:" + thread + ":" + String(msg.id != null ? msg.id : entry.latestAt), iso: msg.date || "", icon: "message", panel: "livechat",
        title: "New customer message" + (entry.count > 1 ? " (" + entry.count + ")" : ""),
        body: (msg.name || msg.email || "Customer") + ": " + adminNotifSnippet(msg.body || "Sent an attachment")
      });
    });
    // Unread store conversations (customer <-> seller messages) that the admin
    // has not opened yet, grouped per seller store thread.
    var storeChatThreads = {};
    sellerMessageScopes().forEach(function (sellerEmail) {
      var storeName = storeSellerName(sellerEmail);
      readStoreSellerMessages(sellerEmail).forEach(function (message) {
        if (!message || message.role === "admin" || message.readByAdmin) return;
        var thread = String(message.thread || "legacy");
        var cid = storeThreadKey(sellerEmail, thread);
        var entry = storeChatThreads[cid];
        if (!entry) entry = storeChatThreads[cid] = { count: 0, latest: null, latestAt: -1, sellerEmail: sellerEmail, storeName: storeName };
        entry.count += 1;
        var t = adminNotifTime(message.date);
        if (!entry.latest || t >= entry.latestAt) { entry.latest = message; entry.latestAt = t; }
      });
    });
    Object.keys(storeChatThreads).forEach(function (cid) {
      var entry = storeChatThreads[cid];
      var msg = entry.latest || {};
      var fromSeller = msg.role === "seller";
      push({
        id: "storechat:" + cid + ":" + String(msg.id != null ? msg.id : entry.latestAt), iso: msg.date || "", icon: "message", panel: "livechat",
        title: (fromSeller ? "New seller message" : "New store message") + (entry.count > 1 ? " (" + entry.count + ")" : ""),
        body: entry.storeName + " · " + (msg.customerName || msg.thread || "Customer") + ": " + adminNotifSnippet(msg.body || (msg.image ? "Sent an attachment" : ""))
      });
    });
    // Open reports.
    (state.reports || []).forEach(function (report) {
      if (!report || String(report.status || "").toLowerCase() !== "open") return;
      push({
        id: "report:" + String(report.id != null ? report.id : (report.target || "") + (report.date || "")), iso: report.date || "", icon: "alert", panel: "reports",
        title: "New report to review",
        body: (report.reason || "Report") + (report.target ? " · " + report.target : "")
      });
    });
    events.sort(function (a, b) {
      if (b.at !== a.at) return b.at - a.at;
      return String(b.id).localeCompare(String(a.id));
    });
    return events;
  }
  function loadAdminNotifState(events) {
    if (adminNotifState) return adminNotifState;
    try {
      var parsed = JSON.parse(localStorage.getItem(ADMIN_NOTIF_STATE_KEY) || "null");
      if (parsed && typeof parsed === "object" && parsed.seen && typeof parsed.seen === "object") {
        adminNotifState = {
          seen: parsed.seen,
          unread: (parsed.unread && typeof parsed.unread === "object") ? parsed.unread : {},
          baselineAt: Number(parsed.baselineAt) || (Date.now() - 5 * 60 * 1000)
        };
        return adminNotifState;
      }
    } catch (e) {}
    // First visit on this browser: existing activity is history. Events that
    // were already timestamped before this visit (for example old accounts
    // arriving with the first remote sync) are also treated as history, while
    // anything that happened recently or arrives later counts as unread.
    var seen = {};
    (events || []).forEach(function (ev) { seen[ev.id] = 1; });
    adminNotifState = { seen: seen, unread: {}, baselineAt: Date.now() - 5 * 60 * 1000 };
    saveAdminNotifState();
    return adminNotifState;
  }
  function saveAdminNotifState() {
    if (!adminNotifState) return;
    try { localStorage.setItem(ADMIN_NOTIF_STATE_KEY, JSON.stringify(adminNotifState)); } catch (e) {}
  }
  function adminUnreadCount(events, st) {
    var count = 0;
    (events || []).forEach(function (ev) { if (st && st.unread && st.unread[ev.id]) count += 1; });
    return count;
  }
  function renderAdminNotifPanel(events, st, unread) {
    var panel = document.getElementById("admin-notif-panel");
    if (!panel) return;
    panel.hidden = !adminNotifPanelOpen;
    var btn = document.getElementById("admin-notif-btn");
    if (btn) btn.setAttribute("aria-expanded", adminNotifPanelOpen ? "true" : "false");
    if (!adminNotifPanelOpen) return;
    if (!document.getElementById("admin-panel")) {
      panel.innerHTML = '<div class="empty-mini" style="padding:.8rem;color:var(--muted)">Unlock the company dashboard to see notifications.</div>';
      return;
    }
    panel.innerHTML =
      '<div class="admin-notif-head"><strong>Notifications</strong>' +
        (unread ? '<button type="button" class="btn btn-ghost btn-sm" data-admin-notif-read-all>Mark all read</button>' : "") +
      "</div>" +
      '<div class="admin-notif-list">' +
        (events.length ? events.slice(0, 25).map(function (ev) {
          var isUnread = !!(st.unread && st.unread[ev.id]);
          return '<button type="button" class="admin-notif-item' + (isUnread ? " unread" : "") + '" data-admin-notif-open="' + esc(ev.panel || "overview") + '" data-admin-notif-id="' + esc(ev.id) + '">' +
            '<span class="notif-icon">' + icon(ev.icon || "bell", 14) + "</span>" +
            '<span class="admin-notif-copy"><strong>' + esc(ev.title || "Notification") + "</strong><span>" + esc(ev.body || "") + "</span>" +
              (ev.iso || ev.at ? "<time>" + esc(formatDateTime(ev.iso || (ev.at ? new Date(ev.at).toISOString() : ""))) + "</time>" : "") +
            "</span>" +
            (isUnread ? '<span class="admin-notif-dot" aria-label="Unread"></span>' : "") +
          "</button>";
        }).join("") : '<div class="empty-mini" style="padding:.8rem">No notifications yet.</div>') +
      "</div>";
  }
  function refreshAdminNotifications() {
    var badge = document.getElementById("admin-notif-badge");
    var btn = document.getElementById("admin-notif-btn");
    if (!badge || !btn) return;
    if (!document.getElementById("admin-panel")) {
      badge.hidden = true;
      badge.textContent = "0";
      btn.setAttribute("aria-label", "Notifications");
      renderAdminNotifPanel([], { unread: {} }, 0);
      return;
    }
    var events = adminNotificationEvents();
    var st = loadAdminNotifState(events);
    var changed = false;
    var present = {};
    events.forEach(function (ev) {
      present[ev.id] = true;
      if (!st.seen[ev.id]) {
        st.seen[ev.id] = 1;
        // Do not flag pre-existing history as brand new just because it
        // arrived with the first remote sync on a fresh browser.
        var oldHistory = !!(st.baselineAt && ev.atReliable && ev.at && ev.at < st.baselineAt);
        if (!oldHistory) st.unread[ev.id] = 1;
        changed = true;
      }
    });
    // Drop unread flags for events that were resolved or removed.
    Object.keys(st.unread).forEach(function (id) {
      if (!present[id]) { delete st.unread[id]; changed = true; }
    });
    // Keep the seen map bounded so it never grows forever.
    var seenKeys = Object.keys(st.seen);
    if (seenKeys.length > 500) {
      var keep = {};
      events.forEach(function (ev) { if (st.seen[ev.id]) keep[ev.id] = 1; });
      seenKeys.slice(-400).forEach(function (id) { keep[id] = 1; });
      st.seen = keep;
      changed = true;
    }
    if (changed) saveAdminNotifState();
    var unread = adminUnreadCount(events, st);
    badge.textContent = String(unread);
    badge.hidden = unread === 0;
    btn.setAttribute("aria-label", unread ? "Notifications, " + unread + " unread" : "Notifications");
    renderAdminNotifPanel(events, st, unread);
  }
  function toggleAdminNotifPanel(force) {
    adminNotifPanelOpen = typeof force === "boolean" ? force : !adminNotifPanelOpen;
    refreshAdminNotifications();
  }
  function markAdminNotifRead(id, all) {
    var events = adminNotificationEvents();
    var st = loadAdminNotifState(events);
    if (all) st.unread = {};
    else if (id && st.unread) delete st.unread[id];
    saveAdminNotifState();
    var unread = adminUnreadCount(events, st);
    var badge = document.getElementById("admin-notif-badge");
    if (badge) { badge.textContent = String(unread); badge.hidden = unread === 0; }
    renderAdminNotifPanel(events, st, unread);
  }
  function openAdminNotifTarget(panelId) {
    if (!TITLES[panelId] || !document.getElementById("admin-panel")) return;
    var next = "#" + panelId;
    if (location.hash === next) {
      var heading = $(".dash-head h1");
      if (heading) heading.textContent = TITLES[panelId];
      renderPanel(panelId);
      refreshAdminBadges();
    } else {
      location.hash = next;
    }
  }
  function wireAdminNotifications() {
    document.addEventListener("click", function (event) {
      var target = event.target;
      if (!target || !target.closest) return;
      var toggle = target.closest("[data-admin-notif-toggle]");
      if (toggle) {
        event.preventDefault();
        toggleAdminNotifPanel();
        return;
      }
      var readAll = target.closest("[data-admin-notif-read-all]");
      if (readAll) {
        event.preventDefault();
        markAdminNotifRead(null, true);
        return;
      }
      var open = target.closest("[data-admin-notif-open]");
      if (open) {
        event.preventDefault();
        var id = open.getAttribute("data-admin-notif-id") || "";
        var panelId = open.getAttribute("data-admin-notif-open") || "overview";
        markAdminNotifRead(id, false);
        toggleAdminNotifPanel(false);
        openAdminNotifTarget(panelId);
        return;
      }
      if (adminNotifPanelOpen && !target.closest(".admin-notif-wrap")) toggleAdminNotifPanel(false);
    });
    document.addEventListener("keydown", function (event) {
      if (event.key !== "Escape" || !adminNotifPanelOpen) return;
      toggleAdminNotifPanel(false);
      var btn = document.getElementById("admin-notif-btn");
      if (btn) btn.focus();
    });
  }

  function refreshAdminBadges() {
    var counts = adminCounts();
    $$("#admin-content [data-admin-panel]").forEach(function (link) {
      var id = link.getAttribute("data-admin-panel");
      var count = counts[id] || 0;
      var badge = link.querySelector(".badge");
      if (count) {
        if (!badge) {
          badge = document.createElement("span");
          badge.className = "badge badge-yellow";
          badge.style.marginLeft = "auto";
          link.appendChild(badge);
        }
        badge.textContent = String(count);
      } else if (badge) {
        badge.remove();
      }
    });
    $$("#admin-content [data-admin-bottom]").forEach(function (link) {
      var id = link.getAttribute("data-admin-bottom");
      var count = counts[id] || 0;
      var iconWrap = link.querySelector(".admin-bottom-nav-icon");
      var badge = link.querySelector(".admin-bottom-nav-badge");
      if (count) {
        if (!badge && iconWrap) {
          badge = document.createElement("span");
          badge.className = "admin-bottom-nav-badge";
          iconWrap.appendChild(badge);
        }
        if (badge) badge.textContent = String(count);
      } else if (badge) {
        badge.remove();
      }
    });
    try { refreshAdminNotifications(); } catch (err) { console.error("Admin notifications refresh error:", err); }
  }

  function sidebar(active) {
    var counts = adminCounts();
    return '<aside class="dash-side" aria-label="Company">' +
      (function(){ var u=D.currentUser?D.currentUser():null; var nm=(u&&u.name)?u.name:"Admin"; var init=String(nm).trim().split(/\s+/).map(function(p){return p[0];}).slice(0,2).join("").toUpperCase()||"A"; return '<div class="dash-side-user" style="background:var(--charcoal);border-radius:.7rem;padding:.6rem"><span class="avatar" style="background:var(--yellow);color:var(--charcoal)">'+esc(init)+'</span><div><p style="color:var(--cream)">'+esc(nm)+'</p><span style="color:rgba(255,253,245,.6)">Admin</span></div></div>'; })() +
      GROUPS.map(function (group) {
        return '<div class="dash-side-group"><p>' + group.title + "</p>" + group.items.map(function (item) {
          var count = counts[item[0]] || 0;
          return '<a href="#' + item[0] + '" data-admin-panel="' + item[0] + '"' + (item[0] === active ? ' aria-current="page"' : "") + ">" + icon(item[2], 14) + " " + item[1] +
            (count ? '<span class="badge badge-yellow" style="margin-left:auto">' + count + "</span>" : "") + "</a>";
        }).join("") + "</div>";
      }).join("") + "</aside>";
  }

  function stats(cards) {
    return '<div class="stat-grid">' + cards.map(function (card) {
      return '<div class="stat-card"><span class="stat-icon">' + icon(card[2], 15) + '</span><p class="stat-value">' + card[1] + '</p><p class="stat-label">' + card[0] + "</p></div>";
    }).join("") + "</div>";
  }

  function orderRows(orders, limit) {
    var rows = (limit ? orders.slice(0, limit) : orders).map(function (order) {
      return "<tr><td><span class=\"cell-main\">" + esc(order.number) + '</span><span class="cell-sub">' + esc(order.customer ? order.customer.name : "Customer") + "</span></td>" +
        "<td>" + formatDate(order.date) + "</td><td>" + money(orderTotal(order)) + "</td><td>" + badge(order.adminStatus || order.status) + "</td>" +
        '<td><a class="btn btn-ghost btn-sm" href="track.html?order=' + encodeURIComponent(order.number) + '">View</a></td></tr>';
    }).join("");
    return rows || emptyRow(5, "No orders yet.");
  }

  function panel(id) {
    var customers = state.customers;
    var sellerAccounts = customers.filter(function (user) { return user.role === "seller"; });
    var activeSellers = sellerAccounts.length;
    var revenue = state.orders.reduce(function (sum, order) {
      var st = adminOrderStatus(order);
      if (st === "cancelled" || st === "refunded") return sum;
      return sum + orderTotal(order);
    }, 0);
    var deliveredSellerTotals = sellerEconomicsForOrders(state.orders, function (order) {
      return adminOrderStatus(order) === "delivered";
    });
    var pendingWithdrawals = state.payouts.filter(function (payout) { return payout.status === "requested"; });
    var fee = feeSummary();

    if (id === "overview") {
      return stats([
        ["Customers", customers.filter(function (user) { return user.role === "customer"; }).length, "users"],
        ["Active sellers", activeSellers, "store"],
        ["Orders", state.orders.length, "package"],
        ["Gross revenue", money(revenue), "chart"],
        ["Seller sales (delivered)", money(deliveredSellerTotals.gross), "chart"],
        ["Seller profit (delivered)", money(deliveredSellerTotals.profit), "chart"],
        ["Company commission (" + fee.admin + "%, delivered)", money(Math.max(0, deliveredSellerTotals.gross - deliveredSellerTotals.net)), "wallet"],
        ["Withdraw requests", pendingWithdrawals.length, "wallet"],
        ["Pending applications", state.applications.filter(function (a) { return a.status === "pending"; }).length, "clock"],
        ["Refund requests", state.refunds.filter(function (r) { return r.status === "requested"; }).length, "refresh"],
        ["Open tickets", state.tickets.filter(function (t) { return t.status === "open" || t.status === "pending"; }).length, "help"]
      ]) +
        '<div class="panel" style="margin-top:.7rem"><div class="panel-head"><h2>Recent orders</h2><a class="link-arrow" href="#orders">All orders ' + icon("arrow", 12) + "</a></div>" +
          '<div class="table-wrap"><table class="data-table"><thead><tr><th>Order</th><th>Date</th><th>Total</th><th>Status</th><th></th></tr></thead><tbody>' + orderRows(state.orders, 5) + "</tbody></table></div></div>" +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:.7rem;margin-top:.7rem" class="admin-split">' +
          '<div class="panel"><div class="panel-head"><h2>Seller applications</h2><a class="link-arrow" href="#sellers">Review</a></div>' +
            (state.applications.filter(function (a) { return a.status === "pending"; }).slice(0, 3).map(function (application) {
              return '<p class="small" style="display:flex;align-items:center;gap:.4rem;padding:.3rem 0;border-bottom:1px solid #f2ecdf"><span style="flex:1;min-width:0"><strong>' + esc(application.store) + '</strong><br><span class="muted">' + esc(application.country) + " · " + formatDate(application.date) + '</span></span><button class="btn btn-outline btn-sm" data-application="' + application.id + '" data-application-action="approved">Approve</button></p>';
            }).join("") || '<div class="empty-mini">No pending applications.</div>') + "</div>" +
          '<div class="panel"><div class="panel-head"><h2>Reports</h2><a class="link-arrow" href="#reports">Moderate</a></div>' +
            (state.reports.filter(function (r) { return r.status === "open"; }).slice(0, 3).map(function (report) {
              return '<p class="small" style="display:flex;align-items:center;gap:.4rem;padding:.3rem 0;border-bottom:1px solid #f2ecdf"><span style="flex:1;min-width:0"><strong>' + esc(report.reason) + '</strong><br><span class="muted">' + esc(report.target) + '</span></span><button class="btn btn-outline btn-sm" data-report="' + report.id + '" data-report-action="resolved">Resolve</button></p>';
            }).join("") || '<div class="empty-mini">No open reports.</div>') + "</div></div>" +
        '<div class="panel" style="margin-top:.7rem"><div class="panel-head"><div><h2>Withdraw requests</h2><p>Sent from seller dashboards · waiting for review</p></div><a class="link-arrow" href="#payouts">All payouts ' + icon("arrow", 12) + "</a></div>" +
          (pendingWithdrawals.length ? pendingWithdrawals.slice(0, 4).map(function (payout) {
            return '<p class="small" style="display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;padding:.35rem 0;border-bottom:1px solid #f2ecdf"><span style="flex:1;min-width:10rem"><strong>' + esc(payout.store || "Seller") + '</strong>' + (payout.email ? ' <span class="muted">· ' + esc(payout.email) + "</span>" : "") + '<br><span class="muted">' + money(payout.amount) + " · " + payoutMethodText(payout) + " · " + formatDate(payout.date) + (payout.note ? " · " + esc(payout.note) : "") + '</span></span><button type="button" class="btn btn-outline btn-sm" data-payout="' + payout.id + '" data-payout-action="paid">Mark paid</button><button type="button" class="btn btn-ghost btn-sm" data-payout="' + payout.id + '" data-payout-action="rejected">Decline</button></p>';
          }).join("") : '<div class="empty-mini">No withdrawal requests waiting.</div>') + "</div>" +
        '<div class="pill-row" style="margin-top:.7rem">' +
          '<a class="chip" href="#payouts">' + icon("wallet", 12) + ' Seller payouts</a>' +
          '<a class="chip" href="#balances">' + icon("wallet", 12) + ' Balance adjuster</a>' +
          '<a class="chip" href="#deposits">' + icon("wallet", 12) + ' Deposit requests</a>' +
          '<a class="chip" href="#crypto">' + icon("card", 12) + ' Crypto addresses</a>' +
        "</div>" +
        notice("Changes are saved and synced automatically.", "");
    }

    if (id === "customers") {
      var customerCount = customers.filter(function (user) { return user.role === "customer"; }).length;
      var sellerCount = customers.filter(function (user) { return user.role === "seller"; }).length;
      var adminCount = customers.filter(function (user) { return user.role === "admin"; }).length;
      var suspendedCount = customers.filter(function (user) { return user.status !== "active"; }).length;
      var sessionEmail = (read(D.keys.user, null) || {}).email || "";
      var allDeposits = read("dollarama-preview-deposit-requests", []);
      var allAdjustments = read("dollarama-preview-balance-adjustments", []);
      var allPayouts = read("dollarama-preview-all-payouts", []);
      var commission = (D.commissionSettings ? D.commissionSettings() : { seller: 10, admin: 5, resaleDiscount: 15 });
      // Seller receives gross minus company (admin) commission only.
      var netRate = Math.max(0, (100 - (Number(commission.admin)||0)) / 100);
      function fundsForEmail(email) {
        if (typeof D.walletSummary === "function") return D.walletSummary(email).wallet;
        return 0;
      }
      return '<div class="panel"><div class="panel-head"><div><h2>Users &amp; customers</h2><p>' + customers.length + " accounts</p></div>" +
        (D.currentRole() === "admin" && D.currentUser() ? '<button type="button" class="btn btn-outline btn-sm" id="keep-only-me">Keep only my account</button>' : "") + "</div>" +
        '<div class="stat-grid" style="margin-bottom:.7rem">' +
          [["Customers", customerCount, "users"], ["Sellers", sellerCount, "store"], ["Company", adminCount, "shield"], ["Suspended", suspendedCount, "ban"]].map(function (stat) {
            return '<div class="stat-card"><span class="stat-icon">' + icon(stat[2], 15) + '</span><p class="stat-value">' + stat[1] + '</p><p class="stat-label">' + stat[0] + "</p></div>";
          }).join("") + "</div>" +
        '<div class="field" style="max-width:24rem">' + icon("search", 14) + '<label class="sr-only" for="admin-user-search">Search users</label><input class="input" id="admin-user-search" placeholder="Search name, email or store…" value="' + esc(userFilterQuery) + '" style="padding-left:2.2rem"></div>' +
        '<div class="pill-row" style="margin:.55rem 0">' +
          '<button type="button" class="chip" data-user-role="all" aria-pressed="' + (userFilterRole === "all" ? "true" : "false") + '">All roles</button>' +
          '<button type="button" class="chip" data-user-role="customer" aria-pressed="' + (userFilterRole === "customer" ? "true" : "false") + '">Customers</button>' +
          '<button type="button" class="chip" data-user-role="seller" aria-pressed="' + (userFilterRole === "seller" ? "true" : "false") + '">Sellers</button>' +
          '<button type="button" class="chip" data-user-role="admin" aria-pressed="' + (userFilterRole === "admin" ? "true" : "false") + '">Company</button>' +
          '<button type="button" class="chip" data-user-status="suspended" aria-pressed="' + (userFilterSuspended ? "true" : "false") + '">Suspended only</button>' +
          '<span class="small muted" id="admin-user-shown" style="margin-left:auto"></span>' +
        "</div>" +
        '<div class="table-wrap"><table class="data-table" id="admin-users-table"><thead><tr><th>User</th><th>UID</th><th>Role</th><th>Orders</th><th>Spent</th><th>Funds</th><th>Status</th><th>Joined</th><th>Actions</th></tr></thead><tbody>' +
        newestFirst(customers).map(function (user) {
          var isSession = sessionEmail && String(user.email).toLowerCase() === String(sessionEmail).toLowerCase();
          var uid = user.uid || (D.uidForEmail ? D.uidForEmail(user.email) : "") || "—";
          var bal = fundsForEmail(user.email);
          return '<tr data-user-row="' + esc((user.name + " " + user.email + " " + (user.store || "") + " " + uid).toLowerCase()) + '" data-role="' + esc(user.role) + '" data-status="' + esc(user.status) + '">' +
            '<td><span class="cell-main">' + esc(user.name) + (user.owner ? ' <span class="badge badge-dark">Owner</span>' : "") + (isSession ? ' <span class="badge badge-yellow">You</span>' : "") + '</span><span class="cell-sub">' + esc(user.email) + "</span></td>" +
            '<td><span class="cell-main">' + esc(String(uid)) + "</span></td>" +
            "<td>" + badge(user.role === "admin" ? "company" : user.role, user.role === "seller" ? "badge-green" : user.role === "admin" ? "badge-dark" : "badge-yellow") +
              (user.store ? '<span class="cell-sub">' + esc(user.store) + "</span>" : user.sellerPending ? '<span class="cell-sub">Applying: ' + esc(user.sellerPending) + "</span>" : "") + "</td>" +
            "<td>" + (Number(user.orders) || 0) + "</td><td>" + money(Number(user.spent) || 0) + "</td>" +
            '<td><span class="cell-main">' + money(bal) + '</span><span class="cell-sub">wallet</span></td>' +
            "<td>" + badge(user.status, user.status === "active" ? "badge-green" : "badge-yellow") + "</td>" +
            "<td>" + formatDate(user.joined) + "</td>" +
            '<td><div class="table-actions"><button type="button" class="btn btn-ghost btn-sm" data-user-view="' + user.id + '">View</button>' +
              '<button type="button" class="btn btn-ghost btn-sm" data-user-admin="' + user.id + '">' + (user.role === "admin" ? "Remove company access" : "Grant company access") + "</button>" +
              '<button type="button" class="btn btn-ghost btn-sm" data-user="' + user.id + '">' + (user.status === "active" ? "Suspend" : "Activate") + "</button>" +
              '<button type="button" class="btn btn-ghost btn-sm" style="color:var(--red)" data-user-delete="' + user.id + '" aria-label="Delete ' + esc(user.name) + '">Delete</button></div></td></tr>';
        }).join("") + "</tbody></table></div>" +
        '<dialog id="user-dialog" class="preview-dialog"><div class="dialog-body" id="user-dialog-body"></div></dialog>' +
        notice("Registered accounts from the register page appear here automatically, and approved seller applications are shown as sellers.", "") + "</div>";
    }

    if (id === "sellers") {
      return '<div class="panel"><div class="panel-head"><h2>Seller applications</h2><p>' + state.applications.filter(function (a) { return a.status === "pending"; }).length + " waiting</p></div>" +
        newestFirst(state.applications).map(function (application) {
          return '<article class="address-card" style="margin-bottom:.5rem"><div style="display:flex;flex-wrap:wrap;gap:.5rem;align-items:start"><div style="flex:1;min-width:12rem"><p style="font-weight:800">' + esc(application.store) + " " + badge(application.status, application.status === "approved" ? "badge-green" : application.status === "pending" ? "badge-yellow" : "badge-yellow") + "</p>" +
            '<p class="muted">' + esc(application.applicant) + " · " + esc(application.email) + " · " + esc(application.country) + "</p>" +
            (application.verification ? '<div class="doc-thumbs">' +
              '<p class="small muted" style="width:100%">Verification: ' + esc(application.verification.type) + "</p>" +
              [["front", "Front"], ["back", "Back"]].map(function (pair) {
                var key = pair[0], label = pair[1];
                var data = application.verification[key + "Data"];
                var name = application.verification[key];
                return "<details><summary>" + (data ? '<img class="doc-thumb" src="' + data + '" alt="' + label + ' of ' + esc(application.verification.type) + '">' : '<span class="doc-missing">No image</span>') + "</summary>" +
                  (data ? '<a href="' + esc(data) + '" data-open-image="' + esc(data) + '" title="Open full image"><img class="doc-large" src="' + data + '" alt="' + label + ' of ' + esc(application.verification.type) + '"></a>' : "") +
                  '<p class="doc-label">' + label + " · " + esc(name || "not provided") + "</p></details>";
              }).join("") +
            "</div>" : "") +
            (application.description ? "<p>" + esc(application.description) + "</p>" : "") + '<p class="small muted">Submitted ' + formatDate(application.date) + "</p></div>" +
            (application.status === "pending" ? '<div class="pill-row"><button class="btn btn-dark btn-sm" data-application="' + application.id + '" data-application-action="approved">Approve</button><button class="btn btn-outline btn-sm" data-application="' + application.id + '" data-application-action="rejected">Reject</button></div>' : "") + "</div></article>";
        }).join("") + "</div>" +
        '<div class="panel"><div class="panel-head"><h2>Active seller accounts</h2><p>' + activeSellers + " approved seller" + (activeSellers === 1 ? "" : "s") + '</p></div><div class="mini-grid">' +
        (sellerAccounts.length ? sellerAccounts.map(function (account) {
          var count = state.products.filter(function (product) { return product.store === account.store; }).length;
          return '<div class="mini-card"><h3>' + esc(account.store || account.name) + "</h3><p>" + esc(account.email) + " · " + count + " catalogue product" + (count === 1 ? "" : "s") + "</p></div>";
        }).join("") : '<div class="empty-mini">No seller accounts yet. Approve an application to create one.</div>') + "</div></div>";
    }

    if (id === "products") {
      return '<div class="panel"><div class="panel-head"><h2>Product moderation</h2><p>' + state.products.length + " listings</p></div>" +
        '<div class="field" style="max-width:22rem">' + icon("search", 14) + '<label class="sr-only" for="admin-product-search">Search products</label><input class="input" id="admin-product-search" placeholder="Search product or store…" style="padding-left:2.2rem"></div>' +
        '<div class="table-wrap" style="margin-top:.6rem"><table class="data-table"><thead><tr><th>Product</th><th>Store</th><th>Price</th><th>Stock</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
        state.products.map(function (product) {
          return '<tr data-product-row="' + esc((product.name + " " + product.store).toLowerCase()) + '"><td><div style="display:flex;align-items:center;gap:.5rem"><img class="admin-thumb" src="' + D.productImage(product, 1) + '" alt="" width="600" height="600" loading="lazy"><span class="cell-main">' + esc(product.name) + "</span></div></td><td>" + esc(product.store) + "</td><td>" + money(product.price) + "</td><td>" + product.stock + "</td>" +
            "<td>" + (product.featured ? badge("featured", "badge-yellow") + " " : "") + badge(product.status, product.status === "active" ? "badge-green" : "badge-yellow") + "</td>" +
            '<td><div class="table-actions"><button class="btn btn-ghost btn-sm" data-product="' + product.id + '" data-product-action="feature">' + (product.featured ? "Unfeature" : "Feature") + '</button><button class="btn btn-ghost btn-sm" data-product="' + product.id + '" data-product-action="archive">Archive</button></div></td></tr>';
        }).join("") + "</tbody></table></div></div>";
    }

    if (id === "orders") {
      return '<div class="panel"><div class="panel-head"><div><h2>Order management</h2><p>Changes appear on the tracking page and seller dashboards too.</p></div><a class="btn btn-outline btn-sm" href="#deliverall">' + icon("check-circle", 13) + ' Deliver all &amp; fees</a></div>' +
        '<div class="table-wrap"><table class="data-table"><thead><tr><th>Order</th><th>Customer</th><th>UID</th><th>Delivery details</th><th>Seller</th><th>Date</th><th>Total</th><th>Status</th><th>Update</th></tr></thead><tbody>' +
        state.orders.map(function (order) {
          var status = adminOrderStatus(order);
          var customer = order.customer || {};
          var customerUid = order.customerUid || customer.uid || (D.uidForEmail ? D.uidForEmail(customer.email || order.customerEmail || "") : "") || "—";
          var addr = order.address || {};
          var deliveryParts = [];
          var addrName = addr.name || customer.name || "";
          var line1 = addr.line1 || addr.address1 || addr.address || "";
          var line2 = addr.line2 || addr.address2 || "";
          var cityLine = [addr.city, addr.province || addr.state, addr.postal || addr.postalCode].filter(Boolean).join(", ");
          var country = addr.country || "";
          var phone = addr.phone || customer.phone || "";
          if (addrName) deliveryParts.push(esc(addrName));
          if (line1) deliveryParts.push(esc(line1));
          if (line2) deliveryParts.push(esc(line2));
          if (cityLine) deliveryParts.push(esc(cityLine));
          if (country) deliveryParts.push(esc(country));
          if (phone) deliveryParts.push("Phone: " + esc(phone));
          if (order.shippingMethod || order.deliveryMethod) deliveryParts.push("Method: " + esc(order.shippingMethod || order.deliveryMethod));
          if (typeof order.shipping === "number") deliveryParts.push("Shipping: " + money(order.shipping));
          if (order.notes) deliveryParts.push("Note: " + esc(order.notes));
          var deliveryHtml = deliveryParts.length ? '<span class="small">' + deliveryParts.join("<br>") + "</span>" : '<span class="muted">—</span>';
          var sellerApproved = !!(order && (order.sellerApprovedAt || (order.sellerApprovals && order.sellerEmail && order.sellerApprovals[String(order.sellerEmail).toLowerCase()])));
          var waitingSeller = !!order.sellerEmail && !sellerApproved && status !== "cancelled" && status !== "refunded" && status !== "delivered";
          return '<tr><td><span class="cell-main">' + esc(order.number) + '</span><span class="cell-sub">' + (order.items || []).reduce(function (s, i) { return s + (Number(i && i.qty) || 0); }, 0) + " items</span></td>" +
            '<td><span class="cell-main">' + esc(customer.name || "Customer") + '</span><span class="cell-sub">' + esc(customer.email || order.customerEmail || "") + "</span></td>" +
            '<td><span class="cell-main">' + esc(String(customerUid)) + "</span></td>" +
            "<td>" + deliveryHtml + "</td>" +
            "<td>" + (order.sellerEmail ? '<span class="cell-main">' + esc(order.sellerName || order.sellerEmail) + '</span><span class="cell-sub">' + esc(order.sellerEmail) + "</span>" : '<span class="muted">—</span>') + "</td>" +
            "<td>" + formatDate(order.date) + "</td><td>" + money(orderTotal(order)) + "</td>" +
            "<td>" + badge(status.replace(/_/g, " "), status === "delivered" ? "badge-green" : "badge-yellow") + (waitingSeller ? '<span class="cell-sub">Waiting seller approval</span>' : (order.sellerEmail && sellerApproved ? '<span class="cell-sub">Seller approved</span>' : '')) + "</td>" +
            '<td><div class="table-actions"><select class="select select-sm" data-order-select="' + esc(order.number) + '">' + ORDER_FLOW.concat(["cancelled", "refunded"]).map(function (option) {
              return '<option value="' + option + '"' + (status === option ? " selected" : "") + ">" + option.replace(/_/g, " ") + "</option>";
            }).join("") + '</select><button class="btn btn-outline btn-sm" data-order-save="' + esc(order.number) + '">Save</button>' + (waitingSeller ? '<span class="small muted">Seller approval required</span>' : '') + '</div></td></tr>';
        }).join("") + "</tbody></table></div></div>";
    }

    if (id === "sendorder") {
      var sellers = adminSellers();
      // Pull seller catalogs once when opening Send order so admin sees up-to-date inventory on any device.
      if (window.DRM_BACKEND && window.DRM_BACKEND.pullKeys && sellers.length) {
        var nowPull = Date.now();
        var catalogKeys = sellers.map(function (s) { return "dollarama-preview-seller-catalog@@" + String(s.email || "").trim().toLowerCase(); }).filter(Boolean);
        var pullSig = catalogKeys.join("|");
        if (catalogKeys.length && (window.__adminSendOrderPullSig !== pullSig || nowPull - (window.__adminSendOrderPullAt || 0) > 5000)) {
          window.__adminSendOrderPullSig = pullSig;
          window.__adminSendOrderPullAt = nowPull;
          window.DRM_BACKEND.pullKeys(catalogKeys).then(function (res) {
            var activePanel = (location.hash || "#overview").slice(1);
            if (!TITLES[activePanel]) activePanel = "overview";
            if (res && res.changed && res.changed.length && activePanel === "sendorder") renderPanel("sendorder");
          }).catch(function () {});
        }
      }
      var selectedSeller = sellers.find(function (s) { return s.email === window.__adminAssignSellerEmail; }) || sellers[0] || null;
      if (selectedSeller) window.__adminAssignSellerEmail = selectedSeller.email;
      var items = selectedSeller ? sellerInventoryItems(selectedSeller.email) : [];
      var sentOrders = state.orders.filter(function (order) { return order.sellerEmail; });
      return '<div class="panel"><div class="panel-head"><div><h2>Send order to a seller</h2><p>Choose a product from the selected seller\'s store. The seller is credited after delivery.</p></div></div>' +
        (!sellers.length ? notice("No registered sellers yet. Only registered sellers can be selected.", "warn") : "") +
        '<form id="assign-order-form" class="form-grid">' +
          '<div class="field"><label class="label" for="assign-seller">Seller</label><select class="select" id="assign-seller"' + (!sellers.length ? " disabled" : "") + ">" +
            (sellers.length ? sellers.map(function (seller) { return '<option value="' + esc(seller.email) + '"' + (selectedSeller && seller.email === selectedSeller.email ? " selected" : "") + '>' + esc(seller.store) + " · " + esc(seller.email) + "</option>"; }).join("") : '<option value="">No registered sellers</option>') +
          "</select></div>" +
          '<div class="field"><label class="label" for="assign-item">Product</label><select class="select" id="assign-item"' + (!items.length ? " disabled" : "") + ">" +
            (items.length ? items.map(function (product) { return '<option value="' + esc(String(product.id)) + '">' + esc(product.name) + " — " + money(product.price) + " (" + (Number(product.stock) > 0 ? Number(product.stock) + " in stock" : "on demand") + ")</option>"; }).join("") : '<option value="">No products listed in this seller\'s store</option>') +
          "</select></div>" +
          '<div class="field"><label class="label" for="assign-qty">Quantity</label><input class="input" id="assign-qty" type="number" min="1" step="1" value="1" inputmode="numeric"></div>' +
          '<div class="field"><label class="label" for="assign-customer">Customer name <span class="font-normal muted">(optional)</span></label><input class="input" id="assign-customer" maxlength="80" placeholder="Marketplace order"></div>' +
          '<div class="field"><label class="label" for="assign-customer-email">Customer email <span class="font-normal muted">(optional)</span></label><input class="input" id="assign-customer-email" type="email" maxlength="120" placeholder="customer@gmail.com"></div>' +
          '<div class="field"><label class="label" for="assign-country">Customer country</label><input class="input" id="assign-country" maxlength="80" placeholder="Country"></div>' +
          '<div class="field full"><label class="label" for="assign-note">Note to seller <span class="font-normal muted">(optional)</span></label><input class="input" id="assign-note" maxlength="200" placeholder="Delivery instructions or reference"></div>' +
          '<div class="full" style="display:flex;flex-wrap:wrap;gap:.6rem;align-items:center"><button class="btn btn-dark btn-sm" type="submit">' + icon("send", 13) + ' Send order to seller</button><span class="small muted" id="assign-total"></span></div>' +
        "</form>" +
        notice("The seller only sees the orders sent to them and how many they received. When delivered, the seller receives the sale amount minus the company commission (their product cost is recovered plus seller commission).", "") +
        "</div>" +
        '<div class="panel" style="margin-top:.7rem"><div class="panel-head"><div><h2>Orders sent to sellers</h2><p>' + sentOrders.length + " assigned by the company</p></div><a class=\"link-arrow\" href=\"#orders\">All orders " + icon("arrow", 12) + "</a></div>" +
          (sentOrders.length ? '<div class="table-wrap"><table class="data-table"><thead><tr><th>Order</th><th>Seller</th><th>Item</th><th>Total</th><th>Seller gets</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
            sentOrders.map(function (order) {
              var status = adminOrderStatus(order);
              var sellerNet = orderSellerNetCents(order);
              var closed = status === "cancelled" || status === "refunded";
              var sellerApproved = !!(order && (order.sellerApprovedAt || (order.sellerApprovals && order.sellerEmail && order.sellerApprovals[String(order.sellerEmail).toLowerCase()])));
              var waitingSeller = !!order.sellerEmail && !sellerApproved && !closed && status !== "delivered";
              return '<tr><td><span class="cell-main">' + esc(order.number) + '</span><span class="cell-sub">' + formatDate(order.date) + "</span></td>" +
                "<td>" + esc(order.sellerName || order.sellerEmail) + '<span class="cell-sub">' + esc(order.sellerEmail || "") + "</span></td>" +
                "<td>" + (order.items || []).map(function (item) {
                  var pid = item && (item.productId !== undefined && item.productId !== null && item.productId !== "" ? item.productId : item.id);
                  var product = productById(pid);
                  return esc((product ? product.name : item.name || ("Product #" + pid)) + " x " + (Number(item && item.qty) || 0));
                }).join("<br>") + "</td>" +
                "<td>" + money(orderTotal(order)) + "</td><td>" + money(sellerNet) + "</td>" +
                "<td>" + badge(status.replace(/_/g, " "), status === "delivered" ? "badge-green" : "badge-yellow") + (waitingSeller ? '<span class="cell-sub">Waiting seller approval</span>' : (sellerApproved ? '<span class="cell-sub">Seller approved</span>' : '')) + "</td>" +
                '<td><div class="table-actions">' + (status === "delivered"
                  ? '<span class="small muted">Credited</span>'
                  : closed
                    ? '<span class="small muted">Closed</span>'
                    : (waitingSeller
                      ? '<span class="small muted">Waiting seller approval</span>'
                      : '<button type="button" class="btn btn-outline btn-sm" data-send-deliver="' + esc(order.number) + '">Mark delivered</button>')) +
                  '<a class="btn btn-ghost btn-sm" href="track.html?order=' + encodeURIComponent(order.number) + '">View</a></div></td></tr>';
            }).join("") + "</tbody></table></div>"
            : '<div class="empty-mini">No orders sent to sellers yet. Use the form above to send an order.</div>') +
        "</div>";
    }

    if (id === "deliverall") {
      var deliverOrders = state.orders;
      var totalOrders = deliverOrders.length;
      var deliveredOrders = deliverOrders.filter(function (order) { return adminOrderStatus(order) === "delivered"; }).length;
      var awaitingOrders = deliverOrders.filter(function (order) { return adminOrderStatus(order) !== "delivered"; });
      var pendingCredit = awaitingOrders.reduce(function (sum, order) {
        return sum + orderSellerNetCents(order);
      }, 0);
      var creditedTotal = deliverOrders.reduce(function (sum, order) {
        return adminOrderStatus(order) === "delivered" ? sum + orderSellerNetCents(order) : sum;
      }, 0);
      var resalePayPct = Math.round((100 - fee.resaleDiscount) * 100) / 100;
      return stats([
        ["Total orders", totalOrders, "package"],
        ["Delivered", deliveredOrders, "check-circle"],
        ["Awaiting delivery", awaitingOrders.length, "clock"],
        ["Credit due on delivery", money(pendingCredit), "wallet"]
      ]) +
        '<div class="panel" style="margin-top:.7rem"><div class="panel-head"><div><h2>Mark all orders delivered</h2><p>Deliver every order in one click and release seller earnings.</p></div></div>' +
          '<p class="small muted">This sets every order in the order list to delivered and adds the delivered step to customer tracking. Orders sent to a seller are credited automatically.</p>' +
          '<div class="pill-row" style="margin-top:.55rem"><button type="button" class="btn btn-dark btn-sm" id="admin-deliver-all"' + (awaitingOrders.length ? "" : " disabled") + '>' + (awaitingOrders.length
            ? icon("check-circle", 13) + " Mark all " + totalOrders + " order" + (totalOrders === 1 ? "" : "s") + " delivered"
            : icon("check", 13) + " All orders delivered") + "</button>" +
            (awaitingOrders.length
              ? '<span class="small muted">' + awaitingOrders.length + " awaiting · " + money(pendingCredit) + " will be credited for company-sent orders after commission.</span>"
              : '<span class="small muted">' + (totalOrders ? "Every order is already delivered." : "No orders yet.") + "</span>") +
          "</div>" +
          (deliveredOrders ? '<p class="small muted" style="margin-top:.5rem">Credited on delivered orders so far: <strong>' + money(creditedTotal) + "</strong></p>" : "") +
        "</div>" +
        '<div class="panel" style="margin-top:.7rem"><div class="panel-head"><div><h2>Commission &amp; seller resale</h2><p>Applies to every delivered order and seller purchase.</p></div></div>' +
          '<div class="stat-grid" style="margin-bottom:.7rem">' +
            [["Seller profit (actual, delivered)", money(deliveredSellerTotals.profit), "chart"],
             ["Seller commission target (" + fee.seller + "%)", money(deliveredSellerTotals.commissionTarget), "chart"],
             ["Company commission (" + fee.admin + "%, delivered)", money(Math.max(0, deliveredSellerTotals.gross - deliveredSellerTotals.net)), "wallet"],
             ["Seller receives (" + fee.net + "%, delivered)", money(deliveredSellerTotals.net), "wallet"],
             ["Seller resale cost (actual)", money(deliveredSellerTotals.cost), "tag"],
             ["Resale price rate", resalePayPct + "% of retail", "tag"]].map(function (stat) {
              return '<div class="stat-card"><span class="stat-icon">' + icon(stat[2], 15) + '</span><p class="stat-value">' + stat[1] + '</p><p class="stat-label">' + stat[0] + "</p></div>";
            }).join("") + "</div>" +
          '<form id="commission-form" class="form-grid">' +
            '<div class="field"><label class="label" for="commission-seller">Seller commission (%)</label><input class="input" id="commission-seller" inputmode="decimal" value="' + fee.seller + '"></div>' +
            '<div class="field"><label class="label" for="commission-admin">Company commission (%)</label><input class="input" id="commission-admin" inputmode="decimal" value="' + fee.admin + '"></div>' +
            '<div class="field"><label class="label" for="commission-resale">Seller resale discount (%)</label><input class="input" id="commission-resale" inputmode="decimal" value="' + fee.resaleDiscount + '"></div>' +
            '<div class="full"><button class="btn btn-dark btn-sm" type="submit">Save commission settings</button> <span class="small muted">Seller receives ' + fee.net + "% of each delivered order; seller cost is " + resalePayPct + "% of retail.</span></div>" +
          "</form>" +
          notice("On every delivered order the seller wallet is credited the seller's item sales minus the company commission; shipping, tax and order-level discounts are excluded or shared proportionally. Actual profit also subtracts the seller's Buy-products cost, so older stock bought at a different resale discount keeps its real cost. Sellers currently get " + fee.resaleDiscount + "% off retail (cost " + resalePayPct + "% of retail).", "") +
        "</div>";
    }

    if (id === "deposits") {
      if (window.DRM_BACKEND && window.DRM_BACKEND.pullKeys) { window.DRM_BACKEND.pullKeys(["dollarama-preview-deposit-requests", "dollarama-preview-balances"]).catch(function () {}); }
      var depositRequests = read("dollarama-preview-deposit-requests", []);
      var waiting = depositRequests.filter(function (request) { return request.status === "pending"; }).length;
      return '<div class="panel"><div class="panel-head"><div><h2>Deposit requests</h2><p>' + waiting + ' waiting for approval</p></div><span class="badge badge-yellow">' + depositRequests.length + ' total</span></div>' +
        notice("Approving credits the seller wallet with the USDT value shown. That value was converted from the coin amount at the live price when the seller submitted the deposit.", "") +
        '<div class="table-wrap"><table class="data-table"><thead><tr><th>Seller</th><th>Deposit</th><th>Rate at deposit</th><th>USDT to credit</th><th>Proof of deposit</th><th>Date</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
        (depositRequests.length ? newestFirst(depositRequests).map(function (request) {
          var sourceLabel = request.priceSource === "live" ? "Live" : request.priceSource === "cache" ? "Recent" : "Estimate";
          var depositCell = request.coin
            ? '<span class="cell-main">' + esc(adminCoinAmount(request.coinAmount)) + " " + esc(request.coin) + '</span><span class="cell-sub">' + esc(request.network) + "</span>"
            : '<span class="cell-main">' + esc(request.network || "Crypto") + "</span>";
          var rateSource = sourceLabel + (request.priceProvider ? " · " + request.priceProvider : "") + (request.priceAt ? " · " + formatDateTime(request.priceAt) : "");
          var rateCell = request.coinPrice
            ? (request.coin === "USDT"
              ? '<span class="cell-main">1 USDT ≈ 1.00 USDT</span><span class="cell-sub">' + esc(rateSource) + "</span>"
              : '<span class="cell-main">' + esc(adminCoinAmount(request.coinPrice)) + " USDT/" + esc(request.coin) + '</span><span class="cell-sub">' + esc(rateSource) + "</span>")
            : "—";
          var creditSub = request.coin
            ? (request.inputCurrency === "USDT" && request.coin !== "USDT"
              ? "Seller entered " + adminUsdt(request.amount) + " · send " + esc(adminCoinAmount(request.coinAmount)) + " " + esc(request.coin)
              : esc(adminCoinAmount(request.coinAmount)) + " " + esc(request.coin) + " deposited")
            : "";
          var creditCell = '<span class="cell-main">' + adminUsdt(request.amount) + "</span>" + (creditSub ? '<span class="cell-sub">' + creditSub + "</span>" : "");
          return '<tr><td><span class="cell-main">' + esc(request.name || request.email) + '</span><span class="cell-sub">' + esc(request.email) + "</span></td>" +
            "<td>" + depositCell + "</td><td>" + rateCell + "</td>" + creditCell + '</td><td>' + proofOfDepositHtml(request) + "</td><td>" + formatDate(request.date) + "</td>" +
            "<td>" + badge(request.status, request.status === "approved" ? "badge-green" : "badge-yellow") + "</td>" +
            '<td><div class="table-actions">' + (request.status === "pending"
              ? '<button type="button" class="btn btn-outline btn-sm" data-deposit="' + request.id + '" data-deposit-action="approved">Approve</button><button type="button" class="btn btn-ghost btn-sm" data-deposit="' + request.id + '" data-deposit-action="rejected">Reject</button>'
              : '<span class="small muted">' + esc(request.adminNote || "Reviewed") + "</span>") + "</div></td></tr>";
        }).join("") : '<tr><td colspan="8" class="muted" style="text-align:center">No deposit requests yet.</td></tr>') +
        "</tbody></table></div></div>";
    }

    if (id === "balances") {
      var adjustments = read(ADJUST_KEY, []);
      var walletCents = function (email) {
        try {
          if (D && typeof D.walletSummary === "function") {
            var w = D.walletSummary(email);
            return Number((w && w.wallet) || 0);
          }
        } catch (e) {}
        return 0;
      };
      var userOptions = state.customers.map(function (user) {
        var email = String(user.email || "").toLowerCase();
        return '<option value="' + esc(user.email) + '" data-balance="' + esc(String(Math.round(walletCents(user.email)))) + '" data-search="' + esc((user.name + " " + user.email + " " + user.role).toLowerCase()) + '"' + (balanceTargetEmail && email === String(balanceTargetEmail).toLowerCase() ? " selected" : "") + ">" + esc(user.name) + " · " + esc(user.email) + " (" + esc(user.role) + ")</option>";
      }).join("");
      var selectedBalEmail = String((balanceTargetEmail || (state.customers[0] && state.customers[0].email) || "")).toLowerCase();
      var selectedBal = walletCents(selectedBalEmail);
      return '<div class="panel"><div class="panel-head"><div><h2>Manual balance adjuster</h2><p>Credit or debit a user wallet.</p></div><span class="badge badge-yellow">' + adjustments.length + " adjustments</span></div>" +
        notice("Positive amounts credit the wallet; negative amounts debit it. Every change is listed below and appears in the seller funds ledger. Wallet amounts never go below $0.00.", "") +
        '<form id="balance-form" class="form-grid" style="margin-top:.6rem">' +
          '<div class="field"><label class="label" for="balance-user-search">Search user/seller</label><input class="input" id="balance-user-search" placeholder="Search by name or email" value="' + esc(balanceSearchQuery) + '"></div>' +
          '<div class="field"><label class="label" for="balance-user">User</label><select class="select" id="balance-user">' + (userOptions || '<option value="">No users registered</option>') + '</select><p class="small muted" id="balance-user-current" style="margin-top:.35rem">Current balance: <strong>' + money(selectedBal) + '</strong></p><p class="small" id="balance-user-preview" style="margin:.25rem 0 0;font-weight:800"></p></div>' +
          '<div class="field"><label class="label" for="balance-amount">Amount (USD)</label><input class="input" id="balance-amount" inputmode="decimal" placeholder="25.00 or -10.00"></div>' +
          '<div class="field full"><label class="label" for="balance-note">Reason</label><input class="input" id="balance-note" maxlength="200" placeholder="Goodwill credit, correction, refund…"></div>' +
          '<div class="field"><button class="btn btn-dark btn-sm" type="submit">Apply adjustment</button></div>' +
        "</form>" +
        '<div class="table-wrap" style="margin-top:.7rem"><table class="data-table"><thead><tr><th>Date</th><th>User</th><th>Amount</th><th>Reason</th><th>By</th><th>Action</th></tr></thead><tbody>' +
        (adjustments.length ? newestFirst(adjustments).map(function (adjustment) {
          var value = Number(adjustment.amount);
          return "<tr><td>" + formatDate(adjustment.date) + '</td><td><span class="cell-main">' + esc(adjustment.name || adjustment.email) + '</span><span class="cell-sub">' + esc(adjustment.email) + "</span></td>" +
            '<td style="font-weight:700;color:' + (value < 0 ? "var(--red)" : "var(--green)") + '">' + (value < 0 ? "−" : "+") + money(Math.abs(value)) + "</td>" +
            "<td>" + esc(adjustment.note || "—") + "</td><td>" + esc(adjustment.admin || "Company") + '</td>' +
            '<td><button class="btn btn-ghost btn-sm" data-adjust-reverse="' + adjustment.id + '">Reverse</button></td></tr>';
        }).join("") : '<tr><td colspan="6" class="muted" style="text-align:center">No manual adjustments yet.</td></tr>') +
        "</tbody></table></div></div>";
    }

    if (id === "crypto") {
      var depositNetworks = read("dollarama-preview-crypto-networks", window.CRYPTO_NETWORKS || []);
      return '<div class="panel"><div class="panel-head"><div><h2>Crypto deposit addresses</h2><p>Shown to sellers on the deposit page.</p></div></div>' +
        notice("Use wallet addresses you control. Placeholder addresses are marked and cannot receive funds.", "warn") +
        depositNetworks.map(function (network, index) {
          return '<div class="form-grid" style="margin-top:.55rem;align-items:end"><div class="field"><label class="label" for="network-name-' + index + '">Network name</label><input class="input" id="network-name-' + index + '" data-network-name="' + index + '" value="' + esc(network.name) + '"></div>' +
            '<div class="field"><label class="label" for="network-address-' + index + '">Deposit address</label><input class="input" id="network-address-' + index + '" data-network-address="' + index + '" value="' + esc(network.address) + '"></div>' +
            '<div class="field"><div class="pill-row"><button type="button" class="btn btn-outline btn-sm" data-network-save="' + index + '">Save</button><button type="button" class="btn btn-ghost btn-sm" data-network-remove="' + index + '">Remove</button></div></div></div>';
        }).join("") +
        '<form id="network-form" class="form-grid" style="margin-top:.8rem;border-top:1px solid #f2ecdf;padding-top:.7rem">' +
          '<div class="field"><label class="label" for="network-new-name">New network</label><input class="input" id="network-new-name" placeholder="e.g. Bitcoin (BTC)"></div>' +
          '<div class="field"><label class="label" for="network-new-address">Deposit address</label><input class="input" id="network-new-address" placeholder="Your wallet address"></div>' +
          '<div class="field" style="justify-content:flex-end"><button class="btn btn-dark btn-sm" type="submit">Add network</button></div>' +
        "</form></div>";
    }

    if (id === "payouts") {
      return stats([["Requested", money(state.payouts.filter(function (p) { return p.status === "requested"; }).reduce(function (s, p) { return s + p.amount; }, 0)), "wallet"],
        ["Processing", money(state.payouts.filter(function (p) { return p.status === "processing"; }).reduce(function (s, p) { return s + p.amount; }, 0)), "clock"],
        ["Paid", money(state.payouts.filter(function (p) { return p.status === "paid"; }).reduce(function (s, p) { return s + p.amount; }, 0)), "check-circle"]]) +
        '<div class="panel" style="margin-top:.7rem"><div class="panel-head"><div><h2>Seller payouts &amp; withdrawals</h2><p>Requests sent from seller dashboards appear here.</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Store</th><th>Seller</th><th>Amount</th><th>Method</th><th>Status</th><th>Requested</th><th>Actions</th></tr></thead><tbody>' +
        (state.payouts.length ? newestFirst(state.payouts).map(function (payout) {
          var methodCell = payout.method === "crypto"
            ? '<span class="cell-main">Crypto</span><span class="cell-sub">' + esc(payout.network || "Network") + '</span><span class="cell-sub" style="word-break:break-all">' + esc(payout.address || "No wallet address") + "</span>"
            : esc(String(payout.method || "bank_transfer").replace(/_/g, " ")) + (payout.note ? '<span class="cell-sub">' + esc(payout.note) + "</span>" : "");
          return "<tr><td>" + esc(payout.store || "Seller") + "</td><td>" + esc(payout.email || "—") + "</td><td>" + money(payout.amount) + "</td><td>" + methodCell + "</td><td>" + badge(payout.status, payout.status === "paid" ? "badge-green" : "badge-yellow") + "</td><td>" + formatDate(payout.date) + "</td>" +
            '<td><div class="table-actions">' + (payout.status !== "paid" ? '<button type="button" class="btn btn-outline btn-sm" data-payout="' + payout.id + '" data-payout-action="paid">Mark paid</button><button type="button" class="btn btn-ghost btn-sm" data-payout="' + payout.id + '" data-payout-action="rejected">Decline</button>' : "") + "</div></td></tr>";
        }).join("") : '<tr><td colspan="7" class="muted" style="text-align:center">No withdrawal requests yet.</td></tr>') + "</tbody></table></div></div>";
    }

    if (id === "refunds") {
      return '<div class="panel"><div class="panel-head"><h2>Refunds &amp; returns</h2><p>' + state.refunds.filter(function (r) { return r.status === "requested"; }).length + " waiting</p></div>" +
        '<div class="table-wrap"><table class="data-table"><thead><tr><th>Order</th><th>Customer</th><th>Amount</th><th>Reason</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
        newestFirst(state.refunds).map(function (refund) {
          return "<tr><td>" + esc(refund.order) + '</td><td><span class="cell-main">' + esc(refund.customer) + '</span><span class="cell-sub">' + esc(refund.kind) + "</span></td><td>" + money(refund.amount) + "</td><td>" + esc(refund.reason) + "</td><td>" + badge(refund.status, refund.status === "refunded" ? "badge-green" : "badge-yellow") + "</td>" +
            '<td><div class="table-actions">' + (refund.status === "requested" ? '<button class="btn btn-outline btn-sm" data-refund="' + refund.id + '" data-refund-action="approved">Approve</button><button class="btn btn-dark btn-sm" data-refund="' + refund.id + '" data-refund-action="refunded">Refund</button><button class="btn btn-ghost btn-sm" data-refund="' + refund.id + '" data-refund-action="rejected">Decline</button>' : "") + "</div></td></tr>";
        }).join("") + "</tbody></table></div></div>";
    }

    if (id === "coupons") {
      return '<div class="panel"><div class="panel-head"><h2>Coupons</h2><p>' + state.coupons.filter(function (c) { return c.active; }).length + " active</p></div>" +
        '<div class="table-wrap"><table class="data-table"><thead><tr><th>Code</th><th>Description</th><th>Used</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
        state.coupons.map(function (coupon) {
          return '<tr><td><span class="cell-main" style="font-family:monospace">' + esc(coupon.code) + "</span></td><td>" + esc(coupon.description) + "</td><td>" + coupon.used + "</td><td>" + badge(coupon.active ? "active" : "paused", coupon.active ? "badge-green" : "badge-yellow") + "</td>" +
            '<td><button class="btn btn-ghost btn-sm" data-coupon="' + coupon.id + '">' + (coupon.active ? "Pause" : "Activate") + "</button></td></tr>";
        }).join("") + "</tbody></table></div></div>";
    }

    if (id === "categories") {
      return '<div class="panel"><div class="panel-head"><h2>Categories</h2><p>' + state.categories.length + " top-level departments</p></div>" +
        state.categories.map(function (category) {
          return '<div style="display:flex;flex-wrap:wrap;gap:.5rem;align-items:center;padding:.45rem 0;border-bottom:1px solid #f2ecdf"><span aria-hidden="true">' + category.emoji + '</span><strong style="font-size:.78rem">' + esc(category.name) + '</strong><span class="small muted">' + category.children + " subcategories · " + category.products + " products</span>" +
            '<span style="margin-left:auto;display:flex;gap:.4rem;align-items:center">' + badge(category.active ? "active" : "hidden", category.active ? "badge-green" : "badge-yellow") +
            '<button class="btn btn-ghost btn-sm" data-category="' + esc(category.slug) + '">' + (category.active ? "Hide" : "Show") + "</button></span></div>";
        }).join("") + "</div>";
    }

    if (id === "reviews") {
      return '<div class="panel"><div class="panel-head"><h2>Review moderation</h2></div>' +
        state.reviews.map(function (review) {
          return '<article class="review-card" style="margin-bottom:.5rem"><div class="review-head"><span class="review-avatar">' + esc(review.author.slice(0, 1)) + '</span><span><span class="review-author">' + esc(review.author) + " · " + esc(review.product) + '</span><span class="review-date">' + formatDate(review.date) + '</span></span><span class="stars" style="margin-left:auto">' + D.stars(review.rating) + "</span>" + badge(review.status, review.status === "published" ? "badge-green" : "badge-yellow") + "</div>" +
            '<p class="review-body">' + esc(review.body) + "</p>" +
            '<div class="table-actions" style="margin-top:.4rem"><button class="btn btn-ghost btn-sm" data-review="' + review.id + '" data-review-action="' + (review.status === "published" ? "hidden" : "published") + '">' + (review.status === "published" ? "Hide" : "Publish") + "</button></div></article>";
        }).join("") + "</div>";
    }

    if (id === "reports") {
      return '<div class="panel"><div class="panel-head"><h2>Reports</h2><p>' + state.reports.filter(function (r) { return r.status === "open"; }).length + " open</p></div>" +
        state.reports.map(function (report) {
          return '<article class="address-card" style="margin-bottom:.5rem"><div style="display:flex;flex-wrap:wrap;gap:.5rem;align-items:start"><div style="flex:1;min-width:12rem"><p style="font-weight:800">' + esc(report.reason) + " " + badge(report.status, report.status === "open" ? "badge-yellow" : "badge-green") + '</p><p class="small muted">' + esc(report.type) + " · " + esc(report.target) + " · " + formatDate(report.date) + "</p><p>" + esc(report.details) + "</p></div>" +
            (report.status === "open" ? '<div class="pill-row"><button class="btn btn-outline btn-sm" data-report="' + report.id + '" data-report-action="resolved">Resolve</button><button class="btn btn-ghost btn-sm" data-report="' + report.id + '" data-report-action="dismissed">Dismiss</button></div>' : "") + "</div></article>";
        }).join("") + "</div>";
    }

    if (id === "livechat") {
      var service = serviceConversations();
      var threadList = service.list;
      if (!activeChatThread && threadList.length) activeChatThread = threadList[0].id;
      if (activeChatThread && !service.byId[activeChatThread] && threadList.length) activeChatThread = threadList[0].id;
      var activeThread = service.byId[activeChatThread];
      var conversation = activeThread ? activeThread.messages : [];
      return '<div class="panel"><div class="panel-head"><div><h2>Customer service</h2><p>Reply to live chat customers and store conversations (customer ↔ seller messages).</p></div><button class="btn btn-outline btn-sm" type="button" id="chat-refresh">Refresh</button></div>' +
        (threadList.length
          ? '<div class="admin-chat-layout' + (chatMobileShowThread ? ' mobile-show-thread' : '') + '"><div class="thread-list">' + threadList.map(function (entry) {
              return '<div class="thread-item' + (entry.id === activeChatThread ? " active" : "") + '" data-chat-thread="' + esc(entry.id) + '" role="button" tabindex="0">' +
                '<button type="button" class="thread-more-btn" data-thread-menu="' + esc(entry.id) + '" aria-label="Chat options" title="Options" style="background:none;border:0;color:inherit;cursor:pointer;padding:.15rem .35rem;font-size:1.1rem;line-height:1;flex:0 0 auto">⋯</button>' +
                '<span class="seller-avatar thread-avatar" style="--hue:45;width:2rem;height:2rem" aria-hidden="true">' + esc((Array.from(String(entry.name || entry.email || entry.thread || "G").trim())[0] || "G").toUpperCase()) + "</span>" +
                '<span class="thread-meta" style="min-width:0;flex:1"><strong>' + esc(entry.name || "Guest") + (entry.kind === "store" ? ' <span class="badge" style="font-size:.58rem;padding:.05rem .35rem">Store</span>' : '') + '</strong><span>' + esc(entry.sub || entry.email || entry.thread) + "</span></span>" +
                (entry.unread ? '<span class="badge badge-yellow">' + entry.unread + "</span>" : "") +
                '<div class="thread-menu" data-thread-menu-panel="' + esc(entry.id) + '" hidden style="position:absolute;left:.5rem;top:2.2rem;background:#fff;border:1px solid #e5ddd0;border-radius:.55rem;box-shadow:0 8px 20px rgba(0,0,0,.08);z-index:5;min-width:8rem"><button type="button" class="thread-menu-delete" data-delete-thread-list="' + esc(entry.id) + '" style="display:block;width:100%;text-align:left;background:none;border:0;padding:.55rem .75rem;cursor:pointer;font:inherit;color:#b42318">Delete chat</button></div>' +
                "</div>";
            }).join("") + "</div>" +
            '<div class="chat-window"><div class="chat-head" style="border-radius:1rem 1rem 0 0;gap:.5rem;flex-wrap:wrap"><button type="button" class="btn btn-ghost btn-sm admin-chat-back" id="admin-chat-back" aria-label="Back to conversations">← Back</button><div style="min-width:0;flex:1"><strong>' + esc(activeThread ? activeThread.name : "Guest") + "</strong><span>" + esc(activeThread ? (activeThread.sub || activeThread.email || activeThread.thread) : "") + " · " + (activeThread ? activeThread.count : 0) + " message" + (activeThread && activeThread.count === 1 ? "" : "s") + "</span></div>" + (activeChatThread ? '<button type="button" class="btn btn-ghost btn-sm" id="admin-chat-delete-thread" data-delete-thread="' + esc(activeChatThread) + '">Delete chat</button>' : '') + '</div>' +
              '<div class="chat-log" id="admin-chat-log" style="min-height:0">' + conversation.map(function (message) {
                var attachSrc = message.attachment || message.image || "";
                var attach = attachSrc ? '<div style="margin-top:.35rem"><a href="' + esc(attachSrc) + '" data-open-image="' + esc(attachSrc) + '" title="Open attachment"><img src="' + esc(attachSrc) + '" alt="' + esc(message.attachmentName || "Attachment") + '" style="max-width:180px;max-height:140px;border-radius:.55rem;border:1px solid #e5ddd0;display:block;object-fit:cover"></a><span class="chat-time" style="display:block;margin-top:.15rem">' + esc(message.attachmentName || "Attachment") + '</span></div>' : '';
                var bodyHtml = String(esc(message.body || "")).replace(/(https?:\/\/[^\s<]+)/g, function (url) { return '<a href="' + url + '" target="_blank" rel="noopener" style="text-decoration:underline;word-break:break-all">' + url + '</a>'; });
                if (message.type === "seller_application_form") {
                  bodyHtml = '<strong>Seller application form</strong><p style="margin:.3rem 0 0">Seller application form was sent to this customer in chat.</p>';
                }
                var fromAdmin = message.role === "admin";
                var fromSeller = message.role === "seller";
                var roleLabel = fromAdmin ? "You" : (fromSeller ? "Seller" : "Customer");
                return '<div class="chat-msg ' + (fromAdmin ? "me" : "") + '"' + (fromSeller ? ' style="border-left:3px solid #c79a2e"' : "") + '>' + bodyHtml + attach +
                  '<span class="chat-time">' + roleLabel + " · " + formatDateTime(message.date) + ' <button type="button" class="chat-msg-delete" data-delete-chat-msg="' + esc(String(message.id)) + '" aria-label="Delete message" title="Delete message" style="background:none;border:0;color:inherit;cursor:pointer;padding:0 0 0 .35rem;font:inherit;opacity:.75">Delete</button></span></div>';
              }).join("") + "</div>" +
              '<form class="chat-form" id="admin-chat-form" style="flex-wrap:wrap;align-items:flex-end;gap:.4rem">' +
                '<label class="sr-only" for="admin-chat-input">Reply</label>' +
                '<div style="display:flex;gap:.35rem;align-items:flex-end;width:100%">' +
                  '<textarea id="admin-chat-input" class="input" rows="2" placeholder="" style="resize:vertical;min-height:2.6rem;max-height:8rem;flex:1 1 auto"></textarea>' +
                  '<label class="btn btn-outline btn-sm" for="admin-chat-attachment" style="cursor:pointer;margin:0;padding:.45rem .6rem;line-height:1;flex:0 0 auto" title="Attach image" aria-label="Attach image"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21.44 11.05l-8.49 8.49a5 5 0 01-7.07-7.07l8.49-8.49a3.5 3.5 0 014.95 4.95l-8.49 8.49a2 2 0 01-2.83-2.83l7.78-7.78"/></svg></label>' +
                  '<input id="admin-chat-attachment" type="file" accept="image/*" class="sr-only">' +
                  (activeThread && activeThread.kind === "live" ? '<button type="button" class="btn btn-outline btn-sm" id="admin-chat-send-seller-form" style="padding:.45rem .6rem;line-height:1;flex:0 0 auto" title="Send seller application form" aria-label="Send seller application form"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H7a2 2 0 00-2 2v16a2 2 0 002 2h10a2 2 0 002-2V7z"/><path d="M14 2v5h5"/><path d="M9 13h6M9 17h4"/></svg></button>' : '') +
                  '<button class="btn btn-dark btn-sm" type="submit" style="flex:0 0 auto">Send</button>' +
                '</div>' +
                '<div id="admin-chat-attachment-name" class="small muted" style="width:100%;display:none"></div>' +
              '</form></div></div>'
          : '<div class="empty-mini">No customer service messages yet. Live chat conversations and customer ↔ seller store messages appear here.</div>') +
      "</div>";
    }

    if (id === "loans") {
      if (window.DRM_BACKEND && window.DRM_BACKEND.pullKeys) { window.DRM_BACKEND.pullKeys(["dollarama-preview-loans", "dollarama-preview-balances"]).catch(function () {}); }
      var loans = newestFirst(read("dollarama-preview-loans", []));
      var pending = loans.filter(function (loan) { return loan.status === "pending"; }).length;
      var approved = loans.filter(function (loan) { return loan.status === "approved"; }).length;
      var disbursed = loans.filter(function (loan) { return loan.status === "disbursed"; }).length;
      function loanBadgeTone(status){ return status === "approved" || status === "disbursed" || status === "repaid" ? "badge-green" : status === "rejected" ? "badge-red" : "badge-yellow"; }
      return '<div class="panel"><div class="panel-head"><div><h2>Loan requests</h2><p>Review seller loan applications, approve terms, disburse funds, and track repayment.</p></div><div class="pill-row"><span class="badge badge-yellow">' + pending + ' pending</span><span class="badge badge-green">' + approved + ' approved</span><span class="badge">' + disbursed + ' disbursed</span></div></div>' +
        (loans.length ? '<div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Seller</th><th>Requested</th><th>Approved / Terms</th><th>Proof of income</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
          loans.map(function (loan) {
            var approvedAmtCents = Number(loan.approvedAmountCents || 0) || (Number(loan.approvedAmount || 0) > 0 ? Math.round(Number(loan.approvedAmount) * 100) : 0);
            var approvedAmt = approvedAmtCents > 0 ? money(approvedAmtCents) : "—";
            var terms = '<div>Approved: ' + approvedAmt + '</div>' +
              '<div class="small muted">Term: ' + esc(loan.term || "—") + '</div>' +
              (loan.interestRate !== "" && loan.interestRate != null ? '<div class="small muted">Interest/fee: ' + esc(String(loan.interestRate)) + '%</div>' : '') +
              (loan.dueDate ? '<div class="small muted">Due: ' + esc(loan.dueDate) + '</div>' : '') +
              (loan.disbursedAt ? '<div class="small muted">Disbursed: ' + formatDate(loan.disbursedAt) + '</div>' : '') +
              (loan.repaidAt ? '<div class="small muted">Repaid: ' + formatDate(loan.repaidAt) + '</div>' : '');
            var details = '<div><strong>Proof of income</strong></div>' +
              '<div style="margin-top:.3rem">' + proofOfDepositHtml(loan) + '</div>' +
              (loan.adminNote ? '<div class="small muted" style="margin-top:.35rem">Admin note: ' + esc(loan.adminNote) + '</div>' : '');
            var reqAmtCents = Number(loan.amountCents || 0) || Math.round(Number(loan.amount || 0) * 100);
            return '<tr><td>' + formatDate(loan.date) + '</td><td><span class="cell-main">' + esc(loan.sellerName || loan.store || "Seller") + '</span><span class="cell-sub">' + esc(loan.email || "") + '</span></td><td>' + money(reqAmtCents) + '</td><td>' + terms + '</td><td>' + details + '</td><td>' + badge(loan.status || "pending", loanBadgeTone(loan.status)) + '</td>' +
              '<td><div class="table-actions" style="display:flex;gap:.35rem;flex-wrap:wrap">' +
                (loan.status === "pending" ? '<button class="btn btn-outline btn-sm" data-loan-action="approved" data-loan-id="' + esc(String(loan.id)) + '">Approve</button><button class="btn btn-ghost btn-sm" data-loan-action="rejected" data-loan-id="' + esc(String(loan.id)) + '">Reject</button>' : '') +
                (loan.status === "approved" ? '<button class="btn btn-dark btn-sm" data-loan-action="disbursed" data-loan-id="' + esc(String(loan.id)) + '">Disburse loan</button><button class="btn btn-ghost btn-sm" data-loan-action="rejected" data-loan-id="' + esc(String(loan.id)) + '">Reject</button>' : '') +
                (loan.status === "disbursed" ? '<button class="btn btn-outline btn-sm" data-loan-action="repaid" data-loan-id="' + esc(String(loan.id)) + '">Mark repaid</button>' : '') +
                ((loan.status === "pending" || loan.status === "approved" || loan.status === "disbursed") ? '<button class="btn btn-ghost btn-sm" data-loan-action="edit_terms" data-loan-id="' + esc(String(loan.id)) + '">Edit interest/terms</button>' : '') +
                (!(loan.status === "pending" || loan.status === "approved" || loan.status === "disbursed") ? '<span class="small muted">No actions</span>' : '') +
              '</div></td></tr>';
          }).join('') + '</tbody></table></div>' : '<div class="empty-mini">No loan requests yet.</div>') +
        '</div>';
    }

    if (id === "support") {
      var rawTickets = read(TICKETS_KEY, []).filter(function (t) { return t && typeof t === "object"; });
      rawTickets.sort(function (a, b) { return new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime(); });
      var openTicketCount = rawTickets.filter(function (t) { return t.status === "open" || t.status === "pending"; }).length;
      return '<div class="panel"><div class="panel-head"><div><h2>Support tickets</h2><p>Requests submitted from the Support page.</p></div><span class="badge badge-yellow">' + openTicketCount + ' open</span></div>' +
        (rawTickets.length
          ? '<div class="table-wrap"><table class="data-table"><thead><tr><th>Ticket</th><th>Customer</th><th>Topic</th><th>Message</th><th>Opened</th><th>Status</th><th>Action</th></tr></thead><tbody>' + rawTickets.map(function (ticket) {
              var status = String(ticket.status || "open").toLowerCase();
              var isOpen = status === "open" || status === "pending";
              var attachment = ticket.attachment ? '<span class="cell-sub">Attachment: ' + esc(ticket.attachment) + '</span>' : "";
              var orderRef = ticket.order ? '<span class="cell-sub">Order ' + esc(ticket.order) + '</span>' : "";
              return '<tr><td><span class="cell-main">' + esc(ticket.number || ("#" + ticket.id)) + '</span></td>' +
                '<td><span class="cell-main">' + esc(ticket.name || "Customer") + '</span><span class="cell-sub">' + esc(ticket.email || "") + '</span></td>' +
                '<td>' + esc(ticket.topic || "General") + orderRef + '</td>' +
                '<td style="max-width:22rem"><span class="cell-main">' + esc(ticket.subject || "Support request") + '</span><span class="cell-sub" style="white-space:pre-line;overflow-wrap:anywhere">' + esc(ticket.message || "") + '</span>' + attachment + '</td>' +
                '<td>' + formatDateTime(ticket.date) + '</td>' +
                '<td>' + badge(status, isOpen ? "badge-yellow" : "badge-green") + '</td>' +
                '<td><div class="table-actions"><button class="btn ' + (isOpen ? "btn-dark" : "btn-outline") + ' btn-sm" data-ticket="' + esc(String(ticket.id)) + '" data-ticket-action="' + (isOpen ? "closed" : "open") + '">' + (isOpen ? "Close ticket" : "Reopen") + '</button></div></td></tr>';
            }).join("") + '</tbody></table></div>'
          : '<div class="empty-mini">No support tickets yet. Requests submitted from the Support page appear here.</div>') +
      '</div>';
    }

    if (id === "settings") {
      var settings = state.settings || (state.settings = {});
      var feeNow = feeSummary();
      return '<div class="panel"><div class="panel-head"><div><h2>Store settings</h2><p>Store details used across the marketplace and support replies.</p></div></div>' +
        '<div class="form-grid">' +
          '<div class="field"><label class="label" for="setting-site-name">Store name</label><input class="input" id="setting-site-name" maxlength="80" value="' + esc(settings.site_name || "DOLLARAMA") + '"></div>' +
          '<div class="field"><label class="label" for="setting-support-email">Support email</label><input class="input" id="setting-support-email" type="email" maxlength="120" placeholder="support@yourstore.com" value="' + esc(settings.support_email || "") + '"></div>' +
          '<div class="field full"><label class="label" for="setting-tagline">Tagline</label><input class="input" id="setting-tagline" maxlength="160" value="' + esc(settings.tagline || "") + '"></div>' +
          '<div class="full"><button class="btn btn-dark btn-sm" type="button" id="save-settings">Save settings</button> <span class="small muted">Synced to every company device.</span></div>' +
        '</div>' +
      '</div>' +
      '<div class="panel" style="margin-top:.7rem"><div class="panel-head"><div><h2>Company commission</h2><p>Applied to every delivered order across all devices.</p></div><span class="badge badge-yellow">' + feeNow.admin + '% company</span></div>' +
        '<div class="form-grid">' +
          '<div class="field"><label class="label" for="setting-commission">Company commission (%)</label><input class="input" id="setting-commission" inputmode="decimal" value="' + feeNow.admin + '"></div>' +
          '<div class="field" style="justify-content:flex-end"><button class="btn btn-outline btn-sm" type="button" id="save-setting-commission">Save commission</button></div>' +
        '</div>' +
        '<p class="small muted" style="margin-top:.55rem">Sellers keep ' + feeNow.net + '% of each delivered order. Seller commission (' + feeNow.seller + '%) and resale discount (' + feeNow.resaleDiscount + '%) are managed in <a class="link-inline" href="#deliverall" data-admin-panel="deliverall">Deliver all &amp; fees</a>.</p>' +
      '</div>' +
      '<div class="panel" style="margin-top:.7rem"><div class="panel-head"><div><h2>Change company password</h2><p>Unlocks the company dashboard on every device.</p></div></div>' +
        '<div class="form-grid">' +
          '<div class="field"><label class="label" for="admin-current-password">Current password</label><input class="input" id="admin-current-password" type="password" autocomplete="current-password"></div>' +
          '<div class="field"><label class="label" for="admin-new-password">New password</label><input class="input" id="admin-new-password" type="password" autocomplete="new-password"></div>' +
          '<div class="field"><label class="label" for="admin-confirm-password">Confirm new password</label><input class="input" id="admin-confirm-password" type="password" autocomplete="new-password"></div>' +
          '<div class="full"><button class="btn btn-dark btn-sm" type="button" id="change-admin-password">Change password</button> <span class="small muted">At least 6 characters. Synced to every company device.</span></div>' +
        '</div>' +
      '</div>';
    }

    if (id === "audit") {
      var logs = Array.isArray(state.logs) ? state.logs : [];
      return '<div class="panel"><div class="panel-head"><div><h2>Audit logs</h2><p>Recent company dashboard actions.</p></div><span class="badge">' + logs.length + ' entries</span></div>' +
        (logs.length
          ? '<div class="table-wrap"><table class="data-table"><thead><tr><th>When</th><th>Action</th><th>Details</th><th>By</th></tr></thead><tbody>' + logs.map(function (entry) {
              return '<tr><td>' + formatDateTime(entry.date) + '</td><td><span class="cell-main">' + esc(entry.action || "Action") + '</span></td><td>' + esc(entry.entity || "") + '</td><td>' + esc(entry.actor || "Admin") + '</td></tr>';
            }).join("") + '</tbody></table></div>'
          : '<div class="empty-mini">No audit log entries yet.</div>') +
      '</div>';
    }

    return '<div class="panel"><div class="empty-mini">This section is not available.</div></div>';
  }

  function wireAdminPanel(id) {
    // Generic/admin actions
    $$("#admin-panel [data-application-action]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var idNum = Number(btn.getAttribute("data-application"));
        var action = btn.getAttribute("data-application-action");
        var app = state.applications.find(function (a) { return Number(a.id) === idNum; });
        if (!app) return;
        app.status = action;
        app.reviewedAt = new Date().toISOString();
        var email = String(app.email || "").toLowerCase();

        function writeScopedApp(targetEmail, patch) {
          if (!targetEmail) return;
          var scopedKey = APPLICATION_KEY + "@@" + targetEmail;
          var current = null;
          try { current = JSON.parse(localStorage.getItem(scopedKey)); } catch (e) { current = null; }
          if (!current || typeof current !== "object") current = read(APPLICATION_KEY, null) || {};
          var next = Object.assign({}, current, patch);
          try { localStorage.setItem(scopedKey, JSON.stringify(next)); } catch (e) {}
          if (window.DRM_BACKEND && window.DRM_BACKEND.queuePush) window.DRM_BACKEND.queuePush(scopedKey, next);
          // also update plain/global key so the seller's own device sees the status change
          var local = read(APPLICATION_KEY, null);
          var globalPatch = Object.assign({}, (local && String(local.email || "").toLowerCase() === targetEmail) ? local : {}, app, patch);
          write(APPLICATION_KEY, globalPatch);
        }
        writeScopedApp(email, { status: action, reviewedAt: app.reviewedAt });

        if (action === "approved" && email) {
          var match = state.customers.find(function (u) { return String(u.email).toLowerCase() === email; });
          if (match) { match.role = "seller"; match.store = app.store; match.sellerPending = null; }
          else state.customers.push({ id: 8000 + Number(app.id), uid: (D.uidForEmail ? D.uidForEmail(app.email) : ""), name: app.applicant, email: app.email, role: "seller", status: "active", joined: app.date, orders: 0, spent: 0, store: app.store });

          // Persist role so the seller actually gets seller access on their device.
          var overrides = read("dollarama-preview-role-overrides", {});
          overrides[email] = "seller";
          write("dollarama-preview-role-overrides", overrides);

          var reg = read("dollarama-preview-registered-users", []);
          var regFound = false;
          reg = reg.map(function (entry) {
            if (String(entry.email || "").toLowerCase() !== email) return entry;
            regFound = true;
            return Object.assign({}, entry, { role: "seller", store: app.store || entry.store || null, sellerApplicationStatus: "approved", name: app.applicant || entry.name });
          });
          if (!regFound) {
            reg.push({ id: Date.now(), uid: (D.uidForEmail ? D.uidForEmail(email) : ""), name: app.applicant || email, email: email, role: "seller", status: "active", joined: app.date || new Date().toISOString(), orders: 0, spent: 0, store: app.store || null, sellerApplicationStatus: "approved" });
          }
          write("dollarama-preview-registered-users", reg);
        } else if (action === "rejected" && email) {
          var overridesR = read("dollarama-preview-role-overrides", {});
          if (overridesR[email] === "seller") { delete overridesR[email]; write("dollarama-preview-role-overrides", overridesR); }
          var regR = read("dollarama-preview-registered-users", []);
          write("dollarama-preview-registered-users", regR.map(function (entry) {
            if (String(entry.email || "").toLowerCase() !== email) return entry;
            return Object.assign({}, entry, { sellerApplicationStatus: "rejected" });
          }));
        }
        // Notify the seller in live chat so they see a clear response.
        if (email) {
          try {
            var chat = read(LIVE_CHAT_KEY, []);
            chat.push({
              id: Date.now() + Math.floor(Math.random() * 1000),
              thread: email,
              name: app.applicant || email,
              email: email,
              role: "admin",
              body: action === "approved"
                ? "Your seller application has been approved. You can now open your Seller dashboard."
                : "Your seller application was reviewed and could not be approved at this time. Please reply here if you need help.",
              date: new Date().toISOString(),
              readByCustomer: false,
              readByAdmin: true
            });
            write(LIVE_CHAT_KEY, chat);
          } catch (e) {}
        }
        log("Seller application " + action, app.store || app.email); save(); toast("Application " + action + "."); renderPanel(id);
      });
    });
    function applyUserFilters() {
      if (!document.getElementById("admin-users-table")) return;
      var q = String((document.getElementById("admin-user-search") || {}).value || "").trim().toLowerCase();
      var roleBtn = document.querySelector('#admin-panel [data-user-role][aria-pressed="true"]');
      var statusBtn = document.querySelector('#admin-panel [data-user-status][aria-pressed="true"]');
      var role = roleBtn ? roleBtn.getAttribute('data-user-role') : 'all';
      var suspendedOnly = !!(statusBtn && statusBtn.getAttribute('data-user-status') === 'suspended');
      userFilterQuery = q; userFilterRole = role; userFilterSuspended = suspendedOnly;
      var visible = 0, total = 0;
      $$("#admin-users-table tbody tr[data-user-row]").forEach(function (row) {
        total++;
        var hay = String(row.getAttribute('data-user-row') || '').toLowerCase();
        var rowRole = String(row.getAttribute('data-role') || '').toLowerCase();
        var rowStatus = String(row.getAttribute('data-status') || '').toLowerCase();
        var ok = (!q || hay.indexOf(q) !== -1);
        if (ok && role && role !== 'all') ok = rowRole === role;
        if (ok && suspendedOnly) ok = rowStatus === 'suspended';
        row.style.display = ok ? '' : 'none';
        if (ok) visible++;
      });
      var countEl = document.getElementById('admin-user-shown');
      if (countEl) countEl.textContent = 'Showing ' + visible + ' of ' + total;
    }
    var userSearch = document.getElementById('admin-user-search');
    if (userSearch) userSearch.addEventListener('input', applyUserFilters);
    $$('#admin-panel [data-user-role]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        $$('#admin-panel [data-user-role]').forEach(function (b) { b.setAttribute('aria-pressed', b === btn ? 'true' : 'false'); });
        var susp = document.querySelector('#admin-panel [data-user-status="suspended"]');
        if (susp) susp.setAttribute('aria-pressed', 'false');
        userFilterRole = btn.getAttribute('data-user-role') || 'all';
        userFilterSuspended = false;
        applyUserFilters();
      });
    });
    $$('#admin-panel [data-user-status]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var pressed = btn.getAttribute('aria-pressed') === 'true';
        $$('#admin-panel [data-user-status]').forEach(function (b) { b.setAttribute('aria-pressed', 'false'); });
        btn.setAttribute('aria-pressed', pressed ? 'false' : 'true');
        userFilterSuspended = !pressed;
        if (!pressed) {
          $$('#admin-panel [data-user-role]').forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-user-role') === 'all' ? 'true' : 'false'); });
          userFilterRole = 'all';
        }
        applyUserFilters();
      });
    });
    applyUserFilters();
    $$("#admin-panel [data-user-view]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var uid = btn.getAttribute("data-user-view");
        var user = state.customers.find(function (u) { return String(u.id) === String(uid); });
        if (!user) return;
        var email = String(user.email || "").toLowerCase();
        var balText = "$0.00";
        try {
          var row = btn.closest("tr");
          if (row) {
            var cells = row.querySelectorAll("td");
            if (cells && cells[5]) {
              var main = cells[5].querySelector(".cell-main");
              balText = (main ? main.textContent : cells[5].textContent || "").trim() || balText;
            }
          }
        } catch (e) {}
        var dialog = $("#user-dialog");
        var body = $("#user-dialog-body");
        if (!dialog || !body) return;
        body.innerHTML = '<div class="panel-head"><div><h2>' + esc(user.name || "User") + '</h2><p>' + esc(user.email || "") + '</p></div>' +
          '<button type="button" class="btn btn-ghost btn-sm" id="user-dialog-close">Close</button></div>' +
          '<div class="detail-grid" style="margin-top:.6rem">' +
            '<div class="detail-item"><span>Role</span><strong>' + esc(user.role || "customer") + '</strong></div>' +
            '<div class="detail-item"><span>Status</span><strong>' + esc(user.status || "active") + '</strong></div>' +
            '<div class="detail-item"><span>User ID</span><strong>' + esc(String(user.uid || (D.uidForEmail ? D.uidForEmail(user.email) : "") || "—")) + '</strong></div>' +
            '<div class="detail-item"><span>Joined</span><strong>' + esc(formatDate(user.joined)) + '</strong></div>' +
            '<div class="detail-item"><span>Orders</span><strong>' + esc(String(user.orders || 0)) + '</strong></div>' +
            '<div class="detail-item"><span>Spent</span><strong>' + money(user.spent || 0) + '</strong></div>' +
            '<div class="detail-item"><span>Wallet amount</span><strong>' + esc(balText) + '</strong></div>' +
            '<div class="detail-item"><span>Store</span><strong>' + esc(user.store || "—") + '</strong></div>' +
          '</div>';
        var close = $("#user-dialog-close");
        if (close) close.addEventListener("click", function(){ dialog.close(); });
        try { dialog.showModal(); } catch (err) { dialog.setAttribute("open", "open"); }
      });
    });
    $$("#admin-panel [data-user-admin]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var uid = btn.getAttribute("data-user-admin");
        var user = state.customers.find(function (u) { return String(u.id) === String(uid); });
        if (!user) return;
        var nextRole = user.role === "admin" ? "customer" : "admin";
        user.role = nextRole;
        var email = String(user.email || "").toLowerCase();
        var reg = read("dollarama-preview-registered-users", []);
        reg = Array.isArray(reg) ? reg.map(function (u) { return String(u.email||"").toLowerCase()===email ? Object.assign({}, u, { role: nextRole }) : u; }) : reg;
        write("dollarama-preview-registered-users", reg);
        var overrides = read("dollarama-preview-role-overrides", {});
        overrides[email] = nextRole;
        write("dollarama-preview-role-overrides", overrides);
        log("User role changed", user.email + " -> " + nextRole); save(); toast(nextRole === "admin" ? "Company access granted." : "Company access removed."); renderPanel(id);
      });
    });
    $$("#admin-panel [data-user]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var uid = btn.getAttribute("data-user");
        var user = state.customers.find(function (u) { return String(u.id) === String(uid); });
        if (!user) return;
        user.status = user.status === "suspended" ? "active" : "suspended";
        var email = String(user.email || "").toLowerCase();
        var reg = read("dollarama-preview-registered-users", []);
        reg = Array.isArray(reg) ? reg.map(function (u) { return String(u.email||"").toLowerCase()===email ? Object.assign({}, u, { status: user.status }) : u; }) : reg;
        write("dollarama-preview-registered-users", reg);
        var blocks = read("dollarama-preview-account-blocks", {});
        if (!blocks || typeof blocks !== "object" || Array.isArray(blocks)) blocks = {};
        if (user.status === "suspended") {
          blocks[email] = { status: "suspended", at: new Date().toISOString(), reason: "suspended" };
        } else {
          delete blocks[email];
        }
        write("dollarama-preview-account-blocks", blocks);
        log("User " + user.status, user.email); save(); toast(user.status === "suspended" ? "User suspended." : "User activated."); renderPanel(id);
      });
    });
    $$("#admin-panel [data-user-delete]").forEach(function (btn) {
      btn.addEventListener("click", async function () {
        var uid = btn.getAttribute("data-user-delete");
        var user = state.customers.find(function (u) { return String(u.id) === String(uid); });
        if (!user || !confirm("Delete this user record?")) return;
        var email = String(user.email || "").trim().toLowerCase();
        var session = read(D.keys.user, null);
        var isSelf = !!(session && String(session.email || "").trim().toLowerCase() === email);
        // Drop every local source that could re-create this account on the next
        // refresh: the cached state, registry, seller-application mirrors and
        // (when signed in as this account) the session.
        state.customers = state.customers.filter(function (u) {
          return String(u.id) !== String(uid) && String(u.email || "").trim().toLowerCase() !== email;
        });
        state.applications = (state.applications || []).filter(function (app) {
          return String(app.email || "").trim().toLowerCase() !== email;
        });
        if (isSelf) { try { if (D.signOut) D.signOut(); } catch (e) {} }
        var reg = read("dollarama-preview-registered-users", []).filter(function (u) {
          return String(u.id) !== String(uid) && String(u.email || "").trim().toLowerCase() !== email;
        });
        write("dollarama-preview-registered-users", reg);
        var blocks = read("dollarama-preview-account-blocks", {});
        if (!blocks || typeof blocks !== "object" || Array.isArray(blocks)) blocks = {};
        if (email) blocks[email] = { status: "deleted", at: new Date().toISOString(), reason: "deleted" };
        write("dollarama-preview-account-blocks", blocks);
        var appKeys = [];
        var scopedKeys = [];
        if (email) {
          var overrides = read("dollarama-preview-role-overrides", {});
          if (overrides[email]) { delete overrides[email]; write("dollarama-preview-role-overrides", overrides); }
          var bals = read("dollarama-preview-balances", {});
          if (Object.prototype.hasOwnProperty.call(bals, email)) { delete bals[email]; write("dollarama-preview-balances", bals); }
          try {
            for (var i = 0; i < localStorage.length; i++) {
              var k = localStorage.key(i);
              if (!k) continue;
              if (k.indexOf("@@" + email) !== -1) scopedKeys.push(k);
              if (k.indexOf(APPLICATION_KEY) !== 0) continue;
              if (k === APPLICATION_KEY + "@@" + email) { appKeys.push(k); continue; }
              try {
                var appVal = JSON.parse(localStorage.getItem(k));
                if (appVal && String(appVal.email || "").trim().toLowerCase() === email) appKeys.push(k);
              } catch (e) {}
            }
          } catch (e) {}
          // Ensure common scoped keys are wiped even if not present locally.
          [
            "dollarama-preview-seller-application@@" + email,
            "dollarama-preview-seller-catalog@@" + email,
            "dollarama-preview-store-profile@@" + email,
            "dollarama-preview-notifications@@" + email,
            "dollarama-preview-messages@@" + email,
            "dollarama-preview-seller-messages@@" + email,
            "dollarama-preview-chat@@" + email,
            "dollarama-preview-customer-orders@@" + email,
            "dollarama-preview-seller-spending@@" + email,
            "dollarama-preview-seller-payouts@@" + email,
            "dollarama-preview-spending@@" + email,
            "dollarama-preview-payouts@@" + email,
            "dollarama-preview-wallet@@" + email,
            "dollarama-preview-cart@@" + email,
            "dollarama-preview-wishlist@@" + email,
            "dollarama-preview-recently-viewed@@" + email,
            "dollarama-preview-addresses@@" + email
          ].forEach(function (k) { if (scopedKeys.indexOf(k) === -1) scopedKeys.push(k); });
        }
        var backend = window.DRM_BACKEND;
        if (email && backend && typeof backend.tombstoneDelete === "function") {
          var jobs = [];
          try { jobs.push(backend.tombstoneDelete("dollarama-preview-registered-users", [email])); } catch (e) {}
          appKeys.forEach(function (appKey) {
            try { jobs.push(backend.tombstoneDelete(appKey, ["current"])); } catch (e) {}
          });
          scopedKeys.forEach(function (k) {
            try { jobs.push(backend.tombstoneDelete(k, ["current"])); } catch (e) {}
          });
          // Also clear role/balance map entries on remote.
          try { jobs.push(backend.tombstoneDelete("dollarama-preview-role-overrides", [email])); } catch (e) {}
          try { jobs.push(backend.tombstoneDelete("dollarama-preview-balances", [email])); } catch (e) {}
          try { await Promise.all(jobs); } catch (e) {}
        }
        // Never leave a stale seller-application mirror behind, even without the backend helper.
        appKeys.forEach(function (appKey) { try { localStorage.removeItem(appKey); } catch (e) {} });
        scopedKeys.forEach(function (k) {
          try { localStorage.removeItem(k); } catch (e) {}
          try { localStorage.removeItem("drm-sync-meta::" + k); } catch (e) {}
          try { localStorage.removeItem("drm-sync-cursor::" + k); } catch (e) {}
        });
        log("User deleted", user.email); save(); toast("User account deleted."); renderPanel(id);
        if (backend && typeof backend.pullAll === "function") {
          try { backend.pullAll().catch(function () {}); } catch (e) {}
        }
      });
    });
    $$("#admin-panel [data-order-save]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var number = btn.getAttribute("data-order-save");
        var escNum = (window.CSS && typeof window.CSS.escape === "function") ? window.CSS.escape(number) : String(number).replace(/["\\]/g, "\\$&");
        var sel = document.querySelector('[data-order-select="' + escNum + '"]');
        if (!sel) return;
        var order = (state.orders || []).find(function (o) { return o && o.number === number; });
        var next = sel.value;
        var sellerApproved = !!(order && (order.sellerApprovedAt || (order.sellerApprovals && order.sellerEmail && order.sellerApprovals[String(order.sellerEmail).toLowerCase()])));
        var waitingSeller = !!(order && order.sellerEmail && !sellerApproved);
        var forward = ["confirmed", "processing", "packed", "shipped", "out_for_delivery", "delivered"].indexOf(next) >= 0;
        if (waitingSeller && forward) return toast("Seller must approve this order before admin can process it.");
        applyOrderStatus(number, next, "Order marked " + next.replace(/_/g,' ') + " by company.");
        log("Order status updated", number + " -> " + next); save(); toast("Order updated."); renderPanel(id);
      });
    });
    $$("#admin-panel [data-send-deliver]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var number = btn.getAttribute("data-send-deliver");
        var order = (state.orders || []).find(function (o) { return o && o.number === number; });
        var sellerApproved = !!(order && (order.sellerApprovedAt || (order.sellerApprovals && order.sellerEmail && order.sellerApprovals[String(order.sellerEmail).toLowerCase()])));
        if (order && order.sellerEmail && !sellerApproved) return toast("Seller must approve this order before admin can mark it delivered.");
        applyOrderStatus(number, "delivered", "Delivered by the company.");
        log("Order delivered", number); save(); toast("Order marked delivered."); renderPanel(id);
      });
    });
    var deliverAllBtn = $("#admin-deliver-all") || $("#deliver-all-btn");
    if (deliverAllBtn) deliverAllBtn.addEventListener("click", function () {
      if (!confirm("Mark all approved non-delivered orders as delivered and credit sellers? Orders waiting for seller approval will be skipped.")) return;
      var result = markAllOrdersDelivered();
      log("Delivered all orders", result.count + " orders"); save(); toast(result.count ? (result.count + " order(s) marked delivered." + (result.skipped ? " " + result.skipped + " waiting for seller approval." : "")) : (result.skipped ? ("No orders delivered. " + result.skipped + " waiting for seller approval.") : "No orders to deliver.")); renderPanel("deliverall");
    });
    $$("#admin-panel [data-payout-action]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var pid = Number(btn.getAttribute("data-payout")); var action = btn.getAttribute("data-payout-action");
        var target = (state.payouts || []).find(function (p) { return Number(p.id) === pid; });
        state.payouts = state.payouts.map(function (p) { return Number(p.id) === pid ? Object.assign({}, p, { status: action, updatedAt: new Date().toISOString() }) : p; });
        write("dollarama-preview-all-payouts", state.payouts);
        // keep seller-scoped payout history in sync
        if (target && target.email) {
          var sKey = "dollarama-preview-seller-payouts@@" + String(target.email).toLowerCase();
          var mine = read(sKey, []);
          if (Array.isArray(mine) && mine.length) {
            mine = mine.map(function (p) { return Number(p.id) === pid ? Object.assign({}, p, { status: action, updatedAt: new Date().toISOString() }) : p; });
            write(sKey, mine);
          }
        }
        log("Payout " + action, "#" + pid); save(); toast("Payout " + action + "."); renderPanel(id);
      });
    });
    $$("#admin-panel [data-deposit-action]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var did = Number(btn.getAttribute("data-deposit")); var action = btn.getAttribute("data-deposit-action");
        var list = read("dollarama-preview-deposit-requests", []);
        list = list.map(function (r) { return Number(r.id) === did ? Object.assign({}, r, { status: action, reviewedAt: new Date().toISOString() }) : r; });
        write("dollarama-preview-deposit-requests", list);
        // Approved deposits are credited by status (earnings reads approved deposit requests).
        // Do NOT also add a balance adjustment or balances-store credit here, or it double-counts.
        log("Deposit " + action, "#" + did); save(); toast("Deposit " + action + "."); renderPanel(id);
      });
    });
    $$("#admin-panel [data-refund-action]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var rid = Number(btn.getAttribute("data-refund")); var action = btn.getAttribute("data-refund-action");
        state.refunds = state.refunds.map(function (r) { return Number(r.id) === rid ? Object.assign({}, r, { status: action }) : r; });
        write("dollarama-preview-all-returns", read("dollarama-preview-all-returns", []).map(function (r) { return Number(r.id) === rid ? Object.assign({}, r, { status: action }) : r; }));
        log("Refund " + action, "#" + rid); save(); toast("Refund " + action + "."); renderPanel(id);
      });
    });
    $$("#admin-panel [data-review-action]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var rid = Number(btn.getAttribute("data-review")); var action = btn.getAttribute("data-review-action");
        state.reviews = state.reviews.map(function (r) { return Number(r.id) === rid ? Object.assign({}, r, { status: action }) : r; });
        write("dollarama-preview-all-reviews", read("dollarama-preview-all-reviews", []).map(function (r) { return Number(r.id) === rid ? Object.assign({}, r, { status: action }) : r; }));
        log("Review " + action, "#" + rid); save(); toast("Review " + action + "."); renderPanel(id);
      });
    });
    $$("#admin-panel [data-report-action]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var rid = Number(btn.getAttribute("data-report")); var action = btn.getAttribute("data-report-action");
        state.reports = state.reports.map(function (r) { return Number(r.id) === rid ? Object.assign({}, r, { status: action }) : r; });
        log("Report " + action, "#" + rid); save(); toast("Report " + action + "."); renderPanel(id);
      });
    });
    $$("#admin-panel [data-coupon]").forEach(function (btn) { btn.addEventListener("click", function () { var cid = Number(btn.getAttribute("data-coupon")); state.coupons = state.coupons.map(function (c) { return Number(c.id) === cid ? Object.assign({}, c, { active: !c.active }) : c; }); save(); toast("Coupon updated."); renderPanel(id); }); });
    $$("#admin-panel [data-category]").forEach(function (btn) { btn.addEventListener("click", function () { var slug = btn.getAttribute("data-category"); state.categories = state.categories.map(function (c) { return c.slug === slug ? Object.assign({}, c, { active: !c.active }) : c; }); save(); toast("Category updated."); renderPanel(id); }); });
    $$("#admin-panel [data-product-action]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var pid = Number(btn.getAttribute("data-product")); var action = btn.getAttribute("data-product-action");
        state.products = state.products.map(function (p) { if (Number(p.id) !== pid) return p; if (action === "toggle") return Object.assign({}, p, { status: p.status === "active" ? "paused" : "active" }); if (action === "feature") return Object.assign({}, p, { featured: !p.featured }); return p; });
        log("Product " + action, "#" + pid); save(); renderPanel(id);
      });
    });
    // send order
    var assignSeller = $("#assign-seller"); var assignItem = $("#assign-item"); var assignQty = $("#assign-qty"); var assignTotal = $("#assign-total");
    function refreshAssignItems() {
      if (!assignSeller || !assignItem) return;
      var items = sellerInventoryItems(assignSeller.value);
      assignItem.innerHTML = items.length ? items.map(function (product) {
        var stock = Math.max(0, Number(product.stock) || 0);
        return '<option value="' + esc(String(product.id)) + '">' + esc(product.name) + " — " + money(product.price) + " (" + (stock > 0 ? stock + " in stock" : "on demand") + ")</option>";
      }).join("") : '<option value="">No products listed in this seller\'s store</option>';
      assignItem.disabled = !items.length;
      if (assignQty) {
        var first = items[0];
        var firstStock = first ? Math.max(0, Number(first.stock) || 0) : 0;
        if (firstStock > 0) {
          assignQty.max = String(firstStock);
          if (Number(assignQty.value) > firstStock) assignQty.value = String(firstStock);
        } else {
          assignQty.removeAttribute("max");
        }
        if (!Number(assignQty.value) || Number(assignQty.value) < 1) assignQty.value = "1";
      }
      updateAssignTotal();
    }
    function updateAssignTotal() {
      if (!assignItem || !assignTotal) return;
      var items = sellerInventoryItems(assignSeller ? assignSeller.value : "");
      var selected = items.find(function (p) { return String(p.id) === String(assignItem.value); });
      var maxStock = selected ? Math.max(0, Number(selected.stock) || 0) : 0;
      if (assignQty) {
        if (maxStock > 0) assignQty.max = String(maxStock);
        else assignQty.removeAttribute("max");
      }
      var qty = Math.max(1, Math.floor(Number(assignQty && assignQty.value) || 1));
      if (maxStock > 0 && qty > maxStock) {
        qty = maxStock;
        if (assignQty) assignQty.value = String(qty);
      }
      if (!selected) { assignTotal.textContent = ""; return; }
      var total = Math.round(Number(selected.price || 0) * qty); // price is cents
      assignTotal.textContent = "Order total: " + money(total) + " · Seller receives: " + money(sellerNetCents(total)) + " after commissions." + (maxStock > 0 ? " (Max: " + maxStock + ")" : "");
    }
    if (assignSeller) assignSeller.addEventListener("change", function () {
      var email = String(assignSeller.value || "").trim().toLowerCase();
      window.__adminAssignSellerEmail = email;
      if (window.DRM_BACKEND && window.DRM_BACKEND.pullKeys && email) {
        window.DRM_BACKEND.pullKeys(["dollarama-preview-seller-catalog@@" + email]).then(function () { refreshAssignItems(); }).catch(function () { refreshAssignItems(); });
      } else {
        refreshAssignItems();
      }
    });
    if (assignItem) assignItem.addEventListener("change", updateAssignTotal);
    if (assignQty) assignQty.addEventListener("input", updateAssignTotal);
    if (assignSeller && assignItem) updateAssignTotal();
    var assignForm = $("#assign-order-form");
    if (assignForm) assignForm.addEventListener("submit", function (event) {
      event.preventDefault();
      var sellerEmail = String(assignSeller ? assignSeller.value : "").trim().toLowerCase();
      var seller = adminSellers().find(function (s) { return s.email === sellerEmail; });
      var items = sellerInventoryItems(sellerEmail);
      var selectedItemVal = assignItem ? assignItem.value : "";
      var product = items.find(function (p) { return String(p.id) === String(selectedItemVal); });
      var qty = Math.max(1, Math.floor(Number(assignQty && assignQty.value) || 1));
      if (!seller) return toast("Select a registered seller.");
      if (!product) return toast("Select an item from this seller's inventory.");
      var maxStock = Math.max(0, Number(product.stock) || 0);
      if (maxStock > 0 && qty > maxStock) {
        qty = maxStock;
        if (assignQty) assignQty.value = String(maxStock);
        toast("Quantity limited to seller stock (" + maxStock + ").");
      }
      // Stock is checked and deducted once when the seller approves the order in
      // their Seller dashboard (avoids blocking approval or double-deducting).
      var now = new Date().toISOString();
      var orderId = Date.now();
      var total = Math.round(Number(product.price || 0) * qty); // price is cents
      var customerEmail = String(($("#assign-customer-email") && $("#assign-customer-email").value || "")).trim().toLowerCase();
      var customerName = ($("#assign-customer") && $("#assign-customer").value.trim()) || "Marketplace order";
      var country = String(($("#assign-country") && $("#assign-country").value || "")).trim();
      var note = String(($("#assign-note") && $("#assign-note").value || "")).trim();
      var address = { name: customerName, country: country };
      var order = {
        id: orderId,
        number: "DRM-" + String(orderId).slice(-6),
        date: now,
        updatedAt: now,
        status: "pending",
        adminStatus: "pending",
        sellerEmail: seller.email,
        sellerName: seller.store || seller.name,
        customer: { name: customerName, email: customerEmail, country: country },
        customerEmail: customerEmail,
        address: address,
        shippingAddress: address,
        notes: note,
        items: [{ productId: product.id, name: product.name, qty: qty, price: product.price, image: product.image || "", sellerEmail: seller.email }],
        subtotal: total,
        shipping: 0,
        tax: 0,
        discount: 0,
        total: total,
        timeline: [{ status: "pending", message: "Order sent to seller. Awaiting seller approval." + (note ? " Note: " + note : ""), date: now }]
      };
      var all = read("dollarama-preview-all-orders", []);
      if (!Array.isArray(all)) all = [];
      all.unshift(order);
      write("dollarama-preview-all-orders", all);
      state.orders.unshift(order);
      // Always notify the seller in their own notifications feed.
      try {
        var sellerNotifyKey = "dollarama-preview-notifications@@" + String(seller.email || "").trim().toLowerCase();
        var sellerNotes = read(sellerNotifyKey, []);
        if (!Array.isArray(sellerNotes)) sellerNotes = [];
        var notifyId = Number(order.id) + 1;
        sellerNotes = sellerNotes.filter(function (n) { return n && Number(n.id) !== notifyId; });
        sellerNotes.unshift({
          id: notifyId,
          type: "order",
          title: "New order received",
          body: "Order " + order.number + " for " + qty + " × " + (product.name || "item") + " was sent to your store." + (note ? " Note: " + note : "") + " Approve or reject it from your Seller dashboard.",
          date: now,
          read: false,
          order: order.number,
          href: "seller-dashboard.html#orders"
        });
        write(sellerNotifyKey, sellerNotes);
      } catch (notifyErr) {}
      log("Order sent to seller", order.number + " -> " + seller.email); save(); toast("Order sent to seller."); renderPanel("sendorder");
    });
    // balance
    var balanceForm = $("#balance-form");
    var balanceSearch = $("#balance-user-search");
    var balanceUserSel = $("#balance-user");
    var balanceCurrent = $("#balance-user-current");
    var balanceAmountInput = $("#balance-amount");
    function selectedBalanceCents() {
      if (!balanceUserSel) return 0;
      var opt = balanceUserSel.options[balanceUserSel.selectedIndex];
      return opt ? Number(opt.getAttribute('data-balance') || 0) : 0;
    }
    function updateBalancePreview() {
      var preview = $("#balance-user-preview");
      if (!preview) return;
      var amountUsd = Number(balanceAmountInput && balanceAmountInput.value);
      if (!isFinite(amountUsd) || amountUsd === 0) {
        preview.textContent = "";
        preview.style.color = "";
        return;
      }
      var rawNext = selectedBalanceCents() + Math.round(amountUsd * 100);
      var next = Math.max(0, rawNext);
      preview.textContent = "New balance: " + money(next) + (rawNext < 0 ? " · debit capped at available balance" : "");
      preview.style.color = rawNext < 0 ? "var(--red)" : "var(--green)";
    }
    function updateBalanceCurrent() {
      if (!balanceUserSel || !balanceCurrent) return;
      var bal = selectedBalanceCents();
      balanceCurrent.innerHTML = 'Current balance: <strong>' + money(bal) + '</strong>';
      updateBalancePreview();
    }
    function filterBalanceUsers() {
      if (!balanceUserSel) return;
      if (!balanceUserSel.__allOptions) {
        balanceUserSel.__allOptions = Array.prototype.map.call(balanceUserSel.options, function (opt) {
          return {
            value: opt.value,
            text: opt.textContent,
            balance: opt.getAttribute('data-balance') || '0',
            search: String(opt.getAttribute('data-search') || opt.textContent || '').toLowerCase()
          };
        });
      }
      var all = balanceUserSel.__allOptions;
      var q = String((balanceSearch && balanceSearch.value) || '').trim().toLowerCase();
      balanceSearchQuery = q;
      var prev = balanceUserSel.value;
      var matches = all.filter(function (o) { return !q || o.search.indexOf(q) !== -1; });
      balanceUserSel.innerHTML = '';
      if (!matches.length) {
        var none = document.createElement('option');
        none.value = '';
        none.textContent = 'No matching users';
        balanceUserSel.appendChild(none);
      } else {
        matches.forEach(function (o) {
          var el = document.createElement('option');
          el.value = o.value;
          el.textContent = o.text;
          el.setAttribute('data-balance', o.balance);
          el.setAttribute('data-search', o.search);
          balanceUserSel.appendChild(el);
        });
        if (matches.some(function (o) { return o.value === prev; })) balanceUserSel.value = prev;
        else balanceUserSel.value = matches[0].value;
      }
      updateBalanceCurrent();
    }
    if (balanceSearch) balanceSearch.addEventListener('input', filterBalanceUsers);
    if (balanceUserSel) balanceUserSel.addEventListener('change', updateBalanceCurrent);
    if (balanceAmountInput) balanceAmountInput.addEventListener('input', updateBalancePreview);
    filterBalanceUsers();
    if (balanceForm) balanceForm.addEventListener("submit", function (event) {
      event.preventDefault();
      var balanceUser = $("#balance-user");
      var balanceAmount = $("#balance-amount");
      var balanceReason = $("#balance-note");
      var email = String(balanceUser ? balanceUser.value : "").trim().toLowerCase();
      var amountUsd = Number(balanceAmount && balanceAmount.value);
      if (!email) return toast("Select a user.");
      if (!isFinite(amountUsd) || amountUsd === 0) return toast("Enter a non-zero amount.");
      var amount = Math.round(amountUsd * 100);
      var bals = read("dollarama-preview-balances", {});
      bals[email] = Number(bals[email] || 0) + amount;
      write("dollarama-preview-balances", bals);
      var adjustments = read(ADJUST_KEY, []);
      var reg = read("dollarama-preview-registered-users", []);
      var user = Array.isArray(reg) ? reg.find(function (u) { return String(u.email || "").toLowerCase() === email; }) : null;
      adjustments.unshift({ id: Date.now(), email: email, name: (user && user.name) || email, amount: amount, reason: (balanceReason && balanceReason.value.trim()) || "", note: (balanceReason && balanceReason.value.trim()) || "", date: new Date().toISOString(), actor: "Company", admin: "Company" });
      write(ADJUST_KEY, adjustments);
      log("Balance adjusted", email + " " + (amountUsd > 0 ? "+" : "") + amountUsd.toFixed(2) + " USD");
      save();
      toast("Balance updated.");
      renderPanel("balances");
    });
    $$("#admin-panel [data-adjust-reverse]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var aid = btn.getAttribute("data-adjust-reverse");
        var adjustments = read(ADJUST_KEY, []);
        var target = (Array.isArray(adjustments) ? adjustments : []).find(function (a) { return String(a.id) === String(aid); });
        if (!target) return;
        if (!confirm("Reverse this balance adjustment?")) return;
        var email = String(target.email || "").toLowerCase();
        var amount = -Number(target.amount || 0);
        if (!email || !isFinite(amount) || amount === 0) return toast("Could not reverse this adjustment.");
        var bals = read("dollarama-preview-balances", {});
        bals[email] = Number(bals[email] || 0) + amount;
        write("dollarama-preview-balances", bals);
        var reg = read("dollarama-preview-registered-users", []);
        var user = Array.isArray(reg) ? reg.find(function (u) { return String(u.email || "").toLowerCase() === email; }) : null;
        adjustments.unshift({ id: Date.now(), email: email, name: (user && user.name) || target.name || email, amount: amount, reason: "Reversal of adjustment #" + target.id, note: "Reversal of adjustment #" + target.id, date: new Date().toISOString(), actor: "Company", admin: "Company", reversedOf: target.id });
        write(ADJUST_KEY, adjustments);
        log("Balance adjustment reversed", email); save(); toast("Adjustment reversed."); renderPanel("balances");
      });
    });

    // crypto
    $$("#admin-panel [data-network-save]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var idx = Number(btn.getAttribute("data-network-save"));
        var nameEl = document.querySelector('[data-network-name="' + CSS.escape(String(idx)) + '"]');
        var addrEl = document.querySelector('[data-network-address="' + CSS.escape(String(idx)) + '"]');
        var nets = read("dollarama-preview-crypto-networks", window.CRYPTO_NETWORKS || []);
        if (!Array.isArray(nets) || !nets[idx]) return toast("Network not found.");
        nets = nets.map(function (n, i) {
          if (i !== idx) return n;
          return Object.assign({}, n, {
            name: nameEl ? nameEl.value.trim() : n.name,
            address: addrEl ? addrEl.value.trim() : n.address,
            updatedAt: new Date().toISOString()
          });
        });
        write("dollarama-preview-crypto-networks", nets);
        toast("Network saved.");
        renderPanel("crypto");
      });
    });
    $$("#admin-panel [data-network-remove]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var idx = Number(btn.getAttribute("data-network-remove"));
        if (!confirm("Remove this network?")) return;
        var nets = read("dollarama-preview-crypto-networks", window.CRYPTO_NETWORKS || []);
        if (!Array.isArray(nets)) nets = [];
        nets = nets.filter(function (n, i) { return i !== idx; });
        write("dollarama-preview-crypto-networks", nets);
        toast("Network removed.");
        renderPanel("crypto");
      });
    });
    var networkForm = $("#network-form");
    if (networkForm) networkForm.addEventListener("submit", function (event) {
      event.preventDefault();
      var name = (($("#network-new-name") || {}).value || "").trim();
      var address = (($("#network-new-address") || {}).value || "").trim();
      if (!name || !address) return toast("Enter network name and address.");
      var nets = read("dollarama-preview-crypto-networks", window.CRYPTO_NETWORKS || []);
      if (!Array.isArray(nets)) nets = [];
      nets.push({ id: "net-" + Date.now(), name: name, address: address });
      write("dollarama-preview-crypto-networks", nets);
      toast("Network added.");
      renderPanel("crypto");
    });
    // tickets
    $$("#admin-panel [data-ticket]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var ticketId = btn.getAttribute("data-ticket");
        var decision = btn.getAttribute("data-ticket-action") || "closed";
        var nextStatus = decision === "closed" || decision === "close" ? "closed" : "open";
        var changed = false;
        var updated = read(TICKETS_KEY, []).map(function (ticket) {
          if (!ticket || String(ticket.id) !== String(ticketId)) return ticket;
          changed = true;
          return Object.assign({}, ticket, { status: nextStatus, updatedAt: new Date().toISOString() });
        });
        if (!changed) return toast("Ticket not found.");
        write(TICKETS_KEY, updated);
        state.tickets = state.tickets.map(function (t) { return String(t.id) === String(ticketId) ? Object.assign({}, t, { status: nextStatus }) : t; });
        log(nextStatus === "closed" ? "Ticket closed" : "Ticket reopened", "#" + ticketId);
        save(); toast(nextStatus === "closed" ? "Ticket closed." : "Ticket reopened."); renderPanel(id);
      });
    });
    // settings
    var saveSettings = $("#save-settings");
    if (saveSettings) saveSettings.addEventListener("click", function () {
      if (!state.settings) state.settings = {};
      var siteName = $("#setting-site-name");
      var supportEmail = $("#setting-support-email");
      var tagline = $("#setting-tagline");
      if (siteName) state.settings.site_name = siteName.value.trim() || "DOLLARAMA";
      if (supportEmail) state.settings.support_email = supportEmail.value.trim();
      if (tagline) state.settings.tagline = tagline.value.trim();
      state.settings.updatedAt = new Date().toISOString();
      log("Settings updated", "settings"); save(); toast("Settings saved."); renderPanel("settings");
    });
    var saveSettingCommission = $("#save-setting-commission");
    if (saveSettingCommission) saveSettingCommission.addEventListener("click", function () {
      var commissionInput = $("#setting-commission");
      if (!commissionInput) return;
      var pct = Number(commissionInput.value);
      if (!isFinite(pct) || pct < 0 || pct > 60) return toast("Enter a company commission between 0 and 60%.");
      var currentFee = feeSummary();
      if (currentFee.seller + pct > 95) return toast("Seller commission + company commission cannot exceed 95%.");
      var savedCommission = D.saveCommissionSettings ? D.saveCommissionSettings({ seller: currentFee.seller, admin: pct, resaleDiscount: currentFee.resaleDiscount }) : null;
      if (!savedCommission) return toast("Could not save the company commission.");
      if (!state.settings) state.settings = {};
      state.settings.commission = savedCommission.admin;
      log("Company commission updated", savedCommission.admin + "%"); save();
      toast("Company commission updated to " + savedCommission.admin + "%."); renderPanel("settings");
    });
    var commissionForm = $("#commission-form");
    if (commissionForm) commissionForm.addEventListener("submit", function (event) {
      event.preventDefault();
      var sellerPct = Number(($("#commission-seller") || {}).value);
      var adminPct = Number(($("#commission-admin") || {}).value);
      var resalePct = Number(($("#commission-resale") || {}).value);
      if (!isFinite(sellerPct) || !isFinite(adminPct) || !isFinite(resalePct)) return toast("Enter valid commission percentages.");
      if (sellerPct < 0 || sellerPct > 60 || adminPct < 0 || adminPct > 60) return toast("Seller and company commission must be between 0 and 60%.");
      if (sellerPct + adminPct > 95) return toast("Seller commission + company commission cannot exceed 95%.");
      if (resalePct < 0 || resalePct > 90) return toast("Seller resale discount must be between 0 and 90%.");
      var saved = D.saveCommissionSettings ? D.saveCommissionSettings({ seller: sellerPct, admin: adminPct, resaleDiscount: resalePct }) : null;
      if (!saved) return toast("Could not save commission settings.");
      log("Commission settings updated", "seller " + saved.seller + "%, company " + saved.admin + "%, resale " + saved.resaleDiscount + "%");
      save(); toast("Commission settings saved."); renderPanel(id);
    });
    // banners/faq
    $$("#admin-panel [data-banner]").forEach(function (btn) { btn.addEventListener("click", function () { var bid = Number(btn.getAttribute("data-banner")); state.banners = state.banners.map(function (b) { return Number(b.id) === bid ? Object.assign({}, b, { active: !b.active }) : b; }); save(); renderPanel(id); }); });
    $$("#admin-panel [data-faq]").forEach(function (btn) { btn.addEventListener("click", function () { var fid = btn.getAttribute("data-faq"); state.faqs = state.faqs.map(function (f) { return String(f.id) === String(fid) ? Object.assign({}, f, { active: !f.active }) : f; }); save(); renderPanel(id); }); });
    // password
    var changePasswordBtn = $("#change-admin-password");
    if (changePasswordBtn) changePasswordBtn.addEventListener("click", async function () {
      var cur = $("#admin-current-password");
      var next = $("#admin-new-password");
      var conf = $("#admin-confirm-password");
      if (!cur || !next || !conf) return;
      if (!next.value || next.value.length < 6) return toast("Password must be at least 6 characters.");
      if (next.value !== conf.value) return toast("Passwords do not match.");
      // Pick up a password changed on another company device first.
      if (typeof navigator === "undefined" || navigator.onLine !== false) {
        try { await pullCompanyConfigQuick(2500); } catch (e) {}
      }
      var curHash = await sha256Hex(cur.value);
      if (curHash !== adminGateHash()) return toast("Current password is incorrect.");
      var newHash = await sha256Hex(next.value);
      var changedAt = new Date().toISOString();
      write(PASSWORD_KEY, newHash);
      log("Password changed", "admin");
      save({ password: { hash: newHash, updatedAt: changedAt } });
      toast("Password updated.");
      cur.value = next.value = conf.value = "";
    });

    $$("#admin-panel [data-loan-action]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var loanId = btn.getAttribute("data-loan-id");
        var action = btn.getAttribute("data-loan-action");
        var loans = read("dollarama-preview-loans", []);
        var target = loans.find(function (loan) { return String(loan.id) === String(loanId); });
        if (!target) return;
        var patch = { status: action, updatedAt: new Date().toISOString() };
        if (action === "approved") {
          var approvedAmount = prompt("Approved loan amount (USDT):", String(target.amount || ""));
          if (approvedAmount === null) return;
          var amt = Number(approvedAmount);
          if (!(amt > 0)) return toast("Enter a valid approved amount.");
          var rate = prompt("Interest/fee % (optional):", target.interestRate || "0");
          if (rate === null) return;
          var due = prompt("Due date (YYYY-MM-DD, optional):", target.dueDate || "");
          if (due === null) return;
          var note = prompt("Admin note to seller (optional):", target.adminNote || "");
          if (note === null) return;
          patch.approvedAmount = amt;
          patch.approvedAmountCents = Math.round(amt * 100);
          patch.interestRate = String(rate || "").trim();
          patch.dueDate = String(due || "").trim();
          patch.adminNote = String(note || "").trim();
          // Credit seller balance immediately on approval (user expects funds on approve).
          if (!target.fundedAt) {
            var loanKey = String(target.email || "").toLowerCase();
            if (loanKey) {
              var creditAmt = Math.round(amt * 100); // cents
              var adjustmentsApprove = read(ADJUST_KEY, []);
              adjustmentsApprove.unshift({ id: Date.now(), email: loanKey, amount: creditAmt, reason: "Loan approved/funded (loan #" + target.id + ")", date: new Date().toISOString(), actor: "Company" });
              write(ADJUST_KEY, adjustmentsApprove);
              // keep balances store in sync for compatibility
              var balsApprove = read("dollarama-preview-balances", {});
              balsApprove[loanKey] = Number(balsApprove[loanKey] || 0) + creditAmt;
              write("dollarama-preview-balances", balsApprove);
              patch.fundedAt = new Date().toISOString();
              patch.fundedAmount = amt;
              patch.fundedAmountCents = creditAmt;
              patch.disbursedAt = patch.fundedAt;
              patch.disbursedAmount = amt;
              patch.disbursedAmountCents = creditAmt;
              patch.status = "approved";
            }
          }
        } else if (action === "edit_terms") {
          var rate2 = prompt("Interest/fee % (adjustable):", target.interestRate || "0");
          if (rate2 === null) return;
          var due2 = prompt("Due date (YYYY-MM-DD, optional):", target.dueDate || "");
          if (due2 === null) return;
          var approved2 = prompt("Approved loan amount (USDT):", String(target.approvedAmount || target.amount || ""));
          if (approved2 === null) return;
          var amt2 = Number(approved2);
          if (!(amt2 > 0)) return toast("Enter a valid approved amount.");
          var note2 = prompt("Admin note to seller (optional):", target.adminNote || "");
          if (note2 === null) return;
          patch.interestRate = String(rate2 || "").trim();
          patch.dueDate = String(due2 || "").trim();
          patch.approvedAmount = amt2;
          patch.approvedAmountCents = Math.round(amt2 * 100);
          patch.adminNote = String(note2 || "").trim();
          patch.status = target.status || "pending";
        } else if (action === "rejected") {
          var reason = prompt("Reason for rejection (optional):", target.adminNote || "");
          if (reason === null) return;
          patch.adminNote = String(reason || "").trim();
        } else if (action === "disbursed") {
          var disburseAmount = Number(target.approvedAmount || target.amount || 0);
          var disburseAmountCents = Number(target.approvedAmountCents || 0) || Math.round(disburseAmount * 100);
          if (!(disburseAmount > 0)) return toast("Approved amount is missing.");
          if (target.fundedAt || target.disbursedAt) {
            patch.status = "disbursed";
            patch.disbursedAt = target.disbursedAt || target.fundedAt || new Date().toISOString();
            patch.disbursedAmount = Number(target.disbursedAmount || target.fundedAmount || disburseAmount);
            patch.disbursedAmountCents = Number(target.disbursedAmountCents || target.fundedAmountCents || disburseAmountCents);
          } else {
            if (!confirm("Disburse " + disburseAmount + " USDT to " + (target.sellerName || target.email || "seller") + "? This will credit their available balance.")) return;
            patch.disbursedAt = new Date().toISOString();
            patch.disbursedAmount = disburseAmount;
            patch.disbursedAmountCents = disburseAmountCents;
            patch.fundedAt = patch.disbursedAt;
            patch.fundedAmount = disburseAmount;
            patch.fundedAmountCents = disburseAmountCents;
            // credit seller balance (adjustment is source of truth for earnings)
            var key = String(target.email || "").toLowerCase();
            var adjustments = read(ADJUST_KEY, []);
            adjustments.unshift({ id: Date.now(), email: key, amount: disburseAmountCents, reason: "Loan disbursed (loan #" + target.id + ")", date: new Date().toISOString(), actor: "Company" });
            write(ADJUST_KEY, adjustments);
            var bals = read("dollarama-preview-balances", {});
            bals[key] = Number(bals[key] || 0) + disburseAmountCents;
            write("dollarama-preview-balances", bals);
          }
        } else if (action === "repaid") {
          if (!confirm("Mark this loan as fully repaid?")) return;
          patch.repaidAt = new Date().toISOString();
        }
        loans = loans.map(function (loan) { if (String(loan.id) !== String(loanId)) return loan; return Object.assign({}, loan, patch); });
        write("dollarama-preview-loans", loans);
        toast("Loan " + action + ".");
        renderPanel("loans");
      });
    });

    if (id === "livechat") {
      var showThreadNow = chatMobileShowThread || window.innerWidth > 760;
      var activeConv = activeChatThread ? serviceConversations().byId[activeChatThread] : null;
      if (activeConv && showThreadNow) {
        if (activeConv.kind === "store") {
          var storeReadList = readStoreSellerMessages(activeConv.sellerEmail);
          var storeReadChanged = false;
          var readAtIso = new Date().toISOString();
          storeReadList.forEach(function (message) {
            if (String(message.thread || "legacy") === String(activeConv.thread) && message.role !== "admin" && !message.readByAdmin) {
              message.readByAdmin = true;
              message.updatedAt = readAtIso;
              storeReadChanged = true;
            }
          });
          if (storeReadChanged) {
            writeStoreSellerMessages(activeConv.sellerEmail, storeReadList);
            renderPanel("livechat");
            return;
          }
        } else {
          var chatAllRead = read(LIVE_CHAT_KEY, []);
          var changedRead = false;
          chatAllRead.forEach(function (message) {
            if (message.thread === activeConv.thread && message.role === "customer" && !message.readByAdmin) {
              message.readByAdmin = true;
              changedRead = true;
            }
          });
          if (changedRead) {
            write(LIVE_CHAT_KEY, chatAllRead);
            renderPanel("livechat");
            return;
          }
        }
      }

      var chatBack = $("#admin-chat-back");
      if (chatBack) chatBack.addEventListener("click", function () {
        chatMobileShowThread = false;
        renderPanel("livechat");
      });

      var tombstoneChatIds = function (ids, key) {
        if (!ids || !ids.length) return;
        try {
          if (window.DRM_BACKEND && typeof window.DRM_BACKEND.tombstoneDelete === "function") {
            window.DRM_BACKEND.tombstoneDelete(key || LIVE_CHAT_KEY, ids).catch(function () {});
          }
        } catch (e) {}
      };

      var deleteConversation = function (convId) {
        if (!convId) return;
        if (!confirm("Delete this entire conversation?")) return;
        var conv = serviceConversations().byId[convId];
        if (!conv) { activeChatThread = null; renderPanel("livechat"); return; }
        var deletedIds;
        if (conv.kind === "store") {
          var storeBefore = readStoreSellerMessages(conv.sellerEmail);
          deletedIds = storeBefore.filter(function (message) { return String(message.thread || "legacy") === String(conv.thread); }).map(function (message) { return String(message.id); });
          var storeAfter = storeBefore.filter(function (message) { return String(message.thread || "legacy") !== String(conv.thread); });
          writeStoreSellerMessages(conv.sellerEmail, storeAfter);
          tombstoneChatIds(deletedIds, sellerMessageStorageKey(conv.sellerEmail));
        } else {
          var before = read(LIVE_CHAT_KEY, []);
          deletedIds = before.filter(function (message) { return message.thread === conv.thread; }).map(function (message) { return String(message.id); });
          var all = before.filter(function (message) { return message.thread !== conv.thread; });
          write(LIVE_CHAT_KEY, all);
          tombstoneChatIds(deletedIds);
        }
        if (activeChatThread === convId) { activeChatThread = null; chatMobileShowThread = false; }
        toast("Conversation deleted.");
        renderPanel("livechat");
      };

      var deleteThreadBtn = $("#admin-chat-delete-thread");
      if (deleteThreadBtn) deleteThreadBtn.addEventListener("click", function () {
        deleteConversation(deleteThreadBtn.getAttribute("data-delete-thread"));
      });

      $$("#admin-panel [data-delete-chat-msg]").forEach(function (btn) {
        btn.addEventListener("click", function (event) {
          event.preventDefault();
          event.stopPropagation();
          var idMsg = btn.getAttribute("data-delete-chat-msg");
          if (!idMsg) return;
          if (!confirm("Delete this message?")) return;
          var conv = activeChatThread ? serviceConversations().byId[activeChatThread] : null;
          if (conv && conv.kind === "store") {
            var storeBefore = readStoreSellerMessages(conv.sellerEmail);
            var storeDeleted = storeBefore.filter(function (message) { return String(message.thread || "legacy") === String(conv.thread) && String(message.id) === String(idMsg); }).map(function (message) { return String(message.id); });
            var storeAll = storeBefore.filter(function (message) { return !(String(message.thread || "legacy") === String(conv.thread) && String(message.id) === String(idMsg)); });
            writeStoreSellerMessages(conv.sellerEmail, storeAll);
            tombstoneChatIds(storeDeleted, sellerMessageStorageKey(conv.sellerEmail));
          } else {
            var before = read(LIVE_CHAT_KEY, []);
            var deletedIds = before.filter(function (message) { return String(message.id) === String(idMsg); }).map(function (message) { return String(message.id); });
            var all = before.filter(function (message) { return String(message.id) !== String(idMsg); });
            write(LIVE_CHAT_KEY, all);
            tombstoneChatIds(deletedIds);
          }
          toast("Message deleted.");
          renderPanel("livechat");
        });
      });

      $$("#admin-panel [data-thread-menu]").forEach(function (btn) {
        btn.addEventListener("click", function (event) {
          event.preventDefault();
          event.stopPropagation();
          var thread = btn.getAttribute("data-thread-menu");
          var panelMenu = btn.closest("[data-chat-thread]");
          panelMenu = panelMenu ? panelMenu.querySelector('[data-thread-menu-panel="' + thread + '"]') : null;
          if (!panelMenu) return;
          var wasHidden = panelMenu.hidden;
          $$("#admin-panel [data-thread-menu-panel]").forEach(function (p) { p.hidden = true; });
          panelMenu.hidden = wasHidden ? false : true;
        });
      });

      $$("#admin-panel [data-delete-thread-list]").forEach(function (btn) {
        btn.addEventListener("click", function (event) {
          event.preventDefault();
          event.stopPropagation();
          deleteConversation(btn.getAttribute("data-delete-thread-list"));
        });
      });

      $$("#admin-panel [data-chat-thread]").forEach(function (button) {
        function openThread(event) {
          if (event && event.target && (event.target.closest('[data-thread-menu]') || event.target.closest('[data-thread-menu-panel]'))) return;
          activeChatThread = button.getAttribute("data-chat-thread");
          chatMobileShowThread = true;
          renderPanel("livechat");
        }
        button.addEventListener("click", openThread);
        button.addEventListener("keydown", function (event) {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          openThread(event);
        });
      });

      var chatRefresh = $("#chat-refresh");
      if (chatRefresh) chatRefresh.addEventListener("click", function () { renderPanel("livechat"); });

      var adminChatForm = $("#admin-chat-form");
      var adminChatInput = $("#admin-chat-input");
      var adminChatAttachment = $("#admin-chat-attachment");
      var adminChatAttachmentName = $("#admin-chat-attachment-name");

      function readAdminChatAttachment(input) {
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

      if (adminChatAttachment && adminChatAttachmentName) {
        adminChatAttachment.addEventListener("change", function () {
          var file = adminChatAttachment.files && adminChatAttachment.files[0];
          if (file) { adminChatAttachmentName.textContent = "Attachment: " + file.name; adminChatAttachmentName.style.display = "block"; }
          else { adminChatAttachmentName.textContent = ""; adminChatAttachmentName.style.display = "none"; }
        });
      }

      var adminSendSellerFormBtn = $("#admin-chat-send-seller-form");
      if (adminSendSellerFormBtn) adminSendSellerFormBtn.addEventListener("click", function () {
        var formConv = activeChatThread ? serviceConversations().byId[activeChatThread] : null;
        if (!formConv || formConv.kind !== "live") return toast("Select a live chat conversation first.");
        if (adminSendSellerFormBtn.disabled) return;
        adminSendSellerFormBtn.disabled = true;
        var oldLabel = adminSendSellerFormBtn.textContent;
        adminSendSellerFormBtn.textContent = "Sending…";
        setTimeout(function () {
          try {
            var all = read(LIVE_CHAT_KEY, []);
            var first = all.find(function (message) { return message.thread === formConv.thread; });
            all.push({
              id: Date.now(), thread: formConv.thread, name: first ? first.name : "Customer",
              email: first ? first.email : "", role: "admin",
              body: "Seller application form",
              type: "seller_application_form",
              attachment: "", attachmentName: "",
              date: new Date().toISOString(), readByCustomer: false, readByAdmin: true
            });
            if (write(LIVE_CHAT_KEY, all) === false) throw new Error("storage");
            toast("Seller application form sent.");
            renderPanel("livechat");
          } catch (err) {
            adminSendSellerFormBtn.disabled = false;
            adminSendSellerFormBtn.textContent = oldLabel || "Form";
            toast("Could not send the form. Please try again.");
          }
        }, 30);
      });

      if (adminChatInput) adminChatInput.addEventListener("keydown", function (event) {
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          if (adminChatForm) adminChatForm.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
        }
      });

      if (adminChatForm) adminChatForm.addEventListener("submit", function (event) {
        event.preventDefault();
        var submitBtn = adminChatForm.querySelector('button[type="submit"]');
        if (submitBtn && submitBtn.disabled) return;
        var input = $("#admin-chat-input");
        var body = input.value.trim();
        var hasAttachment = adminChatAttachment && adminChatAttachment.files && adminChatAttachment.files.length;
        if (!body && !hasAttachment) return;

        if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = "Sending…"; }
        var send = function (attachment) {
          try {
            var conv = activeChatThread ? serviceConversations().byId[activeChatThread] : null;
            if (!conv) throw new Error("Conversation no longer exists");
            if (conv.kind === "store") {
              var storeList = readStoreSellerMessages(conv.sellerEmail).slice();
              var sample = storeList.find(function (m) { return m && m.role !== "seller" && m.role !== "admin"; }) || storeList[0] || {};
              storeList.push({
                id: "m-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7),
                thread: conv.thread,
                sellerSlug: sample.sellerSlug || "",
                seller: sample.seller || conv.sellerName || "",
                sellerEmail: conv.sellerEmail,
                customerName: conv.customerName || conv.name || "Customer",
                customerEmail: conv.customerEmail || "",
                role: "admin", from: "Support", body: body,
                image: attachment ? attachment.src : "",
                date: new Date().toISOString(), readBySeller: false, readByAdmin: true
              });
              if (!writeStoreSellerMessages(conv.sellerEmail, storeList)) throw new Error("storage");
            } else {
              var all = read(LIVE_CHAT_KEY, []);
              var first = all.find(function (message) { return message.thread === conv.thread; });
              all.push({
                id: Date.now(), thread: conv.thread, name: first ? first.name : "Customer",
                email: first ? first.email : "", role: "admin", body: body,
                attachment: attachment ? attachment.src : "", attachmentName: attachment ? attachment.name : "",
                date: new Date().toISOString(), readByCustomer: false, readByAdmin: true
              });
              if (write(LIVE_CHAT_KEY, all) === false) throw new Error("storage");
            }
            toast("Reply sent.");
            renderPanel("livechat");
          } catch (err) {
            if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = "Send"; }
            toast("Could not send the message. Please try again.");
          }
        };
        if (hasAttachment) {
          readAdminChatAttachment(adminChatAttachment).then(function (attachment) {
            setTimeout(function () { send(attachment); }, 0);
          }).catch(function () {
            setTimeout(function () { send(null); }, 0);
          });
        } else {
          setTimeout(function () { send(null); }, 0);
        }
      });
    }
  }

  function renderPanel(id) {
    var mount = $("#admin-panel");
    if (!mount) return;
    try {
      mount.innerHTML = panel(id);
    } catch (err) {
      console.error("Admin panel render error:", err);
      mount.innerHTML = '<div class="panel"><div class="empty-mini">This section could not load. Please refresh.</div></div>';
    }
    try { wireAdminPanel(id); } catch (err) { console.error("Admin panel wire error:", err); }
    if (id === "livechat" && window.DRM_BACKEND && typeof window.DRM_BACKEND.pullKeys === "function") {
      var chatPullKeys = [LIVE_CHAT_KEY];
      sellerMessageScopes().forEach(function (sellerEmail) { chatPullKeys.push(sellerMessageStorageKey(sellerEmail)); });
      window.DRM_BACKEND.pullKeys(chatPullKeys).catch(function () {});
    }
    // sync bottom nav active/counts
    var chatUnread = serviceUnreadCount();
    var pendingDeposits = read("dollarama-preview-deposit-requests", []).filter(function (request) { return request.status === "pending"; }).length;
    var pendingApps = state.applications.filter(function (a) { return a.status === "pending"; }).length;
    $$(".admin-bottom-nav-item[data-admin-bottom]").forEach(function (a) {
      var key = a.getAttribute("data-admin-bottom");
      a.classList.toggle("active", key === id);
      var count = key === "livechat" ? chatUnread : key === "deposits" ? pendingDeposits : key === "sellers" ? pendingApps : 0;
      var badgeEl = a.querySelector(".admin-bottom-nav-badge");
      if (count) {
        if (!badgeEl) { badgeEl = document.createElement("span"); badgeEl.className = "admin-bottom-nav-badge"; a.querySelector(".admin-bottom-nav-icon").appendChild(badgeEl); }
        badgeEl.textContent = String(count);
      } else if (badgeEl) {
        badgeEl.remove();
      }
    });
    $$("[data-admin-panel]").forEach(function (link) {
      if (link.getAttribute("data-admin-panel") === id) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    try { refreshAdminBadges(); } catch (err) {}
  }

  function adminBottomNav(active) {
    var counts = adminCounts();
    var items = [
      ["overview", "Dashboard", "home"],
      ["orders", "Orders", "package"],
      ["sellers", "Sellers", "store"],
      ["payouts", "Payouts", "wallet"],
      ["deposits", "Deposits", "wallet"],
      ["livechat", "Service", "message"]
    ];
    return '<nav class="admin-bottom-nav" aria-label="Admin quick navigation">' + items.map(function (item) {
      var count = counts[item[0]] || 0;
      return '<a class="admin-bottom-nav-item' + (item[0] === active ? ' active' : '') + '" href="#' + item[0] + '" data-admin-bottom="' + item[0] + '">' +
        '<span class="admin-bottom-nav-icon">' + icon(item[2], 16) + (count ? '<span class="admin-bottom-nav-badge">' + count + '</span>' : '') + '</span>' +
        '<span class="admin-bottom-nav-label">' + esc(item[1]) + '</span>' +
      '</a>';
    }).join("") + '</nav>';
  }

  function renderAdminPage() {
    var mount = $("#admin-content");
    if (!mount) return;
    // Pick up the shared company config that was pulled while the gate screen
    // was showing (or while this page was loading).
    hydrateState();
    var id = (location.hash || "#overview").slice(1);
    if (!TITLES[id]) id = "overview";
    mount.innerHTML =
      '<div class="dash-layout">' + sidebar(id) +
        '<div class="dash-main"><div class="dash-head"><div><p class="eyebrow">Control room</p><h1 class="display">' + esc(TITLES[id]) + '</h1><p>Moderation, finance, content and support in one place.</p></div>' +
          '<div class="pill-row"><a class="btn btn-outline btn-sm" href="index.html">' + icon("external", 13) + ' View storefront</a><a class="btn btn-dark btn-sm" href="support.html">' + icon("help", 13) + " Support queue</a></div></div>" +
        '<div id="admin-panel"></div></div></div>' + adminBottomNav(id);
    renderPanel(id);
    if (D.initDashMenus) D.initDashMenus();
    $$(".admin-bottom-nav-item[data-admin-bottom]").forEach(function (a) {
      a.addEventListener("click", function (event) {
        event.preventDefault();
        var next = a.getAttribute("data-admin-bottom");
        if (!next || !TITLES[next]) return;
        location.hash = "#" + next;
        var heading = $(".dash-head h1");
        if (heading) heading.textContent = TITLES[next];
        renderPanel(next);
      });
    });
    var liveAdminRefresh = function () {
      // Never interrupt someone typing into a panel form field.
      var active = document.activeElement;
      var mount = $("#admin-panel");
      var restoreFocusId = "", restoreSelStart = null, restoreSelEnd = null, restoreValue = null;
      var skipPanelRender = false;
      if (mount && active && mount.contains(active)) {
        var tag = (active.tagName || "").toLowerCase();
        if (tag === "input" || tag === "textarea" || tag === "select") {
          var activeValue = String(active.value === undefined ? "" : active.value);
          var isChatReply = active.id === "admin-chat-input";
          if (activeValue !== "" && !isChatReply) {
            // Don't disrupt typing, but still keep request/message badges live.
            skipPanelRender = true;
          } else if (active.id) {
            // Empty field or chat reply: re-render but keep caret/value.
            restoreFocusId = active.id;
            restoreValue = activeValue;
            try { restoreSelStart = active.selectionStart; restoreSelEnd = active.selectionEnd; } catch (e) {}
          }
        }
      }
      hydrateState();
      var id = (location.hash || "#overview").slice(1); if (!TITLES[id]) id = "overview";
      if (!skipPanelRender) renderPanel(id);
      refreshAdminBadges();
      if (restoreFocusId && !skipPanelRender) {
        var again = document.getElementById(restoreFocusId);
        if (again && again.closest && again.closest("#admin-panel")) {
          try {
            if (restoreValue !== null && typeof again.value === "string" && again.value !== restoreValue) again.value = restoreValue;
            again.focus();
            if (restoreSelStart !== null && typeof again.setSelectionRange === "function") again.setSelectionRange(restoreSelStart, restoreSelEnd);
          } catch (e) {}
        }
      }
    };
    // Coalesce bursts of sync/storage notifications into one instant refresh.
    var adminRefreshTimer = null;
    var queueAdminRefresh = function () {
      if (adminRefreshTimer) return;
      adminRefreshTimer = setTimeout(function () { adminRefreshTimer = null; liveAdminRefresh(); }, 30);
    };
    window.addEventListener("storage", function (event) {
      if (!event || !event.key) return;
      if (String(event.key).indexOf("dollarama-preview-") !== 0) return;
      queueAdminRefresh();
    });
    // Backend events are only fired for changes pulled from Supabase (other
    // devices), so refreshing here never fights the admin's own clicks.
    window.addEventListener("drm:sync", function () { queueAdminRefresh(); });
    window.addEventListener("drm:sync-ready", function () { liveAdminRefresh(); });
    // Keep request/message badges live even if a sync event is missed, and
    // re-render whenever hydration picked up new data (e.g. a newly registered
    // customer appearing in Users & customers).
    setInterval(function () {
      if (!$("#admin-panel")) return;
      var changed = hydrateState();
      refreshAdminBadges();
      if (changed) queueAdminRefresh();
    }, 5000);
    document.addEventListener("visibilitychange", function () {
      if (document.hidden || !$("#admin-panel")) return;
      var changed = hydrateState();
      refreshAdminBadges();
      if (changed) queueAdminRefresh();
    });
    window.addEventListener("hashchange", function () {
      var next = (location.hash || "#overview").slice(1);
      if (!TITLES[next]) next = "overview";
      var heading = $(".dash-head h1");
      if (heading) heading.textContent = TITLES[next];
      $$(".admin-bottom-nav-item[data-admin-bottom]").forEach(function (a) {
        a.classList.toggle("active", a.getAttribute("data-admin-bottom") === next);
      });
      $$("#admin-content [data-admin-panel]").forEach(function (a) {
        if (a.getAttribute("data-admin-panel") === next) a.setAttribute("aria-current", "page");
        else a.removeAttribute("aria-current");
      });
      renderPanel(next);
      refreshAdminBadges();
    });
  }

  function sha256HexFallback(ascii) {
    function rightRotate(n, x) { return (x >>> n) | (x << (32 - n)); }
    var mathPow = Math.pow, maxWord = mathPow(2, 32), result = "";
    var words = [], asciiBitLength = ascii.length * 8;
    var hash = [1779033703, -1150833019, 1013904242, -1521486534, 1359893119, -1694144372, 528734635, 1541459225];
    var k = []; var primeCounter = 0; var isComposite = {};
    for (var candidate = 2; primeCounter < 64; candidate++) {
      if (!isComposite[candidate]) {
        for (var i = 0; i < 313; i += candidate) isComposite[i] = candidate;
        hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
        k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
      }
    }
    ascii += "\x80";
    while (ascii.length % 64 - 56) ascii += "\x00";
    for (var j = 0; j < ascii.length; j++) {
      var ch = ascii.charCodeAt(j); if (ch >> 8) return ""; words[j >> 2] |= ch << ((3 - j) % 4) * 8;
    }
    words[words.length] = ((asciiBitLength / maxWord) | 0);
    words[words.length] = (asciiBitLength);
    for (var j2 = 0; j2 < words.length;) {
      var w = words.slice(j2, j2 += 16); var oldHash = hash.slice(0); hash = hash.slice(0, 8);
      for (var i2 = 0; i2 < 64; i2++) {
        var w15 = w[i2 - 15], w2 = w[i2 - 2]; var a = hash[0], e = hash[4];
        var temp1 = hash[7] + (rightRotate(6, e) ^ rightRotate(11, e) ^ rightRotate(25, e)) + ((e & hash[5]) ^ ((~e) & hash[6])) + k[i2] + (w[i2] = (i2 < 16) ? w[i2] : (w[i2 - 16] + (rightRotate(7, w15) ^ rightRotate(18, w15) ^ (w15 >>> 3)) + w[i2 - 7] + (rightRotate(17, w2) ^ rightRotate(19, w2) ^ (w2 >>> 10))) | 0);
        var temp2 = (rightRotate(2, a) ^ rightRotate(13, a) ^ rightRotate(22, a)) + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
        hash = [(temp1 + temp2) | 0].concat(hash); hash[4] = (hash[4] + temp1) | 0;
      }
      for (var i3 = 0; i3 < 8; i3++) hash[i3] = (hash[i3] + oldHash[i3]) | 0;
    }
    for (var i4 = 0; i4 < 8; i4++) {
      for (var j3 = 3; j3 + 1; j3--) { var b = (hash[i4] >> (j3 * 8)) & 255; result += ((b < 16) ? "0" : "") + b.toString(16); }
    }
    return result;
  }
  async function sha256Hex(text) {
    try {
      if (window.crypto && window.crypto.subtle && window.TextEncoder) {
        var data = new TextEncoder().encode(text);
        var digest = await window.crypto.subtle.digest("SHA-256", data);
        return Array.from(new Uint8Array(digest)).map(function (byte) { return byte.toString(16).padStart(2, "0"); }).join("");
      }
    } catch (e) { /* fall back */ }
    try { return sha256HexFallback(String(text)); } catch (e2) { return ""; }
  }

  function renderGate() {
    var mount = $("#admin-content");
    if (!mount) return;
    var session = D.currentUser();
    var role = D.currentRole();
    mount.innerHTML =
      '<div class="auth-shell" style="max-width:64rem;margin:1.2rem auto">' +
        '<section class="auth-card">' +
          '<span class="admin-gate-icon">' + icon("lock", 22) + "</span>" +
          '<p class="eyebrow" style="margin-top:.6rem">Restricted area</p>' +
          '<h1 class="display">Company access</h1>' +
          '<p>' + (session
            ? "Signed in as <strong>" + esc(session.name) + "</strong> (" + esc(session.email) + ") · role: " + esc(role) + ". This account does not have company access."
            : "You are not signed in with a company account.") + "</p>" +
          "<p>Enter the company password to continue, or sign in with a company account.</p>" +
          '<form class="auth-form" id="admin-gate-form">' +
            '<div class="field"><label class="label" for="admin-gate-password">Company password</label>' +
              '<input class="input" id="admin-gate-password" type="password" autocomplete="current-password" required></div>' +
            '<p class="small" id="admin-gate-error" style="color:var(--red)" hidden></p>' +
            '<button class="btn btn-dark btn-block" type="submit">Unlock company dashboard</button>' +
          "</form>" +
          '<p class="small muted" style="margin-top:.7rem"><a class="link-inline" href="login.html">Sign in</a> · <a class="link-inline" href="index.html">Back to the marketplace</a></p>' +
        "</section>" +
        '<aside class="auth-side"><p class="eyebrow">Owner note</p><h2 class="display">One gate, two ways in.</h2>' +
          "<ul><li>An account with company access bypasses this screen</li><li>Anyone else needs the company password</li><li>Company accounts can change the password in Settings → Change company password</li><li>Use “Keep only my account” after unlocking to remove test accounts from this browser</li><li>This is a client-side gate on a static site, so it deters casual access but is not server-grade security</li></ul>" +
        "</aside>" +
      "</div>";

    var form = $("#admin-gate-form");
    if (form) form.addEventListener("submit", async function (event) {
      event.preventDefault();
      var field = $("#admin-gate-password");
      var error = $("#admin-gate-error");
      var hash = await sha256Hex(field.value);
      if (!hash) {
        error.hidden = false;
        error.textContent = "This browser can't check the password here. Open the site over HTTPS or localhost.";
        return;
      }
      // The company password is shared through Supabase, so fetch the latest
      // config before checking (e.g. on a brand-new device or after another
      // admin changed the password). Falls back to the cached hash offline.
      if (typeof navigator === "undefined" || navigator.onLine !== false) {
        try { await pullCompanyConfigQuick(2500); } catch (e) {}
      }
      if (hash === adminGateHash()) {
        try { sessionStorage.setItem(GATE_KEY, "granted"); } catch (storageError) { /* private mode */ }
        renderAdminPage();
        try { if (window.DRM_BACKEND && window.DRM_BACKEND.pullAll) window.DRM_BACKEND.pullAll().catch(function () {}); } catch (pullError) {}
      } else {
        error.hidden = false;
        error.textContent = "That password is not correct.";
        field.value = "";
        field.focus();
      }
    });
  }

  function init() {
    if (document.body.dataset.page === "admin") {
      wireAdminNotifications();
      var granted = false;
      try { granted = sessionStorage.getItem(GATE_KEY) === "granted"; } catch (storageError) { granted = false; }
      if (D.currentRole() === "admin" || granted) renderAdminPage();
      else renderGate();
      try { refreshAdminNotifications(); } catch (e) {}
    }
    D.reveal();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
