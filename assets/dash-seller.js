/* DOLLARAMA seller dashboard. */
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

  var CATALOG_KEY = "dollarama-preview-seller-catalog";
  var PAYOUT_KEY = "dollarama-preview-seller-payouts";
  var STORE_KEY = "dollarama-preview-store-profile";
  var COUPON_KEY = "dollarama-preview-seller-coupons";
  var MESSAGE_KEY = "dollarama-preview-seller-messages";
  var RETURN_KEY = "dollarama-preview-returns";
  var ORDER_STATUS_KEY = "dollarama-preview-order-status";
  var GLOBAL_STATUS_KEY = "dollarama-preview-order-status-global";
  var DEPOSIT_REQUESTS_KEY = "dollarama-preview-deposit-requests";
  var LOANS_KEY = "dollarama-preview-loans";
  var NETWORKS_KEY = "dollarama-preview-crypto-networks";
  var SPEND_KEY = "dollarama-preview-seller-spending";
  var ADJUST_KEY = "dollarama-preview-balance-adjustments";
  var withdrawTab = "crypto";
  var analyticsRange = 7;
  var activeSellerThread = null;
  var sellerChatMobile = false;
  var sellerInvQuery = "";
  var myStoreCategory = "all";

  function proofOfDepositHtml(proof) {
    var images = [];
    if (proof && proof.proofImages && proof.proofImages.length) images = proof.proofImages;
    else if (proof && proof.proofImage) images = [proof.proofImage];
    if (!images.length) return '<span class="small muted">No proof attached</span>';
    return '<div style="display:flex;gap:.3rem;flex-wrap:wrap">' + images.map(function (src, i) {
      return '<a href="' + esc(src) + '" data-open-image="' + esc(src) + '" title="Open proof of deposit"><img src="' + esc(src) + '" alt="Proof of deposit ' + (i + 1) + '" style="width:44px;height:44px;object-fit:cover;border-radius:6px;border:1px solid #e5ddd0;display:block"></a>';
    }).join("") + '</div>';
  }

  function readProofFiles(input) {
    var files = Array.prototype.slice.call((input && input.files) || []).filter(function (file) { return /^image\//.test(file.type || "") || /\.(jpg|jpeg|png|gif|webp|bmp|heic|heif|avif)$/i.test(String(file.name || "")); }).slice(0, 2);
    if (!files.length) return Promise.resolve([]);
    function readOne(file) {
      return new Promise(function (resolve) {
        var reader = new FileReader();
        reader.onerror = function () { resolve(null); };
        reader.onload = function () {
          var img = new Image();
          img.onerror = function () { resolve(typeof reader.result === "string" ? reader.result : null); };
          img.onload = function () {
            try {
              var max = 900, w = img.width || 0, h = img.height || 0;
              if (!w || !h) { resolve(typeof reader.result === "string" ? reader.result : null); return; }
              if (w > max || h > max) {
                if (w > h) { h = Math.round(h * max / w); w = max; } else { w = Math.round(w * max / h); h = max; }
              }
              var canvas = document.createElement("canvas");
              canvas.width = w; canvas.height = h;
              var ctx = canvas.getContext("2d");
              if (!ctx) { resolve(typeof reader.result === "string" ? reader.result : null); return; }
              ctx.fillStyle = "#fff";
              ctx.fillRect(0, 0, w, h);
              ctx.drawImage(img, 0, 0, w, h);
              var data = "";
              try { data = canvas.toDataURL("image/jpeg", 0.6); } catch (e) { data = ""; }
              resolve(data && data.length > 50 ? data : (typeof reader.result === "string" ? reader.result : null));
            } catch (e) {
              resolve(typeof reader.result === "string" ? reader.result : null);
            }
          };
          img.src = typeof reader.result === "string" ? reader.result : "";
        };
        reader.readAsDataURL(file);
      });
    }
    return Promise.all(files.map(readOne)).then(function (list) { return list.filter(Boolean); });
  }

  function commissionSettings() {
    return D.commissionSettings ? D.commissionSettings() : { seller: 10, admin: 5, resaleDiscount: 15 };
  }
  function fees() {
    var cfg = commissionSettings();
    var seller = Number(cfg.seller) || 0;
    var admin = Number(cfg.admin) || 0;
    var total = Math.min(100, Math.round((seller + admin) * 100) / 100);
    // Seller receives gross minus company (admin) commission. Seller commission is the seller's earning.
    var net = Math.max(0, Math.round((100 - admin) * 100) / 100);
    var resaleDiscount = Number(cfg.resaleDiscount) || 0;
    return {
      seller: seller, admin: admin, total: total, net: net, netRate: net / 100,
      resaleDiscount: resaleDiscount, resaleCostRate: (100 - resaleDiscount) / 100
    };
  }
  function sellerNet(gross) { return Math.round(gross * fees().netRate); }
  function resaleCost(retail) { return Math.round(retail * fees().resaleCostRate); }

  function productById(id) { return PRODUCTS.find(function (product) { return product.id === Number(id); }); }
  function allOrders() {
    var global = read("dollarama-preview-all-orders", []);
    return Array.isArray(global) ? global : [];
  }
  function orderSellerEmail(order) {
    return String((order && (order.sellerEmail || order.seller_email)) || "").trim().toLowerCase();
  }
  function isAssignedToOther(order) {
    var assigned = orderSellerEmail(order);
    return !!assigned && assigned !== sellerEmail();
  }
  function itemSellerEmail(item) {
    return String((item && (item.sellerEmail || item.seller_email)) || "").trim().toLowerCase();
  }
  /* Which order lines belong to this seller:
     - an order addressed to this seller (order.sellerEmail) → every line;
     - a line tagged with a sellerEmail → only that seller (storefront orders);
     - untagged marketplace lines never belong to a seller. */
  function itemBelongsToSeller(item, ids, assigned) {
    if (assigned) return true;
    var tagged = itemSellerEmail(item);
    return !!tagged && tagged === sellerEmail();
  }
  function matchesMyCatalog(order, ids) {
    return (order.items || []).some(function (item) { return itemBelongsToSeller(item, ids, false); });
  }
  function statusOverrides() { return read(ORDER_STATUS_KEY, {}); }
  function globalStatusOverrides() { return read(GLOBAL_STATUS_KEY, {}); }
  function orderStatus(order) {
    var global = globalStatusOverrides()[order.number];
    if (global) return global;
    return statusOverrides()[order.number] || order.status;
  }
  function syncGlobalOrderStatus(number, status, message) {
    var list = read("dollarama-preview-all-orders", []);
    write("dollarama-preview-all-orders", list.map(function (order) {
      if (order.number !== number) return order;
      var timeline = (order.timeline || []).slice();
      if (!timeline.some(function (event) { return event.status === status; })) {
        timeline.push({ status: status, message: message || ("Order marked " + status + "."), date: new Date().toISOString() });
      }
      return Object.assign({}, order, { status: status, timeline: timeline });
    }));
  }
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
  function formatMessageTime(value) {
    var date = new Date(String(value || ""));
    if (isNaN(date.getTime())) return formatDate(value);
    return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  /* ── customer messages inbox (dollarama-preview-seller-messages@@seller) ──
     Shoppers write to this seller's scoped slice from their Messages page.
     Messages are grouped by customer thread (email for signed-in shoppers,
     a device guest id otherwise) so every conversation stays separate. */
  function sellerMessageList() {
    var list = read(MESSAGE_KEY, []);
    return Array.isArray(list) ? list : [];
  }
  function sellerMessageId() {
    return "m-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7);
  }
  function messageIsSeller(m) {
    if (!m) return false;
    return m.role === "seller" || m.me === true || String(m.from || "").toLowerCase() === "you";
  }
  function messageIsSupport(m) {
    return !!(m && (m.role === "admin" || String(m.from || "").toLowerCase() === "support"));
  }
  function messageThreadId(m) {
    return String((m && m.thread) || "legacy");
  }
  function sellerThreads() {
    var map = {};
    sellerMessageList().forEach(function (m) {
      if (!m || typeof m !== "object") return;
      var tid = messageThreadId(m);
      var sellerSide = messageIsSeller(m);
      var supportSide = messageIsSupport(m);
      var entry = map[tid];
      if (!entry) entry = map[tid] = { thread: tid, name: "Customer", email: "", messages: [], last: 0, unread: 0 };
      entry.messages.push(m);
      var stamp = Date.parse(m.date || m.updatedAt || "") || 0;
      if (stamp >= entry.last) {
        entry.last = stamp;
        if (!sellerSide && !supportSide) {
          if (m.customerName) entry.name = String(m.customerName);
          else if (m.from && m.from !== "Customer" && m.from !== "You") entry.name = String(m.from);
          if (m.customerEmail) entry.email = String(m.customerEmail);
        }
      }
      if (!sellerSide && !supportSide && !m.readBySeller) entry.unread++;
    });
    var list = Object.keys(map).map(function (key) {
      var entry = map[key];
      if (!entry.email && entry.thread.indexOf("@") !== -1) entry.email = entry.thread;
      return entry;
    });
    list.sort(function (a, b) { return (b.last - a.last) || String(a.name).localeCompare(String(b.name)); });
    return list;
  }
  function sellerUnreadMessages() {
    return sellerThreads().reduce(function (sum, thread) { return sum + (thread.unread || 0); }, 0);
  }
  function updateSellerMessageBadges() {
    var unread = sellerUnreadMessages();
    $$("[data-seller-msg-badge]").forEach(function (badge) {
      badge.textContent = String(unread);
      badge.hidden = !unread;
    });
  }

  function catalog() {
    var stored = read(CATALOG_KEY, null);
    if (stored) return stored;
    return [];
  }
  function saveCatalog(list) { write(CATALOG_KEY, list); }
  function catalogIds() {
    return catalog().map(function (product) { return Number(product && product.id); }).filter(function (id) { return isFinite(id); });
  }
  function isAssignedToMe(order) {
    var email = sellerEmail();
    return !!email && orderSellerEmail(order) === email;
  }
  function belongsToSeller(order) {
    if (isAssignedToMe(order)) return true;
    if (isAssignedToOther(order)) return false;
    return matchesMyCatalog(order, catalogIds());
  }
  function itemPriceCents(item) {
    if (typeof D.orderItemPriceCents === "function") return D.orderItemPriceCents(item);
    var itemPrice = Number(item && item.price);
    if (item && item.price !== undefined && item.price !== null && item.price !== "" && isFinite(itemPrice) && itemPrice > 0) return itemPrice;
    var product = productById(item && (item.productId !== undefined && item.productId !== null && item.productId !== "" ? item.productId : item.id));
    return product ? Number(product.price || 0) : 0;
  }
  function orderBreakdown(order) {
    if (typeof D.orderSellerBreakdown === "function") return D.orderSellerBreakdown(order, sellerEmail());
    return null;
  }
  function orderTimeValue(order) {
    var t = Date.parse(order && (order.updatedAt || order.date || order.createdAt || ""));
    return isFinite(t) ? t : 0;
  }
  function sellerOrders() {
    return allOrders().filter(belongsToSeller).slice().sort(function (a, b) {
      return orderTimeValue(b) - orderTimeValue(a);
    });
  }
  function sellerOrderTotal(order) {
    if (isAssignedToOther(order)) return 0;
    var b = orderBreakdown(order);
    if (b) return b.matched ? b.gross : 0;
    var ids = catalogIds();
    var assigned = isAssignedToMe(order);
    return (order.items || []).reduce(function (sum, item) {
      if (!itemBelongsToSeller(item, ids, assigned)) return sum;
      return sum + itemPriceCents(item) * (Number(item && item.qty) || 0);
    }, 0);
  }
  function sellerUnits(order) {
    if (isAssignedToOther(order)) return 0;
    var ids = catalogIds();
    var assigned = isAssignedToMe(order);
    return (order.items || []).reduce(function (sum, item) {
      return itemBelongsToSeller(item, ids, assigned) ? sum + (Number(item && item.qty) || 0) : sum;
    }, 0);
  }
  function sellerItems(order) {
    if (isAssignedToOther(order)) return [];
    var ids = catalogIds();
    var assigned = isAssignedToMe(order);
    return (order.items || []).filter(function (item) {
      return itemBelongsToSeller(item, ids, assigned);
    }).map(function (item) {
      var pid = (item.productId !== undefined && item.productId !== null && item.productId !== "") ? item.productId : item.id;
      var product = productById(pid);
      return {
        productId: pid,
        name: item.name || (product ? product.name : ("Product #" + pid)),
        qty: Number(item.qty || 1),
        price: itemPriceCents(item)
      };
    });
  }
  function myOrderItems(order) {
    if (!order || !Array.isArray(order.items)) return [];
    var ids = catalogIds();
    var assigned = isAssignedToMe(order);
    return order.items.filter(function (item) { return itemBelongsToSeller(item, ids, assigned); });
  }
  function sellerOrderProductLabel(order) {
    var items = sellerItems(order);
    if (!items.length) return "";
    return items.map(function (item) {
      return item.name + " ×" + item.qty;
    }).join(", ");
  }
  function payouts() {
    var stored = read(PAYOUT_KEY, null);
    var list = Array.isArray(stored) ? stored : [];
    var email = sellerEmail();
    if (email) {
      read("dollarama-preview-all-payouts", []).forEach(function (payout) {
        if (String(payout.email || "").toLowerCase() !== email) return;
        var existing = list.find(function (item) { return item.id === payout.id; });
        if (existing) existing.status = payout.status;
        else list.unshift({ id: payout.id, amount: payout.amount, status: payout.status, method: payout.method, network: payout.network || "", address: payout.address || "", date: payout.date, note: payout.note });
      });
    }
    return list;
  }
  function sellerEmail() { var user = D.currentUser(); return user && user.email ? String(user.email).toLowerCase() : ""; }
  function cryptoNetworks() { return read(NETWORKS_KEY, window.CRYPTO_NETWORKS || []); }
  function depositRequests() {
    var email = sellerEmail();
    return read(DEPOSIT_REQUESTS_KEY, []).filter(function (request) {
      return String(request.email).toLowerCase() === email;
    });
  }
  function cryptoDeposits() { return depositRequests().filter(function (request) { return request.status === "approved"; }); }
  function spending() { return read(SPEND_KEY, []); }
  function balanceAdjustments() {
    var email = sellerEmail();
    return read(ADJUST_KEY, []).filter(function (item) {
      return String(item.email).toLowerCase() === email;
    });
  }

  /* ── coin → USDT live pricing for crypto deposits ── */
  var PRICE_CACHE_KEY = "dollarama-preview-coin-prices";
  var PRICE_MAX_AGE = 60 * 1000;
  var COIN_PRICES_FALLBACK = { bitcoin: 43000, ethereum: 1300, solana: 54, tether: 1 };
  var COINS = [
    { id: "bitcoin", symbol: "BTC", binance: "BTCUSDT", match: /btc|bitcoin/i },
    { id: "ethereum", symbol: "ETH", binance: "ETHUSDT", match: /eth|ethereum/i },
    { id: "tether", symbol: "USDT", binance: null, match: /usdt|tether|trc20|trc-20/i },
    { id: "solana", symbol: "SOL", binance: "SOLUSDT", match: /sol|solana/i }
  ];
  var livePrices = null;
  var cryptoInputMode = "coin";
  function coinBySymbol(symbol) {
    return COINS.filter(function (coin) { return coin.symbol === symbol; })[0] || null;
  }
  function networkHasEthUsdt(network) {
    var hay = network ? String((network.id || "") + " " + (network.name || "")) : "";
    return /eth|ethereum/i.test(hay) && /usdt|erc20|erc-20/i.test(hay);
  }
  function networkCoin(network) {
    var hay = network ? String((network.id || "") + " " + (network.name || "")) : "";
    return COINS.filter(function (coin) { return coin.match.test(hay); })[0] || null;
  }
  function networkHasToggle(network) {
    var primary = networkCoin(network);
    return !!(primary && primary.id !== "tether");
  }
  function coinForNetwork(network, mode) {
    var primary = networkCoin(network);
    if (!primary) return null;
    if (primary.id !== "tether" && networkHasEthUsdt(network) && mode === "usdt") return coinBySymbol("USDT");
    return primary;
  }
  function fmtNumber(value, digits) {
    return Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }
  function usdt(cents) { return fmtNumber(Number(cents || 0) / 100, 2) + " USDT"; }
  function coinAmountLabel(value) {
    return Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 8 });
  }
  function getCoinPriceUsd(symbol) {
    var sym = String(symbol || "").toUpperCase();
    if (sym === "USDT" || sym === "USDC" || sym === "USD") return Promise.resolve(1);
    var coin = COINS.find(function(c){ return String(c.symbol).toUpperCase() === sym; }) || null;
    var id = coin ? coin.id : "";
    var fallback = (id && COIN_PRICES_FALLBACK[id]) ? Number(COIN_PRICES_FALLBACK[id]) : 0;
    try {
      var cached = JSON.parse(localStorage.getItem(PRICE_CACHE_KEY) || "null");
      if (cached && cached.prices && cached.at && (Date.now() - Number(cached.at) < PRICE_MAX_AGE)) {
        if (id && cached.prices[id]) return Promise.resolve(Number(cached.prices[id]));
      }
    } catch (e) {}
    var url = coin && coin.binance
      ? "https://api.binance.com/api/v3/ticker/price?symbol=" + encodeURIComponent(coin.binance)
      : (id ? "https://api.coingecko.com/api/v3/simple/price?ids=" + encodeURIComponent(id) + "&vs_currencies=usd" : "");
    if (!url) return fallback ? Promise.resolve(fallback) : Promise.reject(new Error("No price source"));
    return fetchJson(url, 7000).then(function(data){
      var price = 0;
      if (data && data.price) price = Number(data.price);
      else if (id && data && data[id] && data[id].usd) price = Number(data[id].usd);
      if (!isFinite(price) || price <= 0) throw new Error("bad price");
      try {
        var cached2 = JSON.parse(localStorage.getItem(PRICE_CACHE_KEY) || "null") || { prices: {} };
        cached2.at = Date.now();
        cached2.prices = cached2.prices || {};
        if (id) cached2.prices[id] = price;
        localStorage.setItem(PRICE_CACHE_KEY, JSON.stringify(cached2));
      } catch (e) {}
      return price;
    }).catch(function(){
      if (fallback) return fallback;
      throw new Error("Price unavailable");
    });
  }
  function fetchJson(url, ms) {
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () { reject(new Error("timeout")); }, ms || 7000);
      fetch(url, { cache: "no-store" }).then(function (response) {
        if (!response.ok) throw new Error("HTTP " + response.status);
        return response.json();
      }).then(function (data) {
        clearTimeout(timer);
        resolve(data);
      }, function (error) {
        clearTimeout(timer);
        reject(error);
      });
    });
  }
  function fetchLivePrices() {
    var ids = COINS.map(function (coin) { return coin.id; }).join(",");
    return fetchJson("https://api.coingecko.com/api/v3/simple/price?ids=" + ids + "&vs_currencies=usd", 7000).then(function (data) {
      var prices = {};
      COINS.forEach(function (coin) {
        var price = data && data[coin.id] ? Number(data[coin.id].usd) : NaN;
        if (price > 0) prices[coin.id] = price;
      });
      if (!Object.keys(prices).length) throw new Error("No prices");
      return { prices: prices, source: "live", provider: "CoinGecko", at: new Date().toISOString() };
    }).catch(function () {
      var picks = COINS.filter(function (coin) { return coin.binance; });
      return Promise.all(picks.map(function (coin) {
        return fetchJson("https://api.binance.com/api/v3/ticker/price?symbol=" + coin.binance, 7000).then(function (data) {
          var price = data ? Number(data.price) : NaN;
          return price > 0 ? { id: coin.id, price: price } : null;
        }).catch(function () { return null; });
      })).then(function (rows) {
        var prices = { tether: 1 };
        rows.forEach(function (row) { if (row) prices[row.id] = row.price; });
        if (Object.keys(prices).length < 2) throw new Error("No prices");
        return { prices: prices, source: "live", provider: "Binance", at: new Date().toISOString() };
      });
    });
  }
  function getPrices(force) {
    if (!force && livePrices) return Promise.resolve(livePrices);
    var cached = read(PRICE_CACHE_KEY, null);
    var fresh = cached && cached.prices && (Date.now() - new Date(cached.at).getTime() < PRICE_MAX_AGE);
    if (!force && fresh) { livePrices = Object.assign({}, cached, { source: "cache" }); return Promise.resolve(livePrices); }
    return fetchLivePrices().then(function (result) {
      livePrices = result;
      write(PRICE_CACHE_KEY, { prices: result.prices, at: result.at, provider: result.provider });
      return result;
    }).catch(function () {
      if (cached && cached.prices) return { prices: cached.prices, source: "cache", provider: cached.provider || "Cached", at: cached.at };
      return { prices: Object.assign({}, COIN_PRICES_FALLBACK), source: "fallback", provider: "Offline estimate", at: new Date().toISOString() };
    });
  }
  function storeProfile() {
    var stored = read(STORE_KEY, null);
    if (stored) return stored;
    var user = D.currentUser();
    return {
      name: (user && user.name) ? user.name : "My Store",
      tagline: "",
      description: "",
      supportEmail: (user && user.email) ? user.email : "",
      payoutEmail: (user && user.email) ? user.email : ""
    };
  }
  function paidSellerOrders() {
    return sellerOrders().filter(function (order) {
      var status = orderStatus(order);
      if (["cancelled", "refunded"].indexOf(status) !== -1) return false;
      return order.paymentStatus === "paid" || ["processing", "packed", "shipped", "out_for_delivery", "delivered"].indexOf(status) !== -1;
    });
  }
  function unitsSold(orders) {
    return (orders || paidSellerOrders()).reduce(function (sum, order) {
      return sum + sellerUnits(order);
    }, 0);
  }
  function unitsSoldFor(productId) {
    return paidSellerOrders().filter(function (order) { return orderStatus(order) === "delivered"; })
      .reduce(function (sum, order) {
        return sum + (order.items || []).filter(function (item) {
          var pid = (item && item.productId !== undefined && item.productId !== null && item.productId !== "") ? item.productId : (item && item.id);
          return Number(pid) === Number(productId);
        }).reduce(function (inner, item) { return inner + (Number(item.qty) || 0); }, 0);
      }, 0);
  }
  function earnings() {
    var paid = paidSellerOrders();
    var delivered = paid.filter(function (order) { return orderStatus(order) === "delivered"; });
    var gross = paid.reduce(function (sum, order) { return sum + sellerOrderTotal(order); }, 0);
    var rate = fees();
    var summary = (typeof D.walletSummary === "function" ? D.walletSummary(sellerEmail()) : null) || {
      deposits: 0, adjustments: 0, deliveredGross: 0, deliveredNet: 0, deliveredCost: 0, deliveredProfit: 0,
      commissionEarned: 0, reserved: 0, withdrawn: 0, spent: 0, wallet: 0
    };
    var net = Math.round(gross * rate.netRate);
    var pending = Math.max(0, Math.round(Math.max(0, gross - summary.deliveredGross) * rate.netRate));
    return {
      gross: gross, net: net, deliveredNet: summary.deliveredNet, deliveredProfit: summary.deliveredProfit || 0,
      deposits: summary.deposits, pending: pending,
      reserved: summary.reserved, spent: summary.spent, adjustments: summary.adjustments,
      available: summary.wallet,
      delivered: delivered.length, orderCount: paid.length, unitsSold: unitsSold(paid),
      ordersPlaced: sellerOrders().length, deliveredUnits: unitsSold(delivered),
      invested: summary.spent, withdrawn: summary.withdrawn,
      commissionEarned: summary.commissionEarned,
      investedPlusCommission: summary.spent + summary.commissionEarned + summary.deposits
    };
  }
  function sellerArt(product) {
    if (product.id < 9000) return '<img class="seller-product-thumb" src="' + D.productImage(product, 1) + '" alt="" width="48" height="48" loading="lazy">';
    return '<span class="seller-avatar" style="--hue:' + (product.hue || 45) + '">' + (product.emoji || "📦") + "</span>";
  }
  function badge(text, tone) { return '<span class="badge ' + (tone || "badge-yellow") + '">' + esc(text) + "</span>"; }
  function notice(text, tone) { return '<div class="notice ' + (tone || "") + '">' + icon(tone === "warn" ? "alert" : "info", 14) + "<span>" + text + "</span></div>"; }

  var GROUPS = [
    { title: "Overview", items: [["overview", "Dashboard overview", "home"], ["analytics", "Sales analytics", "chart"]] },
    { title: "Selling", items: [["orders", "Orders", "package"], ["products", "Products", "box"], ["source", "Buy products", "tag"], ["earnings", "Funds & deposits", "wallet"], ["withdraw", "Withdraw funds", "wallet"], ["loans", "Loans", "wallet"]] },
    { title: "Customers", items: [["messages", "Messages", "message"]] },
    { title: "Store", items: [["mystore", "My store", "store"], ["settings", "Store settings", "settings"]] }
  ];
  var TITLES = {};
  GROUPS.forEach(function (group) { group.items.forEach(function (item) { TITLES[item[0]] = item[1]; }); });

  function sidebar(active) {
    var store = storeProfile();
    var unreadMessages = sellerUnreadMessages();
    return '<aside class="dash-side" aria-label="Seller">' +
      '<div class="dash-side-user"><span class="avatar" style="background:var(--yellow)">' + esc(store.name.slice(0, 2).toUpperCase()) + '</span><div><p>' + esc(store.name) + '</p><span>Active seller · ' + fees().seller + "% seller commission · " + fees().admin + "% company commission</span></div></div>" +
      GROUPS.map(function (group) {
        return '<div class="dash-side-group"><p>' + group.title + "</p>" + group.items.map(function (item) {
          var badgeHtml = item[0] === "messages"
            ? '<span class="badge badge-yellow" data-seller-msg-badge' + (unreadMessages ? "" : " hidden") + ">" + unreadMessages + "</span>"
            : "";
          return '<a href="#' + item[0] + '" data-seller-panel="' + item[0] + '"' + (item[0] === active ? ' aria-current="page"' : "") + ">" + icon(item[2], 14) + " " + item[1] + badgeHtml + "</a>";
        }).join("") + "</div>";
      }).join("") +
      '</aside>';
  }

  function maskEmail(value) {
    var email = String(value || "").trim().toLowerCase();
    if (!email || email.indexOf("@") === -1) return "";
    var parts = email.split("@");
    var local = parts[0] || "";
    var domain = parts.slice(1).join("@") || "";
    if (local.length <= 2) return local.charAt(0) + "***@" + domain;
    return local.slice(0, 2) + "***@" + domain;
  }

  var selectedOrderAmount = null;
  var orderAmountMap = {};

  function basicShippingCost() {
    try { return (D.countryConfig && Number(D.countryConfig().shipping)) || Number((D.SITE && D.SITE.shipping) || 599); }
    catch (e) { return 599; }
  }

  function orderAmountData(order) {
    var b = orderBreakdown(order);
    var mine = sellerOrderTotal(order);
    var shippingRaw = Number(order && order.shipping);
    var taxRaw = Number(order && order.tax);
    var discountRaw = Number(order && order.discount);
    var shipping = b ? b.shipping : ((order && order.shipping !== undefined && order.shipping !== null && order.shipping !== "" && isFinite(shippingRaw) && shippingRaw >= 0) ? shippingRaw : basicShippingCost());
    var tax = b ? b.tax : (isFinite(taxRaw) && taxRaw > 0 ? taxRaw : 0);
    var discount = b ? b.discount : (isFinite(discountRaw) && discountRaw > 0 ? discountRaw : 0);
    var subtotal = b ? b.subtotal : mine;
    var total = b ? b.total : (Math.max(0, subtotal - discount) + shipping + tax);
    // Real profit after company commission and the resale cost of the sold units.
    var profit = b ? b.profit : Math.round(mine * (fees().seller / 100));
    var customer = (order && order.customer) || {};
    var address = (order && (order.address || order.shippingAddress)) || {};
    return {
      number: String(order.number || ""),
      label: String(order.number || "Order"),
      subtitle: "Selected order details",
      subtotal: subtotal,
      shipping: shipping,
      tax: tax,
      discount: discount,
      coupon: order && order.coupon ? String(order.coupon) : "",
      profit: profit,
      total: total,
      note: "",
      items: sellerItems(order),
      customer: {
        name: String(customer.name || order.customerName || "Customer"),
        email: String(customer.email || order.customerEmail || ""),
        phone: String(customer.phone || address.phone || ""),
        country: String(customer.country || address.country || ""),
        city: String(address.city || ""),
        state: String(address.state || ""),
        postal: String(address.postal || ""),
        line1: String(address.line1 || address.address1 || ""),
        line2: String(address.line2 || address.address2 || "")
      }
    };
  }

  function ordersAmountData(orders) {
    var subtotal = 0, shipping = 0, tax = 0, discount = 0, total = 0, profit = 0;
    var list = Array.isArray(orders) ? orders : [];
    list.forEach(function (order) {
      var d = orderAmountData(order);
      subtotal += d.subtotal;
      shipping += d.shipping;
      tax += d.tax;
      discount += d.discount;
      total += d.total;
      profit += d.profit;
    });
    return {
      number: "",
      label: "Order amount",
      subtitle: list.length + " order" + (list.length === 1 ? "" : "s"),
      subtotal: subtotal, shipping: shipping, tax: tax, discount: discount, coupon: "", profit: profit, total: total,
      note: ""
    };
  }

  function renderOrderAmountBoxContent(data) {
    var d = data || { label: "Order amount", subtitle: "", subtotal: 0, shipping: 0, tax: 0, discount: 0, coupon: "", profit: 0, total: 0, note: "", customer: {} };
    return '<div style="display:flex;align-items:center;justify-content:space-between;gap:.5rem;flex-wrap:wrap;margin-bottom:.55rem">' +
        '<div><p style="margin:0;font-size:.82rem;font-weight:800;color:#1f2a24">' + esc(d.label || "Order amount") + '</p>' +
        (d.subtitle ? '<p class="small muted" style="margin:.15rem 0 0">' + esc(d.subtitle) + '</p>' : '') + '</div>' +
        (d.number ? '<button type="button" class="btn btn-ghost btn-sm" id="order-amount-clear">Show all</button>' : '') +
      '</div>' +
      (Array.isArray(d.items) && d.items.length ? '<div style="display:grid;gap:.25rem;margin:0 0 .55rem;padding:.45rem .55rem;border:1px solid #eee8dc;border-radius:8px;background:#fff">' +
        d.items.map(function (item) {
          return '<div style="display:flex;justify-content:space-between;gap:.5rem;font-size:.72rem"><span style="min-width:0;overflow-wrap:anywhere">' + esc(item.name) + ' <span class="muted">×' + item.qty + '</span></span><span style="white-space:nowrap;font-weight:700">' + money((Number(item.price) || 0) * (Number(item.qty) || 0)) + '</span></div>';
        }).join("") +
      '</div>' : "") +
      '<div class="summary-row" style="font-size:.8rem"><span>Subtotal</span><span>' + money(d.subtotal || 0) + '</span></div>' +
      '<div class="summary-row" style="font-size:.8rem"><span>Shipping</span><span>' + money(d.shipping || 0) + '</span></div>' +
      '<div class="summary-row" style="font-size:.8rem"><span>Tax</span><span>' + money(d.tax || 0) + '</span></div>' +
      '<div class="summary-row" style="font-size:.8rem"><span>Coupon' + (d.coupon ? ' (' + esc(d.coupon) + ')' : '') + '</span><span>' + (d.discount ? '−' + money(d.discount) : money(0)) + '</span></div>' +
      '<div class="summary-row" style="font-size:.8rem"><span>Profit</span><span style="color:' + ((d.profit || 0) < 0 ? "var(--red)" : "var(--green)") + ';font-weight:700">' + money(d.profit || 0) + '</span></div>' +
      '<div class="summary-row total" style="font-size:.9rem;margin-top:.3rem;padding-top:.4rem;border-top:1px solid #e7e1d5"><span>Total</span><span>' + money(d.total || 0) + '</span></div>' +
      (d.number ? '<button type="button" class="btn btn-outline btn-sm" id="order-customer-view" style="margin-top:.7rem;width:100%;justify-content:center">' + icon("user", 14) + ' View customer details</button>' : '') +
      (d.note ? '<p class="small muted" style="margin:.45rem 0 0">' + esc(d.note) + '</p>' : '');
  }

  function showCustomerDetailsModal(data) {
    var old = document.getElementById("order-customer-modal");
    if (old) old.remove();
    var c = (data && data.customer) || {};
    var rows = [
      ["Items", (data && Array.isArray(data.items) && data.items.length) ? data.items.map(function (item) { return item.name + " ×" + item.qty; }).join(", ") : ""],
      ["Name", c.name],
      ["Email", c.email],
      ["Phone", c.phone],
      ["Country", c.country],
      ["City", c.city],
      ["State / Province", c.state],
      ["Postal code", c.postal],
      ["Address", [c.line1, c.line2].filter(Boolean).join(", ")]
    ].filter(function (r) { return r[1]; });
    var modal = document.createElement("div");
    modal.id = "order-customer-modal";
    modal.style.cssText = "position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;padding:1rem;";
    modal.innerHTML = '<div class="panel" style="width:min(520px,100%);max-height:calc(100vh - 2rem);overflow:auto;margin:0;box-shadow:0 20px 60px rgba(0,0,0,.2)">' +
      '<div class="panel-head" style="display:flex;align-items:flex-start;justify-content:space-between;gap:.75rem">' +
        '<div><h2 style="margin:0">Customer details</h2><p class="small muted" style="margin:.25rem 0 0">Order ' + esc((data && data.number) || "") + '</p></div>' +
        '<button type="button" class="btn btn-ghost btn-sm" id="order-customer-close" aria-label="Close">Close</button>' +
      '</div>' +
      (rows.length
        ? '<div style="display:grid;gap:.55rem">' + rows.map(function (r) {
            return '<div style="display:grid;grid-template-columns:8rem 1fr;gap:.5rem;align-items:start;padding:.45rem 0;border-bottom:1px solid #eee8dc"><span class="small muted">' + esc(r[0]) + '</span><span style="font-size:.84rem;color:#1f2a24;word-break:break-word">' + esc(String(r[1])) + '</span></div>';
          }).join("") + '</div>'
        : '<div class="empty-mini">No customer details available for this order.</div>') +
    '</div>';
    modal.addEventListener("click", function (e) { if (e.target === modal) modal.remove(); });
    document.body.appendChild(modal);
    var close = document.getElementById("order-customer-close");
    if (close) close.addEventListener("click", function () { modal.remove(); });
  }

  function bindOrderAmountBox() {
    var clear = document.getElementById("order-amount-clear");
    if (clear) clear.addEventListener("click", function () {
      selectedOrderAmount = null;
      renderPanel((location.hash || "#overview").slice(1) || "overview");
    });
    var viewBtn = document.getElementById("order-customer-view");
    if (viewBtn) viewBtn.addEventListener("click", function () {
      var data = (selectedOrderAmount && orderAmountMap[selectedOrderAmount]) ? orderAmountMap[selectedOrderAmount] : null;
      if (data) showCustomerDetailsModal(data);
    });
  }

  function ordersAmountSummary(orders) {
    var list = Array.isArray(orders) ? orders : [];
    orderAmountMap = {};
    list.forEach(function (order) { orderAmountMap[String(order.number)] = orderAmountData(order); });
    var data = (selectedOrderAmount && orderAmountMap[selectedOrderAmount])
      ? orderAmountMap[selectedOrderAmount]
      : { number:"", label:"Order amount", subtitle:"Click the eye button on an order to see details", subtotal:0, shipping:0, tax:0, discount:0, coupon:"", profit:0, total:0, note:"" };
    return '<div class="order-amount-box" id="orders-amount-box" style="padding:.85rem .9rem;border:1px solid #e7e1d5;border-radius:12px;background:#fbfaf7;min-width:0">' +
      renderOrderAmountBoxContent(data) +
    '</div>';
  }

  function ordersTable(orders) {
    if (!orders.length) return '<div class="empty-mini">No orders have been sent to you yet.</div>';
    var list = Array.isArray(orders) ? orders : [];
    var scroll = list.length > 4;
    return '<div class="table-wrap orders-table-wrap' + (scroll ? ' orders-table-wrap-scroll' : '') + '"' + (scroll ? ' style="max-height:17rem;overflow-y:auto;overflow-x:auto;-webkit-overflow-scrolling:touch"' : '') + '><table class="data-table orders-data-table" style="font-size:.74rem"><thead><tr><th style="width:2rem"></th><th>Order</th><th>Date</th><th>Qty</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
      list.map(function (order) {
        var status = orderStatus(order);
        var myEmail = sellerEmail();
        var alreadyApprovedByMe = !!(order.sellerApprovals && order.sellerApprovals[myEmail]);
        // A mixed-store cart is "processing" once the first seller approves;
        // the other sellers still need their own Approve (tracked per seller in
        // order.sellerApprovals) and their stock is only deducted on that click.
        var needsApproval = ["pending", "placed", "awaiting_approval", "awaiting_seller_approval"].indexOf(status) !== -1 ||
          (status === "processing" && !!order.sellerApprovals && !alreadyApprovedByMe);
        var isSelected = selectedOrderAmount === String(order.number);
        var eyeBtn = '<button type="button" class="btn btn-ghost btn-sm order-eye-btn' + (isSelected ? ' is-active' : '') + '" data-order-eye="' + esc(order.number) + '" aria-label="' + (isSelected ? 'Hide order details' : 'View order details') + '" title="' + (isSelected ? 'Hide details' : 'View details') + '" style="padding:.2rem .3rem;min-width:0;position:relative">' + icon("eye", 15) + (!isSelected ? '<span class="eye-off-line" aria-hidden="true" style="position:absolute;left:3px;right:3px;top:50%;height:1.5px;background:currentColor;transform:rotate(-35deg);opacity:.9"></span>' : '') + '</button>';
        var actions = needsApproval
          ? '<button type="button" class="btn btn-outline btn-sm" data-order-approve="' + esc(order.number) + '" style="padding:.28rem .55rem;font-size:.72rem">Approve</button>'
          : '<a class="btn btn-ghost btn-sm" href="track.html?order=' + encodeURIComponent(order.number) + '" style="padding:.28rem .45rem;font-size:.72rem">View</a>';
        var customerName = (order.customer && order.customer.name) || order.customerName || "Customer";
        var customerEmail = maskEmail((order.customer && order.customer.email) || order.customerEmail || "");
        var productLabel = sellerOrderProductLabel(order);
        var productCell = productLabel
          ? '<span class="cell-sub" style="white-space:normal;overflow-wrap:anywhere" title="' + esc(productLabel + " · " + customerName + (customerEmail ? " · " + customerEmail : "")) + '">' + esc(productLabel) + "</span>"
          : '<span class="cell-sub">' + esc(customerName) + (customerEmail ? " · " + esc(customerEmail) : "") + "</span>";
        return '<tr class="' + (isSelected ? 'order-row-selected' : '') + '">' +
          '<td style="padding:.45rem .3rem">' + eyeBtn + '</td>' +
          "<td style=\"padding:.45rem .35rem\"><span class=\"cell-main\" style=\"font-size:.74rem\">" + esc(order.number) + "</span>" + productCell + "</td>" +
          '<td style="padding:.45rem .35rem;white-space:nowrap">' + formatDate(order.date) + "</td>" +
          '<td style="padding:.45rem .35rem">' + sellerUnits(order) + "</td>" +
          '<td style="padding:.45rem .35rem">' + badge(status.replace(/_/g, " "), status === "delivered" ? "badge-green" : status === "cancelled" || status === "rejected" ? "badge-red" : "badge-yellow") + "</td>" +
          '<td style="padding:.45rem .3rem"><div class="table-actions" style="gap:.2rem;flex-wrap:nowrap">' + actions + '</div></td></tr>';
      }).join("") + "</tbody></table></div>";
  }

  function ordersSection(orders, title, linkHtml) {
    var list = Array.isArray(orders) ? orders : [];
    return '<div class="panel" style="margin-top:.7rem"><div class="panel-head"><h2>' + esc(title || "Recent orders") + "</h2>" + (linkHtml || "") + "</div>" +
      (list.length
        ? '<div class="orders-layout"><div class="orders-layout-table">' + ordersTable(list) + '</div><div class="orders-layout-summary">' + ordersAmountSummary(list) + '</div></div>'
        : ordersTable(list)) +
      "</div>";
  }

  function payoutMethodLabel(payout) {
    if (payout.method === "crypto") return "Crypto" + (payout.network ? " · " + payout.network : "");
    return String(payout.method || "").replace(/_/g, " ");
  }
  function payoutFormHtml(earn) {
    var networks = cryptoNetworks();
    var disabled = earn.available < 1000;
    var cryptoOn = withdrawTab === "crypto";
    return '<form id="payout-form" class="form-grid">' +
      '<div class="full"><p class="label" id="payout-mode-label">Withdraw to</p><div class="chip-row" role="group" aria-labelledby="payout-mode-label">' +
        '<button type="button" class="chip" data-withdraw-tab="crypto" aria-pressed="' + (cryptoOn ? "true" : "false") + '">' + icon("wallet", 13) + ' Crypto</button>' +
        '<button type="button" class="chip" data-withdraw-tab="bank" aria-pressed="' + (cryptoOn ? "false" : "true") + '">' + icon("card", 13) + ' Bank / PayPal</button>' +
      "</div></div>" +
      '<div class="field"><label class="label" for="payout-amount">Amount (USD)</label><input class="input" id="payout-amount" inputmode="decimal" placeholder="0.00" value=""></div>' +
      '<div class="field" data-withdraw-pane="bank"' + (cryptoOn ? " hidden" : "") + '><label class="label" for="payout-method">Method</label><select class="select" id="payout-method"><option value="bank_transfer">Bank transfer</option><option value="paypal">PayPal</option></select></div>' +
      '<div class="field" data-withdraw-pane="crypto"' + (cryptoOn ? "" : " hidden") + '><label class="label" for="payout-network">Crypto network</label>' +
        (networks.length
          ? '<select class="select" id="payout-network">' + networks.map(function (network) { return '<option value="' + esc(network.name) + '">' + esc(network.name) + "</option>"; }).join("") + "</select>"
          : '<select class="select" id="payout-network" disabled><option value="">No networks configured</option></select>') + "</div>" +
      '<div class="field full" data-withdraw-pane="crypto"' + (cryptoOn ? "" : " hidden") + '><label class="label" for="payout-address">Your wallet address</label><input class="input" id="payout-address" autocomplete="off" spellcheck="false" placeholder="Paste your wallet address"></div>' +
      '<div class="field full"><label class="label" for="payout-note">Note <span class="font-normal muted">(optional)</span></label><input class="input" id="payout-note" maxlength="200"></div>' +
      '<div class="full"><button class="btn btn-dark btn-sm" type="submit"' + (disabled ? " disabled" : "") + ">Request withdrawal</button>" +
      (disabled ? '<p class="small muted" style="margin-top:.3rem">Minimum withdrawal is $10 and is limited to your wallet amount.</p>' : "") +
      '<p class="small muted" style="margin-top:.35rem">Withdrawal requests can take up to 24 hours to approve. Bank transfer and PayPal withdrawals can take up to 7 working days to reach you.</p></div></form>';
  }
  function payoutTableHtml(payoutList) {
    return '<div class="table-wrap" style="margin-top:.6rem"><table class="data-table"><thead><tr><th>Amount</th><th>Method</th><th>Status</th><th>Date</th><th>Note</th></tr></thead><tbody>' +
      (payoutList.length ? payoutList.map(function (payout) {
        var methodCell = payout.method === "crypto"
          ? '<span class="cell-main">Crypto</span><span class="cell-sub" style="word-break:break-all">' + esc(payout.network || "Network") + " · " + esc(payout.address || "No address") + "</span>"
          : esc(payoutMethodLabel(payout));
        return "<tr><td>" + money(payout.amount) + "</td><td>" + methodCell + "</td><td>" + badge(payout.status, payout.status === "paid" ? "badge-green" : "badge-yellow") + "</td><td>" + formatDate(payout.date) + "</td><td>" + esc(payout.note || "—") + "</td></tr>";
      }).join("") : '<tr><td colspan="5" class="muted" style="text-align:center">No withdrawals yet.</td></tr>') +
      "</tbody></table></div>";
  }

  function invSelectedList() {
    if (!Array.isArray(window.__sellerInvSelected)) window.__sellerInvSelected = [];
    return window.__sellerInvSelected;
  }
  function invToggleSelect(pid) {
    pid = Number(pid);
    var list = invSelectedList();
    var idx = list.indexOf(pid);
    if (idx === -1) list.push(pid); else list.splice(idx, 1);
    window.__sellerInvSelected = list;
  }
  function invSyncSelectionUi() {
    var list = invSelectedList();
    var scope = document.getElementById("seller-panel") || document;
    $$(".inv-row", scope).forEach(function (row) {
      var pid = Number(row.getAttribute("data-inv-pid"));
      var on = list.indexOf(pid) !== -1;
      row.classList.toggle("inv-selected", on);
      var cb = row.querySelector("[data-inv-check]");
      if (cb) cb.checked = on;
    });
    var countEl = document.getElementById("seller-inv-selected-count");
    if (countEl) countEl.textContent = list.length ? (list.length + " selected. Tap and hold products to select or deselect, or use Select all.") : "Tap and hold a product to select it, or use Select all.";
    var addBtn = document.getElementById("seller-inv-add-selected");
    if (addBtn) addBtn.disabled = list.length === 0;
    var selectAllBtn = document.getElementById("seller-inv-select-all");
    if (selectAllBtn) {
      var rows = $$(".inv-row", scope);
      var allOn = rows.length > 0 && rows.every(function (row) { return list.indexOf(Number(row.getAttribute("data-inv-pid"))) !== -1; });
      selectAllBtn.textContent = allOn ? "Deselect all" : "Select all";
    }
  }
  function clearCatalogTombstones(ids) {
    try {
      var email = sellerEmail();
      if (!email || !window.DRM_BACKEND || typeof window.DRM_BACKEND.clearTombstones !== "function") return;
      var list = (Array.isArray(ids) ? ids : [ids]).map(function (id) { return String(id); }).filter(Boolean);
      if (!list.length) return;
      window.DRM_BACKEND.clearTombstones(CATALOG_KEY + "@@" + email, list).catch(function () {});
    } catch (e) {}
  }

  function invAddToStore(ids) {
    var list = catalog().slice();
    var seen = {};
    list.forEach(function (p) { if (p && p.id !== undefined) seen[String(Number(p.id))] = true; });
    var byId = {};
    PRODUCTS.forEach(function (p) { if (p && p.id !== undefined) byId[String(Number(p.id))] = p; });
    var added = 0, skipped = 0;
    var addedIds = [];
    var email = sellerEmail();
    var now = new Date().toISOString();
    (ids || []).forEach(function (pid) {
      var key = String(Number(pid));
      var product = byId[key];
      if (!product) return;
      if (seen[key]) { skipped++; return; }
      seen[key] = true;
      list.push({
        id: product.id,
        name: product.name,
        price: product.price,
        stock: 0,
        category: product.category,
        image: (product.images && product.images[0]) || "",
        description: product.description || "",
        sellerEmail: email,
        active: true,
        updatedAt: now
      });
      addedIds.push(product.id);
      added++;
    });
    if (added) {
      clearCatalogTombstones(addedIds);
      saveCatalog(list);
    }
    return { added: added, skipped: skipped };
  }
  function invBindLongPress() {
    if (window.__sellerInvLpBound) return;
    window.__sellerInvLpBound = true;
    var panel = document;
    var timer = null;
    var startX = 0, startY = 0;
    var targetRow = null;
    function cancel() {
      if (timer) { clearTimeout(timer); timer = null; }
      targetRow = null;
    }
    panel.addEventListener("pointerdown", function (event) {
      if (event.button !== undefined && event.button !== 0) return;
      var target = event.target;
      var row = target && target.closest ? target.closest(".inv-row") : null;
      if (!row) return;
      if (target.closest("button, input, select, a, label, textarea")) return;
      startX = event.clientX;
      startY = event.clientY;
      targetRow = row;
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () {
        timer = null;
        if (!targetRow) return;
        var pid = Number(targetRow.getAttribute("data-inv-pid"));
        if (pid) {
          invToggleSelect(pid);
          invSyncSelectionUi();
          toast(invSelectedList().indexOf(pid) !== -1 ? "Product selected." : "Product deselected.");
        }
        targetRow = null;
      }, 550);
    });
    panel.addEventListener("pointermove", function (event) {
      if (!targetRow || !timer) return;
      if (Math.abs(event.clientX - startX) > 10 || Math.abs(event.clientY - startY) > 10) cancel();
    });
    ["pointerup", "pointercancel", "pointerleave"].forEach(function (evt) {
      panel.addEventListener(evt, cancel);
    });
    document.addEventListener("contextmenu", function (event) {
      var target = event.target;
      if (target && target.closest && target.closest(".inv-row")) event.preventDefault();
    });
  }

  function sellerProductFormHtml() {
    return '<form id="product-form" class="form-grid" style="margin-bottom:.7rem" hidden>' +
      '<input type="hidden" id="product-id">' +
      '<div class="field"><label class="label" for="product-name">Name</label><input class="input" id="product-name" required></div>' +
      '<div class="field"><label class="label" for="product-price">Price (USD)</label><input class="input" id="product-price" inputmode="decimal" required></div>' +
      '<div class="field"><label class="label" for="product-stock">Stock</label><input class="input" id="product-stock" inputmode="numeric" required></div>' +
      '<div class="field"><label class="label" for="product-category">Category</label><select class="select" id="product-category">' + D.CATEGORIES.map(function (category) { return "<option>" + esc(category.name) + "</option>"; }).join("") + "</select></div>" +
      '<div class="pill-row full" style="justify-content:flex-end"><button type="button" class="btn btn-ghost btn-sm" id="product-cancel">Cancel</button><button class="btn btn-dark btn-sm" type="submit">Save product</button></div>' +
    "</form>";
  }

  function sellerCatalogRow(product) {
    return "<tr><td><div style=\"display:flex;align-items:center;gap:.5rem\">" + sellerArt(product) + '<span class="cell-main">' + esc(product.name) + '<span class="cell-sub">' + esc(product.category || "General") + "</span></span></div></td>" +
      "<td>" + money(product.price) + "</td><td>" + (product.stock > 0 ? product.stock : "On demand") + "</td><td>" + unitsSoldFor(product.id) + "</td><td>" + badge(product.stock > 0 ? "active" : "on demand", "badge-green") + "</td>" +
      '<td><div class="table-actions"><button type="button" class="btn btn-ghost btn-sm" data-edit-product="' + product.id + '">Edit</button><button type="button" class="btn btn-ghost btn-sm" data-remove-product="' + product.id + '">Remove</button></div></td></tr>';
  }

  function resetProductForm() {
    var form = $("#product-form");
    if (!form) return;
    form.hidden = true;
    if (form.reset) form.reset();
    var pid = $("#product-id");
    if (pid) pid.value = "";
  }

  function bindProductEditor(panelId) {
    var form = $("#product-form");
    if (form) form.addEventListener("submit", function (event) {
      event.preventDefault();
      var pidValue = ($("#product-id") || {}).value || "";
      var name = (($("#product-name") || {}).value || "").trim();
      var priceDollars = Number((($("#product-price") || {}).value || "").trim());
      var stockRaw = (($("#product-stock") || {}).value || "").trim();
      var stock = Number(stockRaw);
      var category = (($("#product-category") || {}).value || "").trim() || "General";
      if (name.length < 2) return toast("Enter a product name.");
      if (!isFinite(priceDollars) || priceDollars <= 0) return toast("Enter a valid price greater than 0.");
      if (stockRaw === "" || !isFinite(stock) || stock < 0 || Math.floor(stock) !== stock) return toast("Enter a stock quantity of 0 or more.");
      var list = catalog();
      var index = list.findIndex(function (item) { return String(item.id) === String(pidValue); });
      if (index === -1) return toast("Product not found. Open the product again and retry.");
      list[index] = Object.assign({}, list[index], {
        name: name,
        price: Math.round(priceDollars * 100),
        stock: stock,
        category: category,
        updatedAt: new Date().toISOString()
      });
      saveCatalog(list);
      toast("Product saved.");
      renderPanel(panelId);
    });
    var cancelBtn = $("#product-cancel");
    if (cancelBtn) cancelBtn.addEventListener("click", function () { resetProductForm(); });
    $$("[data-edit-product]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var pid = btn.getAttribute("data-edit-product");
        var item = catalog().find(function (p) { return String(p.id) === String(pid); });
        if (!item) return toast("Product not found.");
        var formEl = $("#product-form");
        if (!formEl) return;
        var idInput = $("#product-id");
        var nameInput = $("#product-name");
        var priceInput = $("#product-price");
        var stockInput = $("#product-stock");
        var categoryInput = $("#product-category");
        if (idInput) idInput.value = item.id;
        if (nameInput) nameInput.value = item.name || "";
        if (priceInput) priceInput.value = (Number(item.price || 0) / 100).toFixed(2);
        if (stockInput) stockInput.value = Number(item.stock || 0);
        if (categoryInput) {
          var catName = item.category || "General";
          var hasOption = Array.prototype.some.call(categoryInput.options, function (opt) { return opt.value === catName; });
          if (!hasOption) {
            var option = document.createElement("option");
            option.textContent = catName;
            categoryInput.appendChild(option);
          }
          categoryInput.value = catName;
        }
        formEl.hidden = false;
        formEl.scrollIntoView({ behavior: "smooth", block: "start" });
        if (nameInput) nameInput.focus();
      });
    });
    $$("[data-remove-product]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var pid = btn.getAttribute("data-remove-product");
        var list = catalog();
        var item = list.find(function (p) { return String(p.id) === String(pid); });
        if (!item) return toast("Product not found.");
        if (!window.confirm("Remove " + item.name + " from your store?")) return;
        saveCatalog(list.filter(function (p) { return String(p.id) !== String(pid); }));
        toast("Product removed from your store.");
        renderPanel(panelId);
      });
    });
  }

  function panel(id) {
    if (id === "overview") {
      var stats = earnings();
      var orders = sellerOrders();
      var low = catalog().filter(function (product) { return product.stock > 0 && product.stock <= 10; });
      return '<div class="stat-grid">' +
        [["Profit (delivered)", money(stats.deliveredProfit || 0), "chart"], ["Commission target (delivered)", money(stats.commissionEarned), "chart"], ["Orders placed", stats.ordersPlaced, "package"], ["Units sold (delivered)", stats.deliveredUnits, "check-circle"], ["Products in store", catalog().length, "box"], ["Wallet amount", money(stats.available), "wallet"]].map(function (stat) {
          return '<div class="stat-card"><span class="stat-icon">' + icon(stat[2], 15) + '</span><p class="stat-value">' + stat[1] + '</p><p class="stat-label">' + stat[0] + "</p></div>";
        }).join("") + "</div>" +
        '<p class="small muted" style="margin:.55rem .1rem 0;line-height:1.45">Profit is delivered-order sales after company commission and the actual Buy-products cost. Wallet amount is cash only: approved deposits + delivered sales − stock purchases − adjustments − withdrawals. On delivery the wallet receives the order\'s invested stock cost plus its profit. The wallet amount never goes below $0.00.</p>' +
        '<div class="panel" style="margin-top:.7rem"><div class="panel-head"><h2>Recent orders</h2><a class="link-arrow" href="#orders">All orders ' + icon("arrow", 12) + '</a></div>' +
          (orders.length
            ? '<div class="orders-layout"><div class="orders-layout-table">' + ordersTable(orders.slice(0, 3)) + '</div><div class="orders-layout-summary">' + ordersAmountSummary(orders) + '</div></div>'
            : ordersTable([])) +
        "</div>" +
        '<div class="grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:.7rem;margin-top:.7rem">' +
          '<div class="panel"><div class="panel-head"><h2>Low stock</h2><a class="link-arrow" href="#products">Products</a></div>' +
            (low.length ? low.slice(0, 5).map(function (product) { return '<p class="small" style="display:flex;justify-content:space-between;gap:.5rem;padding:.2rem 0"><span>' + esc(product.name) + '</span><span class="badge badge-yellow">' + product.stock + " left</span></p>"; }).join("") : '<div class="empty-mini">Everything is well stocked.</div>') + "</div>" +
          '<div class="panel"><div class="panel-head"><h2>Quick actions</h2></div><div class="mini-grid" style="grid-template-columns:1fr">' +
            '<a class="mini-card mini-card-deposit" href="#earnings" data-seller-deposit><h3>' + icon("wallet", 14) + ' Deposit funds</h3><p>Add money to your wallet for stock and fees.</p></a>' +
            '<a class="mini-card" href="#source"><h3>' + icon("box", 14) + ' Buy products</h3><p>Stock your store with wallet funds.</p></a>' +
            '<a class="mini-card" href="#withdraw"><h3>' + icon("wallet", 14) + ' Withdraw funds</h3><p>Wallet amount ' + money(stats.available) + ".</p></a>" +
            '<a class="mini-card" href="#settings"><h3>' + icon("settings", 14) + ' Polish your store</h3><p>Tagline, description and contacts.</p></a>' +
          "</div></div></div>" +
        notice("Your changes are saved and synced automatically.", "");
    }

    if (id === "orders") {
      var received = sellerOrders();
      var orderRate = fees();
      var deliveredCount = received.filter(function (order) { return orderStatus(order) === "delivered"; }).length;
      var inProgress = received.filter(function (order) {
        var status = orderStatus(order);
        return status !== "delivered" && status !== "cancelled" && status !== "refunded";
      }).length;
      return '<div class="panel"><div class="panel-head"><div><h2>Orders received</h2><p>Only orders sent to you or that include your products · ' + received.length + " total</p></div></div>" +
        '<div class="stat-grid" style="margin-bottom:.7rem">' +
          [["Orders received", received.length, "package"], ["In progress", inProgress, "clock"], ["Delivered", deliveredCount, "check-circle"]].map(function (stat) {
            return '<div class="stat-card"><span class="stat-icon">' + icon(stat[2], 15) + '</span><p class="stat-value">' + stat[1] + '</p><p class="stat-label">' + stat[0] + "</p></div>";
          }).join("") + "</div>" +
        (received.length
          ? '<div class="orders-layout"><div class="orders-layout-table">' + ordersTable(received) + '</div><div class="orders-layout-summary">' + ordersAmountSummary(received) + '</div></div>'
          : ordersTable(received)) + "</div>";
    }

    if (id === "products") {
      var items = catalog();
      return '<div class="panel"><div class="panel-head"><h2>Your products</h2><a class="btn btn-dark btn-sm" href="#source">' + icon("box", 13) + " Buy products</a></div>" +
        notice("You can only list products you have bought into your store. Use Buy products to purchase stock with your wallet balance.", "") +
        sellerProductFormHtml() +
        '<div class="table-wrap"><table class="data-table"><thead><tr><th>Product</th><th>Price</th><th>Stock</th><th>Sold</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
        items.map(sellerCatalogRow).join("") + "</tbody></table></div></div>" +
        notice("Keep titles, photos, stock and prices accurate. Listings may be reviewed by moderation.", "");
    }

    if (id === "source") {
      var wallet = earnings().available;
      var sourceRate = fees();
      var resalePayPct = Math.round((100 - sourceRate.resaleDiscount) * 100) / 100;
      var categories = [];
      D.PRODUCTS.forEach(function (product) {
        var cat = product.category || "Other";
        if (categories.indexOf(cat) === -1) categories.push(cat);
      });
      categories.sort(function(a,b){ return a.localeCompare(b); });
      var selectedCat = (window.__sellerInvCat || "all");
      if (selectedCat !== "all" && categories.indexOf(selectedCat) === -1) selectedCat = "all";
      var query = String(sellerInvQuery || "").trim();
      var queryTerms = query.toLowerCase().split(/\s+/).filter(Boolean);
      function matchesSearch(product) {
        if (!queryTerms.length) return true;
        var haystack = [product.name, product.store, product.category, product.brand, product.description].join(" ").toLowerCase();
        return queryTerms.every(function (term) { return haystack.indexOf(term) !== -1; });
      }
      var categoryProducts = D.PRODUCTS.filter(function (product) { return selectedCat === "all" || (product.category || "Other") === selectedCat; });
      var filtered = categoryProducts.filter(matchesSearch);
      var groups = {};
      filtered.forEach(function (product) {
        var cat = product.category || "Other";
        (groups[cat] = groups[cat] || []).push(product);
      });
      var groupNames = Object.keys(groups).sort(function(a,b){ return a.localeCompare(b); });
      var knownIds = D.PRODUCTS.map(function (p) { return Number(p.id); });
      var selectedPids = (Array.isArray(window.__sellerInvSelected) ? window.__sellerInvSelected : []).map(Number).filter(function (id) { return knownIds.indexOf(id) !== -1; });
      window.__sellerInvSelected = selectedPids;
      var filteredIds = filtered.map(function (p) { return Number(p.id); });
      var allFilteredSelected = filtered.length > 0 && filtered.every(function (p) { return selectedPids.indexOf(Number(p.id)) !== -1; });
      var ownedMap = {};
      catalog().forEach(function (item) { ownedMap[Number(item.id)] = item; });
      var hasActiveFilters = !!queryTerms.length || selectedCat !== "all";
      return '<div class="panel"><div class="panel-head"><div><h2>Buy products</h2><p>Wallet balance: ' + money(wallet) + "</p></div><a class=\"btn btn-outline btn-sm\" href=\"#earnings\">" + icon("wallet", 13) + " Add funds</a></div>" +
        notice("Only sellers get this price: every item listed in the store is " + sourceRate.resaleDiscount + "% off retail, so you pay " + resalePayPct + "% of the retail price to resell it from your own storefront. Purchases are paid from your wallet and appear in your product catalogue, ready to list.", "") +
        '<div style="display:flex;flex-wrap:wrap;gap:.6rem;align-items:end;margin:.8rem 0 .4rem">' +
          '<label class="field" style="min-width:250px;flex:2 1 250px;margin:0"><span class="label">Search products</span>' +
            '<span class="seller-search-box">' + icon("search", 15) +
              '<input class="input" id="seller-inv-search" type="search" placeholder="Search by product name, store or category…" value="' + esc(query) + '" autocomplete="off" spellcheck="false">' +
            '</span></label>' +
          '<label class="field" style="min-width:200px;flex:1 1 200px;margin:0"><span class="label">Category</span><select class="input" id="seller-inv-cat">' +
            '<option value="all"' + (selectedCat === "all" ? " selected" : "") + '>All categories (' + D.PRODUCTS.length + ')</option>' +
            categories.map(function(cat){ var count = D.PRODUCTS.filter(function(p){ return (p.category||"Other")===cat; }).length; return '<option value="' + esc(cat) + '"' + (selectedCat === cat ? " selected" : "") + '>' + esc(cat) + ' (' + count + ')</option>'; }).join("") +
          '</select></label>' +
          '<p class="small muted" id="seller-inv-showing" style="margin:0 0 .45rem">Showing ' + filtered.length + ' of ' + D.PRODUCTS.length + ' products</p>' +
          '<div class="pill-row" style="margin-left:auto;gap:.4rem">' +
            '<button type="button" class="btn btn-outline btn-sm" id="seller-inv-select-all"' + (filtered.length ? "" : " disabled") + '>' + (allFilteredSelected ? "Deselect all" : "Select all") + '</button>' +
            '<button type="button" class="btn btn-ghost btn-sm" id="seller-inv-clear">Clear</button>' +
            '<button type="button" class="btn btn-dark btn-sm" id="seller-inv-add-selected"' + (selectedPids.length ? "" : " disabled") + '>' + icon("box", 13) + ' Add to store for all</button>' +
          '</div>' +
        '</div>' +
        '<p class="small muted" id="seller-inv-selected-count" style="margin:0 0 .5rem">' + (selectedPids.length ? selectedPids.length + " selected" : "Tap and hold a product to select it, or use Select all.") +
          (hasActiveFilters ? ' <button type="button" class="btn btn-ghost btn-sm" id="seller-inv-reset-filters" style="padding:.15rem .45rem;font-size:.7rem">Reset filters</button>' : "") + '</p>' +
        (filtered.length ? "" : '<div class="empty-mini" style="padding:1.2rem">No products match your search or category. Try a different search term or reset the filters.</div>') +
        groupNames.map(function(cat){
          var items = groups[cat];
          return '<div class="inv-cat-group" style="margin-top:.9rem">' +
            '<h3 style="margin:0 0 .45rem;font-size:.95rem;display:flex;align-items:center;gap:.45rem"><span>' + esc(cat) + '</span><span class="badge">' + items.length + '</span></h3>' +
            '<div class="table-wrap"><table class="data-table"><thead><tr><th style="width:2rem"></th><th>Product</th><th>Retail</th><th>Your cost (' + sourceRate.resaleDiscount + '% off)</th><th>Owned</th><th>Action</th></tr></thead><tbody>' +
            items.map(function (product) {
              var owned = ownedMap[Number(product.id)];
              var cost = resaleCost(product.price);
              var inStore = !!owned;
              var isSelected = selectedPids.indexOf(Number(product.id)) !== -1;
              return '<tr class="inv-row' + (isSelected ? ' inv-selected' : '') + '" data-inv-pid="' + product.id + '"><td style="width:2rem"><input type="checkbox" class="inv-check" data-inv-check="' + product.id + '"' + (isSelected ? ' checked' : '') + ' aria-label="Select ' + esc(product.name) + '"></td>' +
                '<td><div style="display:flex;align-items:center;gap:.5rem"><img class="seller-product-thumb" src="' + D.productImage(product, 1) + '" alt="" width="48" height="48" loading="lazy"><span class="cell-main">' + esc(product.name) + '<span class="cell-sub">' + esc(product.store) + '</span></span></div></td>' +
                '<td>' + money(product.price) + '</td><td>' + money(cost) + '</td><td>' + (owned ? owned.stock : 0) + '</td>' +
                '<td><div style="display:flex;gap:.35rem;flex-wrap:wrap">' +
                  '<button type="button" class="btn btn-outline btn-sm" data-add-store="' + product.id + '"' + (inStore ? ' disabled' : '') + '>' + (inStore ? 'In store' : 'Add to store') + '</button>' +
                  (wallet < cost
                    ? '<button type="button" class="btn btn-outline btn-sm" data-need-funds="1">Need funds</button>'
                    : '<button type="button" class="btn btn-outline btn-sm" data-buy-stock="' + product.id + '">Buy 1</button>') +
                '</div></td></tr>';
            }).join('') + '</tbody></table></div></div>';
        }).join('') + '</div>';
    }

    if (id === "mystore") {
      var myStore = storeProfile();
      var myItems = catalog();
      var myGroups = {};
      myItems.forEach(function (product) {
        var myCat = product.category || "General";
        (myGroups[myCat] = myGroups[myCat] || []).push(product);
      });
      var myCats = Object.keys(myGroups).sort(function (a, b) { return a.localeCompare(b); });
      if (myStoreCategory !== "all" && myCats.indexOf(myStoreCategory) === -1) myStoreCategory = "all";
      var shownCats = myStoreCategory === "all" ? myCats : myCats.filter(function (cat) { return cat === myStoreCategory; });
      var shownCount = shownCats.reduce(function (sum, cat) { return sum + myGroups[cat].length; }, 0);
      return '<div class="panel"><div class="panel-head"><div><h2>' + esc(myStore.name || "My store") + '</h2><p>' + myItems.length + " product" + (myItems.length === 1 ? "" : "s") + " in " + myCats.length + " categor" + (myCats.length === 1 ? "y" : "ies") + "</p></div>" +
          '<div class="pill-row"><a class="btn btn-dark btn-sm" href="#source">' + icon("box", 13) + ' Buy products</a></div></div>' +
        sellerProductFormHtml() +
        (myItems.length
          ? '<div style="display:flex;flex-wrap:wrap;gap:.6rem;align-items:end;margin:.2rem 0 .7rem">' +
              '<label class="field" style="min-width:240px;flex:1 1 240px;margin:0"><span class="label">Category</span>' +
                '<select class="input" id="mystore-category" aria-label="Filter your store products by category">' +
                  '<option value="all"' + (myStoreCategory === "all" ? " selected" : "") + '>All categories (' + myItems.length + ' products)</option>' +
                  myCats.map(function (cat) {
                    return '<option value="' + esc(cat) + '"' + (myStoreCategory === cat ? " selected" : "") + '>' + esc(cat) + ' (' + myGroups[cat].length + ')</option>';
                  }).join("") +
                '</select></label>' +
              '<p class="small muted" id="mystore-showing" style="margin:0 0 .45rem">Showing ' + shownCount + ' of ' + myItems.length + ' product' + (myItems.length === 1 ? "" : "s") + '</p>' +
            "</div>" +
            shownCats.map(function (cat, index) {
              var groupItems = myGroups[cat].slice().sort(function (a, b) { return String(a.name || "").localeCompare(String(b.name || "")); });
              return '<div class="inv-cat-group" id="mystore-cat-' + index + '" style="margin-top:.9rem">' +
                '<h3 style="margin:0 0 .45rem;font-size:.95rem;display:flex;align-items:center;gap:.45rem"><span>' + esc(cat) + '</span><span class="badge">' + groupItems.length + "</span></h3>" +
                '<div class="table-wrap"><table class="data-table"><thead><tr><th>Product</th><th>Price</th><th>Stock</th><th>Sold</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
                groupItems.map(sellerCatalogRow).join("") + "</tbody></table></div></div>";
            }).join("")
          : '<div class="empty-mini" style="padding:1.2rem">Your store has no products yet. Add products from Buy products to see them grouped by category here.</div>') +
        "</div>" +
        notice("Choose a category from the bar above to see only its products. Use Edit to update price, stock or category.", "");
    }

    if (id === "earnings") {
      var earn = earnings();
      var payoutList = payouts();
      var deposits = cryptoDeposits();
      var earnRate = fees();
      var networks = cryptoNetworks();
      var firstNetwork = networks[0] || null;
      var firstPrimary = networkCoin(firstNetwork);
      var firstHasToggle = networkHasToggle(firstNetwork);
      var firstEthUsdt = networkHasEthUsdt(firstNetwork);
      var firstUsdtMode = cryptoInputMode === "usdt" && firstHasToggle;
      var firstAmountSymbol = firstUsdtMode && !firstEthUsdt ? "USDT" : (firstPrimary ? firstPrimary.symbol : "coin");
      var firstBoxLabel = firstUsdtMode && !firstEthUsdt ? "You send (" + (firstPrimary ? firstPrimary.symbol : "coin") + ")" : "You receive (USDT)";
      var requests = depositRequests();
      var pendingDepositTotal = requests.filter(function (request) { return request.status === "pending"; })
        .reduce(function (sum, request) { return sum + Number(request.amount || 0); }, 0);
      var ledger = [];
      sellerOrders().forEach(function (order) {
        if (orderStatus(order) === "delivered") {
          var sale = orderBreakdown(order);
          var saleAmount = sale && sale.matched ? sale.net : sellerNet(sellerOrderTotal(order));
          ledger.push({ date: order.date, type: "Sale", text: order.number, amount: saleAmount, status: "settled" });
        }
      });
      deposits.forEach(function (deposit) {
        var depositText = deposit.coin
          ? coinAmountLabel(deposit.coinAmount) + " " + deposit.coin + " → " + usdt(deposit.amount) + " · " + deposit.network
          : deposit.network + " · " + usdt(deposit.amount);
        ledger.push({ date: deposit.date, type: "Crypto deposit", text: depositText, amount: Number(deposit.amount), status: deposit.status });
      });
      payoutList.forEach(function (payout) {
        ledger.push({ date: payout.date, type: "Payout", text: payoutMethodLabel(payout) + (payout.address ? " · " + payout.address : "") + (payout.note ? " · " + payout.note : ""), amount: -payout.amount, status: payout.status });
      });
      spending().forEach(function (item) {
        ledger.push({ date: item.date, type: "Inventory", text: item.name, amount: -item.cost, status: "paid" });
      });
      balanceAdjustments().forEach(function (item) {
        ledger.push({ date: item.date, type: "Adjustment", text: item.note || "Company balance adjustment", amount: Number(item.amount), status: "adjusted" });
      });
      ledger.sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });

      return '<div class="stat-grid">' +
        [["Wallet amount", money(earn.available), "wallet"]].map(function (stat) {
          return '<div class="stat-card"><span class="stat-icon">' + icon(stat[2], 15) + '</span><p class="stat-value">' + stat[1] + '</p><p class="stat-label">' + stat[0] + "</p></div>";
        }).join("") + "</div>" +

        '<div class="panel" style="margin-top:.7rem"><div class="panel-head"><h2>Crypto deposits</h2><span class="badge badge-green">Company approved</span></div>' +
          (networks.length ? '<div class="form-grid" style="margin-top:.6rem">' +
            '<div class="field"><label class="label" for="crypto-network">Network</label><select class="select" id="crypto-network">' + networks.map(function (network) {
              return '<option value="' + esc(network.name) + '">' + esc(network.name) + "</option>";
            }).join("") + "</select></div>" +
            '<div class="field"><label class="label" for="crypto-address">Deposit address</label><div style="display:flex;gap:.35rem"><input class="input" id="crypto-address" readonly value="' + esc(networks[0].address) + '"><button class="btn btn-outline btn-sm" type="button" id="crypto-copy">Copy</button></div></div>' +
          "</div>" : notice("No deposit networks are configured. Ask the company to add one.", "warn")) +
          '<form id="crypto-form" class="form-grid" style="margin-top:.6rem">' +
            '<div class="full" id="crypto-coin-toggle-wrap"' + (firstHasToggle ? "" : " hidden") + '><p class="label" id="crypto-coin-toggle-label">' + (firstEthUsdt ? "Coin on Ethereum" : "Type amount in") + '</p><div class="chip-row" role="group" aria-labelledby="crypto-coin-toggle-label">' +
              '<button type="button" class="chip" data-crypto-mode="coin" aria-pressed="' + (firstUsdtMode ? "false" : "true") + '">' + esc(firstPrimary ? firstPrimary.symbol : "Coin") + '</button>' +
              '<button type="button" class="chip" data-crypto-mode="usdt" aria-pressed="' + (firstUsdtMode ? "true" : "false") + '">' + (firstEthUsdt ? "USDT (ERC-20)" : "USDT") + '</button>' +
            "</div></div>" +
            '<div class="field"><label class="label" for="crypto-amount">Amount (<span id="crypto-coin-symbol">' + esc(firstAmountSymbol) + "</span>)</label><input class=\"input\" id=\"crypto-amount\" inputmode=\"decimal\" autocomplete=\"off\" placeholder=\"0.00\"></div>" +
            '<div class="field"><label class="label" for="crypto-usdt-value" id="crypto-usdt-label">' + esc(firstBoxLabel) + '</label><input class="input" id="crypto-usdt-value" readonly value="—" aria-describedby="crypto-rate-note"></div>' +
            '<p class="small muted full" id="crypto-rate-note" style="margin:0">Fetching live price…</p>' +
            '<div class="field full"><p class="label" id="crypto-proof-label">Proof of deposit (optional)</p>' +
              '<div class="upload-card" data-upload-card="crypto-proof">' +
                '<input class="upload-input sr-only" id="crypto-proof" type="file" accept="image/*" multiple aria-describedby="crypto-proof-hint">' +
                '<label class="upload-drop" for="crypto-proof">' +
                  '<span class="upload-thumb-wrap" aria-hidden="true"><img class="upload-thumb" alt=""></span>' +
                  '<span class="upload-glyph" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" width="34" height="34" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.2" fill="currentColor" stroke="none"/><path d="M21 16l-4.8-4.8a1 1 0 00-1.4 0L5 21"/></svg></span>' +
                  '<span class="upload-copy">' +
                    '<span class="upload-title">Payment proof (optional) <span class="upload-ready">' + icon("check", 10) + ' Ready</span></span>' +
                    '<span class="upload-hint small muted" id="crypto-proof-hint">Optional: upload a screenshot or photo of your deposit (helps faster review).</span>' +
                  '</span>' +
                  '<span class="upload-cta" aria-hidden="true">Upload ' + icon("arrow", 12) + '</span>' +
                '</label>' +
                '<button type="button" class="upload-remove" data-upload-remove="crypto-proof" aria-label="Remove proof of deposit">' + icon("close", 12) + ' Remove</button>' +
              '</div>' +
              '<div id="crypto-proof-preview" class="proof-preview-row" style="display:flex;flex-wrap:wrap;gap:.45rem;margin-top:.45rem"></div>' +
            '</div>' +
            '<div class="field full"><button class="btn btn-dark btn-sm" type="submit" id="crypto-submit">Submit deposit request</button></div>' +
          "</form>" +
          '<p class="small muted" style="margin-top:.4rem">' + usdt(pendingDepositTotal) + " in deposit requests is waiting for company approval.</p>" +
          '<div class="table-wrap" style="margin-top:.4rem"><table class="data-table"><thead><tr><th>Date</th><th>Deposit</th><th>USDT value</th><th>Proof of deposit</th><th>Status</th></tr></thead><tbody>' +
            (requests.length ? requests.map(function (deposit) {
              var coinCell = deposit.coin
                ? '<span class="cell-main">' + esc(coinAmountLabel(deposit.coinAmount)) + " " + esc(deposit.coin) + '</span><span class="cell-sub">' + esc(deposit.network) + "</span>"
                : '<span class="cell-main">' + esc(deposit.network || "Crypto") + "</span>";
              var usdtCell = '<span class="cell-main">' + usdt(deposit.amount) + "</span>" + (deposit.coinPrice
                ? '<span class="cell-sub">@ ' + esc(fmtNumber(deposit.coinPrice, deposit.coinPrice < 10 ? 4 : 2)) + " USDT/" + esc(deposit.coin) + "</span>"
                : "");
              return "<tr><td>" + formatDate(deposit.date) + "</td><td>" + coinCell + "</td><td>" + usdtCell + '</td><td>' + proofOfDepositHtml(deposit) + "</td><td>" + badge(deposit.status, deposit.status === "approved" ? "badge-green" : "badge-yellow") + "</td></tr>";
            }).join("") : '<tr><td colspan="5" class="muted" style="text-align:center">No deposit requests yet.</td></tr>') +
          "</tbody></table></div>" +
          '<p class="small muted" style="margin-top:.4rem">Deposits are converted to USDT at the live price when you submit, then credited to your wallet after company approval. Rejected requests stay listed with their status.</p>' +
        "</div>" +

        '<div class="panel"><div class="panel-head"><h2>Request a payout</h2><p>' + earnRate.total + "% commission · minimum $10</p></div>" +
          payoutFormHtml(earn) + payoutTableHtml(payoutList) +
        "</div>" +

        '<div class="panel"><div class="panel-head"><h2>Funds ledger</h2><p>Sales, deposits and payouts</p></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Type</th><th>Description</th><th>Amount</th><th>Status</th></tr></thead><tbody>' +
          (ledger.length ? ledger.map(function (row) {
            return "<tr><td>" + formatDate(row.date) + "</td><td>" + esc(row.type) + "</td><td>" + esc(row.text) + "</td><td style=\"font-weight:700;color:" + (row.amount < 0 ? "var(--red)" : "var(--green)") + "\">" + (row.amount < 0 ? "−" : "+") + money(Math.abs(row.amount)) + "</td><td>" + badge(row.status, row.status === "paid" || row.status === "settled" || row.status === "confirmed" ? "badge-green" : "badge-yellow") + "</td></tr>";
          }).join("") : '<tr><td colspan="5" class="muted" style="text-align:center">Your sales, deposits and payouts will appear here.</td></tr>') +
        "</tbody></table></div></div>";
    }

    if (id === "withdraw") {
      var wd = earnings();
      var wdList = payouts();
      return '<div class="stat-grid">' +
        [["Wallet amount", money(wd.available), "wallet"]].map(function (stat) {
          return '<div class="stat-card"><span class="stat-icon">' + icon(stat[2], 15) + '</span><p class="stat-value">' + stat[1] + '</p><p class="stat-label">' + stat[0] + "</p></div>";
        }).join("") + "</div>" +
        '<div class="panel" style="margin-top:.7rem"><div class="panel-head"><h2>Withdraw funds</h2><p>Minimum $10 · company approved</p></div>' +
          notice("Withdrawal requests go to the company under Finance → Seller payouts. The status updates here after the company processes it.", "") +
          payoutFormHtml(wd) +
          '<p class="small" style="font-weight:800;margin-top:.8rem">Withdrawal history</p>' + payoutTableHtml(wdList) +
        "</div>";
    }

    if (id === "loans") {
      var session = D.currentUser ? D.currentUser() : read(D.keys.user, null);
      var email = String((session && session.email) || "").toLowerCase();
      var allLoans = read(LOANS_KEY, []);
      var myLoans = allLoans.filter(function (loan) { return String(loan.email || "").toLowerCase() === email; }).sort(function(a,b){ return new Date(b.date||0)-new Date(a.date||0); });
      var activeLoan = myLoans.find(function (loan) { return ["pending","approved","disbursed"].indexOf(loan.status) !== -1; });
      function loanBadgeTone(status){ return status === "approved" || status === "disbursed" || status === "repaid" ? "badge-green" : status === "rejected" ? "badge-red" : "badge-yellow"; }
      // Check if user has an active (pending/approved/disbursed) loan
      var hasActiveLoan = !!activeLoan;
      return '<div class="panel"><div class="panel-head"><div><h2>Loans</h2><p>Request a business loan from the company. Fill in the details below so admin can review and give the loan.</p></div></div>' +
        notice("Loan requests are reviewed by the company. Provide accurate business details.", "") +
        '<div class="notice" style="margin-top:.6rem"><span class="notice-icon">%</span><div class="notice-text"><strong>Interest / fee</strong><p>' + ((activeLoan && activeLoan.interestRate !== "" && activeLoan.interestRate != null) ? ('Current loan interest/fee: ' + esc(String(activeLoan.interestRate)) + '%. ' + (activeLoan.dueDate ? ('Due: ' + esc(String(activeLoan.dueDate)) + '. ') : '') + 'Set/adjusted by company admin.') : 'Interest/fee is set by the company admin during approval. You will see it here after review.') + '</p></div></div>' +
        (activeLoan ? notice("You already have an active loan request (" + esc(activeLoan.status) + "). Withdrawals are not possible until your loan is cleared by the company.", "warn") : "") +
        '<form id="seller-loan-form" class="form-grid" style="margin-top:.6rem">' +
          '<div class="field"><label class="label" for="loan-amount">Requested loan amount (USDT)</label><input class="input" id="loan-amount" type="number" min="10" step="0.01" required placeholder="500.00"></div>' +
          '<div class="field"><label class="label" for="loan-term">Repayment term</label><select class="select" id="loan-term"><option value="7 days">7 days</option><option value="14 days">14 days</option><option value="20 days">20 days</option></select></div>' +
          '<div class="field full"><p class="label" id="loan-proof-label">Proof of income (optional)</p>' +
            '<div class="upload-card" data-upload-card="loan-proof">' +
              '<input class="upload-input sr-only" id="loan-proof" type="file" accept="image/*" multiple aria-describedby="loan-proof-hint">' +
              '<label class="upload-drop" for="loan-proof">' +
                '<span class="upload-thumb-wrap" aria-hidden="true"><img class="upload-thumb" alt=""></span>' +
                '<span class="upload-glyph" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" width="34" height="34" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.2" fill="currentColor" stroke="none"/><path d="M21 16l-4.8-4.8a1 1 0 00-1.4 0L5 21"/></svg></span>' +
                '<span class="upload-copy">' +
                  '<span class="upload-title">Proof of income (optional) <span class="upload-ready">' + icon("check", 10) + ' Ready</span></span>' +
                  '<span class="upload-hint small muted" id="loan-proof-hint">Optional: upload a screenshot or photo of your income proof.</span>' +
                '</span>' +
                '<span class="upload-cta" aria-hidden="true">Upload ' + icon("arrow", 12) + '</span>' +
              '</label>' +
              '<button type="button" class="upload-remove" data-upload-remove="loan-proof" aria-label="Remove proof of income">' + icon("close", 12) + ' Remove</button>' +
            '</div>' +
            '<p class="small muted" id="loan-proof-status" style="margin-top:.35rem">No picture selected yet.</p>' +
            '<div id="loan-proof-preview" style="display:flex;flex-wrap:wrap;gap:.5rem;margin-top:.45rem"></div>' +
          '</div>' +
          '<label class="small" style="display:flex;gap:.45rem;align-items:flex-start"><input type="checkbox" id="loan-agree" required style="margin-top:.2rem"><span>I confirm the information is accurate and I agree to repay the loan under the terms set by the company. Withdrawals are not possible until the loan is cleared.</span></label>' +
          '<div class="full"><button class="btn btn-dark btn-sm" type="submit"' + (activeLoan ? ' disabled' : '') + '>Submit loan request</button></div>' +
        '</form></div>' +
        '<div class="panel" style="margin-top:.7rem"><div class="panel-head"><h2>My loan requests</h2><p>' + myLoans.length + ' total</p></div>' +
          (myLoans.length ? '<div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Requested</th><th>Approved</th><th>Interest/fee</th><th>Term</th><th>Status</th><th>Details</th></tr></thead><tbody>' +
            myLoans.map(function (loan) {
              var approvedCents = Number(loan.approvedAmountCents || 0) || (Number(loan.approvedAmount || 0) > 0 ? Math.round(Number(loan.approvedAmount) * 100) : 0);
              var approved = approvedCents > 0 ? money(approvedCents) : "—";
              var proofImages = loan.proofImages || [];
              var proofHtml = '';
              if (proofImages && proofImages.length) {
                proofHtml = '<div class="proof-images-small" style="display:flex;gap:.3rem;flex-wrap:wrap">';
                proofImages.forEach(function (img) {
                  var src = typeof img === "string" ? img : (img && (img.dataUrl || img.url || (img.data ? 'data:image/jpeg;base64,' + img.data : ""))) || "";
                  if (!src) return;
                  proofHtml += '<a href="' + esc(src) + '" data-open-image="' + esc(src) + '" title="Open proof of income"><img src="' + esc(src) + '" alt="Proof of income" style="width:44px;height:44px;object-fit:cover;border-radius:6px;border:1px solid #e5ddd0;display:block"></a>';
                });
                proofHtml += '</div>';
              }
              var details = '<div><strong>' + esc(loan.term || "Loan request") + '</strong></div>' +
                '<div class="small muted">Status: ' + esc(loan.status || "pending") + '</div>' +
                ((loan.interestRate !== "" && loan.interestRate != null) ? '<div class="small muted">Interest/fee: ' + esc(String(loan.interestRate)) + '%</div>' : '<div class="small muted">Interest/fee: set by company</div>') +
                (loan.dueDate ? '<div class="small muted">Due: ' + esc(String(loan.dueDate)) + '</div>' : '') +
                (loan.adminNote ? '<div class="small muted">Note: ' + esc(String(loan.adminNote)) + '</div>' : '') +
                proofHtml;
              var reqCents = Number(loan.amountCents || 0) || Math.round(Number(loan.amount || 0) * 100);
              return '<tr><td>' + formatDate(loan.date) + '</td><td>' + money(reqCents) + '</td><td>' + approved + '</td><td>' + ((loan.interestRate !== "" && loan.interestRate != null) ? esc(String(loan.interestRate)) + '%' : '—') + '</td><td>' + esc(loan.term || "—") + '</td><td>' + badge(loan.status || "pending", loanBadgeTone(loan.status)) + '</td><td>' + details + '</td></tr>';
            }).join('') + '</tbody></table></div>' : '<div class="empty-mini">No loan requests yet. After you submit, your request will appear here and in the admin Loan requests section (same browser/device).</div>');
    }

    if (id === "reviews") {
      var ids = catalogIds();
      var reviews = (window.REVIEWS || []).filter(function (review) { return ids.indexOf(review.productId) !== -1; })
        .concat(read(D.keys.reviews, []).filter(function (review) { return ids.indexOf(review.productId) !== -1; }));
      return '<div class="panel"><div class="panel-head"><h2>Reviews on your products</h2><p>' + reviews.length + " review" + (reviews.length === 1 ? "" : "s") + '</p></div>' +
        (reviews.length ? reviews.map(function (review) {
          var product = productById(review.productId);
          return '<article class="review-card" style="margin-bottom:.5rem"><div class="review-head"><span class="review-avatar">' + esc(review.author.slice(0, 1)) + '</span><span><span class="review-author">' + esc(review.author) + '</span><span class="review-date">' + formatDate(review.date) + (review.verified ? " · Verified purchase" : " · Customer review") + "</span></span>" +
            '<span class="stars" style="margin-left:auto" aria-hidden="true">' + D.stars(review.rating) + "</span></div>" +
            '<p class="review-title">' + esc(review.title || "") + '</p><p class="review-body">' + esc(review.body) + '</p><p class="small muted">' + esc(product ? product.name : "") + "</p></article>";
        }).join("") : '<div class="empty-mini">No reviews yet. Deliver great orders and ask happy customers to review.</div>') + "</div>";
    }


    if (id === "analytics") {
      var allPaid = paidSellerOrders();
      var now = Date.now();
      var rangeDays = analyticsRange === 30 ? 30 : 7;
      var since = now - (rangeDays * 24 * 60 * 60 * 1000);
      var paid = allPaid.filter(function (order) {
        var t = new Date(order.date || order.createdAt || 0).getTime();
        return isFinite(t) && t >= since;
      });
      var delivered = paid.filter(function (order) { return orderStatus(order) === "delivered"; });
      var pending = paid.filter(function (order) { return orderStatus(order) !== "delivered" && orderStatus(order) !== "cancelled" && orderStatus(order) !== "refunded"; });
      var gross = paid.reduce(function (sum, order) { return sum + sellerOrderTotal(order); }, 0);
      var deliveredGross = delivered.reduce(function (sum, order) { return sum + sellerOrderTotal(order); }, 0);
      var rate = fees();
      var net = sellerNet(gross);
      var deliveredEconomics = delivered.reduce(function (acc, order) {
        var b = orderBreakdown(order);
        if (b && b.matched) {
          acc.gross += b.gross;
          acc.net += b.net;
          acc.cost += b.cost;
          acc.profit += b.profit;
        } else {
          var orderGross = sellerOrderTotal(order);
          acc.gross += orderGross;
          acc.net += sellerNet(orderGross);
          acc.profit += sellerNet(orderGross);
        }
        return acc;
      }, { gross: 0, net: 0, cost: 0, profit: 0 });
      var commissionEarned = Math.round(deliveredEconomics.gross * (Number(rate.seller || 0) / 100));
      var units = unitsSold(paid);
      var avg = paid.length ? Math.round(gross / paid.length) : 0;
      var byProduct = {};
      paid.forEach(function (order) {
        sellerItems(order).forEach(function (item) {
          var pid = String(item.productId || item.id || item.name || "item");
          if (!byProduct[pid]) byProduct[pid] = { name: item.name || ("Product #" + pid), units: 0, revenue: 0 };
          byProduct[pid].units += Number(item.qty || 1);
          byProduct[pid].revenue += Number(item.price || 0) * Number(item.qty || 1);
        });
      });
      var top = Object.keys(byProduct).map(function (k) { return byProduct[k]; }).sort(function (a, b) { return b.revenue - a.revenue; }).slice(0, 8);
      var recent = paid.slice().sort(function (a, b) { return new Date(b.date || 0) - new Date(a.date || 0); }).slice(0, 6);
      return '<div class="panel"><div class="panel-head"><div><h2>Sales analytics</h2><p>Performance based on your store orders.</p></div>' +
        '<div class="chip-row" role="group" aria-label="Sales range">' +
          '<button type="button" class="chip" data-analytics-range="7" aria-pressed="' + (rangeDays === 7 ? "true" : "false") + '">Last 7 days</button>' +
          '<button type="button" class="chip" data-analytics-range="30" aria-pressed="' + (rangeDays === 30 ? "true" : "false") + '">Last 30 days</button>' +
        '</div></div>' +
        '<div class="stat-grid">' +
          [["Net profit (delivered)", money(deliveredEconomics.profit), "chart"], ["Commission target (delivered)", money(commissionEarned), "chart"], ["Gross sales (period)", money(gross), "wallet"], ["Paid orders", String(paid.length), "package"], ["Delivered orders", String(delivered.length), "truck"], ["Units sold", String(units), "box"], ["Avg. order value", money(avg), "tag"]].map(function (stat) {
            return '<div class="stat-card"><span class="stat-icon">' + icon(stat[2], 15) + '</span><p class="stat-value">' + stat[1] + '</p><p class="stat-label">' + stat[0] + "</p></div>";
          }).join("") + "</div>" +
        '<p class="small muted" style="margin-top:.6rem">Showing last ' + rangeDays + ' days. Pending/processing in this period: <strong>' + pending.length + '</strong>. All-time paid orders: <strong>' + allPaid.length + '</strong>.</p>' +
        '<div class="panel" style="margin-top:.8rem"><div class="panel-head"><h3>Top products</h3><span class="small muted">Last ' + rangeDays + ' days</span></div>' +
        (top.length ? '<div class="table-wrap"><table class="table"><thead><tr><th>Product</th><th>Units</th><th>Revenue</th></tr></thead><tbody>' +
          top.map(function (row) { return '<tr><td>' + esc(row.name) + '</td><td>' + row.units + '</td><td>' + money(row.revenue) + '</td></tr>'; }).join("") +
        '</tbody></table></div>' : '<div class="empty-mini">No sales data in this period.</div>') + '</div>' +
        '<div class="panel" style="margin-top:.8rem"><div class="panel-head"><h3>Recent sales</h3><span class="small muted">Last ' + rangeDays + ' days</span></div>' +
        (recent.length ? '<div class="table-wrap"><table class="table"><thead><tr><th>Date</th><th>Order</th><th>Status</th><th>Total</th></tr></thead><tbody>' +
          recent.map(function (order) { return '<tr><td>' + formatDate(order.date) + '</td><td>' + esc(order.number || order.id || "—") + '</td><td>' + badge(orderStatus(order).replace(/_/g," "), orderStatus(order) === "delivered" ? "badge-green" : "badge-yellow") + '</td><td>' + money(sellerOrderTotal(order)) + '</td></tr>'; }).join("") +
        '</tbody></table></div>' : '<div class="empty-mini">No recent sales in this period.</div>') + '</div></div>';
    }

    if (id === "settings") {
      var profile = storeProfile();
      return '<div class="panel"><div class="panel-head"><h2>Store settings</h2><p>Update how your store appears to customers.</p></div>' +
        '<form id="store-form" class="form-grid" style="display:grid;gap:.8rem;max-width:42rem">' +
          '<label class="field"><span class="label">Store name</span><input class="input" id="store-name" value="' + esc(profile.name || "") + '" required></label>' +
          '<label class="field"><span class="label">Tagline</span><input class="input" id="store-tagline" value="' + esc(profile.tagline || "") + '" placeholder="Short store tagline"></label>' +
          '<label class="field"><span class="label">Description</span><textarea class="input" id="store-description" rows="4" placeholder="Describe your store">' + esc(profile.description || "") + '</textarea></label>' +
          '<label class="field"><span class="label">Support email</span><input class="input" id="store-support" type="email" value="' + esc(profile.supportEmail || "") + '" placeholder="support@example.com"></label>' +
          '<label class="field"><span class="label">Payout email</span><input class="input" id="store-payout" type="email" value="' + esc(profile.payoutEmail || "") + '" placeholder="payout@example.com"></label>' +
          '<div><button class="btn btn-dark" type="submit">Save settings</button></div>' +
        '</form></div>';
    }

    if (id === "messages") {
      var store = storeProfile();
      var threads = sellerThreads();
      if (!threads.length) {
        return '<div class="panel seller-messages-panel"><div class="panel-head"><div><h2>Customer messages</h2><p>Questions from shoppers about your products appear here.</p></div></div>' +
          '<div class="empty-state" style="padding:1.6rem .8rem"><div class="big" aria-hidden="true">💬</div><h2>No customer messages yet</h2>' +
          '<p>When a shopper taps <strong>Message seller</strong> on your store page, the conversation lands here. Reply with text or a photo and the customer sees it on their Messages page.</p>' +
          '<a class="btn btn-outline btn-sm" href="shop.html?q=' + encodeURIComponent(store.name || "") + '" style="margin-top:.8rem">View my store</a></div></div>';
      }
      if (!activeSellerThread || !threads.some(function (thread) { return thread.thread === activeSellerThread; })) {
        activeSellerThread = threads[0].thread;
      }
      var activeThread = threads.find(function (thread) { return thread.thread === activeSellerThread; }) || threads[0];
      var mobileView = false;
      try { mobileView = window.matchMedia("(max-width: 760px)").matches; } catch (e) {}
      // Opening a conversation marks the customer's unread messages as read.
      if (activeThread.unread > 0 && (!mobileView || sellerChatMobile)) {
        var readAt = new Date().toISOString();
        var freshList = sellerMessageList();
        var updatedList = freshList.map(function (message) {
          if (message && messageThreadId(message) === activeThread.thread && !messageIsSeller(message) && !messageIsSupport(message) && !message.readBySeller) {
            return Object.assign({}, message, { readBySeller: true, updatedAt: readAt });
          }
          return message;
        });
        write(MESSAGE_KEY, updatedList);
        activeThread.unread = 0;
        activeThread.messages = updatedList.filter(function (message) { return message && messageThreadId(message) === activeThread.thread; });
      }
      var remainingUnread = threads.reduce(function (sum, thread) { return sum + (thread.unread || 0); }, 0);
      var activeInitials = String(activeThread.name || "Customer").trim().slice(0, 2).toUpperCase() || "C";
      var activeEmail = activeThread.email || (activeThread.thread.indexOf("@") !== -1 ? activeThread.thread : "Guest shopper");
      var threadListHtml = threads.map(function (thread) {
        var lastMessage = thread.messages[thread.messages.length - 1] || {};
        var snippet = String(lastMessage.body || (lastMessage.image ? "Photo" : "No messages yet")).replace(/\s+/g, " ").trim().slice(0, 64);
        if (lastMessage.image && lastMessage.body) snippet += " 📷";
        var whoPrefix = messageIsSeller(lastMessage) ? "You: " : (messageIsSupport(lastMessage) ? "Support: " : "");
        var initials = String(thread.name || "Customer").trim().slice(0, 2).toUpperCase() || "C";
        var threadEmail = thread.email || (thread.thread.indexOf("@") !== -1 ? thread.thread : "Guest shopper");
        return '<div class="thread-item' + (thread.thread === activeThread.thread ? " active" : "") + '" data-seller-thread="' + esc(thread.thread) + '" role="button" tabindex="0" aria-label="Conversation with ' + esc(thread.name) + '">' +
          '<span class="seller-avatar" style="--hue:45;width:2rem;height:2rem;flex:0 0 2rem" aria-hidden="true">' + esc(initials) + "</span>" +
          '<span class="thread-meta" style="min-width:0;flex:1"><strong>' + esc(thread.name) + "</strong><span>" + esc(threadEmail + (snippet ? " · " + whoPrefix + snippet : "")) + "</span></span>" +
          (thread.unread ? '<span class="badge badge-yellow">' + thread.unread + "</span>" : "") +
          "</div>";
      }).join("");
      var chatLogHtml = activeThread.messages.map(function (message) {
        var mine = messageIsSeller(message);
        var support = messageIsSupport(message);
        var who = mine ? (store.name || "You") : (support ? "DOLLARAMA Support" : (message.customerName || activeThread.name || "Customer"));
        return '<div class="chat-msg' + (mine ? " me" : "") + '"' + (support ? ' style="border-left:3px solid #c79a2e"' : "") + '>' +
          '<div class="chat-msg-who" style="font-size:.62rem;opacity:.75;margin-bottom:.15rem">' + esc(who) + "</div>" +
          esc(message.body || "") +
          (message.image ? '<div style="margin-top:.35rem"><img src="' + esc(message.image) + '" alt="Attachment" style="max-width:100%;max-height:10rem;border-radius:.45rem;display:block"></div>' : "") +
          '<div style="font-size:.6rem;opacity:.75;margin-top:.2rem">' + esc(formatMessageTime(message.date)) + "</div></div>";
      }).join("");
      return '<div class="panel seller-messages-panel">' +
        '<div class="panel-head"><div><h2>Customer messages</h2><p>Shoppers asking about your products. Your reply shows up on their Messages page.</p></div>' +
          (remainingUnread ? '<span class="badge badge-yellow">' + remainingUnread + " unread</span>" : "") + "</div>" +
        '<div class="admin-chat-layout' + (sellerChatMobile ? " mobile-show-thread" : "") + '">' +
          '<div class="thread-list" role="list" aria-label="Customer conversations">' + threadListHtml + "</div>" +
          '<div class="chat-window">' +
            '<div class="chat-head" style="border-radius:1rem 1rem 0 0;gap:.5rem;flex-wrap:wrap">' +
              '<button type="button" class="btn btn-ghost btn-sm admin-chat-back" id="seller-msg-back" aria-label="Back to conversations">← Back</button>' +
              '<span class="seller-avatar" style="--hue:45;width:1.8rem;height:1.8rem;font-size:.72rem;flex:0 0 1.8rem" aria-hidden="true">' + esc(activeInitials) + "</span>" +
              '<div style="min-width:0;flex:1"><strong>' + esc(activeThread.name) + "</strong><span>" + esc(activeEmail) + " · " + activeThread.messages.length + " message" + (activeThread.messages.length === 1 ? "" : "s") + "</span></div>" +
            "</div>" +
            '<div class="chat-log" id="seller-message-log">' + chatLogHtml + "</div>" +
            '<form class="chat-form" id="seller-message-form" style="flex-wrap:wrap;align-items:flex-end">' +
              '<label class="sr-only" for="seller-message-input">Reply</label>' +
              '<textarea id="seller-message-input" class="input" rows="2" placeholder="Reply to ' + esc(activeThread.name) + '… (Shift+Enter for a new line)" style="resize:vertical;min-height:2.6rem;max-height:8rem;flex:1 1 12rem"></textarea>' +
              '<div style="display:flex;gap:.35rem;align-items:center">' +
                '<label class="btn btn-outline btn-sm" for="seller-message-attachment" style="cursor:pointer;margin:0;padding:.45rem .65rem;line-height:1;display:inline-flex;align-items:center" title="Attach image" aria-label="Attach image">' + icon("paperclip", 16) + '</label>' +
                '<input id="seller-message-attachment" type="file" accept="image/*" style="display:none">' +
                '<button class="btn btn-dark btn-sm" type="submit">' + icon("send", 13) + " Send</button>" +
              "</div>" +
              '<div id="seller-message-attachment-name" class="small muted" style="width:100%;display:none"></div>' +
            "</form>" +
          "</div>" +
        "</div>" +
      "</div>";
    }

    return '<div class="panel"><div class="empty-mini">Select a section from the menu.</div></div>';
  }

  function renderPanel(id) {
    var mount = $("#seller-panel");
    if (!mount) return;
    try {
      mount.innerHTML = panel(id);
    } catch (err) {
      console.error("Seller panel render error:", err);
      mount.innerHTML = '<div class="panel"><div class="empty-mini">This section could not load. Please refresh.</div></div>';
    }
    $$("[data-seller-panel]").forEach(function (link) {
      if (link.getAttribute("data-seller-panel") === id) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });

    try {
    bindProductEditor(id);

    if (id === "returns") {
      $$("[data-return]").forEach(function (button) {
        button.addEventListener("click", function () {
          var list = read(RETURN_KEY, [{ id: 1, order: "DRM-2026-1005", product: "CloudSoft Queen Duvet", reason: "Wrong size", status: "requested", date: "2026-10-28" }]);
          write(RETURN_KEY, list.map(function (item) { return item.id === Number(button.dataset.return) ? Object.assign({}, item, { status: button.dataset.returnAction }) : item; }));
          toast("Return " + button.dataset.returnAction + ".");
          renderPanel("returns");
        });
      });
    }

    if (id === "settings") {
      var storeForm = $("#store-form");
      if (storeForm) storeForm.addEventListener("submit", function (event) {
        event.preventDefault();
        var name = $("#store-name").value.trim();
        var support = $("#store-support").value.trim();
        if (name.length < 2) return toast("Enter your store name.");
        if (support && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(support)) return toast("Enter a valid support email.");
        write(STORE_KEY, {
          name: name, tagline: $("#store-tagline").value.trim(),
          description: $("#store-description").value.trim(), supportEmail: support,
          payoutEmail: $("#store-payout").value.trim()
        });
        toast("Store settings saved.");
        renderPanel("settings");
      });
    }

    if (id === "coupons") {
      var couponForm = $("#coupon-form");
      if (couponForm) couponForm.addEventListener("submit", function (event) {
        event.preventDefault();
        var code = $("#coupon-code").value.trim().toUpperCase();
        var percent = Math.min(90, Math.max(1, Math.round(Number($("#coupon-percent").value))));
        if (!/^[A-Z0-9_-]{3,24}$/.test(code)) return toast("Use 3–24 letters, numbers, - or _.");
        var list = read(COUPON_KEY, []);
        if (list.some(function (coupon) { return coupon.code === code; })) return toast("That code already exists.");
        list.push({ id: Date.now(), code: code, description: percent + "% off your store", type: "percent", value: percent, min: Math.round(Number($("#coupon-min").value) * 100) || 0, active: true });
        write(COUPON_KEY, list);
        toast("Coupon created.");
        renderPanel("coupons");
      });
      $$("[data-toggle-coupon]").forEach(function (button) {
        button.addEventListener("click", function () {
          write(COUPON_KEY, read(COUPON_KEY, []).map(function (coupon) {
            return coupon.id === Number(button.dataset.toggleCoupon) ? Object.assign({}, coupon, { active: !coupon.active }) : coupon;
          }));
          renderPanel("coupons");
        });
      });
    }
    if (id === "loans") {
      var loanProofInput = $("#loan-proof");
      var loanProofPreview = $("#loan-proof-preview");
      var loanProofStatus = $("#loan-proof-status");
      var loanProofCard = document.querySelector('[data-upload-card="loan-proof"]');
      var loanProofData = [];

      function resetLoanProofUI() {
        if (loanProofPreview) loanProofPreview.innerHTML = "";
        if (loanProofCard) {
          loanProofCard.classList.remove("has-file");
          var thumb = loanProofCard.querySelector(".upload-thumb");
          var hint = loanProofCard.querySelector(".upload-hint");
          if (thumb) thumb.removeAttribute("src");
          if (hint) hint.textContent = "Upload a screenshot or photo of your income proof. The company will review it.";
        }
        if (loanProofStatus) loanProofStatus.textContent = "No picture selected yet.";
      }

      function showLoanProof(items, names) {
        if (!loanProofPreview) return;
        loanProofPreview.innerHTML = "";
        (items || []).forEach(function (src) {
          var img = document.createElement("img");
          img.src = src;
          img.alt = "Proof of income";
          img.style.width = "96px";
          img.style.height = "96px";
          img.style.objectFit = "cover";
          img.style.borderRadius = "10px";
          img.style.border = "1px solid #e5ddd0";
          img.style.background = "#fff";
          loanProofPreview.appendChild(img);
        });
        if (loanProofCard) {
          var thumb = loanProofCard.querySelector(".upload-thumb");
          var hint = loanProofCard.querySelector(".upload-hint");
          if (items && items.length) {
            if (thumb) thumb.src = items[0];
            if (hint) hint.textContent = (names && names[0] ? names[0] : "Income proof") + (items.length > 1 ? " +" + (items.length - 1) + " more" : "");
            loanProofCard.classList.add("has-file");
          } else {
            if (thumb) thumb.removeAttribute("src");
            if (hint) hint.textContent = "Upload a screenshot or photo of your income proof. The company will review it.";
            loanProofCard.classList.remove("has-file");
          }
        }
        if (loanProofStatus) loanProofStatus.textContent = (items && items.length)
          ? (items.length + " picture" + (items.length === 1 ? "" : "s") + " attached. Ready to submit.")
          : "No picture selected yet.";
      }

      if (loanProofInput) loanProofInput.addEventListener("change", function () {
        var files = Array.prototype.slice.call(loanProofInput.files || []).filter(function (file) {
          return /^image\//.test(file.type || "") || /\.(jpg|jpeg|png|gif|webp|bmp|heic|heif|avif)$/i.test(String(file.name || ""));
        }).slice(0, 2);
        if (!files.length) {
          loanProofData = [];
          resetLoanProofUI();
          return;
        }
        if (loanProofStatus) loanProofStatus.textContent = "Reading picture...";
        Promise.all(files.map(function (file) {
          return new Promise(function (resolve) {
            var reader = new FileReader();
            reader.onerror = function () { resolve(null); };
            reader.onload = function () {
              var src = typeof reader.result === "string" ? reader.result : "";
              if (!src) { resolve(null); return; }
              var img = new Image();
              img.onerror = function () { resolve(src); };
              img.onload = function () {
                try {
                  var max = 900, w = img.width || 0, h = img.height || 0;
                  if (!w || !h) { resolve(src); return; }
                  if (w > max || h > max) {
                    if (w > h) { h = Math.round(h * max / w); w = max; }
                    else { w = Math.round(w * max / h); h = max; }
                  }
                  var canvas = document.createElement("canvas");
                  canvas.width = w; canvas.height = h;
                  var ctx = canvas.getContext("2d");
                  if (!ctx) { resolve(src); return; }
                  ctx.fillStyle = "#fff";
                  ctx.fillRect(0, 0, w, h);
                  ctx.drawImage(img, 0, 0, w, h);
                  var out = canvas.toDataURL("image/jpeg", 0.6);
                  resolve(out && out.length > 50 ? out : src);
                } catch (e) { resolve(src); }
              };
              img.src = src;
            };
            reader.readAsDataURL(file);
          });
        })).then(function (list) {
          loanProofData = list.filter(Boolean).slice(0, 2);
          showLoanProof(loanProofData, files.map(function (f) { return f.name; }));
          if (!loanProofData.length) {
            resetLoanProofUI();
            if (loanProofStatus) loanProofStatus.textContent = "Could not read the selected picture. Please try another image.";
          }
        });
      });

      if (loanProofCard) {
        var removeLoanProofBtn = loanProofCard.querySelector('[data-upload-remove="loan-proof"]');
        if (removeLoanProofBtn) removeLoanProofBtn.addEventListener("click", function () {
          loanProofData = [];
          if (loanProofInput) loanProofInput.value = "";
          resetLoanProofUI();
        });
        ["dragenter", "dragover"].forEach(function (type) {
          loanProofCard.addEventListener(type, function (event) { event.preventDefault(); loanProofCard.classList.add("is-dragging"); });
        });
        loanProofCard.addEventListener("dragleave", function (event) {
          if (event.relatedTarget && loanProofCard.contains(event.relatedTarget)) return;
          loanProofCard.classList.remove("is-dragging");
        });
        loanProofCard.addEventListener("drop", function (event) {
          event.preventDefault();
          loanProofCard.classList.remove("is-dragging");
          var files = event.dataTransfer && event.dataTransfer.files;
          if (!files || !files.length || !loanProofInput) return;
          try {
            var dt = new DataTransfer();
            Array.prototype.slice.call(files).slice(0, 2).forEach(function (file) { dt.items.add(file); });
            loanProofInput.files = dt.files;
          } catch (e) { /* fallback */ }
          loanProofInput.dispatchEvent(new Event("change", { bubbles: true }));
        });
      }

      var loanForm = $("#seller-loan-form");
      if (loanForm) loanForm.addEventListener("submit", function (event) {
        event.preventDefault();
        var session = D.currentUser ? D.currentUser() : read(D.keys.user, null);
        var email = String((session && session.email) || "").toLowerCase();
        if (!email) return toast("Please sign in.");
        var amount = Number($("#loan-amount").value);
        var term = $("#loan-term").value;
        var agree = $("#loan-agree");
        if (!(amount >= 10)) return toast("Enter a loan amount of at least 10 USDT.");
        if (!term) return toast("Select a repayment term.");
        // proof of income is optional
        if (agree && !agree.checked) return toast("Please confirm the loan agreement.");

        var latest = read(LOANS_KEY, []);
        var hasOpenNow = latest.some(function (loan) {
          return String(loan.email || "").toLowerCase() === email && ["pending", "approved", "disbursed"].indexOf(loan.status) !== -1;
        });
        if (hasOpenNow) return toast("You already have an active loan request.");

        var submitBtn = loanForm.querySelector('button[type="submit"]');
        if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = "Submitting..."; }

        var record = {
          id: Date.now(),
          date: new Date().toISOString(),
          email: email,
          sellerName: ((session && session.name) || storeProfile().name || "Seller"),
          store: storeProfile().name || "",
          amount: amount,
          amountCents: Math.round(amount * 100),
          term: term,
          status: "pending",
          adminNote: "",
          approvedAmount: 0,
          approvedAmountCents: 0,
          interestRate: "",
          dueDate: "",
          proofImages: loanProofData.slice(0, 2)
        };

        latest.unshift(record);
        try {
          write(LOANS_KEY, latest);
        } catch (err) {
          try {
            record.proofImages = loanProofData.slice(0, 1);
            latest[0] = record;
            write(LOANS_KEY, latest);
          } catch (err2) {
            if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = "Submit loan request"; }
            console.error("Loan save failed", err2);
            return toast("Could not save loan request. Try a smaller picture.");
          }
        }

        toast("Loan request submitted.");
        renderPanel("loans");
      });
    }

    if (id === "earnings") {
      var netSel = $("#crypto-network");
      var addrInput = $("#crypto-address");
      var copyBtn = $("#crypto-copy");
      var cryptoForm = $("#crypto-form");
      var proofInput = $("#crypto-proof");
      var proofPreview = $("#crypto-proof-preview");
      var amountInput = $("#crypto-amount");
      var usdtBox = $("#crypto-usdt-value");
      var coinSymbolEl = $("#crypto-coin-symbol");
      var coinToggleWrap = $("#crypto-coin-toggle-wrap");
      var coinMode = "coin";
      var proofData = [];
      function selectedNetwork() {
        var nets = cryptoNetworks();
        var name = netSel ? netSel.value : (nets[0] && nets[0].name);
        return nets.find(function(n){ return n.name === name; }) || nets[0] || null;
      }
      function refreshCryptoUi() {
        var n = selectedNetwork();
        if (addrInput) addrInput.value = n ? (n.address || "") : "";
        var sym = (n && n.coin && n.coin.symbol) ? n.coin.symbol : ((n && n.symbol) || "USDT");
        var hasUsdt = !!(n && n.coin && (n.usdt || n.hasUsdt || String(sym).toUpperCase() !== "USDT"));
        if (coinToggleWrap) coinToggleWrap.hidden = !hasUsdt;
        if (coinSymbolEl) coinSymbolEl.textContent = (coinMode === "usdt" && hasUsdt) ? "USDT" : sym;
        updateDepositEstimate();
      }
      function updateDepositEstimate() {
        if (!usdtBox) return;
        var n = selectedNetwork();
        var amt = Number(amountInput && amountInput.value);
        if (!isFinite(amt) || amt <= 0) { usdtBox.value = "-"; return; }
        if (coinMode === "usdt") { usdtBox.value = amt.toFixed(2) + " USDT"; return; }
        var sym = (n && n.coin && n.coin.symbol) ? n.coin.symbol : ((n && n.symbol) || "USDT");
        if (String(sym).toUpperCase() === "USDT") { usdtBox.value = amt.toFixed(2) + " USDT"; return; }
        usdtBox.value = "Calculating...";
        getCoinPriceUsd(sym).then(function(price){
          if (!amountInput) return;
          var a = Number(amountInput.value);
          if (!isFinite(a) || a <= 0) { usdtBox.value = "-"; return; }
          usdtBox.value = (a * price).toFixed(2) + " USDT";
        }).catch(function(){ usdtBox.value = "Price unavailable"; });
      }
      if (netSel) netSel.addEventListener("change", function(){ coinMode = "coin"; refreshCryptoUi(); });
      $$("[data-crypto-mode]", cryptoForm || mount).forEach(function(btn){
        btn.addEventListener("click", function(){
          coinMode = btn.getAttribute("data-crypto-mode") || "coin";
          $$("[data-crypto-mode]", cryptoForm || mount).forEach(function(b){ b.setAttribute("aria-pressed", b === btn ? "true" : "false"); });
          refreshCryptoUi();
        });
      });
      if (amountInput) amountInput.addEventListener("input", updateDepositEstimate);
      if (copyBtn) copyBtn.addEventListener("click", function(){
        var val = addrInput ? addrInput.value : "";
        if (!val) return;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(val).then(function(){ toast("Address copied."); }).catch(function(){ toast("Copy failed."); });
        } else { toast("Copy not available."); }
      });
      if (proofInput) proofInput.addEventListener("change", function(){
        proofData = [];
        if (proofPreview) proofPreview.innerHTML = "";
        var files = Array.prototype.slice.call(proofInput.files || []).slice(0,3);
        if (!files.length) return;
        files.forEach(function(file){
          if (!/^image\//.test(file.type)) return;
          var reader = new FileReader();
          reader.onload = function(){
            var src = String(reader.result || "");
            proofData.push(src);
            if (proofPreview) {
              var img = document.createElement("img");
              img.src = src; img.alt = "Proof"; img.style.width="72px"; img.style.height="72px"; img.style.objectFit="cover"; img.style.borderRadius=".5rem"; img.style.border="1px solid #e5ddd0";
              proofPreview.appendChild(img);
            }
          };
          reader.readAsDataURL(file);
        });
      });
      var removeProofBtn = mount.querySelector('[data-upload-remove="crypto-proof"]');
      if (removeProofBtn) removeProofBtn.addEventListener("click", function(){ proofData = []; if (proofInput) proofInput.value = ""; if (proofPreview) proofPreview.innerHTML = ""; });
      if (cryptoForm) cryptoForm.addEventListener("submit", function(event){
        event.preventDefault();
        var n = selectedNetwork();
        if (!n) return toast("No deposit network is configured.");
        var amt = Number(amountInput && amountInput.value);
        if (!isFinite(amt) || amt <= 0) return toast("Enter a valid amount.");
        var sym = (n && n.coin && n.coin.symbol) ? n.coin.symbol : ((n && n.symbol) || "USDT");
        var isUsdt = coinMode === "usdt" || String(sym).toUpperCase() === "USDT";
        var submitBtn = $("#crypto-submit");
        if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = "Submitting..."; }
        var finish = function(usdtAmount, coinPrice){
          var requests = read(DEPOSIT_REQUESTS_KEY, []);
          requests.unshift({
            id: Date.now(),
            email: sellerEmail(),
            store: storeProfile().name || "Seller",
            network: n.name,
            coin: isUsdt ? "USDT" : sym,
            coinAmount: amt,
            coinPrice: coinPrice || (isUsdt ? 1 : 0),
            amount: Math.round(usdtAmount * 100),
            proofImages: proofData.slice(0,3),
            status: "pending",
            date: new Date().toISOString()
          });
          write(DEPOSIT_REQUESTS_KEY, requests);
          toast("Deposit request submitted. Waiting for company approval.");
          renderPanel("earnings");
        };
        if (isUsdt) { finish(amt, 1); return; }
        getCoinPriceUsd(sym).then(function(price){ finish(amt * price, price); }).catch(function(){
          if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = "Submit deposit request"; }
          toast("Could not fetch live price. Try again.");
        });
      });
      refreshCryptoUi();
    }

    if (id === "withdraw") {
      var payoutForm = $("#payout-form");
      $$("[data-withdraw-tab]").forEach(function(btn){
        btn.addEventListener("click", function(){
          withdrawTab = btn.getAttribute("data-withdraw-tab") || "crypto";
          renderPanel("withdraw");
        });
      });
      if (payoutForm) payoutForm.addEventListener("submit", function(event){
        event.preventDefault();
        var earn = earnings();
        var amountUsd = Math.round(Number(($("#payout-amount")||{}).value) * 100) / 100;
        var amount = Math.round(amountUsd * 100); // cents
        if (!isFinite(amountUsd) || amountUsd < 10) return toast("Minimum withdrawal is $10.");
        if (amount > earn.available) return toast("Amount exceeds wallet amount.");
        var method = withdrawTab === "crypto" ? "crypto" : String(($("#payout-method")||{}).value || "bank_transfer");
        var network = String(($("#payout-network")||{}).value || "").trim();
        var address = String(($("#payout-address")||{}).value || "").trim();
        var note = String(($("#payout-note")||{}).value || "").trim();
        if (method === "crypto") {
          if (!network) return toast("Select a crypto network.");
          if (address.length < 8) return toast("Enter a valid wallet address.");
        }
        var req = {
          id: Date.now(),
          store: storeProfile().name || "Seller",
          email: sellerEmail(),
          amount: amount,
          method: method,
          network: network,
          address: method === "crypto" ? address : "",
          note: note,
          status: "requested",
          date: new Date().toISOString()
        };
        var all = read("dollarama-preview-all-payouts", []);
        all.unshift(req);
        write("dollarama-preview-all-payouts", all);
        var mine = read(PAYOUT_KEY, []);
        mine.unshift(req);
        write(PAYOUT_KEY, mine);
        toast("Withdrawal request submitted.");
        renderPanel("withdraw");
      });
    }

    $$("[data-order-eye]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var num = btn.getAttribute("data-order-eye");
        selectedOrderAmount = (selectedOrderAmount === num) ? null : num;
        // Re-render panel so eye line/active state updates in the table too.
        renderPanel((location.hash || "#overview").slice(1) || "overview");
      });
    });
    bindOrderAmountBox();

    $$("[data-order-approve]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var num = btn.getAttribute("data-order-approve");
        var all = read("dollarama-preview-all-orders", []);
        var target = (Array.isArray(all) ? all : []).find(function (order) { return String(order.number) === String(num); });
        var alreadyMine = !!(target && target.sellerApprovals && target.sellerApprovals[sellerEmail()]);
        if (alreadyMine) return;
        if (target && Array.isArray(target.items)) {
          var cat = catalog();
          var missing = [];
          myOrderItems(target).forEach(function (it) {
            var pid = Number(it.productId || it.id);
            var qty = Math.max(1, Number(it.qty) || 1);
            var found = cat.find(function (p) { return Number(p.id) === pid; });
            var have = found ? Number(found.stock || 0) : 0;
            if (have < qty) {
              var prod = PRODUCTS.find(function (p) { return Number(p.id) === pid; });
              missing.push((prod ? prod.name : ("Product #" + pid)) + " (need " + qty + ", in stock " + have + ")");
            }
          });
          if (missing.length) {
            toast("Buy stock before approving: " + missing.slice(0,2).join("; ") + (missing.length > 2 ? "..." : ""));
            if (confirm("Some ordered items are not in stock. Buy products now before approving?\n\n" + missing.join("\n"))) {
              location.hash = "#source";
            }
            return;
          }
        }
        all = Array.isArray(all) ? all.map(function (order) {
          if (String(order.number) !== String(num)) return order;
          var now = new Date().toISOString();
          var approvals = Object.assign({}, order.sellerApprovals || {});
          approvals[sellerEmail()] = now;
          var next = Object.assign({}, order, { status: "processing", updatedAt: now, sellerApprovedAt: order.sellerApprovedAt || now, sellerApprovals: approvals });
          next.timeline = Array.isArray(order.timeline) ? order.timeline.slice() : [];
          next.timeline.push({ status: "processing", message: "Seller approved the order.", date: now });
          return next;
        }) : all;
        write("dollarama-preview-all-orders", all);
        // deduct stock for approved items
        if (target && Array.isArray(target.items)) {
          var cat2 = catalog();
          var changed2 = false;
          var stockNow2 = new Date().toISOString();
          myOrderItems(target).forEach(function (it) {
            var pid = Number(it.productId || it.id);
            var qty = Math.max(1, Number(it.qty) || 1);
            var found = cat2.find(function (p) { return Number(p.id) === pid; });
            if (found) { found.stock = Math.max(0, Number(found.stock || 0) - qty); found.updatedAt = stockNow2; changed2 = true; }
          });
          if (changed2) saveCatalog(cat2);
        }
        toast("Order approved.");
        renderPanel("orders");
      });
    });
    $$("[data-order-reject]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var num = btn.getAttribute("data-order-reject");
        if (!confirm("Reject this order?")) return;
        var all = read("dollarama-preview-all-orders", []);
        var target = (Array.isArray(all) ? all : []).find(function (order) { return String(order.number) === String(num); });
        all = Array.isArray(all) ? all.map(function (order) {
          if (String(order.number) !== String(num)) return order;
          var now = new Date().toISOString();
          var next = Object.assign({}, order, { status: "cancelled", updatedAt: now, sellerRejectedAt: now });
          next.timeline = Array.isArray(order.timeline) ? order.timeline.slice() : [];
          next.timeline.push({ status: "cancelled", message: "Seller rejected the order.", date: now });
          return next;
        }) : all;
        write("dollarama-preview-all-orders", all);
        // Only restore stock if this seller had previously approved the order
        // (stock is deducted on seller approval, not when admin sends the order).
        var wasApprovedByMe = !!(target && target.sellerApprovals && target.sellerApprovals[sellerEmail()]);
        if (wasApprovedByMe && target && Array.isArray(target.items)) {
          var catalogList = catalog();
          var changed = false;
          var stockNow = new Date().toISOString();
          myOrderItems(target).forEach(function (it) {
            var pid = Number(it.productId || it.id);
            var qty = Math.max(0, Number(it.qty) || 0);
            var found = catalogList.find(function (p) { return Number(p.id) === pid; });
            if (found && qty > 0) { found.stock = Math.max(0, Number(found.stock || 0)) + qty; found.updatedAt = stockNow; changed = true; }
          });
          if (changed) saveCatalog(catalogList);
        }
        toast("Order rejected.");
        renderPanel("orders");
      });
    });

    $$("[data-analytics-range]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        analyticsRange = Number(btn.getAttribute("data-analytics-range")) === 30 ? 30 : 7;
        renderPanel("analytics");
      });
    });

    var invCat = document.getElementById("seller-inv-cat");
    if (invCat) invCat.addEventListener("change", function () { window.__sellerInvCat = invCat.value || "all"; renderPanel("source"); });

    var invSearch = document.getElementById("seller-inv-search");
    if (invSearch) invSearch.addEventListener("input", function () {
      sellerInvQuery = invSearch.value || "";
      var caret = null;
      try { caret = invSearch.selectionStart; } catch (e) {}
      renderPanel("source");
      var again = document.getElementById("seller-inv-search");
      if (again) {
        again.focus();
        try { if (caret !== null) again.setSelectionRange(caret, caret); } catch (e) {}
      }
    });

    var invResetFilters = document.getElementById("seller-inv-reset-filters");
    if (invResetFilters) invResetFilters.addEventListener("click", function () {
      sellerInvQuery = "";
      window.__sellerInvCat = "all";
      renderPanel("source");
    });

    var mystoreCat = document.getElementById("mystore-category");
    if (mystoreCat) mystoreCat.addEventListener("change", function () {
      myStoreCategory = mystoreCat.value || "all";
      renderPanel("mystore");
      var againCat = document.getElementById("mystore-category");
      if (againCat) againCat.focus();
    });

    invBindLongPress();
    $$("[data-inv-check]").forEach(function (cb) {
      cb.addEventListener("change", function () {
        invToggleSelect(Number(cb.getAttribute("data-inv-check")));
        invSyncSelectionUi();
      });
    });
    var invSelectAll = document.getElementById("seller-inv-select-all");
    if (invSelectAll) invSelectAll.addEventListener("click", function () {
      var list = invSelectedList().slice();
      var rows = $$(".inv-row");
      var rowIds = rows.map(function (row) { return Number(row.getAttribute("data-inv-pid")); });
      var allOn = rowIds.length > 0 && rowIds.every(function (id) { return list.indexOf(id) !== -1; });
      if (allOn) {
        window.__sellerInvSelected = list.filter(function (id) { return rowIds.indexOf(id) === -1; });
      } else {
        rowIds.forEach(function (id) { if (list.indexOf(id) === -1) list.push(id); });
        window.__sellerInvSelected = list;
      }
      invSyncSelectionUi();
    });
    var invClear = document.getElementById("seller-inv-clear");
    if (invClear) invClear.addEventListener("click", function () {
      window.__sellerInvSelected = [];
      invSyncSelectionUi();
    });
    var invAddSelected = document.getElementById("seller-inv-add-selected");
    if (invAddSelected) invAddSelected.addEventListener("click", function () {
      var ids = invSelectedList().slice();
      if (!ids.length) return toast("Select products first. Tap and hold a product (or use Select all).");
      var res = invAddToStore(ids);
      window.__sellerInvSelected = [];
      if (res.added) {
        toast(res.added + " product" + (res.added === 1 ? "" : "s") + " added to your store." + (res.skipped ? " " + res.skipped + " were already in your store." : ""));
        location.hash = "#mystore";
        return;
      }
      toast("All selected products are already in your store.");
      renderPanel("source");
      invBindLongPress();
    });

    $$("[data-need-funds]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        toast("Not enough wallet balance. Add funds first.");
        location.hash = "#earnings";
      });
    });

    $$("[data-add-store]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var pid = Number(btn.getAttribute("data-add-store"));
        var product = PRODUCTS.find(function (p) { return Number(p.id) === pid; });
        if (!product) return toast("Product not found.");
        var list = catalog();
        var existing = list.find(function (p) { return Number(p.id) === pid; });
        if (existing) { toast(product.name + " is already in your store."); return; }
        list.push({
          id: product.id,
          name: product.name,
          price: product.price,
          stock: 0,
          category: product.category,
          image: (product.images && product.images[0]) || "",
          description: product.description || "",
          sellerEmail: sellerEmail(),
          active: true,
          updatedAt: new Date().toISOString()
        });
        clearCatalogTombstones([product.id]);
        saveCatalog(list);
        toast(product.name + " added to your store. Buy stock when you receive an order.");
        // Single add: stay on Buy products so seller can keep adding one by one.
        renderPanel("source");
        invBindLongPress();
      });
    });

    $$("[data-buy-stock]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var pid = Number(btn.getAttribute("data-buy-stock"));
        var product = PRODUCTS.find(function (p) { return Number(p.id) === pid; });
        if (!product) return toast("Product not found.");
        var cost = resaleCost(product.price);
        var avail = earnings().available;
        if (cost > avail) return toast("Not enough available balance. Deposit funds first.");
        var list = catalog();
        var existing = list.find(function (p) { return Number(p.id) === pid; });
        var stockAt = new Date().toISOString();
        if (existing) {
          existing.stock = Number(existing.stock || 0) + 1;
          existing.price = Number(existing.price || product.price);
          existing.sellerEmail = existing.sellerEmail || sellerEmail();
          existing.updatedAt = stockAt;
        } else {
          list.push({
            id: product.id,
            name: product.name,
            price: product.price,
            stock: 1,
            category: product.category,
            image: (product.images && product.images[0]) || "",
            description: product.description || "",
            sellerEmail: sellerEmail(),
            active: true,
            updatedAt: stockAt
          });
        }
        clearCatalogTombstones([product.id]);
        saveCatalog(list);
        var spends = spending();
        spends.unshift({ id: Date.now(), productId: pid, name: product.name, qty: 1, cost: cost, date: new Date().toISOString() });
        write(SPEND_KEY, spends);
        toast("Purchased 1 unit of " + product.name + " for " + money(cost) + ".");
        renderPanel("source");
      });
    });

    if (id === "messages") {
      $$("[data-seller-thread]").forEach(function (node) {
        function openThread() {
          activeSellerThread = node.getAttribute("data-seller-thread") || activeSellerThread;
          sellerChatMobile = true;
          renderPanel("messages");
        }
        node.addEventListener("click", openThread);
        node.addEventListener("keydown", function (event) {
          if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openThread(); }
        });
      });
      var backBtn = $("#seller-msg-back");
      if (backBtn) backBtn.addEventListener("click", function () { sellerChatMobile = false; renderPanel("messages"); });

      var msgForm = $("#seller-message-form");
      var msgInput = $("#seller-message-input");
      var msgAttach = $("#seller-message-attachment");
      var msgAttachName = $("#seller-message-attachment-name");
      if (msgAttach && msgAttachName) msgAttach.addEventListener("change", function(){
        var f = msgAttach.files && msgAttach.files[0];
        if (f) { msgAttachName.textContent = "Attachment: " + f.name; msgAttachName.style.display = "block"; }
        else { msgAttachName.textContent = ""; msgAttachName.style.display = "none"; }
      });
      if (msgInput) msgInput.addEventListener("keydown", function(event){
        if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); if (msgForm) msgForm.dispatchEvent(new Event("submit", {cancelable:true,bubbles:true})); }
      });
      if (msgForm) msgForm.addEventListener("submit", function(event){
        event.preventDefault();
        var body = String((msgInput && msgInput.value) || "").trim();
        var file = msgAttach && msgAttach.files && msgAttach.files[0];
        if (!body && !file) return;
        var thread = sellerThreads().find(function (entry) { return entry.thread === activeSellerThread; }) || sellerThreads()[0];
        if (!thread) return;
        var sendMsg = function(imageData){
          var list = read(MESSAGE_KEY, []);
          var store = storeProfile();
          list.push({
            id: sellerMessageId(),
            thread: thread.thread,
            sellerSlug: (store && store.slug) || "",
            seller: (store && store.name) || "Seller",
            customerName: thread.name || "Customer",
            customerEmail: thread.email || "",
            me: true,
            from: "You",
            role: "seller",
            body: body,
            image: imageData || "",
            date: new Date().toISOString(),
            readBySeller: true
          });
          write(MESSAGE_KEY, list);
          if (msgInput) msgInput.value = "";
          if (msgAttach) msgAttach.value = "";
          if (msgAttachName) { msgAttachName.textContent = ""; msgAttachName.style.display = "none"; }
          sellerChatMobile = true;
          renderPanel("messages");
        };
        if (file && /^image\//.test(file.type)) {
          var r = new FileReader();
          r.onload = function(){ sendMsg(String(r.result||"")); };
          r.onerror = function(){ sendMsg(""); };
          r.readAsDataURL(file);
        } else { sendMsg(""); }
      });
      var msgLog = $("#seller-message-log");
      if (msgLog) msgLog.scrollTop = msgLog.scrollHeight;
    }
    } catch (err) { console.error("Seller panel wire error:", err); }
    updateSellerMessageBadges();
  }

  function pullSellerOrders() {
    if (!(window.DRM_BACKEND && window.DRM_BACKEND.pullKeys)) return Promise.resolve();
    return window.DRM_BACKEND.pullKeys(["dollarama-preview-all-orders", "dollarama-preview-order-status-global", "dollarama-preview-notifications@@" + sellerEmail()]).then(function (res) {
      if (res && res.changed && res.changed.length) {
        var next = (location.hash || "#overview").slice(1);
        if (!TITLES[next]) next = "overview";
        if (next === "orders" || next === "overview") renderPanel(next);
      }
    }).catch(function () {});
  }

  function renderSellerDashboard() {
    var mount = $("#seller-content");
    if (!mount) return;
    var role = D.currentRole();
    if (role !== "seller" && role !== "admin") {
      mount.innerHTML = '<div class="empty-state" style="margin-top:1rem"><div class="big" aria-hidden="true">🏪</div>' +
        "<h2>Seller dashboard</h2>" +
        "<p>This area is for approved sellers. Apply to open your store, then come back to buy products, list products and manage funds.</p>" +
        '<div style="display:flex;gap:.5rem;justify-content:center;flex-wrap:wrap;margin-top:.8rem">' +
          (D.currentUser()
            ? '<a class="btn btn-dark btn-sm" href="seller-apply.html">Become a seller</a>'
            : '<a class="btn btn-dark btn-sm" href="register.html">Create account</a><a class="btn btn-outline btn-sm" href="login.html">Sign in</a>') +
          '<a class="btn btn-outline btn-sm" href="shop.html">Keep shopping</a></div></div>';
      // If an approval arrives while this page is open, pull role/application
      // immediately and open the dashboard without making the seller reload.
      var gatePoll = null;
      var gateClosed = false;
      function cleanupGate() {
        gateClosed = true;
        if (gatePoll) { clearInterval(gatePoll); gatePoll = null; }
        window.removeEventListener("drm:sync", gateRefresh);
        window.removeEventListener("drm:sync-ready", gateRefresh);
        window.removeEventListener("storage", gateRefresh);
        window.removeEventListener("focus", pullApprovalNow);
        document.removeEventListener("visibilitychange", onGateVis);
      }
      function gateRefresh() {
        if (gateClosed) return;
        var nextRole = D.currentRole();
        if (nextRole !== "seller" && nextRole !== "admin") return;
        cleanupGate();
        renderSellerDashboard();
      }
      function pullApprovalNow() {
        if (gateClosed || !window.DRM_BACKEND || !window.DRM_BACKEND.pullKeys) return;
        var keys = ["dollarama-preview-role-overrides", "dollarama-preview-registered-users"];
        var email = sellerEmail();
        if (email) keys.push("dollarama-preview-seller-application@@" + email);
        window.DRM_BACKEND.pullKeys(keys).then(gateRefresh).catch(function () {});
      }
      function onGateVis() {
        if (!document.hidden) pullApprovalNow();
      }
      window.addEventListener("drm:sync", gateRefresh);
      window.addEventListener("drm:sync-ready", gateRefresh);
      window.addEventListener("storage", gateRefresh);
      window.addEventListener("focus", pullApprovalNow);
      document.addEventListener("visibilitychange", onGateVis);
      if (sellerEmail()) {
        pullApprovalNow();
        gatePoll = setInterval(function () {
          if (!document.hidden) pullApprovalNow();
        }, 4000);
      }
      return;
    }
    var id = (location.hash || "#overview").slice(1);
    if (!TITLES[id]) id = "overview";
    var store = storeProfile();
    var headerRate = fees();
    mount.innerHTML =
      '<div class="dash-layout">' + sidebar(id) +
        '<div class="dash-main"><div class="dash-head"><div><p class="eyebrow">Seller dashboard</p><h1 class="display">' + esc(TITLES[id]) + '</h1><p>' + esc(store.name) + " · seller commission " + headerRate.seller + "% · company commission " + headerRate.admin + "% · payouts after delivery</p></div>" +
          '<div class="pill-row"><a class="btn btn-primary btn-sm" href="#earnings" data-seller-deposit>' + icon("wallet", 13) + ' Deposit</a><a class="btn btn-outline btn-sm" href="#withdraw">' + icon("wallet", 13) + ' Withdraw</a><a class="btn btn-dark btn-sm" href="#source">' + icon("box", 13) + " Buy products</a></div></div>" +
        '<div id="seller-panel"></div></div></div>';
    renderPanel(id);
    if (D.initDashMenus) D.initDashMenus();
    updateSellerMessageBadges();
    pullSellerOrders();
    var liveSellerRefresh = function () {
      var active = document.activeElement;
      var mount = $("#seller-panel");
      var restoreFocusId = "", restoreValue = null, restoreSelStart = null, restoreSelEnd = null;
      if (mount && active && mount.contains(active)) {
        var tag = (active.tagName || "").toLowerCase();
        if (tag === "input" || tag === "textarea" || tag === "select" || tag === "button" || tag === "label") {
          var isChatReply = active.id === "seller-message-input";
          var val = String(active.value === undefined ? "" : active.value);
          if (!(isChatReply || val === "")) return;
          if (active.id) {
            restoreFocusId = active.id;
            restoreValue = val;
            try { restoreSelStart = active.selectionStart; restoreSelEnd = active.selectionEnd; } catch (e) {}
          } else {
            return;
          }
        }
      }
      // don't interrupt a loan form that has user input/files
      var loanForm = document.getElementById("seller-loan-form");
      if (loanForm) {
        var amt = document.getElementById("loan-amount");
        var proof = document.getElementById("loan-proof");
        var agree = document.getElementById("loan-agree");
        var hasAmount = amt && String(amt.value || "").trim() !== "";
        var hasProof = proof && proof.files && proof.files.length > 0;
        var isAgreed = agree && agree.checked;
        if (hasAmount || hasProof || isAgreed) return;
      }
      var next = (location.hash || "#overview").slice(1);
      if (!TITLES[next]) next = "overview";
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
    var sellerRefreshTimer = null;
    var queueSellerRefresh = function () {
      if (sellerRefreshTimer) return;
      sellerRefreshTimer = setTimeout(function () { sellerRefreshTimer = null; liveSellerRefresh(); }, 30);
    };
    window.addEventListener("storage", function (event) {
      if (!event || !event.key) return;
      if (String(event.key).indexOf("dollarama-preview-") !== 0) return;
      queueSellerRefresh();
    });
    // Instant refresh when the backend pulls new data (loans, deposits, payouts…).
    window.addEventListener("drm:sync", function () { queueSellerRefresh(); });
    window.addEventListener("drm:sync-ready", function () { liveSellerRefresh(); });
    // Slow safety net only; realtime events above drive the live updates.
    setInterval(function () {
      if (document.hidden) return;
      liveSellerRefresh();
    }, 15000);
    window.addEventListener("hashchange", function () {
      var next = (location.hash || "#overview").slice(1);
      if (!TITLES[next]) next = "overview";
      var heading = $(".dash-head h1");
      if (heading) heading.textContent = TITLES[next];
      renderPanel(next);
      if (next === "orders" || next === "overview") pullSellerOrders();
      var main = $(".dash-main");
      if (main) main.scrollIntoView({ block: "start" });
    });
  }

  function init() {
    if (document.body.dataset.page === "seller-dashboard") renderSellerDashboard();
    D.reveal();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
