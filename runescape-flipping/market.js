/* Price loader shared by the simulator and the tutorial.
   Reads JSON from prices.php (the PHP relay on the live site, or tools/preview.py locally). */
(function (root) {
  'use strict';
  var E = root.GEEngine;
  var MAP_KEY = 'ge-mapping-v1';
  var MAP_TTL = 24 * 3600 * 1000;
  var REQUEST_TIMEOUT = 20000;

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
    var store = {
      items: [],
      byId: {},
      mapping: null,
      updatedAt: 0,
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

    store.load = function () {
      if (store.loading) return store.loading;
      store.loading = Promise.all([
        loadMapping(),
        fetchJson('prices.php?type=latest'),
        fetchJson('prices.php?type=1h')
      ]).then(function (res) {
        store.mapping = res[0];
        apply(res[1], res[2]);
        return store;
      }, function (err) {
        store.error = err.message || 'Live prices are not available.';
        throw err;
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
        return store;
      }, function (err) {
        store.error = err.message || 'Live prices are not available.';
        throw err;
      });
    };

    return store;
  }

  root.GEMarket = { create: create, fetchJson: fetchJson };
})(typeof self !== 'undefined' ? self : this);
