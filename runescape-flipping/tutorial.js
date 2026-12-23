/* GE Flipper tutorial page. Interactive lessons that use live prices. */
(function () {
  'use strict';

  var E = window.GEEngine;
  var market = window.GEMarket.create();

  var STORE_KEY = 'ge-tutorial-v1';
  var SPEED = 30;          // lesson clock: 30 game seconds per real second
  var TICK_MS = 100;
  var REFRESH_MS = 60000;
  var LESSON_COUNT = 7;

  function defaultSim() {
    return { itemId: null, cash: 1000000, startCash: 1000000, inv: {}, cost: {} };
  }

  function defaultProgress() {
    return { done: [], current: 'basics', sim: defaultSim() };
  }

  var progress = defaultProgress();
  var ui = {
    pick2: null,
    pick3: null,
    quiz1: null,
    rules: [null, null, null],
    form: { buyQty: null, buyPrice: null, sellQty: null, sellPrice: null },
    buyMsg: '',
    sellMsg: '',
    buyDone: false,
    sellDone: false
  };
  var run = { buy: null, sell: null };
  var pricesReady = false;
  var toastTimer = null;

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function toInt(v) { var n = Math.floor(Number(v)); return isFinite(n) && n > 0 ? n : 0; }

  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.add('is-show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('is-show'); }, 3000);
  }

  function clock(ts) {
    var d = new Date(ts);
    function two(n) { return n < 10 ? '0' + n : '' + n; }
    return two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds());
  }

  function setStatus(text, cls) {
    var el = $('priceStatus');
    if (!el) return;
    el.textContent = text;
    el.className = 'meta-pill' + (cls ? ' ' + cls : '');
  }

  function liveStatus() {
    if (market.fallback) setStatus('Saved prices · ' + clock(market.fallbackTime), 'is-fallback');
    else if (market.updatedAt) setStatus('Live prices · ' + clock(market.updatedAt), '');
    else if (market.error) setStatus('Live prices are offline', 'is-offline');
    else setStatus('Loading live prices…', 'is-loading');
  }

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

  /* ---------- progress ---------- */

  function saveProgress() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(progress)); } catch (e) { /* ignore */ }
  }

  function loadProgress() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return;
      var d = JSON.parse(raw);
      if (!d || typeof d !== 'object') return;
      progress.done = Array.isArray(d.done) ? d.done.filter(function (x) { return typeof x === 'string'; }) : [];
      progress.current = typeof d.current === 'string' ? d.current : 'basics';
      var s = d.sim && typeof d.sim === 'object' ? d.sim : {};
      progress.sim = {
        itemId: s.itemId ? String(s.itemId) : null,
        cash: isFinite(s.cash) ? Math.max(0, Math.floor(s.cash)) : 1000000,
        startCash: isFinite(s.startCash) ? Math.max(1, Math.floor(s.startCash)) : 1000000,
        inv: s.inv && typeof s.inv === 'object' ? s.inv : {},
        cost: s.cost && typeof s.cost === 'object' ? s.cost : {}
      };
    } catch (e) { progress = defaultProgress(); }
  }

  function isDone(id) { return progress.done.indexOf(id) !== -1; }

  function markDone(id) {
    if (isDone(id)) return;
    progress.done.push(id);
    saveProgress();
    renderSidebar();
    syncFoot();
    var st = $('taskState');
    if (st) st.classList.add('is-done');
    var top = $('taskStateText');
    if (top) top.textContent = 'Task complete';
  }

  function resetPractice() {
    run.buy = null;
    run.sell = null;
    progress.sim = defaultSim();
    ui.form = { buyQty: null, buyPrice: null, sellQty: null, sellPrice: null };
    ui.buyMsg = '';
    ui.sellMsg = '';
    ui.buyDone = false;
    ui.sellDone = false;
    progress.sim.itemId = null;
    saveProgress();
  }

  /* ---------- helpers ---------- */

  function topByVolume(n) {
    return market.items.slice().sort(function (a, b) { return b.volume - a.volume || a.name.localeCompare(b.name); }).slice(0, n);
  }

  function practiceItem() {
    var sim = progress.sim;
    if (sim.itemId && market.byId[sim.itemId]) return market.byId[sim.itemId];
    var best = null;
    market.items.forEach(function (it) {
      if (it.limit >= 1000 && it.high >= 40 && it.high <= 5000 && it.volume > 50000 && E.itemMargin(it) > 0) {
        if (!best || it.volume > best.volume) best = it;
      }
    });
    if (!best) {
      market.items.forEach(function (it) {
        if (it.limit >= 1000 && it.high >= 40 && it.high <= 5000 && it.volume > 50000) {
          if (!best || it.volume > best.volume) best = it;
        }
      });
    }
    if (!best) best = topByVolume(1)[0] || null;
    if (best) { sim.itemId = best.id; saveProgress(); }
    return best;
  }

  function ownedQty(id) { return Math.max(0, Math.floor(Number(progress.sim.inv[id]) || 0)); }
  function costBasis(id) { return Math.max(0, Number(progress.sim.cost[id]) || 0); }

  var LESSONS = [
    { id: 'basics', label: 'What is flipping?' },
    { id: 'prices', label: 'Read the market' },
    { id: 'choose', label: 'Pick a good item' },
    { id: 'buy', label: 'Set up a buy offer' },
    { id: 'sell', label: 'Sell for a profit' },
    { id: 'rules', label: 'Rules and risks' },
    { id: 'next', label: 'Your turn' }
  ];

  function lessonIndex(id) {
    for (var i = 0; i < LESSONS.length; i++) if (LESSONS[i].id === id) return i;
    return 0;
  }

  /* ---------- shared lesson chrome ---------- */

  function footHtml() {
    var idx = lessonIndex(progress.current);
    var prev = idx > 0 ? LESSONS[idx - 1] : null;
    var next = idx < LESSONS.length - 1 ? LESSONS[idx + 1] : null;
    return '<div class="lesson-foot">' +
      '<span class="task-state" id="taskState"><span class="task-check" aria-hidden="true">✓</span><span id="taskStateText">Finish the task to unlock the next lesson</span></span>' +
      '<div class="widget-row">' +
        (prev ? '<button class="btn btn-sm" type="button" data-nav="' + prev.id + '">← ' + esc(prev.label) + '</button>' : '') +
        (next ? '<button class="btn btn-primary btn-sm" type="button" data-nav="' + next.id + '" id="nextBtn">Next: ' + esc(next.label) + ' →</button>' : '') +
      '</div></div>';
  }

  function syncFoot() {
    var st = $('taskState');
    var txt = $('taskStateText');
    var next = $('nextBtn');
    var done = isDone(progress.current);
    if (st) st.classList.toggle('is-done', done);
    if (txt) txt.textContent = done ? 'Task complete' : 'Finish the task to unlock the next lesson';
    if (next) { next.disabled = !done; next.textContent = 'Next: ' + next.getAttribute('data-label') + ' →'; }
  }

  function renderSidebar() {
    var html = '';
    LESSONS.forEach(function (l, i) {
      var cls = 'tut-lesson-btn' + (l.id === progress.current ? ' is-active' : '') + (isDone(l.id) ? ' is-done' : '');
      html += '<li><button class="' + cls + '" type="button" data-nav="' + l.id + '">' +
        '<span class="tut-num" aria-hidden="true">' + (isDone(l.id) ? '✓' : (i + 1)) + '</span><span>' + esc(l.label) + '</span></button></li>';
    });
    $('tutLessons').innerHTML = html;
    var doneCount = 0;
    LESSONS.forEach(function (l) { if (isDone(l.id)) doneCount++; });
    $('tutProgressNum').textContent = doneCount + ' / ' + LESSONS.length;
    $('tutProgressBar').style.width = Math.round((doneCount / LESSONS.length) * 100) + '%';
  }

  /* ================= Lesson 1: basics ================= */

  function htmlBasics() {
    var answered = ui.quiz1;
    var solved = answered === 'high';
    function opt(key, text) {
      var cls = 'quiz-opt';
      var mark = '';
      if (answered) {
        if (key === 'high') { cls += ' is-right'; mark = '✓'; }
        else if (key === answered) { cls += ' is-wrong'; mark = '✕'; }
      }
      return '<button class="' + cls + '" type="button" data-quiz1="' + key + '"' + (solved ? ' disabled' : '') + '>' +
        '<span class="mark" aria-hidden="true">' + (mark || (key === 'low' ? 'A' : 'B')) + '</span>' + esc(text) + '</button>';
    }
    var fb = '';
    if (answered) {
      fb = answered === 'high'
        ? '<div class="feedback is-good">Correct. You pay the instant buy price. That is the "high" price. If you offer more, the game gives the extra coins back.</div>'
        : '<div class="feedback is-bad">Not quite. The instant sell price is what you get when you sell right now. To buy right now, you pay the instant buy price. Try again.</div>';
    }
    return '<div class="lesson-card">' +
      '<div class="lesson-kicker">Lesson 1 of 7</div>' +
      '<h1>What is flipping?</h1>' +
      '<p class="lead">Flipping means buying an item for a low price and selling it for a higher price. The Grand Exchange (GE) does the trading for you while you wait.</p>' +
      '<ul class="lesson-list">' +
        '<li><b>You make an offer.</b> You say what item you want, how many, and the price you will pay.</li>' +
        '<li><b>The GE matches offers.</b> Your offer fills when another player takes it. You have 6 offer slots.</li>' +
        '<li><b>You keep the difference.</b> Buy low, sell high. The profit is yours, minus a small tax on sales.</li>' +
      '</ul>' +
      '<p style="margin-top:12px">Example: an Abyssal whip has an instant buy price of <b>700,502 gp</b> and an instant sell price of <b>681,366 gp</b>. You want to buy one right now. Which price do you pay?</p>' +
      '<div class="quiz" role="group" aria-label="Quiz">' +
        opt('low', '681,366 gp: the instant sell price (low)') +
        opt('high', '700,502 gp: the instant buy price (high)') +
      '</div>' +
      fb +
      footHtml() +
    '</div>';
  }

  function bindBasics(el) {
    el.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-quiz1]');
      if (!b) return;
      var key = b.getAttribute('data-quiz1');
      if (key === 'high') { ui.quiz1 = 'high'; markDone('basics'); renderLesson(true); }
      else { ui.quiz1 = key === ui.quiz1 ? null : 'low'; renderLesson(true); }
    });
  }

  /* ================= Lesson 2: read the market ================= */

  function marketPickHtml() {
    var list = topByVolume(30);
    var picked = ui.pick2 && market.byId[ui.pick2] ? market.byId[ui.pick2] : null;
    var options = list.map(function (it) {
      return '<option value="' + esc(it.id) + '"' + (picked && picked.id === it.id ? ' selected' : '') + '>' + esc(it.name) + ' · ' + E.formatGp(it.volume) + ' traded/h</option>';
    }).join('');
    var detail, fb = '';
    if (!picked) {
      detail = '<div class="callout">Pick an item above to see its numbers. The list shows the 30 most traded items right now.</div>';
    } else {
      var tax = E.taxPerItem(picked.high, picked.name);
      var net = picked.high - tax;
      var profit = net - picked.low;
      var roi = picked.low > 0 ? (profit / picked.low) * 100 : 0;
      detail = '<div class="kv-grid" style="margin-top:12px">' +
        '<div class="kv"><span>Instant buy (high)</span><b>' + E.formatFull(picked.high) + '</b></div>' +
        '<div class="kv"><span>Instant sell (low)</span><b>' + E.formatFull(picked.low) + '</b></div>' +
        '<div class="kv"><span>Tax on a sale at high</span><b>' + (tax > 0 ? E.formatFull(tax) : 'None') + '</b></div>' +
        '<div class="kv"><span>Profit per item after tax</span><b class="' + (profit > 0 ? 'pos' : (profit < 0 ? 'neg' : '')) + '">' + (profit > 0 ? '+' : '') + E.formatFull(profit) + '</b></div>' +
      '</div>' +
      '<div class="summary" style="margin-top:10px">' +
        '<div class="summary-row"><span>If you buy at the instant sell price and sell at the instant buy price:</span><b>' + E.formatFull(picked.low) + ' → ' + E.formatFull(picked.high) + '</b></div>' +
        '<div class="summary-row"><span>You get after tax (' + E.TAX_RATE_PERCENT + '% rounded down, max ' + E.formatGp(E.TAX_CAP) + ' gp per item)</span><b>' + E.formatFull(net) + ' gp</b></div>' +
        '<div class="summary-row"><span>Return on the money you put in</span><b>' + roi.toFixed(2) + '%</b></div>' +
      '</div>';
    }
    if (ui.pick2 && picked) {
      if (picked.exemptTax) fb = '';
    }
    if (picked) {
      var p = E.itemMargin(picked);
      if (isDone('prices')) {
        fb = '<div class="feedback is-good">Task complete. ' + (p > 0
          ? 'This item has a positive margin: about ' + E.formatSigned(profit) + ' gp per item after tax.'
          : 'A negative margin is normal too. Many items cost more to buy than they sell for. Pick another item and watch the margin change.') + '</div>';
      } else if (p > 0) {
        fb = '<div class="feedback is-good">Good pick. The margin is positive after tax: about ' + E.formatSigned(profit) + ' gp per item. Task complete.</div>';
      } else {
        fb = '<div class="feedback is-bad">This item has no margin right now: you would pay more than you get back after tax. Try another item.</div>';
      }
    }
    return '<div class="widget">' +
      '<div class="widget-head"><div class="widget-title"><span class="dot"></span>Try it: read one live item</div><div class="widget-sub">Live prices from the OSRS Wiki</div></div>' +
      '<div class="widget-row"><label for="pick2" class="widget-sub">Item</label><select id="pick2" aria-label="Pick an item">' + options + '</select></div>' +
      detail + fb +
    '</div>';
  }

  function htmlPrices() {
    return '<div class="lesson-card">' +
      '<div class="lesson-kicker">Lesson 2 of 7</div>' +
      '<h1>Read the market</h1>' +
      '<p class="lead">Every item has two prices. Learn them and you can see profit before you spend a single coin.</p>' +
      '<ul class="lesson-list">' +
        '<li><b>Instant buy price (high):</b> what you pay to get the item now. This is the top of the spread.</li>' +
        '<li><b>Instant sell price (low):</b> what you get if you sell the item now. This is the bottom of the spread.</li>' +
        '<li><b>Spread:</b> the gap between the two. This is where your profit comes from.</li>' +
        '<li><b>Tax:</b> the game takes ' + E.TAX_RATE_PERCENT + '% of each sale, rounded down, up to ' + E.formatGp(E.TAX_CAP) + ' gp per item. Some items are exempt, such as bonds, low-level food and common tools.</li>' +
      '</ul>' +
      '<div class="callout"><b>Margin = instant buy price − tax − instant sell price.</b> If that number is positive, a flip can profit. If the margin is 1 gp on a 5 gp rune, a small price change wipes it out.</div>' +
      '<p style="margin-top:12px"><b>What price do you pay?</b> If you want it fast, offer the instant buy price. If you want a better deal, offer less and wait. Lesson 4 shows how that wait works.</p>' +
      '<p style="margin-top:9px"><b>When to buy?</b> Prices move all day. Check the 1-hour averages and trade volume on the item before you buy. A big gap with high volume usually fills faster than a big gap on an item nobody trades.</p>' +
      marketPickHtml() +
      footHtml() +
    '</div>';
  }

  function bindPrices(el) {
    el.addEventListener('change', function (ev) {
      if (ev.target.id !== 'pick2') return;
      ui.pick2 = ev.target.value;
      var it = market.byId[ui.pick2];
      if (it && (E.itemMargin(it) > 0 || !market.items.some(function (x) { return E.itemMargin(x) > 0 && topByVolume(30).indexOf(x) !== -1; }) || isDone('prices'))) {
        if (E.itemMargin(it) > 0 || !topByVolume(30).some(function (x) { return E.itemMargin(x) > 0; })) markDone('prices');
      }
      renderLesson(true);
    });
  }

  /* ================= Lesson 3: pick a good item ================= */

  function chooseRows() {
    var rows = [];
    var used = {};
    topByVolume(6).forEach(function (it) { if (!used[it.id]) { used[it.id] = true; rows.push(it); } });
    market.items.slice().sort(function (a, b) { return b.volume - a.volume; }).forEach(function (it) {
      if (rows.length >= 10) return;
      if (!used[it.id] && it.limit > 0 && it.limit <= 8 && it.high > 100000) { used[it.id] = true; rows.push(it); }
    });
    market.items.slice().sort(function (a, b) { return b.volume - a.volume; }).forEach(function (it) {
      if (rows.length >= 10) return;
      if (!used[it.id]) { used[it.id] = true; rows.push(it); }
    });
    return rows;
  }

  function htmlChoose() {
    var rows = chooseRows();
    var picked = ui.pick3;
    var body = rows.map(function (it) {
      var m = E.itemMargin(it);
      var cls = 'is-clickable' + (picked === it.id ? ' is-picked' : '');
      return '<tr class="' + cls + '" data-pick3="' + esc(it.id) + '" tabindex="0">' +
        '<td><span class="item-cell">' + itemIcon(it, '') + esc(it.name) + '</span></td>' +
        '<td class="num">' + E.formatFull(it.high) + '</td>' +
        '<td class="num">' + (it.limit ? E.formatFull(it.limit) : 'None listed') + '</td>' +
        '<td class="num">' + E.formatGp(it.volume) + '</td>' +
        '<td class="num ' + (m > 0 ? 'pos' : (m < 0 ? 'neg' : '')) + '">' + (m > 0 ? '+' : '') + E.formatGp(m) + '</td></tr>';
    }).join('');
    var fb = '';
    if (picked && market.byId[picked]) {
      var it = market.byId[picked];
      if (isDone('choose')) {
        fb = '<div class="feedback is-good">Good pick: ' + esc(it.name) + '. High trade volume and a limit of ' + (it.limit ? E.formatFull(it.limit) + ' per 4 hours' : 'none listed') + ' mean offers fill faster.</div>';
      } else {
        fb = '<div class="feedback is-bad">' + esc(it.name) + ' has a buy limit of ' + (it.limit ? E.formatFull(it.limit) + ' per 4 hours' : 'none') + '. That is a slow, risky flip for a beginner. Pick a row with a limit of 100 or more.</div>';
      }
    }
    return '<div class="lesson-card">' +
      '<div class="lesson-kicker">Lesson 3 of 7</div>' +
      '<h1>Pick a good item</h1>' +
      '<p class="lead">Not every item is a good flip. Check three things first: trade volume, buy limit and the margin.</p>' +
      '<ul class="lesson-list">' +
        '<li><b>Trade volume:</b> the number of items traded in the last hour. High volume means your offer fills faster. The top row below trades millions of items per hour.</li>' +
        '<li><b>Buy limit:</b> the most of one item you can buy in a 4-hour window. The limit resets for all items at 00:00, 04:00, 08:00, 12:00, 16:00 and 20:00 UTC (game time). Cheap skilling items often allow thousands. Rare gear often allows only 8 or 4.</li>' +
        '<li><b>Margin:</b> profit per item after tax. A 1 gp margin on a cheap item is fine only if it fills in seconds.</li>' +
      '</ul>' +
      '<div class="callout callout-warn"><b>How much to buy?</b> Never spend all your coins on one item. Start with part of your cash, and stay inside the buy limit. If the price drops, you can still trade another day.</div>' +
      '<div class="table-wrap"><table class="tut-table">' +
        '<thead><tr><th>Item</th><th class="num">Instant buy</th><th class="num">Buy limit</th><th class="num">Traded / 1h</th><th class="num">Margin</th></tr></thead>' +
        '<tbody>' + body + '</tbody></table></div>' +
      '<div class="widget" style="margin-top:14px"><div class="widget-head"><div class="widget-title"><span class="dot"></span>Try it: choose a liquid item</div><div class="widget-sub">Click a row with a buy limit of 100 or more</div></div>' + fb + '</div>' +
      footHtml() +
    '</div>';
  }

  function bindChoose(el) {
    function pick(row) {
      var id = row.getAttribute('data-pick3');
      var it = market.byId[id];
      if (!it) return;
      ui.pick3 = id;
      if (it.limit >= 100) markDone('choose');
      renderLesson(true);
    }
    el.addEventListener('click', function (ev) {
      var row = ev.target.closest('[data-pick3]');
      if (row) pick(row);
    });
    el.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      var row = ev.target.closest('[data-pick3]');
      if (row) { ev.preventDefault(); pick(row); }
    });
  }

  /* ================= Lessons 4 and 5: practice buy + sell ================= */

  function miniOfferBox(side) {
    var o = run[side];
    if (!o) return '';
    var pct = o.qty > 0 ? Math.min(100, (o.progress / o.qty) * 100) : 0;
    var left = o.qty - o.filled;
    var status = o.plan.label;
    if (o.plan.kind === 'slow') status += ' · ' + E.formatFull(left) + ' left · est. ' + E.describeEta(Math.ceil(left / ((o.plan.rate || 0.000001) * SPEED)));
    return '<div class="mini-offer" id="' + side + 'OfferBox">' +
      '<div class="offer-line"><span>Your offer</span><b>' + (side === 'buy' ? 'Buy ' : 'Sell ') + E.formatFull(o.qty) + ' × ' + esc(o.item.name) + ' at ' + E.formatFull(o.price) + ' gp</b></div>' +
      '<div class="bar ' + (side === 'sell' ? 'is-gold' : 'is-green') + '"><i id="' + side + 'Bar" style="width:' + pct.toFixed(2) + '%"></i></div>' +
      '<div class="offer-line"><span>Filled</span><b id="' + side + 'Filled">' + E.formatFull(o.filled) + ' / ' + E.formatFull(o.qty) + '</b></div>' +
      '<div class="offer-line"><span>Status</span><b id="' + side + 'Status">' + esc(status) + '</b></div>' +
    '</div>';
  }

  function updateMiniUi(side) {
    var o = run[side];
    if (!o) return;
    var bar = $(side + 'Bar');
    var filled = $(side + 'Filled');
    var status = $(side + 'Status');
    if (bar) bar.style.width = (o.qty > 0 ? Math.min(100, (o.progress / o.qty) * 100) : 0).toFixed(2) + '%';
    if (filled) filled.textContent = E.formatFull(o.filled) + ' / ' + E.formatFull(o.qty);
    if (status) {
      var left = o.qty - o.filled;
      var t = o.plan.label;
      if (o.plan.kind === 'slow' && o.plan.rate > 0) t += ' · ' + E.formatFull(left) + ' left · est. ' + E.describeEta(Math.ceil(left / (o.plan.rate * SPEED)));
      status.textContent = t;
    }
  }

  function buyResultHtml() {
    var sim = progress.sim;
    var item = practiceItem();
    if (run.buy) return '';
    var shown = ui.buyDone || (isDone('buy') && ownedQty(item.id) > 0);
    if (!shown) return ui.buyMsg ? '<div class="feedback is-bad">' + esc(ui.buyMsg) + '</div>' : '';
    var qty = ownedQty(item.id);
    var spent = costBasis(item.id);
    return '<div class="callout callout-good"><b>Offer complete.</b> You bought ' + E.formatFull(qty) + ' × ' + esc(item.name) + ' for ' + E.formatFull(spent) + ' gp. ' +
      'Your practice purse has ' + E.formatFull(sim.cash) + ' gp left. Go to lesson 5 to sell them.</div>';
  }

  function htmlBuy() {
    var item = practiceItem();
    if (!pricesReady || !item) return loadingCard('Lesson 4 of 7', 'Set up a buy offer');
    var sim = progress.sim;
    var done = isDone('buy');
    var canReset = (done || ownedQty(item.id) > 0) && !run.buy && (ownedQty(item.id) > 0 || run.buy === null);
    var qty = ui.form.buyQty != null ? ui.form.buyQty : defaultBuyQty(item);
    var price = ui.form.buyPrice != null ? ui.form.buyPrice : item.high;
    if (ui.form.buyQty == null) ui.form.buyQty = qty;
    if (ui.form.buyPrice == null) ui.form.buyPrice = price;
    var minP = Math.max(1, Math.floor(item.low * 0.9));
    var maxP = Math.ceil(item.high * 1.1);
    var stepP = Math.max(1, Math.round((maxP - minP) / 200));
    return '<div class="lesson-card">' +
      '<div class="lesson-kicker">Lesson 4 of 7</div>' +
      '<h1>Set up a buy offer</h1>' +
      '<p class="lead">Now you place a buy offer with live prices. This is how you set it up in the real game and in the simulator.</p>' +
      '<ul class="lesson-list">' +
        '<li><b>1. Pick the item.</b> We use <b>' + esc(item.name) + '</b>: it trades a lot, so offers fill fast.</li>' +
        '<li><b>2. Set the quantity.</b> Stay inside the buy limit (' + (item.limit ? E.formatFull(item.limit) + ' per 4 hours' : 'no limit listed') + ') and inside your cash.</li>' +
        '<li><b>3. Set the price.</b> Offer the instant buy price to fill at once. Offer less (between the instant sell and instant buy price) and the offer fills in steps, or not at all. Your coins are held while the offer is open.</li>' +
      '</ul>' +
      '<div class="callout"><b>Will it fill at once?</b> Read the box under the form. The game fills your offer at once when your price meets the instant price. A slow offer can be cancelled at any time, and your coins come back.</div>' +
      '<div class="widget">' +
        '<div class="widget-head"><div class="widget-title"><span class="dot"></span>Practice: place a buy offer</div>' +
        '<div class="widget-sub">Practice purse: <b id="buyPurse">' + E.formatFull(sim.cash) + ' gp</b> · clock runs ' + SPEED + '× faster</div></div>' +
        '<div class="offer-item-head" style="margin-top:0">' + itemIcon(item, 'is-lg') +
          '<div><h3>' + esc(item.name) + '</h3><div class="meta"><span>Instant buy ' + E.formatFull(item.high) + '</span><span>Instant sell ' + E.formatFull(item.low) + '</span><span>1h volume ' + E.formatGp(item.volume) + '</span></div></div></div>' +
        '<div class="form-grid">' +
          '<div class="field"><label for="bQty">Quantity</label><input id="bQty" type="number" min="1" step="1" inputmode="numeric" value="' + (qty || '') + '">' +
            '<div class="quick-btns"><button class="qb" type="button" data-bqty="max">Max inside limit and cash</button></div></div>' +
          '<div class="field"><label for="bPrice">Price per item (gp)</label><input id="bPrice" type="number" min="1" step="1" inputmode="numeric" value="' + (price || '') + '">' +
            '<div class="quick-btns"><button class="qb" type="button" data-bprice="high">Instant buy ' + E.formatFull(item.high) + '</button>' +
            '<button class="qb" type="button" data-bprice="mid">Mid ' + E.formatFull(Math.floor((item.high + item.low) / 2)) + '</button>' +
            '<button class="qb" type="button" data-bprice="low">Instant sell ' + E.formatFull(item.low) + '</button></div></div>' +
        '</div>' +
        '<input class="range" id="bRange" type="range" min="' + minP + '" max="' + maxP + '" step="' + stepP + '" value="' + price + '" aria-label="Offer price slider">' +
        '<div class="summary" id="bSummary"></div>' +
        '<div class="mini-actions">' +
          '<button class="btn btn-primary btn-sm" type="button" id="bPlace"' + (run.buy ? ' disabled' : '') + '>Place buy offer</button>' +
          '<button class="btn btn-sm btn-danger" type="button" id="bCancel"' + (run.buy ? '' : ' hidden') + '>Cancel offer</button>' +
          (canReset ? '<button class="btn btn-ghost btn-sm" type="button" id="practiceReset">Reset practice</button>' : '') +
        '</div>' +
        miniOfferBox('buy') +
        buyResultHtml() +
      '</div>' +
      footHtml() +
    '</div>';
  }

  function defaultBuyQty(item) {
    var sim = progress.sim;
    var lim = item.limit || Infinity;
    var afford = item.high > 0 ? Math.floor(sim.cash / item.high) : 0;
    return Math.max(0, Math.min(lim, afford));
  }

  function buyFormState() {
    var item = practiceItem();
    if (!item) return null;
    var qty = toInt($('bQty') ? $('bQty').value : 0);
    var price = toInt($('bPrice') ? $('bPrice').value : 0);
    ui.form.buyQty = qty;
    ui.form.buyPrice = price;
    return { item: item, qty: qty, price: price };
  }

  function updateBuySummary() {
    var f = buyFormState();
    var box = $('bSummary');
    if (!f || !box) return null;
    var item = f.item;
    var plan = f.price > 0 ? E.planFill({ side: 'buy', price: f.price, high: item.high, low: item.low, volume: item.volume }) : null;
    var errors = [];
    var html = '';
    if (f.qty < 1) errors.push('Enter a quantity of at least 1.');
    if (f.price < 1) errors.push('Enter a price of at least 1 gp.');
    if (f.qty > 0 && f.price > 0 && f.qty * f.price > progress.sim.cash) errors.push('That costs more than your practice purse. Lower the quantity or the price.');
    if (item.limit && f.qty > item.limit) errors.push('The buy limit is ' + E.formatFull(item.limit) + ' per 4 hours. Lower the quantity.');
    if (plan && f.qty > 0) {
      html += '<div class="summary-row"><span>Total cost (held while the offer is open)</span><b>' + E.formatFull(f.qty * f.price) + ' gp</b></div>';
      var unitProfit = E.marginPerItem(plan.fillPrice, item.low, item.name);
      var prof = unitProfit * f.qty;
      html += '<div class="summary-row"><span>Profit if you sold at the instant sell price now</span><b class="' + (prof > 0 ? 'pos' : (prof < 0 ? 'neg' : '')) + '">' + E.formatSigned(prof) + ' gp</b></div>';
      var secs = E.estimateSeconds(plan, f.qty);
      var fast = plan.kind === 'instant' ? '' : ' · <span class="eta">' + esc(isFinite(secs) ? E.describeEta(Math.max(1, Math.ceil(secs / SPEED))) : 'never, most likely') + ' (at ' + SPEED + '× speed)</span>';
      html += '<div class="fill-box tone-' + plan.tone + '"><b>' + esc(plan.label) + '</b>' + fast + '<br>' + esc(plan.detail) + '</div>';
    }
    if (errors.length) html += errors.map(function (e) { return '<div class="warn-line">' + esc(e) + '</div>'; }).join('');
    box.innerHTML = html || '<div class="summary-row"><span>Enter a quantity and a price to see the result.</span></div>';
    var btn = $('bPlace');
    if (btn) btn.disabled = errors.length > 0 || !plan || !!run.buy;
    return { ok: errors.length === 0 && !!plan, qty: f.qty, price: f.price, item: item };
  }

  function bindBuy(el) {
    var item = practiceItem();
    if (!item) return;
    el.addEventListener('input', function (ev) {
      if (ev.target.id === 'bPrice' && $('bRange')) $('bRange').value = ev.target.value;
      if (ev.target.id === 'bRange' && $('bPrice')) { $('bPrice').value = ev.target.value; ui.form.buyPrice = toInt(ev.target.value); }
      if (ev.target.id === 'bQty' || ev.target.id === 'bPrice' || ev.target.id === 'bRange') updateBuySummary();
    });
    el.addEventListener('click', function (ev) {
      var q = ev.target.closest('[data-bqty]');
      if (q) {
        var maxQ = defaultBuyQty(item);
        $('bQty').value = maxQ > 0 ? maxQ : '';
        ui.form.buyQty = maxQ;
        updateBuySummary();
        return;
      }
      var p = ev.target.closest('[data-bprice]');
      if (p) {
        var kind = p.getAttribute('data-bprice');
        var val = kind === 'high' ? item.high : (kind === 'low' ? item.low : Math.max(1, Math.floor((item.high + item.low) / 2)));
        $('bPrice').value = val;
        $('bRange').value = val;
        ui.form.buyPrice = val;
        updateBuySummary();
        return;
      }
      if (ev.target.id === 'bPlace') {
        var v = updateBuySummary();
        if (!v || !v.ok) return;
        placeMini('buy', item, v.qty, v.price);
        return;
      }
      if (ev.target.id === 'bCancel') { cancelMini('buy'); return; }
      if (ev.target.id === 'practiceReset') {
        resetPractice();
        renderLesson(true);
        return;
      }
    });
    updateBuySummary();
  }

  function sellWasMade() {
    if (ui.sellDone) return true;
    var item = practiceItem();
    return isDone('sell') && !!item && ownedQty(item.id) === 0 && progress.sim.cash !== progress.sim.startCash;
  }

  function sellResultHtml() {
    var sim = progress.sim;
    if (run.sell) return '';
    if (!sellWasMade()) return ui.sellMsg ? '<div class="feedback is-bad">' + esc(ui.sellMsg) + '</div>' : '';
    var profit = sim.cash - sim.startCash;
    return '<div class="callout ' + (profit >= 0 ? 'callout-good' : 'callout-warn') + '"><b>Offer complete.</b> Your practice purse now has ' + E.formatFull(sim.cash) + ' gp. ' +
      'You started with ' + E.formatFull(sim.startCash) + ' gp, so your result is <b class="' + (profit > 0 ? 'pos' : (profit < 0 ? 'neg' : '')) + '">' + E.formatSigned(profit) + ' gp</b> after tax. ' +
      (profit < 0 ? 'You paid the spread and the tax: you bought high and sold low. To profit, buy for less or sell for more, and wait for the offer to fill.' : 'That is flipping: buy low, sell high, and keep the gap after tax.') + '</div>';
  }

  function htmlSell() {
    var item = practiceItem();
    if (!pricesReady || !item) return loadingCard('Lesson 5 of 7', 'Sell for a profit');
    var sim = progress.sim;
    var own = ownedQty(item.id);
    var done = isDone('sell');
    if (!own && !run.sell && !sellWasMade()) {
      return '<div class="lesson-card">' +
        '<div class="lesson-kicker">Lesson 5 of 7</div><h1>Sell for a profit</h1>' +
        '<p class="lead">In this lesson you sell the items from your practice buy offer. First, finish lesson 4 so you have something to sell.</p>' +
        '<div class="mini-actions"><button class="btn btn-primary btn-sm" type="button" data-nav="buy">Go to lesson 4: Set up a buy offer</button></div>' +
        footHtml() + '</div>';
    }
    var qty = ui.form.sellQty != null && ui.form.sellQty <= own && ui.form.sellQty > 0 ? ui.form.sellQty : own;
    var price = ui.form.sellPrice != null ? ui.form.sellPrice : item.low;
    ui.form.sellQty = qty;
    ui.form.sellPrice = price;
    var basis = own > 0 ? costBasis(item.id) / own : 0;
    var minP = Math.max(1, Math.floor(item.low * 0.9));
    var maxP = Math.ceil(item.high * 1.1);
    var stepP = Math.max(1, Math.round((maxP - minP) / 200));
    return '<div class="lesson-card">' +
      '<div class="lesson-kicker">Lesson 5 of 7</div>' +
      '<h1>Sell for a profit</h1>' +
      '<p class="lead">You own ' + E.formatFull(own) + ' × ' + esc(item.name) + '. You paid about ' + E.formatFull(Math.round(basis)) + ' gp for each one. Now sell them and check your profit.</p>' +
      '<ul class="lesson-list">' +
        '<li><b>Sell price:</b> the instant sell price fills at once. A higher price earns more per item, but it can take much longer to fill.</li>' +
        '<li><b>Tax:</b> the game takes ' + E.TAX_RATE_PERCENT + '% of the sale, rounded down (' + E.formatGp(E.TAX_CAP) + ' gp max per item). The tax comes out of what you receive.</li>' +
        '<li><b>Profit:</b> money you receive after tax minus what you paid. If you sell too low, you lose coins.</li>' +
      '</ul>' +
      '<div class="callout"><b>When to sell?</b> Sell into demand: when the instant buy price is above your cost. Watch the offer fill; if the price moves against you, you can cancel and wait. Do not sell at a loss by mistake.</div>' +
      '<div class="widget">' +
        '<div class="widget-head"><div class="widget-title"><span class="dot"></span>Practice: place a sell offer</div>' +
        '<div class="widget-sub">Practice purse: <b id="sellPurse">' + E.formatFull(sim.cash) + ' gp</b> · clock runs ' + SPEED + '× faster</div></div>' +
        '<div class="offer-item-head" style="margin-top:0">' + itemIcon(item, 'is-lg') +
          '<div><h3>' + esc(item.name) + '</h3><div class="meta"><span>You own ' + E.formatFull(own) + '</span><span>Cost each ≈ ' + E.formatFull(Math.round(basis)) + '</span><span>Instant sell ' + E.formatFull(item.low) + '</span></div></div></div>' +
        '<div class="form-grid">' +
          '<div class="field"><label for="sQty">Quantity</label><input id="sQty" type="number" min="1" max="' + own + '" step="1" inputmode="numeric" value="' + (qty || '') + '">' +
            '<div class="quick-btns"><button class="qb" type="button" data-sqty="max">All (' + E.formatFull(own) + ')</button></div></div>' +
          '<div class="field"><label for="sPrice">Price per item (gp)</label><input id="sPrice" type="number" min="1" step="1" inputmode="numeric" value="' + (price || '') + '">' +
            '<div class="quick-btns"><button class="qb" type="button" data-sprice="low">Instant sell ' + E.formatFull(item.low) + '</button>' +
            '<button class="qb" type="button" data-sprice="mid">Mid ' + E.formatFull(Math.floor((item.high + item.low) / 2)) + '</button>' +
            '<button class="qb" type="button" data-sprice="high">Instant buy ' + E.formatFull(item.high) + '</button></div></div>' +
        '</div>' +
        '<input class="range" id="sRange" type="range" min="' + minP + '" max="' + maxP + '" step="' + stepP + '" value="' + price + '" aria-label="Sell price slider">' +
        '<div class="summary" id="sSummary"></div>' +
        '<div class="mini-actions">' +
          '<button class="btn btn-primary btn-sm" type="button" id="sPlace"' + (run.sell ? ' disabled' : '') + '>Place sell offer</button>' +
          '<button class="btn btn-sm btn-danger" type="button" id="sCancel"' + (run.sell ? '' : ' hidden') + '>Cancel offer</button>' +
          (!run.sell ? '<button class="btn btn-ghost btn-sm" type="button" id="practiceReset">Reset practice</button>' : '') +
        '</div>' +
        miniOfferBox('sell') +
        sellResultHtml() +
      '</div>' +
      footHtml() +
    '</div>';
  }

  function sellFormState() {
    var item = practiceItem();
    if (!item) return null;
    var qty = toInt($('sQty') ? $('sQty').value : 0);
    var price = toInt($('sPrice') ? $('sPrice').value : 0);
    ui.form.sellQty = qty;
    ui.form.sellPrice = price;
    return { item: item, qty: qty, price: price };
  }

  function updateSellSummary() {
    var f = sellFormState();
    var box = $('sSummary');
    if (!f || !box) return null;
    var item = f.item;
    var own = ownedQty(item.id);
    var basis = own > 0 ? costBasis(item.id) / own : 0;
    var plan = f.price > 0 ? E.planFill({ side: 'sell', price: f.price, high: item.high, low: item.low, volume: item.volume }) : null;
    var errors = [];
    var html = '';
    if (f.qty < 1) errors.push('Enter a quantity of at least 1.');
    if (f.qty > own) errors.push('You only own ' + E.formatFull(own) + ' × ' + item.name + '.');
    if (f.price < 1) errors.push('Enter a price of at least 1 gp.');
    if (plan && f.qty > 0 && f.qty <= own) {
      var eachTax = E.taxPerItem(plan.fillPrice, item.name);
      var totalTax = eachTax * f.qty;
      var net = (plan.fillPrice - eachTax) * f.qty;
      var profit = net - basis * f.qty;
      html += '<div class="summary-row"><span>You receive (after tax)</span><b>' + E.formatFull(net) + ' gp</b></div>';
      html += '<div class="summary-row"><span>Grand Exchange tax</span><b>' + (totalTax > 0 ? '−' + E.formatFull(totalTax) + ' gp' : 'None') + '</b></div>';
      html += '<div class="summary-row"><span>Profit for these items (after tax)</span><b class="' + (profit > 0 ? 'pos' : (profit < 0 ? 'neg' : '')) + '">' + E.formatSigned(Math.round(profit)) + ' gp</b></div>';
      var secs = E.estimateSeconds(plan, f.qty);
      var fast = plan.kind === 'instant' ? '' : ' · <span class="eta">' + esc(isFinite(secs) ? E.describeEta(Math.max(1, Math.ceil(secs / SPEED))) : 'never, most likely') + ' (at ' + SPEED + '× speed)</span>';
      html += '<div class="fill-box tone-' + plan.tone + '"><b>' + esc(plan.label) + '</b>' + fast + '<br>' + esc(plan.detail) + '</div>';
    }
    if (errors.length) html += errors.map(function (e) { return '<div class="warn-line">' + esc(e) + '</div>'; }).join('');
    box.innerHTML = html || '<div class="summary-row"><span>Enter a quantity and a price to see the result.</span></div>';
    var btn = $('sPlace');
    if (btn) btn.disabled = errors.length > 0 || !plan || !!run.sell;
    return { ok: errors.length === 0 && !!plan, qty: f.qty, price: f.price, item: f.item };
  }

  function bindSell(el) {
    var item = practiceItem();
    if (!item) return;
    el.addEventListener('input', function (ev) {
      if (ev.target.id === 'sPrice' && $('sRange')) $('sRange').value = ev.target.value;
      if (ev.target.id === 'sRange' && $('sPrice')) { $('sPrice').value = ev.target.value; ui.form.sellPrice = toInt(ev.target.value); }
      if (ev.target.id === 'sQty' || ev.target.id === 'sPrice' || ev.target.id === 'sRange') updateSellSummary();
    });
    el.addEventListener('click', function (ev) {
      var q = ev.target.closest('[data-sqty]');
      if (q) {
        $('sQty').value = ownedQty(item.id);
        ui.form.sellQty = ownedQty(item.id);
        updateSellSummary();
        return;
      }
      var p = ev.target.closest('[data-sprice]');
      if (p) {
        var kind = p.getAttribute('data-sprice');
        var val = kind === 'high' ? item.high : (kind === 'low' ? item.low : Math.max(1, Math.floor((item.high + item.low) / 2)));
        $('sPrice').value = val;
        $('sRange').value = val;
        ui.form.sellPrice = val;
        updateSellSummary();
        return;
      }
      if (ev.target.id === 'sPlace') {
        var v = updateSellSummary();
        if (!v || !v.ok) return;
        placeMini('sell', item, v.qty, v.price);
        return;
      }
      if (ev.target.id === 'sCancel') { cancelMini('sell'); return; }
      if (ev.target.id === 'practiceReset') { resetPractice(); renderLesson(true); return; }
    });
    updateSellSummary();
  }

  /* ---------- tutorial mini market ---------- */

  function placeMini(side, item, qty, price) {
    var sim = progress.sim;
    var plan = E.planFill({ side: side, price: price, high: item.high, low: item.low, volume: item.volume });
    if (!plan) return;
    if (side === 'buy') {
      if (qty * price > sim.cash) { ui.buyMsg = 'You do not have enough gp in your practice purse.'; renderLesson(true); return; }
      sim.cash -= qty * price;
      ui.buyMsg = '';
    } else {
      if (qty > ownedQty(item.id)) { ui.sellMsg = 'You do not own that many.'; renderLesson(true); return; }
      ui.sellMsg = '';
    }
    var offer = {
      side: side, item: item, qty: qty, price: price,
      plan: { kind: plan.kind, fillPrice: plan.fillPrice, rate: plan.rate, label: plan.label, tone: plan.tone },
      progress: 0, filled: 0, last: Date.now()
    };
    run[side] = offer;
    saveProgress();
    renderLesson(true);
    if (plan.kind === 'instant') completeMini(side);
  }

  function cancelMini(side) {
    var o = run[side];
    if (!o) return;
    var left = o.qty - o.filled;
    if (side === 'buy') {
      progress.sim.cash += left * o.price;
    } else if (left > 0) {
      progress.sim.inv[o.item.id] = ownedQty(o.item.id) + left;
    }
    run[side] = null;
    saveProgress();
    toast('Offer cancelled. Your ' + (side === 'buy' ? 'coins' : 'items') + ' came back.');
    renderLesson(true);
  }

  function completeMini(side) {
    var o = run[side];
    if (!o) return;
    var sim = progress.sim;
    var id = o.item.id;
    if (side === 'buy') {
      sim.cash += (o.price - o.plan.fillPrice) * o.qty; // change from the offer price
      sim.inv[id] = ownedQty(id) + o.qty;
      sim.cost[id] = costBasis(id) + o.plan.fillPrice * o.qty;
      run.buy = null;
      ui.buyDone = true;
      ui.form.buyQty = null;
      ui.form.buyPrice = null;
      saveProgress();
      markDone('buy');
      renderLesson(true);
      toast('Buy offer complete: ' + E.formatFull(o.qty) + ' × ' + o.item.name + '.');
    } else {
      var each = o.plan.fillPrice - E.taxPerItem(o.plan.fillPrice, o.item.name);
      sim.cash += each * o.qty;
      delete sim.inv[id];
      delete sim.cost[id];
      run.sell = null;
      ui.sellDone = true;
      ui.form.sellQty = null;
      ui.form.sellPrice = null;
      saveProgress();
      markDone('sell');
      renderLesson(true);
      toast('Sell offer complete: ' + E.formatFull(o.qty) + ' × ' + o.item.name + '.');
    }
  }

  function miniTick() {
    ['buy', 'sell'].forEach(function (side) {
      var o = run[side];
      if (!o || o.plan.kind !== 'slow') return;
      var now = Date.now();
      var dt = Math.min(0.5, Math.max(0, (now - o.last) / 1000));
      o.last = now;
      o.progress = Math.min(o.qty, o.progress + o.plan.rate * dt * SPEED);
      var target = Math.floor(o.progress + 1e-9);
      if (target > o.filled) { o.filled = target; updateMiniUi(side); }
      if (o.filled >= o.qty) completeMini(side);
    });
  }

  /* ================= Lesson 6: rules and risks ================= */

  var RULES_QUIZ = [
    {
      q: 'You place an offer and nobody takes it for 4 hours. What happens?',
      options: ['The offer is cancelled and your coins or items come back.', 'You lose the items or coins.', 'The offer stays open until someone takes it.'],
      answer: 0,
      why: 'Grand Exchange offers end after 4 hours. Coins or items that did not trade go back to you.'
    },
    {
      q: 'You sell an item for 1,000 gp. How much tax does the game take?',
      options: ['20 gp (2%)', '10 gp (1%)', 'Nothing'],
      answer: 0,
      why: 'The tax is 2% of the sale price, rounded down. 2% of 1,000 is 20 gp. The cap is 5M gp per item.'
    },
    {
      q: 'The buy limit is 8. You already bought 8 of the item since the last reset. Can you buy more now?',
      options: ['No. Wait for the next 4-hour reset.', 'Yes. The limit resets with each new offer.', 'Yes, if you offer a higher price.'],
      answer: 0,
      why: 'Buy limits count every item you bought since the last reset. The limit resets for all items at the same time: every 4 hours, at 00:00, 04:00, 08:00, 12:00, 16:00 and 20:00 UTC.'
    }
  ];

  function htmlRules() {
    var cards = [
      ['Offers end after 4 hours', 'If an offer does not fill in 4 hours, it is cancelled. Your coins or items come back. You can also cancel an offer yourself at any time.'],
      ['Buy limits reset every 4 hours', 'The limit is per item. Every item you bought since the last reset counts. The limit resets for all items at 00:00, 04:00, 08:00, 12:00, 16:00 and 20:00 UTC.'],
      ['2% tax on most sales', 'The game takes 2% of each sale, rounded down, up to 5M gp per item. Some items are exempt: bonds, low-level food, teleport tablets, tools and a few others.'],
      ['Prices move', 'The instant buy and sell prices change as players trade. A margin you see now can be gone in a minute. Check again before you place an offer.'],
      ['Thin items are slow', 'Rare items trade in small numbers. A big margin looks nice, but your offer can sit for hours. High-volume items fill faster.'],
      ['Do not risk all your cash', 'Split your coins over more than one item. If one flip goes wrong, you still have coins to trade with.']
    ];
    var cardsHtml = cards.map(function (c, i) {
      return '<div class="rule-card"><h3><span class="num" aria-hidden="true">' + (i + 1) + '</span>' + esc(c[0]) + '</h3><p>' + esc(c[1]) + '</p></div>';
    }).join('');
    var quizHtml = RULES_QUIZ.map(function (item, qi) {
      var picked = ui.rules[qi];
      var solved = picked === item.answer;
      var opts = item.options.map(function (text, oi) {
        var cls = 'quiz-opt';
        var mark = '';
        if (solved) {
          if (oi === item.answer) { cls += ' is-right'; mark = '✓'; }
        } else if (picked === oi) {
          cls += ' is-wrong'; mark = '✕';
        }
        return '<button class="' + cls + '" type="button" data-rule="' + qi + '" data-opt="' + oi + '"' + (solved ? ' disabled' : '') + '>' +
          '<span class="mark" aria-hidden="true">' + (mark || String.fromCharCode(65 + oi)) + '</span>' + esc(text) + '</button>';
      }).join('');
      var fb = '';
      if (solved) fb = '<div class="feedback is-good">Correct. ' + esc(item.why) + '</div>';
      else if (picked != null) fb = '<div class="feedback is-bad">Not correct. Read the rule cards again and try another answer.</div>';
      return '<div style="margin-top:18px"><h3 style="font-size:14.5px">Check ' + (qi + 1) + ' of 3: ' + esc(item.q) + '</h3><div class="quiz" role="group" aria-label="Question ' + (qi + 1) + '">' + opts + '</div>' + fb + '</div>';
    }).join('');
    return '<div class="lesson-card">' +
      '<div class="lesson-kicker">Lesson 6 of 7</div>' +
      '<h1>Rules and risks</h1>' +
      '<p class="lead">These are the Grand Exchange rules that matter most for a flipper. Know them before you risk your coins.</p>' +
      '<div class="rules-grid">' + cardsHtml + '</div>' +
      '<div class="widget"><div class="widget-head"><div class="widget-title"><span class="dot"></span>Try it: three quick questions</div><div class="widget-sub">Answer all three to finish this lesson</div></div>' +
      quizHtml + '</div>' +
      footHtml() +
    '</div>';
  }

  function bindRules(el) {
    el.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-rule]');
      if (!b) return;
      var qi = Number(b.getAttribute('data-rule'));
      var oi = Number(b.getAttribute('data-opt'));
      if (ui.rules[qi] === RULES_QUIZ[qi].answer) return;
      ui.rules[qi] = oi;
      if (RULES_QUIZ.every(function (item, i) { return ui.rules[i] === item.answer; })) markDone('rules');
      renderLesson(true);
    });
  }

  /* ================= Lesson 7: your turn ================= */

  function htmlNext() {
    return '<div class="lesson-card">' +
      '<div class="lesson-kicker">Lesson 7 of 7</div>' +
      '<h1>Your turn</h1>' +
      '<p class="lead">You now know the full flip: read the market, pick a liquid item, place a buy offer, then sell for more than you paid after tax.</p>' +
      '<div class="rules-grid">' +
        '<div class="rule-card"><h3>Before you buy</h3><p>Check the margin after tax. Check the 1h volume and the buy limit. Set the quantity you can afford and still stay inside the limit.</p></div>' +
        '<div class="rule-card"><h3>What price to offer</h3><p>Instant buy price fills now. A price in the middle of the spread fills slowly. Below the instant sell price rarely fills.</p></div>' +
        '<div class="rule-card"><h3>When you sell</h3><p>Sell at the instant sell price to fill now, or ask for more and wait. Remember the 2% tax on what you receive.</p></div>' +
        '<div class="rule-card"><h3>Stay safe</h3><p>Split your cash. Do not chase a price that moved. Offers expire after 4 hours and your items or coins come back.</p></div>' +
      '</div>' +
      '<div class="widget tut-finished">' +
        (isDone('next') ? '<div class="big-check" aria-hidden="true">✓</div><h3>You finished the tutorial.</h3><p style="margin:6px auto 0;max-width:52ch">Open the simulator and try a real flip with live prices. You can come back to any lesson at any time.</p>' :
          '<h3>Ready to try it with your own coins?</h3><p style="margin:6px auto 14px;max-width:52ch">The simulator gives you a starting cash pile, 6 offer slots and a 28-slot inventory. Your progress saves in this browser.</p>') +
        '<div class="mini-actions" style="justify-content:center;margin-top:14px">' +
          '<a class="btn btn-primary" href="index.html" id="openSim">Open the simulator</a>' +
          (isDone('next') ? '' : '<button class="btn" type="button" id="finishTut">Mark tutorial as done</button>') +
        '</div>' +
      '</div>' +
      footHtml() +
    '</div>';
  }

  function bindNext(el) {
    el.addEventListener('click', function (ev) {
      if (ev.target.closest('#finishTut')) { markDone('next'); renderLesson(true); }
      if (ev.target.closest('#openSim')) markDone('next');
    });
  }

  /* ================= lesson router ================= */

  function loadingCard(kicker, title) {
    return '<div class="lesson-card"><div class="lesson-kicker">' + esc(kicker) + '</div><h1>' + esc(title) + '</h1>' +
      '<div class="callout">Live prices are loading… This lesson needs live prices. It will start as soon as they arrive.</div>' +
      '<div class="mini-actions"><button class="btn btn-sm" type="button" data-action="retry-prices">Retry now</button></div>' + footHtml() + '</div>';
  }

  var RENDER = {
    basics: { html: htmlBasics, bind: bindBasics },
    prices: { html: htmlPrices, bind: bindPrices },
    choose: { html: htmlChoose, bind: bindChoose },
    buy: { html: htmlBuy, bind: bindBuy },
    sell: { html: htmlSell, bind: bindSell },
    rules: { html: htmlRules, bind: bindRules },
    next: { html: htmlNext, bind: bindNext }
  };

  function renderLesson(keepScroll) {
    var id = progress.current;
    if (!RENDER[id]) id = progress.current = 'basics';
    var main = $('tutMain');
    var y = window.scrollY;
    main.innerHTML = RENDER[id].html();
    // Bind to the fresh lesson card, not to #tutMain: listeners on the card are
    // dropped with it on the next render, so handlers never pile up.
    var card = main.firstElementChild || main;
    RENDER[id].bind(card);
    // Remember the label for syncFoot's "Next: ..." text.
    var idx = lessonIndex(id);
    var nextBtn = $('nextBtn');
    if (nextBtn && idx < LESSONS.length - 1) nextBtn.setAttribute('data-label', LESSONS[idx + 1].label);
    syncFoot();
    renderSidebar();
    if (keepScroll) window.scrollTo(0, y);
  }

  function goTo(id) {
    if (!RENDER[id]) return;
    if (id !== progress.current && (run.buy || run.sell)) {
      // Leaving a lesson with an offer open: cancel it so coins/items go back.
      if (run.buy) cancelMini('buy');
      if (run.sell) cancelMini('sell');
    }
    progress.current = id;
    saveProgress();
    renderLesson(false);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  /* ================= boot ================= */

  function bindGlobal() {
    $('tutLessons').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-nav]');
      if (b) goTo(b.getAttribute('data-nav'));
    });
    $('tutMain').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-nav]');
      if (b) { ev.preventDefault(); goTo(b.getAttribute('data-nav')); return; }
      var r = ev.target.closest('[data-action="retry-prices"]');
      if (r) loadPrices();
    });
    setInterval(miniTick, TICK_MS);
    setInterval(function () {
      if (document.hidden || !market.mapping) return;
      market.refresh().then(liveStatus, liveStatus);
    }, REFRESH_MS);
  }

  function loadPrices() {
    setStatus('Loading live prices…', 'is-loading');
    market.load().then(function () {
      pricesReady = market.items.length > 0;
      pricesReady = true;
      liveStatus();
      renderLesson(true);
    }).catch(function (err) {
      pricesReady = market.items.length > 0;
      setStatus('Live prices are offline', 'is-offline');
      renderLesson(true);
      if (err && err.message) toast(err.message);
    });
  }

  function boot() {
    loadProgress();
    bindGlobal();
    liveStatus();
    renderLesson(false);
    loadPrices();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
