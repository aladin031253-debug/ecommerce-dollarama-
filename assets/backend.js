/* DOLLARAMA backend sync v2 — Supabase section tables + localStorage cache.
   ---------------------------------------------------------------------------
   Every section of the app (users, orders, payouts, returns, deposits, loans,
   tickets, live chat, messages, balances, seller catalog, ...) has its own
   Supabase table. Each row is:

     scope : ''  for shared/global sections, or the account email for
             per-account sections (localStorage key "<base>@@<scope>")
     id    : stable id of the item inside that section
     data  : full JSON of the item (the same object the UI already uses)
     sort  : array position, so list ordering survives a round trip

   How it stays fast and conflict-free:
   - The UI keeps using localStorage synchronously (D.read / D.write).
   - D.write -> queuePush() -> flushPush() (about 20 ms later) pushes ONLY the
     rows that changed (upsert) and deletes rows removed on this device, so
     two devices never overwrite each other's registrations or requests.
   - Realtime subscriptions on every table push remote changes to every open
     page immediately (pull changed table slice -> localStorage -> events).
   - Polling is only a slow safety net.
   - On first run after installing the new schema, values already in the old
     `kv_store` table are migrated automatically into the section tables.
   - If the new tables are not installed yet, the old kv_store sync is used
     automatically so the site never breaks.

   Public API (kept compatible with the previous backend):
     init(), isEnabled(), queuePush(key, value), flushPush(), pullKeys(keys),
     pullAll(), startAutoSync(options), getClient(), getMode()
*/
(function () {
  "use strict";

  var cfg = window.DRM_SUPABASE || {};
  var url = String(cfg.url || "").trim();
  var anonKey = String(cfg.anonKey || "").trim();
  var enabled = !!(url && anonKey && !/YOUR_PROJECT_ID|YOUR_SUPABASE_ANON_KEY/i.test(url + " " + anonKey));
  var PREFIX = "dollarama-preview-";
  var USER_KEY = "dollarama-preview-user";

  var client = null;
  var ready = null;
  var mode = "unknown"; // "tables" | "kv"

  function log() {
    if (window.console && console.log) {
      try { console.log.apply(console, ["[DRM backend]"].concat([].slice.call(arguments))); } catch (e) {}
    }
  }
  function sleep(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

  /* ── 1. Section registry: localStorage base key -> Supabase table ─────── */
  var TABLES = {
    /* Shared / global sections */
    "dollarama-preview-registered-users": { table: "app_users", kind: "array", ids: ["email", "id"] },
    "dollarama-preview-role-overrides": { table: "role_overrides", kind: "map" },
    "dollarama-preview-seller-application": { table: "seller_applications", kind: "doc", id: "current" },
    "dollarama-preview-all-orders": { table: "orders", kind: "array", ids: ["number", "id"] },
    "dollarama-preview-all-payouts": { table: "payouts", kind: "array", ids: ["id"] },
    "dollarama-preview-all-returns": { table: "returns", kind: "array", ids: ["id"] },
    "dollarama-preview-all-reviews": { table: "reviews", kind: "array", ids: ["id"] },
    "dollarama-preview-deposit-requests": { table: "deposit_requests", kind: "array", ids: ["id"] },
    "dollarama-preview-loans": { table: "loans", kind: "array", ids: ["id"] },
    "dollarama-preview-tickets": { table: "tickets", kind: "array", ids: ["id", "number"] },
    "dollarama-preview-live-chat": { table: "live_chat", kind: "array", ids: ["id"] },
    "dollarama-preview-balance-adjustments": { table: "balance_adjustments", kind: "array", ids: ["id"] },
    "dollarama-preview-balances": { table: "balances", kind: "map" },
    "dollarama-preview-crypto-networks": { table: "crypto_networks", kind: "array", ids: ["id", "name"] },
    "dollarama-preview-coin-prices": { table: "coin_prices", kind: "doc", id: "current" },
    "dollarama-preview-commissions": { table: "commissions", kind: "doc", id: "current" },
    "dollarama-preview-newsletter": { table: "newsletter_subscribers", kind: "array", ids: ["email", "id"] },
    "dollarama-preview-order-status-global": { table: "order_status_global", kind: "map" },
    /* Customer / per-account sections (key stored as <base>@@<email>) */
    "dollarama-preview-cart": { table: "carts", kind: "map", scoped: true },
    "dollarama-preview-wishlist": { table: "wishlists", kind: "array", ids: ["id"], scoped: true },
    "dollarama-preview-coupon": { table: "cart_coupons", kind: "doc", id: "current", scoped: true },
    "dollarama-preview-currency": { table: "user_preferences", kind: "doc", id: "currency", scoped: true },
    "dollarama-preview-country": { table: "user_preferences", kind: "doc", id: "country", scoped: true },
    "dollarama-preview-privacy": { table: "user_preferences", kind: "doc", id: "privacy", scoped: true },
    "dollarama-preview-settings": { table: "user_preferences", kind: "doc", id: "settings", scoped: true },
    "dollarama-preview-profile": { table: "profiles", kind: "doc", id: "current", scoped: true },
    "dollarama-preview-addresses": { table: "addresses", kind: "array", ids: ["id"], scoped: true },
    "dollarama-preview-cards": { table: "cards", kind: "array", ids: ["id"], scoped: true },
    "dollarama-preview-orders": { table: "customer_orders", kind: "array", ids: ["number", "id"], scoped: true },
    "dollarama-preview-returns": { table: "customer_returns", kind: "array", ids: ["id"], scoped: true },
    "dollarama-preview-order-status": { table: "order_status_overrides", kind: "map", scoped: true },
    "dollarama-preview-messages": { table: "messages", kind: "array", ids: ["id"], scoped: true },
    "dollarama-preview-chat": { table: "customer_chat", kind: "array", ids: ["id"], scoped: true },
    "dollarama-preview-reviews": { table: "customer_reviews", kind: "array", ids: ["id"], scoped: true },
    "dollarama-preview-notifications": { table: "notifications", kind: "array", ids: ["id"], scoped: true },
    "dollarama-preview-viewed": { table: "viewed_products", kind: "array", ids: ["id"], scoped: true },
    "dollarama-preview-searches": { table: "recent_searches", kind: "array", ids: ["id"], scoped: true },
    /* Seller sections */
    "dollarama-preview-seller-catalog": { table: "seller_catalog", kind: "array", ids: ["id"], scoped: true },
    "dollarama-preview-seller-payouts": { table: "seller_payouts", kind: "array", ids: ["id"], scoped: true },
    "dollarama-preview-store-profile": { table: "store_profiles", kind: "doc", id: "current", scoped: true },
    "dollarama-preview-seller-coupons": { table: "seller_coupons", kind: "array", ids: ["id"], scoped: true },
    "dollarama-preview-seller-messages": { table: "seller_messages", kind: "array", ids: ["id"], scoped: true },
    "dollarama-preview-crypto-deposits": { table: "crypto_deposits", kind: "array", ids: ["id"], scoped: true },
    "dollarama-preview-seller-spending": { table: "seller_spending", kind: "array", ids: ["id"], scoped: true }
  };

  /* Session / device-only keys (never pushed, never overwritten). */
  var LOCAL_ONLY = {
    "dollarama-preview-admin-state": true,
    "dollarama-preview-user": true,
    "dollarama-preview-chat-guest": true
  };

  var TABLE_BASES = {};
  var ALL_TABLES = [];
  (function () {
    var seen = {};
    Object.keys(TABLES).forEach(function (base) {
      var table = TABLES[base].table;
      if (!TABLE_BASES[table]) TABLE_BASES[table] = [];
      TABLE_BASES[table].push(base);
      if (!seen[table]) { seen[table] = true; ALL_TABLES.push(table); }
    });
  })();

  /* ── 2. Small helpers ─────────────────────────────────────────────────── */
  function stableStringify(value) {
    if (value === undefined) return "undefined";
    if (value === null || typeof value !== "object") return JSON.stringify(value);
    if (Array.isArray(value)) return "[" + value.map(stableStringify).join(",") + "]";
    var keys = Object.keys(value).sort();
    return "{" + keys.map(function (k) { return JSON.stringify(k) + ":" + stableStringify(value[k]); }).join(",") + "}";
  }

  function hashString(text) {
    var h = 0x811c9dc5;
    for (var i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    return "h" + h.toString(16);
  }

  function hasMeaningfulValue(value) {
    if (value === null || value === undefined) return false;
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === "object") return Object.keys(value).length > 0;
    if (typeof value === "string") return value.trim() !== "";
    return true;
  }

  function baseOf(actualKey) {
    var i = actualKey.indexOf("@@");
    return i === -1 ? actualKey : actualKey.slice(0, i);
  }
  function scopeOf(actualKey) {
    var i = actualKey.indexOf("@@");
    return i === -1 ? "" : actualKey.slice(i + 2);
  }
  function actualKeyFor(base, scope) { return scope ? base + "@@" + scope : base; }

  function parseKey(actualKey) {
    if (!actualKey || LOCAL_ONLY[actualKey]) return null;
    var base = baseOf(actualKey);
    var spec = TABLES[base];
    if (!spec) return null;
    return { base: base, spec: spec, table: spec.table, scope: scopeOf(actualKey), actualKey: actualKey };
  }

  function currentUserScope() {
    try {
      var raw = localStorage.getItem(USER_KEY);
      if (!raw) return "";
      var user = JSON.parse(raw);
      return user && user.email ? String(user.email).trim().toLowerCase() : "";
    } catch (e) { return ""; }
  }

  function readLocal(actualKey) {
    try {
      var raw = localStorage.getItem(actualKey);
      if (raw === null) return { exists: false, value: undefined };
      return { exists: true, value: JSON.parse(raw) };
    } catch (e) { return { exists: false, value: undefined }; }
  }
  function writeLocal(actualKey, value) {
    try { localStorage.setItem(actualKey, JSON.stringify(value === undefined ? null : value)); return true; } catch (e) { return false; }
  }
  function setLocalIfChanged(actualKey, value) {
    var local = readLocal(actualKey);
    if (local.exists && stableStringify(local.value) === stableStringify(value)) return false;
    if (!local.exists && value === undefined) return false;
    writeLocal(actualKey, value);
    return true;
  }

  function listLocalKeys() {
    var out = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(PREFIX) === 0) out.push(k);
      }
    } catch (e) {}
    return out;
  }

  /* ── 3. Value <-> rows mapping ────────────────────────────────────────── */
  function idForValue(spec, item) {
    if (item !== null && item !== undefined && typeof item !== "object") return "v:" + String(item);
    if (item && typeof item === "object" && !Array.isArray(item)) {
      var ids = spec.ids || ["id"];
      for (var i = 0; i < ids.length; i++) {
        var field = ids[i];
        var value = item[field];
        if (value === undefined || value === null || value === "") continue;
        if (field === "email") return String(value).trim().toLowerCase();
        return String(value);
      }
    }
    return "h:" + hashString(stableStringify(item));
  }

  /* Signature of a remotely stored row: data + list position. Including the
     position means unshifting a new item (which shifts every later item's
     sort) re-upserts those rows too, so other devices order the list right. */
  function rowSig(data, sort) {
    return stableStringify(data) + "@" + String(Number(sort) || 0);
  }

  /* Returns [{ id, data }] for a section value. */
  function rowsForValue(spec, value) {
    var out = [];
    if (spec.kind === "doc") {
      out.push({ id: spec.id || "current", data: value === undefined ? null : value });
      return out;
    }
    if (spec.kind === "map") {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        Object.keys(value).forEach(function (key) {
          if (value[key] === undefined) return;
          out.push({ id: String(key), data: value[key] });
        });
      }
      return out;
    }
    // array
    if (Array.isArray(value)) {
      var seen = {};
      value.forEach(function (item) {
        var id = idForValue(spec, item);
        if (seen[id]) return;
        seen[id] = true;
        out.push({ id: id, data: item });
      });
    }
    return out;
  }

  /* Builds the localStorage value from table rows. */
  function valueFromRows(spec, rows) {
    var known = {};
    if (spec.kind === "doc") {
      if (!rows.length) return { hasRemote: false, value: undefined, known: known };
      known[rows[0].id] = rowSig(rows[0].data, rows[0].sort);
      return { hasRemote: true, value: rows[0].data === undefined ? null : rows[0].data, known: known };
    }
    if (spec.kind === "map") {
      if (!rows.length) return { hasRemote: false, value: undefined, known: known };
      var obj = {};
      rows.forEach(function (row) {
        obj[row.id] = row.data;
        known[row.id] = rowSig(row.data, row.sort);
      });
      return { hasRemote: true, value: obj, known: known };
    }
    if (!rows.length) return { hasRemote: false, value: undefined, known: known };
    var arr = rows.map(function (row) {
      known[row.id] = rowSig(row.data, row.sort);
      return row.data;
    });
    return { hasRemote: true, value: arr, known: known };
  }

  /* Drop local items that were previously confirmed remote and have since
     been deleted on another device (prevents resurrecting remote deletes).
     Items never seen remotely stay, so genuinely local data is never lost. */
  function stripRemovedRemote(spec, value, prevKnown, remoteKnown) {
    if (!prevKnown) return value;
    var removed = {};
    var any = false;
    Object.keys(prevKnown).forEach(function (id) {
      if (!Object.prototype.hasOwnProperty.call(remoteKnown, id)) { removed[id] = true; any = true; }
    });
    if (!any) return value;
    if (spec.kind === "map") {
      if (!value || typeof value !== "object" || Array.isArray(value)) return value;
      var out = {};
      Object.keys(value).forEach(function (k) { if (!removed[k]) out[k] = value[k]; });
      return out;
    }
    if (spec.kind === "array") {
      if (!Array.isArray(value)) return value;
      return value.filter(function (item) { return !removed[idForValue(spec, item)]; });
    }
    return value;
  }

  function itemStamp(item) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return 0;
    var fields = ["updatedAt", "reviewedAt", "approvedAt", "disbursedAt", "repaidAt", "resolvedAt", "createdAt", "date"];
    var best = 0;
    for (var i = 0; i < fields.length; i++) {
      var v = item[fields[i]];
      if (!v) continue;
      var t = Date.parse(String(v));
      if (isFinite(t) && t > best) best = t;
    }
    return best;
  }

  /* Remote wins on conflicts; local-only items are kept so they can be pushed.
     For same-id conflicts, prefer the version with the newer action timestamp
     (so an admin approval/update isn't reverted by a stale remote pull). When
     timestamps tie (or are missing), use the last confirmed remote copy
     (prevKnown) to tell a stale local cache apart from a pending local edit. */
  function unionValue(spec, remoteValue, localValue, localExists, prevKnown) {
    if (!localExists) return remoteValue;
    if (spec.kind === "doc") {
      if (remoteValue === undefined) return localValue;
      // Prefer the newer-timestamped version so local admin actions (approve/reject etc.)
      // are not reverted by a stale remote pull before push completes.
      var localStampDoc = itemStamp(localValue);
      var remoteStampDoc = itemStamp(remoteValue);
      if (localStampDoc > remoteStampDoc) return localValue;
      if (remoteStampDoc > localStampDoc) return remoteValue;
      // Tie/no timestamps: prefer remote, but keep local-only fields.
      if (localValue && typeof localValue === "object" && !Array.isArray(localValue) && remoteValue && typeof remoteValue === "object" && !Array.isArray(remoteValue)) {
        var mergedDoc = Object.assign({}, localValue, remoteValue);
        // If remote is missing status but local has a resolved status, keep local status.
        var localStatus = String(localValue.status || "").toLowerCase();
        var remoteStatus = String(remoteValue.status || "").toLowerCase();
        var resolved = { approved: 1, rejected: 1, paid: 1, delivered: 1, cancelled: 1, canceled: 1, complete: 1, completed: 1, disbursed: 1, repaid: 1, resolved: 1 };
        if (resolved[localStatus] && !resolved[remoteStatus]) mergedDoc.status = localValue.status;
        return mergedDoc;
      }
      return remoteValue;
    }
    if (spec.kind === "map") {
      var out = {};
      var rv = (remoteValue && typeof remoteValue === "object" && !Array.isArray(remoteValue)) ? remoteValue : {};
      var lv = (localValue && typeof localValue === "object" && !Array.isArray(localValue)) ? localValue : {};
      Object.keys(rv).forEach(function (k) { out[k] = rv[k]; });
      Object.keys(lv).forEach(function (k) { if (!Object.prototype.hasOwnProperty.call(out, k)) out[k] = lv[k]; });
      // For map entries that are objects with same id-like key, prefer newer timestamp.
      Object.keys(rv).forEach(function (k) {
        if (!Object.prototype.hasOwnProperty.call(lv, k)) return;
        if (itemStamp(lv[k]) > itemStamp(rv[k])) out[k] = lv[k];
      });
      return out;
    }
    var remoteArr = Array.isArray(remoteValue) ? remoteValue : [];
    var localArr = Array.isArray(localValue) ? localValue : [];
    var byId = {};
    var order = [];
    remoteArr.forEach(function (item) {
      var id = idForValue(spec, item);
      if (Object.prototype.hasOwnProperty.call(byId, id)) return;
      byId[id] = item;
      order.push(id);
    });
    localArr.forEach(function (item) {
      var id = idForValue(spec, item);
      if (!Object.prototype.hasOwnProperty.call(byId, id)) {
        byId[id] = item;
        order.push(id);
        return;
      }
      // Conflict: keep the newer-timestamped version (prevents stale remote from undoing a local admin action).
      var remoteItem = byId[id];
      var localStamp = itemStamp(item);
      var remoteStamp = itemStamp(remoteItem);
      if (localStamp > remoteStamp) { byId[id] = item; return; }
      if (remoteStamp > localStamp) { byId[id] = remoteItem; return; }
      // Tie / no timestamps: compare with the previously confirmed remote copy.
      var localSig = stableStringify(item);
      var remoteSig = stableStringify(remoteItem);
      if (localSig === remoteSig) { byId[id] = item; return; }
      var prevSig = prevKnown && Object.prototype.hasOwnProperty.call(prevKnown, id)
        ? String(prevKnown[id] || "").replace(/@-?\d+$/, "")
        : null;
      if (prevSig === null) {
        // Never synced this id before: remote is the shared source of truth.
        byId[id] = remoteItem;
      } else if (localSig === prevSig) {
        // Local is an untouched copy of the old remote row -> accept the remote update.
        byId[id] = remoteItem;
      } else if (remoteSig === prevSig) {
        // Remote unchanged, local edited -> keep local so the edit can be pushed.
        byId[id] = item;
      } else {
        // Both sides changed without timestamps: keep local.
        byId[id] = item;
      }
    });
    return order.map(function (id) { return byId[id]; });
  }

  /* ── 4. Supabase client bootstrap ─────────────────────────────────────── */
  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      if (window.supabase && window.supabase.createClient) return resolve();
      var existing = document.querySelector('script[data-drm-supabase="1"]');
      if (existing) {
        existing.addEventListener("load", function () { resolve(); }, { once: true });
        existing.addEventListener("error", function () { reject(new Error("Supabase script failed")); }, { once: true });
        return;
      }
      var s = document.createElement("script");
      s.src = src;
      s.async = true;
      s.defer = true;
      s.setAttribute("data-drm-supabase", "1");
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error("Supabase script failed")); };
      document.head.appendChild(s);
    });
  }

  function getClient() { return client; }
  function isEnabled() { return !!enabled; }
  function getMode() { return mode; }

  async function rest(path, options) {
    options = options || {};
    var base = String(url || "").replace(/\/+$/, "");
    var headers = {
      "apikey": anonKey,
      "Authorization": "Bearer " + anonKey,
      "Accept": "application/json"
    };
    if (options.prefer) headers["Prefer"] = options.prefer;
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    if (options.headers) {
      Object.keys(options.headers).forEach(function (k) { headers[k] = options.headers[k]; });
    }
    var res = await fetch(base + "/rest/v1/" + path, {
      method: options.method || "GET",
      headers: headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined
    });
    var data = null;
    if (res.status !== 204 && res.status !== 205) {
      try { data = await res.json(); } catch (e) { data = null; }
    }
    if (!res.ok) {
      var msg = (data && (data.message || data.error || data.msg)) || ("HTTP " + res.status);
      return { data: null, error: { message: msg, code: data && data.code, status: res.status, details: data && data.details } };
    }
    return { data: data, error: null, status: res.status };
  }

  async function init() {
    if (ready) return ready;
    ready = (async function () {
      if (!enabled) {
        log("Supabase config missing. Using localStorage only.");
        return null;
      }
      // Data sync uses direct REST (works even when supabase-js CDN is blocked).
      // The JS client is optional and only used for realtime subscriptions.
      try {
        await loadScript("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js");
        if (window.supabase && window.supabase.createClient) {
          client = window.supabase.createClient(url, anonKey, {
            auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
          });
          log("Supabase connected (REST + realtime client).");
        } else {
          client = null;
          log("Supabase JS client unavailable; using REST sync only.");
        }
      } catch (err) {
        client = null;
        log("Supabase JS client unavailable; using REST sync only.", err);
      }
      return client;
    })().catch(function (err) {
      client = null;
      log("Init warning (REST sync still available).", err);
      return null;
    });
    return ready;
  }

  /* Detect whether the section tables from assets/supabase-schema.sql exist. */
  async function detectMode() {
    if (mode !== "unknown") return mode;
    if (!enabled) { mode = "kv"; return mode; }
    try {
      var res = await rest("app_users?select=id&limit=1");
      if (!res || !res.error) { mode = "tables"; log("Section tables active."); return mode; }
      log("Section tables not found (" + (res.error.code || res.error.message || "missing") + "). Using kv_store fallback.");
    } catch (e) {}
    mode = "kv";
    return mode;
  }

  /* ── 5. Table mode: state + push ──────────────────────────────────────── */
  var known = {};            // actualKey -> { id: stableStringify(data) } as last seen remotely/confirmed
  var pending = {};          // actualKey -> value waiting to be pushed
  var pendingUserRefresh = false;
  var pendingUserEmail = "";
  var pushTimer = null;
  var flushBusy = null;
  var retryCount = 0;
  var onChangeCb = null;
  var realtimeOk = false;
  var lastRealtimeAt = 0;
  var channel = null;
  var pollTimer = null;
  var pollIntervalMs = 2500;
  var started = false;
  var pullTimers = {};
  var lastPullFinishedAt = 0;
  var META_PREFIX = "drm-sync-meta::"; // persisted "known remote" ids/hashes per key

  function loadKnown(actualKey) {
    try {
      var raw = localStorage.getItem(META_PREFIX + actualKey);
      if (raw !== null) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
      }
    } catch (e) {}
    return {};
  }
  function saveKnown(actualKey, map) {
    try {
      if (!map || !Object.keys(map).length) localStorage.removeItem(META_PREFIX + actualKey);
      else localStorage.setItem(META_PREFIX + actualKey, JSON.stringify(map));
    } catch (e) {}
  }
  function getKnown(actualKey) {
    if (!Object.prototype.hasOwnProperty.call(known, actualKey)) known[actualKey] = loadKnown(actualKey);
    return known[actualKey];
  }
  function setKnown(actualKey, map) {
    known[actualKey] = map || {};
    saveKnown(actualKey, known[actualKey]);
  }

  /* ── Deletion tombstones ────────────────────────────────────────────────
     Deleted rows are remembered in kv_store (__drm_tombstones__*) so a stale
     tab/device that still has the old row cached can never upload it back and
     every device filters it out on pull. */
  var TOMBSTONE_PREFIX = "__drm_tombstones__";
  var TOMBSTONE_LOCAL_KEY = "drm-sync-tombstones";
  var tombstones = {}; // table -> scope -> id -> deletedAt
  var tombstonesLoaded = false;

  function tombKeyFor(table, scope, id) {
    return TOMBSTONE_PREFIX + String(table) + "::" + encodeURIComponent(String(scope || "")) + "::" + encodeURIComponent(String(id));
  }
  function tombGet(table, scope, id) {
    var byScope = tombstones[table];
    if (!byScope) return "";
    var byId = byScope[String(scope || "")];
    if (!byId) return "";
    return byId[String(id)] || "";
  }
  function tombSet(table, scope, id, when) {
    if (!table || id === undefined || id === null || id === "") return;
    var s = String(scope || "");
    var k = String(id);
    if (!tombstones[table]) tombstones[table] = {};
    if (!tombstones[table][s]) tombstones[table][s] = {};
    if (!tombstones[table][s][k]) tombstones[table][s][k] = String(when || new Date().toISOString());
  }
  function saveLocalTombstones() {
    try { localStorage.setItem(TOMBSTONE_LOCAL_KEY, JSON.stringify(tombstones)); } catch (e) {}
  }
  try {
    var savedTombstones = JSON.parse(localStorage.getItem(TOMBSTONE_LOCAL_KEY) || "{}");
    if (savedTombstones && typeof savedTombstones === "object") {
      Object.keys(savedTombstones).forEach(function (table) {
        var byScope = savedTombstones[table];
        if (!byScope || typeof byScope !== "object") return;
        Object.keys(byScope).forEach(function (scope) {
          var byId = byScope[scope];
          if (!byId || typeof byId !== "object") return;
          Object.keys(byId).forEach(function (id) { tombSet(table, scope, id, byId[id]); });
        });
      });
    }
  } catch (e) {}
  async function loadTombstones(force) {
    if (!enabled) return tombstones;
    if (tombstonesLoaded && !force) return tombstones;
    try {
      var res = await rest("kv_store?select=key,value&key=like." + encodeURIComponent(TOMBSTONE_PREFIX + "*"));
      if (res && res.error) throw res.error;
      ((res && res.data) || []).forEach(function (row) {
        var v = row && row.value;
        if (!v || typeof v !== "object" || !v.table || v.id === undefined || v.id === null) return;
        tombSet(String(v.table), v.scope === undefined || v.scope === null ? "" : String(v.scope), String(v.id), v.deletedAt);
      });
      tombstonesLoaded = true;
      saveLocalTombstones();
    } catch (e) { /* keep whatever tombstones we already know */ }
    return tombstones;
  }
  async function recordTombstones(table, scope, ids, force) {
    var when = new Date().toISOString();
    var list = [];
    (Array.isArray(ids) ? ids : [ids]).forEach(function (id) {
      if (id === undefined || id === null || id === "") return;
      var key = String(id);
      if ((force || !tombGet(table, scope, key)) && list.indexOf(key) === -1) list.push(key);
      tombSet(table, scope, key, when);
    });
    saveLocalTombstones();
    if (!list.length) return;
    var rows = list.map(function (id) {
      return {
        key: tombKeyFor(table, scope, id),
        value: { table: String(table), scope: String(scope || ""), id: String(id), deletedAt: when },
        updated_at: when
      };
    });
    try {
      for (var i = 0; i < rows.length; i += 50) {
        var res = await rest("kv_store?on_conflict=key", { method: "POST", prefer: "resolution=merge-duplicates,return=minimal", body: rows.slice(i, i + 50) });
        if (res && res.error) throw res.error;
      }
    } catch (e) { log("Tombstone save failed (" + table + ")", e && e.message ? e.message : e); }
  }
  function stripTombstoned(spec, value, table, scope) {
    var out = { changed: false, removed: false, value: value };
    if (spec.kind === "array" && Array.isArray(value)) {
      var arr = value.filter(function (item) { return !tombGet(table, scope, idForValue(spec, item)); });
      if (arr.length !== value.length) { out.changed = true; out.value = arr; }
      return out;
    }
    if (spec.kind === "map" && value && typeof value === "object" && !Array.isArray(value)) {
      var changed = false;
      var obj = {};
      Object.keys(value).forEach(function (k) {
        if (tombGet(table, scope, k)) { changed = true; return; }
        obj[k] = value[k];
      });
      if (changed) { out.changed = true; out.value = obj; }
      return out;
    }
    if (spec.kind === "doc" && tombGet(table, scope, spec.id || "current")) {
      out.changed = true;
      out.removed = true;
      out.value = undefined;
    }
    return out;
  }
  function cleanLocalTombstonedKey(actualKey, spec, scope) {
    var local = readLocal(actualKey);
    if (!local.exists) return { local: local, changed: false };
    var stripped = stripTombstoned(spec, local.value, spec.table, scope);
    if (!stripped.changed) return { local: local, changed: false };
    if (stripped.removed) {
      try { localStorage.removeItem(actualKey); } catch (e) {}
      return { local: { exists: false, value: undefined }, changed: true };
    }
    writeLocal(actualKey, stripped.value);
    return { local: { exists: true, value: stripped.value }, changed: true };
  }

  /* ── One-time migration of the old kv_store blob into the section tables ──
     A marker row in kv_store records that migration happened, so it runs once
     and never re-imports stale data into an emptied table. Each device that
     opens the upgraded site while the marker is missing adopts the legacy
     values into its localStorage (union with what it already has) and then
     uploads them with the normal pushLocalKeys() pass. */
  var MIGRATION_MARKER = "__drm_sections_v2_migrated";

  async function legacyMigrationPending() {
    if (!enabled) return false;
    try {
      var marker = await rest("kv_store?select=key&key=eq." + encodeURIComponent(MIGRATION_MARKER) + "&limit=1");
      if (!marker.error && Array.isArray(marker.data)) return marker.data.length === 0;
    } catch (e) {}
    return false;
  }

  async function adoptLegacyValues() {
    var res;
    try { res = await rest("kv_store?select=key,value"); } catch (e) { return; }
    if (!res || res.error || !Array.isArray(res.data)) return;
    res.data.forEach(function (row) {
      if (!row || !row.key) return;
      var k = String(row.key);
      var p = parseKey(k);
      if (!p) return;                       // skips local-only keys + the marker
      var val = row.value;
      if (!hasMeaningfulValue(val)) return;
      var local = readLocal(k);
      // Legacy data behaves like a remote seed: it wins same-id conflicts,
      // while items this device already has locally are kept.
      var merged = unionValue(p.spec, val, local.value, local.exists);
      setLocalIfChanged(k, merged);
    });
  }

  async function markLegacyMigrated() {
    try {
      await rest("kv_store?on_conflict=key", { method: "POST", prefer: "resolution=merge-duplicates,return=minimal", body: [{ key: MIGRATION_MARKER, value: { migratedAt: new Date().toISOString() } }] });
    } catch (e) {}
  }

  function scheduleFlush(delay) {
    clearTimeout(pushTimer);
    pushTimer = setTimeout(function () { flushPush(); }, typeof delay === "number" ? delay : 20);
  }

  function queuePush(key, value) {
    if (!enabled) return;
    var actualKey = String(key || "");
    if (actualKey === USER_KEY) {
      pendingUserRefresh = true;
      pendingUserEmail = value && value.email ? String(value.email).trim().toLowerCase() : "";
      scheduleFlush(20);
      return;
    }
    if (LOCAL_ONLY[actualKey]) return;
    if (!TABLES[baseOf(actualKey)]) return;
    pending[actualKey] = value;
    scheduleFlush(20);
  }

  function byteSize(row) {
    try { return JSON.stringify(row).length; } catch (e) { return 1024; }
  }

  /* Push one section value as row-level upserts/deletes (diff against known). */
  async function pushKey(actualKey, value, forceAll) {
    var p = parseKey(actualKey);
    if (!p) return;
    var spec = p.spec;
    var rows = rowsForValue(spec, value);
    var prev = forceAll ? {} : getKnown(actualKey);
    var next = {};
    var upserts = [];
    var deletes = [];
    rows.forEach(function (row, index) {
      if (tombGet(spec.table, p.scope, row.id)) return;
      var sortVal = spec.kind === "array" ? index : 0;
      var sig = rowSig(row.data, sortVal);
      next[row.id] = sig;
      if (prev[row.id] !== sig) {
        upserts.push({
          scope: p.scope,
          id: row.id,
          data: row.data === undefined ? null : row.data,
          sort: sortVal
        });
      }
    });
    Object.keys(prev).forEach(function (id) {
      if (!Object.prototype.hasOwnProperty.call(next, id)) deletes.push(id);
    });
    if (!upserts.length && !deletes.length) { setKnown(actualKey, next); return; }

    // Upsert in byte-bounded batches (some rows carry proof-of-payment images).
    var batch = [];
    var batchBytes = 0;
    async function sendBatch() {
      if (!batch.length) return;
      var sending = batch;
      batch = [];
      batchBytes = 0;
      var res = await rest(spec.table + "?on_conflict=scope,id", { method: "POST", prefer: "resolution=merge-duplicates,return=minimal", body: sending });
      if (res && res.error) throw res.error;
    }
    for (var i = 0; i < upserts.length; i++) {
      var row = upserts[i];
      var size = byteSize(row);
      if (batch.length && (batchBytes + size > 900000 || batch.length >= 25)) await sendBatch();
      batch.push(row);
      batchBytes += size;
    }
    await sendBatch();

    for (var j = 0; j < deletes.length; j += 100) {
      var chunk = deletes.slice(j, j + 100);
      var inList = chunk.map(function (v) { return encodeURIComponent(v); }).join(",");
      var delRes = await rest(spec.table + "?scope=eq." + encodeURIComponent(p.scope) + "&id=in.(" + inList + ")", { method: "DELETE", prefer: "return=minimal" });
      if (delRes && delRes.error) throw delRes.error;
    }
    setKnown(actualKey, next);
    if (spec.kind === "array" && deletes.length) await recordTombstones(spec.table, p.scope, deletes);
  }

  async function flushOnceTables(keys, snapshot) {
    var failed = [];
    try { await loadTombstones(true); } catch (e) {}
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      try {
        await pushKey(k, snapshot[k], false);
      } catch (err) {
        failed.push(k);
        log("Push failed for " + k, err && err.message ? err.message : err);
      }
    }
    if (pendingUserRefresh) {
      pendingUserRefresh = false;
      var email = pendingUserEmail;
      try {
        var scopedChanged = await pullUserScoped(email, true);
        notify(scopedChanged);
      } catch (e) {}
    }
    return failed;
  }

  async function flushPush() {
    if (!enabled) return;
    await init();
    if (!enabled) return;
    if (flushBusy) return flushBusy;
    var keys = Object.keys(pending);
    if (!keys.length && !pendingUserRefresh) return;
    var snapshot = {};
    keys.forEach(function (k) { snapshot[k] = pending[k]; delete pending[k]; });

    var run = async function () {
      var m = await detectMode();
      var failed = [];
      if (m === "tables") {
        failed = await flushOnceTables(keys, snapshot);
      } else {
        try { await kvPushSnapshot(snapshot); } catch (err) { failed = keys.slice(); log("kv push failed", err); }
      }
      if (failed.length) {
        failed.forEach(function (k) { if (!Object.prototype.hasOwnProperty.call(pending, k)) pending[k] = snapshot[k]; });
        retryCount = Math.min(retryCount + 1, 2);
        scheduleFlush(1200 * retryCount);
      } else {
        retryCount = 0;
        if (Object.keys(pending).length || pendingUserRefresh) scheduleFlush(15);
      }
    };
    flushBusy = run().then(function () { flushBusy = null; }, function (err) { flushBusy = null; log("Flush error", err); });
    return flushBusy;
  }

  /* ── 6. Table mode: pull + realtime ───────────────────────────────────── */
  async function fetchRows(spec, scope) {
    var path = spec.table + "?select=id,data,sort&scope=eq." + encodeURIComponent(scope);
    if (spec.kind === "doc") path += "&id=eq." + encodeURIComponent(spec.id || "current");
    if (spec.kind === "array") path += "&order=sort.asc,created_at.asc,id.asc";
    var res = await rest(path);
    if (res && res.error) throw res.error;
    return (res && res.data) || [];
  }

  function scopesFor(base, spec, includeUser) {
    var out = [];
    function add(scope) {
      var s = String(scope || "");
      if (out.indexOf(s) === -1) out.push(s);
    }
    var prefix = base + "@@";
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k === base) add("");
        else if (k && k.indexOf(prefix) === 0) add(k.slice(prefix.length));
      }
    } catch (e) {}
    if (!spec.scoped) add("");
    else if (includeUser !== false) {
      var userScope = currentUserScope();
      if (userScope) add(userScope);
    }
    return out;
  }

  /* Pull one section slice, merge remote + local, keep known state in sync. */
  async function pullScope(base, scope, spec, options) {
    options = options || {};
    var actualKey = actualKeyFor(base, scope);
    var changed = [];
    var rows;
    try { rows = await fetchRows(spec, scope); }
    catch (err) {
      if (options.logErrors !== false) log("Pull failed for " + spec.table + " (" + scope + ")", err && err.message ? err.message : err);
      return changed;
    }
    // Rows deleted on any device stay deleted even if a stale client re-uploaded them.
    rows = (rows || []).filter(function (row) { return !tombGet(spec.table, scope, String(row.id)); });
    var remote = valueFromRows(spec, rows);
    var localClean = cleanLocalTombstonedKey(actualKey, spec, scope);
    var local = localClean.local;
    var localTombChanged = localClean.changed;

    if (!remote.hasRemote) {
      // Remote slice is empty. Be conservative: never wipe existing local data
      // just because a pull returned no rows (transient empty/error-like response,
      // scope mismatch, or publication/RLS hiccup). Keep local and known state so
      // messages/requests don't "reset to zero" on other devices. Tombstoned
      // entries were already removed above.
      if (local.exists && hasMeaningfulValue(local.value)) {
        if (localTombChanged) changed.push(actualKey);
        return changed;
      }
      // Nothing local and nothing remote: keep known state aligned.
      setKnown(actualKey, remote.known || {});
      if (localTombChanged) changed.push(actualKey);
      return changed;
    }

    var prevKnown = getKnown(actualKey);
    var localValue = stripRemovedRemote(spec, local.value, prevKnown, remote.known);

    // If local explicitly removed items that still exist remotely, treat that as
    // a local delete (admin deleted it) and remove from remote/merge set.
    var remoteValue = remote.value;
    var localDeletes = [];
    if (prevKnown && Object.keys(prevKnown).length && local.exists && (spec.kind === "array" || spec.kind === "map")) {
      var localIds = {};
      rowsForValue(spec, localValue).forEach(function (r) { localIds[String(r.id)] = true; });
      var remoteRows = rowsForValue(spec, remote.value);
      var keptRemote = [];
      remoteRows.forEach(function (r) {
        var rid = String(r.id);
        if (Object.prototype.hasOwnProperty.call(prevKnown, rid) && !localIds[rid]) {
          localDeletes.push(rid);
        } else {
          keptRemote.push({ id: r.id, data: r.data, sort: r.sort });
        }
      });
      if (localDeletes.length) {
        remoteValue = valueFromRows(spec, keptRemote).value;
        // best-effort delete remotely so it doesn't come back
        localDeletes.forEach(function (rid) {
          try { rest(spec.table + "?scope=eq." + encodeURIComponent(scope) + "&id=eq." + encodeURIComponent(rid), { method: "DELETE", prefer: "return=minimal" }).catch(function(){}); } catch (e) {}
        });
        // update known so we don't loop
        localDeletes.forEach(function (rid) { delete remote.known[rid]; });
        if (spec.kind === "array") await recordTombstones(spec.table, scope, localDeletes);
      }
    }

    var remoteChanged = false;
    if (!local.exists) remoteChanged = true;
    else if (stableStringify(remoteValue) !== stableStringify(localValue)) remoteChanged = true;

    var unioned = unionValue(spec, remoteValue, localValue, local.exists || prevKnown !== null, prevKnown);
    setKnown(actualKey, remote.known);
    if (setLocalIfChanged(actualKey, unioned)) changed.push(actualKey);
    else if (remoteChanged || localTombChanged) changed.push(actualKey);
    return changed;
  }

  // Seller applications are stored as one doc per scope (email). Admin needs to
  // see every scope, not just scopes already present in localStorage.
  async function pullAllSellerApplicationScopes(changed, options) {
    options = options || {};
    var base = "dollarama-preview-seller-application";
    var spec = TABLES[base];
    if (!spec) return;
    try {
      var res = await rest(spec.table + "?select=scope,id,data,sort&order=created_at.asc");
      if (res && res.error) throw res.error;
      var rows = ((res && res.data) || []).filter(function (row) {
        return !tombGet(spec.table, String((row && row.scope) || ""), String((row && row.id) || ""));
      });
      var byScope = {};
      rows.forEach(function (row) {
        var scope = String((row && row.scope) || "");
        (byScope[scope] = byScope[scope] || []).push(row);
      });
      var allScopes = {};
      Object.keys(byScope).forEach(function (scope) { allScopes[scope] = true; });
      // Include local mirrors so a tombstoned/deleted application is removed from
      // this device even when its remote row no longer exists.
      listLocalKeys().forEach(function (k) {
        var p = parseKey(k);
        if (p && p.base === base) allScopes[p.scope || ""] = true;
      });
      Object.keys(allScopes).forEach(function (scope) {
        var actualKey = actualKeyFor(base, scope);
        var localClean = cleanLocalTombstonedKey(actualKey, spec, scope);
        var local = localClean.local;
        var localTombChanged = localClean.changed;
        var remote = valueFromRows(spec, byScope[scope] || []);
        if (!remote.hasRemote) {
          if (localTombChanged) changed.push(actualKey);
          return;
        }
        var prevKnown = getKnown(actualKey);
        var localValue = stripRemovedRemote(spec, local.value, prevKnown, remote.known);
        var remoteChanged = !local.exists || stableStringify(remote.value) !== stableStringify(localValue);
        var unioned = unionValue(spec, remote.value, localValue, local.exists || prevKnown !== null, prevKnown);
        setKnown(actualKey, remote.known);
        if (setLocalIfChanged(actualKey, unioned)) changed.push(actualKey);
        else if (remoteChanged || localTombChanged) changed.push(actualKey);
      });
    } catch (err) {
      if (options.logErrors !== false) log("Seller applications pull failed", err && err.message ? err.message : err);
    }
  }

  function isAdminSession() {
    // The company dashboard can be opened with the company password alone
    // (sessionStorage gate) without a signed-in admin account. In that mode the
    // admin still needs every seller's scoped wallet data (inventory purchases,
    // catalog, payouts) so its Users & customers funds match the seller dashboard.
    try {
      if (document.body && document.body.dataset && document.body.dataset.page === "admin") return true;
    } catch (e) {}
    try {
      if (sessionStorage.getItem("dollarama-admin-gate") === "granted") return true;
    } catch (e) {}
    try {
      var raw = localStorage.getItem(USER_KEY);
      if (!raw) return false;
      var user = JSON.parse(raw);
      if (!user || !user.email) return false;
      var email = String(user.email).trim().toLowerCase();
      if (String(user.role || "").trim().toLowerCase() === "admin") return true;
      var overridesRaw = localStorage.getItem("dollarama-preview-role-overrides");
      var overrides = overridesRaw ? JSON.parse(overridesRaw) : {};
      return String((overrides && overrides[email]) || "").trim().toLowerCase() === "admin";
    } catch (e) { return false; }
  }

  /* Admin needs every seller's scoped catalog, spending and payout rows so its
     Users & customers wallet amount matches the seller dashboard exactly. */
  async function pullAllSellerWalletScopes(changed, options) {
    options = options || {};
    if (!isAdminSession()) return;
    var bases = ["dollarama-preview-seller-catalog", "dollarama-preview-seller-spending", "dollarama-preview-seller-payouts"];
    for (var b = 0; b < bases.length; b++) {
      var base = bases[b];
      var spec = TABLES[base];
      if (!spec || !spec.scoped) continue;
      try {
        var res = await rest(spec.table + "?select=scope,id,data,sort&order=scope.asc,created_at.asc");
        if (res && res.error) throw res.error;
        var rows = ((res && res.data) || []).filter(function (row) {
          return !tombGet(spec.table, String((row && row.scope) || "").trim().toLowerCase(), String((row && row.id) || ""));
        });
        var byScope = {};
        rows.forEach(function (row) {
          var scope = String((row && row.scope) || "").trim().toLowerCase();
          if (!scope) return;
          (byScope[scope] = byScope[scope] || []).push(row);
        });
        var scopes = Object.keys(byScope);
        for (var s = 0; s < scopes.length; s++) {
          var scope = scopes[s];
          var actualKey = actualKeyFor(base, scope);
          var remote = valueFromRows(spec, byScope[scope]);
          if (!remote.hasRemote) continue;
          var local = readLocal(actualKey);
          var prevKnown = getKnown(actualKey);
          var localValue = stripRemovedRemote(spec, local.value, prevKnown, remote.known);
          var remoteChanged = !local.exists || stableStringify(remote.value) !== stableStringify(localValue);
          var unioned = unionValue(spec, remote.value, localValue, local.exists || prevKnown !== null, prevKnown);
          setKnown(actualKey, remote.known);
          if (setLocalIfChanged(actualKey, unioned)) changed.push(actualKey);
          else if (remoteChanged) changed.push(actualKey);
        }
      } catch (err) {
        if (options.logErrors !== false) log("Seller wallet scopes pull failed (" + spec.table + ")", err && err.message ? err.message : err);
      }
    }
  }

  async function pullAllTables(options) {
    options = options || {};
    var changed = [];
    try { await loadTombstones(true); } catch (e) {}
    var bases = Object.keys(TABLES);
    var tasks = [];
    bases.forEach(function (base) {
      var spec = TABLES[base];
      scopesFor(base, spec).forEach(function (scope) {
        tasks.push({ base: base, scope: scope, spec: spec });
      });
    });
    var batchSize = 10;
    for (var i = 0; i < tasks.length; i += batchSize) {
      await Promise.all(tasks.slice(i, i + batchSize).map(function (task) {
        return pullScope(task.base, task.scope, task.spec, {}).then(function (list) {
          if (!list.length) return;
          list.forEach(function (k) { if (changed.indexOf(k) === -1) changed.push(k); });
          // Optional progressive callback: lets the UI show each section as soon
          // as its slice arrives instead of waiting for every table.
          if (typeof options.onSlice === "function") { try { options.onSlice(list); } catch (e) {} }
        });
      }));
    }
    await pullAllSellerApplicationScopes(changed, options);
    await pullAllSellerWalletScopes(changed, options);
    return changed;
  }

  async function pushLocalKeys(onlyScope) {
    var keys = listLocalKeys().filter(function (k) {
      var p = parseKey(k);
      if (!p) return false;
      if (onlyScope !== undefined && onlyScope !== null) return p.scope === onlyScope;
      return true;
    });
    for (var i = 0; i < keys.length; i += 5) {
      await Promise.all(keys.slice(i, i + 5).map(function (k) {
        var local = readLocal(k);
        if (!local.exists) return null;
        return pushKey(k, local.value, false).catch(function (err) {
          log("Upload skipped for " + k, err && err.message ? err.message : err);
        });
      }));
    }
  }

  async function pullUserScoped(email, withPush) {
    var scope = String(email || "").trim().toLowerCase();
    if (!scope || mode !== "tables" || !enabled) return [];
    var changed = [];
    try { await loadTombstones(true); } catch (e) {}
    var bases = Object.keys(TABLES).filter(function (base) { return TABLES[base].scoped; });
    for (var i = 0; i < bases.length; i += 10) {
      await Promise.all(bases.slice(i, i + 10).map(function (base) {
        return pullScope(base, scope, TABLES[base], {}).then(function (list) {
          list.forEach(function (k) { if (changed.indexOf(k) === -1) changed.push(k); });
        });
      }));
    }
    if (withPush) await pushLocalKeys(scope);
    return changed;
  }

  function pullKey(actualKey) {
    var p = parseKey(actualKey);
    if (!p || mode !== "tables" || !enabled) return Promise.resolve(false);
    return pullScope(p.base, p.scope, p.spec, {}).then(function (list) {
      if (list.length) notify(list);
      return list.length > 0;
    }).catch(function () { return false; });
  }

  function notify(changedKeys) {
    if (!changedKeys || !changedKeys.length) return;
    try { if (typeof onChangeCb === "function") onChangeCb(changedKeys); } catch (e) {}
  }

  function scheduleKeyPull(actualKey) {
    if (pullTimers[actualKey]) return;
    pullTimers[actualKey] = setTimeout(function () {
      delete pullTimers[actualKey];
      pullKey(actualKey);
    }, 35);
  }

  function handleRealtime(table, payload) {
    lastRealtimeAt = Date.now();
    var row = (payload && (payload.new || payload.old)) || {};
    var scope = row && row.scope !== undefined && row.scope !== null ? String(row.scope) : "";
    var bases = TABLE_BASES[table] || [];
    bases.forEach(function (base) {
      var spec = TABLES[base];
      if (spec.scoped) {
        if (!scope) return;
        var userScope = currentUserScope();
        var localScopes = scopesFor(base, spec, false);
        if (scope === userScope || localScopes.indexOf(scope) !== -1) scheduleKeyPull(actualKeyFor(base, scope));
      } else {
        scheduleKeyPull(base);
        // Some global docs (e.g. seller applications) are also written per-email
        // scope so each seller device can read its own row. Pull those scoped rows too.
        if (scope) scheduleKeyPull(actualKeyFor(base, scope));
      }
    });
  }

  function subscribe() {
    if (!client || !client.channel || channel) return;
    try {
      channel = client.channel("drm-sections-realtime");
      ALL_TABLES.forEach(function (table) {
        channel.on("postgres_changes", { event: "*", schema: "public", table: table }, function (payload) {
          handleRealtime(table, payload);
        });
      });
      channel.subscribe(function (status) {
        realtimeOk = status === "SUBSCRIBED";
        if (realtimeOk) {
          lastRealtimeAt = Date.now();
          // Catch anything missed while the socket was connecting.
          scheduleKeyPullAll();
        }
      });
      window.__drmSectionChannel = channel;
    } catch (err) {
      log("Realtime unavailable", err);
    }
  }

  var fullPullTimer = null;
  function scheduleKeyPullAll() {
    if (fullPullTimer) return;
    fullPullTimer = setTimeout(function () {
      fullPullTimer = null;
      pollTables().catch(function () {});
    }, 120);
  }

  async function pollTables() {
    if (mode !== "tables" || !enabled) return [];
    if (Object.keys(pending).length || flushBusy) return [];
    var changed = await pullAllTables({});
    lastPullFinishedAt = Date.now();
    if (changed.length) notify(changed);
    // Local edits are pushed through the pending queue (D.write -> queuePush).
    // Do NOT re-upload every localStorage key here: a stale cached copy on a
    // second device must never overwrite fresher remote rows (e.g. stock 0
    // overwriting a seller's newly purchased inventory).
    return changed;
  }

  function schedulePoll(delay) {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = setTimeout(pollTick, delay);
  }
  async function pollTick() {
    try {
      if (!document.hidden && !Object.keys(pending).length && !flushBusy && mode === "tables") {
        await pollTables();
      }
    } catch (e) {}
    // Keep polling fast so chat/orders update quickly even if realtime misses.
    schedulePoll(Math.min(pollIntervalMs, 2000));
  }

  /* ── 7. Legacy kv_store fallback (used until the new tables are installed) ── */
  var kvLastPushAt = 0;

  var NO_MERGE = { "dollarama-preview-admin-state": true, "dollarama-preview-user": true, "dollarama-preview-chat-guest": true };

  function mergeValues(localVal, remoteVal) {
    if (Array.isArray(localVal) && Array.isArray(remoteVal)) {
      var localByKey = {};
      var order = [];
      function keyFor(item) {
        if (item && typeof item === "object") {
          if (item.id != null) return "id:" + String(item.id);
          if (item.email) return "email:" + String(item.email).toLowerCase();
          if (item.number != null) return "number:" + String(item.number);
          if (item.key) return "key:" + String(item.key);
        }
        return "json:" + stableStringify(item);
      }
      localVal.forEach(function (item) {
        var k = keyFor(item);
        if (!Object.prototype.hasOwnProperty.call(localByKey, k)) order.push(k);
        localByKey[k] = item; // local wins for same key (edited record)
      });
      remoteVal.forEach(function (item) {
        var k = keyFor(item);
        if (!Object.prototype.hasOwnProperty.call(localByKey, k)) {
          localByKey[k] = item;
          order.push(k);
        }
      });
      return order.map(function (k) { return localByKey[k]; });
    }
    if (localVal && remoteVal && typeof localVal === "object" && typeof remoteVal === "object" && !Array.isArray(localVal) && !Array.isArray(remoteVal)) {
      var merged = Object.assign({}, remoteVal);
      Object.keys(localVal).forEach(function (k) {
        if (hasMeaningfulValue(localVal[k])) merged[k] = localVal[k];
        else if (!(k in merged)) merged[k] = localVal[k];
      });
      return merged;
    }
    return hasMeaningfulValue(localVal) ? localVal : remoteVal;
  }

  async function kvPushSnapshot(snapshot) {
    var keys = Object.keys(snapshot).filter(function (k) { return k.indexOf(PREFIX) === 0 && !NO_MERGE[k]; });
    if (!keys.length) return;
    try {
      var inKeys = keys.map(function(k){ return encodeURIComponent(k); }).join(",");
      var res0 = await rest("kv_store?select=key,value&key=in.(" + inKeys + ")");
      var remoteMap = {};
      if (!res0.error && Array.isArray(res0.data)) res0.data.forEach(function (row) { remoteMap[String(row.key)] = row.value; });
      keys.forEach(function (k) {
        if (!Object.prototype.hasOwnProperty.call(remoteMap, k)) return;
        var merged = mergeValues(snapshot[k], remoteMap[k]);
        snapshot[k] = merged;
        try { localStorage.setItem(k, JSON.stringify(merged)); } catch (e) {}
      });
    } catch (e) {}
    var rows = keys.map(function (k) { return { key: k, value: snapshot[k], updated_at: new Date().toISOString() }; });
    for (var i = 0; i < rows.length; i += 10) {
      var res = await rest("kv_store?on_conflict=key", { method: "POST", prefer: "resolution=merge-duplicates,return=minimal", body: rows.slice(i, i + 10) });
      if (res && res.error) throw res.error;
    }
    kvLastPushAt = Date.now();
  }

  async function kvPullKeys(keys) {
    await init();
    if (!enabled) return { ok: false, changed: [] };
    var path = "kv_store?select=key,value,updated_at";
    if (Array.isArray(keys) && keys.length) path += "&key=in.(" + keys.map(function(k){ return encodeURIComponent(k); }).join(",") + ")";
    var res = await rest(path);
    if (res.error) { log("Pull failed", res.error); return { ok: false, changed: [] }; }
    var changed = [];
    (res.data || []).forEach(function (row) {
      if (!row || !row.key) return;
      var k = String(row.key);
      var next = JSON.stringify(row.value === undefined ? null : row.value);
      var prev = localStorage.getItem(k);
      if (prev !== next) {
        try { localStorage.setItem(k, next); } catch (e) {}
        changed.push(k);
      }
    });
    return { ok: true, changed: changed };
  }

  function kvLocalPreviewKeys() {
    var out = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(PREFIX) === 0) out.push(k);
      }
    } catch (e) {}
    return out;
  }

  async function kvPushLocalMissing(remoteRows) {
    var remote = {};
    (remoteRows || []).forEach(function (row) { if (row && row.key) remote[String(row.key)] = row.value; });
    var rows = [];
    kvLocalPreviewKeys().forEach(function (k) {
      if (NO_MERGE[k]) return;
      try {
        var raw = localStorage.getItem(k);
        if (raw === null) return;
        var localVal = JSON.parse(raw);
        if (!hasMeaningfulValue(localVal)) return;
        var hasRemote = Object.prototype.hasOwnProperty.call(remote, k);
        var remoteVal = hasRemote ? remote[k] : undefined;
        if (!hasRemote || !hasMeaningfulValue(remoteVal)) {
          rows.push({ key: k, value: localVal, updated_at: new Date().toISOString() });
        } else {
          var merged = mergeValues(localVal, remoteVal);
          if (JSON.stringify(merged) !== JSON.stringify(remoteVal)) rows.push({ key: k, value: merged, updated_at: new Date().toISOString() });
        }
      } catch (e) {}
    });
    for (var i = 0; i < rows.length; i += 10) {
      try {
        var res = await rest("kv_store?on_conflict=key", { method: "POST", prefer: "resolution=merge-duplicates,return=minimal", body: rows.slice(i, i + 10) });
        if (res.error) throw res.error;
      } catch (err) { log("Legacy upload failed", err); }
    }
  }

  async function kvStart(keys, intervalMs) {
    var remoteRows = [];
    try {
      var qpath = "kv_store?select=key,value";
      if (Array.isArray(keys) && keys.length) qpath += "&key=in.(" + keys.map(function(k){ return encodeURIComponent(k); }).join(",") + ")";
      var remoteRes = await rest(qpath);
      if (!remoteRes.error && Array.isArray(remoteRes.data)) remoteRows = remoteRes.data;
    } catch (e) {}
    var first = await kvPullKeys(keys);
    if (first.changed.length) notify(first.changed);
    await kvPushLocalMissing(remoteRows);
    var second = await kvPullKeys(keys);
    if (second.changed.length) notify(second.changed);
    try {
      if (client && client.channel) {
        var ch = client.channel("kv-store-changes")
          .on("postgres_changes", { event: "*", schema: "public", table: "kv_store" }, function (payload) {
            var row = (payload && (payload.new || payload.old)) || {};
            var key = row.key ? String(row.key) : "";
            if (key) kvPullKeys([key]).then(function (result) { if (result.changed.length) notify(result.changed); });
            else kvPullKeys(keys).then(function (result) { if (result.changed.length) notify(result.changed); });
          })
          .subscribe();
        window.__drmKvChannel = ch;
      }
    } catch (err) { log("Realtime unavailable", err); }
    setInterval(function () {
      if (document.hidden) return;
      if (Date.now() - kvLastPushAt < 1500) return;
      kvPullKeys(keys).then(function (result) { if (result.changed.length) notify(result.changed); });
    }, intervalMs || 3000);
  }

  /* ── 8. Public API ────────────────────────────────────────────────────── */
  async function startAutoSync(options) {
    await init();
    if (!enabled) return false;
    var opts = options || {};
    if (started) return true;
    started = true;
    onChangeCb = typeof opts.onChange === "function" ? opts.onChange : null;
    pollIntervalMs = Math.max(800, Number(opts.intervalMs || 2500));
    var m = await detectMode();

    if (m !== "tables") {
      // ── legacy single-table mode ──
      if (Object.keys(pending).length) {
        var snapshot = {};
        Object.keys(pending).forEach(function (k) { snapshot[k] = pending[k]; delete pending[k]; });
        try { await kvPushSnapshot(snapshot); } catch (e) {}
      }
      await kvStart(Array.isArray(opts.keys) ? opts.keys : null, Number(opts.intervalMs || 3000));
      return true;
    }

    // ── section-table mode ──
    // First run after the SQL is installed: bring the old kv_store blob into
    // the new section tables (one-time, recorded by a marker row in kv_store).
    var migrating = await legacyMigrationPending();
    if (migrating) await adoptLegacyValues();

    // Pull remote sections; onSlice notifies as each slice lands so pages can
    // render live data progressively instead of waiting for every table.
    var initialChanged = await pullAllTables({
      onSlice: function (list) { notify(list); }
    });
    if (initialChanged.length) notify(initialChanged);

    // Upload local-only data (and anything adopted from kv_store above).
    await pushLocalKeys();
    if (migrating) await markLegacyMigrated();

    var secondChanged = await pullAllTables({});
    if (secondChanged.length) notify(secondChanged);

    if (pendingUserRefresh) { var em = pendingUserEmail; pendingUserRefresh = false; try { await pullUserScoped(em, true); } catch (e) {} }

    subscribe();
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) schedulePoll(120);
    });
    window.addEventListener("focus", function () {
      if (!document.hidden) schedulePoll(120);
    });
    window.addEventListener("online", function () {
      schedulePoll(120);
    });
    schedulePoll(600);
    return true;
  }

  async function pullKeys(keys) {
    await init();
    if (!enabled) return { ok: false, changed: [] };
    var m = await detectMode();
    if (m !== "tables") return kvPullKeys(keys);
    try { await loadTombstones(true); } catch (e) {}
    var changed = [];
    var list = Array.isArray(keys) ? keys.map(function (k) { return String(k); }) : listLocalKeys();
    for (var i = 0; i < list.length; i++) {
      var p = parseKey(list[i]);
      if (!p) continue;
      var res = await pullScope(p.base, p.scope, p.spec, {});
      res.forEach(function (k) { if (changed.indexOf(k) === -1) changed.push(k); });
    }
    if (changed.length) notify(changed);
    return { ok: true, changed: changed };
  }

  async function pullAll() {
    await init();
    if (!enabled) return { ok: false, changed: [] };
    var m = await detectMode();
    if (m !== "tables") return kvPullKeys(null);
    var changed = await pullAllTables({});
    if (changed.length) notify(changed);
    return { ok: true, changed: changed };
  }

  /* Permanently delete rows from a section and remember them as tombstones so
     stale tabs/devices can never re-upload them. Works for arrays and docs. */
  async function tombstoneDelete(actualKey, ids) {
    var p = parseKey(actualKey);
    if (!p) return { ok: false };
    var list = (Array.isArray(ids) ? ids : [ids]).map(function (id) { return String(id); }).filter(function (id) { return id !== "" && id !== "undefined" && id !== "null"; });
    if (!list.length) return { ok: true, ids: [] };
    var when = new Date().toISOString();
    // Record in memory immediately (before any await) so a concurrent pull in
    // this tab already hides the deleted rows before the network round-trip.
    list.forEach(function (id) { tombSet(p.table, p.scope, id, when); });
    saveLocalTombstones();
    // Update local cache first (synchronous) for instant UI consistency.
    var local = readLocal(actualKey);
    if (local.exists) {
      if (p.spec.kind === "array" && Array.isArray(local.value)) {
        var nextArr = local.value.filter(function (item) { return list.indexOf(String(idForValue(p.spec, item))) === -1; });
        if (nextArr.length !== local.value.length) setLocalIfChanged(actualKey, nextArr);
      } else if (p.spec.kind === "map" && local.value && typeof local.value === "object" && !Array.isArray(local.value)) {
        var nextMap = {};
        var mapChanged = false;
        Object.keys(local.value).forEach(function (k) {
          if (list.indexOf(String(k)) !== -1) { mapChanged = true; return; }
          nextMap[k] = local.value[k];
        });
        if (mapChanged) setLocalIfChanged(actualKey, nextMap);
      } else if (p.spec.kind === "doc" && list.indexOf(String(p.spec.id || "current")) !== -1) {
        try { localStorage.removeItem(actualKey); } catch (e) {}
      }
    }
    var prevKnown = getKnown(actualKey);
    var nextKnown = {};
    Object.keys(prevKnown).forEach(function (id) {
      if (list.indexOf(String(id)) === -1) nextKnown[id] = prevKnown[id];
    });
    setKnown(actualKey, nextKnown);
    await init();
    try {
      var m = await detectMode();
      if (m === "tables") {
        await loadTombstones(true);
        await recordTombstones(p.table, p.scope, list, true);
        var inList = list.map(function (id) { return encodeURIComponent(id); }).join(",");
        var delRes = await rest(p.table + "?scope=eq." + encodeURIComponent(p.scope) + "&id=in.(" + inList + ")", { method: "DELETE", prefer: "return=minimal" });
        if (delRes && delRes.error) throw delRes.error;
        return { ok: true, ids: list };
      }
    } catch (e) {
      log("Remote delete failed (" + p.table + ")", e && e.message ? e.message : e);
    }
    return { ok: true, ids: list };
  }

  async function clearTombstones(actualKey, ids) {
    await init();
    var p = parseKey(actualKey);
    if (!p) return { ok: false };
    var list = (Array.isArray(ids) ? ids : [ids]).map(function (id) { return String(id); }).filter(Boolean);
    if (!list.length) return { ok: true };
    list.forEach(function (id) {
      var byScope = tombstones[p.table];
      if (byScope && byScope[p.scope]) delete byScope[p.scope][id];
    });
    saveLocalTombstones();
    try {
      var m = await detectMode();
      if (m === "tables") {
        var inKeys = list.map(function (id) { return encodeURIComponent(tombKeyFor(p.table, p.scope, id)); }).join(",");
        await rest("kv_store?key=in.(" + inKeys + ")", { method: "DELETE", prefer: "return=minimal" });
      }
    } catch (e) {}
    return { ok: true };
  }

  window.DRM_BACKEND = {
    init: init,
    isEnabled: isEnabled,
    queuePush: queuePush,
    flushPush: flushPush,
    pullKeys: pullKeys,
    pullAll: pullAll,
    startAutoSync: startAutoSync,
    getClient: getClient,
    getMode: getMode,
    tombstoneDelete: tombstoneDelete,
    clearTombstones: clearTombstones,
    // exports for tests / debugging
    _tables: TABLES,
    _localOnly: LOCAL_ONLY,
    _mergeValues: mergeValues,
    _unionValue: unionValue
  };
})();
