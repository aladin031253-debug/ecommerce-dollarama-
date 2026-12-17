/* Supabase-backed sync for DOLLARAMA demo.
   - Keeps localStorage as fast cache (so existing sync code still works)
   - Syncs keys to Supabase table `kv_store`
   - Pulls remote changes (poll + realtime when available)
*/
(function () {
  "use strict";

  var cfg = window.DRM_SUPABASE || {};
  var url = String(cfg.url || "").trim();
  var anonKey = String(cfg.anonKey || "").trim();
  var enabled = !!(url && anonKey && !/YOUR_PROJECT_ID|YOUR_SUPABASE_ANON_KEY/i.test(url + " " + anonKey));
  var client = null;
  var ready = null;
  var pushTimer = null;
  var pending = {};
  var lastPushAt = 0;

  function log() {
    if (window.console && console.log) {
      try { console.log.apply(console, ["[DRM backend]"].concat([].slice.call(arguments))); } catch (e) {}
    }
  }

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

  function getClient() {
    return client;
  }

  function isEnabled() { return enabled && !!client; }

  async function init() {
    if (ready) return ready;
    ready = (async function () {
      if (!enabled) {
        log("Supabase config missing. Using localStorage only.");
        return null;
      }
      await loadScript("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js");
      if (!(window.supabase && window.supabase.createClient)) {
        enabled = false;
        log("Supabase library unavailable. Using localStorage only.");
        return null;
      }
      client = window.supabase.createClient(url, anonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
      });
      log("Supabase connected.");
      return client;
    })().catch(function (err) {
      enabled = false;
      client = null;
      log("Init failed, using localStorage only.", err);
      return null;
    });
    return ready;
  }

  function storageKey(key) { return String(key || ""); }

  function queuePush(key, value) {
    if (!enabled) return;
    pending[storageKey(key)] = value;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(flushPush, 350);
  }

  async function flushPush() {
    if (!enabled) return;
    await init();
    if (!client) return;
    var keys = Object.keys(pending);
    if (!keys.length) return;

    // Snapshot pending
    var snapshot = {};
    keys.forEach(function (k) { snapshot[k] = pending[k]; delete pending[k]; });

    // For shared keys, merge with remote to avoid one device overwriting another device's data.
    try {
      var mergeKeys = {
        "dollarama-preview-registered-users": true,
        "dollarama-preview-live-chat": true,
        "dollarama-preview-seller-application": true,
        "dollarama-preview-all-orders": true,
        "dollarama-preview-all-payouts": true,
        "dollarama-preview-all-returns": true,
        "dollarama-preview-all-reviews": true,
        "dollarama-preview-deposit-requests": true,
        "dollarama-preview-loans": true,
        "dollarama-preview-tickets": true,
        "dollarama-preview-messages": true,
        "dollarama-preview-order-status-global": true,
        "dollarama-preview-balance-adjustments": true,
        "dollarama-preview-balances": true,
        "dollarama-preview-crypto-networks": true,
        "dollarama-preview-role-overrides": true,
        "dollarama-preview-reviews": true,
        "dollarama-preview-seller-messages": true,
        "dollarama-preview-seller-payouts": true,
        "dollarama-preview-seller-catalog": true,
        "dollarama-preview-orders": true,
        "dollarama-preview-returns": true,
        "dollarama-preview-notifications": true
      };
      var res0 = await client.from("kv_store").select("key,value").in("key", keys);
      var remoteMap = {};
      if (!res0.error && Array.isArray(res0.data)) {
        res0.data.forEach(function (row) { remoteMap[String(row.key)] = row.value; });
      }
      var noMerge = { "dollarama-preview-admin-state": true, "dollarama-preview-user": true, "dollarama-preview-chat-guest": true };
      keys.forEach(function (k) {
        if (!Object.prototype.hasOwnProperty.call(remoteMap, k)) return;
        if (!noMerge[k] && (mergeKeys[k] || k.indexOf("dollarama-preview-") === 0)) {
          var merged = mergeValues(snapshot[k], remoteMap[k]);
          snapshot[k] = merged;
          try { localStorage.setItem(k, JSON.stringify(snapshot[k])); } catch (e) {}
        }
      });
    } catch (e) {
      // continue with local snapshot
    }

    var rows = keys.map(function (k) {
      return { key: k, value: snapshot[k], updated_at: new Date().toISOString() };
    });
    try {
      var res = await client.from("kv_store").upsert(rows, { onConflict: "key" });
      if (res.error) throw res.error;
      lastPushAt = Date.now();
    } catch (err) {
      rows.forEach(function (r) { if (!(r.key in pending)) pending[r.key] = r.value; });
      log("Push failed", err);
    }
  }

  async function pullKeys(keys) {
    await init();
    if (!client) return { ok: false, changed: [] };
    var query = client.from("kv_store").select("key,value,updated_at");
    if (Array.isArray(keys) && keys.length) query = query.in("key", keys);
    var res = await query;
    if (res.error) {
      log("Pull failed", res.error);
      return { ok: false, changed: [] };
    }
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

  async function pullAll() {
    return pullKeys(null);
  }

  function subscribe(onChange) {
    init().then(function () {
      if (!client || !client.channel) return;
      try {
        var channel = client.channel("kv-store-changes")
          .on("postgres_changes", { event: "*", schema: "public", table: "kv_store" }, function (payload) {
            var row = (payload && (payload.new || payload.old)) || {};
            var key = row.key ? String(row.key) : "";
            if (key) {
              // pull just that key
              pullKeys([key]).then(function (result) {
                if (result && result.changed && result.changed.length && typeof onChange === "function") onChange(result.changed);
              });
            } else {
              pullAll().then(function (result) {
                if (result && result.changed && result.changed.length && typeof onChange === "function") onChange(result.changed);
              });
            }
          })
          .subscribe();
        window.__drmKvChannel = channel;
      } catch (err) {
        log("Realtime unavailable", err);
      }
    });
  }

  function localPreviewKeys() {
    var out = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf("dollarama-preview-") === 0) out.push(k);
      }
    } catch (e) {}
    return out;
  }

  function hasMeaningfulValue(value) {
    if (value === null || value === undefined) return false;
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === "object") return Object.keys(value).length > 0;
    if (typeof value === "string") return value.trim() !== "";
    return true;
  }

  function mergeValues(localVal, remoteVal) {
    if (Array.isArray(localVal) && Array.isArray(remoteVal)) {
      var out = remoteVal.slice();
      var seen = {};
      function keyFor(item) {
        if (item && typeof item === "object") {
          if (item.id != null) return "id:" + String(item.id);
          if (item.email) return "email:" + String(item.email).toLowerCase();
          if (item.number) return "number:" + String(item.number);
          if (item.key) return "key:" + String(item.key);
        }
        return "json:" + JSON.stringify(item);
      }
      out.forEach(function (item) { seen[keyFor(item)] = true; });
      localVal.forEach(function (item) {
        var k = keyFor(item);
        if (seen[k]) return;
        seen[k] = true;
        out.push(item);
      });
      return out;
    }
    if (localVal && remoteVal && typeof localVal === "object" && typeof remoteVal === "object" && !Array.isArray(localVal) && !Array.isArray(remoteVal)) {
      var merged = Object.assign({}, remoteVal);
      Object.keys(localVal).forEach(function (k) {
        if (!(k in merged) || !hasMeaningfulValue(merged[k])) merged[k] = localVal[k];
      });
      return merged;
    }
    return hasMeaningfulValue(remoteVal) ? remoteVal : localVal;
  }

  async function pushLocalMissing(remoteRows) {
    await init();
    if (!client) return;
    var remote = {};
    (remoteRows || []).forEach(function (row) {
      if (!row || !row.key) return;
      remote[String(row.key)] = row.value;
    });
    var rows = [];
    localPreviewKeys().forEach(function (k) {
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
          if (JSON.stringify(merged) !== JSON.stringify(remoteVal)) {
            rows.push({ key: k, value: merged, updated_at: new Date().toISOString() });
          }
        }
      } catch (e) {}
    });
    if (!rows.length) return;
    try {
      var res = await client.from("kv_store").upsert(rows, { onConflict: "key" });
      if (res.error) throw res.error;
      log("Uploaded/merged local data keys:", rows.length);
    } catch (err) {
      log("Initial local upload failed", err);
    }
  }

  async function startAutoSync(options) {
    await init();
    if (!client) return;
    var opts = options || {};
    var keys = Array.isArray(opts.keys) ? opts.keys : null;
    var onChange = typeof opts.onChange === "function" ? opts.onChange : null;
    var intervalMs = Number(opts.intervalMs || 4000);

    // Pull remote first (remote wins), then upload local data that is missing/empty remotely.
    var remoteRows = [];
    try {
      var q = client.from("kv_store").select("key,value");
      if (Array.isArray(keys) && keys.length) q = q.in("key", keys);
      var remoteRes = await q;
      if (!remoteRes.error && Array.isArray(remoteRes.data)) remoteRows = remoteRes.data;
    } catch (e) {}

    var first = await pullKeys(keys);
    if (first.changed.length && onChange) onChange(first.changed);

    await pushLocalMissing(remoteRows);

    // Pull again after upload so this device also gets any merged result.
    var second = await pullKeys(keys);
    if (second.changed.length && onChange) onChange(second.changed);

    subscribe(function (changed) { if (onChange) onChange(changed); });

    setInterval(function () {
      if (document.hidden) return;
      if (Date.now() - lastPushAt < 1500) return;
      pullKeys(keys).then(function (result) {
        if (result.changed.length && onChange) onChange(result.changed);
      });
    }, intervalMs);
  }

  window.DRM_BACKEND = {
    init: init,
    isEnabled: isEnabled,
    queuePush: queuePush,
    flushPush: flushPush,
    pullKeys: pullKeys,
    pullAll: pullAll,
    startAutoSync: startAutoSync,
    getClient: getClient
  };
})();
