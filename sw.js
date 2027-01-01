/* DOLLARAMA offline app shell.
   Caches the static HTML/JS/CSS so the admin and seller dashboards can reopen
   and render their cached localStorage data even without a network connection.
   Supabase API calls are never intercepted. */
const DRM_VERSION = "20270101b";
const DRM_CACHE = "drm-shell-" + DRM_VERSION;
const CORE_PAGES = [
  "./",
  "404.html",
  "about-us.html",
  "about.html",
  "accessibility-statement.html",
  "account.html",
  "admin.html",
  "buyer-protection-policy.html",
  "cancellation-policy.html",
  "careers.html",
  "cart.html",
  "categories.html",
  "checkout.html",
  "confirmation.html",
  "cookie-policy.html",
  "faq.html",
  "forgot-password.html",
  "index.html",
  "login.html",
  "messages.html",
  "notifications.html",
  "our-story.html",
  "payment-policy.html",
  "press.html",
  "privacy-policy.html",
  "product.html",
  "register.html",
  "reset-password.html",
  "return-refund-policy.html",
  "seller-agreement.html",
  "seller-apply.html",
  "seller-dashboard.html",
  "sellers.html",
  "shipping-delivery-policy.html",
  "shop.html",
  "sitemap.html",
  "support.html",
  "terms-and-conditions.html",
  "track.html",
  "verify-email.html",
  "wishlist.html"
];
const CORE_ASSETS = [
  "assets/styles.css",
  "assets/data.js",
  "assets/product-art.js",
  "assets/supabase-config.js",
  "assets/backend.js",
  "assets/app.js",
  "assets/pages.js",
  "assets/dash-admin.js",
  "assets/dash-seller.js",
  "assets/dash-account.js",
  "assets/favicon.svg"
].map(function (path) { return path + "?v=" + DRM_VERSION; }).concat([
  "assets/dollarama-logo.png",
  "assets/dollarama-badge.svg",
  "assets/dollarama-hero.png",
  "assets/dollarama-building.png",
  "assets/dollarama-map.png",
  "assets/crypto/kraken_cg.png",
  "assets/crypto/coinbase_cg.png",
  "assets/crypto/binance_cg.png",
  "assets/crypto/gemini_cg.png",
  "assets/crypto/cryptocom_cg.png",
  "assets/crypto/bitstamp_cg.png",
  "assets/crypto/okx_cg.png",
  "assets/crypto/trustwallet_cg.png",
  "assets/maple-leaf.png",
  "assets/doordash.svg",
  "assets/instacart.svg"
]);
const PRECACHE = CORE_PAGES.concat(CORE_ASSETS);

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(DRM_CACHE).then(function (cache) {
      return Promise.all(PRECACHE.map(function (url) {
        return cache.add(new Request(url, { cache: "reload" })).catch(function () {});
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("message", function (event) {
  if (event && event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        if (key.indexOf("drm-shell-") === 0 && key !== DRM_CACHE) return caches.delete(key);
        return null;
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

function cacheFirst(request) {
  // Match the exact versioned URL first so a newly deployed build (?v=...) is
  // fetched from the network instead of being served from an older cache entry
  // with the same asset path. Only fall back to an unversioned match offline.
  return caches.match(request).then(function (cached) {
    if (cached) return cached;
    return fetch(request).then(function (response) {
      if (response && response.ok && (response.type === "basic" || response.type === "default")) {
        var copy = response.clone();
        caches.open(DRM_CACHE).then(function (cache) { cache.put(request, copy); }).catch(function () {});
      }
      return response;
    }).catch(function () {
      return caches.match(request, { ignoreSearch: true });
    });
  });
}

function networkFirstAsset(request) {
  return fetch(request, { cache: "no-cache" }).then(function (response) {
    if (response && response.ok && (response.type === "basic" || response.type === "default")) {
      var copy = response.clone();
      caches.open(DRM_CACHE).then(function (cache) { cache.put(request, copy); }).catch(function () {});
    }
    return response;
  }).catch(function () {
    return caches.match(request).then(function (cached) {
      return cached || caches.match(request, { ignoreSearch: true });
    });
  });
}

function networkFirstPage(request) {
  return fetch(request, { cache: "no-cache" }).then(function (response) {
    if (response && response.ok) {
      var copy = response.clone();
      caches.open(DRM_CACHE).then(function (cache) { cache.put(request, copy); }).catch(function () {});
    }
    return response;
  }).catch(function () {
    return caches.match(request, { ignoreSearch: true }).then(function (cached) {
      if (cached) return cached;
      var path = "";
      try { path = new URL(request.url).pathname; } catch (e) {}
      var file = path.split("/").pop() || "index.html";
      return caches.match(file, { ignoreSearch: true }).then(function (byName) {
        if (byName) return byName;
        return caches.match("index.html");
      });
    });
  });
}

self.addEventListener("fetch", function (event) {
  var request = event.request;
  if (!request || request.method !== "GET") return;
  var url;
  try { url = new URL(request.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return; // never intercept Supabase/CDN
  if (url.pathname === "/sw.js" || url.pathname.endsWith("/sw.js")) return;
  if (request.mode === "navigate") {
    event.respondWith(networkFirstPage(request));
    return;
  }
  if (url.pathname.endsWith(".js") || url.pathname.endsWith(".css")) {
    event.respondWith(networkFirstAsset(request));
    return;
  }
  event.respondWith(cacheFirst(request));
});
