/* DOLLARAMA storefront support pages. Requires assets/app.js (window.DRM). */
(function () {
  "use strict";

  var D = window.DRM;
  if (!D) return;

  var $ = D.$, $$ = D.$$;
  var PRODUCTS = D.PRODUCTS;
  var CATEGORIES = D.CATEGORIES;
  var money = D.money;
  var escapeHtml = D.escapeHtml;
  var icon = D.icon;
  var toast = D.toast;
  var read = D.read;
  var write = D.write;

  var ORDERS_KEY = "dollarama-preview-orders";
  var TICKETS_KEY = "dollarama-preview-tickets";
  var PROFILE_KEY = "dollarama-preview-profile";
  var ADDRESS_KEY = "dollarama-preview-addresses";
  var APPLICATION_KEY = "dollarama-preview-seller-application";

  var ORDER_FLOW = ["placed", "processing", "packed", "shipped", "out_for_delivery", "delivered"];
  var STATUS_LABEL = {
    placed: "Order placed", processing: "Processing", packed: "Packed",
    shipped: "Shipped", out_for_delivery: "Out for delivery", delivered: "Delivered", cancelled: "Cancelled",
    return_requested: "Return requested", refunded: "Refunded"
  };

  function productById(id) { return PRODUCTS.find(function (product) { return product.id === Number(id); }); }
  function localOrders() { return read(ORDERS_KEY, []); }
  function allOrders() {
    var seen = {};
    return localOrders().concat(read("dollarama-preview-all-orders", [])).filter(function (order) {
      if (!order || seen[order.number]) return false;
      seen[order.number] = true;
      return true;
    });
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
    var step = -1;
    ORDER_FLOW.forEach(function (status, index) { if (done.indexOf(status) !== -1) step = index; });
    return step;
  }
  function formatDate(value) {
    if (!value) return "—";
    var date = new Date(String(value).replace(" ", "T"));
    if (isNaN(date.getTime())) return String(value);
    return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  }
  function formatDateTime(value) {
    if (!value) return "—";
    var date = new Date(String(value).replace(" ", "T"));
    if (isNaN(date.getTime())) return String(value);
    return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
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
  function showNotice(text, tone) {
    return '<div class="notice' + (tone ? " " + tone : "") + '">' + icon(tone === "warn" ? "alert" : tone === "ok" ? "check-circle" : "info", 14) + "<span>" + escapeHtml(text) + "</span></div>";
  }
  function imageFileToDataUrl(file, maxSize) {
    return new Promise(function (resolve, reject) {
      if (!file) return resolve(null);
      var reader = new FileReader();
      reader.onload = function () {
        var image = new Image();
        image.onload = function () {
          var scale = Math.min(1, maxSize / Math.max(image.width, image.height));
          var canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(image.width * scale));
          canvas.height = Math.max(1, Math.round(image.height * scale));
          var context = canvas.getContext("2d");
          if (!context) return resolve(String(reader.result));
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL("image/jpeg", 0.78));
        };
        image.onerror = function () { resolve(String(reader.result)); };
        image.src = String(reader.result);
      };
      reader.onerror = function () { reject(new Error("Couldn't read that image.")); };
      reader.readAsDataURL(file);
    });
  }

  /* ══════════════════════════════════════════════════
     Categories
     ══════════════════════════════════════════════════ */
  function renderCategoriesPage() {
    var mount = $("#category-tree");
    if (!mount) return;
    var counts = {};
    PRODUCTS.forEach(function (product) { counts[product.categorySlug] = (counts[product.categorySlug] || 0) + 1; });
    mount.innerHTML = CATEGORIES.map(function (category) {
      var count = counts[category.slug] || 0;
      return '<section class="cat-block reveal">' +
        '<div class="cat-top"><span class="emoji" aria-hidden="true">' + category.emoji + '</span>' +
          '<h2><a href="shop.html?cat=' + category.slug + '">' + escapeHtml(category.name) + "</a></h2>" +
          '<span class="badge badge-yellow">' + count + " product" + (count === 1 ? "" : "s") + "</span></div>" +
        '<div class="cat-children">' + category.children.map(function (child) {
          return '<a href="shop.html?q=' + encodeURIComponent(child) + '">' + escapeHtml(child) + "</a>";
        }).join("") + "</div></section>";
    }).join("");
    D.reveal(mount);
  }

  /* ══════════════════════════════════════════════════
     Auth
     ══════════════════════════════════════════════════ */
  function authNotice() {
    return "";
  }
  function routeForEmail(email) {
    var role = D.roleForEmail ? D.roleForEmail(email) : "customer";
    if (role === "admin") return "admin.html";
    if (role === "seller") return "seller-dashboard.html";
    return "account.html";
  }
  function safeNext(next) {
    return /^[a-z0-9-]+\.html(\?[^#]*)?(#.*)?$/i.test(String(next || "")) ? next : "";
  }
  function nameFromEmail(email) {
    var owner = String((D.SITE && D.SITE.ownerEmail) || "").toLowerCase();
    if (owner && String(email).toLowerCase() === owner) return (D.SITE.ownerName || "Owner");
    var account = D.accountFor ? D.accountFor(email) : null;
    if (account && account.name) return account.name;
    return email.split("@")[0].replace(/[._-]+/g, " ").replace(/\b\w/g, function (c) { return c.toUpperCase(); });
  }
  function setAuthBusy(form, busy, label) {
    var button = form ? form.querySelector('button[type="submit"]') : null;
    if (!button) return;
    if (busy) {
      if (!button.dataset.idleLabel) button.dataset.idleLabel = button.textContent;
      button.disabled = true;
      button.textContent = label || "Please wait…";
    } else {
      button.disabled = false;
      if (button.dataset.idleLabel) button.textContent = button.dataset.idleLabel;
    }
  }
  function renderAuthPage() {
    var mount = $("#auth-content");
    if (!mount) return;
    var mode = document.body.dataset.auth || "login";
    var next = new URLSearchParams(location.search).get("next") || "";
    var side = '<aside class="auth-side"><p class="eyebrow">DOLLARAMA marketplace</p>' +
      '<h2 class="display">One cart.<br>Many good stores.</h2>' +
      "<ul><li>Buy from independent sellers in one checkout</li><li>Track every parcel from your account</li><li>30-day returns and human support</li><li>Seller tools and company moderation built in</li></ul>" +
      '<p class="small muted" style="margin-top:1rem">Your account and orders sync across your devices.</p></aside>';

    if (mode === "register") {
      mount.innerHTML = '<div class="auth-shell"><section class="auth-card">' +
        '<p class="eyebrow">Join DOLLARAMA</p><h1 class="display">Create your account</h1>' +
        "<p>Save your wishlist, keep orders in one place and check out faster.</p>" +
        '<form class="auth-form" id="register-form" novalidate>' +
          '<div class="field"><label class="label" for="reg-name">Full name</label><input class="input" id="reg-name" autocomplete="name" required></div>' +
          '<div class="field"><label class="label" for="reg-email">Email address</label><input class="input" id="reg-email" type="email" autocomplete="email" required></div>' +
          '<div class="field"><label class="label" for="reg-password">Password</label><input class="input" id="reg-password" type="password" autocomplete="new-password" minlength="8" required><p class="small muted">At least 8 characters, with a letter and a number.</p></div>' +
          '<div class="field"><label class="label" for="reg-confirm">Confirm password</label><input class="input" id="reg-confirm" type="password" autocomplete="new-password" required></div>' +
          '<p class="small muted">By creating an account you agree to the <a class="link-inline" href="terms-and-conditions.html">terms</a> and <a class="link-inline" href="privacy-policy.html">privacy policy</a>.</p>' +
          '<button class="btn btn-dark btn-block" type="submit">Create account</button>' +
        "</form>" + authNotice() +
        '<p class="small muted" style="margin-top:.7rem">Already have an account? <a class="link-inline" href="login.html">Sign in</a></p>' +
        "</section>" + side + "</div>";
      $("#register-form").addEventListener("submit", async function (event) {
        event.preventDefault();
        var form = event.currentTarget;
        var name = $("#reg-name").value.trim();
        var email = $("#reg-email").value.trim().toLowerCase();
        var password = $("#reg-password").value;
        if (name.length < 2) return toast("Enter your full name.");
        if (!isValidEmail(email)) return toast("Enter a valid email address.");
        var policy = D.passwordPolicyProblem(password, email);
        if (policy) return toast(policy);
        if (password !== $("#reg-confirm").value) return toast("Those passwords don't match.");
        setAuthBusy(form, true, "Creating account…");
        var created;
        try {
          created = await D.createAccount({ name: name, email: email, password: password });
        } catch (error) {
          created = { ok: false, error: "Couldn't create the account right now. Check your connection and try again." };
        }
        setAuthBusy(form, false);
        if (!created || !created.ok) {
          if (created && /already exists/i.test(created.error || "")) {
            return toast("An account with that email already exists. Sign in instead.");
          }
          return toast((created && created.error) || "Couldn't create the account. Please try again.");
        }
        D.setUser({ name: name, email: email, verified: true });
        write("dollarama-preview-profile", Object.assign(profile(), { name: name, email: email }));
        toast("Account created.");
        location.href = routeForEmail(email);
      });
      return;
    }

    if (mode === "forgot") {
      mount.innerHTML = '<div class="auth-shell"><section class="auth-card">' +
        '<p class="eyebrow">Account help</p><h1 class="display">Forgot your password?</h1>' +
        "<p>Enter the email on your account and we'll show you the next step.</p>" +
        '<form class="auth-form" id="forgot-form"><div class="field"><label class="label" for="forgot-email">Email address</label><input class="input" id="forgot-email" type="email" required autocomplete="email"></div>' +
        '<button class="btn btn-dark btn-block" type="submit">Continue</button></form>' +
        '<div id="forgot-result" hidden></div>' + authNotice() +
        '<p class="small muted" style="margin-top:.7rem"><a class="link-inline" href="login.html">Back to sign in</a></p></section>' + side + "</div>";
      $("#forgot-form").addEventListener("submit", async function (event) {
        event.preventDefault();
        var form = event.currentTarget;
        var email = $("#forgot-email").value.trim().toLowerCase();
        if (!isValidEmail(email)) return toast("Enter a valid email address.");
        var result = $("#forgot-result");
        result.hidden = false;
        setAuthBusy(form, true, "Checking…");
        try { await D.refreshAccountsFromRemote(); } catch (error) {}
        setAuthBusy(form, false);
        var owner = String((D.SITE && D.SITE.ownerEmail) || "").toLowerCase();
        if (!D.accountFor(email) && email !== owner) {
          result.innerHTML = showNotice("We couldn't find an account with that email address. Check the spelling or create a new account.", "warn") +
            '<a class="btn btn-outline btn-block" style="margin-top:.5rem" href="register.html">Create an account</a>';
          return;
        }
        result.innerHTML = showNotice("Account found. Continue below to choose a new password.", "ok") +
          '<a class="btn btn-outline btn-block" style="margin-top:.5rem" href="reset-password.html?email=' + encodeURIComponent(email) + '">Continue to reset password</a>';
      });
      return;
    }

    if (mode === "reset") {
      var email = (new URLSearchParams(location.search).get("email") || "").trim().toLowerCase();
      var resetEmailValid = isValidEmail(email);
      mount.innerHTML = '<div class="auth-shell"><section class="auth-card">' +
        '<p class="eyebrow">Account help</p><h1 class="display">Choose a new password</h1>' +
        (resetEmailValid
          ? "<p>For <strong>" + escapeHtml(email) + "</strong>. Use at least 8 characters with a letter and a number.</p>" +
            '<form class="auth-form" id="reset-form" novalidate>' +
              '<input type="hidden" id="reset-email" value="' + escapeHtml(email) + '">' +
              '<div class="field"><label class="label" for="reset-password">New password</label><input class="input" id="reset-password" type="password" autocomplete="new-password" required></div>' +
              '<div class="field"><label class="label" for="reset-confirm">Confirm new password</label><input class="input" id="reset-confirm" type="password" autocomplete="new-password" required></div>' +
              '<button class="btn btn-dark btn-block" type="submit">Update password</button>' +
            "</form>"
          : "<p>Enter the email address on your account first, then choose a new password.</p>" +
            '<form class="auth-form" id="reset-email-form" novalidate>' +
              '<div class="field"><label class="label" for="reset-email">Email address</label><input class="input" id="reset-email" type="email" autocomplete="email" required></div>' +
              '<button class="btn btn-dark btn-block" type="submit">Continue</button>' +
            "</form>") +
        authNotice() +
        '<div id="reset-result" hidden></div>' +
        '<p class="small muted" style="margin-top:.7rem"><a class="link-inline" href="forgot-password.html">Forgot password</a> · <a class="link-inline" href="login.html">Back to sign in</a></p></section>' + side + "</div>";
      if (!resetEmailValid) {
        $("#reset-email-form").addEventListener("submit", function (event) {
          event.preventDefault();
          var value = $("#reset-email").value.trim().toLowerCase();
          if (!isValidEmail(value)) return toast("Enter a valid email address.");
          location.href = "reset-password.html?email=" + encodeURIComponent(value);
        });
        return;
      }
      $("#reset-form").addEventListener("submit", async function (event) {
        event.preventDefault();
        var form = event.currentTarget;
        var targetEmail = $("#reset-email").value.trim().toLowerCase();
        var password = $("#reset-password").value;
        var policy = D.passwordPolicyProblem(password, targetEmail);
        if (policy) return toast(policy);
        if (password !== $("#reset-confirm").value) return toast("Those passwords don't match.");
        setAuthBusy(form, true, "Updating…");
        var result;
        try {
          result = await D.resetAccountPassword(targetEmail, password);
        } catch (error) {
          result = { ok: false, error: "Couldn't update the password right now. Please try again." };
        }
        setAuthBusy(form, false);
        if (!result || !result.ok) return toast((result && result.error) || "Couldn't update the password. Please try again.");
        var box = $("#reset-result");
        box.hidden = false;
        box.innerHTML = showNotice("Your password has been updated. You can now sign in with your new password.", "ok") +
          '<a class="btn btn-dark btn-block" style="margin-top:.5rem" href="login.html">Back to sign in</a>';
        form.reset();
      });
      return;
    }

    if (mode === "verify") {
      var verifyEmail = new URLSearchParams(location.search).get("email") || (D.currentUser() ? D.currentUser().email : "");
      mount.innerHTML = '<div class="auth-shell"><section class="auth-card">' +
        '<p class="eyebrow">One more step</p><h1 class="display">Verify your email</h1>' +
        "<p>We sent a verification link to " + (verifyEmail ? "<strong>" + escapeHtml(verifyEmail) + "</strong>" : "your inbox") + ". It expires in 24 hours.</p>" +
        '<div class="notice" style="margin-top:1rem">' + icon("mail", 14) + "<span>Use the button below to confirm your email address.</span></div>" +
        '<div class="pill-row" style="margin-top:.8rem"><button class="btn btn-dark btn-sm" type="button" id="verify-btn">Mark email verified</button>' +
        '<a class="btn btn-outline btn-sm" href="account.html">Go to my account</a></div>' +
        '<p class="small muted" style="margin-top:.8rem">Wrong address? <a class="link-inline" href="register.html">Create the account again</a>.</p>' +
        "</section>" + side + "</div>";
      $("#verify-btn").addEventListener("click", function () {
        var user = D.currentUser();
        if (user) D.setUser(Object.assign({}, user, { verified: true }));
        toast("Email verified.");
      });
      return;
    }

    mount.innerHTML = '<div class="auth-shell"><section class="auth-card">' +
      '<p class="eyebrow">Welcome back</p><h1 class="display">Sign in</h1>' +
      "<p>Your wishlist, orders and saved details are waiting.</p>" +
      '<form class="auth-form" id="login-form" novalidate>' +
        '<div class="field"><label class="label" for="login-email">Email address</label><input class="input" id="login-email" type="email" autocomplete="email" required></div>' +
        '<div class="field"><label class="label" for="login-password">Password</label><input class="input" id="login-password" type="password" autocomplete="current-password" required></div>' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:.5rem"><label class="small muted" style="display:flex;gap:.35rem;align-items:center"><input type="checkbox" id="login-remember" checked> Remember me</label><a class="link-inline small" href="forgot-password.html">Forgot password?</a></div>' +
        '<button class="btn btn-dark btn-block" type="submit">Sign in</button>' +
      "</form>" + authNotice() +
      '<p class="small muted" style="margin-top:.7rem">New here? <a class="link-inline" href="register.html">Create an account</a></p>' +
      "</section>" + side + "</div>";

    var suspendedNotice = new URLSearchParams(location.search).get("suspended") === "1";
    try { if (sessionStorage.getItem("dollarama-auth-notice") === "suspended") { suspendedNotice = true; sessionStorage.removeItem("dollarama-auth-notice"); } } catch (e) {}
    if (suspendedNotice) toast("Your account has been suspended. Please contact our helpline for assistance.");

    $("#login-form").addEventListener("submit", async function (event) {
      event.preventDefault();
      var form = event.currentTarget;
      var email = $("#login-email").value.trim().toLowerCase();
      var password = $("#login-password").value;
      if (!isValidEmail(email)) return toast("Enter a valid email address.");
      if (!password) return toast("Enter your password.");
      setAuthBusy(form, true, "Signing in…");
      var result;
      try {
        result = await D.verifyAccountPassword(email, password);
      } catch (error) {
        result = { ok: false, reason: "error" };
      }
      setAuthBusy(form, false);
      if (!result || !result.ok) {
        if (result && result.reason === "not_found") return toast("No account found for that email. Create an account first.");
        if (result && result.reason === "suspended") return toast("Your account has been suspended. Please contact our helpline for assistance.");
        if (result && result.reason === "policy") return toast(result.message || "Use a stronger password.");
        if (result && result.reason === "error") return toast("Couldn't sign in right now. Check your connection and try again.");
        return toast("Incorrect password. Try again or use Forgot password.");
      }
      var name = nameFromEmail(email);
      D.setUser({ name: name, email: email, verified: true });
      var existingProfile = read("dollarama-preview-profile", null);
      if (!existingProfile) write("dollarama-preview-profile", Object.assign(profile(), { name: name, email: email }));
      toast(result.claimed ? "Signed in. Your password is now saved for this account." : "Signed in.");
      var target = safeNext(next) || routeForEmail(email);
      location.href = target;
    });
  }

  /* ══════════════════════════════════════════════════
     Sellers directory + become a seller
     ══════════════════════════════════════════════════ */
  function storeStats() {
    // Static catalogue stores + seller-created stores (profile + catalog scopes
    // synced to every device), so stores like "Azmat mart" appear here too.
    var stores = typeof D.marketplaceStores === "function" ? D.marketplaceStores() : [];
    return stores.map(function (store) {
      return {
        name: store.name, slug: store.slug, count: store.count || 0,
        average: Number(store.average) || 0, hue: store.hue || 45, emoji: store.emoji || "S",
        categoryList: (store.categoryList || []).slice()
      };
    }).sort(function (a, b) { return (b.average - a.average) || (b.count - a.count) || String(a.name).localeCompare(String(b.name)); });
  }

  function renderSellersPage() {
    var mount = $("#sellers-content");
    if (!mount) return;
    var stores = storeStats();
    var role = D.currentRole();
    var sellerCta = role === "customer" ? '<a class="btn btn-dark btn-sm" href="seller-apply.html">Become a seller</a>' : role === "seller" || role === "admin" ? '<a class="btn btn-dark btn-sm" href="seller-dashboard.html">Seller dashboard</a>' : "";
    mount.innerHTML =
      '<div class="doc-hero"><p class="eyebrow">Independent stores</p><h1 class="display">Meet the sellers</h1>' +
      "<p>Every store is run by a different person or small team. Same cart, same buyer protection, same support team.</p></div>" +
      '<div class="toolbar" style="grid-template-columns:' + (sellerCta ? "1fr auto" : "1fr") + ';margin-top:1rem">' +
        '<div class="field">' + icon("search", 15) + '<label class="sr-only" for="seller-search">Search stores</label><input class="input" id="seller-search" placeholder="Search stores or categories…"></div>' +
        sellerCta +
      "</div>" +
      '<p class="results-note"><span id="seller-count">' + stores.length + " stores</span><span>Ratings from verified buyers</span></p>" +
      '<div class="seller-grid" id="seller-grid"></div>';

    function render(list) {
      $("#seller-grid").innerHTML = list.map(function (store) {
        return '<article class="seller-card reveal" style="align-items:flex-start">' +
          '<span class="seller-avatar" style="--hue:' + store.hue + ';width:2.8rem;height:2.8rem">' + escapeHtml(store.emoji) + "</span>" +
          "<span><span class=\"seller-name\">" + escapeHtml(store.name) + '</span><span class="seller-meta">' + store.count + " product" + (store.count === 1 ? "" : "s") + (store.count ? " · " + store.average.toFixed(1) + "★" : " · New store") + "</span>" +
          '<span class="seller-meta" style="margin-top:.2rem">' + escapeHtml(store.categoryList.length ? store.categoryList.slice(0, 3).join(" · ") : "No listings yet") + "</span></span>" +
          '<a class="btn btn-outline btn-sm" href="shop.html?q=' + encodeURIComponent(store.name) + '">Visit</a></article>';
      }).join("") || '<div class="empty-state"><div class="big">🏪</div><h2>No stores match</h2><p>Try another word.</p></div>';
      $("#seller-count").textContent = list.length + " store" + (list.length === 1 ? "" : "s");
    }
    render(stores);
    $("#seller-search").addEventListener("input", function () {
      var query = this.value.trim().toLowerCase();
      render(stores.filter(function (store) {
        return (store.name + " " + store.categoryList.join(" ")).toLowerCase().indexOf(query) !== -1;
      }));
    });
  }

  function uploadCardHtml(side, title, hint, glyphSvg) {
    var id = "sa-doc-" + side;
    return '<div class="upload-card" data-upload-card="' + side + '">' +
      '<input class="upload-input sr-only" id="' + id + '" type="file" accept="image/png,image/jpeg,image/webp" required aria-describedby="' + id + '-hint">' +
      '<label class="upload-drop" for="' + id + '">' +
        '<span class="upload-thumb-wrap" aria-hidden="true"><img class="upload-thumb" alt=""></span>' +
        '<span class="upload-glyph" aria-hidden="true">' + glyphSvg + "</span>" +
        '<span class="upload-copy">' +
          '<span class="upload-title">' + title + ' <span class="upload-ready">' + icon("check", 10) + " Ready</span></span>" +
          '<span class="upload-hint small muted" id="' + id + '-hint">' + hint + "</span>" +
        "</span>" +
        '<span class="upload-cta" aria-hidden="true">Upload ' + icon("arrow", 12) + "</span>" +
      "</label>" +
      '<button type="button" class="upload-remove" data-upload-remove="' + side + '" aria-label="Remove ' + title.toLowerCase() + '">' + icon("close", 12) + " Remove</button>" +
    "</div>";
  }

  function renderSellerApplyPage() {
    var mount = $("#seller-apply-content");
    if (!mount) return;
    var session = D.currentUser();
    var role = D.currentRole();
    var existing = session && typeof D.sellerApplicationFor === "function"
      ? D.sellerApplicationFor(session.email)
      : read(APPLICATION_KEY, null);
    if (!session) {
      mount.innerHTML =
        '<div class="doc-hero"><p class="eyebrow">Sell on DOLLARAMA</p><h1 class="display">Create an account to become a seller</h1>' +
        "<p>Seller applications are linked to a DOLLARAMA account, so sign in or create one first to apply, track your review and manage your store.</p></div>" +
        '<div class="pill-row" style="margin-top:1rem"><a class="btn btn-dark btn-sm" href="register.html">Create account</a><a class="btn btn-outline btn-sm" href="login.html">Sign in</a><a class="btn btn-ghost btn-sm" href="sellers.html">Meet the sellers</a></div>';
      return;
    }
    if (existing && String(existing.email).toLowerCase() !== String(session.email).toLowerCase()) existing = null;

    if ((role === "seller" || role === "admin") && !(existing && existing.status === "approved")) {
      mount.innerHTML =
        '<div class="doc-hero"><p class="eyebrow">Sell on DOLLARAMA</p><h1 class="display">Your seller dashboard is ready</h1>' +
        "<p>You already have seller access, so there&rsquo;s no need to apply again. Manage products, orders and payouts from your dashboard.</p></div>" +
        '<div class="pill-row" style="margin-top:1rem"><a class="btn btn-dark btn-sm" href="seller-dashboard.html">Open seller dashboard</a><a class="btn btn-outline btn-sm" href="sellers.html">Meet the sellers</a></div>';
      return;
    }

    if (existing && existing.status === "pending") {
      mount.innerHTML = '<div class="doc-hero"><p class="eyebrow">Application received</p><h1 class="display">We&rsquo;re reviewing your store</h1>' +
        "<p>Thanks, " + escapeHtml(existing.name) + ". Your application for <strong>" + escapeHtml(existing.store) + "</strong> was submitted on " + formatDate(existing.date) + ".</p></div>" +
        '<div class="notice ok" style="margin-top:1rem">' + icon("clock", 14) + "<span>Status: pending review. Our team checks your store details and verification documents within 24 hours. You&rsquo;ll get a notification when there&rsquo;s an update.</span></div>" +
        (existing.verification ? '<p class="small muted" style="margin-top:.5rem">Verification: ' + escapeHtml(existing.verification.type) + " · picture received (file name only).</p>" : "") +
        '<div class="panel" style="margin-top:.8rem"><div class="panel-head"><h2>What happens next</h2></div><ol class="timeline">' +
          ["Application received", "Verification review", "Decision and store creation", "Start listing products"].map(function (step, index) {
            return '<li class="timeline-item ' + (index === 0 ? "current" : "") + '"><span class="timeline-dot"></span><div><p>' + step + "</p><span>" + (index === 0 ? "Done" : "Waiting") + "</span></div></li>";
          }).join("") + "</ol></div>" +
        '<div class="pill-row" style="margin-top:.8rem"><a class="btn btn-outline btn-sm" href="account.html">My account</a><a class="btn btn-ghost btn-sm" href="support.html">Contact support</a></div>' +
        (role === "admin" ? '<p class="small muted" style="margin-top:.6rem">Company review can be simulated on the <a class="link-inline" href="admin.html">company dashboard</a>.</p>' : "");
      return;
    }

    if (existing && existing.status === "approved") {
      var liveStore = (typeof D.marketplaceStores === "function" ? D.marketplaceStores() : []).find(function (store) {
        return store.source === "seller" && store.sellerEmail === String(session.email || "").trim().toLowerCase();
      });
      var liveStoreName = (liveStore && liveStore.name) || existing.store;
      mount.innerHTML = '<div class="doc-hero"><p class="eyebrow">You&rsquo;re approved</p><h1 class="display">Your store is live</h1>' +
        "<p>" + escapeHtml(liveStoreName) + " has been approved. Open your dashboard to add products and manage orders.</p></div>" +
        '<div class="pill-row" style="margin-top:1rem">' + (role === "seller" || role === "admin" ? '<a class="btn btn-dark btn-sm" href="seller-dashboard.html">Open seller dashboard</a>' : "") + '<a class="btn btn-outline btn-sm" href="shop.html?q=' + encodeURIComponent(liveStoreName) + '">View storefront</a></div>';
      return;
    }

    mount.innerHTML =
      '<div class="doc-hero"><p class="eyebrow">Open your store</p><h1 class="display">Sell on DOLLARAMA</h1>' +
      "<p>Join a marketplace built around small, thoughtful stores. We handle checkout, buyer protection and support; you focus on great products.</p></div>" +
      (existing && existing.status === "rejected" ? showNotice("Your previous application wasn't approved. " + (existing.note || "You can update your details and apply again."), "warn") : "") +
      '<form class="panel" id="seller-apply-form" style="margin-top:1rem" novalidate>' +
        '<div class="panel-head"><h2>Seller application</h2><p>All fields are required unless marked optional.</p></div>' +
        '<div class="form-grid">' +
          '<div class="field"><label class="label" for="sa-name">Full name</label><input class="input" id="sa-name" value="' + escapeHtml(existing ? existing.name : (D.currentUser() ? D.currentUser().name : "")) + '" required></div>' +
          '<div class="field"><label class="label" for="sa-email">Business email</label><input class="input" id="sa-email" type="email" value="' + escapeHtml(existing ? existing.email : (D.currentUser() ? D.currentUser().email : "")) + '" required></div>' +
          '<div class="field"><label class="label" for="sa-phone">Phone number</label><input class="input" id="sa-phone" type="tel" value="' + escapeHtml(existing ? existing.phone : "") + '" placeholder="+1 555 000 0000" required></div>' +
          '<div class="field"><label class="label" for="sa-country">Country</label><select class="select" id="sa-country">' + Object.keys(D.SITE.countries || {}).sort(function (a, b) {
            var la = (D.SITE.countries[a] && D.SITE.countries[a].label) || a;
            var lb = (D.SITE.countries[b] && D.SITE.countries[b].label) || b;
            return la.localeCompare(lb);
          }).map(function (code) {
            return '<option value="' + escapeHtml(D.SITE.countries[code].label) + '">' + escapeHtml(D.SITE.countries[code].label) + "</option>";
          }).join("") + "</select></div>" +
          '<div class="field full"><label class="label" for="sa-store">Store name</label><input class="input" id="sa-store" value="' + escapeHtml(existing ? existing.store : "") + '" maxlength="90" required></div>' +
          '<div class="field full"><label class="label" for="sa-doc-type">Verification document</label><select class="select" id="sa-doc-type"><option>Passport</option><option>Driver&rsquo;s license</option><option>ID card</option></select><p class="small muted">Choose the document you will photograph.</p></div>' +
          '<div class="field full"><div class="upload-grid">' +
            uploadCardHtml("front", "Front side picture", "Photo page or front of the card.", '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="4.5" width="19" height="15" rx="2.5"/><circle cx="8.5" cy="11" r="2"/><path d="M5.5 16c.6-1.5 1.8-2.2 3-2.2s2.4.7 3 2.2M14.5 9.5h4M14.5 13h4"/></svg>') +
          "</div>" +
          '<p class="upload-note small muted">' + icon("lock", 12) + "<span>JPG, PNG or WebP up to 5 MB. Drag and drop works too. Pictures stay in this browser and are shown to the company during review.</span></p></div>" +
        "</div>" +
        '<label class="small muted" style="display:flex;gap:.45rem;align-items:flex-start;margin-top:.8rem"><input type="checkbox" id="sa-agree" style="margin-top:.2rem"> I agree to the <a class="link-inline" href="seller-agreement.html">seller agreement</a> and confirm the details are accurate.</label>' +
        '<div class="pill-row" style="margin-top:.8rem;justify-content:space-between;align-items:center"><p class="small muted">Reviewed within 24 hours.</p><button class="btn btn-dark" type="submit">Submit application</button></div>' +
      "</form>" +
      '<div class="doc-grid" style="margin-top:1.2rem">' +
        '<section class="doc-card"><h2>Why sell here</h2><ul><li>No listing fees, commission only on sales</li><li>Payouts after delivery, reviewed by finance</li><li>Storefront, inventory and order tools included</li><li>One support team for buyers and sellers</li></ul></section>' +
        '<section class="doc-card"><h2>What you need</h2><ul><li>Contact details and a store name</li><li>Your country</li><li>A passport, driver&rsquo;s license or ID card photo</li></ul></section>' +
      "</div>";

    function setupUpload(side) {
      var input = $("#sa-doc-" + side);
      var card = input.closest(".upload-card");
      var thumb = card.querySelector(".upload-thumb");
      var hint = card.querySelector(".upload-hint");
      var defaultHint = hint.textContent;

      function resetPreview(silent) {
        card.classList.remove("has-file");
        card._pickedFile = null;
        thumb.removeAttribute("src");
        hint.textContent = defaultHint;
        if (!silent) input.value = "";
      }

      function applyFile(file) {
        if (!file) return resetPreview(false);
        if (!/^image\/(png|jpeg|webp)$/i.test(file.type)) {
          toast("Choose a JPG, PNG or WebP image.");
          return resetPreview(false);
        }
        if (file.size > 5 * 1024 * 1024) {
          toast("Choose an image under 5 MB.");
          return resetPreview(false);
        }
        card._pickedFile = file;
        var reader = new FileReader();
        reader.onload = function () {
          if (card._pickedFile !== file) return;
          thumb.src = String(reader.result);
          hint.textContent = file.name + " · " + (file.size < 1024 * 1024 ? Math.max(1, Math.round(file.size / 1024)) + " KB" : (file.size / (1024 * 1024)).toFixed(1) + " MB");
          card.classList.add("has-file");
        };
        reader.onerror = function () {
          toast("Couldn't read that image. Try another file.");
          resetPreview(false);
        };
        reader.readAsDataURL(file);
      }

      input.addEventListener("change", function () { applyFile(input.files && input.files[0]); });
      card.querySelector("[data-upload-remove]").addEventListener("click", function () {
        resetPreview(false);
        input.focus();
      });
      ["dragenter", "dragover"].forEach(function (type) {
        card.addEventListener(type, function (event) {
          event.preventDefault();
          if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
          card.classList.add("is-dragging");
        });
      });
      card.addEventListener("dragleave", function (event) {
        if (event.relatedTarget && card.contains(event.relatedTarget)) return;
        card.classList.remove("is-dragging");
      });
      card.addEventListener("drop", function (event) {
        event.preventDefault();
        card.classList.remove("is-dragging");
        var file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
        if (!file) return;
        try {
          var transfer = new DataTransfer();
          transfer.items.add(file);
          input.files = transfer.files;
        } catch (error) { /* the stored File below is still used on submit */ }
        applyFile(file);
      });
    }
    setupUpload("front");

    function pickedFile(side) {
      var input = $("#sa-doc-" + side);
      var card = document.querySelector('[data-upload-card="' + side + '"]');
      return (input.files && input.files[0]) || (card && card._pickedFile) || null;
    }

    $("#seller-apply-form").addEventListener("submit", async function (event) {
      event.preventDefault();
      var name = $("#sa-name").value.trim();
      var email = $("#sa-email").value.trim();
      var phone = $("#sa-phone").value.trim();
      var store = $("#sa-store").value.trim();
      if (name.length < 2) return toast("Enter your full name.");
      if (!isValidEmail(email)) return toast("Enter a valid business email.");
      if (phone.length < 6) return toast("Enter a contact phone number.");
      if (store.length < 2) return toast("Choose a store name.");
      var front = pickedFile("front");
      if (!front) return toast("Upload the front side of your verification document.");
      if (!$("#sa-agree").checked) return toast("Please accept the seller agreement.");
      var docType = $("#sa-doc-type").value;
      var frontData = await imageFileToDataUrl(front, 900);
      var emailKey = email.toLowerCase();
      var application = {
        id: Date.now(), name: name, email: emailKey, phone: phone,
        country: $("#sa-country").value, store: store,
        documents: [front.name],
        verification: { type: docType, front: front.name, back: "", frontData: frontData, backData: "" },
        status: "pending", date: new Date().toISOString(), note: "", reviewedAt: ""
      };
      var saved = write(APPLICATION_KEY, application);
      // Mirror the application under the email-scoped key (same layout the
      // admin dashboard and live chat seller form use) so approvals and
      // per-account lookups always find this applicant, and one applicant's
      // unscoped document can never overwrite another's scoped copy.
      var scopedSaved = write(APPLICATION_KEY + "@@" + emailKey, application);
      if (!saved && !scopedSaved) {
        toast("Could not save your application on this device. Please free up browser storage and try again.");
        return;
      }
      // Keep the shared account registry in sync so admin lists show the
      // pending application and the seller status right away.
      var reg = read("dollarama-preview-registered-users", []);
      if (Array.isArray(reg)) {
        var regChanged = false;
        reg = reg.map(function (entry) {
          if (String(entry.email || "").toLowerCase() !== emailKey) return entry;
          regChanged = true;
          return Object.assign({}, entry, { name: name, phone: phone, country: $("#sa-country").value, store: store, sellerApplicationStatus: "pending" });
        });
        if (regChanged) write("dollarama-preview-registered-users", reg);
      }
      // Notify the admin Customer service inbox (live chat thread) and keep a
      // receipt in the applicant's own chat history.
      try {
        var sessionUser = D.currentUser ? D.currentUser() : null;
        var sessionEmail = sessionUser && sessionUser.email ? String(sessionUser.email).toLowerCase() : "";
        var thread = sessionEmail || emailKey;
        var applicantName = (sessionUser && sessionUser.name) || name;
        var chat = read("dollarama-preview-live-chat", []);
        chat = Array.isArray(chat) ? chat : [];
        var nowIso = new Date().toISOString();
        chat.push({
          id: Date.now(), thread: thread, name: applicantName, email: sessionEmail || emailKey,
          role: "customer", body: "I submitted the seller application form.", date: nowIso,
          readByCustomer: true, readByAdmin: false
        });
        chat.push({
          id: Date.now() + 1, thread: thread, name: "Support", email: "",
          role: "admin", body: "Thank you! Your seller application has been received and is pending review.", date: nowIso,
          readByCustomer: false, readByAdmin: true
        });
        write("dollarama-preview-live-chat", chat);
      } catch (e) {}
      toast("Application submitted for review.");
      renderSellerApplyPage();
    });
  }

  /* ══════════════════════════════════════════════════
     FAQ
     ══════════════════════════════════════════════════ */
  function renderFaqPage() {
    var mount = $("#faq-content");
    if (!mount) return;
    var groups = window.FAQ_GROUPS || [];
    var active = "All";
    mount.innerHTML =
      '<div class="doc-hero"><p class="eyebrow">Help centre</p><h1 class="display">How can we help?</h1>' +
      "<p>Answers to the questions we get most. Search, or pick a category.</p></div>" +
      '<div class="faq-controls">' + icon("search", 15) +
        '<label class="sr-only" for="faq-search">Search the help centre</label>' +
        '<input class="input" id="faq-search" type="search" placeholder="Search questions, e.g. refund, shipping…">' +
        '<a class="btn btn-outline btn-sm" href="support.html">Contact support</a>' +
      "</div>" +
      '<div class="faq-cats" id="faq-cats">' + ["All"].concat(groups.map(function (group) { return group.category; })).map(function (category, index) {
        return '<button type="button" class="chip" data-faq-cat="' + escapeHtml(category) + '" aria-pressed="' + (index === 0) + '">' + escapeHtml(category) + "</button>";
      }).join("") + "</div>" +
      '<div id="faq-groups"></div>' +
      '<div class="notice" style="margin-top:1rem">' + icon("info", 14) + "<span>Still stuck? <a class=\"link-inline\" href=\"support.html\">Send a support request</a> and a human will reply within one business day.</span></div>";

    function render() {
      var query = $("#faq-search").value.trim().toLowerCase();
      var html = groups.filter(function (group) { return active === "All" || group.category === active; }).map(function (group) {
        var items = group.items.filter(function (item) {
          return !query || (item[0] + " " + item[1]).toLowerCase().indexOf(query) !== -1;
        });
        if (!items.length) return "";
        return '<section class="faq-group"><h2>' + escapeHtml(group.category) + ' <span class="badge badge-yellow">' + items.length + "</span></h2>" +
          items.map(function (item) {
            return '<details class="faq-item"><summary>' + escapeHtml(item[0]) + "</summary><p>" + escapeHtml(item[1]) + "</p></details>";
          }).join("") + "</section>";
      }).join("");
      $("#faq-groups").innerHTML = html || '<div class="empty-state"><div class="big">🔎</div><h2>No answers found</h2><p>Try a shorter word, or contact support.</p><a class="btn btn-outline btn-sm" style="margin-top:.6rem" href="support.html">Contact support</a></div>';
    }
    $("#faq-search").addEventListener("input", render);
    $("#faq-cats").addEventListener("click", function (event) {
      var button = event.target.closest("[data-faq-cat]");
      if (!button) return;
      active = button.dataset.faqCat;
      $$("[data-faq-cat]").forEach(function (other) { other.setAttribute("aria-pressed", String(other === button)); });
      render();
    });
    render();
  }

  /* ══════════════════════════════════════════════════
     Support
     ══════════════════════════════════════════════════ */
  function myTickets() {
    var email = String(profile().email).toLowerCase();
    return read(TICKETS_KEY, []).filter(function (ticket) {
      return String(ticket.email || "").toLowerCase() === email;
    });
  }

  function renderSupportPage() {
    var mount = $("#support-content");
    if (!mount) return;
    var tickets = myTickets();

    mount.innerHTML =
      '<div class="doc-hero"><p class="eyebrow">We&rsquo;re here to help</p><h1 class="display">Contact support</h1>' +
      "<p>Ask about an order, start a return or get help with your account. Real people read every message.</p></div>" +
      '<div class="support-grid">' +
        '<form class="panel" id="support-form" novalidate><div class="panel-head"><h2>Send us a message</h2><p>We reply within one business day.</p></div>' +
          '<div class="form-grid">' +
            '<div class="field"><label class="label" for="sup-name">Your name</label><input class="input" id="sup-name" value="' + escapeHtml(profile().name) + '" required></div>' +
            '<div class="field"><label class="label" for="sup-email">Email</label><input class="input" id="sup-email" type="email" value="' + escapeHtml(profile().email) + '" required></div>' +
            '<div class="field"><label class="label" for="sup-order">Order number <span class="font-normal muted">(optional)</span></label><input class="input" id="sup-order" placeholder="DRM-2026-1001"></div>' +
            '<div class="field"><label class="label" for="sup-topic">Topic</label><select class="select" id="sup-topic">' +
              ["Order assistance", "Payment assistance", "Shipping assistance", "Returns and refunds", "Account assistance", "Seller assistance", "Product question", "Other"].map(function (topic) { return "<option>" + topic + "</option>"; }).join("") +
            "</select></div>" +
            '<div class="field full"><label class="label" for="sup-subject">Subject</label><input class="input" id="sup-subject" maxlength="140" required></div>' +
            '<div class="field full"><label class="label" for="sup-message">Message</label><textarea class="textarea" id="sup-message" rows="5" maxlength="4000" required placeholder="What happened, what you expected, and anything you already tried."></textarea></div>' +
            '<div class="field full"><label class="label" for="sup-attachment">Attachment <span class="font-normal muted">(optional)</span></label><input class="input" id="sup-attachment" type="file" accept="image/*,.pdf"></div>' +
          "</div>" +
          '<div class="pill-row" style="margin-top:.8rem;justify-content:space-between;align-items:center"><p class="small muted">Never include payment details or passwords.</p><button class="btn btn-dark" type="submit">Submit request</button></div>' +
        "</form>" +
        "<div>" +
          '<section class="panel"><div class="panel-head"><h2>Faster answers</h2></div><div class="support-topics">' +
            [["track", "Where is my order?", "Live tracking by order number", "track.html"],
             ["refresh", "How returns work", "30-day window and refund timing", "return-refund-policy.html"],
             ["truck", "Delivery estimates", "Carriers, costs and timelines", "shipping-delivery-policy.html"],
             ["help", "Read the FAQs", "Payments, accounts, sellers and more", "faq.html"]].map(function (item) {
              return '<a class="support-topic" href="' + item[3] + '"><span class="notif-icon">' + icon(item[0], 14) + "</span><span><strong>" + item[1] + "</strong><span>" + item[2] + "</span></span></a>";
            }).join("") +
          "</div></section>" +
          '<section class="panel"><div class="panel-head"><h2>Your requests</h2><p>' + tickets.length + " saved</p></div><div id=\"ticket-list\"></div></section>" +
        "</div>" +
      "</div>";

    function renderTickets() {
      var list = myTickets();
      var mountTickets = $("#ticket-list");
      if (!mountTickets) return;
      if (!list.length) {
        mountTickets.innerHTML = '<div class="empty-mini">No requests yet. When you send one it appears here with its status.</div>';
        return;
      }
      mountTickets.innerHTML = list.map(function (ticket) {
        return '<details class="faq-item"><summary><span>' + escapeHtml(ticket.number) + " · " + escapeHtml(ticket.subject) + '</span><span class="badge ' + (ticket.status === "open" ? "badge-yellow" : "badge-green") + '">' + ticket.status + "</span></summary>" +
          '<p><strong>' + escapeHtml(ticket.topic) + "</strong> · opened " + formatDateTime(ticket.date) + (ticket.order ? " · order " + escapeHtml(ticket.order) : "") + "</p>" +
          '<p style="white-space:pre-line">' + escapeHtml(ticket.message) + "</p>" +
          "<p class=\"small muted\">Replies from support will appear in your account.</p></details>";
      }).join("");
    }
    renderTickets();

    $("#support-form").addEventListener("submit", function (event) {
      event.preventDefault();
      var name = $("#sup-name").value.trim();
      var email = $("#sup-email").value.trim();
      var subject = $("#sup-subject").value.trim();
      var message = $("#sup-message").value.trim();
      if (name.length < 2) return toast("Enter your name.");
      if (!isValidEmail(email)) return toast("Enter a valid email.");
      if (subject.length < 4) return toast("Add a short subject.");
      if (message.length < 10) return toast("Add a few more details.");
      var attachment = $("#sup-attachment").files[0];
      var list = read(TICKETS_KEY, []);
      list.unshift({
        id: Date.now(), number: "TKT-" + String(Date.now()).slice(-7), name: name, email: email,
        topic: $("#sup-topic").value, order: $("#sup-order").value.trim(), subject: subject, message: message,
        attachment: attachment ? attachment.name : null, status: "open", date: new Date().toISOString()
      });
      write(TICKETS_KEY, list);
      this.reset();
      $("#sup-name").value = name;
      $("#sup-email").value = email;
      toast("Request sent. We'll reply within one business day.");
      renderTickets();
    });
  }

  /* ══════════════════════════════════════════════════
     Tracking
     ══════════════════════════════════════════════════ */
  function renderTrackPage() {
    var mount = $("#track-content");
    if (!mount) return;
    var prefill = new URLSearchParams(location.search).get("order") || "";
    mount.innerHTML =
      '<div class="doc-hero"><p class="eyebrow">Order tracking</p><h1 class="display">Where is my order?</h1>' +
      "<p>Enter the order number from your confirmation.</p></div>" +
      '<form class="panel" id="track-form" style="margin-top:1rem;display:flex;flex-wrap:wrap;gap:.5rem;align-items:end">' +
        '<div class="field" style="flex:1;min-width:14rem"><label class="label" for="track-input">Order number</label><input class="input" id="track-input" value="' + escapeHtml(prefill) + '" placeholder="DRM-2026-1001" autocomplete="off"></div>' +
        '<button class="btn btn-dark" type="submit">Track order</button>' +
      "</form>" +
      '<div class="pill-row" style="margin-top:.5rem">' + allOrders().slice(0, 4).map(function (order) {
        return '<button type="button" class="chip" data-track-sample="' + escapeHtml(order.number) + '">' + escapeHtml(order.number) + "</button>";
      }).join("") + "</div>" +
      '<div id="track-result" style="margin-top:1rem"></div>' +
      '<section class="panel" style="margin-top:1rem"><div class="panel-head"><h2>All order statuses</h2><p>What each step means</p></div><div class="pill-row">' +
        Object.keys(STATUS_LABEL).map(function (status) { return '<span class="chip">' + escapeHtml(STATUS_LABEL[status]) + "</span>"; }).join("") +
      "</div></section>";

    function show(orderNumber) {
      var order = allOrders().find(function (item) { return item.number === orderNumber.trim(); });
      var result = $("#track-result");
      if (!order) {
        result.innerHTML = '<div class="empty-state"><div class="big">📦</div><h2>No order with that number</h2><p>Check the confirmation email, or try one of the sample numbers above.</p></div>';
        return;
      }
      var overrides = read("dollarama-preview-order-status", {});
      var globalOverrides = read("dollarama-preview-order-status-global", {});
      var status = globalOverrides[order.number] || overrides[order.number] || order.status;
      var timeline = (order.timeline || []).slice();
      if (status && !timeline.some(function (event) { return event.status === status; })) {
        timeline.push({ status: status, message: "Status updated.", date: new Date().toISOString() });
      }
      var progress = orderProgress({ timeline: timeline });
      var tracking = "DRM" + order.number.replace(/\D/g, "").slice(-10) + "US";
      result.innerHTML =
        '<section class="panel"><div class="panel-head"><div><h2>' + escapeHtml(order.number) + '</h2><p>Placed ' + formatDate(order.date) + " · " + orderItemCount(order) + " item" + (orderItemCount(order) === 1 ? "" : "s") + " · " + money(orderTotal(order)) + "</p></div>" +
          '<span class="badge badge-yellow">' + escapeHtml(STATUS_LABEL[status] || status) + "</span></div>" +
          '<div class="progress-mini" aria-label="Order progress"><span style="width:' + Math.max(8, Math.round(((progress + 1) / ORDER_FLOW.length) * 100)) + '%"></span></div>' +
          '<p class="small muted" style="margin-top:.4rem">Tracking number: <strong>' + tracking + "</strong> · Carrier: Dollarama Express</p>" +
          '<ol class="timeline">' + ORDER_FLOW.map(function (step, index) {
            var event = timeline.find(function (item) { return item.status === step; });
            var cls = event ? (index === progress ? "current" : "done") : "";
            return '<li class="timeline-item ' + cls + '"><span class="timeline-dot"></span><div><p>' + STATUS_LABEL[step] + "</p><span>" + (event ? escapeHtml(event.message) + " · " + formatDateTime(event.date) : "Waiting") + "</span></div></li>";
          }).join("") + "</ol>" +
        "</section>";
    }

    $("#track-form").addEventListener("submit", function (event) {
      event.preventDefault();
      if (!$("#track-input").value.trim()) return toast("Enter an order number.");
      show($("#track-input").value);
    });
    $$("[data-track-sample]").forEach(function (button) {
      button.addEventListener("click", function () { $("#track-input").value = button.dataset.trackSample; show(button.dataset.trackSample); });
    });
    if (prefill) show(prefill);
  }

  /* ══════════════════════════════════════════════════
     Checkout
     ══════════════════════════════════════════════════ */
  var checkoutState = null;

  function initCheckout() {
    var entries = D.cartEntries();
    var mount = $("#checkout-content");
    if (!mount) return;
    if (!entries.length) {
      mount.innerHTML = '<div class="empty-state" style="margin-top:1.2rem"><div class="big">🛍️</div><h2>Your cart is empty</h2><p>Add something you like, then come back to check out.</p><a class="btn btn-dark btn-sm" style="margin-top:.7rem" href="shop.html">Browse products</a></div>';
      return;
    }
    var savedAddresses = addresses();
    checkoutState = {
      step: 1,
      info: { name: profile().name, email: profile().email, phone: profile().phone },
      addressId: savedAddresses.length ? savedAddresses[0].id : "new",
      newAddress: { name: profile().name, line1: "", line2: "", city: "", state: "", postal: "", country: D.countryConfig().label, phone: "" },
      shipping: "standard",
      payment: "cod",
      notes: "",
      accepted: false
    };
    renderCheckout();
  }

  function checkoutTotals() {
    var subtotal = D.cartSubtotal();
    var result = D.couponResult(subtotal);
    var shipping = checkoutState.shipping === "express" ? Number(D.SITE.expressShipping || 1499) : D.shippingCost(subtotal);
    if (result.freeShipping && checkoutState.shipping === "standard") shipping = 0;
    var discounted = Math.max(0, subtotal - result.discount);
    return { subtotal: subtotal, coupon: result, shipping: shipping, tax: 0, total: discounted + shipping };
  }

  function selectedAddress() {
    if (checkoutState.addressId === "new") {
      var a = checkoutState.newAddress;
      return { name: a.name, line1: a.line1, line2: a.line2, city: a.city, state: a.state, postal: a.postal, country: a.country, phone: a.phone };
    }
    var found = addresses().find(function (address) { return String(address.id) === String(checkoutState.addressId); });
    return found ? { name: found.name, line1: found.line1, line2: found.line2, city: found.city, state: found.state, postal: found.postal, country: found.country, phone: found.phone } : null;
  }

  function stepValid(step) {
    if (step === 1) {
      if (checkoutState.info.name.trim().length < 2) return "Enter your full name.";
      if (!isValidEmail(checkoutState.info.email)) return "Enter a valid email.";
      if (checkoutState.info.phone.trim().length < 6) return "Enter a phone number for delivery updates.";
    }
    if (step === 2) {
      var address = selectedAddress();
      if (!address) return "Choose a shipping address.";
      if (!address.line1 || !address.city || !address.state || !address.postal) return "Complete the street, city, state and postal code.";
    }
    if (step === 5 && !checkoutState.accepted) return "Please accept the terms and return policy.";
    return "";
  }

  function goToStep(step) {
    checkoutState.step = Math.max(1, Math.min(6, step));
    renderCheckout();
    var top = $("#checkout-content");
    if (top) top.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function renderCheckout() {
    var mount = $("#checkout-content");
    var totals = checkoutTotals();
    var entries = D.cartEntries();
    var steps = ["Information", "Address", "Delivery", "Cash on Delivery (COD)", "Review", "Place order"];
    var stepNames = ["Your details", "Shipping address", "Delivery method", "Cash on Delivery (COD)", "Review your order", "Confirm and place"];

    var body = "";
    if (checkoutState.step === 1) {
      body = '<div class="form-grid">' +
        '<div class="field"><label class="label" for="co-name">Full name</label><input class="input" id="co-name" value="' + escapeHtml(checkoutState.info.name) + '"></div>' +
        '<div class="field"><label class="label" for="co-email">Email</label><input class="input" id="co-email" type="email" value="' + escapeHtml(checkoutState.info.email) + '"></div>' +
        '<div class="field"><label class="label" for="co-phone">Phone</label><input class="input" id="co-phone" type="tel" value="' + escapeHtml(checkoutState.info.phone) + '"></div>' +
      "</div>" + showNotice("You can check out as a guest. An account makes tracking and returns easier.", "");
    } else if (checkoutState.step === 2) {
      var saved = addresses();
      body = '<div class="pill-row" role="radiogroup" aria-label="Shipping address">' + saved.map(function (address) {
        return '<label class="option-card" style="flex:1;min-width:15rem"><input type="radio" name="address-choice" value="' + address.id + '"' + (String(checkoutState.addressId) === String(address.id) ? " checked" : "") + ">" +
          "<span><strong>" + escapeHtml(address.label) + (address.isDefault ? " · default" : "") + "</strong><span>" + escapeHtml(address.name) + ", " + escapeHtml(address.line1) + (address.line2 ? ", " + escapeHtml(address.line2) : "") + ", " + escapeHtml(address.city) + ", " + escapeHtml(address.state) + " " + escapeHtml(address.postal) + " · " + escapeHtml(address.country) + "</span></span></label>";
      }).join("") +
        '<label class="option-card" style="flex:1;min-width:15rem"><input type="radio" name="address-choice" value="new"' + (checkoutState.addressId === "new" ? " checked" : "") + "><span><strong>Use a new address</strong><span>Enter it below</span></span></label></div>" +
        '<div class="form-grid" id="new-address-fields" style="margin-top:.7rem"' + (checkoutState.addressId === "new" ? "" : " hidden") + ">" +
          '<div class="field full"><label class="label" for="addr-line1">Street address</label><input class="input" id="addr-line1" value="' + escapeHtml(checkoutState.newAddress.line1) + '"></div>' +
          '<div class="field"><label class="label" for="addr-line2">Apartment, suite <span class="font-normal muted">(optional)</span></label><input class="input" id="addr-line2" value="' + escapeHtml(checkoutState.newAddress.line2) + '"></div>' +
          '<div class="field"><label class="label" for="addr-city">City</label><input class="input" id="addr-city" value="' + escapeHtml(checkoutState.newAddress.city) + '"></div>' +
          '<div class="field"><label class="label" for="addr-state">State / province</label><input class="input" id="addr-state" value="' + escapeHtml(checkoutState.newAddress.state) + '"></div>' +
          '<div class="field"><label class="label" for="addr-postal">Postal code</label><input class="input" id="addr-postal" value="' + escapeHtml(checkoutState.newAddress.postal) + '"></div>' +
          '<div class="field"><label class="label" for="addr-country">Country</label><select class="select" id="addr-country">' + Object.keys(D.SITE.countries || {}).map(function (code) {
            var label = D.SITE.countries[code].label;
            return '<option' + (label === checkoutState.newAddress.country ? " selected" : "") + ">" + escapeHtml(label) + "</option>";
          }).join("") + "</select></div>" +
        "</div>";
    } else if (checkoutState.step === 3) {
      body = [["standard", "Standard delivery", "3–6 business days", totals.coupon.freeShipping || D.cartSubtotal() >= (D.SITE.freeShipping || 5000) ? 0 : D.shippingCost(D.cartSubtotal())],
        ["express", "Express delivery", "1–3 business days", Number(D.SITE.expressShipping || 1499)]].map(function (option) {
        return '<label class="option-card"><input type="radio" name="shipping-choice" value="' + option[0] + '"' + (checkoutState.shipping === option[0] ? " checked" : "") + ">" +
          "<span><strong>" + option[1] + "</strong><span>" + option[2] + "</span></span><span class=\"price\">" + (option[3] === 0 ? "Free" : money(option[3])) + "</span></label>";
      }).join("") + showNotice("Delivery estimates start when the seller hands the parcel to the carrier.", "");
    } else if (checkoutState.step === 4) {
      body = '<label class="option-card"><input type="radio" name="payment-choice" value="cod" checked><span><strong>Cash on Delivery (COD)</strong><span>Pay the carrier in cash when your parcel arrives.</span></span></label>' +
        showNotice("Cash on Delivery (COD) is the only payment method available. No card or online payment is needed.", "");
    } else if (checkoutState.step === 5) {
      var address = selectedAddress() || {};
      body = '<div class="review-box"><strong>Contact</strong><br>' + escapeHtml(checkoutState.info.name) + " · " + escapeHtml(checkoutState.info.email) + " · " + escapeHtml(checkoutState.info.phone) + "</div>" +
        '<div class="review-box"><strong>Ship to</strong><br>' + [address.name, address.line1, address.line2, address.city + ", " + address.state + " " + address.postal, address.country].filter(Boolean).map(escapeHtml).join("<br>") + "</div>" +
        '<div class="review-box"><strong>Delivery</strong><br>' + (checkoutState.shipping === "express" ? "Express · 1–3 business days" : "Standard · 3–6 business days") + " · " + (totals.shipping === 0 ? "Free" : money(totals.shipping)) + "</div>" +
        '<div class="review-box"><strong>Payment</strong><br>Cash on Delivery (COD)</div>' +
        '<div class="form-grid" style="margin-top:.6rem"><div class="field full"><label class="label" for="order-notes">Delivery note <span class="font-normal muted">(optional)</span></label><textarea class="textarea" id="order-notes" rows="2" maxlength="500">' + escapeHtml(checkoutState.notes) + "</textarea></div></div>" +
        '<label class="small muted" style="display:flex;gap:.45rem;align-items:flex-start;margin-top:.6rem"><input type="checkbox" id="accept-terms"' + (checkoutState.accepted ? " checked" : "") + ' style="margin-top:.2rem"> I agree to the <a class="link-inline" href="terms-and-conditions.html">terms</a> and <a class="link-inline" href="return-refund-policy.html">return policy</a>, and confirm my details are correct.</label>';
    } else {
      body = '<div class="notice ok">' + icon("check-circle", 14) + "<span>Everything is ready. Place your order to see the confirmation and tracking flow.</span></div>" +
        '<div class="review-box" style="margin-top:.6rem"><strong>' + entries.length + " line item" + (entries.length === 1 ? "" : "s") + "</strong> · " + money(totals.total) + " estimated total<br>Payment: Cash on Delivery (COD) · Delivery: " + checkoutState.shipping + "</div>" +
        '<button class="btn btn-dark" type="button" id="place-order" style="margin-top:.7rem">' + icon("lock", 14) + " Place order</button>";
    }

    mount.innerHTML =
      '<div class="dash-head" style="margin-top:.6rem"><div><h1 class="display">Checkout</h1><p>Step ' + checkoutState.step + " of 6 · " + stepNames[checkoutState.step - 1] + "</p></div>" +
        '<a class="btn btn-ghost btn-sm" href="cart.html">' + icon("arrow-left", 13) + " Back to cart</a></div>" +
      '<div class="steps">' + steps.map(function (step, index) {
        var n = index + 1;
        return '<span class="step ' + (n === checkoutState.step ? "active" : n < checkoutState.step ? "done" : "") + '"><span class="num">' + (n < checkoutState.step ? "✓" : n) + "</span>" + step + "</span>";
      }).join("") + "</div>" +
      '<div class="checkout-grid"><section class="checkout-section"><h2>' + stepNames[checkoutState.step - 1] + "</h2>" + body +
        '<div class="pill-row" style="margin-top:.9rem;justify-content:space-between">' +
          '<button class="btn btn-ghost btn-sm" type="button" id="checkout-back"' + (checkoutState.step === 1 ? " disabled" : "") + ">Back</button>" +
          (checkoutState.step < 6 ? '<button class="btn btn-dark btn-sm" type="button" id="checkout-next">Continue</button>' : "") +
        "</div></section>" +
        '<aside class="summary-card"><h2>Your order</h2><ul class="checkout-lines">' + entries.map(function (entry) {
          return '<li><img src="' + D.productImage(entry.product, 1) + '" alt="" width="600" height="600"><span><strong>' + escapeHtml(entry.product.name) + "</strong>" + (entry.variant ? "<span>" + escapeHtml(entry.variant) + " · </span>" : "") + "<span>Qty " + entry.qty + "</span></span><span class=\"price\">" + money(entry.product.price * entry.qty) + "</span></li>";
        }).join("") + "</ul>" +
          '<div style="margin-top:.5rem"><div class="summary-row"><span>Subtotal</span><span>' + money(totals.subtotal) + "</span></div>" +
          (totals.coupon.discount ? '<div class="summary-row" style="color:var(--green)"><span>Coupon</span><span>−' + money(totals.coupon.discount) + "</span></div>" : "") +
          '<div class="summary-row"><span>Shipping</span><span>' + (totals.shipping === 0 ? "Free" : money(totals.shipping)) + "</span></div>" +
          '<div class="summary-row total"><span>Total</span><span>' + money(totals.total) + "</span></div></div>" +
          '<p class="checkout-note">' + icon("lock", 11) + " Cash on Delivery (COD) · pay the carrier when your parcel arrives.</p></aside></div>";

    function syncInputs() {
      if (checkoutState.step === 1) {
        checkoutState.info.name = $("#co-name").value;
        checkoutState.info.email = $("#co-email").value;
        checkoutState.info.phone = $("#co-phone").value;
      }
      if (checkoutState.step === 2) {
        var choice = $("input[name='address-choice']:checked");
        if (choice) checkoutState.addressId = choice.value;
        if (checkoutState.addressId === "new") {
          checkoutState.newAddress.line1 = $("#addr-line1").value;
          checkoutState.newAddress.line2 = $("#addr-line2").value;
          checkoutState.newAddress.city = $("#addr-city").value;
          checkoutState.newAddress.state = $("#addr-state").value;
          checkoutState.newAddress.postal = $("#addr-postal").value;
          checkoutState.newAddress.country = $("#addr-country").value;
        }
      }
      if (checkoutState.step === 3) {
        var ship = $("input[name='shipping-choice']:checked");
        if (ship) checkoutState.shipping = ship.value;
      }
      if (checkoutState.step === 4) {
        var pay = $("input[name='payment-choice']:checked");
        if (pay) checkoutState.payment = pay.value;
      }
      if (checkoutState.step === 5) {
        checkoutState.notes = $("#order-notes") ? $("#order-notes").value : "";
        checkoutState.accepted = $("#accept-terms") ? $("#accept-terms").checked : false;
      }
    }

    var back = $("#checkout-back");
    if (back) back.addEventListener("click", function () { syncInputs(); goToStep(checkoutState.step - 1); });
    var next = $("#checkout-next");
    if (next) next.addEventListener("click", function () {
      syncInputs();
      var problem = stepValid(checkoutState.step);
      if (problem) return toast(problem);
      goToStep(checkoutState.step + 1);
    });
    $$("input, textarea, select", mount).forEach(function (input) {
      input.addEventListener("change", function () {
        syncInputs();
        if (input.name === "payment-choice" || input.name === "address-choice" || input.name === "shipping-choice") renderCheckout();
      });
    });
    var place = $("#place-order");
    if (place) place.addEventListener("click", function () { placeOrder(); });
  }

  function placeOrder() {
    var address = selectedAddress();
    var totals = checkoutTotals();
    var entries = D.cartEntries();
    var number = "DRM-" + new Date().toISOString().slice(2, 10).replace(/-/g, "") + "-" + String(Math.floor(Math.random() * 90000 + 10000));
    var now = new Date().toISOString();
    var customerUid = (D.uidForEmail ? D.uidForEmail(checkoutState.info.email) : "") || "";
    var order = {
      id: Date.now(),
      number: number,
      date: now.slice(0, 10),
      status: "placed",
      paymentStatus: "pending",
      paymentMethod: "cod",
      card: null,
      items: entries.map(function (entry) {
        var product = entry.product;
        return {
          productId: product.id, qty: entry.qty, variant: entry.variant,
          name: product.name, price: product.price, store: product.store,
          sellerEmail: product.sellerEmail || undefined
        };
      }),
      subtotal: totals.subtotal, discount: totals.coupon.discount, shipping: totals.shipping, tax: 0, total: totals.total,
      coupon: totals.coupon.code,
      address: address,
      customer: { name: checkoutState.info.name, email: checkoutState.info.email, phone: checkoutState.info.phone, uid: customerUid },
      customerUid: customerUid,
      notes: checkoutState.notes,
      timeline: [
        { status: "placed", message: "Order placed.", date: now }
      ]
    };
    // A cart made up entirely of one seller's storefront listings is that
    // seller's order; mixed/static carts stay unassigned for the marketplace.
    var sellerEmails = entries.map(function (entry) { return entry.product.sellerEmail || ""; });
    if (sellerEmails.length && sellerEmails.every(function (email) { return email && email === sellerEmails[0]; })) {
      order.sellerEmail = sellerEmails[0];
      order.sellerName = entries[0].product.store || sellerEmails[0];
    }
    var list = localOrders();
    list.unshift(order);
    write(ORDERS_KEY, list);
    var globalOrders = read("dollarama-preview-all-orders", []);
    globalOrders.unshift(Object.assign({}, order, { customerEmail: order.customer.email }));
    write("dollarama-preview-all-orders", globalOrders);
    var account = D.currentUser();
    if (account && account.email) {
      var registry = read("dollarama-preview-registered-users", []);
      registry = registry.map(function (entry) {
        if (String(entry.email).toLowerCase() !== String(account.email).toLowerCase()) return entry;
        return Object.assign({}, entry, { orders: (entry.orders || 0) + 1, spent: (entry.spent || 0) + order.total });
      });
      write("dollarama-preview-registered-users", registry);
    }
    write(D.keys.cart, {});
    if (checkoutState.accepted) write("dollarama-preview-coupon", null);
    location.href = "confirmation.html?order=" + encodeURIComponent(number);
  }

  /* ══════════════════════════════════════════════════
     Confirmation
     ══════════════════════════════════════════════════ */
  function renderConfirmationPage() {
    var mount = $("#confirmation-content");
    if (!mount) return;
    var number = new URLSearchParams(location.search).get("order") || "";
    var order = allOrders().find(function (item) { return item.number === number; });
    if (!order) {
      mount.innerHTML = '<div class="empty-state" style="margin-top:1.5rem"><div class="big">🧾</div><h2>Order not found</h2><p>We couldn&rsquo;t find that order. Check the order number or place an order from checkout first.</p><a class="btn btn-dark btn-sm" style="margin-top:.7rem" href="shop.html">Start shopping</a></div>';
      return;
    }
    mount.innerHTML =
      '<div class="success-hero"><span class="success-icon">' + icon("check", 26) + "</span>" +
        '<h1 class="display">Thank you, ' + escapeHtml(String(order.customer ? order.customer.name : "friend").split(" ")[0]) + "!</h1>" +
        "<p>Your order is confirmed. Keep your order number handy to track delivery.</p>" +
        '<span class="order-number">' + escapeHtml(order.number) + "</span></div>" +
      '<div class="checkout-grid"><section class="checkout-section"><h2>Order summary</h2>' +
        '<ul class="checkout-lines">' + (order.items || []).map(function (item) {
          var product = productById(item.productId);
          if (!product) return "";
          var itemPrice = Number(item.price);
          var unitPrice = item.price !== undefined && item.price !== null && isFinite(itemPrice) && itemPrice >= 0 ? itemPrice : product.price;
          var displayProduct = item.name ? Object.assign({}, product, { name: item.name, store: item.store || product.store }) : product;
          return '<li><img src="' + D.productImage(displayProduct, 1) + '" alt="" width="600" height="600"><span><strong>' + escapeHtml(displayProduct.name) + "</strong>" + (item.variant ? "<span>" + escapeHtml(item.variant) + " · </span>" : "") + "<span>Qty " + item.qty + "</span></span><span class=\"price\">" + money(unitPrice * item.qty) + "</span></li>";
        }).join("") + "</ul>" +
        '<div style="margin-top:.5rem"><div class="summary-row"><span>Subtotal</span><span>' + money(order.subtotal || orderTotal(order)) + "</span></div>" +
        (order.discount ? '<div class="summary-row" style="color:var(--green)"><span>Coupon' + (order.coupon ? " · " + escapeHtml(order.coupon) : "") + "</span><span>−" + money(order.discount) + "</span></div>" : "") +
        (order.shipping ? '<div class="summary-row"><span>Shipping</span><span>' + money(order.shipping) + "</span></div>" : "") +
        (order.tax ? '<div class="summary-row"><span>Tax</span><span>' + money(order.tax) + "</span></div>" : "") +
        '<div class="summary-row total"><span>Total</span><span>' + money(order.total || orderTotal(order)) + "</span></div></div></section>" +
      '<aside class="summary-card"><h2>What happens next</h2><ol class="timeline">' +
        ["Sellers prepare your items", "You get a shipping notification", "Track each parcel from your account"].map(function (step, index) {
          return '<li class="timeline-item ' + (index === 0 ? "current" : "") + '"><span class="timeline-dot"></span><div><p>' + step + "</p><span>" + (index === 0 ? "Now" : "Coming up") + "</span></div></li>";
        }).join("") + "</ol>" +
        '<div class="pill-row" style="margin-top:.8rem"><a class="btn btn-dark btn-sm" href="track.html?order=' + encodeURIComponent(order.number) + '">Track order</a><a class="btn btn-outline btn-sm" href="account.html#orders">My orders</a></div>' +
        '<a class="link-arrow" style="display:inline-flex;margin-top:.8rem" href="shop.html">Keep shopping ' + icon("arrow", 12) + "</a></aside></div>";
  }

  /* ══════════════════════════════════════════════════
     Legal / company documents
     ══════════════════════════════════════════════════ */
  function renderDocPage() {
    var mount = $("#doc-content");
    if (!mount) return;
    var legal = document.body.dataset.page === "legal";
    var slug = legal ? document.body.dataset.doc : document.body.dataset.topic;
    var source = legal ? (window.LEGAL_DOCS || {}) : (window.COMPANY_PAGES || {});
    var doc = source[slug];
    if (!doc) {
      mount.innerHTML = '<div class="empty-state"><h2>Page not found</h2><p><a class="link-inline" href="sitemap.html">Open the sitemap</a>.</p></div>';
      return;
    }
    var related = legal ? Object.keys(source).filter(function (key) { return key !== slug; }).slice(0, 6) : Object.keys(source).filter(function (key) { return key !== slug; });
    mount.innerHTML =
      '<div class="doc-page"><p class="eyebrow">' + (legal ? "Legal & policies" : "Company") + "</p>" +
      '<h1 class="display">' + escapeHtml(doc.title) + "</h1>" +
      '<div class="doc-meta">' + (doc.updated ? "<span>Last updated " + escapeHtml(doc.updated) + "</span>" : "") + '<span class="badge badge-yellow">Template</span></div>' +
      '<p class="doc-intro">' + escapeHtml(doc.intro) + "</p>" +
      (doc.notice ? '<div class="notice warn" style="margin-top:.8rem">' + icon("alert", 14) + "<span>" + escapeHtml(doc.notice) + "</span></div>" : "") +
      (doc.sections && doc.sections.length ? '<div class="doc-toc"><p>On this page</p><ol>' + doc.sections.map(function (section, index) {
        return '<li><a href="#sec-' + index + '">' + escapeHtml(section[0]) + "</a></li>";
      }).join("") + "</ol></div>" : "") +
      (doc.sections || []).map(function (section, index) {
        return '<section class="doc-section" id="sec-' + index + '"><h2>' + escapeHtml(section[0]) + "</h2><p>" + escapeHtml(section[1]) + "</p></section>";
      }).join("") +
      '<div class="doc-related"><span class="small muted" style="width:100%">More ' + (legal ? "policies" : "company pages") + ":</span>" + related.map(function (key) {
        return '<a class="chip" href="' + (legal ? key : key) + '.html">' + escapeHtml(source[key].title) + "</a>";
      }).join("") + "</div></div>";
  }

  /* ══════════════════════════════════════════════════
     Boot
     ══════════════════════════════════════════════════ */
  function init() {
    var page = document.body.dataset.page;
    if (page === "categories") renderCategoriesPage();
    if (page === "auth") renderAuthPage();
    if (page === "sellers") {
      renderSellersPage();
      // Seller storefronts sync in asynchronously; refresh the directory when
      // store profiles / catalogs / roles arrive.
      var sellersTimer = null;
      var refreshSellers = function () {
        if (sellersTimer) clearTimeout(sellersTimer);
        sellersTimer = setTimeout(function () {
          sellersTimer = null;
          renderSellersPage();
          D.reveal();
        }, 80);
      };
      window.addEventListener("drm:sync", refreshSellers);
      window.addEventListener("drm:sync-ready", refreshSellers);
      window.addEventListener("storage", function (event) {
        var key = event && event.key ? String(event.key) : "";
        if (!key || key === "dollarama-preview-registered-users" || key.indexOf("dollarama-preview-role-overrides") === 0 || key.indexOf("dollarama-preview-seller-application") === 0 || key.indexOf("dollarama-preview-store-profile") === 0 || key.indexOf("dollarama-preview-seller-catalog") === 0) refreshSellers();
      });
    }
    if (page === "seller-apply") renderSellerApplyPage();
    if (page === "faq") renderFaqPage();
    if (page === "support") renderSupportPage();
    if (page === "track") renderTrackPage();
    if (page === "checkout") initCheckout();
    if (page === "confirmation") renderConfirmationPage();
    if (page === "legal" || page === "company") renderDocPage();
    D.reveal();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
