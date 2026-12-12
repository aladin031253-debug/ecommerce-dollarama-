/* DOLLARAMA static preview: admin dashboard. */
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
  var APPLICATION_KEY = "dollarama-preview-seller-application";
  var TICKETS_KEY = "dollarama-preview-tickets";
  var ORDER_STATUS_KEY = "dollarama-preview-order-status";
  var ORDER_FLOW = ["placed", "payment_confirmed", "processing", "packed", "shipped", "out_for_delivery", "delivered"];

  function productById(id) { return D.PRODUCTS.find(function (product) { return product.id === Number(id); }); }
  function allOrders() { return read("dollarama-preview-orders", []).concat(window.DEMO_ORDERS || []); }
  function orderTotal(order) {
    if (typeof order.total === "number") return order.total;
    return (order.items || []).reduce(function (sum, item) {
      var product = productById(item.productId);
      return sum + (product ? product.price * item.qty : 0);
    }, 0);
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

  function seedState() {
    var orders = allOrders().map(function (order) {
      return Object.assign({}, order, { adminStatus: order.status });
    });
    var reviews = (window.REVIEWS || []).map(function (review, index) {
      var product = productById(review.productId);
      return {
        id: index + 1, product: product ? product.name : "Product", author: review.author,
        rating: review.rating, body: review.body, status: "published", date: review.date
      };
    });
    var tickets = read(TICKETS_KEY, []).map(function (ticket) {
      return { id: ticket.id, number: ticket.number, subject: ticket.subject, customer: ticket.name, status: ticket.status, priority: "normal", date: ticket.date };
    });
    tickets.push({ id: 9001, number: "TKT-9000001", subject: "Parcel marked delivered but missing", customer: "Maya Rivera", status: "open", priority: "high", date: "2026-12-09T10:20:00.000Z" });
    tickets.push({ id: 9002, number: "TKT-9000002", subject: "Refund not showing on my card", customer: "Daniel Kim", status: "pending", priority: "normal", date: "2026-12-07T15:05:00.000Z" });

    return {
      version: 1,
      customers: (window.SAMPLE_USERS || []).map(function (user) { return Object.assign({}, user); }),
      applications: (window.SELLER_APPLICATIONS || []).map(function (application) { return Object.assign({}, application); }),
      products: D.PRODUCTS.map(function (product) {
        return { id: product.id, name: product.name, store: product.store, price: product.price, stock: product.stock, status: "active", featured: false };
      }),
      orders: orders,
      payouts: [
        { id: 1, store: "NovaTech Electronics", amount: 118000, status: "requested", date: "2026-12-10", method: "bank_transfer" },
        { id: 2, store: "Hearth & Home", amount: 86000, status: "processing", date: "2026-12-08", method: "paypal" },
        { id: 3, store: "GlowLab Beauty", amount: 42000, status: "paid", date: "2026-11-20", method: "bank_transfer" }
      ],
      refunds: [
        { id: 1, order: "DRM-2026-1005", customer: "Jordan Blake", amount: 17998, kind: "return", status: "requested", reason: "Wrong size", date: "2026-10-28" },
        { id: 2, order: "DRM-2026-1004", customer: "Jordan Blake", amount: 12900, kind: "refund", status: "refunded", reason: "Cancelled before shipping", date: "2026-11-03" }
      ],
      coupons: D.COUPONS.map(function (coupon, index) {
        return Object.assign({}, coupon, { id: index + 1, active: true, used: [38, 12, 21, 6, 9][index] || 0 });
      }),
      categories: D.CATEGORIES.map(function (category) {
        var count = D.PRODUCTS.filter(function (product) { return product.categorySlug === category.slug; }).length;
        return { slug: category.slug, name: category.name, emoji: category.emoji, children: category.children.length, products: count, active: true };
      }),
      reviews: reviews,
      reports: [
        { id: 1, type: "Review", target: "Review on Galaxy Guardian Figure", reason: "Inappropriate language", details: "Contains personal information about another customer.", status: "open", date: "2026-12-10" },
        { id: 2, type: "Product", target: "TrailForge 40L Hiking Backpack", reason: "Suspected counterfeit", details: "Packaging looks different from the official product photos.", status: "open", date: "2026-12-08" }
      ],
      tickets: tickets,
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
      logs: [
        { action: "Demo marketplace state loaded", entity: "system", actor: "system", date: "2026-12-13T08:00:00.000Z" }
      ]
    };
  }

  var state = read(STATE_KEY, null);
  if (!state || state.version !== 1) {
    state = seedState();
    write(STATE_KEY, state);
  }
  // Pick up orders, tickets and seller applications created elsewhere since the last visit.
  state.orders = allOrders().map(function (order) {
    var existing = state.orders.find(function (item) { return item.number === order.number; });
    return Object.assign({}, order, { adminStatus: existing ? existing.adminStatus : order.status });
  });
  read(TICKETS_KEY, []).forEach(function (ticket) {
    if (!state.tickets.some(function (item) { return item.id === ticket.id; })) {
      state.tickets.push({ id: ticket.id, number: ticket.number, subject: ticket.subject, customer: ticket.name, status: ticket.status, priority: "normal", date: ticket.date });
    }
  });
  var localApplication = read(APPLICATION_KEY, null);
  if (localApplication && !state.applications.some(function (item) { return item.store === localApplication.store; })) {
    state.applications.push({
      id: 900, store: localApplication.store, applicant: localApplication.name, email: localApplication.email,
      country: localApplication.country, type: localApplication.type, status: localApplication.status,
      date: localApplication.date, description: localApplication.description
    });
  }
  write(STATE_KEY, state);
  function save() { write(STATE_KEY, state); }
  function log(action, entity) {
    state.logs.unshift({ action: action, entity: entity || "marketplace", actor: "Alex Admin", date: new Date().toISOString() });
    state.logs = state.logs.slice(0, 60);
  }

  var GROUPS = [
    { title: "Overview", items: [["overview", "Dashboard", "home"]] },
    { title: "Marketplace", items: [["customers", "Customers", "users"], ["sellers", "Sellers & applications", "store"], ["products", "Products", "box"], ["orders", "Orders", "package"], ["reviews", "Reviews", "star"], ["reports", "Reports", "alert"]] },
    { title: "Finance", items: [["payouts", "Seller payouts", "wallet"], ["refunds", "Refunds & returns", "refresh"], ["coupons", "Coupons", "tag"]] },
    { title: "Content", items: [["categories", "Categories", "grid"], ["pages", "Pages & policies", "file"], ["faqs", "FAQs", "info"], ["banners", "Banners", "megaphone"], ["newsletter", "Newsletter", "mail"]] },
    { title: "Support", items: [["support", "Support tickets", "help"]] },
    { title: "System", items: [["settings", "Settings", "settings"], ["audit", "Audit logs", "list"]] }
  ];
  var TITLES = {};
  GROUPS.forEach(function (group) { group.items.forEach(function (item) { TITLES[item[0]] = item[1]; }); });

  function sidebar(active) {
    var pending = state.applications.filter(function (application) { return application.status === "pending"; }).length;
    var openTickets = state.tickets.filter(function (ticket) { return ticket.status === "open" || ticket.status === "pending"; }).length;
    var openReports = state.reports.filter(function (report) { return report.status === "open"; }).length;
    return '<aside class="dash-side" aria-label="Admin">' +
      '<div class="dash-side-user" style="background:var(--charcoal);border-radius:.7rem;padding:.6rem"><span class="avatar" style="background:var(--yellow);color:var(--charcoal)">AA</span><div><p style="color:var(--cream)">Alex Admin</p><span style="color:rgba(255,253,245,.6)">Administrator</span></div></div>' +
      GROUPS.map(function (group) {
        return '<div class="dash-side-group"><p>' + group.title + "</p>" + group.items.map(function (item) {
          var count = item[0] === "sellers" ? pending : item[0] === "support" ? openTickets : item[0] === "reports" ? openReports : 0;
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
    return (limit ? orders.slice(0, limit) : orders).map(function (order) {
      return "<tr><td><span class=\"cell-main\">" + esc(order.number) + '</span><span class="cell-sub">' + esc(order.customer ? order.customer.name : "Customer") + "</span></td>" +
        "<td>" + formatDate(order.date) + "</td><td>" + money(orderTotal(order)) + "</td><td>" + badge(order.adminStatus || order.status) + "</td>" +
        '<td><a class="btn btn-ghost btn-sm" href="track.html?order=' + encodeURIComponent(order.number) + '">View</a></td></tr>';
    }).join("");
  }

  function panel(id) {
    var customers = state.customers;
    var activeSellers = new Set(state.products.map(function (product) { return product.store; })).size;
    var revenue = state.orders.reduce(function (sum, order) { return sum + orderTotal(order); }, 0);

    if (id === "overview") {
      return stats([
        ["Customers", customers.filter(function (user) { return user.role === "customer"; }).length, "users"],
        ["Active sellers", activeSellers, "store"],
        ["Orders", state.orders.length, "package"],
        ["Gross revenue", money(revenue), "chart"],
        ["Commission", money(Math.round(revenue * 0.1)), "wallet"],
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
        notice("Preview admin dashboard: every action is saved in this browser and does not change the public HTML pages.", "");
    }

    if (id === "customers") {
      return '<div class="panel"><div class="panel-head"><h2>Customers &amp; accounts</h2><p>' + customers.length + " accounts</p></div>" +
        '<div class="field" style="max-width:22rem">' + icon("search", 14) + '<label class="sr-only" for="admin-user-search">Search users</label><input class="input" id="admin-user-search" placeholder="Search name or email…" style="padding-left:2.2rem"></div>' +
        '<div class="table-wrap" style="margin-top:.6rem"><table class="data-table" id="admin-users-table"><thead><tr><th>Account</th><th>Role</th><th>Orders</th><th>Spent</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
        customers.map(function (user) {
          return '<tr data-user-row="' + esc((user.name + " " + user.email).toLowerCase()) + '"><td><span class="cell-main">' + esc(user.name) + '</span><span class="cell-sub">' + esc(user.email) + " · joined " + formatDate(user.joined) + "</span></td>" +
            "<td>" + badge(user.role, "badge-yellow") + "</td><td>" + user.orders + "</td><td>" + money(user.spent) + "</td>" +
            "<td>" + badge(user.status, user.status === "active" ? "badge-green" : "badge-yellow") + "</td>" +
            '<td><button type="button" class="btn btn-ghost btn-sm" data-user="' + user.id + '">' + (user.status === "active" ? "Suspend" : "Activate") + "</button></td></tr>";
        }).join("") + "</tbody></table></div>" +
        notice("Suspending an account would revoke sessions immediately in the full app. Here it only changes the preview state.", "") + "</div>";
    }

    if (id === "sellers") {
      return '<div class="panel"><div class="panel-head"><h2>Seller applications</h2><p>' + state.applications.filter(function (a) { return a.status === "pending"; }).length + " waiting</p></div>" +
        state.applications.map(function (application) {
          return '<article class="address-card" style="margin-bottom:.5rem"><div style="display:flex;flex-wrap:wrap;gap:.5rem;align-items:start"><div style="flex:1;min-width:12rem"><p style="font-weight:800">' + esc(application.store) + " " + badge(application.status, application.status === "approved" ? "badge-green" : application.status === "pending" ? "badge-yellow" : "badge-yellow") + "</p>" +
            '<p class="muted">' + esc(application.applicant) + " · " + esc(application.email) + " · " + esc(application.country) + " · " + esc(application.type) + "</p>" +
            "<p>" + esc(application.description) + "</p><p class=\"small muted\">Submitted " + formatDate(application.date) + "</p></div>" +
            (application.status === "pending" ? '<div class="pill-row"><button class="btn btn-dark btn-sm" data-application="' + application.id + '" data-application-action="approved">Approve</button><button class="btn btn-outline btn-sm" data-application="' + application.id + '" data-application-action="rejected">Reject</button></div>' : "") + "</div></article>";
        }).join("") + "</div>" +
        '<div class="panel"><div class="panel-head"><h2>Active stores</h2><p>' + activeSellers + " stores in the catalogue</p></div><div class=\"mini-grid\">" +
        Array.from(new Set(state.products.map(function (product) { return product.store; }))).map(function (store) {
          var count = state.products.filter(function (product) { return product.store === store; }).length;
          return '<div class="mini-card"><h3>' + esc(store) + "</h3><p>" + count + " product" + (count === 1 ? "" : "s") + "</p></div>";
        }).join("") + "</div></div>";
    }

    if (id === "products") {
      return '<div class="panel"><div class="panel-head"><h2>Product moderation</h2><p>' + state.products.length + " listings</p></div>" +
        '<div class="field" style="max-width:22rem">' + icon("search", 14) + '<label class="sr-only" for="admin-product-search">Search products</label><input class="input" id="admin-product-search" placeholder="Search product or store…" style="padding-left:2.2rem"></div>' +
        '<div class="table-wrap" style="margin-top:.6rem"><table class="data-table"><thead><tr><th>Product</th><th>Store</th><th>Price</th><th>Stock</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
        state.products.map(function (product) {
          return '<tr data-product-row="' + esc((product.name + " " + product.store).toLowerCase()) + '"><td><span class="cell-main">' + esc(product.name) + "</span></td><td>" + esc(product.store) + "</td><td>" + money(product.price) + "</td><td>" + product.stock + "</td>" +
            "<td>" + (product.featured ? badge("featured", "badge-yellow") + " " : "") + badge(product.status, product.status === "active" ? "badge-green" : "badge-yellow") + "</td>" +
            '<td><div class="table-actions"><button class="btn btn-ghost btn-sm" data-product="' + product.id + '" data-product-action="feature">' + (product.featured ? "Unfeature" : "Feature") + '</button><button class="btn btn-ghost btn-sm" data-product="' + product.id + '" data-product-action="archive">Archive</button></div></td></tr>';
        }).join("") + "</tbody></table></div></div>";
    }

    if (id === "orders") {
      return '<div class="panel"><div class="panel-head"><h2>Order management</h2><p>Changes appear on the tracking page too.</p></div>' +
        '<div class="table-wrap"><table class="data-table"><thead><tr><th>Order</th><th>Customer</th><th>Date</th><th>Total</th><th>Status</th><th>Update</th></tr></thead><tbody>' +
        state.orders.map(function (order) {
          return '<tr><td><span class="cell-main">' + esc(order.number) + '</span><span class="cell-sub">' + (order.items || []).reduce(function (s, i) { return s + i.qty; }, 0) + " items</span></td>" +
            "<td>" + esc(order.customer ? order.customer.name : "Customer") + "</td><td>" + formatDate(order.date) + "</td><td>" + money(orderTotal(order)) + "</td>" +
            "<td>" + badge(order.adminStatus || order.status) + "</td>" +
            '<td><div class="table-actions"><select class="select select-sm" data-order-select="' + esc(order.number) + '">' + ORDER_FLOW.concat(["cancelled", "refunded"]).map(function (status) {
              return '<option value="' + status + '"' + ((order.adminStatus || order.status) === status ? " selected" : "") + ">" + status.replace(/_/g, " ") + "</option>";
            }).join("") + '</select><button class="btn btn-outline btn-sm" data-order-save="' + esc(order.number) + '">Save</button></div></td></tr>';
        }).join("") + "</tbody></table></div></div>";
    }

    if (id === "payouts") {
      return stats([["Requested", money(state.payouts.filter(function (p) { return p.status === "requested"; }).reduce(function (s, p) { return s + p.amount; }, 0)), "wallet"],
        ["Processing", money(state.payouts.filter(function (p) { return p.status === "processing"; }).reduce(function (s, p) { return s + p.amount; }, 0)), "clock"],
        ["Paid", money(state.payouts.filter(function (p) { return p.status === "paid"; }).reduce(function (s, p) { return s + p.amount; }, 0)), "check-circle"]]) +
        '<div class="panel" style="margin-top:.7rem"><div class="panel-head"><h2>Seller payouts</h2></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Store</th><th>Amount</th><th>Method</th><th>Status</th><th>Requested</th><th>Actions</th></tr></thead><tbody>' +
        state.payouts.map(function (payout) {
          return "<tr><td>" + esc(payout.store) + "</td><td>" + money(payout.amount) + "</td><td>" + esc(payout.method.replace(/_/g, " ")) + "</td><td>" + badge(payout.status, payout.status === "paid" ? "badge-green" : "badge-yellow") + "</td><td>" + formatDate(payout.date) + "</td>" +
            '<td><div class="table-actions">' + (payout.status !== "paid" ? '<button class="btn btn-outline btn-sm" data-payout="' + payout.id + '" data-payout-action="paid">Mark paid</button><button class="btn btn-ghost btn-sm" data-payout="' + payout.id + '" data-payout-action="rejected">Decline</button>' : "") + "</div></td></tr>";
        }).join("") + "</tbody></table></div></div>";
    }

    if (id === "refunds") {
      return '<div class="panel"><div class="panel-head"><h2>Refunds &amp; returns</h2><p>' + state.refunds.filter(function (r) { return r.status === "requested"; }).length + " waiting</p></div>" +
        '<div class="table-wrap"><table class="data-table"><thead><tr><th>Order</th><th>Customer</th><th>Amount</th><th>Reason</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
        state.refunds.map(function (refund) {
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

    if (id === "support") {
      return '<div class="panel"><div class="panel-head"><h2>Support tickets</h2><p>' + state.tickets.length + " tickets</p></div>" +
        '<div class="table-wrap"><table class="data-table"><thead><tr><th>Ticket</th><th>Customer</th><th>Status</th><th>Priority</th><th>Opened</th><th>Actions</th></tr></thead><tbody>' +
        state.tickets.map(function (ticket) {
          return "<tr><td><span class=\"cell-main\">" + esc(ticket.number) + '</span><span class="cell-sub">' + esc(ticket.subject) + "</span></td><td>" + esc(ticket.customer) + "</td><td>" + badge(ticket.status, ticket.status === "open" ? "badge-yellow" : ticket.status === "pending" ? "badge-yellow" : "badge-green") + "</td><td>" + esc(ticket.priority) + "</td><td>" + formatDate(ticket.date) + "</td>" +
            '<td><div class="table-actions"><a class="btn btn-ghost btn-sm" href="support.html">Open</a>' + (ticket.status !== "closed" ? '<button class="btn btn-outline btn-sm" data-ticket="' + ticket.id + '">Close</button>' : "") + "</div></td></tr>";
        }).join("") + "</tbody></table></div></div>";
    }

    if (id === "pages") {
      var legal = Object.keys(window.LEGAL_DOCS || {});
      var company = Object.keys(window.COMPANY_PAGES || {});
      return '<div class="panel"><div class="panel-head"><h2>Pages &amp; policies</h2><p>Content lives in assets/data.js</p></div>' +
        '<div class="mini-grid">' + legal.concat(company).map(function (slug) {
          var title = (window.LEGAL_DOCS[slug] || window.COMPANY_PAGES[slug]).title;
          return '<div class="mini-card"><h3>' + esc(title) + '</h3><p>' + esc(slug) + '.html</p><a class="link-inline" href="' + slug + '.html">View page</a></div>';
        }).join("") + "</div>" +
        notice("This is a static site. Edit the text in assets/data.js and it updates every page on reload.", "") + "</div>";
    }

    if (id === "faqs") {
      return '<div class="panel"><div class="panel-head"><h2>FAQ entries</h2><p>' + state.faqs.length + " questions</p></div>" +
        state.faqs.slice(0, 40).map(function (faq) {
          return '<div style="display:flex;flex-wrap:wrap;gap:.4rem;align-items:center;padding:.4rem 0;border-bottom:1px solid #f2ecdf"><span style="flex:1;min-width:12rem"><strong style="font-size:.74rem">' + esc(faq.question) + '</strong><br><span class="small muted">' + esc(faq.category) + '</span></span>' + badge(faq.active ? "visible" : "hidden", faq.active ? "badge-green" : "badge-yellow") +
            '<button class="btn btn-ghost btn-sm" data-faq="' + esc(faq.id) + '">' + (faq.active ? "Hide" : "Show") + "</button></div>";
        }).join("") + "</div>";
    }

    if (id === "banners") {
      return '<div class="panel"><div class="panel-head"><h2>Homepage banners</h2></div>' +
        state.banners.map(function (banner) {
          return '<div style="display:flex;flex-wrap:wrap;gap:.5rem;align-items:center;padding:.45rem 0;border-bottom:1px solid #f2ecdf"><span style="flex:1;min-width:12rem;font-size:.76rem;font-weight:600">' + esc(banner.title) + "</span>" + badge(banner.active ? "live" : "hidden", banner.active ? "badge-green" : "badge-yellow") +
            '<button class="btn btn-ghost btn-sm" data-banner="' + banner.id + '">' + (banner.active ? "Hide" : "Publish") + "</button></div>";
        }).join("") + "</div>";
    }

    if (id === "newsletter") {
      var subscribers = read(D.keys.newsletter, []);
      return '<div class="panel"><div class="panel-head"><h2>Newsletter subscribers</h2><p>' + subscribers.length + " saved in this browser</p></div>" +
        (subscribers.length ? '<ul class="mini-grid">' + subscribers.map(function (email) { return '<li class="mini-card"><h3>' + esc(email) + "</h3><p>Subscribed from the footer form.</p></li>"; }).join("") + "</ul>"
          : '<div class="empty-mini">No subscribers on this device yet. Use the footer signup to test it.</div>') + "</div>";
    }

    if (id === "settings") {
      return '<div class="panel"><div class="panel-head"><h2>Marketplace settings</h2><p>Preview values, saved locally.</p></div>' +
        '<form id="admin-settings-form" class="form-grid">' +
          '<div class="field"><label class="label" for="admin-site-name">Site name</label><input class="input" id="admin-site-name" value="' + esc(state.settings.site_name) + '"></div>' +
          '<div class="field"><label class="label" for="admin-tagline">Tagline</label><input class="input" id="admin-tagline" value="' + esc(state.settings.tagline) + '"></div>' +
          '<div class="field"><label class="label" for="admin-support-email">Support email</label><input class="input" id="admin-support-email" type="email" value="' + esc(state.settings.support_email) + '"></div>' +
          '<div class="field"><label class="label" for="admin-commission">Default commission (%)</label><input class="input" id="admin-commission" inputmode="numeric" value="' + state.settings.commission + '"></div>' +
          '<div class="full"><button class="btn btn-dark btn-sm" type="submit">Save settings</button></div>' +
        "</form>" + notice("The static pages read their copy from assets/data.js, so these settings are stored for the admin preview only.", "") + "</div>";
    }

    if (id === "audit") {
      return '<div class="panel"><div class="panel-head"><h2>Audit logs</h2><p>Newest first</p></div><div class="timeline">' +
        state.logs.map(function (entry) {
          return '<div class="timeline-item done"><span class="timeline-dot"></span><div><p>' + esc(entry.action) + ' <span class="muted">· ' + esc(entry.entity) + "</span></p><span>" + esc(entry.actor) + " · " + formatDateTime(entry.date) + "</span></div></div>";
        }).join("") + "</div></div>";
    }

    return '<div class="empty-mini">Section not available.</div>';
  }

  function renderPanel(id) {
    var mount = $("#admin-panel");
    if (!mount) return;
    mount.innerHTML = panel(id);
    $$("[data-admin-panel]").forEach(function (link) {
      if (link.dataset.adminPanel === id) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    wire(id);
    D.reveal(mount);
  }

  function wire(id) {
    function refresh() { save(); renderPanel(id); }

    $$("[data-user]").forEach(function (button) {
      button.addEventListener("click", function () {
        state.customers = state.customers.map(function (user) {
          return user.id === Number(button.dataset.user) ? Object.assign({}, user, { status: user.status === "active" ? "suspended" : "active" }) : user;
        });
        log("Customer account status changed", "user #" + button.dataset.user);
        refresh();
      });
    });
    var userSearch = $("#admin-user-search");
    if (userSearch) userSearch.addEventListener("input", function () {
      var query = userSearch.value.trim().toLowerCase();
      $$("[data-user-row]").forEach(function (row) { row.hidden = query && row.dataset.userRow.indexOf(query) === -1; });
    });
    var productSearch = $("#admin-product-search");
    if (productSearch) productSearch.addEventListener("input", function () {
      var query = productSearch.value.trim().toLowerCase();
      $$("[data-product-row]").forEach(function (row) { row.hidden = query && row.dataset.productRow.indexOf(query) === -1; });
    });

    $$("[data-application]").forEach(function (button) {
      button.addEventListener("click", function () {
        var status = button.dataset.applicationAction;
        state.applications = state.applications.map(function (application) {
          return application.id === Number(button.dataset.application) ? Object.assign({}, application, { status: status }) : application;
        });
        var local = read(APPLICATION_KEY, null);
        if (local && status === "approved") { local.status = "approved"; write(APPLICATION_KEY, local); }
        if (local && status === "rejected") { local.status = "rejected"; local.note = "Rejected in the admin preview."; write(APPLICATION_KEY, local); }
        log("Seller application " + status, "application #" + button.dataset.application);
        toast("Application " + status + ".");
        refresh();
      });
    });

    $$("[data-product]").forEach(function (button) {
      button.addEventListener("click", function () {
        var action = button.dataset.productAction;
        state.products = state.products.map(function (product) {
          if (product.id !== Number(button.dataset.product)) return product;
          return action === "feature" ? Object.assign({}, product, { featured: !product.featured }) : Object.assign({}, product, { status: "archived" });
        });
        log(action === "feature" ? "Product feature toggled" : "Product archived", "product #" + button.dataset.product);
        refresh();
      });
    });

    $$("[data-order-save]").forEach(function (button) {
      button.addEventListener("click", function () {
        var number = button.dataset.orderSave;
        var select = $("[data-order-select='" + number + "']");
        var status = select ? select.value : "processing";
        state.orders = state.orders.map(function (order) { return order.number === number ? Object.assign({}, order, { adminStatus: status }) : order; });
        var overrides = read(ORDER_STATUS_KEY, {});
        overrides[number] = status;
        write(ORDER_STATUS_KEY, overrides);
        log("Order status updated to " + status, number);
        toast("Order " + number + " marked " + status + ".");
        refresh();
      });
    });

    $$("[data-payout]").forEach(function (button) {
      button.addEventListener("click", function () {
        state.payouts = state.payouts.map(function (payout) {
          return payout.id === Number(button.dataset.payout) ? Object.assign({}, payout, { status: button.dataset.payoutAction }) : payout;
        });
        log("Payout " + button.dataset.payoutAction, "payout #" + button.dataset.payout);
        refresh();
      });
    });

    $$("[data-refund]").forEach(function (button) {
      button.addEventListener("click", function () {
        state.refunds = state.refunds.map(function (refund) {
          return refund.id === Number(button.dataset.refund) ? Object.assign({}, refund, { status: button.dataset.refundAction }) : refund;
        });
        log("Refund " + button.dataset.refundAction, "refund #" + button.dataset.refund);
        refresh();
      });
    });

    $$("[data-coupon]").forEach(function (button) {
      button.addEventListener("click", function () {
        state.coupons = state.coupons.map(function (coupon) {
          return coupon.id === Number(button.dataset.coupon) ? Object.assign({}, coupon, { active: !coupon.active }) : coupon;
        });
        log("Coupon status toggled", "coupon #" + button.dataset.coupon);
        refresh();
      });
    });

    $$("[data-category]").forEach(function (button) {
      button.addEventListener("click", function () {
        state.categories = state.categories.map(function (category) {
          return category.slug === button.dataset.category ? Object.assign({}, category, { active: !category.active }) : category;
        });
        log("Category visibility toggled", button.dataset.category);
        refresh();
      });
    });

    $$("[data-review]").forEach(function (button) {
      button.addEventListener("click", function () {
        state.reviews = state.reviews.map(function (review) {
          return review.id === Number(button.dataset.review) ? Object.assign({}, review, { status: button.dataset.reviewAction }) : review;
        });
        log("Review " + button.dataset.reviewAction, "review #" + button.dataset.review);
        refresh();
      });
    });

    $$("[data-report]").forEach(function (button) {
      button.addEventListener("click", function () {
        state.reports = state.reports.map(function (report) {
          return report.id === Number(button.dataset.report) ? Object.assign({}, report, { status: button.dataset.reportAction }) : report;
        });
        log("Report " + button.dataset.reportAction, "report #" + button.dataset.report);
        refresh();
      });
    });

    $$("[data-ticket]").forEach(function (button) {
      button.addEventListener("click", function () {
        state.tickets = state.tickets.map(function (ticket) {
          return ticket.id === Number(button.dataset.ticket) ? Object.assign({}, ticket, { status: "closed" }) : ticket;
        });
        log("Support ticket closed", "ticket #" + button.dataset.ticket);
        refresh();
      });
    });

    $$("[data-faq]").forEach(function (button) {
      button.addEventListener("click", function () {
        state.faqs = state.faqs.map(function (faq) {
          return faq.id === button.dataset.faq ? Object.assign({}, faq, { active: !faq.active }) : faq;
        });
        refresh();
      });
    });

    $$("[data-banner]").forEach(function (button) {
      button.addEventListener("click", function () {
        state.banners = state.banners.map(function (banner) {
          return banner.id === Number(button.dataset.banner) ? Object.assign({}, banner, { active: !banner.active }) : banner;
        });
        refresh();
      });
    });

    var settingsForm = $("#admin-settings-form");
    if (settingsForm) settingsForm.addEventListener("submit", function (event) {
      event.preventDefault();
      state.settings = {
        site_name: $("#admin-site-name").value.trim() || "DOLLARAMA",
        tagline: $("#admin-tagline").value.trim(),
        support_email: $("#admin-support-email").value.trim(),
        commission: Math.max(0, Math.min(30, Number($("#admin-commission").value) || 10))
      };
      log("Marketplace settings saved", "settings");
      toast("Settings saved in this browser.");
      refresh();
    });
  }

  function renderAdminPage() {
    var mount = $("#admin-content");
    if (!mount) return;
    var id = (location.hash || "#overview").slice(1);
    if (!TITLES[id]) id = "overview";
    mount.innerHTML =
      '<div class="dash-layout">' + sidebar(id) +
        '<div class="dash-main"><div class="dash-head"><div><p class="eyebrow">Control room</p><h1 class="display">' + esc(TITLES[id]) + '</h1><p>Moderation, finance, content and support in one place.</p></div>' +
          '<div class="pill-row"><a class="btn btn-outline btn-sm" href="index.html">' + icon("external", 13) + ' View storefront</a><a class="btn btn-dark btn-sm" href="support.html">' + icon("help", 13) + " Support queue</a></div></div>" +
        '<div id="admin-panel"></div></div></div>';
    renderPanel(id);
    window.addEventListener("hashchange", function () {
      var next = (location.hash || "#overview").slice(1);
      if (!TITLES[next]) next = "overview";
      var heading = $(".dash-head h1");
      if (heading) heading.textContent = TITLES[next];
      renderPanel(next);
    });
  }

  function init() {
    if (document.body.dataset.page === "admin") renderAdminPage();
    D.reveal();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
