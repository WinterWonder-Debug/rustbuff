/* Price loader shared by the simulator and the tutorial.
   Reads JSON from prices.php (the PHP relay on the live site, or tools/preview.py locally).
   If the relay fails, it falls back to prices-fallback.json, a saved price snapshot. */
(function (root) {
  'use strict';
  var E = root.GEEngine;
  var MAP_KEY = 'ge-mapping-v1';
  var MAP_TTL = 24 * 3600 * 1000;
  var REQUEST_TIMEOUT = 20000;
  var FALLBACK_URL = 'prices-fallback.json';
  var HISTORY_TTL = 5 * 60 * 1000; // timeseries answers are cached on the server for 5 minutes

  function fetchJson(url) {
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, REQUEST_TIMEOUT) : null;
    return fetch(url, { signal: ctrl ? ctrl.signal : undefined, headers: { Accept: 'application/json' } })
      .then(function (res) {
        return res.text().then(function (text) {
          var body = null;
          try { body = text ? JSON.parse(text) : null; } catch (e) { body = null; }
          if (!res.ok || !body || body.error) {
            throw new Error((body && body.error) || ('Price request failed (' + res.status + ')'));
          }
          return body;
        });
      }, function (err) {
        throw new Error(err && err.name === 'AbortError' ? 'The price request timed out.' : 'Could not reach the price relay.');
      })
      .then(function (body) { if (timer) clearTimeout(timer); return body; }, function (err) { if (timer) clearTimeout(timer); throw err; });
  }

  function readCachedMapping() {
    try {
      var raw = root.localStorage && root.localStorage.getItem(MAP_KEY);
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (o && Array.isArray(o.data) && o.data.length > 1000 && (Date.now() - o.t) < MAP_TTL) return o.data;
    } catch (e) { /* storage can be blocked */ }
    return null;
  }

  function loadMapping() {
    var cached = readCachedMapping();
    if (cached) return Promise.resolve(cached);
    return fetchJson('prices.php?type=mapping').then(function (data) {
      if (!Array.isArray(data)) throw new Error('The item list was not valid.');
      try { root.localStorage.setItem(MAP_KEY, JSON.stringify({ t: Date.now(), data: data })); } catch (e) { /* full or blocked */ }
      return data;
    });
  }

  function create() {
    var historyCache = {}; // key -> {t, body}
    var store = {
      items: [],
      byId: {},
      mapping: null,
      updatedAt: 0,
      fallback: false,
      fallbackTime: 0,
      error: null,
      loading: null
    };

    function apply(latest, hourly) {
      var items = E.buildItems(store.mapping, latest, hourly);
      if (!items.length) throw new Error('The market returned no prices.');
      var byId = {};
      for (var i = 0; i < items.length; i++) byId[items[i].id] = items[i];
      store.items = items;
      store.byId = byId;
      store.updatedAt = Date.now();
      store.error = null;
    }

    /* Saved snapshot: used when the price relay or the wiki cannot be reached. */
    function loadFallback() {
      return fetchJson(FALLBACK_URL).then(function (fb) {
        if (!fb || !Array.isArray(fb.mapping) || !fb.latest || !fb.hourly) {
          throw new Error('The saved prices were not valid.');
        }
        store.mapping = fb.mapping;
        apply(fb.latest, fb.hourly);
        store.fallback = true;
        store.fallbackTime = (Number(fb.time) || 0) * 1000;
        return store;
      });
    }

    store.load = function () {
      if (store.loading) return store.loading;
      store.loading = Promise.all([
        loadMapping(),
        fetchJson('prices.php?type=latest'),
        fetchJson('prices.php?type=1h')
      ]).then(function (res) {
        store.mapping = res[0];
        apply(res[1], res[2]);
        store.fallback = false;
        return store;
      }, function (liveErr) {
        return loadFallback().then(function () {
          return store;
        }, function () {
          store.error = liveErr.message || 'Live prices are not available.';
          throw liveErr;
        });
      }).then(function (s) { store.loading = null; return s; }, function (err) { store.loading = null; throw err; });
      return store.loading;
    };

    /* Refresh prices only; keeps the cached item list. */
    store.refresh = function () {
      if (!store.mapping) return store.load();
      return Promise.all([
        fetchJson('prices.php?type=latest'),
        fetchJson('prices.php?type=1h')
      ]).then(function (res) {
        apply(res[1], res[2]);
        store.fallback = false;
        return store;
      }, function (err) {
        store.error = err.message || 'Live prices are not available.';
        throw err;
      });
    };

    /* Price history for one item (lookback: 24h, 7d, ...). Cached in memory for 5 minutes. */
    store.history = function (id, lookback) {
      lookback = lookback || '24h';
      var key = String(id) + '|' + lookback;
      var hit = historyCache[key];
      if (hit && Date.now() - hit.t < HISTORY_TTL) return Promise.resolve(hit.body);
      return fetchJson('prices.php?type=timeseries&id=' + encodeURIComponent(String(id)) + '&lookback=' + encodeURIComponent(lookback))
        .then(function (body) {
          historyCache[key] = { t: Date.now(), body: body };
          return body;
        });
    };

    return store;
  }

  root.GEMarket = { create: create, fetchJson: fetchJson };
})(typeof self !== 'undefined' ? self : this);
