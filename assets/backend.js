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
    "dollarama-preview-account-blocks": { table: "account_blocks", kind: "map" },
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
    /* Company-wide dashboard settings, audit log, coupons, categories, reports,
       product overrides and the company gate password hash. Stored as a second
       document in the commissions table so every admin device shares it. */
    "dollarama-preview-company-config": { table: "commissions", kind: "doc", id: "company-config" },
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
  function idsForValue(spec, value) {
    var ids = {};
    rowsForValue(spec, value).forEach(function (row) { ids[String(row.id)] = true; });
    return ids;
  }
  function rememberLocalIds(actualKey, value) {
    var p = parseKey(actualKey);
    if (!p) return;
    if (p.spec.kind === "doc") return;
    localIds[actualKey] = idsForValue(p.spec, value);
  }
  function bumpSliceRev(actualKey, table) {
    revCounter += 1;
    if (actualKey) sliceRev[actualKey] = revCounter;
    var t = table;
    if (!t) {
      var p = parseKey(actualKey);
      if (p) t = p.spec.table;
    }
    if (t) tableRev[t] = revCounter;
  }
  var lastStorageReportAt = 0;
  function reportStorageError(key, error) {
    if (Date.now() - lastStorageReportAt < 8000) return;
    lastStorageReportAt = Date.now();
    try {
      if (typeof window !== "undefined" && window.dispatchEvent) {
        window.dispatchEvent(new CustomEvent("drm:storage-error", { detail: { key: key, error: error && error.message ? error.message : String(error || "") } }));
      }
    } catch (e) {}
  }
  function writeLocal(actualKey, value) {
    try {
      localStorage.setItem(actualKey, JSON.stringify(value === undefined ? null : value));
      rememberLocalIds(actualKey, value);
      bumpSliceRev(actualKey);
      return true;
    } catch (e) { reportStorageError(actualKey, e); return false; }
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

  /* Signature of a remotely stored row: a compact hash of data + list position.
     Hashing keeps drm-sync-meta small (previously the whole row payload was
     duplicated there, which doubled large sections and pushed browsers over
     their localStorage quota). Including the position means unshifting a new
     item (which shifts every later item's sort) re-upserts those rows too, so
     other devices order the list right. */
  function sigHash(value) {
    return "h:" + hashString(stableStringify(value));
  }
  function rowSig(data, sort) {
    return sigHash(data) + "@" + String(Number(sort) || 0);
  }
  /* Compact signatures look like "h:h<hex>" (sigHash). Older drm-sync-meta
     entries stored the full stable JSON of the row; hash those on the fly too
     so conflict resolution still works even if a map was not migrated yet. */
  function compactSig(value) {
    var s = String(value === undefined || value === null ? "" : value).replace(/@-?\d+$/, "");
    if (!s) return null;
    if (/^h:h[0-9a-f]+$/.test(s)) return s;
    return "h:" + hashString(s);
  }
  function isCompactRowSig(value) {
    return /^h:h[0-9a-f]+@-?\d+$/.test(String(value || ""));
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
  function unionValue(spec, remoteValue, localValue, localExists, prevKnown, pendingDeletes) {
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
      // Drop remote keys that were explicitly deleted locally (pending delete).
      Object.keys(rv).forEach(function (k) {
        if (Object.prototype.hasOwnProperty.call(lv, k)) return;
        if (pendingDeletes && pendingDeletes[k]) { delete out[k]; return; }
        // If local never knew this key existed, keep remote.
      });
      // For conflicting map entries (both objects with timestamps and primitives
      // like order_status_global), prefer newer timestamp; otherwise use prevKnown
      // so a stale remote pull cannot revert a pending local admin edit.
      Object.keys(rv).forEach(function (k) {
        if (!Object.prototype.hasOwnProperty.call(lv, k)) return;
        if (pendingDeletes && pendingDeletes[k]) { delete out[k]; return; }
        var localStamp = itemStamp(lv[k]);
        var remoteStamp = itemStamp(rv[k]);
        if (localStamp > remoteStamp) { out[k] = lv[k]; return; }
        if (remoteStamp > localStamp) { out[k] = rv[k]; return; }
        var localSig = stableStringify(lv[k]);
        var remoteSig = stableStringify(rv[k]);
        if (localSig === remoteSig) { out[k] = lv[k]; return; }
        var prevSig = prevKnown && Object.prototype.hasOwnProperty.call(prevKnown, k)
          ? compactSig(prevKnown[k])
          : null;
        if (prevSig === null) {
          out[k] = rv[k];
        } else if (sigHash(lv[k]) === prevSig) {
          // Local is untouched old remote value -> accept remote update.
          out[k] = rv[k];
        } else if (sigHash(rv[k]) === prevSig) {
          // Remote unchanged, local edited -> keep local so the edit can be pushed.
          out[k] = lv[k];
        } else {
          // Both sides changed without timestamps: keep local.
          out[k] = lv[k];
        }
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
      if (pendingDeletes && pendingDeletes[id]) return; // explicit local delete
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
        ? compactSig(prevKnown[id])
        : null;
      if (prevSig === null) {
        // Never synced this id before: remote is the shared source of truth.
        byId[id] = remoteItem;
      } else if (sigHash(item) === prevSig) {
        // Local is an untouched copy of the old remote row -> accept the remote update.
        byId[id] = remoteItem;
      } else if (sigHash(remoteItem) === prevSig) {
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
      // Drop any previously failed loader tag so a later retry can actually
      // re-request the script (an errored script tag never fires load again).
      var existing = document.querySelector('script[data-drm-supabase="1"]');
      if (existing) { try { existing.remove(); } catch (e) {} }
      var s = document.createElement("script");
      s.src = src;
      s.async = true;
      s.defer = true;
      s.setAttribute("data-drm-supabase", "1");
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        try { s.remove(); } catch (e) {}
        reject(new Error("Supabase script timed out"));
      }, 10000);
      s.onload = function () {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      s.onerror = function () {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { s.remove(); } catch (e) {}
        reject(new Error("Supabase script failed"));
      };
      document.head.appendChild(s);
    });
  }

  function getClient() { return client; }
  function isEnabled() { return !!enabled; }
  function getMode() { return mode; }

  var backendRestricted = false;
  var lastRestrictedLogAt = 0;
  function noteBackendRestricted(message, status) {
    var was = backendRestricted;
    backendRestricted = true;
    var now = Date.now();
    if (now - lastRestrictedLogAt > 60000) {
      lastRestrictedLogAt = now;
      log("Supabase project is restricted (HTTP " + status + "): " + message);
      log("Data cannot sync between devices until the Supabase project owner restores the project (plan/spend cap/egress quota). Local data is kept and will sync automatically once restored.");
    }
    if (!was) {
      try { window.dispatchEvent(new CustomEvent("drm:backend-status", { detail: { restricted: true, status: status || 0, message: message || "" } })); } catch (e) {}
    }
  }
  function clearBackendRestricted() {
    if (!backendRestricted) return;
    backendRestricted = false;
    lastRestrictedLogAt = 0;
    try { window.dispatchEvent(new CustomEvent("drm:backend-status", { detail: { restricted: false, status: 200, message: "" } })); } catch (e) {}
  }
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
    // Never let a stalled connection hang bootstrap/pull/flush forever while
    // offline or on a flaky network: time out and let the normal retry logic run.
    var isWrite = options.method && options.method !== "GET";
    var timeoutMs = Number(options.timeoutMs) || (isWrite ? 30000 : 15000);
    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { try { controller.abort(); } catch (e) {} }, timeoutMs) : null;
    var res;
    var bodyText = options.body !== undefined ? JSON.stringify(options.body) : undefined;
    var fetchOptions = {
      method: options.method || "GET",
      headers: headers,
      body: bodyText,
      signal: controller ? controller.signal : undefined
    };
    // Small writes can outlive the page that queued them (e.g. creating an
    // account and immediately redirecting). Fetch keepalive lets the request
    // finish during navigation; larger payloads use a normal request.
    if (options.keepalive && bodyText && bodyText.length < 60000) fetchOptions.keepalive = true;
    try {
      res = await fetch(base + "/rest/v1/" + path, fetchOptions);
    } catch (err) {
      if (timer) clearTimeout(timer);
      if (err && (err.name === "AbortError" || /aborted|timeout/i.test(String(err.message || "")))) {
        return { data: null, error: { message: "Request timed out", code: "TIMEOUT", status: 0, details: null } };
      }
      throw err;
    }
    if (timer) clearTimeout(timer);
    var data = null;
    if (res.status !== 204 && res.status !== 205) {
      try { data = await res.json(); } catch (e) { data = null; }
    }
    if (!res.ok) {
      var msg = (data && (data.message || data.error || data.msg)) || ("HTTP " + res.status);
      if (res.status === 402 || /exceed_egress_quota|restricted due to/i.test(String(msg))) noteBackendRestricted(msg, res.status);
      return { data: null, error: { message: msg, code: data && data.code, status: res.status, details: data && data.details } };
    }
    clearBackendRestricted();
    return { data: data, error: null, status: res.status };
  }

  var SUPABASE_SCRIPT = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js";
  var clientLoadAttemptAt = 0;
  function initClientFromWindow() {
    if (!enabled) return null;
    if (window.supabase && window.supabase.createClient) {
      if (!client) {
        client = window.supabase.createClient(url, anonKey, {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
        });
        log("Supabase connected (REST + realtime client).");
        // If the client became available after bootstrap already finished,
        // start the realtime subscription now instead of waiting for a reload.
        if (started && bootstrapDone) subscribe();
      }
      return client;
    }
    client = null;
    log("Supabase JS client unavailable; using REST sync only.");
    return null;
  }
  async function init() {
    if (ready) {
      // If the CDN script failed to load while offline, retry it later once
      // connectivity is back (REST sync works regardless). Throttle retries so
      // a queued push does not re-request the CDN every couple of seconds.
      if (!client && enabled && navigator.onLine !== false && Date.now() - clientLoadAttemptAt > 30000) {
        clientLoadAttemptAt = Date.now();
        try {
          await loadScript(SUPABASE_SCRIPT);
          initClientFromWindow();
        } catch (e) {}
      }
      return ready;
    }
    ready = (async function () {
      if (!enabled) {
        log("Supabase config missing. Using localStorage only.");
        return null;
      }
      // Data sync uses direct REST (works even when supabase-js CDN is blocked).
      // The JS client is optional and only used for realtime subscriptions.
      try {
        clientLoadAttemptAt = Date.now();
        await loadScript(SUPABASE_SCRIPT);
        return initClientFromWindow();
      } catch (err) {
        client = null;
        log("Supabase JS client unavailable; using REST sync only.", err);
      }
      return null;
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
      var err = res.error;
      var missingTable = err.status === 404 || err.code === "42P01" || err.code === "PGRST205" || /does not exist|could not find the table/i.test(String(err.message || ""));
      if (missingTable) {
        log("Section tables not found (" + (err.code || err.message || "missing") + "). Using kv_store fallback.");
        mode = "kv";
        return mode;
      }
      // Network failures, quota/spend-cap restrictions and temporary 5xx
      // responses must NOT switch us to the legacy kv_store path; otherwise a
      // device that opens while offline/restricted would never sync the section
      // tables again after reconnecting. Keep mode unknown and retry later.
      log("Backend temporarily unavailable (" + (err.status || err.message || "error") + "). Will retry.");
      return "unknown";
    } catch (e) {
      log("Backend unreachable. Will retry.");
      return "unknown";
    }
  }

  /* ── 5. Table mode: state + push ──────────────────────────────────────── */
  var known = {};            // actualKey -> { id: stableStringify(data) } as last seen remotely/confirmed
  var pending = {};          // actualKey -> value waiting to be pushed
  // Revisions let an in-flight pull detect that this device (or another tab)
  // changed the same slice/table while the request was on the wire. A stale
  // snapshot must never overwrite newer local edits or confirmed remote state.
  var sliceRev = {};         // actualKey -> revision number
  var tableRev = {};         // table name -> revision number
  var revCounter = 0;
  // Ids that were present in this device's local cache and then intentionally
  // removed by a UI write (D.write -> queuePush). Only these may be deleted
  // remotely; a stale/partial cache must never infer deletes from absence.
  var PENDING_DELETES_KEY = "drm-sync-pending-deletes";
  var pendingDeleteIds = {}; // actualKey -> { id: true }
  var localIds = {};         // actualKey -> { id: true } snapshot of local value
  try {
    var _pdel = JSON.parse(localStorage.getItem(PENDING_DELETES_KEY) || "{}");
    if (_pdel && typeof _pdel === "object") pendingDeleteIds = _pdel;
  } catch (e) { pendingDeleteIds = {}; }
  function savePendingDeleteIds() {
    try {
      if (Object.keys(pendingDeleteIds).length) localStorage.setItem(PENDING_DELETES_KEY, JSON.stringify(pendingDeleteIds));
      else localStorage.removeItem(PENDING_DELETES_KEY);
    } catch (e) {}
  }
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
  var bootstrapDone = false;
  var bootstrapBusy = null;
  var bootstrapRetryTimer = null;
  var bootstrapRetryDelay = 1000;
  var lastReconcileAt = 0;
  var pullTimers = {};
  var lastPullFinishedAt = 0;
  var META_PREFIX = "drm-sync-meta::"; // persisted "known remote" ids/hashes per key
  var RECONCILE_MS = 15 * 60 * 1000; // full re-check for out-of-band deletes

  function loadKnown(actualKey) {
    try {
      var raw = localStorage.getItem(META_PREFIX + actualKey);
      if (raw !== null) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          // Older versions stored the full stable JSON of each remote row in
          // drm-sync-meta (doubling every large section). Convert those entries
          // to compact hashes in place so existing browsers reclaim the space.
          var migrated = {};
          var changed = false;
          Object.keys(parsed).forEach(function (id) {
            var value = String(parsed[id] === undefined || parsed[id] === null ? "" : parsed[id]);
            if (isCompactRowSig(value)) { migrated[id] = value; return; }
            var at = value.match(/@(-?\d+)$/);
            var body = at ? value.slice(0, at.index) : value;
            migrated[id] = "h:" + hashString(body) + "@" + (at ? at[1] : "0");
            changed = true;
          });
          if (changed) {
            try {
              if (Object.keys(migrated).length) localStorage.setItem(META_PREFIX + actualKey, JSON.stringify(migrated));
              else localStorage.removeItem(META_PREFIX + actualKey);
            } catch (e2) { /* quota: keep memory copy, retry on next save */ }
          }
          return migrated;
        }
      }
    } catch (e) {}
    return {};
  }
  function saveKnown(actualKey, map) {
    try {
      if (!map || !Object.keys(map).length) localStorage.removeItem(META_PREFIX + actualKey);
      else localStorage.setItem(META_PREFIX + actualKey, JSON.stringify(map));
    } catch (e) { reportStorageError(META_PREFIX + actualKey, e); }
  }
  function getKnown(actualKey) {
    if (!Object.prototype.hasOwnProperty.call(known, actualKey)) known[actualKey] = loadKnown(actualKey);
    return known[actualKey];
  }
  function setKnown(actualKey, map) {
    known[actualKey] = map || {};
    saveKnown(actualKey, known[actualKey]);
    bumpSliceRev(actualKey);
  }

  /* Seed local-id snapshots from whatever is already cached so the first
     queuePush after a reload still knows which ids were on this device. */
  try {
    for (var li = 0; li < localStorage.length; li++) {
      var lk = localStorage.key(li);
      if (!lk || LOCAL_ONLY[lk]) continue;
      var lp = parseKey(lk);
      if (!lp) continue;
      var ll = readLocal(lk);
      if (ll.exists) rememberLocalIds(lk, ll.value);
    }
  } catch (e) {}

  /* Per-slice incremental-pull cursors (max updated_at seen). Stored locally
     only, so reloads/page changes fetch just rows changed since the last sync
     instead of re-downloading every table on every poll. */
  var CURSOR_PREFIX = "drm-sync-cursor::";
  function loadStoredCursor(cursorKey) {
    try { return localStorage.getItem(CURSOR_PREFIX + cursorKey) || ""; } catch (e) { return ""; }
  }
  function saveStoredCursor(cursorKey, value) {
    try {
      if (value) localStorage.setItem(CURSOR_PREFIX + cursorKey, String(value));
      else localStorage.removeItem(CURSOR_PREFIX + cursorKey);
    } catch (e) {}
  }
  function recordMaxCursor(cursorKey, rows) {
    if (!rows || !rows.length) return;
    var max = "";
    for (var i = 0; i < rows.length; i++) {
      var t = rows[i] && rows[i].updated_at ? String(rows[i].updated_at) : "";
      if (t && t > max) max = t;
    }
    if (max) {
      var prev = loadStoredCursor(cursorKey);
      if (!prev || max > prev) saveStoredCursor(cursorKey, max);
    }
  }

  /* ── Deletion tombstones ────────────────────────────────────────────────
     Deleted rows are remembered in kv_store (__drm_tombstones__*) so a stale
     tab/device that still has the old row cached can never upload it back and
     every device filters it out on pull. */
  var TOMBSTONE_PREFIX = "__drm_tombstones__";
  var TOMBSTONE_LOCAL_KEY = "drm-sync-tombstones";
  var tombstones = {}; // table -> scope -> id -> deletedAt
  var tombstonesLoaded = false;
  var tombstonesFetchedAt = 0;
  var TOMBSTONE_REFRESH_MS = 5 * 60 * 1000;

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
    if (tombstonesLoaded && !force && Date.now() - tombstonesFetchedAt < TOMBSTONE_REFRESH_MS) return tombstones;
    try {
      var res = await rest("kv_store?select=key,value&key=like." + encodeURIComponent(TOMBSTONE_PREFIX + "*"));
      if (res && res.error) throw res.error;
      // Tombstones are permanent (except explicit clearTombstones), so local
      // entries are kept and remote entries merged in. Skip entries that have
      // an offline-queued clear (e.g. re-registration after an admin delete).
      var pendingClears = {};
      readPendingTombstoneOps().forEach(function (op) {
        if (op && op.op === "clear") (op.ids || []).forEach(function (id) {
          pendingClears[String(op.table) + "::" + String(op.scope || "") + "::" + String(id)] = true;
        });
      });
      ((res && res.data) || []).forEach(function (row) {
        var v = row && row.value;
        if (!v || typeof v !== "object" || !v.table || v.id === undefined || v.id === null) return;
        var scope = v.scope === undefined || v.scope === null ? "" : String(v.scope);
        var tableName = String(v.table);
        var id = String(v.id);
        if (v.cleared) {
          // A row was explicitly re-added on another device: remove the local
          // tombstone too so this device stops filtering it out.
          var byScope = tombstones[tableName];
          if (byScope && byScope[scope]) delete byScope[scope][id];
          return;
        }
        if (pendingClears[tableName + "::" + scope + "::" + id]) return;
        tombSet(tableName, scope, id, v.deletedAt);
      });
      tombstonesLoaded = true;
      tombstonesFetchedAt = Date.now();
      saveLocalTombstones();
    } catch (e) { /* keep whatever tombstones we already know */ }
    return tombstones;
  }
  /* Another tab changed the shared tombstone cache (e.g. cleared tombstones
     after re-adding products). Replace this tab's in-memory copy so it never
     re-saves stale tombstones or keeps filtering re-added rows. */
  function reloadLocalTombstones(raw) {
    var parsed = {};
    try { parsed = raw ? JSON.parse(raw) : {}; } catch (e) { parsed = {}; }
    tombstones = {};
    if (parsed && typeof parsed === "object") {
      Object.keys(parsed).forEach(function (table) {
        var byScope = parsed[table];
        if (!byScope || typeof byScope !== "object") return;
        Object.keys(byScope).forEach(function (scope) {
          var byId = byScope[scope];
          if (!byId || typeof byId !== "object") return;
          Object.keys(byId).forEach(function (id) { tombSet(table, scope, id, byId[id]); });
        });
      });
    }
    revCounter += 1;
    Object.keys(TABLE_BASES).forEach(function (t) { tableRev[t] = revCounter; });
  }

  async function recordTombstones(table, scope, ids, force, strict) {
    var when = new Date().toISOString();
    var list = [];
    (Array.isArray(ids) ? ids : [ids]).forEach(function (id) {
      if (id === undefined || id === null || id === "") return;
      var key = String(id);
      if ((force || !tombGet(table, scope, key)) && list.indexOf(key) === -1) list.push(key);
      tombSet(table, scope, key, when);
    });
    saveLocalTombstones();
    if (table) { revCounter += 1; tableRev[String(table)] = revCounter; }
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
    } catch (e) {
      log("Tombstone save failed (" + table + ")", e && e.message ? e.message : e);
      if (strict) throw e;
    }
  }

  /* Offline-durable tombstone operations. Deletes/clears attempted while the
     backend is unreachable are retried before any queued push so a stale
     remote row or tombstone can never undo the action once we reconnect. */
  var TOMBSTONE_PENDING_KEY = "drm-sync-tombstone-pending";
  function readPendingTombstoneOps() {
    try {
      var list = JSON.parse(localStorage.getItem(TOMBSTONE_PENDING_KEY) || "[]");
      return Array.isArray(list) ? list : [];
    } catch (e) { return []; }
  }
  function writePendingTombstoneOps(list) {
    try {
      if (!list.length) localStorage.removeItem(TOMBSTONE_PENDING_KEY);
      else localStorage.setItem(TOMBSTONE_PENDING_KEY, JSON.stringify(list));
    } catch (e) {}
  }
  function queuePendingTombstoneOp(op) {
    if (!op || !op.table || !Array.isArray(op.ids) || !op.ids.length) return;
    var list = readPendingTombstoneOps();
    var sig = JSON.stringify([op.op, op.table, String(op.scope || ""), op.ids.map(String).sort()]);
    var exists = list.some(function (x) {
      return JSON.stringify([x.op, x.table, String(x.scope || ""), (x.ids || []).map(String).sort()]) === sig;
    });
    if (!exists) {
      list.push({ op: op.op, table: op.table, scope: String(op.scope || ""), ids: op.ids.map(String) });
      writePendingTombstoneOps(list);
    }
  }
  var tombstoneFlushBusy = null;
  function flushPendingTombstoneOps() {
    if (tombstoneFlushBusy) return tombstoneFlushBusy;
    tombstoneFlushBusy = (async function () {
      var list = readPendingTombstoneOps();
      if (!list.length) return;
      var m = await detectMode();
      if (m !== "tables") return;
      function opSig(op) {
        return JSON.stringify([op.op, op.table, String(op.scope || ""), (op.ids || []).map(String).sort()]);
      }
      var succeeded = {};
      for (var i = 0; i < list.length; i++) {
        var op = list[i];
        try {
          if (op.op === "delete") {
            await recordTombstones(op.table, op.scope, op.ids, true, true);
            for (var d = 0; d < op.ids.length; d += 40) {
              var delChunk = op.ids.slice(d, d + 40);
              var inList = delChunk.map(function (id) { return encodeURIComponent(id); }).join(",");
              var delRes = await rest(op.table + "?scope=eq." + encodeURIComponent(op.scope) + "&id=in.(" + inList + ")", { method: "DELETE", prefer: "return=minimal" });
              if (delRes && delRes.error) throw delRes.error;
            }
          } else if (op.op === "clear") {
            var clearedAt = new Date().toISOString();
            for (var c = 0; c < op.ids.length; c += 40) {
              var clrChunk = op.ids.slice(c, c + 40);
              var clearRows = clrChunk.map(function (id) {
                return {
                  key: tombKeyFor(op.table, op.scope, id),
                  value: { table: String(op.table), scope: String(op.scope || ""), id: String(id), deletedAt: clearedAt, clearedAt: clearedAt, cleared: true },
                  updated_at: clearedAt
                };
              });
              // Upsert a "cleared" marker (instead of deleting the row) so other
              // devices that cached the old tombstone also drop it on their next
              // tombstone refresh.
              var clrRes = await rest("kv_store?on_conflict=key", { method: "POST", prefer: "resolution=merge-duplicates,return=minimal", body: clearRows });
              if (clrRes && clrRes.error) throw clrRes.error;
            }
          } else if (op.op === "remove") {
            // One-off row removal (no tombstone): the row disappears remotely,
            // but a later legitimate row with the same id can still be synced.
            for (var r = 0; r < op.ids.length; r += 40) {
              var remChunk = op.ids.slice(r, r + 40);
              var remIn = remChunk.map(function (id) { return encodeURIComponent(id); }).join(",");
              var remRes = await rest(op.table + "?scope=eq." + encodeURIComponent(op.scope) + "&id=in.(" + remIn + ")", { method: "DELETE", prefer: "return=minimal" });
              if (remRes && remRes.error) throw remRes.error;
            }
          }
          succeeded[opSig(op)] = true;
        } catch (e) { /* leave this op queued for retry */ }
      }
      // Re-read instead of writing a stale snapshot: ops queued while this
      // flush was running (e.g. several cleanup deletes from one action) must
      // never be dropped. Only remove the ops that actually succeeded.
      var latest = readPendingTombstoneOps();
      var keep = latest.filter(function (op) { return !succeeded[opSig(op)]; });
      writePendingTombstoneOps(keep);
      // Removals that reached the server no longer need to be hidden from
      // pulls; future updates for the same ids (e.g. a new suspension) work.
      var removeCleared = false;
      latest.forEach(function (op) {
        if (op.op !== "remove" || !succeeded[opSig(op)]) return;
        (TABLE_BASES[op.table] || []).forEach(function (base) {
          var actualKey = actualKeyFor(base, op.scope);
          var dels = pendingDeleteIds[actualKey];
          if (!dels) return;
          (op.ids || []).forEach(function (id) {
            if (dels[String(id)]) { delete dels[String(id)]; removeCleared = true; }
          });
          if (!Object.keys(dels).length) delete pendingDeleteIds[actualKey];
        });
      });
      if (removeCleared) savePendingDeleteIds();
    })().catch(function () {}).then(function () { tombstoneFlushBusy = null; });
    return tombstoneFlushBusy;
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
      delete localIds[actualKey];
      bumpSliceRev(actualKey);
      return { local: { exists: false, value: undefined }, changed: true };
    }
    writeLocal(actualKey, stripped.value);
    return { local: { exists: true, value: stripped.value }, changed: true };
  }

  /* The server returned a row that this device still has a local tombstone for.
     Ask the server whether that tombstone is still active: an explicit
     clearTombstones() stores a cleared marker (or removes the row entirely).
     If it was cleared, drop the local tombstone so re-added products/accounts
     show up on other devices immediately. When the tombstone is still active
     (stale device tried to resurrect a deleted row) keep filtering it out. */
  async function reconcileTombstonedRows(table, rows, defaultScope) {
    var keys = [];
    var seen = {};
    (rows || []).forEach(function (row) {
      var scope = row && row.scope !== undefined && row.scope !== null ? String(row.scope) : String(defaultScope || "");
      var id = row && row.id !== undefined && row.id !== null ? String(row.id) : "";
      if (!id) return;
      if (!tombGet(table, scope, id)) return;
      var key = tombKeyFor(table, scope, id);
      if (seen[key]) return;
      seen[key] = true;
      keys.push(key);
    });
    if (!keys.length) return false;
    var clearedAny = false;
    try {
      for (var i = 0; i < keys.length; i += 40) {
        var chunk = keys.slice(i, i + 40);
        var inKeys = chunk.map(function (k) { return encodeURIComponent(k); }).join(",");
        var res = await rest("kv_store?select=key,value&key=in.(" + inKeys + ")");
        if (!res || res.error || !Array.isArray(res.data)) continue;
        var remoteByKey = {};
        res.data.forEach(function (r) { if (r && r.key) remoteByKey[String(r.key)] = r.value; });
        chunk.forEach(function (key) {
          var parts = key.split("::");
          var scope, id;
          try {
            scope = decodeURIComponent(parts[1] || "");
            id = decodeURIComponent(parts[2] || "");
          } catch (e) { return; }
          var v = remoteByKey[key];
          if (!v || v.cleared) {
            var byScope = tombstones[table];
            if (byScope && byScope[scope]) delete byScope[scope][id];
            clearedAny = true;
          }
        });
      }
    } catch (e) {}
    if (clearedAny) saveLocalTombstones();
    return clearedAny;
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
    var p = parseKey(actualKey);
    if (p && p.spec.kind !== "doc") {
      var beforeIds = localIds[actualKey] || getKnown(actualKey) || {};
      var afterIds = idsForValue(p.spec, value);
      var dels = pendingDeleteIds[actualKey] || {};
      Object.keys(beforeIds).forEach(function (id) {
        if (!afterIds[id] && !tombGet(p.spec.table, p.scope, id)) dels[id] = true;
      });
      Object.keys(dels).forEach(function (id) { if (afterIds[id]) delete dels[id]; });
      if (Object.keys(dels).length) pendingDeleteIds[actualKey] = dels;
      else delete pendingDeleteIds[actualKey];
      savePendingDeleteIds();
      localIds[actualKey] = afterIds;
    }
    bumpSliceRev(actualKey, p ? p.spec.table : "");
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
    var allowDeletes = pendingDeleteIds[actualKey] || {};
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
    // Only ids that were explicitly removed by a local UI write may be
    // deleted remotely. A stale/partial cache missing rows must never delete
    // them (the next pull restores them instead).
    Object.keys(prev).forEach(function (id) {
      if (!Object.prototype.hasOwnProperty.call(next, id) && allowDeletes[id]) deletes.push(id);
    });
    if (!upserts.length && !deletes.length) {
      var noopKnown = Object.assign({}, prev);
      Object.keys(noopKnown).forEach(function (id) {
        if (!Object.prototype.hasOwnProperty.call(next, id) || tombGet(spec.table, p.scope, id)) delete noopKnown[id];
      });
      setKnown(actualKey, noopKnown);
      return;
    }

    // Upsert in byte-bounded batches (some rows carry proof-of-payment images).
    var batch = [];
    var batchBytes = 0;
    async function sendBatch() {
      if (!batch.length) return;
      var sending = batch;
      batch = [];
      batchBytes = 0;
      var res = await rest(spec.table + "?on_conflict=scope,id", { method: "POST", prefer: "resolution=merge-duplicates,return=minimal", body: sending, keepalive: true });
      if (res && res.error) throw res.error;
    }
    for (var i = 0; i < upserts.length; i++) {
      var row = upserts[i];
      var size = byteSize(row);
      if (batch.length && (batchBytes + size > 900000 || batch.length >= 100)) await sendBatch();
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
    // Merge our confirmed rows into the latest known map (another tab may have
    // refreshed it while our requests were in flight) and drop deleted ids.
    var freshKnown = Object.assign({}, getKnown(actualKey));
    deletes.forEach(function (id) { delete freshKnown[id]; });
    Object.keys(next).forEach(function (id) { freshKnown[id] = next[id]; });
    Object.keys(freshKnown).forEach(function (id) {
      if (tombGet(spec.table, p.scope, id)) delete freshKnown[id];
    });
    setKnown(actualKey, freshKnown);
    if (pendingDeleteIds[actualKey]) {
      deletes.forEach(function (id) { delete pendingDeleteIds[actualKey][id]; });
      if (!Object.keys(pendingDeleteIds[actualKey]).length) delete pendingDeleteIds[actualKey];
      savePendingDeleteIds();
    }
    if (spec.kind === "array" && deletes.length) await recordTombstones(spec.table, p.scope, deletes);
  }

  async function flushOnceTables(keys, snapshot) {
    var failed = [];
    try { await flushPendingTombstoneOps(); } catch (eT) {}
    try { await loadTombstones(false); } catch (e) {}
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      try {
        // Use the latest local value for this slice: a pull may have merged
        // newer remote rows (e.g. an admin reply) into localStorage after this
        // offline edit was queued. Pushing the older snapshot would treat those
        // newer rows as "missing" and delete/tombstone them.
        var latest = readLocal(k);
        var valueToPush = latest.exists ? latest.value : snapshot[k];
        await pushKey(k, valueToPush, false);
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
      } else if (m === "kv") {
        try { await kvPushSnapshot(snapshot); } catch (err) { failed = keys.slice(); log("kv push failed", err); }
      } else {
        // Backend offline / temporarily restricted: keep the local edit queued
        // and retry; do not misroute section rows into the legacy kv_store.
        failed = keys.slice();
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
  async function fetchRows(spec, scope, since) {
    var path = spec.table + "?select=id,data,sort,updated_at&scope=eq." + encodeURIComponent(scope);
    if (spec.kind === "doc") path += "&id=eq." + encodeURIComponent(spec.id || "current");
    if (since) path += "&updated_at=gt." + encodeURIComponent(since);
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
    var startRev = sliceRev[actualKey] || 0;
    var rows;
    try { rows = await fetchRows(spec, scope); }
    catch (err) {
      if (options.logErrors !== false) log("Pull failed for " + spec.table + " (" + scope + ")", err && err.message ? err.message : err);
      return changed;
    }
    // Discard a snapshot that raced with a local edit/push for this slice: the
    // stale response must never overwrite newer local data or confirmed known.
    if ((sliceRev[actualKey] || 0) !== startRev) return changed;
    // Full slice pull: remember how fresh this slice is so later polls can ask
    // only for rows changed after this point.
    recordMaxCursor(actualKey, rows);
    await reconcileTombstonedRows(spec.table, rows, scope);
    if ((sliceRev[actualKey] || 0) !== startRev) return changed;
    var pendingDel = pendingDeleteIds[actualKey] || null;
    // Rows deleted on any device stay deleted even if a stale client re-uploaded them.
    rows = (rows || []).filter(function (row) {
      var id = String(row.id);
      if (tombGet(spec.table, scope, id)) return false;
      if (pendingDel && pendingDel[id]) return false;
      return true;
    });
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

    // Explicit local removals are tracked in pendingDeleteIds (from a UI write)
    // and pushed as deletes; a pull never deletes remote rows just because this
    // device's local cache is missing them.
    var remoteValue = remote.value;

    var remoteChanged = false;
    if (!local.exists) remoteChanged = true;
    else if (stableStringify(remoteValue) !== stableStringify(localValue)) remoteChanged = true;

    var unioned = unionValue(spec, remoteValue, localValue, local.exists || prevKnown !== null, prevKnown, pendingDeleteIds[actualKey] || null);
    setKnown(actualKey, remote.known);
    if (setLocalIfChanged(actualKey, unioned)) changed.push(actualKey);
    else if (remoteChanged || localTombChanged) changed.push(actualKey);
    return changed;
  }

  /* Merge only the rows that changed since the last cursor into the local
     cache. Keeps unchanged rows in place, inserts new rows at their sort
     position and updates known signatures without re-downloading the slice. */
  function applyDeltaRows(spec, localValue, rows) {
    if (spec.kind === "doc") {
      var docRow = rows[0];
      if (!docRow) return localValue;
      return docRow.data === undefined ? null : docRow.data;
    }
    if (spec.kind === "map") {
      var obj = (localValue && typeof localValue === "object" && !Array.isArray(localValue)) ? Object.assign({}, localValue) : {};
      rows.forEach(function (row) { obj[String(row.id)] = row.data; });
      return obj;
    }
    var arr = Array.isArray(localValue) ? localValue.slice() : [];
    rows.forEach(function (row) {
      var id = String(row.id);
      var at = -1;
      for (var i = 0; i < arr.length; i++) {
        if (String(idForValue(spec, arr[i])) === id) { at = i; break; }
      }
      if (at !== -1) arr.splice(at, 1);
      var pos = Number(row.sort);
      if (!isFinite(pos) || pos < 0) pos = arr.length;
      pos = Math.max(0, Math.min(arr.length, Math.round(pos)));
      arr.splice(pos, 0, row.data);
    });
    return arr;
  }

  function applyDeltaRowsToKey(actualKey, spec, scope, rows) {
    if (Object.prototype.hasOwnProperty.call(pending, actualKey)) return false;
    var local = readLocal(actualKey);
    var nextValue = applyDeltaRows(spec, local.value, rows);
    var changed = setLocalIfChanged(actualKey, nextValue);
    var nextKnown = Object.assign({}, getKnown(actualKey));
    rows.forEach(function (row) {
      nextKnown[String(row.id)] = rowSig(row.data, row.sort);
    });
    setKnown(actualKey, nextKnown);
    return changed;
  }

  async function pullScopeDelta(base, scope, spec, options) {
    options = options || {};
    var actualKey = actualKeyFor(base, scope);
    var cursorKey = actualKey;
    var changed = [];
    // Tombstoned rows disappear locally even if this delta has no other data.
    var localClean = cleanLocalTombstonedKey(actualKey, spec, scope);
    if (localClean.changed) changed.push(actualKey);
    var since = loadStoredCursor(cursorKey);
    if (!since) {
      var full = await pullScope(base, scope, spec, options);
      full.forEach(function (k) { if (changed.indexOf(k) === -1) changed.push(k); });
      return changed;
    }
    // If this device has no cached copy for the slice, do a full pull instead
    // of applying a partial delta to an empty local value.
    if (!localClean.local.exists) {
      var full2 = await pullScope(base, scope, spec, options);
      full2.forEach(function (k) { if (changed.indexOf(k) === -1) changed.push(k); });
      return changed;
    }
    var startRev = sliceRev[actualKey] || 0;
    var rows;
    try { rows = await fetchRows(spec, scope, since); }
    catch (err) {
      if (options.logErrors !== false) log("Incremental pull failed for " + spec.table + " (" + scope + ")", err && err.message ? err.message : err);
      return changed;
    }
    // A local edit/push for this exact slice started while the request was in
    // flight: leave the cursor and local value alone so the queued push wins and
    // the next delta re-checks the server.
    if ((sliceRev[actualKey] || 0) !== startRev) return changed;
    if (Object.prototype.hasOwnProperty.call(pending, actualKey)) return changed;
    if (!rows.length) return changed;
    await reconcileTombstonedRows(spec.table, rows, scope);
    if ((sliceRev[actualKey] || 0) !== startRev) return changed;
    if (Object.prototype.hasOwnProperty.call(pending, actualKey)) return changed;
    var pendingDel = pendingDeleteIds[actualKey] || null;
    var filtered = rows.filter(function (row) {
      var id = String(row.id);
      if (tombGet(spec.table, scope, id)) return false;
      if (pendingDel && pendingDel[id]) return false;
      return true;
    });
    if (!filtered.length) { recordMaxCursor(cursorKey, rows); return changed; }
    if (applyDeltaRowsToKey(actualKey, spec, scope, filtered) && changed.indexOf(actualKey) === -1) changed.push(actualKey);
    recordMaxCursor(cursorKey, rows);
    return changed;
  }

  // Seller applications are stored as one doc per scope (email). Admin needs to
  // see every scope, not just scopes already present in localStorage.
  async function pullAllSellerApplicationScopes(changed, options) {
    options = options || {};
    var base = "dollarama-preview-seller-application";
    var spec = TABLES[base];
    if (!spec) return;
    var cursorKey = "table::" + spec.table;
    var since = options.delta && !options.reconcile ? loadStoredCursor(cursorKey) : "";
    if (since) {
      var startTableRev = tableRev[spec.table] || 0;
      try {
        var resD = await rest(spec.table + "?select=scope,id,data,sort,updated_at&updated_at=gt." + encodeURIComponent(since) + "&order=scope.asc,created_at.asc");
        if (resD && resD.error) throw resD.error;
        if ((tableRev[spec.table] || 0) !== startTableRev) return;
        var rowsD = (resD && resD.data) || [];
        recordMaxCursor(cursorKey, rowsD);
        await reconcileTombstonedRows(spec.table, rowsD);
        if ((tableRev[spec.table] || 0) !== startTableRev) return;
        var byScopeD = {};
        rowsD.forEach(function (row) {
          var scope = String((row && row.scope) || "");
          var id = String((row && row.id) || "");
          if (tombGet(spec.table, scope, id)) return;
          var pendingDel = pendingDeleteIds[actualKeyFor(base, scope)] || null;
          if (pendingDel && pendingDel[id]) return;
          (byScopeD[scope] = byScopeD[scope] || []).push(row);
        });
        Object.keys(byScopeD).forEach(function (scope) {
          var actualKey = actualKeyFor(base, scope);
          if (applyDeltaRowsToKey(actualKey, spec, scope, byScopeD[scope]) && changed.indexOf(actualKey) === -1) changed.push(actualKey);
        });
      } catch (errD) {
        if (options.logErrors !== false) log("Seller applications incremental pull failed", errD && errD.message ? errD.message : errD);
      }
      return;
    }
    var startFullRev = tableRev[spec.table] || 0;
    try {
      var res = await rest(spec.table + "?select=scope,id,data,sort,updated_at&order=created_at.asc");
      if (res && res.error) throw res.error;
      if ((tableRev[spec.table] || 0) !== startFullRev) return;
      var rawRows = (res && res.data) || [];
      recordMaxCursor(cursorKey, rawRows);
      await reconcileTombstonedRows(spec.table, rawRows);
      if ((tableRev[spec.table] || 0) !== startFullRev) return;
      var rows = rawRows.filter(function (row) {
        var scope = String((row && row.scope) || "");
        var id = String((row && row.id) || "");
        if (tombGet(spec.table, scope, id)) return false;
        var pendingDel = pendingDeleteIds[actualKeyFor(base, scope)] || null;
        if (pendingDel && pendingDel[id]) return false;
        return true;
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
        var unioned = unionValue(spec, remote.value, localValue, local.exists || prevKnown !== null, prevKnown, pendingDeleteIds[actualKey] || null);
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

  /* Pull every scope of a scoped section table, not just the slices already
     cached on this device. Used for public storefront data (every seller's
     store profile + catalog) and, for admins, every seller's wallet rows.
     Remote rows are merged against the last confirmed server copy so local
     edits made before their push completes are not lost. */
  async function pullAllScopesForBase(base, changed, options) {
    options = options || {};
    var spec = TABLES[base];
    if (!spec || !spec.scoped) return;
    var cursorKey = "table::" + spec.table;
    var since = options.delta && !options.reconcile ? loadStoredCursor(cursorKey) : "";
    // Remove rows locally that have since been tombstoned.
    listLocalKeys().forEach(function (k) {
      var p = parseKey(k);
      if (!p || p.base !== base) return;
      var clean = cleanLocalTombstonedKey(k, spec, p.scope);
      if (clean.changed && changed.indexOf(k) === -1) changed.push(k);
    });
    if (since) {
      var startTableRev = tableRev[spec.table] || 0;
      try {
        var resD = await rest(spec.table + "?select=scope,id,data,sort,updated_at&updated_at=gt." + encodeURIComponent(since) + "&order=scope.asc,created_at.asc");
        if (resD && resD.error) throw resD.error;
        if ((tableRev[spec.table] || 0) !== startTableRev) return;
        var rowsD = (resD && resD.data) || [];
        recordMaxCursor(cursorKey, rowsD);
        await reconcileTombstonedRows(spec.table, rowsD);
        if ((tableRev[spec.table] || 0) !== startTableRev) return;
        var byScopeD = {};
        rowsD.forEach(function (row) {
          var scope = String((row && row.scope) || "").trim().toLowerCase();
          if (!scope) return;
          var id = String((row && row.id) || "");
          if (tombGet(spec.table, scope, id)) return;
          var pendingDel = pendingDeleteIds[actualKeyFor(base, scope)] || null;
          if (pendingDel && pendingDel[id]) return;
          (byScopeD[scope] = byScopeD[scope] || []).push(row);
        });
        Object.keys(byScopeD).forEach(function (scope) {
          var actualKey = actualKeyFor(base, scope);
          if (applyDeltaRowsToKey(actualKey, spec, scope, byScopeD[scope]) && changed.indexOf(actualKey) === -1) changed.push(actualKey);
        });
      } catch (errD) {
        if (options.logErrors !== false) log("Scoped section incremental pull failed (" + spec.table + ")", errD && errD.message ? errD.message : errD);
      }
      return;
    }
    var startFullRev = tableRev[spec.table] || 0;
    try {
      var res = await rest(spec.table + "?select=scope,id,data,sort,updated_at&order=scope.asc,created_at.asc");
      if (res && res.error) throw res.error;
      if ((tableRev[spec.table] || 0) !== startFullRev) return;
      var rawRows = (res && res.data) || [];
      recordMaxCursor(cursorKey, rawRows);
      await reconcileTombstonedRows(spec.table, rawRows);
      if ((tableRev[spec.table] || 0) !== startFullRev) return;
      var rows = rawRows.filter(function (row) {
        var scope = String((row && row.scope) || "").trim().toLowerCase();
        var id = String((row && row.id) || "");
        if (tombGet(spec.table, scope, id)) return false;
        var pendingDel = pendingDeleteIds[actualKeyFor(base, scope)] || null;
        if (pendingDel && pendingDel[id]) return false;
        return true;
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
        var unioned = unionValue(spec, remote.value, localValue, local.exists || prevKnown !== null, prevKnown, pendingDeleteIds[actualKey] || null);
        setKnown(actualKey, remote.known);
        if (setLocalIfChanged(actualKey, unioned) && changed.indexOf(actualKey) === -1) changed.push(actualKey);
        else if (remoteChanged && changed.indexOf(actualKey) === -1) changed.push(actualKey);
      }
    } catch (err) {
      if (options.logErrors !== false) log("Scoped section pull failed (" + spec.table + ")", err && err.message ? err.message : err);
    }
  }

  /* Store profiles and seller catalogs are public storefront data: every
     device pulls every seller's scope so store search and store pages can
     show seller-created stores (for example "Azmat mart") and their products. */
  async function pullAllPublicStorefrontScopes(changed, options) {
    await pullAllScopesForBase("dollarama-preview-store-profile", changed, options);
    await pullAllScopesForBase("dollarama-preview-seller-catalog", changed, options);
  }

  /* Admin needs every seller's scoped spending and payout rows so its
     Users & customers wallet amount matches the seller dashboard exactly.
     (Catalogs are already pulled for every device above.) */
  async function pullAllSellerWalletScopes(changed, options) {
    options = options || {};
    if (!isAdminSession()) return;
    var bases = ["dollarama-preview-seller-spending", "dollarama-preview-seller-payouts"];
    for (var b = 0; b < bases.length; b++) {
      await pullAllScopesForBase(bases[b], changed, options);
    }
  }

  /* Admins supervise every store conversation, so they pull every seller's
     scoped seller_messages slice (customer <-> seller messages). Customers and
     sellers keep pulling only their own scope. */
  async function pullAllSellerMessageScopes(changed, options) {
    options = options || {};
    if (!isAdminSession()) return;
    await pullAllScopesForBase("dollarama-preview-seller-messages", changed, options);
  }

  async function pullAllTables(options) {
    options = options || {};
    var changed = [];
    try { await loadTombstones(!!options.reconcile); } catch (e) {}
    var incremental = !!options.delta && !options.reconcile;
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
        var pull = incremental ? pullScopeDelta(task.base, task.scope, task.spec, {}) : pullScope(task.base, task.scope, task.spec, {});
        return pull.then(function (list) {
          if (!list.length) return;
          list.forEach(function (k) { if (changed.indexOf(k) === -1) changed.push(k); });
          // Optional progressive callback: lets the UI show each section as soon
          // as its slice arrives instead of waiting for every table.
          if (typeof options.onSlice === "function") { try { options.onSlice(list); } catch (e) {} }
        });
      }));
    }
    await pullAllPublicStorefrontScopes(changed, options);
    await pullAllSellerApplicationScopes(changed, options);
    await pullAllSellerWalletScopes(changed, options);
    await pullAllSellerMessageScopes(changed, options);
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
      var p = parseKey(actualKey);
      if (p) pullKeyDelta(actualKey, p).then(function (list) { if (list && list.length) notify(list); });
    }, 35);
  }

  async function pullKeyDelta(actualKey, p) {
    p = p || parseKey(actualKey);
    if (!p || mode !== "tables" || !enabled) return [];
    return pullScopeDelta(p.base, p.scope, p.spec, {}).catch(function () { return []; });
  }

  /* Apply a single realtime row directly to the local cache: instant updates
     with no extra REST round-trip (and no egress). Polling/full reconciliation
     remains the safety net for anything the socket misses. */
  function applyRealtimeUpsert(actualKey, spec, scope, row) {
    if (!row || row.id === undefined || row.id === null) return false;
    // A newer local edit is queued for push: do not let an older remote echo
    // briefly overwrite it; our push will emit the newer realtime row.
    if (Object.prototype.hasOwnProperty.call(pending, actualKey)) return false;
    var id = String(row.id);
    if (tombGet(spec.table, scope, id)) return false;
    if (pendingDeleteIds[actualKey] && pendingDeleteIds[actualKey][id]) return false;
    var local = readLocal(actualKey);
    var value = local.value;
    if (spec.kind === "doc") {
      if (id !== String(spec.id || "current")) return false;
      value = row.data === undefined ? null : row.data;
    } else if (spec.kind === "map") {
      var obj = (value && typeof value === "object" && !Array.isArray(value)) ? Object.assign({}, value) : {};
      obj[id] = row.data;
      value = obj;
    } else {
      var arr = Array.isArray(value) ? value.slice() : [];
      var at = -1;
      for (var i = 0; i < arr.length; i++) {
        if (String(idForValue(spec, arr[i])) === id) { at = i; break; }
      }
      if (at !== -1) arr.splice(at, 1);
      var pos = Number(row.sort);
      if (!isFinite(pos) || pos < 0) pos = arr.length;
      pos = Math.max(0, Math.min(arr.length, Math.round(pos)));
      arr.splice(pos, 0, row.data);
      value = arr;
    }
    var changed = setLocalIfChanged(actualKey, value);
    var nextKnown = Object.assign({}, getKnown(actualKey));
    nextKnown[id] = rowSig(row.data, row.sort);
    setKnown(actualKey, nextKnown);
    return changed;
  }

  function removeRealtimeRow(actualKey, spec, scope, id) {
    if (id === undefined || id === null) return false;
    id = String(id);
    var when = new Date().toISOString();
    // Remember the remote delete locally so no pending/stale write resurrects it.
    tombSet(spec.table, scope, id, when);
    saveLocalTombstones();
    var local = readLocal(actualKey);
    if (!local.exists) {
      var k0 = Object.assign({}, getKnown(actualKey));
      delete k0[id];
      setKnown(actualKey, k0);
      return false;
    }
    var changed = false;
    if (spec.kind === "doc") {
      if (id === String(spec.id || "current")) {
        try { localStorage.removeItem(actualKey); } catch (e) {}
        changed = true;
      }
    } else if (spec.kind === "map") {
      if (local.value && typeof local.value === "object" && !Array.isArray(local.value) && Object.prototype.hasOwnProperty.call(local.value, id)) {
        var obj = Object.assign({}, local.value);
        delete obj[id];
        writeLocal(actualKey, obj);
        changed = true;
      }
    } else if (Array.isArray(local.value)) {
      var arr = local.value.filter(function (item) { return String(idForValue(spec, item)) !== id; });
      if (arr.length !== local.value.length) { writeLocal(actualKey, arr); changed = true; }
    }
    var nextKnown = Object.assign({}, getKnown(actualKey));
    delete nextKnown[id];
    setKnown(actualKey, nextKnown);
    return changed;
  }

  function handleRealtime(table, payload) {
    lastRealtimeAt = Date.now();
    var eventType = String((payload && payload.eventType) || "UPDATE").toUpperCase();
    var row = eventType === "DELETE"
      ? ((payload && payload.old) || (payload && payload.new) || {})
      : ((payload && payload.new) || (payload && payload.old) || {});
    var scope = row && row.scope !== undefined && row.scope !== null ? String(row.scope) : "";
    var bases = TABLE_BASES[table] || [];
    var changed = [];
    bases.forEach(function (base) {
      var spec = TABLES[base];
      if (!spec) return;
      var targets = [];
      if (spec.scoped) {
        if (!scope) return;
        // Admin needs live seller wallet/catalog changes for every scope; other
        // pages only accept events for the signed-in user or already-cached scopes.
        if (isAdminSession() || scope === currentUserScope() || scopesFor(base, spec, false).indexOf(scope) !== -1) {
          targets.push(actualKeyFor(base, scope));
        }
      } else {
        // Global sections normally use scope ''; seller applications also have
        // one mirror doc per email scope.
        targets.push(scope ? actualKeyFor(base, scope) : base);
      }
      targets.forEach(function (actualKey) {
        var didChange = false;
        if (eventType === "DELETE") didChange = removeRealtimeRow(actualKey, spec, scope, row && row.id);
        else didChange = applyRealtimeUpsert(actualKey, spec, scope, row);
        if (didChange && changed.indexOf(actualKey) === -1) changed.push(actualKey);
      });
    });
    if (changed.length) notify(changed);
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

  async function pollTables(opts) {
    opts = opts || {};
    if (mode !== "tables" || !enabled) return [];
    if (Object.keys(pending).length || flushBusy) return [];
    var now = Date.now();
    var reconcile = !!opts.reconcile || (now - lastReconcileAt > RECONCILE_MS);
    var changed;
    if (reconcile) {
      lastReconcileAt = now;
      changed = await pullAllTables({ reconcile: true });
    } else {
      // Incremental delta: only rows with updated_at newer than our cursor.
      // Much smaller than re-downloading every table every couple of seconds.
      changed = await pullAllTables({ delta: true });
    }
    lastPullFinishedAt = Date.now();
    if (changed.length) notify(changed);
    // Local edits are pushed through the pending queue (D.write -> queuePush).
    // Do NOT re-upload every localStorage key here: a stale cached copy on a
    // second device must never overwrite fresher remote rows (e.g. stock 0
    // overwriting a seller's newly purchased inventory).
    return changed;
  }

  function nextPollDelay() {
    // When the project is over quota/restricted, poll less aggressively so we
    // do not burn requests; the moment it recovers normal polling resumes.
    if (backendRestricted) return Math.max(pollIntervalMs, 15000);
    if (mode === "tables" && realtimeOk) return Math.max(pollIntervalMs, 30000);
    if (mode === "tables") return Math.max(pollIntervalMs, 5000);
    return Math.max(pollIntervalMs, 5000);
  }

  function schedulePoll(delay) {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = setTimeout(pollTick, delay);
  }
  async function pollTick() {
    try {
      if (!bootstrapDone && started) {
        kickBootstrap();
      } else if (!document.hidden && !Object.keys(pending).length && !flushBusy && mode === "tables") {
        await flushPendingTombstoneOps().catch(function () {});
        await pollTables();
      }
    } catch (e) {}
    // Realtime delivers updates instantly; polling is the fallback/safety net.
    schedulePoll(nextPollDelay());
  }

  function kickBootstrap() {
    if (bootstrapDone || bootstrapBusy || !started || !enabled) return bootstrapBusy || Promise.resolve(bootstrapDone);
    if (bootstrapRetryTimer) { clearTimeout(bootstrapRetryTimer); bootstrapRetryTimer = null; }
    bootstrapBusy = runBootstrap().then(function (ok) {
      bootstrapBusy = null;
      if (ok === true) {
        bootstrapDone = true;
        bootstrapRetryDelay = 1000;
        lastReconcileAt = Date.now();
        schedulePoll(nextPollDelay());
        return true;
      }
      bootstrapRetryTimer = setTimeout(function () { bootstrapRetryTimer = null; kickBootstrap(); }, bootstrapRetryDelay);
      bootstrapRetryDelay = Math.min(15000, bootstrapRetryDelay * 2);
      return false;
    }).catch(function (err) {
      bootstrapBusy = null;
      log("Bootstrap error", err && err.message ? err.message : err);
      bootstrapRetryTimer = setTimeout(function () { bootstrapRetryTimer = null; kickBootstrap(); }, bootstrapRetryDelay);
      bootstrapRetryDelay = Math.min(15000, bootstrapRetryDelay * 2);
      return false;
    });
    return bootstrapBusy;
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
  var startOptions = { keys: null, intervalMs: 3000 };
  var kvBootstrapped = false;

  async function runBootstrap() {
    await init();
    if (!enabled) return true;
    var m = await detectMode();
    if (m === "unknown") return false;

    if (m === "kv") {
      // Legacy single-table mode (only when the section tables truly do not exist).
      if (!kvBootstrapped) {
        kvBootstrapped = true;
        if (Object.keys(pending).length) {
          var snapshot = {};
          Object.keys(pending).forEach(function (k) { snapshot[k] = pending[k]; delete pending[k]; });
          try { await kvPushSnapshot(snapshot); } catch (e) {}
        }
        await kvStart(startOptions.keys, startOptions.intervalMs);
      }
      return true;
    }

    // Section-table mode.
    try { await flushPendingTombstoneOps(); } catch (e0) {}
    // First run after the SQL is installed: bring the old kv_store blob into
    // the new section tables (one-time, recorded by a marker row in kv_store).
    var migrating = await legacyMigrationPending();
    if (migrating) await adoptLegacyValues();

    // Pull remote sections; onSlice notifies as each slice lands so pages can
    // render live data progressively instead of waiting for every table.
    // Use incremental pulls whenever this device already has a cache + cursor
    // (pullScopeDelta falls back to a full pull for new slices), which avoids
    // re-downloading every table (including large chat/application payloads)
    // on each page load.
    try { await loadTombstones(true); } catch (eT) {}
    var initialChanged = await pullAllTables({
      delta: true,
      onSlice: function (list) { notify(list); }
    });
    if (initialChanged.length) notify(initialChanged);

    // Upload local-only/offline-edited data (and anything adopted above).
    try { await flushPendingTombstoneOps(); } catch (e1) {}
    await pushLocalKeys();
    if (migrating) await markLegacyMigrated();

    var secondChanged = await pullAllTables({ delta: true });
    if (secondChanged.length) notify(secondChanged);

    if (pendingUserRefresh) { var em = pendingUserEmail; pendingUserRefresh = false; try { await pullUserScoped(em, true); } catch (e) {} }

    subscribe();
    return true;
  }

  async function startAutoSync(options) {
    await init();
    if (!enabled) return false;
    var opts = options || {};
    if (started) return true;
    started = true;
    onChangeCb = typeof opts.onChange === "function" ? opts.onChange : null;
    pollIntervalMs = Math.max(800, Number(opts.intervalMs || 5000));
    startOptions = {
      keys: Array.isArray(opts.keys) ? opts.keys : null,
      intervalMs: Math.max(800, Number(opts.intervalMs || 3000))
    };

    document.addEventListener("visibilitychange", function () {
      if (document.hidden) return;
      if (!bootstrapDone) kickBootstrap();
      else { scheduleFlush(120); schedulePoll(120); }
    });
    window.addEventListener("focus", function () {
      if (document.hidden) return;
      if (!bootstrapDone) kickBootstrap();
      else { scheduleFlush(120); schedulePoll(120); }
    });
    window.addEventListener("online", function () {
      if (!bootstrapDone) {
        kickBootstrap().then(function () { scheduleFlush(60); schedulePoll(80); });
        return;
      }
      // Re-check tombstones made while offline, then catch up incrementally and
      // flush any edits/messages queued while the connection was down.
      loadTombstones(true).catch(function () {}).then(function () {
        scheduleFlush(60);
        schedulePoll(80);
      });
    });

    // Always resolve so the page can render cached local data immediately even
    // when the backend is temporarily offline/restricted; kickBootstrap keeps
    // retrying in the background and syncs as soon as it is reachable.
    await kickBootstrap();
    schedulePoll(nextPollDelay());
    return true;
  }

  async function pullKeys(keys) {
    await init();
    if (!enabled) return { ok: false, changed: [] };
    var m = await detectMode();
    if (m === "unknown") return { ok: false, changed: [] };
    if (m === "kv") return kvPullKeys(keys);
    try { await loadTombstones(false); } catch (e) {}
    var changed = [];
    var list = Array.isArray(keys) ? keys.map(function (k) { return String(k); }) : listLocalKeys();
    for (var i = 0; i < list.length; i++) {
      var p = parseKey(list[i]);
      if (!p) continue;
      // Incremental pull when we already have a cursor + cache (the frequent
      // live-chat poll uses this); falls back to a full slice pull otherwise.
      var res = await pullScopeDelta(p.base, p.scope, p.spec, {});
      res.forEach(function (k) { if (changed.indexOf(k) === -1) changed.push(k); });
    }
    if (changed.length) notify(changed);
    return { ok: true, changed: changed };
  }

  async function pullAll() {
    await init();
    if (!enabled) return { ok: false, changed: [] };
    var m = await detectMode();
    if (m === "unknown") return { ok: false, changed: [] };
    if (m === "kv") return kvPullKeys(null);
    var changed = await pullAllTables({ reconcile: true });
    lastReconcileAt = Date.now();
    if (changed.length) notify(changed);
    return { ok: true, changed: changed };
  }

  /* Permanently delete rows from a section and remember them as tombstones so
     stale tabs/devices can never re-upload them. Works for arrays and docs. */
  async function tombstoneDelete(actualKey, ids, options) {
    options = options || {};
    var p = parseKey(actualKey);
    if (!p) return { ok: false };
    var list = (Array.isArray(ids) ? ids : [ids]).map(function (id) { return String(id); }).filter(function (id) { return id !== "" && id !== "undefined" && id !== "null"; });
    if (!list.length) return { ok: true, ids: [] };
    var when = new Date().toISOString();
    // Record in memory immediately (before any await) so a concurrent pull in
    // this tab already hides the deleted rows before the network round-trip.
    list.forEach(function (id) { tombSet(p.table, p.scope, id, when); });
    saveLocalTombstones();
    bumpSliceRev(actualKey, p.table);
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
    queuePendingTombstoneOp({ op: "delete", table: p.table, scope: p.scope, ids: list });
    if (options.deferFlush) {
      // Op is persisted locally; let the normal sync loop / next flush send it.
      try {
        var self = init().then(function () { return flushPendingTombstoneOps(); }).catch(function () {});
        if (self && typeof self.catch === "function") self.catch(function () {});
      } catch (eDefer) {}
      return { ok: true, ids: list, deferred: true };
    }
    await init();
    try { await flushPendingTombstoneOps(); } catch (e) {
      log("Remote delete queued (" + p.table + ")", e && e.message ? e.message : e);
    }
    return { ok: true, ids: list };
  }

  /* Remove specific map/array entries without recording a tombstone. Entries
     are hidden from pulls immediately (pendingDeleteIds), removed locally and
     deleted remotely through the durable pending-op queue. Used for one-off
     account blocks so a re-registered email can sync normally afterwards. */
  async function removeEntries(actualKey, ids, options) {
    options = options || {};
    var p = parseKey(actualKey);
    if (!p) return { ok: false };
    var list = (Array.isArray(ids) ? ids : [ids]).map(function (id) { return String(id); }).filter(Boolean);
    if (!list.length) return { ok: true, ids: [] };
    var local = readLocal(actualKey);
    if (local.exists) {
      if (p.spec.kind === "map" && local.value && typeof local.value === "object" && !Array.isArray(local.value)) {
        var nextMap = {};
        var mapChanged = false;
        Object.keys(local.value).forEach(function (k) {
          if (list.indexOf(String(k)) !== -1) { mapChanged = true; return; }
          nextMap[k] = local.value[k];
        });
        if (mapChanged) setLocalIfChanged(actualKey, nextMap);
      } else if (p.spec.kind === "array" && Array.isArray(local.value)) {
        var nextArr = local.value.filter(function (item) { return list.indexOf(String(idForValue(p.spec, item))) === -1; });
        if (nextArr.length !== local.value.length) setLocalIfChanged(actualKey, nextArr);
      }
    }
    var dels = pendingDeleteIds[actualKey] || {};
    list.forEach(function (id) { dels[id] = true; });
    pendingDeleteIds[actualKey] = dels;
    savePendingDeleteIds();
    bumpSliceRev(actualKey, p.table);
    var prevKnown = getKnown(actualKey);
    var nextKnown = {};
    Object.keys(prevKnown).forEach(function (id) {
      if (list.indexOf(String(id)) === -1) nextKnown[id] = prevKnown[id];
    });
    setKnown(actualKey, nextKnown);
    queuePendingTombstoneOp({ op: "remove", table: p.table, scope: p.scope, ids: list });
    if (options.deferFlush) {
      try {
        var self = init().then(function () { return flushPendingTombstoneOps(); }).catch(function () {});
        if (self && typeof self.catch === "function") self.catch(function () {});
      } catch (eDefer) {}
      return { ok: true, ids: list, deferred: true };
    }
    await init();
    try { await flushPendingTombstoneOps(); } catch (e) {
      log("Remote remove queued (" + p.table + ")", e && e.message ? e.message : e);
    }
    return { ok: true, ids: list };
  }

  async function clearTombstones(actualKey, ids, options) {
    options = options || {};
    var p = parseKey(actualKey);
    if (!p) return { ok: false };
    var list = (Array.isArray(ids) ? ids : [ids]).map(function (id) { return String(id); }).filter(Boolean);
    if (!list.length) return { ok: true };
    // Clear in-memory and persist immediately (before any await) so a push
    // queued right after re-adding a product is never skipped as tombstoned.
    var hadTombstone = false;
    list.forEach(function (id) {
      if (tombGet(p.spec.table, p.scope, id)) hadTombstone = true;
      var byScope = tombstones[p.table];
      if (byScope && byScope[p.scope]) delete byScope[p.scope][id];
    });
    saveLocalTombstones();
    bumpSliceRev(actualKey, p.table);
    // Brand-new rows for an id that never had a tombstone (e.g. a normal
    // registration) don't need a remote "cleared" marker written first. When
    // the tombstone cache hasn't been loaded yet, keep the marker to be safe.
    if (!hadTombstone && tombstonesLoaded) return { ok: true, skipped: true };
    queuePendingTombstoneOp({ op: "clear", table: p.table, scope: p.scope, ids: list });
    if (options.deferFlush) {
      // Op is persisted locally; let the normal sync loop / next flush send it.
      try {
        var selfClear = init().then(function () { return flushPendingTombstoneOps(); }).catch(function () {});
        if (selfClear && typeof selfClear.catch === "function") selfClear.catch(function () {});
      } catch (eDeferClear) {}
      return { ok: true, deferred: true };
    }
    await init();
    try { await flushPendingTombstoneOps(); } catch (e) {}
    return { ok: true };
  }

  // Keep per-tab caches coherent with other tabs sharing this localStorage.
  try {
    window.addEventListener("storage", function (ev) {
      if (!ev || !ev.key) return;
      var k = String(ev.key);
      if (k.indexOf(META_PREFIX) === 0) {
        delete known[k.slice(META_PREFIX.length)];
        return;
      }
      if (k === TOMBSTONE_LOCAL_KEY) {
        reloadLocalTombstones(ev.newValue);
        return;
      }
      if (LOCAL_ONLY[k]) return;
      var p = parseKey(k);
      if (!p) return;
      if (ev.newValue === null) {
        delete localIds[k];
      } else {
        try { rememberLocalIds(k, JSON.parse(ev.newValue)); } catch (e) {}
      }
      bumpSliceRev(k, p.spec.table);
    });
  } catch (e) {}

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
    getStatus: function () { return { restricted: !!backendRestricted, mode: mode }; },
    tombstoneDelete: tombstoneDelete,
    removeEntries: removeEntries,
    clearTombstones: clearTombstones,
    // exports for tests / debugging
    _tables: TABLES,
    _localOnly: LOCAL_ONLY,
    _mergeValues: mergeValues,
    _unionValue: unionValue
  };
})();
