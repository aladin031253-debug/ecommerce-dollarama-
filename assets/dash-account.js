/* DOLLARAMA customer account, notifications and messages. */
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
  var TICKETS_KEY = "dollarama-preview-tickets";
  var RETURNS_KEY = "dollarama-preview-returns";
  var PRIVACY_KEY = "dollarama-preview-privacy";
  var SETTINGS_KEY = "dollarama-preview-settings";
  var ORDER_STATUS_KEY = "dollarama-preview-order-status";
  var GLOBAL_STATUS_KEY = "dollarama-preview-order-status-global";
  var LOCAL_MESSAGES_KEY = "dollarama-preview-messages";

  var ORDER_FLOW = ["placed", "processing", "packed", "shipped", "out_for_delivery", "delivered"];
  var STATUS_LABEL = {
    placed: "Order placed", processing: "Processing", packed: "Packed",
    shipped: "Shipped", out_for_delivery: "Out for delivery", delivered: "Delivered", cancelled: "Cancelled",
    return_requested: "Return requested", refunded: "Refunded"
  };

  function productById(id) { return PRODUCTS.find(function (product) { return product.id === Number(id); }); }
  function localOrders() { return read(ORDERS_KEY, []); }
  function allOrders() {
    return read(ORDERS_KEY, []);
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
  function profile() {
    var user = D.currentUser();
    var blank = { name: user ? user.name : "", email: user ? user.email : "", phone: "", dob: "", gender: "", line1: "", city: "", state: "", postal: "", country: "" };
    return read(PROFILE_KEY, blank);
  }
  function addresses() {
    return read(ADDRESS_KEY, []);
  }
  function seededReturns() {
    return [];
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
  function sellerAppApproved() {
    try {
      if (typeof D.isApprovedSeller === "function") return D.isApprovedSeller();
      var role = D.currentRole ? D.currentRole() : ((D.currentUser() && D.currentUser().role) || "customer");
      return role === "seller" || role === "admin";
    } catch (e) { return false; }
  }
  function currentAccountRole() {
    try {
      if (D.currentRole) return D.currentRole();
    } catch (e) {}
    return (D.currentUser() && D.currentUser().role) || "customer";
  }
  function accountGroups() {
    var role = currentAccountRole();
    var shopping = [["overview", "Account overview", "home"]];
    if (role === "seller" || role === "admin") {
      shopping.push(["seller-dashboard-link", "Seller dashboard", "store", "seller-dashboard.html"]);
    } else if (sellerAppApproved()) {
      shopping.push(["seller-dashboard-link", "Seller dashboard", "store", "seller-dashboard.html"]);
    } else {
      shopping.push(["become-seller", "Become a seller", "store", "seller-apply.html"]);
    }
    return [
      { title: "Shopping", items: shopping },
      { title: "Saved details", items: [
        ["notifications", "Notifications", "bell"]
      ]},
      { title: "Account", items: [
        ["profile", "Personal information", "user"], ["privacy", "Privacy settings", "shield"],
        ["security", "Change password", "lock"], ["settings", "Account settings", "settings"],
        ["delete", "Delete account", "trash"]
      ]}
    ];
  }
  var ACCOUNT_GROUPS = accountGroups();
  var PANEL_TITLES = {};
  ACCOUNT_GROUPS.forEach(function (group) { group.items.forEach(function (item) { PANEL_TITLES[item[0]] = item[1]; }); });

  function accountSidebar(active) {
    var data = profile();
    var initials = String(data.name).split(/\s+/).map(function (part) { return part[0]; }).slice(0, 2).join("").toUpperCase();
    var groups = accountGroups();
    return '<aside class="dash-side" aria-label="Account">' +
      '<div class="dash-side-user"><span class="avatar">' + esc(initials) + '</span><div><p>' + esc(data.name) + '</p><span>' + esc(data.email) + "</span></div></div>" +
      groups.map(function (group) {
        return '<div class="dash-side-group"><p>' + group.title + "</p>" + group.items.map(function (item) {
          if (item[3]) return '<a href="' + esc(item[3]) + '">' + icon(item[2], 14) + " " + item[1] + "</a>";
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
        return "<tr><td><span class=\"cell-main\">" + esc(order.number) + '</span><span class="cell-sub">Cash on Delivery (COD)</span></td>' +
          "<td>" + formatDate(order.date) + "</td><td>" + orderItemCount(order) + "</td><td>" + money(orderTotal(order)) + "</td>" +
          "<td>" + statusBadge(orderStatus(order)) + "</td>" +
          '<td><a class="btn btn-ghost btn-sm" href="track.html?order=' + encodeURIComponent(order.number) + '">Track</a></td></tr>';
      }).join("") + "</tbody></table></div>";
  }

  function accountPanel(id) {
    var orders = allOrders();
    var active = orders.filter(function (order) { return ["delivered", "cancelled", "refunded"].indexOf(orderStatus(order)) === -1; });

    if (id === "overview") {
      var cartCount = (D.cart || []).reduce(function (s, i) { return s + (Number(i.qty) || 0); }, 0);
      var wishCount = (D.PRODUCTS || []).filter(function (p) { return D.wishlistHas(p.id); }).length;
      var orderedCount = orders.reduce(function (s, o) { return s + ((o.items || []).reduce(function (n, it) { return n + (Number(it.qty) || 0); }, 0)); }, 0);
      var role = currentAccountRole();
      var approvedSeller = (role === "seller" || role === "admin" || sellerAppApproved());
      return '<div class="stat-grid">' +
          [["Products in your cart", cartCount, "bag"], ["Products in your wishlist", wishCount, "heart"], ["Products you ordered", orderedCount, "package"]].map(function (stat) {
            return '<div class="stat-card"><span class="stat-icon">' + icon(stat[2], 15) + '</span><p class="stat-value">' + stat[1] + '</p><p class="stat-label">' + stat[0] + '</p></div>';
          }).join("") + "</div>" +
        (approvedSeller
          ? '<div class="panel" style="margin-top:.7rem"><div class="panel-head"><h2>Seller dashboard</h2><p>Manage your store, products, and orders.</p></div><a class="btn btn-primary btn-sm" href="seller-dashboard.html">Open seller dashboard</a></div>'
          : '<div class="panel" style="margin-top:.7rem"><div class="panel-head"><h2>Become a seller</h2><p>Open your own store on DOLLARAMA.</p></div><a class="btn btn-primary btn-sm" href="seller-apply.html">Apply now</a></div>') +
        '<div class="mini-grid" style="margin-top:.7rem">' +
          [["Profile", "#profile", "user"], ["Notifications", "#notifications", "bell"], ["Account settings", "#settings", "settings"], ["Change password", "#security", "lock"]].map(function (link) {
            return '<a class="mini-card" href="' + link[1] + '"><h3>' + icon(link[2], 14) + " " + link[0] + "</h3><p>Manage your " + link[0].toLowerCase() + ".</p></a>";
          }).join("") + "</div>";
    }

    if (["orders", "history", "pending", "completed", "cancelled"].indexOf(id) !== -1) {
      var filtered = orders;
      if (id === "pending") filtered = orders.filter(function (order) { return ["placed", "processing", "packed"].indexOf(orderStatus(order)) !== -1; });
      if (id === "completed") filtered = orders.filter(function (order) { return orderStatus(order) === "delivered"; });
      if (id === "cancelled") filtered = orders.filter(function (order) { return ["cancelled", "refunded"].indexOf(orderStatus(order)) !== -1; });
      return '<div class="panel"><div class="panel-head"><h2>' + PANEL_TITLES[id] + '</h2><p>' + filtered.length + " order" + (filtered.length === 1 ? "" : "s") + '</p></div>' + ordersTable(filtered) +
        '<p class="small muted" style="margin-top:.6rem">Orders placed on this device are stored in your browser. <a class="link-inline" href="track.html">Track any order</a>.</p></div>';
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
      return '<div class="panel"><div class="panel-head"><h2>Cash on Delivery (COD)</h2></div>' +
        '<p>Cash on Delivery (COD) is the only payment method. Pay the carrier in cash when your parcel arrives. No card or online payment is needed.</p>' +
        '<p class="small muted">Orders placed from checkout use Cash on Delivery (COD).</p>' +
        '<a class="btn btn-outline btn-sm" href="shop.html">Start shopping</a>' +
        "</div>";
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
      return '<div class="panel"><div class="panel-head"><h2>My reviews</h2><p>Your product reviews.</p></div>' +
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
      return '<div class="panel"><div class="panel-head"><h2>Privacy settings</h2><p>Manage your privacy preferences.</p></div>' +
        [["personalise", "Personalised recommendations", "Use my browsing to suggest products."],
         ["analytics", "Usage analytics", "Help improve pages with anonymous usage data."],
         ["marketing", "Marketing emails", "Deals, new sellers and restock alerts."],
         ["share", "Share data with sellers", "Let sellers see my order history with them."]].map(function (option) {
          return '<label class="option-card" style="margin-bottom:.4rem"><input type="checkbox" data-privacy="' + option[0] + '"' + (privacy[option[0]] ? " checked" : "") + '><span><strong>' + option[1] + "</strong><span>" + option[2] + "</span></span></label>";
        }).join("") +
        notice("See the privacy policy for details about how your data is handled.", "") + "</div>";
    }

    if (id === "security") {
      var security = read(SETTINGS_KEY, { twoFactor: false });
      return '<div class="panel"><div class="panel-head"><h2>Change password</h2><p>Update the password for your account.</p></div>' +
        '<form id="password-form" class="form-grid">' +
          '<div class="field full"><label class="label" for="pw-current">Current password</label><input class="input" id="pw-current" type="password" autocomplete="current-password"></div>' +
          '<div class="field"><label class="label" for="pw-new">New password</label><input class="input" id="pw-new" type="password" autocomplete="new-password" placeholder="At least 8 characters"></div>' +
          '<div class="field"><label class="label" for="pw-confirm">Confirm new password</label><input class="input" id="pw-confirm" type="password" autocomplete="new-password"></div>' +
          '<div class="field full"><button class="btn btn-dark btn-sm" type="submit" style="justify-self:start">Update password</button></div>' +
        "</form>" +
        '<p class="small muted" style="margin-top:.5rem">Forgot your current password? <a class="link-inline" href="forgot-password.html">Reset it here</a>.</p>' +
        '<label class="option-card" style="margin-top:.8rem"><input type="checkbox" id="two-factor"' + (security.twoFactor ? " checked" : "") + '><span><strong>Two-factor authentication</strong><span>Ask for a code when signing in on a new device.</span></span></label>' +
        '<div class="panel-head" style="margin-top:1rem"><h2>Sessions</h2><button type="button" class="chip" id="sign-out-all">Sign out</button></div>' +
        '<div class="mini-grid"><div class="mini-card"><h3>This device</h3><p>Active now.</p></div></div>' +
        "</div>";
    }

    if (id === "settings") {
      var settings = read(SETTINGS_KEY, { marketing: true, sms: false });
      return '<div class="panel"><div class="panel-head"><h2>Account settings</h2><p>Preferences on this device.</p></div>' +
        '<div class="form-grid">' +
          '<div class="field"><label class="label" for="settings-currency">Currency</label><select class="select" id="settings-currency">' + Object.keys(D.SITE.currencies).map(function (code) { return '<option value="' + code + '"' + (read(D.keys.currency, "USD") === code ? " selected" : "") + ">" + code + " · " + esc(D.SITE.currencies[code].label) + "</option>"; }).join("") + "</select></div>" +
          '<div class="field"><label class="label" for="settings-country">Country</label><select class="select" id="settings-country">' + Object.keys(D.SITE.countries).map(function (code) { return '<option value="' + code + '"' + (read(D.keys.country, "US") === code ? " selected" : "") + ">" + esc(D.SITE.countries[code].label) + "</option>"; }).join("") + "</select></div>" +
          '<div class="field full"><p class="label">Language</p><p class="small muted">English is the default language.</p></div>' +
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
        "</form>" + notice("Requests are reviewed by the seller and support. Refunds are issued as store credit or cash.", "") + "</div>";
    }

    if (id === "delete") {
      return '<div class="panel" style="border-color:#e9c8c8"><div class="panel-head"><h2 style="color:#8f2f2f">Delete account</h2></div>' +
        '<p class="small" style="color:#8f5a5a">This clears the preview data stored in this browser (cart, wishlist, addresses, tickets and reviews). It cannot be undone. In the full app you would also be signed out everywhere and your account closed after an email confirmation.</p>' +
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
      $("#password-form").addEventListener("submit", async function (event) {
        event.preventDefault();
        var user = D.currentUser();
        var email = user && user.email ? String(user.email).trim().toLowerCase() : "";
        var current = $("#pw-current").value;
        var next = $("#pw-new").value;
        var confirm = $("#pw-confirm").value;
        if (!email) { toast("Please sign in again."); return; }
        if (!current) { toast("Enter your current password."); return; }
        var policy = D.passwordPolicyProblem ? D.passwordPolicyProblem(next, email) : "";
        if (!policy && (next.length < 8 || !/[A-Za-z]/.test(next) || !/\d/.test(next))) policy = "Use at least 8 characters with a letter and a number.";
        if (policy) { toast(policy); return; }
        if (next !== confirm) { toast("Those passwords don't match."); return; }
        var form = this;
        var button = form.querySelector('button[type="submit"]');
        var idle = button ? button.textContent : "";
        if (button) { button.disabled = true; button.textContent = "Updating…"; }
        try {
          var account = D.accountFor ? D.accountFor(email) : null;
          if (account && account.passwordHash) {
            var valid = D.verifyPasswordHash ? await D.verifyPasswordHash(current, account.passwordHash) : false;
            if (!valid) { toast("Your current password is incorrect."); return; }
          } else {
            toast("For security, use Forgot password to set a new password for this account.");
            return;
          }
          var saved = D.setAccountPassword ? await D.setAccountPassword(email, next) : null;
          if (!saved) { toast("Couldn't update the password. Please try again."); return; }
          toast("Password updated.");
          form.reset();
        } catch (error) {
          toast("Couldn't update the password. Please try again.");
        } finally {
          if (button) { button.disabled = false; button.textContent = idle || "Update password"; }
        }
      });
      $("#two-factor").addEventListener("change", function () {
        var settings = read(SETTINGS_KEY, {});
        write(SETTINGS_KEY, Object.assign({}, settings, { twoFactor: this.checked }));
        toast(this.checked ? "Two-factor authentication enabled." : "Two-factor authentication disabled.");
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
        toast("Data cleared.");
        location.href = "index.html";
      });
    }
  }

  function renderPanel(id) {
    var mount = $("#account-panel");
    if (!mount) return;
    try {
      mount.innerHTML = accountPanel(id);
    } catch (err) {
      console.error("Account panel render error:", err);
      mount.innerHTML = '<div class="panel"><div class="empty-mini">This section could not load. Please refresh.</div></div>';
    }
    $$("[data-account-panel]").forEach(function (link) {
      if (link.dataset.accountPanel === id) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    try { wireAccountPanel(id); } catch (err) { console.error("Account panel wire error:", err); }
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
    var liveAccountRefresh = function () {
      var active = document.activeElement;
      var mount = $("#account-panel");
      var restoreFocusId = "", restoreValue = null, restoreSelStart = null, restoreSelEnd = null;
      if (mount && active && mount.contains(active)) {
        var tag = (active.tagName || "").toLowerCase();
        if (tag === "input" || tag === "textarea" || tag === "select") {
          var activeValue = String(active.value === undefined ? "" : active.value);
          var isChatReply = active.id === "message-input";
          if (activeValue !== "" && !isChatReply) return;
          if (active.id) {
            restoreFocusId = active.id;
            restoreValue = activeValue;
            try { restoreSelStart = active.selectionStart; restoreSelEnd = active.selectionEnd; } catch (e) {}
          }
        }
      }
      var next = (location.hash || "#overview").slice(1);
      if (!PANEL_TITLES[next]) next = "overview";
      // Keep the sidebar in step with role/approval changes coming from sync
      // (e.g. "Become a seller" switching to "Seller dashboard").
      var accountRoot = $("#account-content") || document;
      var oldSide = accountRoot.querySelector(".dash-side");
      if (oldSide) {
        var holder = document.createElement("div");
        holder.innerHTML = accountSidebar(next);
        var nextSide = holder.firstElementChild;
        if (nextSide && oldSide.textContent !== nextSide.textContent) oldSide.parentNode.replaceChild(nextSide, oldSide);
      }
      renderPanel(next);
      if (restoreFocusId) {
        var again = document.getElementById(restoreFocusId);
        if (again && mount && mount.contains(again)) {
          try {
            if (restoreValue !== null && typeof again.value === "string") again.value = restoreValue;
            again.focus();
            if (restoreSelStart !== null && typeof again.setSelectionRange === "function") again.setSelectionRange(restoreSelStart, restoreSelEnd);
          } catch (e) {}
        }
      }
    };
    var accountRefreshTimer = null;
    var queueAccountRefresh = function () {
      if (accountRefreshTimer) return;
      accountRefreshTimer = setTimeout(function () { accountRefreshTimer = null; liveAccountRefresh(); }, 30);
    };
    window.addEventListener("storage", function (event) {
      if (!event || !event.key) return;
      if (String(event.key).indexOf("dollarama-preview-") !== 0) return;
      queueAccountRefresh();
    });
    // Instant refresh when the backend pulls new data (orders, returns, chat…).
    window.addEventListener("drm:sync", function () { queueAccountRefresh(); });
    window.addEventListener("drm:sync-ready", function () { liveAccountRefresh(); });
    // Slow safety net only; realtime events above drive the live updates.
    setInterval(function () {
      if (document.hidden) return;
      liveAccountRefresh();
    }, 15000);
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
      '<div class="doc-hero"><p class="eyebrow">Updates</p><h1 class="display">Notifications</h1><p>Order, payment, shipping, support and offer updates.</p></div>' +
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
    var notifRefreshTimer = null;
    var queueNotifRefresh = function () {
      if (notifRefreshTimer) return;
      notifRefreshTimer = setTimeout(function () { notifRefreshTimer = null; render(); }, 30);
    };
    window.addEventListener("storage", function (event) {
      if (event && String(event.key || "").indexOf("dollarama-preview-") === 0) queueNotifRefresh();
    });
    window.addEventListener("drm:sync", function () { queueNotifRefresh(); });
    window.addEventListener("drm:sync-ready", function () { render(); });
    render();
  }

  /* ══════════════════════════════════════════════════
     Messages page
     ══════════════════════════════════════════════════ */
  function renderMessagesPage() {
    var mount = $("#messages-content");
    if (!mount) return;

    function chatIdentity() {
      var user = D.currentUser();
      if (user && user.email) return { thread: String(user.email).toLowerCase(), name: user.name || user.email, email: String(user.email).toLowerCase() };
      var guest = read("dollarama-preview-chat-guest", null);
      if (!guest || !guest.id) {
        guest = { id: "guest-" + Math.random().toString(36).slice(2, 8), name: "Guest shopper", email: "" };
        try { localStorage.setItem("dollarama-preview-chat-guest", JSON.stringify(guest)); } catch (e) {}
      }
      return { thread: String(guest.id), name: guest.name || "Guest shopper", email: "" };
    }
    function storeList() {
      var byKey = {};
      var list = [];
      function add(entry) {
        if (!entry || !entry.key || byKey[entry.key]) return;
        byKey[entry.key] = entry;
        list.push(entry);
      }
      var marketplace = typeof D.marketplaceStores === "function" ? D.marketplaceStores() : [];
      marketplace.forEach(function (store) {
        var sellerEmail = String(store.sellerEmail || store.ownerEmail || "").trim().toLowerCase();
        add({
          key: sellerEmail || String(store.slug || store.name || "store"),
          name: store.name || "Store",
          slug: store.slug || "",
          hue: store.hue || 45,
          emoji: store.emoji || (String(store.name || "S").trim().slice(0, 2).toUpperCase()),
          sellerEmail: sellerEmail,
          source: store.source || "static"
        });
      });
      D.PRODUCTS.forEach(function (product) {
        add({
          key: String(product.storeSlug || product.store),
          name: product.store,
          slug: product.storeSlug,
          hue: product.hue || 45,
          emoji: product.emoji || "S",
          sellerEmail: "",
          source: "static"
        });
      });
      return list;
    }

    var stores = storeList();
    var byKey = {};
    stores.forEach(function (store) { byKey[store.key] = store; });
    var requested = String(new URLSearchParams(location.search).get("seller") || "").trim().toLowerCase();
    var activeKey = "";
    var userPickedThread = false;
    function requestedStoreKey() {
      if (!requested) return "";
      if (byKey[requested]) return requested;
      var byEmail = stores.find(function (store) { return store.sellerEmail === requested; });
      if (byEmail) return byEmail.key;
      var bySlug = stores.find(function (store) { return String(store.slug || "").toLowerCase() === requested; });
      return bySlug ? bySlug.key : "";
    }
    activeKey = requestedStoreKey();
    if (!activeKey) activeKey = stores[0] ? stores[0].key : "";
    var mobileShowThread = !!requested;

    function messageList(store) {
      if (!store) return [];
      if (store.sellerEmail && typeof D.readSellerMessages === "function") {
        var list = D.readSellerMessages(store.sellerEmail);
        var who = chatIdentity();
        return (Array.isArray(list) ? list : []).filter(function (message) {
          return message && String(message.thread || "") === who.thread;
        });
      }
      // Static catalogue stores keep a local, per-customer thread.
      return read(LOCAL_MESSAGES_KEY, []).filter(function (message) { return message && message.sellerSlug === store.slug; });
    }
    function writeMessage(store, message) {
      if (!store) return false;
      if (store.sellerEmail && typeof D.readSellerMessages === "function" && typeof D.writeSellerMessages === "function") {
        var list = D.readSellerMessages(store.sellerEmail);
        list = Array.isArray(list) ? list.slice() : [];
        list.push(message);
        var ok = D.writeSellerMessages(store.sellerEmail, list);
        return ok !== false;
      }
      var local = read(LOCAL_MESSAGES_KEY, []);
      local.push(message);
      return write(LOCAL_MESSAGES_KEY, local) !== false;
    }
    var pulledStoreKey = "";
    function syncActiveStore() {
      var store = byKey[activeKey];
      if (!store || !store.sellerEmail || !window.DRM_BACKEND || !window.DRM_BACKEND.pullKeys) return;
      var key = (typeof D.sellerMessageKey === "function")
        ? D.sellerMessageKey(store.sellerEmail)
        : ("dollarama-preview-seller-messages@@" + store.sellerEmail);
      if (key === pulledStoreKey) return;
      pulledStoreKey = key;
      window.DRM_BACKEND.pullKeys([key]).catch(function () {});
    }

    function render() {
      stores = storeList();
      byKey = {};
      stores.forEach(function (store) { byKey[store.key] = store; });
      if (requested && !userPickedThread) {
        // Seller store data may arrive a moment after this page first renders
        // (e.g. a direct link on a fresh browser). Keep resolving the requested
        // seller on every live refresh until the customer picks a thread.
        var reqKey = requestedStoreKey();
        if (reqKey) activeKey = reqKey;
      }
      if (!activeKey || !byKey[activeKey]) activeKey = stores[0] ? stores[0].key : "";
      var activeStore = byKey[activeKey] || { name: "Store", emoji: "S", hue: 45, key: "", slug: "", sellerEmail: "" };
      var who = chatIdentity();
      var thread = messageList(activeStore);
      var isNarrow = false;
      try { isNarrow = window.matchMedia("(max-width: 760px)").matches; } catch (e) {}
      var storeBackHref = "shop.html?q=" + encodeURIComponent(activeStore.name || "");
      var fromSellerLink = !!requested;
      mount.innerHTML =
        '<div class="doc-hero"><p class="eyebrow">Talk to a seller</p><h1 class="display">Messages</h1><p>See who you messaged and which seller replied.</p></div>' +
        '<div class="admin-chat-layout customer-message-layout' + (mobileShowThread && isNarrow ? " mobile-show-thread" : "") + '">' +
          '<div class="thread-list" aria-label="Stores">' + stores.slice(0, 30).map(function (store) {
            var msgs = messageList(store);
            var last = msgs.slice(-1)[0];
            var snippet = last ? String(last.body || (last.image ? "Photo" : "")).replace(/\s+/g, " ").trim().slice(0, 48) : "Start a conversation";
            var hasReply = msgs.some(function (m) { return m && (m.role === "seller" || m.role === "admin"); });
            var lastFromSeller = !!(last && last.role === "seller");
            var lastFromSupport = !!(last && last.role === "admin");
            return '<button type="button" class="thread-item' + (store.key === activeKey ? " active" : "") + '" data-thread="' + esc(store.key) + '">' +
              '<span class="seller-avatar" style="--hue:' + (store.hue || 45) + ';width:2.2rem;height:2.2rem;font-size:.9rem;flex:0 0 2.2rem">' + esc(String(store.emoji || "S").slice(0, 2)) + '</span>' +
              '<span style="min-width:0;flex:1"><strong style="font-size:.82rem">' + esc(store.name) + '</strong><span>' + esc((lastFromSeller ? "Seller: " : (lastFromSupport ? "Support: " : (last ? "You: " : ""))) + snippet) + "</span></span>" +
              (hasReply ? '<span class="badge badge-green" style="margin-left:auto">Replied</span>' : '') +
              '</button>';
          }).join("") + "</div>" +
          '<div class="chat-window customer-chat-window">' +
            '<div class="chat-head customer-chat-head" style="border-radius:1rem 1rem 0 0;gap:.65rem;align-items:center">' +
              '<button type="button" class="btn btn-ghost btn-sm admin-chat-back customer-chat-back" id="msg-back" aria-label="Back" style="padding:.35rem .55rem;font-weight:700">' + icon("arrow-left", 16) + ' <span>Back</span></button>' +
              '<span class="seller-avatar seller-chat-logo" style="--hue:' + (activeStore.hue || 45) + '" aria-hidden="true">' + esc(String(activeStore.emoji || "S").slice(0, 2)) + '</span>' +
              '<div style="min-width:0;flex:1">' +
                '<strong style="display:block;font-size:1rem;line-height:1.2;font-weight:800;color:#fff">' + esc(activeStore.name) + '</strong>' +
                '<span style="display:block;font-size:.72rem;opacity:.92;margin-top:.12rem">We typically reply in minutes</span>' +
              '</div>' +
            "</div>" +
            '<div class="chat-log" id="message-log">' + (thread.length ? thread.map(function (message) {
              var fromSeller = !!(message && message.role === "seller");
              var fromSupport = !!(message && message.role === "admin");
              var mine = !fromSeller && !fromSupport;
              var whoLabel = mine ? "You" : (fromSupport ? "DOLLARAMA Support" : (activeStore.name || "Seller"));
              var body = esc(message.body || "");
              var image = message.image ? '<div style="margin-top:.35rem"><a href="' + esc(message.image) + '" target="_blank" rel="noopener"><img src="' + esc(message.image) + '" alt="Attachment" style="max-width:100%;max-height:10rem;border-radius:.45rem;display:block"></a></div>' : "";
              return '<div class="chat-msg ' + (mine ? "me" : "") + '"' + (fromSupport ? ' style="border-left:3px solid #c79a2e"' : "") + '><div style="font-size:.62rem;opacity:.72;margin-bottom:.15rem">' + esc(whoLabel) + '</div>' + body + image + '<div style="font-size:.6rem;opacity:.72;margin-top:.2rem">' + formatDate(message.date) + "</div></div>";
            }).join("") : '<div class="empty-mini" style="margin:auto">No messages with this store yet. Ask about a product, price, or delivery below.</div>') + "</div>" +
            '<form class="chat-form" id="message-form" style="flex-wrap:wrap;align-items:flex-end">' +
              '<label class="sr-only" for="message-input">Message</label>' +
              '<textarea id="message-input" class="input" rows="2" placeholder="Write a message to ' + esc(activeStore.name) + '..." style="resize:vertical;min-height:2.6rem;max-height:8rem;flex:1 1 12rem"></textarea>' +
              '<div style="display:flex;gap:.35rem;align-items:center">' +
                '<label class="btn btn-outline btn-sm" for="message-attachment" style="cursor:pointer;margin:0;padding:.45rem .65rem;line-height:1;display:inline-flex;align-items:center;gap:.35rem" title="Attach image" aria-label="Attach image">' + icon("paperclip", 16) + '<span class="sr-only">Attach image</span></label>' +
                '<input id="message-attachment" type="file" accept="image/*" style="display:none">' +
                '<button class="btn btn-dark btn-sm" type="submit">' + icon("send", 13) + ' Send</button>' +
              '</div>' +
              '<div id="message-attachment-name" class="small muted" style="width:100%;display:none"></div>' +
            '</form>' +
          '</div>' +
        '</div>';

      var backBtn = $("#msg-back");
      if (backBtn) backBtn.addEventListener("click", function () {
        // Take the user back to the store they came from / are messaging.
        if (activeStore && activeStore.name) {
          window.location.href = "shop.html?q=" + encodeURIComponent(activeStore.name);
          return;
        }
        mobileShowThread = false;
        render();
      });
      $$("[data-thread]").forEach(function (button) {
        button.addEventListener("click", function () {
          activeKey = button.getAttribute("data-thread") || activeKey;
          userPickedThread = true;
          mobileShowThread = true;
          render();
          syncActiveStore();
        });
      });
      var form = $("#message-form");
      var input = $("#message-input");
      var attach = $("#message-attachment");
      var attachName = $("#message-attachment-name");
      if (attach && attachName) attach.addEventListener("change", function () {
        var file = attach.files && attach.files[0];
        if (file) { attachName.textContent = "Attachment: " + file.name; attachName.style.display = "block"; }
        else { attachName.textContent = ""; attachName.style.display = "none"; }
      });
      if (input) input.addEventListener("keydown", function (event) {
        if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); if (form) form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true })); }
      });
      if (form) form.addEventListener("submit", function (event) {
        event.preventDefault();
        var text = String((input && input.value) || "").trim();
        var file = attach && attach.files && attach.files[0];
        if (text.length < 2 && !file) return;
        var identity = chatIdentity();
        function send(imageData) {
          var msg = {
            id: "m-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7),
            thread: identity.thread,
            sellerSlug: activeStore.slug || "",
            sellerEmail: activeStore.sellerEmail || "",
            seller: activeStore.name || "Store",
            role: "customer",
            customerName: identity.name || "Customer",
            customerEmail: identity.email || "",
            body: text,
            image: imageData || "",
            date: new Date().toISOString(),
            readBySeller: false
          };
          if (!writeMessage(activeStore, msg)) {
            toast("Could not send your message — this device's storage is full. Free up space and try again.");
            return;
          }
          if (input) input.value = "";
          if (attach) attach.value = "";
          if (attachName) { attachName.textContent = ""; attachName.style.display = "none"; }
          mobileShowThread = true;
          render();
          toast("Message sent to " + (activeStore.name || "seller") + ".");
        }
        if (file && /^image\//.test(file.type)) {
          var reader = new FileReader();
          reader.onload = function () { send(String(reader.result || "")); };
          reader.onerror = function () { send(""); };
          reader.readAsDataURL(file);
        } else {
          send("");
        }
      });
      var log = $("#message-log");
      if (log) log.scrollTop = log.scrollHeight;
    }

    var msgRefreshTimer = null;
    var queueMsgRefresh = function () {
      if (msgRefreshTimer) return;
      msgRefreshTimer = setTimeout(function () {
        msgRefreshTimer = null;
        var input = $("#message-input");
        var draft = null, active = false, selStart = null, selEnd = null;
        if (input && document.activeElement === input) {
          active = true;
          draft = input.value;
          try { selStart = input.selectionStart; selEnd = input.selectionEnd; } catch (e) {}
        }
        render();
        syncActiveStore();
        if (draft !== null) {
          var again = $("#message-input");
          if (again) {
            again.value = draft;
            if (active) {
              try { again.focus(); again.setSelectionRange(selStart, selEnd); } catch (e) {}
            }
          }
        }
      }, 30);
    };
    window.addEventListener("storage", function (event) {
      if (event && String(event.key || "").indexOf("dollarama-preview-") === 0) queueMsgRefresh();
    });
    window.addEventListener("drm:sync", function () { queueMsgRefresh(); });
    window.addEventListener("drm:sync-ready", function () { queueMsgRefresh(); });
    render();
    syncActiveStore();
  }

  /* ════════════════════════════════════════════════
     Boot
     ════════════════════════════════════════════════ */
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
