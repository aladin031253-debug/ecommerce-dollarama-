/* DOLLARAMA static preview: customer account, notifications and messages. */
(function () {
  "use strict";

  var D = window.DRM;
  if (!D) return;

  var $ = D.$, $$ = D.$$;
  var PRODUCTS = D.PRODUCTS;
  var money = D.money;
  var esc = D.escapeHtml;
  var icon = D.icon;
  var toast = D.toast;
  var read = D.read;
  var write = D.write;

  var ORDERS_KEY = "dollarama-preview-orders";
  var PROFILE_KEY = "dollarama-preview-profile";
  var ADDRESS_KEY = "dollarama-preview-addresses";
  var CARDS_KEY = "dollarama-preview-cards";
  var TICKETS_KEY = "dollarama-preview-tickets";
  var RETURNS_KEY = "dollarama-preview-returns";
  var PRIVACY_KEY = "dollarama-preview-privacy";
  var SETTINGS_KEY = "dollarama-preview-settings";
  var ORDER_STATUS_KEY = "dollarama-preview-order-status";
  var GLOBAL_STATUS_KEY = "dollarama-preview-order-status-global";
  var LOCAL_MESSAGES_KEY = "dollarama-preview-messages";

  var ORDER_FLOW = ["placed", "payment_confirmed", "processing", "packed", "shipped", "out_for_delivery", "delivered"];
  var STATUS_LABEL = {
    placed: "Order placed", payment_confirmed: "Payment confirmed", processing: "Processing", packed: "Packed",
    shipped: "Shipped", out_for_delivery: "Out for delivery", delivered: "Delivered", cancelled: "Cancelled",
    return_requested: "Return requested", refunded: "Refunded"
  };

  function productById(id) { return PRODUCTS.find(function (product) { return product.id === Number(id); }); }
  function localOrders() { return read(ORDERS_KEY, []); }
  function isDemoAccount() {
    var user = D.currentUser();
    var email = user && user.email ? String(user.email).toLowerCase() : "";
    return ["customer@dollarama.com", "seller@dollarama.com", "admin@dollarama.com"].indexOf(email) !== -1;
  }
  function allOrders() {
    var local = localOrders();
    return isDemoAccount() ? local.concat(window.DEMO_ORDERS || []) : local;
  }
  function statusOverrides() { return read(ORDER_STATUS_KEY, {}); }
  function globalStatusOverrides() { return read(GLOBAL_STATUS_KEY, {}); }
  function orderStatus(order) {
    var global = globalStatusOverrides()[order.number];
    if (global) return global;
    return statusOverrides()[order.number] || order.status;
  }
  function orderTotal(order) {
    if (typeof order.total === "number") return order.total;
    return (order.items || []).reduce(function (sum, item) {
      var product = productById(item.productId);
      return sum + (product ? product.price * item.qty : 0);
    }, 0);
  }
  function orderItemCount(order) {
    return (order.items || []).reduce(function (sum, item) { return sum + item.qty; }, 0);
  }
  function orderProgress(order) {
    var done = (order.timeline || []).map(function (event) { return event.status; });
    var overrides = statusOverrides();
    if (overrides[order.number]) done.push(overrides[order.number]);
    var global = globalStatusOverrides();
    if (global[order.number]) done.push(global[order.number]);
    var step = 0;
    ORDER_FLOW.forEach(function (status, index) { if (done.indexOf(status) !== -1) step = index; });
    return step;
  }
  function formatDate(value) {
    if (!value) return "—";
    var date = new Date(String(value).replace(" ", "T"));
    return isNaN(date.getTime()) ? String(value) : date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  }
  function isValidEmail(value) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value).trim()); }
  function luhn(number) {
    var digits = String(number).replace(/\D/g, "");
    if (digits.length < 12 || digits.length > 19) return false;
    var sum = 0, double = false;
    for (var i = digits.length - 1; i >= 0; i--) {
      var digit = Number(digits[i]);
      if (double) { digit *= 2; if (digit > 9) digit -= 9; }
      sum += digit;
      double = !double;
    }
    return sum % 10 === 0;
  }
  function cardBrand(number) {
    var digits = String(number).replace(/\D/g, "");
    if (/^4/.test(digits)) return "Visa";
    if (/^(5[1-5]|2[2-7])/.test(digits)) return "Mastercard";
    if (/^3[47]/.test(digits)) return "Amex";
    if (/^6(?:011|5)/.test(digits)) return "Discover";
    return "Card";
  }
  function profile() {    var user = D.currentUser();
    var sample = D.isNewAccount()
      ? { name: user ? user.name : "", email: user ? user.email : "", phone: "", dob: "", gender: "", line1: "", city: "", state: "", postal: "", country: "" }
      : { name: user ? user.name : "Jordan Blake", email: user ? user.email : "customer@dollarama.com", phone: "(302) 555-0148", dob: "1994-06-12", gender: "", line1: "48 Willow Creek Road", city: "Dover", state: "DE", postal: "19901", country: "United States" };
    return read(PROFILE_KEY, sample);
  }
  function addresses() {
    if (D.isNewAccount()) return read(ADDRESS_KEY, []);
    return read(ADDRESS_KEY, [
      { id: 1, label: "Home", name: "Jordan Blake", line1: "48 Willow Creek Road", line2: "", city: "Dover", state: "DE", postal: "19901", country: "United States", phone: "(302) 555-0148", isDefault: true },
      { id: 2, label: "Work", name: "Jordan Blake", line1: "210 Market Lane", line2: "Suite 400", city: "Dover", state: "DE", postal: "19901", country: "United States", phone: "(302) 555-0148", isDefault: false }
    ]);
  }
  function savedCards() {
    if (D.isNewAccount()) return read(CARDS_KEY, []);
    return read(CARDS_KEY, [
      { id: 1, brand: "Visa", last4: "4242", expiry: "12/30", isDefault: true },
      { id: 2, brand: "Mastercard", last4: "4444", expiry: "08/29", isDefault: false }
    ]);
  }
  function seededReturns() {
    return D.isNewAccount() ? [] : [
      { id: 1, order: "DRM-2026-1005", product: "CloudSoft Queen Duvet", reason: "Wrong size", status: "requested", date: "2026-10-28" }
    ];
  }
  function returnsList() { return read(RETURNS_KEY, seededReturns()); }
  function notice(text, tone) {
    return '<div class="notice' + (tone ? " " + tone : "") + '">' + icon(tone === "warn" ? "alert" : tone === "ok" ? "check-circle" : "info", 14) + "<span>" + text + "</span></div>";
  }
  function statusBadge(status) {
    var tone = ["delivered"].indexOf(status) !== -1 ? "badge-green"
      : ["cancelled", "refunded"].indexOf(status) !== -1 ? "badge-yellow"
      : status === "return_requested" ? "badge-yellow" : "badge-yellow";
    return '<span class="badge ' + tone + '">' + esc(STATUS_LABEL[status] || status) + "</span>";
  }

  /* ══════════════════════════════════════════════════
     Account dashboard
     ══════════════════════════════════════════════════ */
  var ACCOUNT_GROUPS = [
    { title: "Shopping", items: [
      ["overview", "Account overview", "home"], ["orders", "My orders", "package"],
      ["tracking", "Order tracking", "truck"], ["history", "Order history", "clock"],
      ["pending", "Pending orders", "clock"], ["completed", "Completed orders", "check-circle"],
      ["cancelled", "Cancelled orders", "ban"], ["returns", "Returns & refunds", "refresh"],
      ["wishlist", "My wishlist", "heart"]
    ]},
    { title: "Saved details", items: [
      ["addresses", "Saved addresses", "map-pin"], ["payments", "Payment methods", "card"],
      ["coupons", "Coupons & rewards", "gift"], ["recently-viewed", "Recently viewed", "eye"],
      ["notifications", "Notifications", "bell"]
    ]},
    { title: "Help", items: [
      ["support", "Support tickets", "help"], ["reviews", "My reviews", "star"]
    ]},
    { title: "Account", items: [
      ["profile", "Personal information", "user"], ["privacy", "Privacy settings", "shield"],
      ["security", "Change password", "lock"], ["settings", "Account settings", "settings"],
      ["delete", "Delete account", "trash"]
    ]}
  ];
  var PANEL_TITLES = {};
  ACCOUNT_GROUPS.forEach(function (group) { group.items.forEach(function (item) { PANEL_TITLES[item[0]] = item[1]; }); });

  function accountSidebar(active) {
    var data = profile();
    var initials = String(data.name).split(/\s+/).map(function (part) { return part[0]; }).slice(0, 2).join("").toUpperCase();
    return '<aside class="dash-side" aria-label="Account">' +
      '<div class="dash-side-user"><span class="avatar">' + esc(initials) + '</span><div><p>' + esc(data.name) + '</p><span>' + esc(data.email) + "</span></div></div>" +
      ACCOUNT_GROUPS.map(function (group) {
        return '<div class="dash-side-group"><p>' + group.title + "</p>" + group.items.map(function (item) {
          return '<a href="#' + item[0] + '" data-account-panel="' + item[0] + '"' + (item[0] === active ? ' aria-current="page"' : "") + ">" + icon(item[2], 14) + " " + item[1] + "</a>";
        }).join("") + "</div>";
      }).join("") + "</aside>";
  }

  function myTickets() {
    var email = String(profile().email).toLowerCase();
    return read(TICKETS_KEY, []).filter(function (ticket) {
      return String(ticket.email || "").toLowerCase() === email;
    });
  }
  function ordersTable(orders) {
    if (!orders.length) return '<div class="empty-mini">No orders here yet. <a class="link-inline" href="shop.html">Start shopping</a>.</div>';
    return '<div class="table-wrap"><table class="data-table"><thead><tr><th>Order</th><th>Date</th><th>Items</th><th>Total</th><th>Status</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>' +
      orders.map(function (order) {
        return "<tr><td><span class=\"cell-main\">" + esc(order.number) + '</span><span class="cell-sub">' + esc(order.paymentMethod || "card") + "</span></td>" +
          "<td>" + formatDate(order.date) + "</td><td>" + orderItemCount(order) + "</td><td>" + money(orderTotal(order)) + "</td>" +
          "<td>" + statusBadge(orderStatus(order)) + "</td>" +
          '<td><a class="btn btn-ghost btn-sm" href="track.html?order=' + encodeURIComponent(order.number) + '">Track</a></td></tr>';
      }).join("") + "</tbody></table></div>";
  }

  function accountPanel(id) {
    var orders = allOrders();
    var active = orders.filter(function (order) { return ["delivered", "cancelled", "refunded"].indexOf(orderStatus(order)) === -1; });

    if (id === "overview") {
      var tickets = myTickets();
      var creditEmail = String(profile().email).toLowerCase();
      var storeCredit = read("dollarama-preview-balance-adjustments", []).filter(function (item) {
        return String(item.email).toLowerCase() === creditEmail;
      }).reduce(function (sum, item) { return sum + Number(item.amount || 0); }, 0);
      return '<div class="stat-grid">' +
          [["Orders", orders.length, "package"], ["Wishlist", D.PRODUCTS.filter(function (p) { return D.wishlistHas(p.id); }).length, "heart"], ["Store credit", D.money(storeCredit), "wallet"], ["Open tickets", tickets.filter(function (t) { return t.status === "open"; }).length, "help"], ["Coupons", D.COUPONS.length, "gift"]].map(function (stat) {
            return '<div class="stat-card"><span class="stat-icon">' + icon(stat[2], 15) + '</span><p class="stat-value">' + stat[1] + '</p><p class="stat-label">' + stat[0] + "</p></div>";
          }).join("") + "</div>" +
        '<div class="panel" style="margin-top:.7rem"><div class="panel-head"><h2>Recent orders</h2><a class="link-arrow" href="#orders">View all ' + icon("arrow", 12) + "</a></div>" + ordersTable(orders.slice(0, 3)) + "</div>" +
        (active.length ? '<div class="panel"><div class="panel-head"><h2>On the way</h2><a class="link-arrow" href="#tracking">Tracking</a></div>' + active.slice(0, 2).map(function (order) {
          return '<div style="margin-bottom:.7rem"><p class="small" style="display:flex;justify-content:space-between;gap:.5rem"><span><strong>' + esc(order.number) + "</strong> · " + money(orderTotal(order)) + "</span><span>" + esc(STATUS_LABEL[orderStatus(order)] || orderStatus(order)) + '</span></p><div class="progress-mini" style="margin-top:.3rem"><span style="width:' + Math.round(((orderProgress(order) + 1) / ORDER_FLOW.length) * 100) + '%"></span></div></div>';
        }).join("") + "</div>" : "") +
        '<div class="mini-grid" style="margin-top:.7rem">' +
          [["Orders", "#orders", "package"], ["Wishlist", "#wishlist", "heart"], ["Addresses", "#addresses", "map-pin"], ["Support", "#support", "help"]].map(function (link) {
            return '<a class="mini-card" href="' + link[1] + '"><h3>' + icon(link[2], 14) + " " + link[0] + "</h3><p>Manage your " + link[0].toLowerCase() + ".</p></a>";
          }).join("") + "</div>";
    }

    if (["orders", "history", "pending", "completed", "cancelled"].indexOf(id) !== -1) {
      var filtered = orders;
      if (id === "pending") filtered = orders.filter(function (order) { return ["placed", "payment_confirmed", "processing", "packed"].indexOf(orderStatus(order)) !== -1; });
      if (id === "completed") filtered = orders.filter(function (order) { return orderStatus(order) === "delivered"; });
      if (id === "cancelled") filtered = orders.filter(function (order) { return ["cancelled", "refunded"].indexOf(orderStatus(order)) !== -1; });
      return '<div class="panel"><div class="panel-head"><h2>' + PANEL_TITLES[id] + '</h2><p>' + filtered.length + " order" + (filtered.length === 1 ? "" : "s") + '</p></div>' + ordersTable(filtered) +
        '<p class="small muted" style="margin-top:.6rem">Orders placed in this preview are stored in your browser. <a class="link-inline" href="track.html">Track any order</a>.</p></div>';
    }

    if (id === "tracking") {
      return '<div class="panel"><div class="panel-head"><h2>Active shipments</h2><a class="btn btn-outline btn-sm" href="track.html">Track an order</a></div>' +
        (active.length ? active.map(function (order) {
          return '<div class="mini-card" style="margin-bottom:.5rem"><p style="display:flex;justify-content:space-between;gap:.5rem;font-size:.74rem;font-weight:700"><span>' + esc(order.number) + '</span><span class="badge badge-yellow">' + esc(STATUS_LABEL[orderStatus(order)] || orderStatus(order)) + "</span></p>" +
            '<div class="progress-mini" style="margin:.4rem 0"><span style="width:' + Math.round(((orderProgress(order) + 1) / ORDER_FLOW.length) * 100) + '%"></span></div>' +
            '<a class="link-inline" href="track.html?order=' + encodeURIComponent(order.number) + '">View tracking</a></div>';
        }).join("") : '<div class="empty-mini">Nothing in transit right now.</div>') + "</div>";
    }

    if (id === "wishlist") {
      var saved = PRODUCTS.filter(function (product) { return D.wishlistHas(product.id); });
      return '<div class="panel"><div class="panel-head"><h2>Saved for later</h2><p>' + saved.length + " item" + (saved.length === 1 ? "" : "s") + '</p></div>' +
        (saved.length ? '<div class="product-grid" style="margin-top:.5rem">' + saved.map(D.productCard).join("") + "</div>" +
          '<button type="button" class="btn btn-outline btn-sm" id="move-wishlist" style="margin-top:.7rem">Move all to cart</button>'
          : '<div class="empty-mini">Your wishlist is empty. Tap the heart on any product.</div>') + "</div>";
    }

    if (id === "addresses") {
      var list = addresses();
      return '<div class="panel"><div class="panel-head"><h2>Saved addresses</h2><button type="button" class="btn btn-dark btn-sm" id="add-address">' + icon("plus", 13) + " Add address</button></div>" +
        '<div class="mini-grid">' + list.map(function (address) {
          return '<div class="address-card' + (address.isDefault ? " default" : "") + '"><p style="font-weight:800">' + esc(address.label) + (address.isDefault ? ' <span class="badge badge-yellow">Default</span>' : "") + "</p>" +
            "<p>" + esc(address.name) + "<br>" + esc(address.line1) + (address.line2 ? ", " + esc(address.line2) : "") + "<br>" + esc(address.city) + ", " + esc(address.state) + " " + esc(address.postal) + "<br>" + esc(address.country) + "</p>" +
            '<div class="pill-row" style="margin-top:.4rem">' + (address.isDefault ? "" : '<button type="button" class="chip" data-default-address="' + address.id + '">Make default</button>') +
            '<button type="button" class="chip" data-edit-address="' + address.id + '">Edit</button>' +
            '<button type="button" class="chip" data-delete-address="' + address.id + '">Delete</button></div></div>';
        }).join("") + "</div>" +
        '<form id="address-form" class="form-grid" style="margin-top:.8rem" hidden>' +
          '<input type="hidden" id="address-id">' +
          '<div class="field"><label class="label" for="address-label">Label</label><input class="input" id="address-label" placeholder="Home" required></div>' +
          '<div class="field"><label class="label" for="address-name">Full name</label><input class="input" id="address-name" required></div>' +
          '<div class="field full"><label class="label" for="address-line1">Street address</label><input class="input" id="address-line1" required></div>' +
          '<div class="field"><label class="label" for="address-city">City</label><input class="input" id="address-city" required></div>' +
          '<div class="field"><label class="label" for="address-state">State</label><input class="input" id="address-state" required></div>' +
          '<div class="field"><label class="label" for="address-postal">Postal code</label><input class="input" id="address-postal" required></div>' +
          '<div class="field"><label class="label" for="address-country">Country</label><input class="input" id="address-country" required></div>' +
          '<div class="pill-row full" style="justify-content:flex-end"><button type="button" class="btn btn-ghost btn-sm" id="address-cancel">Cancel</button><button type="submit" class="btn btn-dark btn-sm">Save address</button></div>' +
        "</form></div>";
    }

    if (id === "payments") {
      var cards = savedCards();
      return '<div class="panel"><div class="panel-head"><h2>Payment methods</h2><button type="button" class="btn btn-dark btn-sm" id="add-card">' + icon("plus", 13) + " Add card</button></div>" +
        '<div class="mini-grid">' + cards.map(function (card) {
          return '<div class="address-card' + (card.isDefault ? " default" : "") + '"><p style="font-weight:800">' + esc(card.brand) + " ···· " + esc(card.last4) + (card.isDefault ? ' <span class="badge badge-yellow">Default</span>' : "") + "</p><p>Expires " + esc(card.expiry) + "</p>" +
            '<div class="pill-row" style="margin-top:.4rem">' + (card.isDefault ? "" : '<button type="button" class="chip" data-default-card="' + card.id + '">Make default</button>') +
            '<button type="button" class="chip" data-delete-card="' + card.id + '">Remove</button></div></div>';
        }).join("") + "</div>" +
        '<form id="card-form" class="form-grid" style="margin-top:.8rem" hidden>' +
          '<div class="field full"><label class="label" for="new-card-number">Card number</label><input class="input" id="new-card-number" inputmode="numeric" autocomplete="cc-number" placeholder="4242 4242 4242 4242"></div>' +
          '<div class="field"><label class="label" for="new-card-name">Name on card</label><input class="input" id="new-card-name" autocomplete="cc-name"></div>' +
          '<div class="field"><label class="label" for="new-card-expiry">Expiry (MM/YY)</label><input class="input" id="new-card-expiry" autocomplete="cc-exp" placeholder="12/30"></div>' +
          '<div class="pill-row full" style="justify-content:flex-end"><button type="button" class="btn btn-ghost btn-sm" id="card-cancel">Cancel</button><button type="submit" class="btn btn-dark btn-sm">Save card</button></div>' +
        "</form>" + notice("Only the card brand, last four digits and expiry are saved. The full number never leaves this form.", "") + "</div>";
    }

    if (id === "coupons") {
      return '<div class="panel"><div class="panel-head"><h2>Coupons &amp; rewards</h2><p>Copy a code and use it at checkout.</p></div>' +
        '<div class="mini-grid">' + D.COUPONS.map(function (coupon) {
          return '<div class="mini-card"><p style="font-family:monospace;font-weight:800;font-size:.85rem">' + esc(coupon.code) + "</p><p>" + esc(coupon.description) + "</p>" +
            '<p style="margin-top:.2rem">Min ' + money(coupon.min) + " · expires " + formatDate(coupon.expires) + "</p>" +
            '<div class="pill-row" style="margin-top:.4rem"><button type="button" class="chip" data-copy="' + esc(coupon.code) + '">Copy code</button><a class="chip" href="cart.html">Use in cart</a></div></div>';
        }).join("") + "</div></div>";
    }

    if (id === "recently-viewed") {
      var viewed = D.viewedProducts();
      return '<div class="panel"><div class="panel-head"><h2>Recently viewed</h2><p>Only on this device.</p></div>' +
        (viewed.length ? '<div class="product-grid" style="margin-top:.5rem">' + viewed.map(D.productCard).join("") + "</div>" : '<div class="empty-mini">Open a few products and they will appear here.</div>') + "</div>";
    }

    if (id === "notifications") {
      return '<div class="panel"><div class="panel-head"><h2>Notifications</h2><div class="pill-row"><button type="button" class="chip" id="account-notif-all">Mark all read</button><a class="chip" href="notifications.html">Open full page</a></div></div><div id="account-notif-list"></div></div>';
    }

    if (id === "support") {
      var tickets = myTickets();
      return '<div class="panel"><div class="panel-head"><h2>Support tickets</h2><a class="btn btn-dark btn-sm" href="support.html">New request</a></div>' +
        (tickets.length ? tickets.map(function (ticket) {
          return '<details class="faq-item"><summary><span>' + esc(ticket.number) + " · " + esc(ticket.subject) + '</span><span class="badge badge-yellow">' + esc(ticket.status) + "</span></summary><p>" + esc(ticket.message) + "</p><p class=\"small muted\">Opened " + formatDate(ticket.date) + " · " + esc(ticket.topic) + "</p></details>";
        }).join("") : '<div class="empty-mini">No requests yet. <a class="link-inline" href="support.html">Contact support</a>.</div>') + "</div>";
    }

    if (id === "reviews") {
      var local = read(D.keys.reviews, []);
      return '<div class="panel"><div class="panel-head"><h2>My reviews</h2><p>Saved in this browser.</p></div>' +
        (local.length ? local.map(function (review, index) {
          var product = productById(review.productId);
          return '<div class="mini-card" style="margin-bottom:.5rem"><p style="font-weight:700">' + esc(product ? product.name : "Product") + ' <span class="badge badge-yellow">' + review.rating + "★</span></p>" +
            (review.title ? "<p style=\"font-weight:600\">" + esc(review.title) + "</p>" : "") + "<p>" + esc(review.body) + "</p>" +
            '<p class="small muted">' + formatDate(review.date) + ' · <button type="button" class="link-danger" data-delete-review="' + index + '">Delete</button></p></div>';
        }).join("") : '<div class="empty-mini">No reviews written yet. Reviews open after a delivered order.</div>') + "</div>";
    }

    if (id === "profile") {
      var data = profile();
      return '<div class="panel"><div class="panel-head"><h2>Personal information</h2><p>Used for orders and support.</p></div>' +
        '<form id="profile-form" class="form-grid">' +
          '<div class="field"><label class="label" for="profile-name">Full name</label><input class="input" id="profile-name" value="' + esc(data.name) + '"></div>' +
          '<div class="field"><label class="label" for="profile-email">Email</label><input class="input" id="profile-email" type="email" value="' + esc(data.email) + '"></div>' +
          '<div class="field"><label class="label" for="profile-phone">Phone</label><input class="input" id="profile-phone" value="' + esc(data.phone) + '"></div>' +
          '<div class="field"><label class="label" for="profile-dob">Date of birth</label><input class="input" id="profile-dob" type="date" value="' + esc(data.dob) + '"></div>' +
          '<div class="field"><label class="label" for="profile-gender">Gender <span class="font-normal muted">(optional)</span></label><select class="select" id="profile-gender"><option value="">Prefer not to say</option><option>Woman</option><option>Man</option><option>Non-binary</option></select></div>' +
          '<div class="field"><label class="label" for="profile-line1">Street address</label><input class="input" id="profile-line1" value="' + esc(data.line1) + '"></div>' +
          '<div class="field"><label class="label" for="profile-city">City</label><input class="input" id="profile-city" value="' + esc(data.city) + '"></div>' +
          '<div class="field"><label class="label" for="profile-state">State</label><input class="input" id="profile-state" value="' + esc(data.state) + '"></div>' +
          '<div class="field"><label class="label" for="profile-postal">Postal code</label><input class="input" id="profile-postal" value="' + esc(data.postal) + '"></div>' +
          '<div class="field full"><button class="btn btn-dark btn-sm" type="submit" style="justify-self:start">Save changes</button></div>' +
        "</form></div>";
    }

    if (id === "privacy") {
      var privacy = read(PRIVACY_KEY, { personalise: true, analytics: true, marketing: false, share: false });
      return '<div class="panel"><div class="panel-head"><h2>Privacy settings</h2><p>Saved in this browser only.</p></div>' +
        [["personalise", "Personalised recommendations", "Use my browsing to suggest products."],
         ["analytics", "Usage analytics", "Help improve pages with anonymous usage data."],
         ["marketing", "Marketing emails", "Deals, new sellers and restock alerts."],
         ["share", "Share data with sellers", "Let sellers see my order history with them."]].map(function (option) {
          return '<label class="option-card" style="margin-bottom:.4rem"><input type="checkbox" data-privacy="' + option[0] + '"' + (privacy[option[0]] ? " checked" : "") + '><span><strong>' + option[1] + "</strong><span>" + option[2] + "</span></span></label>";
        }).join("") +
        notice("The full app explains these choices in the privacy policy. This preview has no server to receive them.", "") + "</div>";
    }

    if (id === "security") {
      var security = read(SETTINGS_KEY, { twoFactor: false });
      return '<div class="panel"><div class="panel-head"><h2>Change password</h2><p>Preview only.</p></div>' +
        '<form id="password-form" class="form-grid">' +
          '<div class="field full"><label class="label" for="pw-current">Current password</label><input class="input" id="pw-current" type="password" autocomplete="current-password"></div>' +
          '<div class="field"><label class="label" for="pw-new">New password</label><input class="input" id="pw-new" type="password" autocomplete="new-password"></div>' +
          '<div class="field"><label class="label" for="pw-confirm">Confirm new password</label><input class="input" id="pw-confirm" type="password" autocomplete="new-password"></div>' +
          '<div class="field full"><button class="btn btn-dark btn-sm" type="submit" style="justify-self:start">Update password</button></div>' +
        "</form>" +
        '<label class="option-card" style="margin-top:.8rem"><input type="checkbox" id="two-factor"' + (security.twoFactor ? " checked" : "") + '><span><strong>Two-factor authentication</strong><span>Ask for a code when signing in on a new device.</span></span></label>' +
        '<div class="panel-head" style="margin-top:1rem"><h2>Active sessions</h2><button type="button" class="chip" id="sign-out-all">Sign out everywhere</button></div>' +
        '<div class="mini-grid"><div class="mini-card"><h3>Chrome · Windows</h3><p>This device · active now</p></div><div class="mini-card"><h3>Safari · iPhone</h3><p>Portland, US · 2 days ago</p></div></div>' +
        notice("This preview doesn't store passwords or session data. The form only shows how the full app behaves.", "") + "</div>";
    }

    if (id === "settings") {
      var settings = read(SETTINGS_KEY, { marketing: true, sms: false });
      return '<div class="panel"><div class="panel-head"><h2>Account settings</h2><p>Preferences on this device.</p></div>' +
        '<div class="form-grid">' +
          '<div class="field"><label class="label" for="settings-currency">Currency</label><select class="select" id="settings-currency">' + Object.keys(D.SITE.currencies).map(function (code) { return '<option value="' + code + '"' + (read(D.keys.currency, "USD") === code ? " selected" : "") + ">" + code + " · " + esc(D.SITE.currencies[code].label) + "</option>"; }).join("") + "</select></div>" +
          '<div class="field"><label class="label" for="settings-country">Country</label><select class="select" id="settings-country">' + Object.keys(D.SITE.countries).map(function (code) { return '<option value="' + code + '"' + (read(D.keys.country, "US") === code ? " selected" : "") + ">" + esc(D.SITE.countries[code].label) + "</option>"; }).join("") + "</select></div>" +
          '<div class="field full"><p class="label">Language</p><p class="small muted">English is the only language in this preview.</p></div>' +
        "</div>" +
        '<label class="option-card" style="margin-top:.7rem"><input type="checkbox" id="setting-marketing"' + (settings.marketing ? " checked" : "") + '><span><strong>Marketing email</strong><span>Deals, drops and restocks.</span></span></label>' +
        '<label class="option-card"><input type="checkbox" id="setting-sms"' + (settings.sms ? " checked" : "") + '><span><strong>SMS updates</strong><span>Delivery updates on your phone.</span></span></label>' +
        '<div class="pill-row" style="margin-top:.8rem"><button type="button" class="btn btn-dark btn-sm" id="save-settings">Save preferences</button><button type="button" class="btn btn-outline btn-sm" id="settings-signout">Sign out</button></div>' +
        notice("Currency and country change the prices, shipping and tax estimates on every page.", "") + "</div>";
    }

    if (id === "returns") {
      var returns = returnsList();
      var delivered = orders.filter(function (order) { return orderStatus(order) === "delivered"; });
      return '<div class="panel"><div class="panel-head"><h2>Returns &amp; refunds</h2><p>30 days from delivery.</p></div>' +
        (returns.length ? '<div class="table-wrap"><table class="data-table"><thead><tr><th>Order</th><th>Product</th><th>Reason</th><th>Status</th><th>Requested</th></tr></thead><tbody>' + returns.map(function (item) {
          return "<tr><td>" + esc(item.order) + "</td><td>" + esc(item.product) + "</td><td>" + esc(item.reason) + '</td><td><span class="badge badge-yellow">' + esc(item.status) + "</span></td><td>" + formatDate(item.date) + "</td></tr>";
        }).join("") + "</tbody></table></div>" : '<div class="empty-mini">No return requests.</div>') +
        '<form id="return-form" class="form-grid" style="margin-top:.8rem">' +
          '<div class="field"><label class="label" for="return-order">Delivered order</label><select class="select" id="return-order">' + delivered.map(function (order) { return '<option value="' + esc(order.number) + '">' + esc(order.number) + " · " + money(orderTotal(order)) + "</option>"; }).join("") + "</select></div>" +
          '<div class="field"><label class="label" for="return-reason">Reason</label><select class="select" id="return-reason"><option>Wrong size</option><option>Damaged on arrival</option><option>Not as described</option><option>Changed my mind</option><option>Missing parts</option></select></div>' +
          '<div class="field full"><button class="btn btn-dark btn-sm" type="submit" style="justify-self:start"' + (delivered.length ? "" : " disabled") + ">Request return</button></div>" +
        "</form>" + notice("Requests are reviewed by the seller and support. Refunds go to the original payment method.", "") + "</div>";
    }

    if (id === "delete") {
      return '<div class="panel" style="border-color:#e9c8c8"><div class="panel-head"><h2 style="color:#8f2f2f">Delete account</h2></div>' +
        '<p class="small" style="color:#8f5a5a">This clears the preview data stored in this browser (cart, wishlist, addresses, cards, tickets and reviews). It cannot be undone. In the full app you would also be signed out everywhere and your account closed after an email confirmation.</p>' +
        '<div class="field" style="margin-top:.7rem;max-width:18rem"><label class="label" for="delete-confirm">Type DELETE to confirm</label><input class="input" id="delete-confirm" autocomplete="off"></div>' +
        '<button type="button" class="btn btn-sm" id="delete-account" style="margin-top:.6rem;background:#a33a3a;color:#fff">Delete my data</button></div>';
    }

    return '<div class="empty-mini">This section is not available.</div>';
  }

  function wireAccountPanel(id) {
    if (id === "wishlist") {
      var move = $("#move-wishlist");
      if (move) move.addEventListener("click", function () {
        PRODUCTS.filter(function (product) { return D.wishlistHas(product.id); }).forEach(function (product) { D.addToCart(product.id, 1); });
        toast("Wishlist items added to your cart.");
      });
    }

    if (id === "addresses") {
      var form = $("#address-form");
      function openForm(address) {
        form.hidden = false;
        $("#address-id").value = address ? address.id : "";
        $("#address-label").value = address ? address.label : "";
        $("#address-name").value = address ? address.name : profile().name;
        $("#address-line1").value = address ? address.line1 : "";
        $("#address-city").value = address ? address.city : "";
        $("#address-state").value = address ? address.state : "";
        $("#address-postal").value = address ? address.postal : "";
        $("#address-country").value = address ? address.country : "United States";
        form.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
      $("#add-address").addEventListener("click", function () { openForm(null); });
      $("#address-cancel").addEventListener("click", function () { form.hidden = true; });
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        var list = addresses();
        var idValue = Number($("#address-id").value);
        var existing = idValue ? list.find(function (address) { return address.id === idValue; }) : null;
        var entry = {
          id: idValue || Date.now(), label: $("#address-label").value.trim() || "Address",
          name: $("#address-name").value.trim(), line1: $("#address-line1").value.trim(),
          line2: existing ? existing.line2 || "" : "",
          city: $("#address-city").value.trim(), state: $("#address-state").value.trim(),
          postal: $("#address-postal").value.trim(), country: $("#address-country").value.trim(),
          phone: existing ? existing.phone || "" : "",
          isDefault: existing ? !!existing.isDefault : list.length === 0
        };
        if (!entry.name || !entry.line1 || !entry.city || !entry.state || !entry.postal || !entry.country) return toast("Fill in name, street, city, state, postal code and country.");
        if (idValue) list = list.map(function (address) { return address.id === idValue ? entry : address; });
        else list.push(entry);
        write(ADDRESS_KEY, list);
        toast("Address saved.");
        renderPanel("addresses");
      });
      $$("[data-default-address]").forEach(function (button) {
        button.addEventListener("click", function () {
          var target = Number(button.dataset.defaultAddress);
          write(ADDRESS_KEY, addresses().map(function (address) { return Object.assign({}, address, { isDefault: address.id === target }); }));
          renderPanel("addresses");
        });
      });
      $$("[data-edit-address]").forEach(function (button) {
        button.addEventListener("click", function () {
          openForm(addresses().find(function (address) { return address.id === Number(button.dataset.editAddress); }));
        });
      });
      $$("[data-delete-address]").forEach(function (button) {
        button.addEventListener("click", function () {
          if (!window.confirm("Delete this address?")) return;
          var remaining = addresses().filter(function (address) { return address.id !== Number(button.dataset.deleteAddress); });
          if (remaining.length && !remaining.some(function (address) { return address.isDefault; })) {
            remaining = remaining.map(function (address, index) { return index === 0 ? Object.assign({}, address, { isDefault: true }) : address; });
          }
          write(ADDRESS_KEY, remaining);
          renderPanel("addresses");
        });
      });
    }

    if (id === "payments") {
      var cardForm = $("#card-form");
      $("#add-card").addEventListener("click", function () { cardForm.hidden = false; });
      $("#card-cancel").addEventListener("click", function () { cardForm.hidden = true; });
      cardForm.addEventListener("submit", function (event) {
        event.preventDefault();
        var number = $("#new-card-number").value;
        if (!luhn(number)) return toast("That card number doesn't look right.");
        if (!/^\d{1,2}\s*\/\s*\d{2,4}$/.test($("#new-card-expiry").value)) return toast("Enter the expiry as MM/YY.");
        if ($("#new-card-name").value.trim().length < 2) return toast("Enter the name on the card.");
        var digits = number.replace(/\D/g, "");
        var list = savedCards();
        list.push({ id: Date.now(), brand: cardBrand(digits), last4: digits.slice(-4), expiry: $("#new-card-expiry").value, isDefault: list.length === 0 });
        write(CARDS_KEY, list);
        toast("Card saved as " + cardBrand(digits) + " ···· " + digits.slice(-4) + ".");
        renderPanel("payments");
      });
      $$("[data-default-card]").forEach(function (button) {
        button.addEventListener("click", function () {
          var target = Number(button.dataset.defaultCard);
          write(CARDS_KEY, savedCards().map(function (card) { return Object.assign({}, card, { isDefault: card.id === target }); }));
          renderPanel("payments");
        });
      });
      $$("[data-delete-card]").forEach(function (button) {
        button.addEventListener("click", function () {
          if (!window.confirm("Remove this payment method?")) return;
          write(CARDS_KEY, savedCards().filter(function (card) { return card.id !== Number(button.dataset.deleteCard); }));
          renderPanel("payments");
        });
      });
    }

    if (id === "profile") {
      $("#profile-form").addEventListener("submit", function (event) {
        event.preventDefault();
        var data = profile();
        var email = $("#profile-email").value.trim();
        if (!isValidEmail(email)) return toast("Enter a valid email.");
        var next = Object.assign({}, data, {
          name: $("#profile-name").value.trim(), email: email, phone: $("#profile-phone").value.trim(),
          dob: $("#profile-dob").value, gender: $("#profile-gender").value,
          line1: $("#profile-line1").value.trim(), city: $("#profile-city").value.trim(),
          state: $("#profile-state").value.trim(), postal: $("#profile-postal").value.trim()
        });
        write(PROFILE_KEY, next);
        var user = D.currentUser();
        if (user) D.setUser(Object.assign({}, user, { name: next.name, email: next.email }));
        toast("Profile saved.");
        renderPanel("profile");
      });
    }

    if (id === "security") {
      $("#password-form").addEventListener("submit", function (event) {
        event.preventDefault();
        var next = $("#pw-new").value;
        if (!$("#pw-current").value) return toast("Enter your current password.");
        if (next.length < 8 || !/[A-Za-z]/.test(next) || !/\d/.test(next)) return toast("Use 8+ characters with a letter and a number.");
        if (next !== $("#pw-confirm").value) return toast("Those passwords don't match.");
        this.reset();
        toast("In the full app your password would now be changed. Nothing is stored here.");
      });
      $("#two-factor").addEventListener("change", function () {
        var settings = read(SETTINGS_KEY, {});
        write(SETTINGS_KEY, Object.assign({}, settings, { twoFactor: this.checked }));
        toast(this.checked ? "Two-factor enabled in the preview." : "Two-factor disabled in the preview.");
      });
      $("#sign-out-all").addEventListener("click", function () {
        D.signOut();
        location.href = "login.html";
      });
    }

    if (id === "privacy") {
      $$("[data-privacy]").forEach(function (input) {
        input.addEventListener("change", function () {
          var privacy = read(PRIVACY_KEY, {});
          privacy[input.dataset.privacy] = input.checked;
          write(PRIVACY_KEY, privacy);
          toast("Privacy preference saved.");
        });
      });
    }

    if (id === "settings") {
      $("#save-settings").addEventListener("click", function () {
        var settings = read(SETTINGS_KEY, {});
        settings.marketing = $("#setting-marketing").checked;
        settings.sms = $("#setting-sms").checked;
        write(SETTINGS_KEY, settings);
        write(D.keys.currency, $("#settings-currency").value);
        write(D.keys.country, $("#settings-country").value);
        toast("Preferences saved. Reloading…");
        setTimeout(function () { location.reload(); }, 400);
      });
      $("#settings-signout").addEventListener("click", function () { D.signOut(); location.href = "login.html"; });
    }

    if (id === "reviews") {
      $$("[data-delete-review]").forEach(function (button) {
        button.addEventListener("click", function () {
          var list = read(D.keys.reviews, []);
          list.splice(Number(button.dataset.deleteReview), 1);
          write(D.keys.reviews, list);
          renderPanel("reviews");
          toast("Review deleted.");
        });
      });
    }

    if (id === "coupons") {
      $$("[data-copy]").forEach(function (button) {
        button.addEventListener("click", function () {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(button.dataset.copy).then(function () { toast("Code copied."); }, function () { toast(button.dataset.copy); });
          } else toast(button.dataset.copy);
        });
      });
    }

    if (id === "notifications") {
      function renderNotifs() {
        var items = D.getNotifications();
        $("#account-notif-list").innerHTML = items.length ? items.map(function (item) {
          return '<div class="notif-item' + (item.read ? "" : " unread") + '"><span class="notif-icon">' + icon("bell", 14) + '</span><div><h3>' + esc(item.title) + '</h3><p>' + esc(item.body) + '</p><time>' + formatDate(item.date) + '</time></div><a class="btn btn-ghost btn-sm" href="' + esc(item.href) + '">Open</a></div>';
        }).join("") : '<div class="empty-mini">No notifications.</div>';
      }
      renderNotifs();
      $("#account-notif-all").addEventListener("click", function () {
        D.setNotifications(D.getNotifications().map(function (item) { return Object.assign({}, item, { read: true }); }));
        renderNotifs();
        toast("All notifications marked read.");
      });
    }

    if (id === "returns") {
      $("#return-form").addEventListener("submit", function (event) {
        event.preventDefault();
        var list = returnsList();
        list.unshift({ id: Date.now(), order: $("#return-order").value, product: "Order items", reason: $("#return-reason").value, status: "requested", date: new Date().toISOString().slice(0, 10) });
        write(RETURNS_KEY, list);
        var globalReturns = read("dollarama-preview-all-returns", []);
        globalReturns.unshift({
          id: list[0].id, order: list[0].order, customer: profile().name, email: profile().email,
          product: list[0].product, reason: list[0].reason, status: "requested", amount: 0, date: list[0].date
        });
        write("dollarama-preview-all-returns", globalReturns);
        toast("Return requested.");
        renderPanel("returns");
      });
    }

    if (id === "delete") {
      $("#delete-account").addEventListener("click", function () {
        if ($("#delete-confirm").value.trim().toUpperCase() !== "DELETE") return toast("Type DELETE to confirm.");
        D.clearAccount();
        toast("Preview data cleared.");
        location.href = "index.html";
      });
    }
  }

  function renderPanel(id) {
    var mount = $("#account-panel");
    if (!mount) return;
    mount.innerHTML = accountPanel(id);
    $$("[data-account-panel]").forEach(function (link) {
      if (link.dataset.accountPanel === id) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    wireAccountPanel(id);
    D.reveal(mount);
  }

  function renderAccountPage() {
    var mount = $("#account-content");
    if (!mount) return;
    var id = (location.hash || "#overview").slice(1);
    if (!PANEL_TITLES[id]) id = "overview";
    var data = profile();
    mount.innerHTML =
      '<div class="dash-layout">' + accountSidebar(id) +
        '<div class="dash-main"><div class="dash-head"><div><p class="eyebrow">My account</p><h1 class="display">' + esc(PANEL_TITLES[id]) + '</h1><p>Signed in as ' + esc(data.email) + " · <a class=\"link-inline\" href=\"#profile\">Edit profile</a></p></div>" +
          '<div class="pill-row"><a class="btn btn-outline btn-sm" href="notifications.html">' + icon("bell", 13) + ' Notifications</a><a class="btn btn-dark btn-sm" href="support.html">' + icon("help", 13) + " Get help</a></div></div>" +
          '<div id="account-panel"></div></div></div>';
    renderPanel(id);
    if (D.initDashMenus) D.initDashMenus();
    window.addEventListener("hashchange", function () {
      var next = (location.hash || "#overview").slice(1);
      if (!PANEL_TITLES[next]) next = "overview";
      var heading = $(".dash-head h1");
      if (heading) heading.textContent = PANEL_TITLES[next];
      renderPanel(next);
    });
  }

  /* ══════════════════════════════════════════════════
     Notifications page
     ══════════════════════════════════════════════════ */
  function renderNotificationsPage() {
    var mount = $("#notifications-content");
    if (!mount) return;
    var filter = "all";

    function render() {
      var items = D.getNotifications();
      var shown = filter === "unread" ? items.filter(function (item) { return !item.read; }) : items;
      $("#notif-list").innerHTML = shown.length ? shown.map(function (item) {
        return '<article class="notif-item' + (item.read ? "" : " unread") + '"><span class="notif-icon">' + icon("bell", 15) + "</span>" +
          '<div><h3>' + esc(item.title) + '</h3><p>' + esc(item.body) + '</p><time>' + formatDate(item.date) + "</time>" +
          '<div class="pill-row" style="margin-top:.4rem"><a class="chip" href="' + esc(item.href) + '">Open</a>' +
          (item.read ? "" : '<button type="button" class="chip" data-read="' + item.id + '">Mark read</button>') + "</div></div></article>";
      }).join("") : '<div class="empty-state"><div class="big">🔔</div><h2>You&rsquo;re all caught up</h2><p>New order, offer and support updates appear here.</p></div>';
      $$("[data-read]").forEach(function (button) {
        button.addEventListener("click", function () {
          D.setNotifications(D.getNotifications().map(function (item) { return item.id === Number(button.dataset.read) ? Object.assign({}, item, { read: true }) : item; }));
          render();
        });
      });
    }

    mount.innerHTML =
      '<div class="doc-hero"><p class="eyebrow">Updates</p><h1 class="display">Notifications</h1><p>Order, payment, shipping, support and offer updates. Saved in this browser.</p></div>' +
      '<div class="pill-row" style="margin-top:.8rem"><button class="chip" data-filter="all" aria-pressed="true">All</button><button class="chip" data-filter="unread" aria-pressed="false">Unread</button>' +
        '<button class="chip" id="notif-mark-all">Mark all read</button><button class="chip" id="notif-clear">Clear read</button></div>' +
      '<h2 class="sr-only">Recent notifications</h2>' +
      '<div class="notif-list" id="notif-list"></div>';
    $$("[data-filter]").forEach(function (button) {
      button.addEventListener("click", function () {
        filter = button.dataset.filter;
        $$("[data-filter]").forEach(function (other) { other.setAttribute("aria-pressed", String(other === button)); });
        render();
      });
    });
    $("#notif-mark-all").addEventListener("click", function () {
      D.setNotifications(D.getNotifications().map(function (item) { return Object.assign({}, item, { read: true }); }));
      render();
      toast("All marked read.");
    });
    $("#notif-clear").addEventListener("click", function () {
      D.setNotifications(D.getNotifications().filter(function (item) { return !item.read; }));
      render();
      toast("Read notifications cleared.");
    });
    render();
  }

  /* ══════════════════════════════════════════════════
     Messages page
     ══════════════════════════════════════════════════ */
  function renderMessagesPage() {
    var mount = $("#messages-content");
    if (!mount) return;
    var stores = {};
    D.PRODUCTS.forEach(function (product) {
      stores[product.storeSlug] = stores[product.storeSlug] || { name: product.store, slug: product.storeSlug, hue: product.hue, emoji: product.emoji };
    });
    var local = read(LOCAL_MESSAGES_KEY, []);
    var seeded = D.isNewAccount() ? [] : (window.MESSAGES || []).map(function (message, index) {
      return { id: "s" + index, sellerSlug: message.storeSlug, seller: message.seller, role: message.role, body: message.body, date: message.date };
    });
    var all = seeded.concat(local);
    var requested = new URLSearchParams(location.search).get("seller");
    var activeSlug = requested && stores[requested] ? requested : (all.length ? all[all.length - 1].sellerSlug : Object.keys(stores)[0]);

    function render() {
      var thread = all.filter(function (message) { return message.sellerSlug === activeSlug; });
      var activeStore = stores[activeSlug] || { name: "Store", emoji: "🏪", hue: 45 };
      mount.innerHTML =
        '<div class="doc-hero"><p class="eyebrow">Talk to a real person</p><h1 class="display">Messages</h1><p>Ask a seller about a product, delivery or an order. Conversations are stored in this browser.</p></div>' +
        '<div class="message-layout"><div class="thread-list">' + Object.keys(stores).slice(0, 12).map(function (slug) {
          var store = stores[slug];
          var last = all.filter(function (m) { return m.sellerSlug === slug; }).slice(-1)[0];
          return '<button type="button" class="thread-item' + (slug === activeSlug ? " active" : "") + '" data-thread="' + slug + '"><span class="seller-avatar" style="--hue:' + store.hue + ';width:2rem;height:2rem;font-size:.9rem">' + store.emoji + '</span><span style="min-width:0"><strong>' + esc(store.name) + '</strong><span>' + esc(last ? last.body : "Start a conversation") + "</span></span></button>";
        }).join("") + "</div>" +
        '<div class="chat-window"><div class="chat-head" style="border-radius:1rem 1rem 0 0"><span class="seller-avatar" style="--hue:' + activeStore.hue + ';width:1.8rem;height:1.8rem;font-size:.8rem">' + activeStore.emoji + '</span><div><strong>' + esc(activeStore.name) + '</strong><span>Independent seller · replies in the full app</span></div></div>' +
          '<div class="chat-log" id="message-log">' + (thread.length ? thread.map(function (message) {
            var mine = message.role === "customer";
            return '<div class="chat-msg ' + (mine ? "me" : "") + '">' + esc(message.body) + '<div style="font-size:.6rem;color:' + (mine ? "#f4eee3" : "#5c5852") + ';margin-top:.2rem">' + formatDate(message.date) + "</div></div>";
          }).join("") : '<div class="empty-mini" style="margin:auto">No messages with this store yet. Say hello below.</div>') + "</div>" +
          '<form class="chat-form" id="message-form"><label class="sr-only" for="message-input">Message</label><input id="message-input" placeholder="Write a message…" autocomplete="off"><button class="btn btn-dark btn-sm" type="submit">Send</button></form></div></div>';

      $$("[data-thread]").forEach(function (button) {
        button.addEventListener("click", function () { activeSlug = button.dataset.thread; render(); });
      });
      $("#message-form").addEventListener("submit", function (event) {
        event.preventDefault();
        var text = $("#message-input").value.trim();
        if (text.length < 2) return;
        local.push({ id: Date.now(), sellerSlug: activeSlug, seller: activeStore.name, role: "customer", body: text, date: new Date().toISOString() });
        write(LOCAL_MESSAGES_KEY, local);
        all = seeded.concat(local);
        render();
        toast("Message saved in this browser.");
      });
      var log = $("#message-log");
      if (log) log.scrollTop = log.scrollHeight;
    }
    render();
  }

  /* ══════════════════════════════════════════════════
     Boot
     ══════════════════════════════════════════════════ */
  function init() {
    var page = document.body.dataset.page;
    if (page === "account") renderAccountPage();
    if (page === "notifications") renderNotificationsPage();
    if (page === "messages") renderMessagesPage();
    D.reveal();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
