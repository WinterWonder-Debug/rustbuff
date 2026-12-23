/* GE Flipper engine: market math, tax, offer fill model and item categories.
   Shared by the simulator (app.js) and the tutorial (tutorial.js).
   No DOM code here, so Node can test it directly (tools/test_engine.mjs). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GEEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var TAX_RATE_PERCENT = 2;
  var TAX_CAP = 5000000;
  var OFFER_LIFE_SECONDS = 4 * 3600;
  var LIMIT_WINDOW_SECONDS = 4 * 3600;
  var HOUR_SECONDS = 3600;
  var OFFER_SLOTS = 6;
  var INVENTORY_SLOTS = 28;
  var TICK_SECONDS = 0.25;
  var ICON_BASE = 'prices.php?type=icon&file=';

  /* Items that have no Grand Exchange tax (checked against the wiki tax page). */
  var TAX_EXEMPT = new Set([
    'old school bond', 'energy potion', 'bronze arrow', 'bronze dart', 'iron arrow', 'iron dart',
    'steel arrow', 'steel dart', 'mind rune', 'bass', 'bread', 'cake', 'cooked chicken', 'cooked meat',
    'herring', 'lobster', 'mackerel', 'meat pie', 'pike', 'salmon', 'shrimps', 'tuna',
    'ardougne teleport (tablet)', 'camelot teleport (tablet)', 'civitas illa fortis teleport (tablet)',
    'falador teleport (tablet)', 'games necklace(8)', 'kourend castle teleport (tablet)',
    'lumbridge teleport (tablet)', 'ring of dueling(8)', 'teleport to house (tablet)',
    'varrock teleport (tablet)', 'chisel', 'gardening trowel', 'glassblowing pipe', 'hammer',
    'needle', 'pestle and mortar', 'rake', 'saw', 'secateurs', 'seed dibber', 'shears', 'spade',
    'watering can'
  ]);

  var CATEGORIES = [
    { id: 'all', label: 'All items' },
    { id: 'weapons', label: 'Weapons' },
    { id: 'armour', label: 'Armour' },
    { id: 'potions', label: 'Potions' },
    { id: 'food', label: 'Food' },
    { id: 'ammo', label: 'Runes & ammo' },
    { id: 'skilling', label: 'Skilling' },
    { id: 'pvp', label: 'PvP' },
    { id: 'other', label: 'Other' }
  ];

  function clamp(n, lo, hi) { return n < lo ? lo : (n > hi ? hi : n); }
  function num(v) { return (typeof v === 'number' && isFinite(v) && v > 0) ? v : null; }

  /* ---------- money ---------- */

  function taxPerItem(price, name) {
    var p = Math.max(0, Math.floor(Number(price) || 0));
    if (TAX_EXEMPT.has(String(name || '').toLowerCase())) return 0;
    var t = Math.floor(p * TAX_RATE_PERCENT / 100);
    return Math.min(t, TAX_CAP);
  }

  function netPerItem(price, name) {
    var p = Math.max(0, Math.floor(Number(price) || 0));
    return p - taxPerItem(p, name);
  }

  /* Profit for one item bought at buyPrice and sold at sellPrice, after tax. */
  function marginPerItem(buyPrice, sellPrice, name) {
    if (!buyPrice || !sellPrice) return null;
    return sellPrice - taxPerItem(sellPrice, name) - buyPrice;
  }

  function formatFull(n) {
    var v = Math.round(Number(n) || 0);
    var neg = v < 0;
    var s = String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (neg ? '-' : '') + s;
  }

  /* Compact gp: 950, 9,999, 12.5K, 1.2M, 340M, 1.2B. */
  function formatGp(n) {
    var v = Number(n) || 0;
    var neg = v < 0;
    var a = Math.abs(v);
    var out;
    if (a < 10000) out = String(Math.round(a)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    else if (a < 999950) out = trimZeros((a / 1000).toFixed(1)) + 'K';
    else if (a < 999950000) out = trimZeros((a / 1000000).toFixed(1)) + 'M';
    else out = trimZeros((a / 1000000000).toFixed(2)) + 'B';
    return (neg ? '-' : '') + out;
  }

  function formatSigned(n) {
    var v = Math.round(Number(n) || 0);
    return (v > 0 ? '+' : '') + formatGp(v);
  }

  function trimZeros(s) { return s.indexOf('.') === -1 ? s : s.replace(/\.?0+$/, ''); }

  /* ---------- categories ---------- */

  var TOOL_NAMES = new Set([
    'hammer', 'chisel', 'saw', 'needle', 'spade', 'rake', 'shears', 'secateurs', 'seed dibber',
    'watering can', 'glassblowing pipe', 'pestle and mortar', 'gardening trowel', 'tinderbox',
    'small fishing net', 'big fishing net', 'fishing rod', 'fly fishing rod', 'harpoon', 'lobster pot',
    'knife', 'bucket', 'empty bucket', 'rope', 'lockpick', 'spade', 'mould', 'amulet mould',
    'necklace mould', 'ring mould', 'bracelet mould', 'tiara mould', 'bolt mould', 'necklace mould'
  ]);

  var PVP_RE = /\brevenant\b|ancient (emblem|totem|statuette|medallion|effigy|relic|hilt|artefact|artifact|shard|mace|staff|warrior)|vesta'?s|statius'?s|morrigan'?s|zuriel'?s|voidwaker|webweaver|ursine chainmace|accursed sceptre|craw'?s bow|thammaron|viggora|blighted|amulet of avarice|granite maul|dragon thrownaxe|dragon knife|ballista|ornate maul|ornate handle|ornate pool|wilderness|\bpvp\b|last man standing|\blms\b|ancient warrior/i;

  var POTION_RE = /potion|saradomin brew|zamorak brew|ancient brew|forgotten brew|menaphite remedy|sanfew serum|overload|stamina|antidote|antifire|nectar|ambrosia|saturated heart|divine super|extended super|super restore|prayer restore|restore\(|remedy|serum|brew\(|mix\(|whip mix/i;

  var AMMO_RE = /\b(arrows?|bolts?|darts?|javelins?|knives|knife|throwing axe|cannonball|chinchompa|brutal)\b|\brune$/i;

  var FOOD_RE = /shark|manta ray|anglerfish|dark crab|monkfish|lobster|swordfish|tuna|pizza|\bcake\b|\bpie\b|\bstew\b|curry|\bpotato\b|\bbread\b|cooked |raw (shrimps|anchovies|sardine|herring|mackerel|trout|salmon|tuna|pike|cod|bass|lobster|swordfish|shark|monkfish|karambwan|manta ray|anglerfish|dark crab|sea turtle|catfish|rat|beef|chicken|bird|rabbit|kebbit|beast|fish|cavefish|rocktail|eel)|shrimps?$|anchovies|sardine|herring|mackerel|trout$|salmon$|bass$|pike$|cod$|karambwan|sea turtle|moonlight antelope|sunlight antelope|chompy|jubbly|cavefish|rocktail|lava eel|\beel$|\bcrab\b|banana|pineapple|papaya|coconut|watermelon|strawberry|blueberry|cheese|\bmeat\b|chicken$|\begg\b|locust|\bworms?\b|seaweed|edible|dish|bowl of|jug of wine|wine of zamorak|bucket of milk|milk$/i;

  var WEAPON_RE = /sword|scimitar|dagger|mace|battleaxe|warhammer|claws?$|spear|halberd|hasta|staff|wand|\bbows?\b|bow$|crossbow|blowpipe|trident|sceptre|maul|blade|bludgeon|whip|tentacle|axe$|pickaxe|\bfists?$|rapier|salamander|cannon$|barrel bomb|hammers?$|bulwark|godsword|throwing|toxic|venator|starlight|dawnbringer|emberlight|corrupted|scythe|fishing rod|fishing net|rod$|net$/i;

  var ARMOUR_RE = /platebody|platelegs|plateskirt|chainbody|full helm|helm|shield|defender|body$|chaps|coif|skirt|boots|gloves|vambraces|gauntlets|cape|cloak|mask|hood|robe|hat$|top$|legs$|ring|amulet|necklace|bracelet|blessing|armour set|\bset\b|set$|kiteshield|aegis|buckler|tassets|cuisses|sallet|hauberk|cuirass|sleeves|trousers|greaves|pauldron|wings?$|torva|masori|ancestral|virtus|pernix|dharok|verac|guthan|torag|karil|ahrim|penance|spirit shield|square shield|anti-dragon|dragonfire shield|book of|god book|max cape|fire cape|infernal cape|assembler|quiver|accumulator|blessed|mitre|stole|crozier|tiara|circlet|eyepatch|faceguard|bandos|armadyl|saradomin|zamorak|guthix/i;

  var SKILL_RE = /logs?$|log$|ore$|\bbars?$|plank|herb|grimy|seed|sapling|sack|hide|leather|bone|skeleton|essence|clay|flax|bow ?string|gem|uncut|sapphire|emerald|ruby$|diamond|dragonstone|onyx|zenyte|scales?$|ashes|ash$|vial|glass|sand$|kelp|compost|bait|feather|arrow ?shaft|arrowtips?|dart tips?|bolt tips?|javelin tips?|mould|coal|tin$|copper|iron ore|silver ore|gold ore|mithril|adamantite|runite|amylase|crystal shard|thread|cloth|wool|silk|sinew|horn$|tusk|shell|nails|rope|bucket|jug$|pot$|battlestaff|orb$|limbs?$|shard|dust$|remains|token$|barrel|fuse|dynamite|plank|papyrus|compost|snape grass|white berries|red spiders|cadantine|dwarf weed|lantadyme|kwuarm|torstol|snapdragon|ranarr|irit|avantoe|toadflax|spirit weed|bloodweed|huasca|arbuck|dragonfruit|herb seed|tree seed|fruit tree|calquat|magic seed|yew seed|maple seed|willow seed|oak seed|acorn|mushroom|spore|cactus|belladonna|coconut|magic sapling|oak sapling|willow sapling|maple sapling|yew sapling|magic sapling|dragonfruit sapling|teak|mahogany|redwood|yew logs|magic logs|oak logs|willow logs|maple logs|teak logs|mahogany logs|arctic pine|eucalyptus|blisterwood|bark|root|roots$|branch|vine|hemp|cotton|woad|flax|seaweed|giant seaweed|soda ash|molten glass|buckets? of|pot of|jug of|dish|bowl$|pie dish|cake tin|tinderbox|spade$|hammer$|chisel$|saw$|needle$|rake$|shears|secateurs|seed dibber|watering can|glassblowing pipe|pestle|trowel|fishing bait|raw (anchovies|shrimps|sardine|herring|trout|salmon|tuna|pike|cod|bass|lobster|swordfish|shark|monkfish|manta|anglerfish|karambwan|eel|crab)|bones?$|big bones|wyvern bones|dragon bones|dagannoth bones|babydragon|hydra bones|lava dragon|frost dragon|superior dragon|demonic ashes|infernal ashes|abyssal ashes|malicious ashes|vile ashes|ensouled|corrupted essence|blud|death rune|blood rune|soul rune|nature rune|cosmic rune|law rune|astral rune|wrath rune|body rune|earth rune|fire rune|water rune|air rune|chaos rune|mind rune|pure essence|rune essence|guardian essence|dense essence|dragon scale|zulrah|scales|tanzanite|magic fang|serpentine|visage|sirenic|hydra|fang$|claw$|horn$|tail$|fin$|tooth$|tusk$|pelt|fur$|whisker|mane|husk|shell$/i;

  /* Materials that must win over broad food/weapon words (seeds, saplings, tips, unfinished bolts). */
  var MATERIAL_RE = /seed|sapling|seedling|logs?$|\(unf\)|arrowtips?|dart tips?|bolt tips?|javelin tips?|arrow ?shaft/i;

  function classify(name) {
    var n = String(name || '').trim();
    var lower = n.toLowerCase();
    if (TOOL_NAMES.has(lower)) return 'skilling';
    if (MATERIAL_RE.test(n)) return 'skilling';
    if (PVP_RE.test(n)) return 'pvp';
    if (POTION_RE.test(n)) return 'potions';
    if (AMMO_RE.test(n)) return 'ammo';
    if (FOOD_RE.test(n)) return 'food';
    if (WEAPON_RE.test(n)) return 'weapons';
    if (ARMOUR_RE.test(n)) return 'armour';
    if (SKILL_RE.test(n)) return 'skilling';
    return 'other';
  }

  /* Icons are served through prices.php so the site handles the wiki load and cache. */
  function iconUrl(icon) {
    if (!icon) return '';
    return ICON_BASE + encodeURIComponent(String(icon).replace(/ /g, '_'));
  }

  /* ---------- market helpers ---------- */

  /* Merge mapping, latest and 1h payloads into a list of usable items. */
  function buildItems(mapping, latest, hourly) {
    var out = [];
    var last = (latest && latest.data) || {};
    var hour = (hourly && hourly.data) || {};
    (mapping || []).forEach(function (m) {
      var id = String(m.id);
      var l = last[id] || {};
      var h = hour[id] || {};
      var high = num(l.high), low = num(l.low);
      if (high == null && low == null) return; // no live prices: cannot trade in the sim
      var vol = (Number(h.highPriceVolume) || 0) + (Number(h.lowPriceVolume) || 0);
      var item = {
        id: id,
        name: m.name,
        examine: m.examine || '',
        members: !!m.members,
        limit: (typeof m.limit === 'number' && m.limit > 0) ? m.limit : 0, // 0 = no limit listed
        value: Number(m.value) || 0,
        highalch: Number(m.highalch) || 0,
        lowalch: Number(m.lowalch) || 0,
        icon: m.icon || '',
        iconUrl: iconUrl(m.icon),
        category: classify(m.name),
        high: high != null ? high : low,
        low: low != null ? low : high,
        highTime: Number(l.highTime) || 0,
        lowTime: Number(l.lowTime) || 0,
        avgHigh: num(h.avgHighPrice),
        avgLow: num(h.avgLowPrice),
        highVol: Number(h.highPriceVolume) || 0,
        lowVol: Number(h.lowPriceVolume) || 0,
        volume: vol
      };
      out.push(item);
    });
    return out;
  }

  /* Margin for a flip: buy at instant sell (low), sell at instant buy (high), after tax. */
  function itemMargin(item) {
    return marginPerItem(item.low, item.high, item.name);
  }

  /* ---------- offer fill model ---------- */

  /*
   * planFill describes how a buy or sell offer will fill at the current market.
   *  instant: the offer crosses the spread and fills now at the market's instant price.
   *  slow:    the offer sits inside the spread (or below/above it) and fills at `rate`
   *           units per second while offers.tick() runs.
   */
  function planFill(o) {
    var side = o.side === 'sell' ? 'sell' : 'buy';
    var price = Math.max(1, Math.floor(Number(o.price) || 0));
    var high = num(o.high), low = num(o.low);
    if (high == null && low == null) return null;
    if (high == null) high = low;
    if (low == null) low = high;
    var spread = high - low;
    var vol = Math.max(0, Number(o.volume) || 0);

    if (side === 'buy' && price >= high) {
      return {
        side: side, kind: 'instant', fillPrice: high, rate: Infinity, factor: 1, label: 'Fills at once', tone: 'good',
        detail: 'Your price meets the instant-buy price of ' + formatFull(high) + ' gp. You pay that price and get the rest back.'
      };
    }
    if (side === 'sell' && price <= low) {
      return {
        side: side, kind: 'instant', fillPrice: low, rate: Infinity, factor: 1, label: 'Fills at once', tone: 'good',
        detail: 'Your price meets the instant-sell price of ' + formatFull(low) + ' gp. The offer fills now.'
      };
    }

    var pos = spread > 0 ? clamp((price - low) / spread, 0, 1) : (side === 'buy' ? 0 : 1);
    var factor = side === 'buy' ? Math.pow(pos, 1.7) : Math.pow(1 - pos, 1.7);
    var flow = vol > 0 ? vol / HOUR_SECONDS : 0.02; // units traded per second in the market
    var rate;
    if (factor <= 0.001) {
      rate = 0.000004; // at or past the far edge of the spread: almost never fills
    } else {
      rate = Math.max(flow * 0.12 * factor, 0.00008 * factor);
    }

    var label, tone, detail;
    if (factor <= 0.001) {
      label = 'Unlikely to fill'; tone = 'bad';
      detail = side === 'buy'
        ? 'Your price is at or below the instant-sell price. Almost no seller will take it within 4 hours.'
        : 'Your price is at or above the instant-buy price. Almost no buyer will pay it within 4 hours.';
    } else if (factor < 0.06) {
      label = 'Very slow'; tone = 'warn';
      detail = 'Your price is far from the other side of the market. This can take hours, or not fill at all.';
    } else if (factor < 0.22) {
      label = 'Slow'; tone = 'warn';
      detail = 'You may wait a long time. A price closer to the instant price fills faster.';
    } else if (factor < 0.6) {
      label = 'Steady'; tone = 'ok';
      detail = 'This is a normal flip offer. It fills in steps while other players trade.';
    } else {
      label = 'Fast'; tone = 'good';
      detail = 'You are close to the instant price, so this should fill quickly.';
    }
    return { side: side, kind: 'slow', fillPrice: price, rate: rate, factor: factor, pos: pos, label: label, tone: tone, detail: detail };
  }

  function estimateSeconds(plan, qty) {
    if (!plan) return Infinity;
    if (plan.kind === 'instant') return 0;
    if (!(plan.rate > 0)) return Infinity;
    return Math.ceil(Math.max(0, qty) / plan.rate);
  }

  function describeEta(seconds) {
    if (seconds === 0) return 'at once';
    if (!isFinite(seconds)) return 'never, most likely';
    if (seconds < 60) return 'in under a minute';
    if (seconds < 3600) return 'in about ' + Math.max(1, Math.round(seconds / 60)) + ' min';
    if (seconds < 86400) return 'in about ' + trimZeros((seconds / 3600).toFixed(1)) + ' hours';
    return 'in more than a day';
  }

  /* ---------- trade limit (fixed 4-hour windows) ----------
     As in the game, buy limits reset at 00:00, 04:00, 08:00, 12:00, 16:00 and
     20:00 UTC. All buys made since the last reset count toward the limit. */

  function limitWindowStart(now) {
    var windowMs = LIMIT_WINDOW_SECONDS * 1000;
    return Math.floor(now / windowMs) * windowMs;
  }

  function nextLimitReset(now) {
    return limitWindowStart(now) + LIMIT_WINDOW_SECONDS * 1000;
  }

  /* Reset time as HH:MM UTC (game time). */
  function formatResetTime(now) {
    var d = new Date(nextLimitReset(now));
    function two(n) { return n < 10 ? '0' + n : '' + n; }
    return two(d.getUTCHours()) + ':' + two(d.getUTCMinutes()) + ' UTC';
  }

  function cleanBuys(buys, now) {
    var start = limitWindowStart(now);
    return (buys || []).filter(function (b) { return b && b.t >= start && b.q > 0; });
  }

  function boughtInWindow(buys, itemId, now) {
    var id = String(itemId);
    return cleanBuys(buys, now).reduce(function (sum, b) {
      return b.id === id ? sum + b.q : sum;
    }, 0);
  }

  function limitLeft(item, buys, now) {
    if (!item.limit) return Infinity;
    return Math.max(0, item.limit - boughtInWindow(buys, item.id, now));
  }

  /* ---------- inventory helpers ---------- */

  /* Inventory is an array of 28 slots: null or {id, qty}. One slot holds one item type. */
  function emptyInventory() {
    var inv = [];
    for (var i = 0; i < INVENTORY_SLOTS; i++) inv.push(null);
    return inv;
  }

  function invCount(inv, itemId) {
    var id = String(itemId), n = 0;
    for (var i = 0; i < inv.length; i++) if (inv[i] && inv[i].id === id) n += inv[i].qty;
    return n;
  }

  function invFree(inv) {
    var n = 0;
    for (var i = 0; i < inv.length; i++) if (!inv[i]) n++;
    return n;
  }

  /* Add qty of an item. Returns true when all units fit. */
  function invAdd(inv, itemId, qty) {
    var id = String(itemId), left = qty;
    for (var i = 0; i < inv.length && left > 0; i++) {
      if (inv[i] && inv[i].id === id) { inv[i].qty += left; left = 0; }
    }
    for (var j = 0; j < inv.length && left > 0; j++) {
      if (!inv[j]) { inv[j] = { id: id, qty: left }; left = 0; }
    }
    return left === 0;
  }

  /* Remove qty of an item. Returns the number removed. */
  function invRemove(inv, itemId, qty) {
    var id = String(itemId), left = qty, removed = 0;
    for (var i = inv.length - 1; i >= 0 && left > 0; i--) {
      if (inv[i] && inv[i].id === id) {
        var take = Math.min(inv[i].qty, left);
        inv[i].qty -= take;
        left -= take;
        removed += take;
        if (inv[i].qty <= 0) inv[i] = null;
      }
    }
    return removed;
  }

  function invValue(inv, itemsById) {
    var total = 0;
    for (var i = 0; i < inv.length; i++) {
      var s = inv[i];
      if (!s) continue;
      var it = itemsById[s.id];
      if (it) total += s.qty * it.low; // instant-sell value
    }
    return total;
  }

  return {
    TAX_RATE_PERCENT: TAX_RATE_PERCENT,
    TAX_CAP: TAX_CAP,
    OFFER_LIFE_SECONDS: OFFER_LIFE_SECONDS,
    LIMIT_WINDOW_SECONDS: LIMIT_WINDOW_SECONDS,
    OFFER_SLOTS: OFFER_SLOTS,
    INVENTORY_SLOTS: INVENTORY_SLOTS,
    TICK_SECONDS: TICK_SECONDS,
    TAX_EXEMPT: TAX_EXEMPT,
    CATEGORIES: CATEGORIES,
    taxPerItem: taxPerItem,
    netPerItem: netPerItem,
    marginPerItem: marginPerItem,
    formatFull: formatFull,
    formatGp: formatGp,
    formatSigned: formatSigned,
    classify: classify,
    iconUrl: iconUrl,
    buildItems: buildItems,
    itemMargin: itemMargin,
    planFill: planFill,
    estimateSeconds: estimateSeconds,
    describeEta: describeEta,
    limitWindowStart: limitWindowStart,
    nextLimitReset: nextLimitReset,
    formatResetTime: formatResetTime,
    cleanBuys: cleanBuys,
    boughtInWindow: boughtInWindow,
    limitLeft: limitLeft,
    emptyInventory: emptyInventory,
    invCount: invCount,
    invFree: invFree,
    invAdd: invAdd,
    invRemove: invRemove,
    invValue: invValue
  };
});
