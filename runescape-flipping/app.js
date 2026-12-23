/* GE Flipper simulator page logic. Needs engine.js and market.js. */
(function () {
  'use strict';

  var E = window.GEEngine;
  var market = window.GEMarket.create();

  var SAVE_KEY = 'ge-save-v1';
  var MIN_CASH = 1000;
  var MAX_CASH = 2147483647;
  var MAX_ROWS = 60;
  var REFRESH_MS = 60000;

  var state = {
    started: false,
    startCash: 0,
    cash: 0,
    inventory: E.emptyInventory(),
    offers: [null, null, null, null, null, null],
    buys: [],
    offersFilled: 0,
    lastTick: Date.now(),
    lastCash: 0
  };

  var dialog = {
    open: false,
    mode: 'buy',
    category: 'all',
    sort: 'price-desc',
    query: '',
    item: null,
    qty: 0,
    price: 0
  };

  var startAmount = 1000000;
  var pricesReady = false;
  var toastTimer = null;
  var statusTimer = null;

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function toInt(v) { var n = Math.floor(Number(v)); return isFinite(n) && n > 0 ? n : 0; }

  /* ---------- icons ---------- */

  document.addEventListener('error', function (ev) {
    var img = ev.target;
    if (!img || img.tagName !== 'IMG' || !img.dataset.fallback) return;
    var parent = img.parentNode;
    if (!parent) return;
    var letter = img.dataset.fallback;
    img.remove();
    var span = document.createElement('span');
    span.className = 'ico-fallback';
    span.textContent = letter;
    parent.appendChild(span);
  }, true);

  function iconHtml(name, url, cls) {
    var letter = String(name || '?').trim().charAt(0).toUpperCase() || '?';
    var img = url
      ? '<img src="' + esc(url) + '" alt="" loading="lazy" data-fallback="' + esc(letter) + '">'
      : '<span class="ico-fallback">' + esc(letter) + '</span>';
    return '<span class="ico' + (cls ? ' ' + cls : '') + '" aria-hidden="true">' + img + '</span>';
  }

  function itemIcon(item, cls) { return iconHtml(item.name, item.iconUrl, cls); }

  /* ---------- toast + status ---------- */

  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.add('is-show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('is-show'); }, 3200);
  }

  function setStatus(text, cls) {
    var el = $('priceStatus');
    el.textContent = text;
    el.className = 'meta-pill' + (cls ? ' ' + cls : '');
  }

  function clock(ts) {
    var d = new Date(ts);
    function two(n) { return n < 10 ? '0' + n : '' + n; }
    return two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds());
  }

  function liveStatus() {
    if (market.fallback) setStatus('Saved prices · ' + clock(market.fallbackTime), 'is-fallback');
    else if (market.updatedAt) setStatus('Live prices · ' + clock(market.updatedAt), '');
    else if (market.error) setStatus('Live prices are offline', 'is-offline');
    else setStatus('Loading live prices…', 'is-loading');
  }

  /* ---------- start screen ---------- */

  function formatStartLabel(amount) {
    return 'Start with ' + E.formatGp(amount) + ' gp';
  }

  function syncStart() {
    var input = $('customAmount');
    var amount = Math.floor(Number(input.value));
    var valid = isFinite(amount) && amount >= MIN_CASH && amount <= MAX_CASH;
    startAmount = valid ? amount : 0;
    var hint = $('cashHint');
    var btn = $('startBtn');
    if (!valid) hint.textContent = 'Enter ' + E.formatFull(MIN_CASH) + ' gp to ' + E.formatFull(MAX_CASH) + ' gp.';
    else hint.textContent = '= ' + E.formatFull(amount) + ' gp';
    btn.textContent = valid ? formatStartLabel(amount) : 'Start flipping';
    btn.disabled = !valid || !pricesReady;
    var btns = document.querySelectorAll('.amount-btn');
    for (var i = 0; i < btns.length; i++) {
      var a = btns[i].getAttribute('data-amount');
      btns[i].classList.toggle('is-active', a !== 'custom' && Number(a) === amount);
    }
  }

  function chooseAmount(value) {
    var input = $('customAmount');
    if (value === 'custom') {
      input.focus();
      input.select();
    } else {
      input.value = value;
    }
    syncStart();
  }

  function showStartError(msg) {
    var box = $('startError');
    box.hidden = false;
    box.innerHTML = '<span>' + esc(msg) + '</span><button class="btn btn-sm" type="button" data-action="retry-prices">Retry</button>';
  }

  function startGame() {
    var amount = toInt($('customAmount').value);
    if (amount < MIN_CASH || amount > MAX_CASH) { syncStart(); return; }
    if (!pricesReady) { toast('Prices are still loading. Try again in a moment.'); return; }
    resetState(amount);
    state.started = true;
    $('startScreen').hidden = true;
    $('game').hidden = false;
    $('resetGame').hidden = false;
    save();
    renderAll();
    toast('You start with ' + E.formatFull(amount) + ' gp. Pick "Buy items" to place your first offer.');
  }

  function resetState(startCash) {
    state.startCash = startCash;
    state.cash = startCash;
    state.lastCash = startCash;
    state.inventory = E.emptyInventory();
    state.offers = [null, null, null, null, null, null];
    state.buys = [];
    state.offersFilled = 0;
    state.lastTick = Date.now();
  }

  function backToStart() {
    state.started = false;
    resetState(0);
    try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* ignore */ }
    $('game').hidden = true;
    $('resetGame').hidden = true;
    $('startScreen').hidden = false;
    syncStart();
  }

  /* ---------- save / load ---------- */

  function save() {
    if (!state.started) return;
    var data = {
      v: 1,
      started: true,
      startCash: state.startCash,
      cash: state.cash,
      inventory: state.inventory,
      offers: state.offers,
      buys: state.buys,
      offersFilled: state.offersFilled,
      savedAt: Date.now()
    };
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(data)); } catch (e) { /* ignore */ }
  }

  function restoreSave() {
    var raw = null;
    try { raw = localStorage.getItem(SAVE_KEY); } catch (e) { raw = null; }
    if (!raw) return;
    var d;
    try { d = JSON.parse(raw); } catch (e) { return; }
    if (!d || !d.started || !isFinite(d.cash) || !isFinite(d.startCash)) return;

    state.started = true;
    state.startCash = Math.max(0, Math.floor(d.startCash));
    state.cash = Math.max(0, Math.floor(d.cash));
    state.lastCash = state.cash;
    state.offersFilled = Math.max(0, Math.floor(d.offersFilled) || 0);
    state.buys = Array.isArray(d.buys) ? d.buys : [];

    var inv = E.emptyInventory();
    if (Array.isArray(d.inventory)) {
      for (var i = 0; i < inv.length && i < d.inventory.length; i++) {
        var s = d.inventory[i];
        if (s && s.id && s.qty > 0) inv[i] = { id: String(s.id), qty: Math.floor(s.qty) };
      }
    }
    state.inventory = inv;

    var offers = [null, null, null, null, null, null];
    var now = Date.now();
    if (Array.isArray(d.offers)) {
      for (var j = 0; j < offers.length && j < d.offers.length; j++) {
        var o = d.offers[j];
        if (!o || !o.id || !o.qty) continue;
        if (now - (o.createdAt || 0) > E.OFFER_LIFE_SECONDS * 1000) continue; // expired while away
        if (o.side === 'buy') {
          state.cash += Math.max(0, o.qty - o.filled) * o.price; // return coins of expired offers
          continue;
        }
        offers[j] = o;
      }
    }
    state.offers = offers;
    state.lastTick = now;
    $('startScreen').hidden = true;
    $('game').hidden = false;
    $('resetGame').hidden = false;
  }

  /* ---------- market ---------- */

  function loadPrices() {
    setStatus('Loading live prices…', 'is-loading');
    $('startError').hidden = true;
    market.load().then(function () {
      pricesReady = true;
      liveStatus();
      syncStart();
      renderAll();
    }).catch(function (err) {
      pricesReady = market.items.length > 0;
      setStatus('Live prices are offline', 'is-offline');
      if (state.started) toast(err.message || 'Live prices are not available.');
      else showStartError((err.message || 'Live prices are not available.') + ' If this keeps happening, try again in a minute.');
    });
  }

  function refreshPrices() {
    if (!market.mapping) { loadPrices(); return; }
    market.refresh().then(function () {
      liveStatus();
      renderAll();
    }).catch(function () {
      liveStatus();
      if (!market.error) setStatus('Live prices are offline', 'is-offline');
    });
  }

  /* ---------- stats ---------- */

  function offersValue() {
    var total = 0;
    for (var i = 0; i < state.offers.length; i++) {
      var o = state.offers[i];
      if (!o) continue;
      var item = market.byId[o.id];
      var low = item ? item.low : o.plan.fillPrice;
      if (o.side === 'buy') total += (o.qty - o.filled) * o.price + o.filled * low;
      else total += (o.qty - o.filled) * low;
    }
    return total;
  }

  function flashStat(boxId) {
    var box = $(boxId);
    if (!box) return;
    box.classList.remove('is-flash');
    void box.offsetWidth;
    box.classList.add('is-flash');
  }

  function renderStats() {
    var invValue = E.invValue(state.inventory, market.byId);
    var inOffers = offersValue();
    var wealth = state.cash + invValue + inOffers;
    var profit = state.startCash ? wealth - state.startCash : 0;
    $('statCash').textContent = E.formatFull(state.cash) + ' gp';
    $('statInv').textContent = E.formatGp(invValue) + ' gp';
    $('statOffers').textContent = E.formatGp(inOffers) + ' gp';
    $('statWealth').textContent = E.formatGp(wealth) + ' gp';
    var p = $('statProfit');
    p.textContent = E.formatSigned(profit) + ' gp';
    p.className = profit > 0 ? 'pos' : (profit < 0 ? 'neg' : '');
    if (state.cash !== state.lastCash) {
      flashStat('statCashBox');
      state.lastCash = state.cash;
    }
    var used = E.INVENTORY_SLOTS - E.invFree(state.inventory);
    $('invSub').textContent = used + ' / ' + E.INVENTORY_SLOTS + ' slots used · click an item to sell';
    $('pouchAmount').textContent = E.formatFull(state.cash);
    var active = state.offers.filter(Boolean).length;
    $('geSub').textContent = '6 offer slots · ' + active + ' in use · ' + state.offersFilled + (state.offersFilled === 1 ? ' offer filled' : ' offers filled') + ' · offers end after 4 hours';
  }

  /* ---------- offers ---------- */

  function offerProgressPct(o) {
    return o.qty > 0 ? Math.max(0, Math.min(100, (o.progress / o.qty) * 100)) : 0;
  }

  function statusText(o) {
    if (o.plan.kind === 'instant') return o.plan.label;
    var left = o.qty - o.filled;
    return o.plan.label + ' · ' + E.formatFull(left) + ' left · est. ' + E.describeEta(Math.ceil(left / (o.plan.rate || 0.000001)));
  }

  function offerCardHtml(o, slot) {
    return '<article class="offer-slot is-' + o.side + '" data-slot="' + slot + '" aria-label="' + esc((o.side === 'buy' ? 'Buy' : 'Sell') + ' offer for ' + o.name) + '">' +
      '<span class="offer-side">' + (o.side === 'buy' ? 'BUY' : 'SELL') + '</span>' +
      '<div class="offer-top">' + iconHtml(o.name, o.icon, '') + '<div class="offer-name">' + esc(o.name) + '</div></div>' +
      '<div class="offer-line"><span>Filled</span><b data-role="filled">' + E.formatFull(o.filled) + ' / ' + E.formatFull(o.qty) + '</b></div>' +
      '<div class="bar"><i data-role="bar" style="width:' + offerProgressPct(o).toFixed(2) + '%"></i></div>' +
      '<div class="offer-line"><span>Offer price</span><b>' + E.formatFull(o.price) + ' gp</b></div>' +
      '<div class="offer-line"><span>' + (o.side === 'buy' ? 'You pay each' : 'You get each') + '</span><b>' + E.formatFull(o.plan.fillPrice) + ' gp</b></div>' +
      '<div class="offer-status tone-' + o.plan.tone + '" data-role="status">' + esc(statusText(o)) + '</div>' +
      '<div class="offer-foot"><button class="offer-cancel" type="button" data-action="cancel-offer" data-slot="' + slot + '">Cancel</button></div>' +
    '</article>';
  }

  function renderOffers() {
    var html = '';
    for (var i = 0; i < E.OFFER_SLOTS; i++) {
      var o = state.offers[i];
      if (!o) {
        html += '<button class="offer-slot is-empty" type="button" data-action="empty-slot" data-slot="' + i + '" aria-label="Empty offer slot ' + (i + 1) + '. Set up a buy offer">' +
          '<span class="plus" aria-hidden="true">+</span><span class="slot-hint">Empty slot ' + (i + 1) + '</span><span class="slot-hint">Click to buy an item</span></button>';
      } else {
        html += offerCardHtml(o, i);
      }
    }
    $('offerGrid').innerHTML = html;
  }

  function updateOfferProgress(slot) {
    var o = state.offers[slot];
    if (!o) return;
    var card = document.querySelector('.offer-slot[data-slot="' + slot + '"]');
    if (!card) return;
    var bar = card.querySelector('[data-role="bar"]');
    var filled = card.querySelector('[data-role="filled"]');
    var status = card.querySelector('[data-role="status"]');
    if (bar) bar.style.width = offerProgressPct(o).toFixed(2) + '%';
    if (filled) filled.textContent = E.formatFull(o.filled) + ' / ' + E.formatFull(o.qty);
    if (status) status.textContent = statusText(o);
  }

  /* Move n units of an active offer to the player. Returns false when the inventory is full (buy). */
  function applyFill(o, n) {
    if (n <= 0) return true;
    if (o.side === 'buy') {
      if (!E.invAdd(state.inventory, o.id, n)) return false;
      state.cash += (o.price - o.plan.fillPrice) * n; // change when the offer price is above the fill price
      state.buys.push({ id: o.id, q: n, t: Date.now() }); // filled buys count against the rolling 4-hour limit
    } else {
      var each = o.plan.fillPrice - E.taxPerItem(o.plan.fillPrice, o.name);
      state.cash += each * n;
    }
    o.filled += n;
    o.progress = Math.max(o.progress, o.filled);
    return true;
  }

  function completeOffer(slot) {
    var o = state.offers[slot];
    if (!o) return;
    state.offers[slot] = null;
    state.offersFilled++;
    if (o.side === 'buy') {
      toast('Offer complete: bought ' + E.formatFull(o.qty) + ' × ' + o.name + '.');
    } else {
      var got = o.qty * (o.plan.fillPrice - E.taxPerItem(o.plan.fillPrice, o.name));
      toast('Offer complete: sold ' + E.formatFull(o.qty) + ' × ' + o.name + ' for ' + E.formatGp(got) + ' gp.');
    }
    flashStat('statCashBox');
  }

  function cancelOffer(slot, silent) {
    var o = state.offers[slot];
    if (!o) return false;
    var left = o.qty - o.filled;
    if (o.side === 'buy') {
      state.cash += left * o.price;
      if (!silent) toast('Offer cancelled. ' + E.formatGp(left * o.price) + ' gp went back to your money pouch.');
    } else if (left > 0) {
      if (!E.invAdd(state.inventory, o.id, left)) {
        if (!silent) toast('Your inventory is full. Make room before you cancel this offer.');
        return false;
      }
      if (!silent) toast('Offer cancelled. ' + E.formatFull(left) + ' × ' + o.name + ' went back to your inventory.');
    }
    state.offers[slot] = null;
    return true;
  }

  function placeOffer(side, item, qty, price) {
    var slot = state.offers.indexOf(null);
    if (slot === -1) { toast('All 6 offer slots are in use. Wait for an offer to fill or cancel one.'); return false; }
    if (!item) return false;
    var plan = E.planFill({ side: side, price: price, high: item.high, low: item.low, volume: item.volume });
    if (!plan) { toast('This item has no live price right now.'); return false; }

    if (side === 'buy') {
      if (price * qty > state.cash) { toast('You do not have enough gp for this offer.'); return false; }
      if (E.invCount(state.inventory, item.id) === 0 && E.invFree(state.inventory) === 0) {
        toast('Your inventory is full. Sell something first.');
        return false;
      }
      state.cash -= price * qty;
    } else {
      if (E.invCount(state.inventory, item.id) < qty) { toast('You do not have that many to sell.'); return false; }
      E.invRemove(state.inventory, item.id, qty);
    }

    var offer = {
      side: side,
      id: item.id,
      name: item.name,
      icon: item.iconUrl,
      qty: qty,
      price: price,
      plan: { kind: plan.kind, fillPrice: plan.fillPrice, rate: plan.rate, label: plan.label, tone: plan.tone },
      progress: 0,
      filled: 0,
      createdAt: Date.now()
    };
    state.offers[slot] = offer;

    if (plan.kind === 'instant') {
      if (!applyFill(offer, qty)) {
        // Inventory became full between the check and the fill.
        state.offers[slot] = null;
        if (side === 'buy') state.cash += qty * price;
        else E.invAdd(state.inventory, item.id, qty);
        toast('Your inventory is full. The offer was not placed.');
        renderAll(); save();
        return false;
      }
      completeOffer(slot);
    } else {
      toast('Offer placed: ' + (side === 'buy' ? 'buy ' : 'sell ') + E.formatFull(qty) + ' × ' + item.name + '. ' + plan.label + '.');
    }
    renderAll();
    save();
    return true;
  }

  function tick() {
    var now = Date.now();
    var dt = Math.min(5, Math.max(0, (now - state.lastTick) / 1000));
    state.lastTick = now;
    if (!state.started) return;

    var structural = false;
    var moved = false;
    for (var i = 0; i < E.OFFER_SLOTS; i++) {
      var o = state.offers[i];
      if (!o) continue;

      if (now - o.createdAt > E.OFFER_LIFE_SECONDS * 1000) {
        if (cancelOffer(i, true)) {
          toast(o.name + ': the offer expired after 4 hours. Your coins or items were returned.');
          structural = true;
        }
        continue;
      }
      if (o.plan.kind !== 'slow') continue;

      o.progress = Math.min(o.qty, o.progress + o.plan.rate * dt);
      var target = Math.floor(o.progress + 1e-9);
      var delta = target - o.filled;
      if (delta > 0) {
        if (!applyFill(o, delta)) {
          state.offers[i] = null;
          state.cash += (o.qty - o.filled) * o.price;
          toast(o.name + ': your inventory is full, so the offer was cancelled. The rest of your coins came back.');
          structural = true;
          continue;
        }
        structural = true;
      }
      if (o.filled >= o.qty) {
        completeOffer(i);
        structural = true;
        continue;
      }
      moved = true;
    }
    if (structural) { renderAll(); save(); }
    else if (moved) {
      for (var j = 0; j < E.OFFER_SLOTS; j++) if (state.offers[j]) updateOfferProgress(j);
      renderStats();
    }
  }

  /* ---------- inventory ---------- */

  function renderInventory() {
    var html = '';
    for (var i = 0; i < E.INVENTORY_SLOTS; i++) {
      var s = state.inventory[i];
      if (!s) { html += '<div class="inv-slot is-empty" aria-hidden="true"></div>'; continue; }
      var item = market.byId[s.id];
      var name = item ? item.name : 'Item ' + s.id;
      var url = item ? item.iconUrl : '';
      html += '<button class="inv-slot has-item" type="button" data-action="inv-sell" data-id="' + esc(s.id) + '" title="' + esc(name + ' × ' + E.formatFull(s.qty) + ' · click to sell') + '" aria-label="' + esc(name + ', ' + E.formatFull(s.qty) + ' in inventory. Click to sell') + '">' +
        iconHtml(name, url, '') + '<span class="qty">' + E.formatFull(s.qty) + '</span></button>';
    }
    $('invGrid').innerHTML = html;
  }

  function renderAll() {
    renderStats();
    renderOffers();
    renderInventory();
  }

  /* ---------- search dialog ---------- */

  function candidateItems() {
    if (dialog.mode === 'sell') {
      var seen = {}, out = [];
      for (var i = 0; i < state.inventory.length; i++) {
        var s = state.inventory[i];
        if (!s || seen[s.id]) continue;
        var it = market.byId[s.id];
        if (it) { seen[s.id] = true; out.push(it); }
      }
      return out;
    }
    return market.items;
  }

  function searchScore(name, terms) {
    if (!terms.length) return 0;
    var lower = name.toLowerCase();
    if (lower.indexOf(terms.join(' ')) === 0) return 0; // name starts with the search
    var allWords = true;
    for (var i = 0; i < terms.length; i++) {
      var esc = terms[i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (!new RegExp('(^|[^a-z0-9])' + esc).test(lower)) { allWords = false; break; }
    }
    return allWords ? 1 : 2; // whole-word match beats a match inside a word
  }

  function filterAndSort(items) {
    var q = dialog.query.trim().toLowerCase();
    var terms = q ? q.split(/\s+/) : [];
    var out = items.filter(function (it) {
      if (dialog.category !== 'all' && it.category !== dialog.category) return false;
      if (!terms.length) return true;
      var name = it.name.toLowerCase();
      for (var i = 0; i < terms.length; i++) if (name.indexOf(terms[i]) === -1) return false;
      return true;
    });
    var sort = dialog.sort;
    if (dialog.mode === 'sell' && sort === 'price-desc') sort = 'volume-desc';
    out.sort(function (a, b) {
      if (terms.length) {
        var sa = searchScore(a.name, terms), sb = searchScore(b.name, terms);
        if (sa !== sb) return sa - sb; // best name match first when searching
      }
      if (sort === 'price-desc') return b.high - a.high || a.name.localeCompare(b.name);
      if (sort === 'price-asc') return a.high - b.high || a.name.localeCompare(b.name);
      if (sort === 'volume-desc') return b.volume - a.volume || a.name.localeCompare(b.name);
      if (sort === 'margin-desc') {
        var ma = E.itemMargin(a), mb = E.itemMargin(b);
        if (ma == null) ma = -Infinity;
        if (mb == null) mb = -Infinity;
        return mb - ma || b.volume - a.volume;
      }
      return a.name.localeCompare(b.name);
    });
    return out;
  }

  function catLabel(id) {
    for (var i = 0; i < E.CATEGORIES.length; i++) if (E.CATEGORIES[i].id === id) return E.CATEGORIES[i].label;
    return 'Other';
  }

  function renderChips(items) {
    var counts = { all: items.length };
    items.forEach(function (it) { counts[it.category] = (counts[it.category] || 0) + 1; });
    var html = '';
    E.CATEGORIES.forEach(function (c) {
      var n = counts[c.id] || 0;
      if (c.id !== 'all' && n === 0 && dialog.mode === 'sell') return;
      html += '<button class="chip' + (dialog.category === c.id ? ' is-active' : '') + '" type="button" data-action="category" data-cat="' + c.id + '">' +
        esc(c.label) + (dialog.mode === 'buy' ? ' <small>' + E.formatFull(n) + '</small>' : '') + '</button>';
    });
    $('catChips').innerHTML = html;
  }

  function rowHtml(item) {
    var own = E.invCount(state.inventory, item.id);
    var cat = catLabel(item.category);
    var tags = '';
    if (item.members) tags += '<span class="tag tag-p2p">Members</span>';
    if (dialog.mode === 'sell' && own > 0) tags += '<span class="tag tag-own">You own ' + E.formatFull(own) + '</span>';
    var limitText = item.limit ? ('Limit ' + E.formatFull(item.limit) + ' / 4h') : 'No buy limit listed';
    var nums;
    if (dialog.mode === 'sell') {
      nums = '<div class="hi">Sell now ' + E.formatFull(item.low) + '</div><div class="lo">Buy now ' + E.formatFull(item.high) + '</div>';
    } else {
      var m = E.itemMargin(item);
      var mCls = m > 0 ? 'pos' : (m < 0 ? 'neg' : 'muted');
      nums = '<div><span class="lo">Buy </span><span class="hi">' + E.formatFull(item.high) + '</span></div>' +
        '<div><span class="lo">Sell </span><span class="lo">' + E.formatFull(item.low) + '</span></div>' +
        '<div class="mg ' + mCls + '">Margin ' + (m > 0 ? '+' : '') + E.formatGp(m) + '</div>';
    }
    return '<button class="item-row" type="button" role="option" data-action="pick-item" data-id="' + esc(item.id) + '">' +
      itemIcon(item, '') +
      '<span class="item-text"><span class="name">' + esc(item.name) + tags + '</span>' +
      '<span class="meta"><span>' + esc(cat) + '</span><span>' + limitText + '</span><span>' + E.formatGp(item.volume) + ' traded / 1h</span></span></span>' +
      '<span class="nums">' + nums + '</span></button>';
  }

  function renderResults() {
    var candidates = candidateItems();
    var list = filterAndSort(candidates);
    var listEl = $('resultList');
    if (!candidates.length) {
      listEl.innerHTML = '<div class="list-empty">' + (dialog.mode === 'sell'
        ? 'Your inventory is empty. Buy some items first, then come back to sell them.'
        : 'No items are available. Prices may still be loading.') + '</div>';
      $('listFoot').textContent = '';
      return;
    }
    if (!list.length) {
      listEl.innerHTML = '<div class="list-empty">No item matches that search. Try a shorter name or another category.</div>';
      $('listFoot').textContent = '';
      return;
    }
    var shown = list.slice(0, MAX_ROWS);
    listEl.innerHTML = shown.map(rowHtml).join('');
    $('listFoot').textContent = list.length > MAX_ROWS
      ? 'Showing ' + MAX_ROWS + ' of ' + E.formatFull(list.length) + ' items, highest value first. Type a name to narrow the list.'
      : E.formatFull(list.length) + (list.length === 1 ? ' item' : ' items') + ' · prices from the OSRS Wiki, updated ' + (market.updatedAt ? clock(market.updatedAt) : 'soon') + '.';
  }

  function openSearch(mode) {
    if (!market.items.length) { toast('Prices are still loading. Try again in a moment.'); return; }
    dialog.mode = mode;
    dialog.item = null;
    dialog.query = '';
    dialog.category = 'all';
    dialog.sort = 'price-desc';
    $('searchInput').value = '';
    $('sortSelect').value = 'price-desc';
    $('modalTitle').textContent = mode === 'buy' ? 'Buy items' : 'Sell items';
    $('searchHint').textContent = mode === 'buy'
      ? 'Pick an item to buy. Your offer uses one of the 6 offer slots. Prices are live.'
      : 'Pick an item from your inventory to sell. Prices are live.';
    $('searchStep').hidden = false;
    $('offerStep').hidden = true;
    renderChips(candidateItems());
    renderResults();
    openModal();
    var input = $('searchInput');
    setTimeout(function () { try { input.focus(); } catch (e) { /* ignore */ } }, 30);
  }

  function openModal() {
    dialog.open = true;
    $('modal').hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeModal() {
    dialog.open = false;
    dialog.item = null;
    $('modal').hidden = true;
    document.body.style.overflow = '';
  }

  /* ---------- offer step ---------- */

  function quickPriceButtons(item) {
    var mid = Math.floor((item.high + item.low) / 2);
    if (dialog.mode === 'buy') {
      return '<button class="qb" type="button" data-action="set-price" data-price="' + item.high + '">Instant buy ' + E.formatFull(item.high) + '</button>' +
        '<button class="qb" type="button" data-action="set-price" data-price="' + mid + '">Mid ' + E.formatFull(mid) + '</button>' +
        '<button class="qb" type="button" data-action="set-price" data-price="' + item.low + '">Instant sell ' + E.formatFull(item.low) + '</button>';
    }
    return '<button class="qb" type="button" data-action="set-price" data-price="' + item.low + '">Instant sell ' + E.formatFull(item.low) + '</button>' +
      '<button class="qb" type="button" data-action="set-price" data-price="' + mid + '">Mid ' + E.formatFull(mid) + '</button>' +
      '<button class="qb" type="button" data-action="set-price" data-price="' + item.high + '">Instant buy ' + E.formatFull(item.high) + '</button>';
  }

  /* Buy limit left: filled buys since the last 4-hour reset plus open buy offers for the same item. */
  function limitLeftApp(item) {
    if (!item.limit) return Infinity;
    var now = Date.now();
    var used = E.boughtInWindow(state.buys, item.id, now);
    for (var i = 0; i < state.offers.length; i++) {
      var o = state.offers[i];
      if (o && o.side === 'buy' && o.id === item.id) used += Math.max(0, o.qty - o.filled);
    }
    return Math.max(0, item.limit - used);
  }

  function maxBuyQty(item, price) {
    var cashQty = price > 0 ? Math.floor(state.cash / price) : 0;
    var lim = limitLeftApp(item);
    return Math.max(0, Math.min(cashQty, lim));
  }

  function pickItem(id) {
    var item = market.byId[String(id)];
    if (!item) return;
    dialog.item = item;
    var now = Date.now();
    if (dialog.mode === 'buy') {
      var budget = Math.floor(state.cash / item.high);
      var lim = limitLeftApp(item);
      var qty = Math.max(0, Math.min(budget, lim));
      dialog.price = item.high;
      dialog.qty = qty > 0 ? Math.min(qty, 10) : 0;
      if (dialog.qty === 0 && budget > 0 && lim > 0) dialog.qty = 1;
    } else {
      dialog.price = item.low;
      dialog.qty = E.invCount(state.inventory, item.id);
    }
    renderOfferStep();
    $('searchStep').hidden = true;
    $('offerStep').hidden = false;
  }

  function renderOfferStep() {
    var item = dialog.item;
    if (!item) return;
    var buy = dialog.mode === 'buy';
    var lim = limitLeftApp(item);
    var limText = item.limit ? (E.formatFull(item.limit) + ' per 4h · ' + (lim === Infinity ? 'unlimited' : E.formatFull(lim) + ' left now')) : 'No buy limit listed';
    var tags = '';
    if (item.members) tags += '<span class="tag tag-p2p">Members</span>';
    tags += '<span class="tag">' + esc(catLabel(item.category)) + '</span>';
    tags += '<span>' + limText + '</span><span>' + E.formatGp(item.volume) + ' traded / 1h</span>';

    var qtyQuick;
    if (buy) {
      var maxQ = maxBuyQty(item, dialog.price);
      qtyQuick = '<button class="qb" type="button" data-action="set-qty" data-qty="1">1</button>' +
        '<button class="qb" type="button" data-action="set-qty" data-qty="10">10</button>' +
        '<button class="qb" type="button" data-action="set-qty" data-qty="100">100</button>' +
        '<button class="qb" type="button" data-action="set-qty" data-qty="max">Max (' + E.formatFull(maxQ) + ')</button>';
    } else {
      var own = E.invCount(state.inventory, item.id);
      qtyQuick = '<button class="qb" type="button" data-action="set-qty" data-qty="1">1</button>' +
        '<button class="qb" type="button" data-action="set-qty" data-qty="half">Half</button>' +
        '<button class="qb" type="button" data-action="set-qty" data-qty="max">All (' + E.formatFull(own) + ')</button>';
    }

    $('offerStep').innerHTML =
      '<div class="offer-item-head">' + itemIcon(item, 'is-lg') +
        '<div><h3>' + (buy ? 'Buy ' : 'Sell ') + esc(item.name) + '</h3><div class="meta">' + tags + '</div></div></div>' +
      '<div class="kv-grid">' +
        '<div class="kv"><span>Instant buy</span><b>' + E.formatFull(item.high) + '</b></div>' +
        '<div class="kv"><span>Instant sell</span><b>' + E.formatFull(item.low) + '</b></div>' +
        '<div class="kv"><span>1h avg buy</span><b>' + (item.avgHigh ? E.formatFull(Math.round(item.avgHigh)) : '—') + '</b></div>' +
        '<div class="kv"><span>1h avg sell</span><b>' + (item.avgLow ? E.formatFull(Math.round(item.avgLow)) : '—') + '</b></div>' +
      '</div>' +
      '<div class="history" id="priceHistory" hidden></div>' +
      '<div class="form-grid">' +
        '<div class="field"><label for="qtyInput">Quantity</label>' +
          '<input id="qtyInput" type="number" min="1" step="1" inputmode="numeric" value="' + (dialog.qty || '') + '">' +
          '<div class="quick-btns" id="qtyQuick">' + qtyQuick + '</div></div>' +
        '<div class="field"><label for="priceInput">Price per item (gp)</label>' +
          '<input id="priceInput" type="number" min="1" step="1" inputmode="numeric" value="' + (dialog.price || '') + '">' +
          '<div class="quick-btns" id="priceQuick">' + quickPriceButtons(item) + '</div></div>' +
      '</div>' +
      '<div class="summary" id="offerSummary"></div>' +
      '<div class="modal-actions">' +
        '<button class="btn" type="button" data-action="offer-back">Back to list</button>' +
        '<button class="btn btn-primary" type="button" id="confirmOffer">' + (buy ? 'Place buy offer' : 'Place sell offer') + '</button>' +
      '</div>';

    updateSummary();
    loadHistory(item.id, '24h');
  }

  /* ---------- price history (item offer step) ---------- */

  var historyState = { id: null, lookback: '24h' };

  function historyHeadHtml() {
    var lb = historyState.lookback;
    return '<div class="history-head"><span class="history-title">Price history</span>' +
      '<span class="history-tabs" role="group" aria-label="Price history range">' +
        '<button class="qb' + (lb === '24h' ? ' is-active' : '') + '" type="button" data-action="history-range" data-lookback="24h">24h</button>' +
        '<button class="qb' + (lb === '7d' ? ' is-active' : '') + '" type="button" data-action="history-range" data-lookback="7d">7d</button>' +
      '</span></div>';
  }

  function historyRangeLabel(sec, span) {
    var d = new Date(sec * 1000);
    function two(n) { return n < 10 ? '0' + n : '' + n; }
    if (span > 36 * 3600) return (d.getMonth() + 1) + '/' + d.getDate();
    return two(d.getHours()) + ':' + two(d.getMinutes());
  }

  function historyChartHtml(body) {
    var rows = (body && Array.isArray(body.data)) ? body.data.slice() : [];
    rows = rows.filter(function (r) { return r && Number(r.timestamp) > 0; });
    rows.sort(function (a, b) { return a.timestamp - b.timestamp; });
    var min = Infinity, max = -Infinity, count = 0;
    rows.forEach(function (r) {
      ['avgHighPrice', 'avgLowPrice'].forEach(function (k) {
        var v = Number(r[k]);
        if (v > 0) { if (v < min) min = v; if (v > max) max = v; count++; }
      });
    });
    if (!count) return '<div class="history-note">No trades for this item in the last ' + (historyState.lookback === '7d' ? '7 days' : '24 hours') + '.</div>';
    var W = 600, H = 96, P = 6;
    var t0 = rows[0].timestamp, t1 = rows[rows.length - 1].timestamp;
    var tSpan = Math.max(1, t1 - t0);
    var vSpan = (max - min) || 1;
    function x(t) { return P + ((t - t0) / tSpan) * (W - 2 * P); }
    function y(v) { return H - P - ((v - min) / vSpan) * (H - 2 * P); }
    function path(key) {
      var d = '', pen = false;
      rows.forEach(function (r) {
        var v = Number(r[key]);
        if (!(v > 0)) { pen = false; return; }
        d += (pen ? 'L' : 'M') + x(r.timestamp).toFixed(1) + ' ' + y(v).toFixed(1) + ' ';
        pen = true;
      });
      return d.trim();
    }
    var hiPath = path('avgHighPrice'), loPath = path('avgLowPrice');
    var svg = '<svg class="history-svg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="Price history chart for the last ' + (historyState.lookback === '7d' ? '7 days' : '24 hours') + '">' +
      '<line class="hist-grid" x1="0" y1="' + y(max).toFixed(1) + '" x2="' + W + '" y2="' + y(max).toFixed(1) + '"></line>' +
      '<line class="hist-grid" x1="0" y1="' + y(min).toFixed(1) + '" x2="' + W + '" y2="' + y(min).toFixed(1) + '"></line>' +
      (loPath ? '<path class="hist-lo" d="' + loPath + '"></path>' : '') +
      (hiPath ? '<path class="hist-hi" d="' + hiPath + '"></path>' : '') +
      '</svg>';
    return '<div class="history-legend">' +
        '<span><i class="swatch swatch-hi"></i>Instant buy (avg high)</span>' +
        '<span><i class="swatch swatch-lo"></i>Instant sell (avg low)</span>' +
        '<span class="history-range">' + E.formatFull(Math.round(max)) + ' / ' + E.formatFull(Math.round(min)) + ' gp</span>' +
      '</div>' + svg +
      '<div class="history-axis"><span>' + historyRangeLabel(t0, tSpan) + '</span><span>' + historyRangeLabel(t1, tSpan) + '</span></div>';
  }

  function loadHistory(id, lookback) {
    var box = $('priceHistory');
    if (!box) return;
    historyState.id = String(id);
    historyState.lookback = lookback;
    box.hidden = false;
    box.innerHTML = historyHeadHtml() + '<div class="history-note">Loading price history…</div>';
    var wantId = String(id);
    market.history(id, lookback).then(function (body) {
      if (historyState.id !== wantId || historyState.lookback !== lookback || !dialog.item || dialog.item.id !== wantId) return;
      var b = $('priceHistory');
      if (b) b.innerHTML = historyHeadHtml() + historyChartHtml(body);
    }, function () {
      if (historyState.id !== wantId || historyState.lookback !== lookback || !dialog.item || dialog.item.id !== wantId) return;
      var b = $('priceHistory');
      if (b) b.innerHTML = historyHeadHtml() + '<div class="history-note">Price history is not available right now.</div>';
    });
  }

  function currentQty() { return toInt($('qtyInput') ? $('qtyInput').value : 0); }
  function currentPrice() { return toInt($('priceInput') ? $('priceInput').value : 0); }

  /* Live summary for the offer form. Returns {ok, qty, price} for the confirm handler. */
  function updateSummary() {
    var item = dialog.item;
    var summary = $('offerSummary');
    var confirmBtn = $('confirmOffer');
    if (!item || !summary) return { ok: false, qty: 0, price: 0 };

    var buy = dialog.mode === 'buy';
    var qty = currentQty();
    var price = currentPrice();
    var now = Date.now();
    var plan = price > 0 ? E.planFill({ side: dialog.mode, price: price, high: item.high, low: item.low, volume: item.volume }) : null;
    var errors = [];
    var rows = '';
    var fillHtml = '';

    if (qty < 1) errors.push('Enter a quantity of at least 1.');
    if (price < 1) errors.push('Enter a price of at least 1 gp.');

    if (buy) {
      var total = qty * price;
      if (qty > 0 && price > 0 && total > state.cash) errors.push('You need ' + E.formatFull(total - state.cash) + ' more gp for this offer.');
      var lim = limitLeftApp(item);
      if (lim === 0) errors.push('Buy limit reached for this item. It resets at ' + E.formatResetTime(now) + '.');
      else if (qty > lim) errors.push('Buy limit: only ' + E.formatFull(lim) + ' more can be bought before the reset at ' + E.formatResetTime(now) + '.');
      if (E.invCount(state.inventory, item.id) === 0 && E.invFree(state.inventory) === 0) errors.push('Your inventory is full. Sell an item stack first.');
      rows += '<div class="summary-row"><span>Total cost (held while the offer is open)</span><b>' + E.formatFull(total) + ' gp</b></div>';
      if (plan && qty > 0) {
        var unitProfit = E.marginPerItem(plan.fillPrice, item.low, item.name);
        var prof = unitProfit * qty;
        rows += '<div class="summary-row"><span>Profit if sold at the instant sell price now</span><b class="' + (prof > 0 ? 'pos' : (prof < 0 ? 'neg' : '')) + '">' + E.formatSigned(prof) + ' gp</b></div>';
        if (total > 0) rows += '<div class="summary-row"><span>Return on cost</span><b>' + ((prof / total) * 100).toFixed(1) + '%</b></div>';
        var secs = E.estimateSeconds(plan, qty);
        fillHtml = '<div class="fill-box tone-' + plan.tone + '"><b>' + esc(plan.label) + '</b>' + (plan.kind === 'instant' ? '' : ' · <span class="eta">' + esc(E.describeEta(secs)) + '</span>') + '<br>' + esc(plan.detail) +
          (plan.kind === 'slow' ? ' This is an estimate from the last hour of trade volume.' : '') + '</div>';
      }
    } else {
      var own = E.invCount(state.inventory, item.id);
      if (qty > own) errors.push('You only own ' + E.formatFull(own) + ' × ' + item.name + '.');
      if (plan && qty > 0) {
        var eachTax = E.taxPerItem(plan.fillPrice, item.name);
        var totalTax = eachTax * qty;
        var net = (plan.fillPrice - eachTax) * qty;
        rows += '<div class="summary-row"><span>You receive (after tax)</span><b>' + E.formatFull(net) + ' gp</b></div>';
        rows += '<div class="summary-row"><span>Grand Exchange tax</span><b>' + (totalTax > 0 ? '−' + E.formatFull(totalTax) + ' gp' : 'None') + '</b></div>';
        var secs2 = E.estimateSeconds(plan, qty);
        fillHtml = '<div class="fill-box tone-' + plan.tone + '"><b>' + esc(plan.label) + '</b>' + (plan.kind === 'instant' ? '' : ' · <span class="eta">' + esc(E.describeEta(secs2)) + '</span>') + '<br>' + esc(plan.detail) +
          (plan.kind === 'slow' ? ' This is an estimate from the last hour of trade volume.' : '') + '</div>';
      }
    }

    var html = rows + fillHtml;
    if (errors.length) html += errors.map(function (e) { return '<div class="warn-line">' + esc(e) + '</div>'; }).join('');
    if (!rows && !fillHtml && !errors.length) html += '<div class="summary-row"><span>Enter a quantity and a price to see the result.</span></div>';
    summary.innerHTML = html;

    var ok = errors.length === 0 && !!plan;
    if (confirmBtn) confirmBtn.disabled = !ok;
    return { ok: ok, qty: qty, price: price };
  }

  function confirmOffer() {
    var v = updateSummary();
    if (!v.ok || !dialog.item) return;
    var item = dialog.item;
    var mode = dialog.mode;
    if (placeOffer(mode, item, v.qty, v.price)) closeModal();
    else if (dialog.open) updateSummary(); // show the new state (cash changed, etc.)
  }

  /* ---------- events ---------- */

  function bind() {
    $('amountGrid').addEventListener('click', function (ev) {
      var btn = ev.target.closest('.amount-btn');
      if (!btn) return;
      chooseAmount(btn.getAttribute('data-amount'));
    });
    $('customAmount').addEventListener('input', syncStart);
    $('startBtn').addEventListener('click', startGame);
    $('startError').addEventListener('click', function (ev) {
      if (ev.target.closest('[data-action="retry-prices"]')) loadPrices();
    });
    $('resetGame').addEventListener('click', function () {
      if (window.confirm('Reset your game and clear your saved progress?')) backToStart();
    });
    $('btnBuy').addEventListener('click', function () { openSearch('buy'); });
    $('btnSell').addEventListener('click', function () { openSearch('sell'); });

    $('offerGrid').addEventListener('click', function (ev) {
      var cancel = ev.target.closest('[data-action="cancel-offer"]');
      if (cancel) {
        var slot = Number(cancel.getAttribute('data-slot'));
        if (cancelOffer(slot, false)) { renderAll(); save(); }
        return;
      }
      var empty = ev.target.closest('[data-action="empty-slot"]');
      if (empty) openSearch('buy');
    });

    $('invGrid').addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-action="inv-sell"]');
      if (!btn) return;
      if (!market.items.length) { toast('Prices are still loading.'); return; }
      openSearch('sell');
      var id = btn.getAttribute('data-id');
      if (market.byId[id] && E.invCount(state.inventory, id) > 0) pickItem(id);
    });

    $('modalClose').addEventListener('click', closeModal);
    $('modal').addEventListener('mousedown', function (ev) { if (ev.target === $('modal')) closeModal(); });

    $('searchInput').addEventListener('input', function () {
      dialog.query = $('searchInput').value || '';
      renderResults();
    });
    $('sortSelect').addEventListener('change', function () {
      dialog.sort = $('sortSelect').value;
      renderResults();
    });
    $('catChips').addEventListener('click', function (ev) {
      var chip = ev.target.closest('[data-action="category"]');
      if (!chip) return;
      dialog.category = chip.getAttribute('data-cat');
      renderChips(candidateItems());
      renderResults();
    });
    $('resultList').addEventListener('click', function (ev) {
      var row = ev.target.closest('[data-action="pick-item"]');
      if (row) pickItem(row.getAttribute('data-id'));
    });

    $('offerStep').addEventListener('click', function (ev) {
      var back = ev.target.closest('[data-action="offer-back"]');
      if (back) {
        $('offerStep').hidden = true;
        $('searchStep').hidden = false;
        renderChips(candidateItems());
        renderResults();
        try { $('searchInput').focus(); } catch (e) { /* ignore */ }
        return;
      }
      var rangeBtn = ev.target.closest('[data-action="history-range"]');
      if (rangeBtn) {
        if (dialog.item) loadHistory(dialog.item.id, rangeBtn.getAttribute('data-lookback') || '24h');
        return;
      }
      var priceBtn = ev.target.closest('[data-action="set-price"]');
      if (priceBtn) {
        $('priceInput').value = priceBtn.getAttribute('data-price');
        dialog.price = currentPrice();
        var q = $('qtyQuick');
        if (q && dialog.mode === 'buy') {
          var maxQ = maxBuyQty(dialog.item, dialog.price);
          var maxBtn = q.querySelector('[data-qty="max"]');
          if (maxBtn) maxBtn.textContent = 'Max (' + E.formatFull(maxQ) + ')';
        }
        updateSummary();
        return;
      }
      var qtyBtn = ev.target.closest('[data-action="set-qty"]');
      if (qtyBtn) {
        var kind = qtyBtn.getAttribute('data-qty');
        var item = dialog.item;
        var val;
        if (kind === 'max') val = dialog.mode === 'buy' ? maxBuyQty(item, currentPrice()) : E.invCount(state.inventory, item.id);
        else if (kind === 'half') val = Math.max(1, Math.floor(E.invCount(state.inventory, item.id) / 2));
        else val = Number(kind) || 1;
        if (val < 1) val = 0;
        $('qtyInput').value = val > 0 ? val : '';
        dialog.qty = val;
        updateSummary();
        return;
      }
      if (ev.target.closest('#confirmOffer')) confirmOffer();
    });

    $('offerStep').addEventListener('input', function () {
      dialog.qty = currentQty();
      dialog.price = currentPrice();
      updateSummary();
    });
    $('offerStep').addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') { ev.preventDefault(); confirmOffer(); }
    });

    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && dialog.open) closeModal();
    });

    setInterval(tick, 250);
    statusTimer = setInterval(function () {
      if (state.started) renderStats();
    }, 1000);
    setInterval(function () {
      if (!document.hidden) refreshPrices();
    }, REFRESH_MS);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && market.updatedAt && Date.now() - market.updatedAt > REFRESH_MS) refreshPrices();
    });
  }

  /* ---------- boot ---------- */

  function boot() {
    bind();
    restoreSave();
    syncStart();
    liveStatus();
    if (state.started) renderAll();
    loadPrices();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
