/* DOLLARAMA static preview: seller dashboard. */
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
    var net = Math.max(0, Math.round((100 - total) * 100) / 100);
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
    var scoped = read("dollarama-preview-orders", []);
    var global = read("dollarama-preview-all-orders", []);
    var seen = {};
    return scoped.concat(global).filter(function (order) {
      if (seen[order.number]) return false;
      seen[order.number] = true;
      return true;
    });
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

  function catalog() {
    var stored = read(CATALOG_KEY, null);
    if (stored) return stored;
    return D.isNewAccount() ? [] : PRODUCTS.filter(function (product) { return product.storeSlug === "novatech-electronics"; });
  }
  function saveCatalog(list) { write(CATALOG_KEY, list); }
  function catalogIds() { return catalog().map(function (product) { return product.id; }); }
  function isAssignedToMe(order) {
    var email = sellerEmail();
    return !!email && String(order.sellerEmail || "").toLowerCase() === email;
  }
  function sellerOrders() {
    var ids = catalogIds();
    return allOrders().filter(function (order) {
      if (isAssignedToMe(order)) return true;
      return (order.items || []).some(function (item) { return ids.indexOf(item.productId) !== -1; });
    });
  }
  function sellerOrderTotal(order) {
    var ids = catalogIds();
    var assigned = isAssignedToMe(order);
    return (order.items || []).reduce(function (sum, item) {
      if (!assigned && ids.indexOf(item.productId) === -1) return sum;
      var product = productById(item.productId);
      var itemPrice = Number(item.price);
      var price = item.price !== undefined && item.price !== null && isFinite(itemPrice) ? itemPrice : (product ? product.price : 0);
      return sum + price * item.qty;
    }, 0);
  }
  function sellerUnits(order) {
    var ids = catalogIds();
    var assigned = isAssignedToMe(order);
    return (order.items || []).reduce(function (sum, item) {
      return (assigned || ids.indexOf(item.productId) !== -1) ? sum + item.qty : sum;
    }, 0);
  }
  function payouts() {
    var stored = read(PAYOUT_KEY, null);
    var list = stored || (D.isNewAccount() ? [] : [
      { id: 1, amount: 118000, status: "requested", method: "bank_transfer", date: "2026-12-10", note: "" },
      { id: 2, amount: 240000, status: "paid", method: "bank_transfer", date: "2026-10-02", note: "Payout #A-2041" }
    ]);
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
    if (D.isNewAccount()) {
      var user = D.currentUser();
      return {
        name: user ? user.name : "Your store", tagline: "", description: "",
        supportEmail: user ? user.email : "", payoutEmail: user ? user.email : ""
      };
    }
    return {
      name: "NovaTech Electronics", tagline: "Tested tech, honest prices.",
      description: "Independent electronics store offering tested gadgets, audio and accessories with real support.",
      supportEmail: "support@novatech.example", payoutEmail: "payouts@novatech.example"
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
        return sum + (order.items || []).filter(function (item) { return item.productId === productId; })
          .reduce(function (inner, item) { return inner + item.qty; }, 0);
      }, 0);
  }
  function earnings() {
    var paid = paidSellerOrders();
    var delivered = paid.filter(function (order) { return orderStatus(order) === "delivered"; });
    var gross = paid.reduce(function (sum, order) { return sum + sellerOrderTotal(order); }, 0);
    var deliveredGross = delivered.reduce(function (sum, order) { return sum + sellerOrderTotal(order); }, 0);
    var rate = fees();
    var net = Math.round(gross * rate.netRate);
    var deliveredNet = Math.round(deliveredGross * rate.netRate);
    var deposits = cryptoDeposits()
      .reduce(function (sum, deposit) { return sum + Number(deposit.amount || 0); }, 0);
    var pending = Math.round((gross - deliveredGross) * rate.netRate);
    var reserved = payouts().filter(function (payout) { return ["requested", "processing", "paid"].indexOf(payout.status) !== -1; })
      .reduce(function (sum, payout) { return sum + payout.amount; }, 0);
    var spent = spending().reduce(function (sum, item) { return sum + Number(item.cost || 0); }, 0);
    var adjustments = balanceAdjustments().reduce(function (sum, item) { return sum + Number(item.amount || 0); }, 0);
    var withdrawn = payouts().filter(function (payout) { return payout.status === "paid"; })
      .reduce(function (sum, payout) { return sum + payout.amount; }, 0);
    return {
      gross: gross, net: net, deliveredNet: deliveredNet, deposits: deposits, pending: pending,
      reserved: reserved, spent: spent, adjustments: adjustments,
      available: Math.max(0, deliveredNet + deposits + adjustments - reserved - spent),
      delivered: delivered.length, orderCount: paid.length, unitsSold: unitsSold(paid),
      ordersPlaced: sellerOrders().length, deliveredUnits: unitsSold(delivered),
      invested: spent, withdrawn: withdrawn
    };
  }
  function sellerArt(product) {
    if (product.id < 9000) return '<img src="' + D.productImage(product, 1) + '" alt="" width="600" height="600" loading="lazy">';
    return '<span class="seller-avatar" style="--hue:' + (product.hue || 45) + '">' + (product.emoji || "📦") + "</span>";
  }
  function badge(text, tone) { return '<span class="badge ' + (tone || "badge-yellow") + '">' + esc(text) + "</span>"; }
  function notice(text, tone) { return '<div class="notice ' + (tone || "") + '">' + icon(tone === "warn" ? "alert" : "info", 14) + "<span>" + text + "</span></div>"; }

  var GROUPS = [
    { title: "Overview", items: [["overview", "Dashboard overview", "home"], ["analytics", "Sales analytics", "chart"]] },
    { title: "Selling", items: [["orders", "Orders", "package"], ["products", "Products", "box"], ["source", "Buy inventory", "tag"], ["inventory", "Inventory", "layers"], ["earnings", "Funds & deposits", "wallet"], ["withdraw", "Withdraw funds", "wallet"], ["loans", "Loans", "wallet"]] },
    { title: "Store", items: [["settings", "Store settings", "settings"]] }
  ];
  var TITLES = {};
  GROUPS.forEach(function (group) { group.items.forEach(function (item) { TITLES[item[0]] = item[1]; }); });

  function sidebar(active) {
    var store = storeProfile();
    return '<aside class="dash-side" aria-label="Seller">' +
      '<div class="dash-side-user"><span class="avatar" style="background:var(--yellow)">' + esc(store.name.slice(0, 2).toUpperCase()) + '</span><div><p>' + esc(store.name) + '</p><span>Active seller · ' + fees().seller + "% seller commission · " + fees().admin + "% company commission</span></div></div>" +
      GROUPS.map(function (group) {
        return '<div class="dash-side-group"><p>' + group.title + "</p>" + group.items.map(function (item) {
          return '<a href="#' + item[0] + '" data-seller-panel="' + item[0] + '"' + (item[0] === active ? ' aria-current="page"' : "") + ">" + icon(item[2], 14) + " " + item[1] + "</a>";
        }).join("") + "</div>";
      }).join("") +
      '</aside>';
  }

  function ordersTable(orders) {
    if (!orders.length) return '<div class="empty-mini">No orders have been sent to you yet.</div>';
    return '<div class="table-wrap"><table class="data-table"><thead><tr><th>Order</th><th>Date</th><th>Items</th><th>Your total</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
      orders.map(function (order) {
        var status = orderStatus(order);
        return "<tr><td><span class=\"cell-main\">" + esc(order.number) + '</span><span class="cell-sub">' + esc(order.customer ? order.customer.name : "Customer") + "</span></td>" +
          "<td>" + formatDate(order.date) + "</td>" +
          "<td>" + sellerUnits(order) + "</td>" +
          "<td>" + money(sellerOrderTotal(order)) + "</td><td>" + badge(status.replace(/_/g, " "), status === "delivered" ? "badge-green" : "badge-yellow") + "</td>" +
          '<td><div class="table-actions"><a class="btn btn-ghost btn-sm" href="track.html?order=' + encodeURIComponent(order.number) + '">View</a></div></td></tr>';
      }).join("") + "</tbody></table></div>";
  }

  function payoutMethodLabel(payout) {
    if (payout.method === "crypto") return "Crypto" + (payout.network ? " · " + payout.network : "");
    return String(payout.method || "").replace(/_/g, " ");
  }
  function payoutFormHtml(earn) {
    var networks = cryptoNetworks();
    var disabled = earn.available < 1000;
    var amountValue = (Math.min(earn.available, 5000) / 100).toFixed(2);
    var cryptoOn = withdrawTab === "crypto";
    return '<form id="payout-form" class="form-grid">' +
      '<div class="full"><p class="label" id="payout-mode-label">Withdraw to</p><div class="chip-row" role="group" aria-labelledby="payout-mode-label">' +
        '<button type="button" class="chip" data-withdraw-tab="crypto" aria-pressed="' + (cryptoOn ? "true" : "false") + '">' + icon("wallet", 13) + ' Crypto</button>' +
        '<button type="button" class="chip" data-withdraw-tab="bank" aria-pressed="' + (cryptoOn ? "false" : "true") + '">' + icon("card", 13) + ' Bank / PayPal</button>' +
      "</div></div>" +
      '<div class="field"><label class="label" for="payout-amount">Amount (USD)</label><input class="input" id="payout-amount" inputmode="decimal" value="' + amountValue + '"></div>' +
      '<div class="field" data-withdraw-pane="bank"' + (cryptoOn ? " hidden" : "") + '><label class="label" for="payout-method">Method</label><select class="select" id="payout-method"><option value="bank_transfer">Bank transfer</option><option value="paypal">PayPal</option></select></div>' +
      '<div class="field" data-withdraw-pane="crypto"' + (cryptoOn ? "" : " hidden") + '><label class="label" for="payout-network">Crypto network</label>' +
        (networks.length
          ? '<select class="select" id="payout-network">' + networks.map(function (network) { return '<option value="' + esc(network.name) + '">' + esc(network.name) + "</option>"; }).join("") + "</select>"
          : '<select class="select" id="payout-network" disabled><option value="">No networks configured</option></select>') + "</div>" +
      '<div class="field full" data-withdraw-pane="crypto"' + (cryptoOn ? "" : " hidden") + '><label class="label" for="payout-address">Your wallet address</label><input class="input" id="payout-address" autocomplete="off" spellcheck="false" placeholder="Paste your wallet address"></div>' +
      '<div class="field full"><label class="label" for="payout-note">Note <span class="font-normal muted">(optional)</span></label><input class="input" id="payout-note" maxlength="200"></div>' +
      '<div class="full"><button class="btn btn-dark btn-sm" type="submit"' + (disabled ? " disabled" : "") + ">Request withdrawal</button>" +
      (disabled ? '<p class="small muted" style="margin-top:.3rem">You need $10 available to withdraw.</p>' : "") +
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

  function panel(id) {
    if (id === "overview") {
      var stats = earnings();
      var orders = sellerOrders();
      var low = catalog().filter(function (product) { return product.stock <= 10; });
      return '<div class="stat-grid">' +
        [["Revenue (sold items)", money(stats.deliveredNet), "chart"], ["Orders placed", stats.ordersPlaced, "package"], ["Units sold (delivered)", stats.deliveredUnits, "check-circle"], ["Products in store", catalog().length, "box"], ["Available earnings", money(stats.available), "wallet"], ["Invested in stock", money(stats.invested), "tag"]].map(function (stat) {
          return '<div class="stat-card"><span class="stat-icon">' + icon(stat[2], 15) + '</span><p class="stat-value">' + stat[1] + '</p><p class="stat-label">' + stat[0] + "</p></div>";
        }).join("") + "</div>" +
        '<div class="panel" style="margin-top:.7rem"><div class="panel-head"><h2>Recent orders</h2><a class="link-arrow" href="#orders">All orders ' + icon("arrow", 12) + "</a></div>" + ordersTable(orders.slice(0, 3)) + "</div>" +
        '<div class="grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:.7rem;margin-top:.7rem">' +
          '<div class="panel"><div class="panel-head"><h2>Low stock</h2><a class="link-arrow" href="#inventory">Inventory</a></div>' +
            (low.length ? low.slice(0, 5).map(function (product) { return '<p class="small" style="display:flex;justify-content:space-between;gap:.5rem;padding:.2rem 0"><span>' + esc(product.name) + '</span><span class="badge ' + (product.stock === 0 ? "badge-yellow" : "badge-yellow") + '">' + product.stock + " left</span></p>"; }).join("") : '<div class="empty-mini">Everything is well stocked.</div>') + "</div>" +
          '<div class="panel"><div class="panel-head"><h2>Quick actions</h2></div><div class="mini-grid" style="grid-template-columns:1fr">' +
            '<a class="mini-card mini-card-deposit" href="#earnings" data-seller-deposit><h3>' + icon("wallet", 14) + ' Deposit funds</h3><p>Add money to your wallet for stock and fees.</p></a>' +
            '<a class="mini-card" href="#source"><h3>' + icon("box", 14) + ' Buy inventory</h3><p>Stock your store with wallet funds.</p></a>' +
            '<a class="mini-card" href="#withdraw"><h3>' + icon("wallet", 14) + ' Withdraw funds</h3><p>' + money(stats.available) + " available to withdraw.</p></a>" +
            '<a class="mini-card" href="#settings"><h3>' + icon("settings", 14) + ' Polish your store</h3><p>Tagline, description and contacts.</p></a>' +
          "</div></div></div>" +
        notice("Product, order and payout changes are saved in this browser.", "");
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
        ordersTable(received) + "</div>" +
        notice("The company can send you orders for any item. Order status is updated by the company. When an order is marked delivered, your share after the seller commission and the company commission is credited to your available balance.", "");
    }

    if (id === "products") {
      var items = catalog();
      return '<div class="panel"><div class="panel-head"><h2>Your products</h2><a class="btn btn-dark btn-sm" href="#source">' + icon("box", 13) + " Buy inventory</a></div>" +
        notice("You can only list products you have bought into your store. Use Buy inventory to purchase stock with your wallet balance.", "") +
        '<form id="product-form" class="form-grid" style="margin-bottom:.7rem" hidden>' +
          '<input type="hidden" id="product-id">' +
          '<div class="field"><label class="label" for="product-name">Name</label><input class="input" id="product-name" required></div>' +
          '<div class="field"><label class="label" for="product-price">Price (USD)</label><input class="input" id="product-price" inputmode="decimal" required></div>' +
          '<div class="field"><label class="label" for="product-stock">Stock</label><input class="input" id="product-stock" inputmode="numeric" required></div>' +
          '<div class="field"><label class="label" for="product-category">Category</label><select class="select" id="product-category">' + D.CATEGORIES.map(function (category) { return "<option>" + esc(category.name) + "</option>"; }).join("") + "</select></div>" +
          '<div class="pill-row full" style="justify-content:flex-end"><button type="button" class="btn btn-ghost btn-sm" id="product-cancel">Cancel</button><button class="btn btn-dark btn-sm" type="submit">Save product</button></div>' +
        "</form>" +
        '<div class="table-wrap"><table class="data-table"><thead><tr><th>Product</th><th>Price</th><th>Stock</th><th>Sold</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
        items.map(function (product) {
          return "<tr><td><div style=\"display:flex;align-items:center;gap:.5rem\">" + sellerArt(product) + '<span class="cell-main">' + esc(product.name) + '<span class="cell-sub">' + esc(product.category || "General") + "</span></span></div></td>" +
            "<td>" + money(product.price) + "</td><td>" + product.stock + "</td><td>" + unitsSoldFor(product.id) + "</td><td>" + badge(product.stock > 0 ? "active" : "out of stock", product.stock > 0 ? "badge-green" : "badge-yellow") + "</td>" +
            '<td><div class="table-actions"><button type="button" class="btn btn-ghost btn-sm" data-edit-product="' + product.id + '">Edit</button><button type="button" class="btn btn-ghost btn-sm" data-remove-product="' + product.id + '">Remove</button></div></td></tr>';
        }).join("") + "</tbody></table></div></div>" +
        notice("Listings are checked by moderation in the full app. Keep titles, photos, stock and prices honest.", "");
    }

    if (id === "source") {
      var wallet = earnings().available;
      var sourceRate = fees();
      var resalePayPct = Math.round((100 - sourceRate.resaleDiscount) * 100) / 100;
      return '<div class="panel"><div class="panel-head"><div><h2>Buy inventory</h2><p>Wallet balance: ' + money(wallet) + "</p></div><a class=\"btn btn-outline btn-sm\" href=\"#earnings\">" + icon("wallet", 13) + " Add funds</a></div>" +
        notice("Only sellers get this price: every item listed in the store is " + sourceRate.resaleDiscount + "% off retail, so you pay " + resalePayPct + "% of the retail price to resell it from your own storefront. Purchases are paid from your wallet and appear in your product catalogue, ready to list.", "") +
        '<div class="table-wrap" style="margin-top:.6rem"><table class="data-table"><thead><tr><th>Product</th><th>Retail</th><th>Your cost (' + sourceRate.resaleDiscount + "% off)</th><th>Owned</th><th>Action</th></tr></thead><tbody>" +
        D.PRODUCTS.map(function (product) {
          var owned = catalog().find(function (item) { return item.id === product.id; });
          var cost = resaleCost(product.price);
          return '<tr><td><div style="display:flex;align-items:center;gap:.5rem"><img class="admin-thumb" src="' + D.productImage(product, 1) + '" alt="" width="600" height="600" loading="lazy"><span class="cell-main">' + esc(product.name) + '<span class="cell-sub">' + esc(product.store) + "</span></span></div></td>" +
            "<td>" + money(product.price) + "</td><td>" + money(cost) + "</td><td>" + (owned ? owned.stock : 0) + "</td>" +
            '<td><button type="button" class="btn btn-outline btn-sm" data-buy-stock="' + product.id + '"' + (wallet < cost ? " disabled" : "") + ">" + (wallet < cost ? "Need funds" : "Buy 1") + "</button></td></tr>";
        }).join("") + "</tbody></table></div></div>";
    }

    if (id === "inventory") {
      var sorted = catalog().slice().sort(function (a, b) { return a.stock - b.stock; });
      return '<div class="panel"><div class="panel-head"><h2>Stock control</h2><p>Restock in one click for the preview.</p></div>' +
        '<div class="table-wrap"><table class="data-table"><thead><tr><th>Product</th><th>Stock</th><th>Value</th><th>Action</th></tr></thead><tbody>' +
        sorted.map(function (product) {
          return "<tr><td><span class=\"cell-main\">" + esc(product.name) + "</span></td><td>" + badge(String(product.stock), product.stock === 0 ? "badge-yellow" : product.stock <= 10 ? "badge-yellow" : "badge-green") + "</td><td>" + money(product.stock * product.price) + "</td>" +
            '<td><button type="button" class="btn btn-outline btn-sm" data-restock="' + product.id + '">+10 stock</button></td></tr>';
        }).join("") + "</tbody></table></div></div>";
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
          ledger.push({ date: order.date, type: "Sale", text: order.number, amount: sellerNet(sellerOrderTotal(order)), status: "settled" });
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
        [["Available now", money(earn.available), "wallet"], ["Sales (net)", money(earn.net), "chart"], ["Crypto deposits", money(earn.deposits), "wallet"], ["Pending clearance", money(earn.pending), "clock"], ["Spent on stock", money(earn.spent), "box"], ["Company adjustments", money(earn.adjustments), "wallet"]].map(function (stat) {
          return '<div class="stat-card"><span class="stat-icon">' + icon(stat[2], 15) + '</span><p class="stat-value">' + stat[1] + '</p><p class="stat-label">' + stat[0] + "</p></div>";
        }).join("") + "</div>" +
        '<p class="small muted" style="margin-top:.4rem">' + money(earn.reserved) + " is reserved for requested or completed payouts. Commission is the seller commission (" + earnRate.seller + "%) and the company commission (" + earnRate.admin + "%); you receive the remainder of each delivered order.</p>" +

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
            '<div class="field full"><p class="label" id="crypto-proof-label">Proof of deposit</p>' +
              '<div class="upload-card" data-upload-card="crypto-proof">' +
                '<input class="upload-input sr-only" id="crypto-proof" type="file" accept="image/*" multiple aria-describedby="crypto-proof-hint">' +
                '<label class="upload-drop" for="crypto-proof">' +
                  '<span class="upload-thumb-wrap" aria-hidden="true"><img class="upload-thumb" alt=""></span>' +
                  '<span class="upload-glyph" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" width="34" height="34" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.2" fill="currentColor" stroke="none"/><path d="M21 16l-4.8-4.8a1 1 0 00-1.4 0L5 21"/></svg></span>' +
                  '<span class="upload-copy">' +
                    '<span class="upload-title">Payment proof <span class="upload-ready">' + icon("check", 10) + ' Ready</span></span>' +
                    '<span class="upload-hint small muted" id="crypto-proof-hint">Upload a screenshot or photo of your deposit. The company will review it before approval.</span>' +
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
      var wdRate = fees();
      var wdAwaiting = wdList.filter(function (payout) { return payout.status === "requested" || payout.status === "processing"; })
        .reduce(function (sum, payout) { return sum + payout.amount; }, 0);
      return '<div class="stat-grid">' +
        [["Available to withdraw", money(wd.available), "wallet"], ["Invested in stock", money(wd.invested), "tag"], ["Pending clearance", money(wd.pending), "clock"], ["Awaiting company", money(wdAwaiting), "refresh"], ["Withdrawn", money(wd.withdrawn), "check-circle"]].map(function (stat) {
          return '<div class="stat-card"><span class="stat-icon">' + icon(stat[2], 15) + '</span><p class="stat-value">' + stat[1] + '</p><p class="stat-label">' + stat[0] + "</p></div>";
        }).join("") + "</div>" +
        '<p class="small muted" style="margin-top:.35rem">Only delivered sales become available to withdraw, credited after the seller commission and the company commission are deducted. Invested is the total you have spent buying inventory.</p>' +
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
          '<div class="field full"><p class="label" id="loan-proof-label">Proof of income (picture)</p>' +
            '<div class="upload-card" data-upload-card="loan-proof">' +
              '<input class="upload-input sr-only" id="loan-proof" type="file" accept="image/*" multiple aria-describedby="loan-proof-hint">' +
              '<label class="upload-drop" for="loan-proof">' +
                '<span class="upload-thumb-wrap" aria-hidden="true"><img class="upload-thumb" alt=""></span>' +
                '<span class="upload-glyph" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" width="34" height="34" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.2" fill="currentColor" stroke="none"/><path d="M21 16l-4.8-4.8a1 1 0 00-1.4 0L5 21"/></svg></span>' +
                '<span class="upload-copy">' +
                  '<span class="upload-title">Proof of income <span class="upload-ready">' + icon("check", 10) + ' Ready</span></span>' +
                  '<span class="upload-hint small muted" id="loan-proof-hint">Upload a screenshot or photo of your income proof. The company will review it.</span>' +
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
              var approved = loan.approvedAmount ? money(Math.round(Number(loan.approvedAmount||0)*100)) : "—";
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
              return '<tr><td>' + formatDate(loan.date) + '</td><td>' + money(Math.round(Number(loan.amount||0)*100)) + '</td><td>' + approved + '</td><td>' + ((loan.interestRate !== "" && loan.interestRate != null) ? esc(String(loan.interestRate)) + '%' : '—') + '</td><td>' + esc(loan.term || "—") + '</td><td>' + badge(loan.status || "pending", loanBadgeTone(loan.status)) + '</td><td>' + details + '</td></tr>';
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


    if (id === "messages") {
      var thread = read(MESSAGE_KEY, []);
      var seeded = (window.MESSAGES || []).filter(function (message) { return message.storeSlug === "novatech-electronics"; });
      function linkifyEscaped(escaped) {
        return String(escaped || "").replace(/(https?:\/\/[^\s<]+)/g, function (url) {
          return '<a href="' + url + '" target="_blank" rel="noopener" style="text-decoration:underline;word-break:break-all">' + url + '</a>';
        });
      }
      function renderMsgAttachment(message) {
        var src = message.attachment || message.image || "";
        if (!src) return "";
        var name = esc(message.attachmentName || "Attachment");
        return '<div style="margin-top:.35rem"><a href="' + esc(src) + '" data-open-image="' + esc(src) + '" title="Open attachment"><img src="' + esc(src) + '" alt="' + name + '" style="max-width:180px;max-height:140px;border-radius:.55rem;border:1px solid #e5ddd0;display:block;object-fit:cover"></a><span class="small muted" style="display:block;margin-top:.15rem">' + name + '</span></div>';
      }
      return '<div class="panel"><div class="panel-head"><h2>Customer messages</h2><p>Preview thread with Jordan Blake.</p></div>' +
        '<div class="chat-window" style="min-height:20rem"><div class="chat-head" style="border-radius:.8rem .8rem 0 0"><span class="avatar" style="background:var(--yellow);display:grid;place-items:center;width:1.8rem;height:1.8rem;border-radius:999px;font-weight:800;font-size:.65rem">JB</span><div><strong>Jordan Blake</strong><span>customer@dollarama.com</span></div></div>' +
        '<div class="chat-log" style="min-height:18rem">' + seeded.concat(thread).map(function (message) {
          return '<div class="chat-msg ' + (message.role === "seller" ? "me" : "") + '">' + linkifyEscaped(esc(message.body || "")) + renderMsgAttachment(message) + "</div>";
        }).join("") + "</div>" +
        '<form class="chat-form" id="seller-message-form" style="flex-wrap:wrap;align-items:flex-end">' +
          '<label class="sr-only" for="seller-message-input">Reply</label>' +
          '<textarea id="seller-message-input" class="input" rows="2" placeholder="Reply to the customer… (Shift+Enter for a new line)" style="resize:vertical;min-height:2.6rem;max-height:8rem;flex:1 1 12rem"></textarea>' +
          '<div style="display:flex;gap:.35rem;align-items:center">' +
            '<label class="btn btn-outline btn-sm" for="seller-message-attachment" style="cursor:pointer;margin:0;padding:.45rem .6rem;line-height:1" title="Attach image" aria-label="Attach image"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21.44 11.05l-8.49 8.49a5 5 0 01-7.07-7.07l8.49-8.49a3.5 3.5 0 014.95 4.95l-8.49 8.49a2 2 0 01-2.83-2.83l7.78-7.78"/></svg></label>' +
            '<input id="seller-message-attachment" type="file" accept="image/*" class="sr-only">' +
            '<button class="btn btn-dark btn-sm" type="submit">Send</button>' +
          '</div>' +
          '<div id="seller-message-attachment-name" class="small muted" style="width:100%;display:none"></div>' +
        '</form></div></div>' +
        notice("Never ask customers for payment details or passwords.", "");
    }

    if (id === "returns") {
      var returns = read(RETURN_KEY, [
        { id: 1, order: "DRM-2026-1005", product: "CloudSoft Queen Duvet", reason: "Wrong size", status: "requested", date: "2026-10-28" }
      ]);
      return '<div class="panel"><div class="panel-head"><h2>Return requests</h2><p>Review and respond within 2 business days.</p></div>' +
        (returns.length ? '<div class="table-wrap"><table class="data-table"><thead><tr><th>Order</th><th>Product</th><th>Reason</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
          returns.map(function (item) {
            return "<tr><td>" + esc(item.order) + '</td><td><span class="cell-main">' + esc(item.product) + '</span><span class="cell-sub">' + formatDate(item.date) + "</span></td><td>" + esc(item.reason) + "</td><td>" + badge(item.status) + "</td>" +
              '<td><div class="table-actions">' + (item.status === "requested" ? '<button type="button" class="btn btn-outline btn-sm" data-return="' + item.id + '" data-return-action="approved">Approve</button><button type="button" class="btn btn-ghost btn-sm" data-return="' + item.id + '" data-return-action="rejected">Decline</button>' : "") + "</div></td></tr>";
          }).join("") + "</tbody></table></div>" : '<div class="empty-mini">No return requests.</div>') + "</div>";
    }

    if (id === "storefront") {
      var storefrontProfile = storeProfile();
      var storeItems = catalog();
      return '<div class="panel"><div class="panel-head"><div><h2>' + esc(storefrontProfile.name) + '</h2><p>' + esc(storefrontProfile.tagline || "Your independent store") + '</p></div><a class="btn btn-outline btn-sm" href="sellers.html">Seller directory</a></div>' +
        (storeItems.length
          ? '<div class="product-grid" style="margin-top:.6rem">' + storeItems.map(D.productCard).join("") + "</div>"
          : '<div class="empty-mini">No products in your store yet. <a class="link-inline" href="#source">Buy inventory</a> to add some.</div>') +
        '<p class="small muted" style="margin-top:.6rem">These are the products you own and can list. The public shop pages show the shared catalogue in this static preview.</p></div>';
    }

    if (id === "settings") {
      var store = storeProfile();
      return '<div class="panel"><div class="panel-head"><h2>Store settings</h2><a class="btn btn-outline btn-sm" href="shop.html?q=' + encodeURIComponent(store.name) + '">View storefront</a></div>' +
        '<form id="store-form" class="form-grid">' +
          '<div class="field"><label class="label" for="store-name">Store name</label><input class="input" id="store-name" value="' + esc(store.name) + '" maxlength="90"></div>' +
          '<div class="field"><label class="label" for="store-tagline">Tagline</label><input class="input" id="store-tagline" value="' + esc(store.tagline) + '" maxlength="140"></div>' +
          '<div class="field full"><label class="label" for="store-description">About your store</label><textarea class="textarea" id="store-description" rows="4" maxlength="2000">' + esc(store.description) + "</textarea></div>" +
          '<div class="field"><label class="label" for="store-support">Support email</label><input class="input" id="store-support" type="email" value="' + esc(store.supportEmail) + '"></div>' +
          '<div class="field"><label class="label" for="store-payout">Payout email</label><input class="input" id="store-payout" type="email" value="' + esc(store.payoutEmail) + '"></div>' +
          '<div class="full"><button class="btn btn-dark btn-sm" type="submit">Save store settings</button></div>' +
        "</form></div>" + notice("Store settings are saved for this browser.", "");
    }

    if (id === "coupons") {
      var coupons = read(COUPON_KEY, [
        { id: 1, code: "TECH5", description: "$5 off electronics over $50", type: "fixed", value: 500, min: 5000, active: true },
        { id: 2, code: "NOVA10", description: "10% off your next Nova order", type: "percent", value: 10, min: 3000, active: false }
      ]);
      return '<div class="panel"><div class="panel-head"><h2>Your coupons</h2></div>' +
        '<div class="table-wrap"><table class="data-table"><thead><tr><th>Code</th><th>Offer</th><th>Minimum</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
        coupons.map(function (coupon) {
          return "<tr><td><span class=\"cell-main\" style=\"font-family:monospace\">" + esc(coupon.code) + "</span></td><td>" + esc(coupon.description) + "</td><td>" + money(coupon.min) + "</td><td>" + badge(coupon.active ? "active" : "paused", coupon.active ? "badge-green" : "badge-yellow") + "</td>" +
            '<td><button type="button" class="btn btn-ghost btn-sm" data-toggle-coupon="' + coupon.id + '">' + (coupon.active ? "Pause" : "Activate") + "</button></td></tr>";
        }).join("") + "</tbody></table></div>" +
        '<form id="coupon-form" class="form-grid" style="margin-top:.7rem"><div class="field"><label class="label" for="coupon-code">Code</label><input class="input" id="coupon-code" maxlength="24" placeholder="NEWYEAR15"></div>' +
        '<div class="field"><label class="label" for="coupon-percent">Percent off</label><input class="input" id="coupon-percent" inputmode="numeric" value="10"></div>' +
        '<div class="field"><label class="label" for="coupon-min">Minimum spend (USD)</label><input class="input" id="coupon-min" inputmode="decimal" value="30"></div>' +
        '<div class="field" style="justify-content:flex-end"><button class="btn btn-dark btn-sm" type="submit">Create coupon</button></div></form></div>';
    }

    if (id === "analytics") {
      var aOrders = sellerOrders();
      var nowMs = Date.now();
      var dayMs = 24 * 60 * 60 * 1000;
      function withinDays(order, days) {
        var t = new Date(order.date || 0).getTime();
        return !isNaN(t) && (nowMs - t) <= days * dayMs;
      }
      function sumRevenue(list) {
        return list.filter(function (o) { return orderStatus(o) === "delivered"; })
          .reduce(function (sum, o) { return sum + sellerNet(sellerOrderTotal(o)); }, 0);
      }
      function sumGross(list) {
        return list.reduce(function (sum, o) { return sum + sellerOrderTotal(o); }, 0);
      }
      function unitsSold(list) {
        return list.filter(function (o) { return orderStatus(o) === "delivered"; })
          .reduce(function (sum, o) { return sum + sellerUnits(o); }, 0);
      }
      var weekOrders = aOrders.filter(function (o) { return withinDays(o, 7); });
      var monthOrders = aOrders.filter(function (o) { return withinDays(o, 30); });
      var deliveredAll = aOrders.filter(function (o) { return orderStatus(o) === "delivered"; });
      var spend = spending();
      var investTotal = spend.reduce(function (sum, item) { return sum + Number(item.cost || 0); }, 0);
      var statsA = earnings();
      var rows = [
        { label: "Last 7 days", orders: weekOrders.length, delivered: weekOrders.filter(function (o) { return orderStatus(o) === "delivered"; }).length, units: unitsSold(weekOrders), revenue: sumRevenue(weekOrders), gross: sumGross(weekOrders) },
        { label: "Last 30 days", orders: monthOrders.length, delivered: monthOrders.filter(function (o) { return orderStatus(o) === "delivered"; }).length, units: unitsSold(monthOrders), revenue: sumRevenue(monthOrders), gross: sumGross(monthOrders) },
        { label: "All time", orders: aOrders.length, delivered: deliveredAll.length, units: unitsSold(aOrders), revenue: sumRevenue(aOrders), gross: sumGross(aOrders) }
      ];
      return '<div class="stat-grid">' +
        [["Weekly revenue (net)", money(sumRevenue(weekOrders)), "chart"], ["Monthly revenue (net)", money(sumRevenue(monthOrders)), "chart"], ["Weekly orders", weekOrders.length, "package"], ["Monthly orders", monthOrders.length, "package"], ["Total investment", money(investTotal), "tag"], ["Available balance", money(statsA.available), "wallet"]].map(function (stat) {
          return '<div class="stat-card"><span class="stat-icon">' + icon(stat[2], 15) + '</span><p class="stat-value">' + stat[1] + '</p><p class="stat-label">' + stat[0] + "</p></div>";
        }).join("") +
      "</div>" +
      '<div class="panel" style="margin-top:.7rem"><div class="panel-head"><div><h2>Sales performance</h2><p>Weekly, monthly and all-time performance for your store.</p></div></div>' +
        '<div class="table-wrap"><table class="data-table"><thead><tr><th>Period</th><th>Orders</th><th>Delivered</th><th>Units sold</th><th>Gross sales</th><th>Revenue (net)</th></tr></thead><tbody>' +
          rows.map(function (row) {
            return "<tr><td><span class=\"cell-main\">" + row.label + "</span></td><td>" + row.orders + "</td><td>" + row.delivered + "</td><td>" + row.units + "</td><td>" + money(row.gross) + "</td><td style=\"font-weight:700\">" + money(row.revenue) + "</td></tr>";
          }).join("") +
        "</tbody></table></div>" +
      "</div>" +
      '<div class="panel"><div class="panel-head"><div><h2>Investment & balance</h2><p>How much you invested and what you earned back.</p></div></div>' +
        '<div class="stat-grid">' +
          [["Invested in stock", money(investTotal), "tag"], ["Stock purchases", spend.length, "box"], ["Sales revenue (net)", money(statsA.net), "chart"], ["Crypto deposits (approved)", money(statsA.deposits), "wallet"], ["Pending clearance", money(statsA.pending), "clock"], ["Withdrawn / paid out", money(statsA.withdrawn), "check-circle"]].map(function (stat) {
            return '<div class="stat-card"><span class="stat-icon">' + icon(stat[2], 15) + '</span><p class="stat-value">' + stat[1] + '</p><p class="stat-label">' + stat[0] + "</p></div>";
          }).join("") +
        "</div>" +
        '<p class="small muted" style="margin-top:.6rem">Net revenue is your share after seller commission and company commission on delivered orders. Investment is the total spent buying inventory from Source products.</p>' +
      "</div>";
    }

    if (id === "support") {
      return '<div class="panel"><div class="panel-head"><h2>Seller support</h2></div><div class="mini-grid">' +
        '<a class="mini-card" href="support.html"><h3>' + icon("help", 14) + ' Contact support</h3><p>Open a ticket about orders, payouts or listings.</p></a>' +
        '<a class="mini-card" href="faq.html"><h3>' + icon("info", 14) + ' Help centre</h3><p>Answers about fees, shipping and returns.</p></a>' +
        '<a class="mini-card" href="seller-agreement.html"><h3>' + icon("file", 14) + ' Seller agreement</h3><p>The rules that apply to your store.</p></a>' +
        '<a class="mini-card" href="return-refund-policy.html"><h3>' + icon("refresh", 14) + ' Return policy</h3><p>What customers expect from you.</p></a>' +
      "</div></div>";
    }

    if (id === "notifications") {
      return '<div class="panel"><div class="panel-head"><h2>Seller notifications</h2><a class="btn btn-outline btn-sm" href="notifications.html">Open notifications</a></div>' +
        ["New order received", "Low stock: AirBeat ANC Headphones", "Payout requested", "Customer message from Jordan Blake"].map(function (text, index) {
          return '<p class="small" style="display:flex;gap:.5rem;padding:.35rem 0;border-bottom:1px solid #f2ecdf"><span class="notif-icon">' + icon(index === 1 ? "alert" : index === 3 ? "message" : "bell", 13) + "</span><span>" + text + '</span><span class="muted" style="margin-left:auto">' + (index + 1) + "d ago</span></p>";
        }).join("") + "</div>";
    }

    return '<div class="empty-mini">Section not available.</div>';
  }

  var currentPanelId = "overview";
  function renderPanel(id) {
    currentPanelId = id;
    var mount = $("#seller-panel");
    if (!mount) return;
    mount.innerHTML = panel(id);
    $$("[data-seller-panel]").forEach(function (link) {
      if (link.dataset.sellerPanel === id) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    wire(id);
    D.reveal(mount);
  }

  function wire(id) {

    if (id === "products") {
      var form = $("#product-form");
      function openForm(product) {
        form.hidden = false;
        $("#product-id").value = product ? product.id : "";
        $("#product-name").value = product ? product.name : "";
        $("#product-price").value = product ? (product.price / 100).toFixed(2) : "";
        $("#product-stock").value = product ? product.stock : "10";
        $("#product-category").value = product && product.category ? product.category : D.CATEGORIES[0].name;
      }
      $("#product-cancel").addEventListener("click", function () { form.hidden = true; });
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        var name = $("#product-name").value.trim();
        var price = Math.round(Number($("#product-price").value) * 100);
        var stock = Math.max(0, Math.round(Number($("#product-stock").value)));
        if (name.length < 3) return toast("Use a name of at least 3 characters.");
        if (!(price > 0)) return toast("Enter a price above zero.");
        var list = catalog();
        var editId = Number($("#product-id").value);
        if (!editId) return toast("Choose a product to edit.");
        list = list.map(function (product) {
          return product.id === editId ? Object.assign({}, product, { name: name, price: price, stock: stock, category: $("#product-category").value }) : product;
        });
        toast("Product updated.");
        saveCatalog(list);
        renderPanel("products");
      });
      $$("[data-edit-product]").forEach(function (button) {
        button.addEventListener("click", function () {
          openForm(catalog().find(function (product) { return product.id === Number(button.dataset.editProduct); }));
        });
      });
      $$("[data-remove-product]").forEach(function (button) {
        button.addEventListener("click", function () {
          if (!window.confirm("Remove this product from your catalogue?")) return;
          saveCatalog(catalog().filter(function (product) { return product.id !== Number(button.dataset.removeProduct); }));
          toast("Product removed.");
          renderPanel("products");
        });
      });
    }

    if (id === "source") {
      $$("[data-buy-stock]").forEach(function (button) {
        button.addEventListener("click", function () {
          var productId = Number(button.dataset.buyStock);
          var product = PRODUCTS.find(function (item) { return item.id === productId; });
          if (!product) return;
          var cost = resaleCost(product.price);
          if (earnings().available < cost) return toast("Not enough funds. Add funds in Funds & deposits.");
          var spend = spending();
          spend.unshift({ id: Date.now(), productId: productId, name: product.name, cost: cost, date: new Date().toISOString().slice(0, 10) });
          write(SPEND_KEY, spend);
          var list = catalog();
          var owned = list.find(function (item) { return item.id === productId; });
          if (owned) {
            list = list.map(function (item) { return item.id === productId ? Object.assign({}, item, { stock: item.stock + 1 }) : item; });
          } else {
            list.unshift(Object.assign({}, product, { stock: 1, sellerCost: cost }));
          }
          saveCatalog(list);
          toast(product.name + " bought at " + fees().resaleDiscount + "% off retail. It is ready to list.");
          renderPanel("source");
        });
      });
    }

    if (id === "inventory") {
      $$("[data-restock]").forEach(function (button) {
        button.addEventListener("click", function () {
          saveCatalog(catalog().map(function (product) {
            return product.id === Number(button.dataset.restock) ? Object.assign({}, product, { stock: product.stock + 10 }) : product;
          }));
          toast("Stock increased by 10.");
          renderPanel("inventory");
        });
      });
    }

    if (id === "earnings") {
      var cryptoNetworkList = cryptoNetworks();
      var cryptoPriceInfo = null;
      var networkSelect = $("#crypto-network");
      var cryptoAmountInput = $("#crypto-amount");
      var usdtBox = $("#crypto-usdt-value");
      var rateNote = $("#crypto-rate-note");
      var symbolLabel = $("#crypto-coin-symbol");
      var boxLabel = $("#crypto-usdt-label");
      var coinToggleWrap = $("#crypto-coin-toggle-wrap");
      var toggleLabel = $("#crypto-coin-toggle-label");
      var modeChips = $$("[data-crypto-mode]");
      var currentNetwork = function () {
        var name = networkSelect ? networkSelect.value : "";
        return cryptoNetworkList.filter(function (item) { return item.name === name; })[0] || null;
      };
      var refreshCryptoPreview = function () {
        var network = currentNetwork();
        var primary = networkCoin(network);
        var ethUsdt = networkHasEthUsdt(network);
        var hasToggle = networkHasToggle(network);
        var usdtMode = cryptoInputMode === "usdt" && hasToggle;
        var typingUsdt = usdtMode && !ethUsdt;
        if (coinToggleWrap) coinToggleWrap.hidden = !hasToggle;
        if (toggleLabel) toggleLabel.textContent = ethUsdt ? "Coin on Ethereum" : "Type amount in";
        modeChips.forEach(function (button) {
          var isUsdtChip = button.dataset.cryptoMode === "usdt";
          button.textContent = isUsdtChip ? (ethUsdt ? "USDT (ERC-20)" : "USDT") : (primary ? primary.symbol : "Coin");
          button.setAttribute("aria-pressed", (isUsdtChip ? usdtMode : !usdtMode) ? "true" : "false");
        });
        var coin = coinForNetwork(network, cryptoInputMode);
        if (symbolLabel) symbolLabel.textContent = typingUsdt ? "USDT" : (coin ? coin.symbol : "coin");
        if (boxLabel) boxLabel.textContent = typingUsdt ? "You send (" + (coin ? coin.symbol : "coin") + ")" : "You receive (USDT)";
        if (cryptoAmountInput) cryptoAmountInput.placeholder = typingUsdt ? "0.00 USDT" : (coin ? "0.00 " + coin.symbol : "0.00");
        if (!coin) {
          if (usdtBox) usdtBox.value = "—";
          if (rateNote) rateNote.textContent = "Live pricing isn't available for this network yet. Choose BTC, ETH, USDT or SOL.";
          return;
        }
        if (!cryptoPriceInfo) {
          if (usdtBox) usdtBox.value = "…";
          if (rateNote) rateNote.textContent = "Fetching live " + coin.symbol + " price…";
          return;
        }
        var price = cryptoPriceInfo.prices[coin.id];
        if (!(price > 0)) {
          if (usdtBox) usdtBox.value = "—";
          if (rateNote) rateNote.textContent = "Live " + coin.symbol + " price is unavailable right now. Try again in a moment.";
          return;
        }
        var typed = Number(String(cryptoAmountInput ? cryptoAmountInput.value : "").replace(/,/g, ""));
        if (typingUsdt) {
          var coinEquiv = typed > 0 ? typed / price : 0;
          if (usdtBox) usdtBox.value = typed > 0 ? coinAmountLabel(Number(coinEquiv.toFixed(8))) + " " + coin.symbol : "0 " + coin.symbol;
        } else {
          var usdtCents = typed > 0 ? Math.round(typed * price * 100) : 0;
          if (usdtBox) usdtBox.value = usdtCents > 0 ? fmtNumber(usdtCents / 100, 2) + " USDT" : "0.00 USDT";
        }
        var time = "";
        try { time = new Date(cryptoPriceInfo.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); } catch (error) { time = ""; }
        var label = cryptoPriceInfo.source === "live" ? "Live rate" : cryptoPriceInfo.source === "cache" ? "Recent rate" : "Offline estimate";
        var digits = price < 10 ? 4 : 2;
        var rateText = coin.id === "tether"
          ? "1 USDT ≈ 1.00 USDT (stablecoin)"
          : "1 " + coin.symbol + " = " + fmtNumber(price, digits) + " USDT";
        if (rateNote) {
          rateNote.textContent = label + " (" + (cryptoPriceInfo.provider || "market") + (time ? ", " + time : "") + "): " + rateText +
            (cryptoPriceInfo.source === "live" ? " · the USDT value is locked in at this rate when you submit." : " · the live rate is fetched again when you submit.");
        }
      };
      if (networkSelect) networkSelect.addEventListener("change", function () {
        var network = currentNetwork();
        $("#crypto-address").value = network ? network.address : "";
        refreshCryptoPreview();
      });
      modeChips.forEach(function (button) {
        button.addEventListener("click", function () {
          cryptoInputMode = button.dataset.cryptoMode === "usdt" ? "usdt" : "coin";
          refreshCryptoPreview();
        });
      });
      if (cryptoAmountInput) cryptoAmountInput.addEventListener("input", refreshCryptoPreview);
      refreshCryptoPreview();
      getPrices(false).then(function (info) {
        cryptoPriceInfo = info;
        refreshCryptoPreview();
      });
      var copyAddress = $("#crypto-copy");
      if (copyAddress) copyAddress.addEventListener("click", function () {
        var value = $("#crypto-address").value;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(value).then(function () { toast("Address copied."); }, function () { toast(value); });
        } else { toast(value); }
      });
      var cryptoProofInput = $("#crypto-proof");
      var cryptoProofPreview = $("#crypto-proof-preview");
      var cryptoProofCard = document.querySelector('[data-upload-card="crypto-proof"]');
      if (cryptoProofInput && cryptoProofPreview) {
        var resetCryptoProof = function (silent) {
          cryptoProofPreview.innerHTML = "";
          if (cryptoProofCard) {
            cryptoProofCard.classList.remove("has-file");
            var hint = cryptoProofCard.querySelector(".upload-hint");
            var thumb = cryptoProofCard.querySelector(".upload-thumb");
            if (thumb) thumb.removeAttribute("src");
            if (hint) hint.textContent = "Upload a screenshot or photo of your deposit. The company will review it before approval.";
          }
          if (!silent) cryptoProofInput.value = "";
        };
        var applyCryptoProof = function (files) {
          cryptoProofPreview.innerHTML = "";
          var list = Array.prototype.slice.call(files || []).filter(function (file) { return /^image\//.test(file.type || "") || /\.(jpg|jpeg|png|gif|webp|bmp|heic|heif|avif)$/i.test(String(file.name || "")); }).slice(0, 4);
          if (!list.length) return resetCryptoProof(false);
          list.forEach(function (file, index) {
            var url = URL.createObjectURL(file);
            if (index === 0 && cryptoProofCard) {
              var thumb = cryptoProofCard.querySelector(".upload-thumb");
              var hint = cryptoProofCard.querySelector(".upload-hint");
              if (thumb) thumb.src = url;
              if (hint) hint.textContent = file.name + (list.length > 1 ? " +" + (list.length - 1) + " more" : "");
              cryptoProofCard.classList.add("has-file");
            }
            var img = document.createElement("img");
            img.src = url;
            img.alt = "Deposit proof preview";
            img.style.width = "72px";
            img.style.height = "72px";
            img.style.objectFit = "cover";
            img.style.borderRadius = "8px";
            img.style.border = "1px solid #e5ddd0";
            cryptoProofPreview.appendChild(img);
          });
        };
        cryptoProofInput.addEventListener("change", function () { applyCryptoProof(cryptoProofInput.files); });
        if (cryptoProofCard) {
          var removeBtn = cryptoProofCard.querySelector('[data-upload-remove="crypto-proof"]');
          if (removeBtn) removeBtn.addEventListener("click", function () { resetCryptoProof(false); cryptoProofInput.focus(); });
          ["dragenter", "dragover"].forEach(function (type) {
            cryptoProofCard.addEventListener(type, function (event) { event.preventDefault(); cryptoProofCard.classList.add("is-dragging"); });
          });
          cryptoProofCard.addEventListener("dragleave", function (event) {
            if (event.relatedTarget && cryptoProofCard.contains(event.relatedTarget)) return;
            cryptoProofCard.classList.remove("is-dragging");
          });
          cryptoProofCard.addEventListener("drop", function (event) {
            event.preventDefault();
            cryptoProofCard.classList.remove("is-dragging");
            var files = event.dataTransfer && event.dataTransfer.files;
            if (!files || !files.length) return;
            try {
              var transfer = new DataTransfer();
              Array.prototype.slice.call(files).slice(0, 4).forEach(function (file) { transfer.items.add(file); });
              cryptoProofInput.files = transfer.files;
            } catch (e) { /* fallback: preview only; submit will read from input if available */ }
            applyCryptoProof(cryptoProofInput.files && cryptoProofInput.files.length ? cryptoProofInput.files : files);
          });
        }
      }
      var cryptoForm = $("#crypto-form");
      if (cryptoForm) cryptoForm.addEventListener("submit", function (event) {
        event.preventDefault();
        var selectedNetwork = currentNetwork();
        if (!selectedNetwork) return toast("Choose a deposit network.");
        var typingUsdt = cryptoInputMode === "usdt" && networkHasToggle(selectedNetwork) && !networkHasEthUsdt(selectedNetwork);
        var coin = coinForNetwork(selectedNetwork, cryptoInputMode);
        if (!coin) return toast("Live pricing isn't available for this network. Choose BTC, ETH, USDT or SOL.");
        var typedAmount = Number(String(cryptoAmountInput ? cryptoAmountInput.value : "").replace(/,/g, ""));
        if (!(typedAmount > 0)) return toast(typingUsdt ? "Enter the USDT amount you want to deposit." : "Enter the amount of " + coin.symbol + " you deposited.");
        var proofInput = $("#crypto-proof");
        var proofFiles = Array.prototype.slice.call((proofInput && proofInput.files) || []).filter(function (file) { return /^image\//.test(file.type || "") || /\.(jpg|jpeg|png|gif|webp|bmp|heic|heif|avif)$/i.test(String(file.name || "")); });
        if (!proofFiles.length) return toast("Attach a proof of deposit picture before submitting.");
        var submitBtn = $("#crypto-submit");
        var resetBtn = function () { if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = "Submit deposit request"; } };
        if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = "Reading proof…"; }
        readProofFiles(proofInput).then(function (proofImages) {
          if (!proofImages.length) {
            resetBtn();
            return toast("Could not read the proof image. Please try another picture.");
          }
          if (submitBtn) submitBtn.textContent = "Fetching live rate…";
          return getPrices(true).then(function (info) {
            cryptoPriceInfo = info;
            var price = info.prices[coin.id];
            if (!(price > 0)) {
              resetBtn();
              refreshCryptoPreview();
              return toast("Live " + coin.symbol + " price is unavailable right now. Please try again.");
            }
            var coinAmount, usdtCents;
            if (typingUsdt) {
              usdtCents = Math.round(typedAmount * 100);
              coinAmount = Number((usdtCents / 100 / price).toFixed(8));
              if (!(usdtCents > 0) || !(coinAmount > 0)) {
                resetBtn();
                return toast("That amount is too small to convert to USDT.");
              }
            } else {
              coinAmount = typedAmount;
              usdtCents = Math.round(coinAmount * price * 100);
              if (!(usdtCents > 0)) {
                resetBtn();
                return toast("That amount is too small to convert to USDT.");
              }
            }
            var requestList = read(DEPOSIT_REQUESTS_KEY, []);
            requestList.unshift({
              id: Date.now(), email: sellerEmail(), name: (D.currentUser() || {}).name || "Seller",
              network: selectedNetwork.name, address: selectedNetwork.address,
              coin: coin.symbol, coinAmount: coinAmount, coinPrice: price, amount: usdtCents,
              inputCurrency: typingUsdt ? "USDT" : coin.symbol,
              priceSource: info.source, priceProvider: info.provider, priceAt: info.at,
              proofImages: proofImages,
              status: "pending", date: new Date().toISOString()
            });
            write(DEPOSIT_REQUESTS_KEY, requestList);
            toast(typingUsdt
              ? usdt(usdtCents) + " = " + coinAmountLabel(coinAmount) + " " + coin.symbol + " to send at the live rate. Credited after company approval."
              : coin.id === "tether"
                ? coinAmountLabel(coinAmount) + " USDT deposited. " + usdt(usdtCents) + " will be credited after company approval."
                : coinAmountLabel(coinAmount) + " " + coin.symbol + " = " + usdt(usdtCents) + " at the live rate. Credited after company approval.");
            renderPanel("earnings");
          });
        }).catch(function () {
          resetBtn();
          toast("Could not read the proof image. Please try again.");
        });
      });
    }

    if (id === "earnings" || id === "withdraw") {
      var payoutForm = $("#payout-form");
      if (payoutForm) {
        var setWithdrawTab = function (next) {
          withdrawTab = next === "crypto" ? "crypto" : "bank";
          $$("[data-withdraw-tab]", payoutForm).forEach(function (tab) {
            tab.setAttribute("aria-pressed", tab.dataset.withdrawTab === withdrawTab ? "true" : "false");
          });
          $$("[data-withdraw-pane]", payoutForm).forEach(function (pane) {
            pane.hidden = pane.dataset.withdrawPane !== withdrawTab;
          });
        };
        $$("[data-withdraw-tab]", payoutForm).forEach(function (tab) {
          tab.addEventListener("click", function () {
            setWithdrawTab(tab.dataset.withdrawTab);
            var focusTarget = withdrawTab === "crypto" ? $("#payout-network") : $("#payout-method");
            if (focusTarget && !focusTarget.disabled) focusTarget.focus();
          });
        });
        payoutForm.addEventListener("submit", function (event) {
          event.preventDefault();
          // block withdrawals while a loan is active (pending/approved/disbursed)
          var activeLoan = read(LOANS_KEY, []).find(function (loan) {
            return String(loan.email || "").toLowerCase() === sellerEmail() && ["pending", "approved", "disbursed"].indexOf(loan.status) !== -1;
          });
          if (activeLoan) return toast("Withdrawals are not possible until your loan is cleared.");
          var amount = Math.round(Number($("#payout-amount").value) * 100);
          if (!(amount > 0)) return toast("Enter a withdrawal amount above zero.");
          if (amount < 1000) return toast("The minimum withdrawal is $10.");
          if (amount > earnings().available) return toast("That's more than your available balance.");
          var list = payouts();
          var request = { id: Date.now(), amount: amount, status: "requested", date: new Date().toISOString().slice(0, 10), note: $("#payout-note").value.trim() };
          if (withdrawTab === "crypto") {
            var netSelect = $("#payout-network");
            var network = cryptoNetworks().find(function (item) { return item.name === (netSelect ? netSelect.value : ""); });
            if (!network) return toast("Choose a crypto network for your withdrawal.");
            var address = $("#payout-address").value.trim();
            if (address.length < 8) return toast("Enter your wallet address so the company can send the funds.");
            request.method = "crypto";
            request.network = network.name;
            request.address = address;
          } else {
            request.method = $("#payout-method").value;
          }
          var localList = read(PAYOUT_KEY, null) || list.slice();
          localList.unshift(request);
          write(PAYOUT_KEY, localList);
          var globalPayouts = read("dollarama-preview-all-payouts", []);
          globalPayouts.unshift({
            id: request.id, store: storeProfile().name, seller: storeProfile().name, email: sellerEmail(), amount: amount, status: "requested",
            method: request.method, network: request.network || "", address: request.address || "", date: request.date, note: request.note
          });
          write("dollarama-preview-all-payouts", globalPayouts);
          toast(withdrawTab === "crypto" ? "Crypto withdrawal requested. The company can see it in Seller payouts." : "Withdrawal requested. The company can see it in Seller payouts.");
          renderPanel(id);
        });
      }
    }

    if (id === "messages") {
      var messageForm = $("#seller-message-form");
      var messageInput = $("#seller-message-input");
      var messageAttachment = $("#seller-message-attachment");
      var messageAttachmentName = $("#seller-message-attachment-name");
      if (messageAttachment && messageAttachmentName) {
        messageAttachment.addEventListener("change", function () {
          var file = messageAttachment.files && messageAttachment.files[0];
          if (file) {
            messageAttachmentName.textContent = "Attachment: " + file.name;
            messageAttachmentName.style.display = "block";
          } else {
            messageAttachmentName.textContent = "";
            messageAttachmentName.style.display = "none";
          }
        });
      }
      if (messageInput) messageInput.addEventListener("keydown", function (event) {
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          if (messageForm) messageForm.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
        }
      });
      if (messageForm) messageForm.addEventListener("submit", function (event) {
        event.preventDefault();
        var text = $("#seller-message-input").value.trim();
        var hasAttachment = messageAttachment && messageAttachment.files && messageAttachment.files.length;
        if (text.length < 2 && !hasAttachment) return toast("Write a message or attach a file.");
        var sendMessage = function (attachment, attachmentName) {
          var thread = read(MESSAGE_KEY, []);
          thread.push({ role: "seller", body: text, attachment: attachment || "", attachmentName: attachmentName || "", date: new Date().toISOString() });
          write(MESSAGE_KEY, thread);
          toast("Reply saved in this browser.");
          renderPanel("messages");
        };
        if (hasAttachment) {
          readProofFiles(messageAttachment).then(function (images) {
            var file = messageAttachment.files[0];
            sendMessage(images[0] || "", file ? file.name : "Attachment");
          }).catch(function () {
            sendMessage("", "");
          });
        } else {
          sendMessage("", "");
        }
      });
    }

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
      $("#store-form").addEventListener("submit", function (event) {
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
      $("#coupon-form").addEventListener("submit", function (event) {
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
        if (!loanProofData.length) return toast("Attach a proof of income picture before submitting.");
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
          term: term,
          status: "pending",
          adminNote: "",
          approvedAmount: 0,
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
  }

  function renderSellerDashboard() {
    var mount = $("#seller-content");
    if (!mount) return;
    var role = D.currentRole();
    if (role !== "seller" && role !== "admin") {
      mount.innerHTML = '<div class="empty-state" style="margin-top:1rem"><div class="big" aria-hidden="true">🏪</div>' +
        "<h2>Seller dashboard</h2>" +
        "<p>This area is for approved sellers. Apply to open your store, then come back to buy inventory, list products and manage funds.</p>" +
        '<div style="display:flex;gap:.5rem;justify-content:center;flex-wrap:wrap;margin-top:.8rem">' +
          (D.currentUser()
            ? '<a class="btn btn-dark btn-sm" href="seller-apply.html">Become a seller</a>'
            : '<a class="btn btn-dark btn-sm" href="register.html">Create account</a><a class="btn btn-outline btn-sm" href="login.html">Sign in</a>') +
          '<a class="btn btn-outline btn-sm" href="shop.html">Keep shopping</a></div></div>';
      return;
    }
    var id = (location.hash || "#overview").slice(1);
    if (!TITLES[id]) id = "overview";
    var store = storeProfile();
    var headerRate = fees();
    mount.innerHTML =
      '<div class="dash-layout">' + sidebar(id) +
        '<div class="dash-main"><div class="dash-head"><div><p class="eyebrow">Seller dashboard</p><h1 class="display">' + esc(TITLES[id]) + '</h1><p>' + esc(store.name) + " · seller commission " + headerRate.seller + "% · company commission " + headerRate.admin + "% · payouts after delivery</p></div>" +
          '<div class="pill-row"><a class="btn btn-outline btn-sm" href="shop.html?q=' + encodeURIComponent(store.name) + '">' + icon("store", 13) + ' Storefront</a><a class="btn btn-primary btn-sm" href="#earnings" data-seller-deposit>' + icon("wallet", 13) + ' Deposit</a><a class="btn btn-outline btn-sm" href="#withdraw">' + icon("wallet", 13) + ' Withdraw</a><a class="btn btn-dark btn-sm" href="#source">' + icon("box", 13) + " Buy inventory</a></div></div>" +
        '<div id="seller-panel"></div></div></div>';
    renderPanel(id);
    if (D.initDashMenus) D.initDashMenus();
    var liveSellerRefresh = function () {
      var active = document.activeElement;
      var mount = $("#seller-panel");
      if (mount && active && mount.contains(active)) {
        var tag = (active.tagName || "").toLowerCase();
        if (tag === "input" || tag === "textarea" || tag === "select" || tag === "button" || tag === "label") return;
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
