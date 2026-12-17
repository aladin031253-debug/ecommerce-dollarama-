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
    var rows = keys.map(function (k) {
      var value = pending[k];
      delete pending[k];
      return { key: k, value: value, updated_at: new Date().toISOString() };
    });
    try {
      var res = await client.from("kv_store").upsert(rows, { onConflict: "key" });
      if (res.error) throw res.error;
      lastPushAt = Date.now();
    } catch (err) {
      // put back failed rows for retry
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

  async function pushLocalMissing(remoteKeys) {
    await init();
    if (!client) return;
    var remote = {};
    (remoteKeys || []).forEach(function (k) { remote[String(k)] = true; });
    var rows = [];
    localPreviewKeys().forEach(function (k) {
      if (remote[k]) return;
      try {
        var raw = localStorage.getItem(k);
        if (raw === null) return;
        rows.push({ key: k, value: JSON.parse(raw), updated_at: new Date().toISOString() });
      } catch (e) {}
    });
    if (!rows.length) return;
    try {
      var res = await client.from("kv_store").upsert(rows, { onConflict: "key", ignoreDuplicates: true });
      if (res.error) throw res.error;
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

    // Pull remote first (remote wins), then upload local-only keys so old device data gets migrated.
    var remoteRows = [];
    try {
      var q = client.from("kv_store").select("key");
      if (Array.isArray(keys) && keys.length) q = q.in("key", keys);
      var remoteRes = await q;
      if (!remoteRes.error && Array.isArray(remoteRes.data)) remoteRows = remoteRes.data.map(function (r) { return r.key; });
    } catch (e) {}

    var first = await pullKeys(keys);
    if (first.changed.length && onChange) onChange(first.changed);

    await pushLocalMissing(remoteRows);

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
