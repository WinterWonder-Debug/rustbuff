// Engine checks: node runescape-flipping/tools/test_engine.mjs
// Pure logic only (tax, margins, fill model, trade limits, inventory, categories).
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const E = require('../engine.js');

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log('ok - ' + name);
}

check('tax is 2% and rounds down', () => {
  assert.equal(E.taxPerItem(100, 'Abyssal whip'), 2);
  assert.equal(E.taxPerItem(49, 'Abyssal whip'), 0);
  assert.equal(E.taxPerItem(50, 'Abyssal whip'), 1);
  assert.equal(E.taxPerItem(1450, 'Abyssal whip'), 29);
});

check('tax is capped at 5M per item', () => {
  assert.equal(E.taxPerItem(250000000, 'Twisted bow'), 5000000);
  assert.equal(E.taxPerItem(500000000, 'Twisted bow'), 5000000);
});

check('exempt items have no tax', () => {
  assert.equal(E.taxPerItem(1000, 'Old school bond'), 0);
  assert.equal(E.taxPerItem(1000, 'Mind rune'), 0);
  assert.equal(E.taxPerItem(1000, 'Chisel'), 0);
  assert.equal(E.netPerItem(1000, 'Lobster'), 1000);
});

check('margin subtracts tax from the sell price', () => {
  assert.equal(E.marginPerItem(680000, 700000, 'Abyssal whip'), 6000);
  assert.equal(E.marginPerItem(100, 200, 'Old school bond'), 100);
  assert.equal(E.marginPerItem(null, 200, 'X'), null);
});

check('formatting matches OSRS style', () => {
  assert.equal(E.formatGp(950), '950');
  assert.equal(E.formatGp(9999), '9,999');
  assert.equal(E.formatGp(12500), '12.5K');
  assert.equal(E.formatGp(1200000), '1.2M');
  assert.equal(E.formatGp(1500000000), '1.5B');
  assert.equal(E.formatGp(1000000), '1M');
  assert.equal(E.formatFull(700502), '700,502');
  assert.equal(E.formatSigned(-25000), '-25K');
  assert.equal(E.formatSigned(25000), '+25K');
});

check('instant buy offer fills at the high price', () => {
  const plan = E.planFill({ side: 'buy', price: 705000, high: 700000, low: 690000, volume: 50 });
  assert.equal(plan.kind, 'instant');
  assert.equal(plan.fillPrice, 700000);
  assert.equal(E.estimateSeconds(plan, 10), 0);
});

check('instant sell offer fills at the low price', () => {
  const plan = E.planFill({ side: 'sell', price: 685000, high: 700000, low: 690000, volume: 50 });
  assert.equal(plan.kind, 'instant');
  assert.equal(plan.fillPrice, 690000);
});

check('offer inside the spread fills slowly, not at once', () => {
  const plan = E.planFill({ side: 'buy', price: 695000, high: 700000, low: 690000, volume: 600 });
  assert.equal(plan.kind, 'slow');
  assert.equal(plan.fillPrice, 695000);
  assert.ok(plan.rate > 0 && plan.rate < 600 / 60);
  assert.ok(E.estimateSeconds(plan, 10) > 0);
});

check('higher buy price fills faster than lower inside the spread', () => {
  const near = E.planFill({ side: 'buy', price: 699000, high: 700000, low: 690000, volume: 600 });
  const far = E.planFill({ side: 'buy', price: 691000, high: 700000, low: 690000, volume: 600 });
  assert.ok(near.rate > far.rate);
  const sellNear = E.planFill({ side: 'sell', price: 691000, high: 700000, low: 690000, volume: 600 });
  const sellFar = E.planFill({ side: 'sell', price: 699000, high: 700000, low: 690000, volume: 600 });
  assert.ok(sellNear.rate > sellFar.rate);
});

check('offer below instant sell price is unlikely to fill', () => {
  const plan = E.planFill({ side: 'buy', price: 680000, high: 700000, low: 690000, volume: 1000 });
  assert.equal(plan.kind, 'slow');
  assert.equal(plan.label, 'Unlikely to fill');
  assert.ok(E.estimateSeconds(plan, 1) > 4 * 3600);
});

check('offer above instant buy price (sell side) is unlikely to fill', () => {
  const plan = E.planFill({ side: 'sell', price: 720000, high: 700000, low: 690000, volume: 1000 });
  assert.equal(plan.label, 'Unlikely to fill');
});

check('no market data means no offer plan', () => {
  assert.equal(E.planFill({ side: 'buy', price: 100, high: null, low: null }), null);
});

check('trade limit counts buys since the last 4-hour reset', () => {
  // 2026-01-01 05:00:00 UTC: the current window started at 04:00 UTC.
  const now = Date.UTC(2026, 0, 1, 5, 0, 0);
  const windowStart = Date.UTC(2026, 0, 1, 4, 0, 0);
  assert.equal(E.limitWindowStart(now), windowStart);
  assert.equal(E.nextLimitReset(now), Date.UTC(2026, 0, 1, 8, 0, 0));
  assert.equal(E.formatResetTime(now), '08:00 UTC');
  const buys = [
    { id: '4151', q: 4, t: now - 1800 },                    // 04:30 UTC, in this window
    { id: '4151', q: 4, t: windowStart - 60000 },           // 03:59 UTC, before the reset
    { id: '4152', q: 3, t: windowStart }                    // exactly at the reset, in this window
  ];
  const item = { id: '4151', limit: 8 };
  assert.equal(E.boughtInWindow(buys, '4151', now), 4);
  assert.equal(E.limitLeft(item, buys, now), 4);
  assert.equal(E.limitLeft({ id: '4151', limit: 0 }, buys, now), Infinity);
  assert.equal(E.cleanBuys(buys, now).length, 2);
  // One second before the reset, the old window is still open.
  const beforeReset = Date.UTC(2026, 0, 1, 7, 59, 59);
  assert.equal(E.limitWindowStart(beforeReset), windowStart);
  assert.equal(E.formatResetTime(beforeReset), '08:00 UTC');
});

check('inventory keeps 28 slots, one stack per item type', () => {
  const inv = E.emptyInventory();
  assert.equal(inv.length, 28);
  assert.equal(E.invFree(inv), 28);
  assert.equal(E.invAdd(inv, '4151', 5), true);
  assert.equal(E.invAdd(inv, '4151', 3), true);
  assert.equal(E.invCount(inv, '4151'), 8);
  assert.equal(E.invFree(inv), 27);
  for (let i = 0; i < 27; i++) assert.equal(E.invAdd(inv, 'item' + i, 1), true);
  assert.equal(E.invFree(inv), 0);
  assert.equal(E.invAdd(inv, 'new-item', 1), false);
  assert.equal(E.invRemove(inv, '4151', 3), 3);
  assert.equal(E.invCount(inv, '4151'), 5);
  assert.equal(E.invRemove(inv, '4151', 99), 5);
  assert.equal(E.invFree(inv), 1);
  assert.equal(E.invValue(inv, {}), 0);
});

check('icon URLs go through the site relay', () => {
  assert.equal(
    E.iconUrl('Abyssal whip.png'),
    'prices.php?type=icon&file=' + encodeURIComponent('Abyssal_whip.png')
  );
  assert.equal(E.iconUrl(''), '');
});

check('categories put common items in the right groups', () => {
  const cases = {
    'Abyssal whip': 'weapons',
    'Rune scimitar': 'weapons',
    'Magic shortbow': 'weapons',
    'Twisted bow': 'weapons',
    'Rune platebody': 'armour',
    'Torva full helm': 'armour',
    'Dragonfire shield': 'armour',
    'Dragon defender': 'armour',
    'Amulet of fury': 'armour',
    'Saradomin brew(4)': 'potions',
    'Super restore(4)': 'potions',
    'Shark': 'food',
    'Cooked karambwan': 'food',
    'Anglerfish': 'food',
    'Air rune': 'ammo',
    'Rune arrow': 'ammo',
    'Cannonball': 'ammo',
    'Magic logs': 'skilling',
    'Iron ore': 'skilling',
    'Dragon bones': 'skilling',
    'Grimy ranarr weed': 'skilling',
    'Snapdragon seed': 'skilling',
    'Rune essence': 'skilling',
    'Ancient essence': 'skilling',
    'Hammer': 'skilling',
    'Revenant ether': 'pvp',
    "Craw's bow": 'pvp',
    'Old school bond': 'other'
  };
  for (const [name, cat] of Object.entries(cases)) {
    assert.equal(E.classify(name), cat, name);
  }
});

check('buildItems merges live prices and skips items without prices', () => {
  const mapping = [
    { id: 1, name: 'Abyssal whip', limit: 8, value: 100, icon: 'Abyssal whip.png', members: true },
    { id: 2, name: 'No price item', limit: 0 },
    { id: 3, name: 'Air rune', limit: 50000 }
  ];
  const latest = { data: { '1': { high: 700000, low: 680000, highTime: 10, lowTime: 9 }, '3': { high: 6, low: 5 } } };
  const hourly = { data: { '1': { avgHighPrice: 699000, avgLowPrice: 681000, highPriceVolume: 8, lowPriceVolume: 4 } } };
  const items = E.buildItems(mapping, latest, hourly);
  assert.equal(items.length, 2);
  assert.equal(items[0].high, 700000);
  assert.equal(items[0].low, 680000);
  assert.equal(items[0].volume, 12);
  assert.equal(items[0].limit, 8);
  assert.equal(items[0].category, 'weapons');
  assert.equal(items[1].limit, 50000);
  assert.equal(items[1].category, 'ammo');
  assert.equal(E.itemMargin(items[0]), 700000 - 14000 - 680000);
});

console.log(`\n${passed} engine checks passed.`);
