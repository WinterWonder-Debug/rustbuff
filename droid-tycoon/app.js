/* Droid Tycoon · Base Command — planner logic and views */
(() => {
  'use strict';

  const D = window.DT_DATA;
  const byId = new Map(D.droids.map(d => [d.id, d]));
  const nonIconics = D.droids.filter(d => !d.iconic);
  const flatIconics = D.droids.filter(d => d.iconic);
  const LS_KEY = 'droidTycoonBaseCommand.v2';

  const BAYS = [
    { key: 'production', name: 'Production Bay', short: 'Production', cls: 'Worker', slots: 11, icon: '⚙', blurb: 'Worker stations · +10% for Worker droids' },
    { key: 'shipyard', name: 'Shipyard', short: 'Shipyard', cls: 'Astromech', slots: 9, icon: '✦', blurb: 'Astromech stations · +10% for Astromech droids' },
    { key: 'firing', name: 'Firing Range', short: 'Firing Range', cls: 'Battle', slots: 11, icon: '✹', blurb: 'Battle lanes · +10% for Battle droids' },
  ];
  const BAY_BY_KEY = Object.fromEntries(BAYS.map(b => [b.key, b]));

  const VARIANTS = [
    { key: 'default', label: 'Default', short: 'BASE' },
    { key: 'gold', label: 'Gold', short: 'GOLD' },
    { key: 'diamond', label: 'Diamond', short: 'DIA' },
    { key: 'rainbow', label: 'Rainbow', short: 'RBW' },
    { key: 'beskar', label: 'Beskar', short: 'BSK' },
    { key: 'galactic', label: 'Galactic', short: 'GLC' },
    { key: 'stellar', label: 'Stellar', short: 'STL' },
    { key: 'kyber', label: 'Kyber (inactive)', short: 'KYB' },
    { key: 'kyberGreen', label: 'Kyber Green', short: 'GRN' },
    { key: 'kyberBlue', label: 'Kyber Blue', short: 'BLU' },
    { key: 'kyberPurple', label: 'Kyber Purple', short: 'PRP' },
    { key: 'kyberYellow', label: 'Kyber Yellow', short: 'YEL' },
    { key: 'scourge', label: 'Scourge', short: 'SCG' },
  ];
  const VARIANT_LABEL = Object.fromEntries(VARIANTS.map(v => [v.key, v.label]));
  const VARIANT_SHORT = Object.fromEntries(VARIANTS.map(v => [v.key, v.short]));
  const PLACE_VARIANTS = ['default', 'gold', 'diamond', 'rainbow', 'beskar', 'galactic', 'stellar', 'kyber', 'kyberGreen', 'kyberBlue', 'kyberPurple', 'kyberYellow', 'scourge'];
  const KYBER_KEYS = ['kyber', 'kyberGreen', 'kyberBlue', 'kyberPurple', 'kyberYellow'];
  const KYBER_CHIPS = [
    { key: 'kyber', label: 'Inactive', short: 'I' },
    { key: 'kyberGreen', label: 'Green', short: 'G' },
    { key: 'kyberBlue', label: 'Blue', short: 'B' },
    { key: 'kyberPurple', label: 'Purple', short: 'P' },
    { key: 'kyberYellow', label: 'Yellow', short: 'Y' },
  ];
  const TIER_RANK = { default: 0, gold: 1, diamond: 2, rainbow: 3, beskar: 4, galactic: 5, stellar: 6, kyber: 7, kyberGreen: 8, kyberBlue: 8, kyberPurple: 8, kyberYellow: 8, scourge: 9 };
  const UPGRADE_NEXT = { default: 'gold', gold: 'diamond', diamond: 'rainbow', rainbow: 'beskar', beskar: 'galactic', galactic: 'stellar', stellar: 'kyber' };
  const DEX_BONUSES = [
    { key: 'default', label: 'Default', pct: 25 },
    { key: 'gold', label: 'Gold', pct: 30 },
    { key: 'diamond', label: 'Diamond', pct: 35 },
    { key: 'rainbow', label: 'Rainbow', pct: 40 },
    { key: 'beskar', label: 'Beskar', pct: 60 },
    { key: 'galactic', label: 'Galactic', pct: 100 },
    { key: 'stellar', label: 'Stellar', pct: 200 },
    { key: 'kyber', label: 'Kyber', pct: 400 },
    { key: 'scourge', label: 'Scourge', pct: 600 },
  ];
  const DEX_VARIANTS = ['default', 'gold', 'diamond', 'rainbow', 'beskar', 'galactic', 'stellar', 'kyber', 'scourge', 'iconic'];
  const HIVE_PER = 10.45;
  const FINISH_POWER = D.meta.finishPower;
  const RARITY_ORDER = ['Common', 'Rare', 'Epic', 'Legendary', 'Mythic', 'Iconic'];

  /* ---------- tiny helpers ---------- */
  const $ = sel => document.querySelector(sel);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const trimNum = s => s.includes('.') ? s.replace(/\.?0+$/, '') : s;
  const SUF = [[1e18, 'Qi'], [1e15, 'Qa'], [1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
  function fmtNum(n) {
    if (n == null || !isFinite(n)) return '—';
    if (n === 0) return '0';
    const a = Math.abs(n);
    if (a >= 1000) {
      for (const [v, s] of SUF) {
        if (a >= v) {
          const x = n / v;
          const d = Math.abs(x) >= 100 ? 1 : Math.abs(x) >= 10 ? 2 : 3;
          return trimNum(x.toFixed(d)) + s;
        }
      }
    }
    return trimNum(n.toFixed(a < 10 ? 2 : a < 100 ? 1 : 0));
  }
  const fmtRate = n => fmtNum(n) + '/s';
  const fmtPct = n => trimNum((Math.round(n * 10) / 10).toFixed(1)) + '%';
  function fmtTime(sec) {
    if (!isFinite(sec) || sec <= 0) return '—';
    if (sec < 60) return Math.ceil(sec) + ' sec';
    if (sec < 3600) return Math.floor(sec / 60) + 'm ' + Math.floor(sec % 60) + 's';
    if (sec < 86400) return Math.floor(sec / 3600) + 'h ' + Math.floor((sec % 3600) / 60) + 'm';
    const d = Math.floor(sec / 86400);
    if (d < 365) return d + 'd ' + Math.floor((sec % 86400) / 3600) + 'h';
    const y = d / 365;
    return y >= 1000 ? '1000+ years' : trimNum(y.toFixed(1)) + ' years';
  }
  const copyKey = (id, variant) => id + '::' + variant;
  function parseKey(k) { const i = k.indexOf('::'); return { id: k.slice(0, i), variant: k.slice(i + 2) }; }
  const iconicVariant = d => d.iconic ? 'iconic' : 'default';
  const face = (d, variant, cls = '') => `<span class="face ${cls} r-${d.rarity}"><img src="${esc(d.icon)}" alt="${esc(d.name)}" loading="lazy" draggable="false"></span>`;
  const vchip = v => `<span class="vchip v-${esc(v)}">${esc(VARIANT_SHORT[v] || v)}</span>`;
  const fusionMark = (d, small = true) => d.fusion ? `<span class="fusion-mark"><span class="badge badge-fusion" data-fusion-tip="${esc(d.id)}">Fusion</span></span>` : '';
  function iconicPct(d) {
    const n = parseFloat(String((d && d.iconicEffect) || '').replace('%', ''));
    return (isFinite(n) && n > 0 && n <= 50) ? n / 100 : 0.15;
  }
  function iconicPctLabel(d) { return Math.round(iconicPct(d) * 100) + '%'; }
  function iconicCompanionPerk(d) {
    if (d.id === 'scourge-prime') return 'Apply Hive Mind Bonus';
    return d.companionPerk || 'Unique iconic perk';
  }
  function iconicRoleShort(d) {
    if (d.id === 'c-3p0') return 'Protocol slot: <b>×3 bay income</b>';
    if (d.id === 'scourge-prime') return 'Protocol slot: <b>×3 bay + Hive Mind</b>';
    return `Income slot: <b>+${iconicPctLabel(d)} bay share</b>`;
  }
  function iconicRolePlain(d) { return iconicRoleShort(d).replace(/<[^>]+>/g, ''); }
  function iconicRoleText(d) {
    if (d.id === 'c-3p0') return 'Stands in a protocol credit slot and multiplies all income in that bay by 3. It does not take an income slot in this planner. Companion perk: 2× Droid Sell Value.';
    if (d.id === 'scourge-prime') return 'Stands in a protocol credit slot: ×3 total bay income, +5 counted Scourge for Hive Mind, and Hive Mind applies to every non-iconic droid in its bay. Companion perk: Apply Hive Mind Bonus.';
    return `In an income slot this iconic adds a ${iconicPctLabel(d)} share of the non-iconic income in its bay, then the bay protocol multiplier applies. It has no finish and gets no class match or Hive Mind.`;
  }

  function variantMeets(owned, req) {
    if (!owned) return false;
    if (req === 'kyber') return owned === 'scourge' || (owned.startsWith('kyber') && owned !== 'kyber');
    if (owned === 'scourge') return req !== 'iconic';
    return (TIER_RANK[owned] ?? -1) >= (TIER_RANK[req] ?? 99);
  }

  // Fusion droids count for the droids they are made from (since v1.38), same tier or higher.
  const FUSION_SOURCES = new Map();
  function sourcesFor(id, seen = new Set()) {
    const d = byId.get(id);
    if (!d || !d.recipe) return seen;
    for (const part of d.recipe) {
      if (!seen.has(part.id)) { seen.add(part.id); sourcesFor(part.id, seen); }
    }
    return seen;
  }
  for (const d of D.droids) if (d.fusion) FUSION_SOURCES.set(d.id, sourcesFor(d.id));

  /* ---------- state ---------- */
  let state = null;
  let activeTab = 'base';
  let modalCtx = null;
  let toastTimer = null;

  function blankState() {
    return {
      version: 2,
      profile: { name: '', path: 1, rebirth: 0, otherBonusPct: 0, extraCompanionPct: 0, prestige: 0, companion: '' },
      inventory: {},
      droidex: {},
      scourgedex: {},
      layout: null,
      ui: { activeTab: 'base', catalogSearch: '', catalogRarity: 'all', catalogClass: 'all', catalogFusion: 'all', catalogSort: 'dex', invSearch: '', dexVariant: 'default', dexSearch: '', fusionRarity: 'all', dexOnlyMissing: false },
      demo: false,
    };
  }

  function normalizeState(s) {
    const base = blankState();
    if (!s || typeof s !== 'object') return null;
    const out = { ...base, ...s, profile: { ...base.profile, ...(s.profile || {}) }, ui: { ...base.ui, ...(s.ui || {}) } };
    out.inventory = (s.inventory && typeof s.inventory === 'object') ? s.inventory : {};
    out.droidex = (s.droidex && typeof s.droidex === 'object') ? s.droidex : {};
    out.scourgedex = (s.scourgedex && typeof s.scourgedex === 'object') ? s.scourgedex : {};
    out.profile.path = Math.min(6, Math.max(1, parseInt(out.profile.path, 10) || 1));
    out.profile.rebirth = Math.min(50, Math.max(0, parseInt(out.profile.rebirth, 10) || 0));
    out.profile.otherBonusPct = Math.max(0, Number(out.profile.otherBonusPct) || 0);
    out.profile.extraCompanionPct = Math.max(0, Number(out.profile.extraCompanionPct) || 0);
    out.profile.prestige = Math.max(0, parseInt(out.profile.prestige, 10) || 0);
    for (const k of Object.keys(out.inventory)) if (!(out.inventory[k] > 0) || !byId.has(parseKey(k).id)) delete out.inventory[k];
    if (out.profile.companion && !(out.inventory[out.profile.companion] > 0)) out.profile.companion = '';
    return out;
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) { const s = normalizeState(JSON.parse(raw)); if (s) return s; }
    } catch (e) { /* storage can be blocked on file:// */ }
    return demoState();
  }
  function save() {
    try { state.ui.activeTab = activeTab; localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
  }

  /* ---------- inventory + bonuses ---------- */
  function availableCounts(s = state) {
    const counts = { ...s.inventory };
    const ck = s.profile.companion;
    if (ck && counts[ck] > 0) counts[ck] -= 1;
    return counts;
  }
  function inventoryEntries(s = state) {
    return Object.entries(s.inventory).filter(([, c]) => c > 0).map(([k, c]) => ({ key: k, ...parseKey(k), count: c, droid: byId.get(parseKey(k).id) })).filter(e => e.droid);
  }
  function companionCreditPct(d, variant) {
    if (!d || d.iconic || d.cls !== 'Protocol') return 0;
    const m = /([0-9.]+)\s*%\s*Credit Multiplier/i.exec((d.perks && d.perks[variant]) || '');
    return m ? Number(m[1]) || 0 : 0;
  }
  function companionInfo(s = state) {
    const k = s.profile.companion;
    if (!k || !(s.inventory[k] > 0)) return { key: '', name: 'No companion equipped', perk: 'Equip an owned droid to switch its companion perk on.', creditPct: 0, cls: '' };
    const { id, variant } = parseKey(k);
    const d = byId.get(id);
    if (!d) return { key: '', name: 'No companion equipped', perk: '', creditPct: 0, cls: '' };
    if (d.iconic) return { key: k, droid: d, variant, cls: d.cls, name: d.name, perk: iconicCompanionPerk(d), creditPct: 0, iconic: true };
    const perk = (d.perks && d.perks[variant]) || '—';
    return { key: k, droid: d, variant, cls: d.cls, name: d.name, perk, creditPct: companionCreditPct(d, variant) };
  }
  function dexCounts(s = state) {
    const out = Object.fromEntries(DEX_BONUSES.map(b => [b.key, 0]));
    for (const d of nonIconics) {
      for (const b of DEX_BONUSES) {
        if (b.key === 'kyber') { if (KYBER_KEYS.some(k => s.droidex[copyKey(d.id, k)])) out.kyber += 1; }
        else if (s.droidex[copyKey(d.id, b.key)]) out[b.key] += 1;
      }
    }
    return out;
  }
  function collectionPct(s = state) {
    const c = dexCounts(s);
    return DEX_BONUSES.reduce((sum, b) => sum + (c[b.key] >= 25 ? b.pct : 0), 0);
  }
  function totalDexCards(s = state) {
    let n = 0;
    for (const [k, v] of Object.entries(s.droidex)) {
      if (!v) continue;
      const { id, variant } = parseKey(k); const d = byId.get(id);
      if (!d) continue;
      if (d.iconic) { if (variant === 'iconic') n++; } else if (variant !== 'iconic') n++;
    }
    return n;
  }
  function creditMultiplier(s = state) {
    const comp = companionInfo(s);
    const collection = collectionPct(s);
    const other = Number(s.profile.otherBonusPct) || 0;
    const extra = Number(s.profile.extraCompanionPct) || 0;
    const auto = comp.creditPct || 0;
    return { collection, other, extra, auto, companionName: comp.name, multiplier: 1 + (collection + other + extra + auto) / 100 };
  }

  /* ---------- base income model ---------- */
  function emptySlots(n) { return Array(n).fill(null); }
  function emptyLayout() {
    return { production: emptySlots(11), shipyard: emptySlots(9), firing: emptySlots(11), protocols: { production: null, shipyard: null, firing: null } };
  }
  function copyFromEntry(e) { return e ? { id: e.id, variant: e.variant } : null; }
  function cloneLayout(layout) {
    return {
      production: layout.production.map(copyFromEntry),
      shipyard: layout.shipyard.map(copyFromEntry),
      firing: layout.firing.map(copyFromEntry),
      protocols: { production: copyFromEntry(layout.protocols.production), shipyard: copyFromEntry(layout.protocols.shipyard), firing: copyFromEntry(layout.protocols.firing) },
    };
  }
  function protocolMult(copy) {
    if (!copy) return 1;
    const d = byId.get(copy.id);
    if (!d) return 1;
    if (d.iconic) return (copy.id === 'c-3p0' || copy.id === 'scourge-prime') ? 3 : 1;
    if (d.cls !== 'Protocol' || !d.protocolPower) return 1;
    const fp = FINISH_POWER[copy.variant] || 1;
    const bonus = 0.04 * d.protocolPower * fp * (copy.id === 'kl-nk' ? 1.25 : 1);
    return 1 + bonus;
  }
  function protocolMultLabel(copy) {
    const m = protocolMult(copy);
    if (m <= 1.0001) return copy ? 'No bay bonus' : 'Empty';
    return '×' + trimNum(m.toFixed(2)) + ' bay';
  }
  function protocolSlotSub(copy) {
    const d = byId.get(copy.id);
    if (d.iconic) return copy.id === 'c-3p0' ? 'Iconic protocol · ×3 bay income' : 'Iconic protocol · ×3 bay income, +5 Hive Mind';
    const pct = Math.round((protocolMult(copy) - 1) * 1000) / 10;
    return `Protocol droid · +${fmtPct(pct)} bay income`;
  }

  function normalizeLayout(layout, s = state) {
    const counts = availableCounts(s);
    const out = emptyLayout();
    if (!layout) return out;
    for (const b of BAYS) {
      const p = layout.protocols && layout.protocols[b.key];
      if (!p) continue;
      const d = byId.get(p.id); const k = copyKey(p.id, p.variant);
      if (d && d.cls === 'Protocol' && (counts[k] || 0) > 0) { out.protocols[b.key] = { id: p.id, variant: p.variant }; counts[k] -= 1; }
    }
    for (const b of BAYS) {
      const arr = Array.isArray(layout[b.key]) ? layout[b.key] : [];
      for (let i = 0; i < b.slots; i++) {
        const e = arr[i]; if (!e) continue;
        const d = byId.get(e.id); const k = copyKey(e.id, e.variant);
        if (d && d.cls !== 'Protocol' && (counts[k] || 0) > 0) { out[b.key][i] = { id: e.id, variant: e.variant }; counts[k] -= 1; }
      }
    }
    return out;
  }

  function evaluateLayout(layout, s = state, creditsOverride = null) {
    let placedScourge = 0;
    for (const b of BAYS) for (const e of (layout[b.key] || [])) if (e && e.variant === 'scourge') placedScourge += 1;
    let spBay = null;
    for (const b of BAYS) {
      const p = layout.protocols[b.key];
      if (p && p.variant === 'scourge') placedScourge += 1;
      if (p && p.id === 'scourge-prime') spBay = b.key;
    }
    const prestige = Math.max(0, parseInt(s.profile.prestige, 10) || 0);
    const hiveCount = placedScourge + (spBay ? 5 : 0) + prestige;
    const hiveMult = 1 + (HIVE_PER / 100) * Math.max(0, hiveCount - 1);
    const bays = {};
    let filled = 0, protocolUsed = 0, totalBase = 0;
    for (const b of BAYS) {
      const p = layout.protocols[b.key];
      if (p) protocolUsed += 1;
      const pm = protocolMult(p);
      let nonRaw = 0, icons = 0, filledHere = 0;
      for (const e of (layout[b.key] || [])) {
        if (!e) continue;
        filledHere += 1;
        const d = byId.get(e.id); if (!d) continue;
        if (d.iconic) { icons += iconicPct(d); continue; }
        let raw = (d.income && d.income[e.variant]) || 0;
        if (d.cls === b.cls) raw *= 1.10;
        if (e.variant === 'scourge' || b.key === spBay) raw *= hiveMult;
        nonRaw += raw;
      }
      const iconicRaw = icons * nonRaw;
      const bayBase = nonRaw + iconicRaw;
      const cps = bayBase * pm;
      filled += filledHere;
      totalBase += cps;
      bays[b.key] = { cps, base: bayBase, nonRaw, iconicRaw, icons, filled: filledHere, protocolMult: pm, protocol: p, unscaledCps: bayBase };
    }
    const cm = creditsOverride || creditMultiplier(s);
    return { bays, hiveCount, hiveMult, placedScourge, spBay, filled, protocolUsed, totalBase, multiplier: cm.multiplier, credits: cm, totalCps: totalBase * cm.multiplier, layout };
  }

  function bayValueFor(d, variant, bay, pm, hiveMult, spBay) {
    if (!d || d.iconic) return 0;
    let raw = (d.income && d.income[variant]) || 0;
    if (d.cls === bay.cls) raw *= 1.10;
    if (variant === 'scourge' || bay.key === spBay) raw *= hiveMult;
    return raw * pm;
  }

  function buildForProtocols(protocols, s, avail, cm = creditMultiplier(s)) {
    const counts = { ...avail };
    for (const p of protocols) { if (!p) continue; const k = copyKey(p.id, p.variant); counts[k] = (counts[k] || 0) - 1; }
    const regular = [], iconList = [];
    for (const [k, c] of Object.entries(counts)) {
      if (!(c > 0)) continue;
      const { id, variant } = parseKey(k); const d = byId.get(id);
      if (!d || d.cls === 'Protocol') continue;
      for (let n = 0; n < c; n++) (d.iconic ? iconList : regular).push({ id, variant });
    }
    if (regular.length > 48) {
      regular.sort((a, b) => (byId.get(b.id)?.income?.[b.variant] || 0) - (byId.get(a.id)?.income?.[a.variant] || 0));
      regular.length = 48;
    }
    let spBay = null, c3poBay = null;
    const pm = {};
    BAYS.forEach((b, i) => {
      const p = protocols[i];
      pm[b.key] = protocolMult(p);
      if (p && p.id === 'scourge-prime') spBay = b.key;
      if (p && p.id === 'c-3p0') c3poBay = b.key;
    });
    // Keep room for iconic droids in the C-3PO bay: their 15% share is multiplied by 3.
    const reserve = {};
    for (const b of BAYS) reserve[b.key] = (c3poBay === b.key) ? Math.min(iconList.length, b.slots - 1) : 0;
    const cap = {};
    for (const b of BAYS) cap[b.key] = b.slots - reserve[b.key];
    const totalCap = BAYS.reduce((sum, b) => sum + cap[b.key], 0);
    const scourgeRegular = regular.filter(e => e.variant === 'scourge').length;
    const scourgeProto = protocols.some(p => p && p.variant === 'scourge') ? 1 : 0;
    const placedScourgeEst = Math.min(totalCap, scourgeRegular + scourgeProto);
    const hiveEst = 1 + (HIVE_PER / 100) * Math.max(0, placedScourgeEst + (spBay ? 5 : 0) + (parseInt(s.profile.prestige, 10) || 0) - 1);

    const assigned = {};
    for (const b of BAYS) assigned[b.key] = [];
    const remaining = regular.slice();
    let placedRegular = 0;
    while (remaining.length && placedRegular < totalCap) {
      let best = null;
      for (let ri = 0; ri < remaining.length; ri++) {
        const e = remaining[ri]; const d = byId.get(e.id);
        for (const b of BAYS) {
          if (assigned[b.key].length >= cap[b.key]) continue;
          const val = bayValueFor(d, e.variant, b, pm[b.key], hiveEst, spBay);
          if (!best || val > best.val) best = { ri, bay: b, val };
        }
      }
      if (!best) break;
      const e = remaining.splice(best.ri, 1)[0];
      assigned[best.bay.key].push(e); placedRegular += 1;
    }
    const layoutFromAssigned = () => {
      const l = emptyLayout();
      BAYS.forEach((b, i) => {
        l[b.key] = assigned[b.key].concat(emptySlots(b.slots - assigned[b.key].length));
        l.protocols[b.key] = protocols[i] ? { id: protocols[i].id, variant: protocols[i].variant } : null;
      });
      return l;
    };
    // Iconics (15%, or 25% for R2-D2) add a share of the non-iconic income in their bay.
    // Rank moves with a fast estimate (free slot, or replacing a regular droid), then check the
    // top moves with the full income model. The exact check captures the Hive Mind loss when
    // a Scourge droid leaves a slot, and the change in iconic shares in that bay.
    const iconsLeft = iconList.slice();
    while (iconsLeft.length) {
      const icon = iconsLeft[0]; const pct = iconicPct(byId.get(icon.id));
      const approx = [];
      for (const b of BAYS) {
        let nEff = 0, sPct = 0;
        for (const e of assigned[b.key]) {
          const d = byId.get(e.id); if (!d) continue;
          if (d.iconic) { sPct += iconicPct(d); continue; }
          nEff += bayValueFor(d, e.variant, b, pm[b.key], hiveEst, spBay);
        }
        const cur = nEff * (1 + sPct);
        if (assigned[b.key].length < b.slots) approx.push({ bay: b, replace: -1, gain: nEff * pct });
        for (let i = 0; i < assigned[b.key].length; i++) {
          const e = assigned[b.key][i]; const d = byId.get(e.id); if (!d || d.iconic) continue;
          const wv = bayValueFor(d, e.variant, b, pm[b.key], hiveEst, spBay);
          approx.push({ bay: b, replace: i, gain: (nEff - wv) * (1 + sPct + pct) - cur });
        }
      }
      approx.sort((x, y) => y.gain - x.gain);
      const baseLayout = layoutFromAssigned();
      const baseCps = evaluateLayout(baseLayout, s, cm).totalCps;
      let best = null;
      for (const opt of approx.slice(0, 6)) {
        const l = cloneLayout(baseLayout);
        if (opt.replace === -1) { const fi = l[opt.bay.key].findIndex(x => !x); if (fi < 0) continue; l[opt.bay.key][fi] = icon; }
        else l[opt.bay.key][opt.replace] = icon;
        const gain = evaluateLayout(l, s, cm).totalCps - baseCps;
        if (gain > 0 && (!best || gain > best.gain)) best = { bay: opt.bay, gain, replace: opt.replace };
      }
      if (!best) break;
      const bb = best.bay;
      if (best.replace >= 0) remaining.push(assigned[bb.key].splice(best.replace, 1)[0]);
      assigned[bb.key].push(iconsLeft.shift());
    }
    // Fill any open slot with the remaining regular droid that raises total income the most.
    while (remaining.length) {
      if (BAYS.every(b => assigned[b.key].length >= b.slots)) break;
      const approx = [];
      for (let ri = 0; ri < remaining.length; ri++) {
        const e = remaining[ri]; const d = byId.get(e.id); if (!d) continue;
        for (const b of BAYS) {
          if (assigned[b.key].length >= b.slots) continue;
          let sPct = 0;
          for (const a of assigned[b.key]) { const ad = byId.get(a.id); if (ad && ad.iconic) sPct += iconicPct(ad); }
          approx.push({ ri, bay: b, gain: bayValueFor(d, e.variant, b, pm[b.key], hiveEst, spBay) * (1 + sPct) });
        }
      }
      approx.sort((x, y) => y.gain - x.gain);
      const baseLayout = layoutFromAssigned();
      const baseCps = evaluateLayout(baseLayout, s, cm).totalCps;
      let best = null;
      for (const opt of approx.slice(0, 6)) {
        const l = cloneLayout(baseLayout); const fi = l[opt.bay.key].findIndex(x => !x); if (fi < 0) continue;
        l[opt.bay.key][fi] = remaining[opt.ri];
        const gain = evaluateLayout(l, s, cm).totalCps - baseCps;
        if (gain > 0 && (!best || gain > best.gain)) best = { ri: opt.ri, bay: opt.bay, gain };
      }
      if (!best) break;
      const e = remaining.splice(best.ri, 1)[0];
      assigned[best.bay.key].push(e);
    }
    const layout = emptyLayout();
    BAYS.forEach((b, i) => { layout[b.key] = assigned[b.key].concat(emptySlots(b.slots - assigned[b.key].length)); layout.protocols[b.key] = protocols[i] ? { id: protocols[i].id, variant: protocols[i].variant } : null; });
    return { layout, eval: evaluateLayout(layout, s, cm) };
  }

  function benchFor(layout, s, avail) {
    const counts = { ...avail };
    for (const b of BAYS) {
      const p = layout.protocols[b.key]; if (p) counts[copyKey(p.id, p.variant)] = (counts[copyKey(p.id, p.variant)] || 0) - 1;
      for (const e of layout[b.key]) if (e) counts[copyKey(e.id, e.variant)] = (counts[copyKey(e.id, e.variant)] || 0) - 1;
    }
    return Object.entries(counts).filter(([, c]) => c > 0).map(([k, c]) => ({ key: k, ...parseKey(k), count: c, droid: byId.get(parseKey(k).id) })).filter(e => e.droid).sort((a, b) => (b.droid.income?.[b.variant] || 0) - (a.droid.income?.[a.variant] || 0));
  }

  function optimizeLayout(s = state) {
    const avail = availableCounts(s);
    const cm = creditMultiplier(s);
    const candidates = [];
    for (const [k, c] of Object.entries(avail)) {
      if (!(c > 0)) continue;
      const { id, variant } = parseKey(k); const d = byId.get(id);
      if (d && d.cls === 'Protocol') candidates.push({ id, variant, count: c, score: protocolMult({ id, variant }) });
    }
    candidates.sort((a, b) => b.score - a.score || (b.count - a.count));
    const opts = [null, ...candidates.slice(0, 6)];
    let best = null;
    for (const a of opts) for (const b of opts) for (const c of opts) {
      const combos = [a, b, c];
      let ok = true; const used = {};
      for (const p of combos) { if (!p) continue; const k = copyKey(p.id, p.variant); used[k] = (used[k] || 0) + 1; if (used[k] > (avail[k] || 0)) { ok = false; break; } }
      if (!ok) continue;
      const res = buildForProtocols(combos, s, avail, cm);
      if (!best || res.eval.totalCps > best.eval.totalCps + 1e-6) best = res;
    }
    if (!best) { const layout = emptyLayout(); best = { layout, eval: evaluateLayout(layout, s, cm) }; }
    best.bench = benchFor(best.layout, s, avail);
    best.readyFusions = findReadyFusions(s);
    return best;
  }

  function findReadyFusions(s = state) {
    const inv = s.inventory;
    const out = [];
    const order = ['kyberYellow', 'kyberPurple', 'kyberBlue', 'kyberGreen', 'scourge', 'stellar', 'galactic', 'beskar', 'rainbow', 'diamond', 'gold', 'default'];
    for (const d of D.droids) {
      if (!d.fusion || !d.recipe) continue;
      let found = null;
      for (const v of order) {
        if (d.recipe.every(p => (inv[copyKey(p.id, v)] || 0) >= p.count)) { found = v; break; }
      }
      if (found) out.push({ droid: d, variant: found, income: d.income[found] });
    }
    return out.sort((a, b) => b.income - a.income);
  }

  /* ---------- rebirth helpers ---------- */
  function pathFor(s = state) { return D.paths[String(s.profile.path)] || D.paths['1']; }
  function nextRebirth(s = state) { return pathFor(s).find(r => r.from === s.profile.rebirth) || null; }

  function reqStatus(reqId, reqTier, s = state) {
    let ok = null, bestDirect = null;
    for (const [k, c] of Object.entries(s.inventory)) {
      if (!(c > 0)) continue;
      const { id, variant } = parseKey(k); const d = byId.get(id); if (!d) continue;
      if (id === reqId) {
        if (!bestDirect || (TIER_RANK[variant] ?? -1) > (TIER_RANK[bestDirect.variant] ?? -1)) bestDirect = { variant };
        if (variantMeets(variant, reqTier) && !ok) ok = { direct: true, name: d.name, viaVariant: variant };
      }
      if (d.fusion && FUSION_SOURCES.get(id)?.has(reqId) && variantMeets(variant, reqTier) && !ok) {
        ok = { direct: false, name: d.name, viaVariant: variant };
      }
    }
    return ok ? { ok: true, ...ok, best: bestDirect?.variant || null } : { ok: false, best: bestDirect?.variant || null };
  }
  function reqStatusLabel(st, reqTier) {
    if (st.ok) return st.direct ? `Ready · ${VARIANT_LABEL[st.viaVariant] || st.viaVariant}` : `Counts via ${st.name} (${VARIANT_LABEL[st.viaVariant] || st.viaVariant})`;
    if (st.best) return `Have ${VARIANT_LABEL[st.best] || st.best} · need ${VARIANT_LABEL[reqTier] || reqTier}`;
    return 'Not owned';
  }
  function missingForRebirth(rb, s = state) { return rb.requirements.filter(r => !reqStatus(r.id, r.tier, s).ok); }
  function nextMissingDroids(s = state) {
    const out = [], seen = new Set();
    for (const rb of pathFor(s)) {
      if (rb.from < s.profile.rebirth) continue;
      for (const r of rb.requirements) {
        if (seen.has(r.id)) continue;
        if (!reqStatus(r.id, r.tier, s).ok) { seen.add(r.id); out.push({ ...r, rb: rb.to, creditsText: rb.creditsText }); }
      }
    }
    return out;
  }
  function futureNeeds(s = state) {
    const map = new Map();
    for (const rb of pathFor(s)) {
      if (rb.from < s.profile.rebirth) continue;
      for (const r of rb.requirements) {
        const cur = map.get(r.id);
        if (!cur) map.set(r.id, { id: r.id, firstRB: rb.to, maxTier: r.tier, maxRank: TIER_RANK[r.tier] ?? 0 });
        else if ((TIER_RANK[r.tier] ?? 0) > cur.maxRank) { cur.maxTier = r.tier; cur.maxRank = TIER_RANK[r.tier] ?? 0; }
      }
    }
    return [...map.values()].sort((a, b) => (TIER_RANK[b.maxTier] ?? 0) - (TIER_RANK[a.maxTier] ?? 0) || a.firstRB - b.firstRB).map(x => ({ ...x, status: reqStatus(x.id, x.maxTier, s) }));
  }
  function droidUsesInPaths(id) {
    const out = [];
    for (let p = 1; p <= 6; p++) for (const rb of D.paths[String(p)]) for (const r of rb.requirements) if (r.id === id) out.push({ path: p, rb: rb.to, tier: r.tier });
    return out;
  }

  /* ---------- recommendations ---------- */
  function buildRecommendations(ev, opt, s = state) {
    const recs = [];
    const gap = opt.eval.totalCps - ev.totalCps;
    const nextRb = nextRebirth(s);
    const missingNext = nextRb ? missingForRebirth(nextRb, s) : [];
    const comp = companionInfo(s);

    if (gap > Math.max(1, ev.totalCps * 0.005)) {
      recs.push({ tone: 'gold', icon: '⚡', title: `Apply the optimized layout: +${fmtRate(gap)}`, text: 'The optimizer fills every bay with your best matching droids, puts your best protocol droids in the credit slots, and groups iconics where the bay multiplier is highest.', actions: [{ label: 'Apply layout', action: 'apply-optimal', style: 'btn-gold' }] });
    }

    // Companion advice: only Protocol droids with a real credit multiplier perk qualify.
    if (!comp.key) {
      const owned = inventoryEntries(s).filter(e => e.droid.cls === 'Protocol' && !e.droid.iconic && companionCreditPct(e.droid, e.variant) > 0).sort((a, b) => companionCreditPct(b.droid, b.variant) - companionCreditPct(a.droid, a.variant));
      if (owned.length) recs.push({ tone: 'green', icon: '🤝', title: `Equip ${owned[0].droid.name} (${VARIANT_LABEL[owned[0].variant]}) as companion`, text: `Its companion perk gives ${(owned[0].droid.perks?.[owned[0].variant] || 'a credit boost')} while it sits in the companion slot.`, actions: [{ label: 'Equip companion', action: 'equip-companion', key: owned[0].key, style: 'btn-cyan' }] });
    } else if (comp.cls !== 'Protocol' && !comp.iconic) {
      const better = inventoryEntries(s).filter(e => e.droid.cls === 'Protocol' && !e.droid.iconic && e.key !== comp.key && companionCreditPct(e.droid, e.variant) > 0).sort((a, b) => companionCreditPct(b.droid, b.variant) - companionCreditPct(a.droid, a.variant))[0];
      if (better) recs.push({ tone: 'green', icon: '🤝', title: `Switch companion to ${better.droid.name} (${VARIANT_LABEL[better.variant]})`, text: `${better.droid.perks?.[better.variant] || 'A Protocol companion'} is a direct credit multiplier. ${comp.name} only enables “${comp.perk}” on the companion slot.`, actions: [{ label: 'Equip better companion', action: 'equip-companion', key: better.key, style: 'btn-cyan' }] });
    }

    if (nextRb) {
      const title = missingNext.length ? `Next rebirth ${nextRb.from} → ${nextRb.to}: ${missingNext.length} droid${missingNext.length === 1 ? '' : 's'} missing` : `Next rebirth ${nextRb.from} → ${nextRb.to}: droids ready`;
      const text = missingNext.length
        ? missingNext.map(r => `${byId.get(r.id)?.name || r.id} (${VARIANT_LABEL[r.tier] || r.tier})`).join(', ') + `. Credits: ${nextRb.creditsText}.`
        : `You own every droid for this rebirth. Credits needed: ${nextRb.creditsText} · about ${fmtTime(nextRb.credits / Math.max(1, ev.totalCps))} at your current income.`;
      recs.push({ tone: missingNext.length ? 'rose' : 'green', icon: '↻', title, text, actions: [{ label: 'Open rebirth path', action: 'tab', tab: 'rebirth', style: 'btn-ghost' }] });
    }

    // Fusion-ready parts.
    for (const f of (opt.readyFusions || []).slice(0, 2)) {
      const parts = f.droid.recipe.map(p => `${p.count}× ${byId.get(p.id).name}`).join(' + ');
      recs.push({ tone: 'violet', icon: '⚗', title: `Fusion parts ready: ${f.droid.name} (${VARIANT_LABEL[f.variant]})`, text: `${parts} at ${VARIANT_LABEL[f.variant]}. Fuse them in the Fusion Lab (unlocks at rebirth 3). It earns ${fmtRate(f.income)} before slot and bay bonuses.`, actions: [{ label: 'Open fusion lab', action: 'tab', tab: 'fusion', style: 'btn-ghost' }] });
    }

    // Best upgrade for what is already placed.
    const up = bestUpgrade(ev, s);
    if (up && up.gain > 0) recs.push({ tone: 'cyan', icon: '↑', title: `Upgrade ${up.id} to ${VARIANT_LABEL[up.to]} for about +${fmtRate(up.gain)}`, text: `${up.count} placed cop${up.count === 1 ? 'y' : 'ies'} at ${VARIANT_LABEL[up.from]}. This uses your current bay layout; chips and blueprint costs are not included.`, actions: [{ label: 'Add upgraded copy', action: 'open-add', id: up.id, variant: up.to, style: 'btn-ghost' }] });

    // Bench pressure.
    const benchCount = opt.bench.reduce((sum, e) => sum + e.count, 0);
    if (benchCount > 0) recs.push({ tone: 'cyan', icon: '▦', title: `${benchCount} owned droid${benchCount === 1 ? '' : 's'} on the bench`, text: 'They are not needed for this layout. Keep any droid your path still asks for; spare copies can go to the Scourgedex, fusion, or be sold.', actions: [{ label: 'Show bench', action: 'scroll-bench', style: 'btn-ghost' }] });

    // Next Droidex bonus that is closest.
    const dc = dexCounts(s);
    const closest = DEX_BONUSES.filter(b => dc[b.key] < 25).sort((a, b) => (25 - dc[b.key]) - (25 - dc[a.key]))[0];
    if (closest) recs.push({ tone: 'gold', icon: '▤', title: `Droidex: ${25 - dc[closest.key]} more ${closest.label} cards unlock +${closest.pct}% credits`, text: `You have ${dc[closest.key]}/25 different droids in that entry. Collection bonuses are permanent and stay after a Super Rebirth.`, actions: [{ label: 'Open Droidex', action: 'tab', tab: 'droidex', style: 'btn-ghost' }] });

    // Scourge threshold advice.
    if (ev.hiveCount >= 1) {
      let threshold = '';
      if (ev.hiveCount >= 41) threshold = 'You pass the Yellow Kyber break-even of 41 counted Scourge.';
      else if (ev.hiveCount >= 34) threshold = `Next break-even: Yellow Kyber at 41 counted Scourge (${41 - ev.hiveCount} more).`;
      else if (ev.hiveCount >= 30) threshold = `Next break-even: Purple Kyber at 34 counted Scourge (${34 - ev.hiveCount} more).`;
      else if (ev.hiveCount >= 27) threshold = `Next break-even: Purple Kyber at 34 counted Scourge (${34 - ev.hiveCount} more).`;
      else if (ev.hiveCount >= 3) threshold = `Next break-even: Green Kyber at 27 counted Scourge (${27 - ev.hiveCount} more).`;
      else threshold = 'With fewer than 3 Scourge placed, a Stellar copy of the same droid earns more.';
      recs.push({ tone: 'violet', icon: '☠', title: `Hive Mind ×${ev.hiveMult.toFixed(2)} from ${ev.hiveCount} counted Scourge`, text: `${threshold} Counted here: placed Scourge droids, protocol-slot Scourge, +5 for Scourge Prime, and +1 per Scourgedex prestige.`, actions: [{ label: 'Scourgedex', action: 'tab', tab: 'scourgedex', style: 'btn-ghost' }] });
    }
    return recs;
  }

  function bestUpgrade(ev, s = state) {
    const placed = new Map();
    for (const b of BAYS) for (const e of ev.layout[b.key]) if (e) {
      const to = UPGRADE_NEXT[e.variant]; if (!to) continue;
      const k = copyKey(e.id, e.variant); placed.set(k, (placed.get(k) || 0) + 1);
    }
    const out = [];
    for (const [k, count] of placed) {
      const { id, variant } = parseKey(k); const to = UPGRADE_NEXT[variant]; if (!to) continue;
      const l2 = cloneLayout(ev.layout); let swapped = 0;
      for (const b of BAYS) for (let i = 0; i < l2[b.key].length; i++) { const e = l2[b.key][i]; if (e && e.id === id && e.variant === variant) { e.variant = to; swapped++; } }
      if (!swapped) continue;
      const gain = evaluateLayout(l2, s).totalCps - ev.totalCps;
      if (gain > 0) out.push({ id, from: variant, to, count, gain });
    }
    return out.sort((a, b) => b.gain - a.gain)[0] || null;
  }

  function demoState() {
    const s = blankState();
    s.demo = true;
    s.profile = { name: 'Demo pilot', path: 1, rebirth: 24, otherBonusPct: 275, extraCompanionPct: 0, prestige: 1, companion: 'pz::stellar' };
    const inv = {
      'c-3p0::iconic': 1, 'scourge-prime::iconic': 1, 'dj-r3x::iconic': 1, 'd-0::iconic': 1, 'bb-8::iconic': 1, 'cb-23::iconic': 1,
      'r2-d2::iconic': 1, 'chopper::iconic': 1, 'mister-bones::iconic': 1, 'ig-11-marshal::iconic': 1, 'wg-22::iconic': 1,
      'b2emo::iconic': 1, 'b1-mercenary::iconic': 1, 'boss-b9::iconic': 1,
      'kl-nk::kyberYellow': 1, 'tda::stellar': 1, 'pz::stellar': 2, 'sa-5::stellar': 1,
      'riv-3t::scourge': 6, 'riv-3t::kyberYellow': 3, 'riv-3t::stellar': 2,
      'low-mo::scourge': 3, 'low-mo::kyberYellow': 2, 'low-mo::stellar': 2,
      'lug-g::scourge': 2, 'lug-g::stellar': 2,
      'mo-tro::scourge': 4, 'mo-tro::kyberYellow': 3, 'mo-tro::stellar': 2,
      'ax-l::scourge': 4, 'ax-l::kyberYellow': 3, 'ax-l::stellar': 2,
      'x-onk::scourge': 2, 'x-onk::kyberYellow': 2, 'x-onk::stellar': 1,
      'axi-pod::scourge': 2, 'axi-pod::kyberYellow': 2, 'axi-pod::stellar': 2,
      'srv-o::scourge': 2, 'srv-o::stellar': 1, 'skm-mr::scourge': 2, 'skm-mr::stellar': 1,
      'lep::scourge': 2, 'lep::kyberYellow': 1, 'loadlifter::scourge': 2, 'loadlifter::kyberYellow': 1, 'loadlifter::stellar': 2,
      'kx::scourge': 2, 'kx::kyberYellow': 1, 'kx::stellar': 3, 'ig::scourge': 1, 'ig::kyberYellow': 1,
      'ric::scourge': 1, 'ric::stellar': 2, 'ric-1200::scourge': 1, 'ric-1200::stellar': 2, 'b1-heavy::scourge': 1, 'b1-heavy::stellar': 2,
      'bb9::scourge': 1, 'bb9::stellar': 2, 'bb9::gold': 1, 'cyclo-grav::beskar': 1, 'cyclo-grav::scourge': 1,
      'a-lt::stellar': 3, 'bdx-explorer::stellar': 2, 'r7::stellar': 2, 'id10::stellar': 2, 'id10::gold': 2, 'r5::stellar': 2,
      'gonk::stellar': 2, 'ecg::stellar': 2, 'groundmech::stellar': 1, 'groundmech::gold': 1,
      'r2::diamond': 2, 'bb::diamond': 1, 'r9::gold': 2, 'b1-security::gold': 1, 'groundmech::rainbow': 1,
    };
    s.inventory = inv;
    // Droidex showcase: permanent collection bonuses stay through every Super Rebirth.
    nonIconics.forEach((d, i) => {
      if (i < 78) s.droidex[copyKey(d.id, 'default')] = true;
      if (i < 47) s.droidex[copyKey(d.id, 'gold')] = true;
      if (i < 36) s.droidex[copyKey(d.id, 'diamond')] = true;
      if (i < 32) s.droidex[copyKey(d.id, 'rainbow')] = true;
      if (i < 27) s.droidex[copyKey(d.id, 'beskar')] = true;
      if (i < 25) s.droidex[copyKey(d.id, 'galactic')] = true;
      if (i < 12) s.droidex[copyKey(d.id, 'stellar')] = true;
      if (i < 25) s.droidex[copyKey(d.id, 'kyber')] = true;
      if (i < 31) s.droidex[copyKey(d.id, 'scourge')] = true;
    });
    flatIconics.forEach(d => { s.droidex[copyKey(d.id, 'iconic')] = true; });
    for (const [k, c] of Object.entries(inv)) {
      if (!(c > 0)) continue;
      const { id, variant } = parseKey(k); const d = byId.get(id);
      if (d && !d.iconic) s.droidex[k] = true;
    }
    const scg = [];
    for (const [k, c] of Object.entries(inv)) { const { id, variant } = parseKey(k); if (c > 0 && variant === 'scourge' && !scg.includes(id)) scg.push(id); }
    for (const d of nonIconics) { if (scg.length >= 31) break; if (!scg.includes(d.id)) scg.push(d.id); }
    scg.forEach(id => { s.scourgedex[id] = true; });
    s.layout = optimizeLayout(s).layout;
    return s;
  }

  /* ---------- small UI helpers ---------- */
  function actionAttrs(a) {
    return Object.entries(a).filter(([k]) => !['label', 'action', 'style'].includes(k))
      .map(([k, v]) => `data-${k.replace(/[A-Z]/g, m => '-' + m.toLowerCase())}="${esc(v)}"`).join(' ');
  }
  function usageCounts(layout) {
    const used = {};
    const add = e => { if (!e) return; const k = copyKey(e.id, e.variant); used[k] = (used[k] || 0) + 1; };
    for (const b of BAYS) { add(layout.protocols[b.key]); layout[b.key].forEach(add); }
    return used;
  }
  function variantOptions(selected, includeIconic = false, onlyPlaceable = false) {
    const list = onlyPlaceable ? PLACE_VARIANTS : VARIANTS.map(v => v.key);
    return list.map(v => `<option value="${v}" ${v === selected ? 'selected' : ''}>${esc(VARIANT_LABEL[v] || v)}</option>`).join('');
  }
  function toast(msg) {
    const el = $('#toast'); if (!el) return;
    el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }
  function confirmAction(msg) { return window.confirm(msg); }

  /* ---------- base view ---------- */
  function inventoryListHtml() {
    const q = (state.ui.invSearch || '').trim().toLowerCase();
    const used = usageCounts(state.layout);
    const compKey = state.profile.companion;
    let entries = inventoryEntries().filter(e => !q || e.droid.name.toLowerCase().includes(q) || e.variant.toLowerCase().includes(q));
    entries.sort((a, b) => (b.droid.income?.[b.variant] || 0) - (a.droid.income?.[a.variant] || 0) || a.droid.name.localeCompare(b.droid.name));
    if (!entries.length) return `<div class="empty-note">${inventoryEntries().length ? 'No owned droid matches that search.' : 'Your inventory is empty. Use “Add droids” to add the droids you own.'}</div>`;
    return entries.map(e => {
      const d = e.droid; const onBase = used[e.key] || 0; const isComp = compKey === e.key;
      const meta = d.income ? fmtRate(d.income[e.variant]) : `${d.iconicEffect || '15%'} iconic share`;
      return `<div class="inv-item">${face(d, e.variant, 'face-sm')}<div class="inv-info"><div class="inv-name">${esc(d.name)}</div><div class="inv-meta">${d.iconic ? '<span class="vchip v-iconic">Iconic</span>' : vchip(e.variant)}<span class="mono">${meta}</span>${onBase ? `<span class="badge badge-muted">${onBase} in base</span>` : ''}${isComp ? '<span class="badge badge-green">Companion</span>' : ''}</div></div><div class="inv-qty"><button class="icon-btn" type="button" data-action="inv-dec" data-id="${esc(e.id)}" data-variant="${esc(e.variant)}" aria-label="Remove one ${esc(d.name)}">−</button><b>${e.count}</b><button class="icon-btn" type="button" data-action="inv-inc" data-id="${esc(e.id)}" data-variant="${esc(e.variant)}" aria-label="Add one ${esc(d.name)}">+</button></div></div>`;
    }).join('');
  }

  function profilePanel(ev) {
    const comp = companionInfo(state);
    const entries = inventoryEntries().sort((a, b) => a.droid.name.localeCompare(b.droid.name));
    const opts = ['<option value="">None equipped</option>'].concat(entries.map(e => `<option value="${esc(e.key)}" ${state.profile.companion === e.key ? 'selected' : ''}>${esc(e.droid.name)}${e.droid.iconic ? '' : ' · ' + esc(VARIANT_LABEL[e.variant])} (×${e.count})</option>`)).join('');
    const rbOpts = Array.from({ length: 51 }, (_, i) => `<option value="${i}" ${i === state.profile.rebirth ? 'selected' : ''}>${i === 50 ? '50 (path complete)' : i}</option>`).join('');
    const pathOpts = [1, 2, 3, 4, 5, 6].map(p => `<option value="${p}" ${p === state.profile.path ? 'selected' : ''}>Path ${p}</option>`).join('');
    return `<div class="panel-head"><div><span class="eyebrow">Player profile</span><h2>Your run and bonuses</h2></div></div>
      <div class="profile-grid">
        <div class="field span2"><label for="profileName">Player name</label><input id="profileName" class="input" type="text" maxlength="28" placeholder="Your gamertag" value="${esc(state.profile.name)}" data-profile="name"></div>
        <div class="field"><label for="profilePath">Rebirth path</label><select id="profilePath" class="select" data-profile="path">${pathOpts}</select></div>
        <div class="field"><label for="profileRebirth">Rebirths done</label><select id="profileRebirth" class="select" data-profile="rebirth">${rbOpts}</select></div>
        <div class="field"><label for="profileOther">Other credit bonus %</label><input id="profileOther" class="input" type="number" min="0" step="5" value="${Number(state.profile.otherBonusPct) || 0}" data-profile="otherBonusPct"><span class="field-hint">Rebirth, Nova Shop and traits.</span></div>
        <div class="field"><label for="profileExtra">Extra companion / event %</label><input id="profileExtra" class="input" type="number" min="0" step="10" value="${Number(state.profile.extraCompanionPct) || 0}" data-profile="extraCompanionPct"><span class="field-hint">Scrap, event boosts, friends.</span></div>
        <div class="field span2"><label for="profileCompanion">Companion slot (perk enabled)</label><select id="profileCompanion" class="select" data-profile="companion">${opts}</select></div>
        <div class="field"><label for="profilePrestige">Scourgedex prestiges</label><input id="profilePrestige" class="input" type="number" min="0" step="1" value="${Number(state.profile.prestige) || 0}" data-profile="prestige"><span class="field-hint">+1 permanent Hive Mind each.</span></div>
        <div class="field"><span class="field-label">Collection bonus (auto)</span><div class="input mono" style="display:flex;align-items:center;justify-content:space-between">+${fmtPct(ev.credits.collection)} <span class="dim" style="font-family:var(--sans);font-size:10.5px">from Droidex</span></div></div>
      </div>
      <div class="companion-box ${comp.key ? '' : 'none'}">
        <div class="row" style="gap:9px">${comp.droid ? face(comp.droid, comp.variant, 'face-sm') : '<span class="face face-sm" style="display:grid;place-items:center;background:var(--surface2);color:var(--muted)">∅</span>'}<div><div style="font-weight:800;font-size:12.5px">${esc(comp.name)}${comp.droid && !comp.droid.iconic ? ' · ' + esc(VARIANT_LABEL[comp.variant]) : ''}</div><div class="muted" style="font-size:11px">${comp.creditPct ? `+${fmtPct(comp.creditPct)} credit multiplier applied` : comp.key ? 'Perk active on your companion' : 'No perk enabled'}</div></div></div>
        <div class="perk-line">${comp.key ? `<b>Perk enabled:</b> ${esc(comp.perk)}` : esc(comp.perk)}</div>
      </div>
      <div style="margin-top:12px">
        <div class="bonus-line"><span>Collection bonus</span><b>+${fmtPct(ev.credits.collection)}</b></div>
        <div class="bonus-line"><span>Other bonuses</span><b>+${fmtPct(ev.credits.other)}</b></div>
        <div class="bonus-line"><span>Companion &amp; event bonuses</span><b>+${fmtPct(ev.credits.auto + ev.credits.extra)}</b></div>
        <div class="bonus-line total"><span>Total credit multiplier</span><b>${trimNum(ev.multiplier.toFixed(2))}×</b></div>
      </div>`;
  }

  function recsPanel(recs, opt, ev) {
    const benchCount = opt.bench.reduce((s, e) => s + e.count, 0);
    const noInventory = inventoryEntries().length === 0;
    let html = `<div class="panel-head"><div><span class="eyebrow">Recommended moves</span><h2>Best next actions for your base</h2><div class="sub">Built from your inventory, your path, and the current bonus rules.</div></div><div class="right"><span class="badge badge-gold">${recs.length} suggestion${recs.length === 1 ? '' : 's'}</span></div></div>`;
    if (noInventory) {
      html += `<div class="empty-state"><div style="font-size:16px;font-weight:700;color:var(--ink);margin-bottom:5px">Start with the droids you own</div><p>Add your droids to see your real base income, an optimized bay layout, your next rebirth needs and your fusion options. Or load the demo save to explore a late-game setup.</p><div class="row-wrap" style="justify-content:center;margin-top:12px"><button class="btn btn-gold" type="button" data-action="open-add">Add droids</button><button class="btn btn-ghost" type="button" data-action="load-demo">Load demo save</button></div></div>`;
      return html;
    }
    if (!recs.length) html += `<div class="empty-note">Your layout is optimized and no urgent gap was found.</div>`;
    html += `<div class="rec-list">` + recs.map(r => `<div class="rec tone-${r.tone || 'cyan'}"><div class="rec-ico">${r.icon || '◆'}</div><div class="rec-body"><div class="rec-title">${esc(r.title)}</div><div class="rec-text">${esc(r.text)}</div>${(r.actions || []).length ? `<div class="rec-actions">${r.actions.map(a => `<button class="btn btn-sm ${a.style || 'btn-ghost'}" type="button" data-action="${esc(a.action)}" ${actionAttrs(a)}>${esc(a.label)}</button>`).join('')}</div>` : ''}</div></div>`).join('') + `</div>`;
    if (benchCount || opt.readyFusions.length) html += `<div class="row-wrap" style="margin-top:12px"><span class="muted" style="font-size:11.5px">Quick view:</span>${benchCount ? `<span class="badge badge-muted">${benchCount} benched / spare copies</span>` : ''}${opt.readyFusions.length ? `<span class="badge badge-violet">${opt.readyFusions.length} fusion recipe${opt.readyFusions.length === 1 ? '' : 's'} with parts ready</span>` : ''}</div>`;
    return html;
  }

  function slotCell(b, index, e, ev) {
    const bayEv = ev.bays[b.key];
    if (!e) return `<button class="slot is-empty" type="button" data-action="pick-slot" data-bay="${b.key}" data-type="income" data-index="${index}"><span class="slot-plus">+</span><span class="slot-empty-text">Empty ${esc(b.cls)} slot</span></button>`;
    const d = byId.get(e.id); if (!d) return '';
    const match = d.cls === b.cls;
    const getsHive = !d.iconic && (e.variant === 'scourge' || b.key === ev.spBay);
    let shown, share = '';
    if (d.iconic) { shown = '+' + iconicPctLabel(d); share = ' share'; }
    else {
      let raw = d.income[e.variant] || 0; if (match) raw *= 1.1; if (getsHive) raw *= ev.hiveMult;
      shown = fmtNum(raw); share = '/s';
    }
    return `<button class="slot" type="button" data-action="pick-slot" data-bay="${b.key}" data-type="income" data-index="${index}" data-tip="droid" data-id="${esc(d.id)}" data-variant="${esc(e.variant)}">
      ${fusionMark(d)}
      ${face(d, e.variant, 'face-md')}
      <span class="slot-name">${esc(d.name)}</span>
      <span class="slot-income">${shown}${share}</span>
      <span class="slot-tags">${d.iconic ? '<span class="vchip v-iconic">Iconic</span>' : vchip(e.variant)}${match && !d.iconic ? '<span class="slot-tag lead">+10% match</span>' : ''}${getsHive ? '<span class="slot-tag hive">Hive</span>' : ''}${d.cls === 'Protocol' ? '<span class="slot-tag">Protocol</span>' : ''}</span>
    </button>`;
  }

  function bayPanel(b, ev) {
    const bayEv = ev.bays[b.key];
    const p = ev.layout.protocols[b.key];
    const pD = p ? byId.get(p.id) : null;
    let proto;
    if (pD) {
      proto = `<button class="protocol-slot" type="button" data-action="pick-slot" data-bay="${b.key}" data-type="protocol" data-index="0" data-tip="droid" data-id="${esc(pD.id)}" data-variant="${esc(p.variant)}">${face(pD, p.variant, 'face-sm')}<span><span class="p-name">${esc(pD.name)}</span><span class="p-sub" style="display:block">${esc(protocolSlotSub(p))}</span></span><span class="p-mult">${esc(protocolMultLabel(p))}<small>protocol credit slot</small></span></button>`;
    } else {
      proto = `<button class="protocol-slot is-empty" type="button" data-action="pick-slot" data-bay="${b.key}" data-type="protocol" data-index="0"><span class="face face-sm" style="background:var(--surface2);color:var(--muted);display:grid;place-items:center">+</span><span><span class="p-name">Add protocol droid</span><span class="p-sub" style="display:block">Boosts every income slot in this bay</span></span><span class="p-mult">—<small>protocol credit slot</small></span></button>`;
    }
    return `<section class="bay bay-${b.key}">
      <div class="bay-head"><div class="bay-head-icon">${b.icon}</div><div><div class="bay-title">${esc(b.name)} <span class="badge badge-muted">${esc(b.cls)}</span></div><div class="bay-sub">${esc(b.blurb)} · ${bayEv.filled}/${b.slots} slots filled</div></div>
        <div class="bay-stats"><div class="bay-cps"><b>${fmtRate(bayEv.cps * ev.multiplier)}</b><span>${fmtNum(bayEv.base)}/s × ${trimNum(bayEv.protocolMult.toFixed(2))} bay × ${trimNum(ev.multiplier.toFixed(2))} credit</span></div></div></div>
      <div class="protocol-row"><span class="protocol-label">Protocol credit slot</span>${proto}${pD && pD.iconic ? `<span class="bay-hint">${pD.id === 'scourge-prime' ? 'Applies Hive Mind to all non-iconic droids here.' : 'Iconics in this bay get ×3 income.'}</span>` : ''}</div>
      <div class="slot-grid">${Array.from({ length: b.slots }, (_, i) => slotCell(b, i, ev.layout[b.key][i], ev)).join('')}</div>
    </section>`;
  }

  function benchHtml(opt) {
    if (!opt.bench.length) return `<div class="empty-note">Every owned droid is working or equipped. Buy more droids to grow the base.</div>`;
    return opt.bench.slice(0, 80).map(e => {
      const d = e.droid; const why = d.cls === 'Protocol' ? 'Extra protocol copy' : d.iconic ? 'No free slot' : 'Lower value than placed';
      return `<div class="bench-item">${face(d, e.variant, 'face-xs')}<div style="min-width:0;flex:1"><div class="inv-name">${esc(d.name)}</div><div class="inv-meta">${d.iconic ? '<span class="vchip v-iconic">Iconic</span>' : vchip(e.variant)}<span class="mono">${d.income ? fmtRate(d.income[e.variant]) : '15% share'}</span> ×${e.count}</div></div><span class="why">${why}</span><button class="btn btn-xs btn-ghost" type="button" data-action="detail" data-id="${esc(d.id)}">Info</button></div>`;
    }).join('');
  }

  function renderBase() {
    const ev = evaluateLayout(state.layout, state);
    const opt = optimizeLayout(state);
    const recs = buildRecommendations(ev, opt, state);
    const cm = ev.credits;
    const gap = opt.eval.totalCps - ev.totalCps;
    const benchCount = opt.bench.reduce((s, e) => s + e.count, 0);
    const gapBadge = gap > Math.max(1, ev.totalCps * 0.005) ? `<span class="badge badge-gold">Optimized gives +${fmtRate(gap)}</span>` : `<span class="badge badge-green">Layout optimized</span>`;
    $('#tab-base').innerHTML = `
      <div class="kpi-row">
        <div class="kpi"><div class="kpi-glow"></div><div class="kpi-label">Estimated base income</div><div class="kpi-value">${fmtRate(ev.totalCps)}</div><div class="kpi-sub">${fmtRate(ev.totalCps * 60)} per min · ${fmtRate(ev.totalCps * 3600)} per hour<br>Before optional active play, scrap station or event surges.</div></div>
        <div class="kpi kpi-cyan"><div class="kpi-glow"></div><div class="kpi-label">Your credit multiplier</div><div class="kpi-value">${trimNum(ev.multiplier.toFixed(2))}<small>×</small></div><div class="kpi-sub">Collection +${fmtPct(cm.collection)} · other +${fmtPct(cm.other)}<br>Companion &amp; event +${fmtPct(cm.auto + cm.extra)}</div></div>
        <div class="kpi kpi-violet"><div class="kpi-glow"></div><div class="kpi-label">Hive Mind</div><div class="kpi-value">×${ev.hiveMult.toFixed(2)}</div><div class="kpi-sub">${ev.hiveCount} counted · ${ev.placedScourge} placed${ev.spBay ? ' · Scourge Prime +5' : ''}${Number(state.profile.prestige) ? ' · prestige +' + Number(state.profile.prestige) : ''}<br>+${HIVE_PER}% per other counted Scourge.</div></div>
        <div class="kpi kpi-green"><div class="kpi-glow"></div><div class="kpi-label">Base slots filled</div><div class="kpi-value">${ev.filled}<small>/ 31</small></div><div class="kpi-sub">Protocol slots ${ev.protocolUsed}/3 · ${benchCount} on bench<br>${gapBadge}</div></div>
      </div>
      <div class="base-top">
        <section class="panel">${profilePanel(ev)}</section>
        <section class="panel">${recsPanel(recs, opt, ev)}</section>
      </div>
      <section class="panel section-gap" style="margin-top:16px">
        <div class="panel-head"><div><span class="eyebrow">Base map</span><h2>Recommended bay layout</h2><div class="sub">31 income slots across three bays, plus one protocol credit slot per bay. Click any slot to swap droids by hand.</div></div><div class="right"><button class="btn btn-gold btn-sm" type="button" data-action="apply-optimal">Optimize for income</button><button class="btn btn-ghost btn-sm" type="button" data-action="open-add">+ Add droids</button></div></div>
        ${BAYS.map(b => bayPanel(b, ev)).join('')}
      </section>
      <div class="base-bottom">
        <section class="panel" id="inventoryPanel">
          <div class="panel-head"><div><span class="eyebrow">Your collection</span><h2>Owned droids</h2><div class="sub">Add copies you own. The planner keeps one copy aside when it is your companion.</div></div><div class="right"><button class="btn btn-cyan btn-sm" type="button" data-action="open-add">+ Add droids</button><button class="btn btn-ghost btn-sm" type="button" data-action="clear-inventory">Clear</button></div></div>
          <div class="toolbar"><div class="search-box"><input id="invSearch" class="input input-sm" type="text" placeholder="Search owned droids or finish…" value="${esc(state.ui.invSearch || '')}" data-ui="invSearch" autocomplete="off"></div><span class="muted" style="font-size:11.5px">${inventoryEntries().length} droid types owned</span></div>
          <div class="inv-list" id="inventoryList">${inventoryListHtml()}</div>
        </section>
        <section class="panel" id="benchPanel">
          <div class="panel-head"><div><span class="eyebrow">Bench</span><h2>Not in the optimized layout</h2><div class="sub">Keep anything your path still needs. Spare copies can be fused, handed to the Scourgedex, or sold.</div></div></div>
          <div class="bench-list" id="benchList">${benchHtml(opt)}</div>
        </section>
      </div>
      <details class="panel section-gap" style="margin-top:16px"><summary>How the income estimate is calculated</summary><div class="formula-body">
        <p><b style="color:#fff">Per-droid income</b> is the exact table value for the chosen finish, before any bonus. A Worker in Production Bay, Astromech in Shipyard or Battle in Firing Range gets <code>+10%</code>.</p>
        <p style="margin-top:6px"><b style="color:#fff">Bay total</b> = (sum of non-iconic droid incomes after class match and Hive Mind) + (15% of that sum for each iconic in the bay, or 25% for R2-D2), all multiplied by the bay's protocol credit slot. C-3PO and Scourge Prime give <code>×3</code>. SA-5, LOM, PZ, TDA and KL-NK give <code>1 + 4% × rarity power × finish power</code> (KL-NK also ×1.25): finish power runs from 1 at Default to 8 at Kyber; Scourge uses 7.</p>
        <p style="margin-top:6px"><b style="color:#fff">Hive Mind</b> = <code>+${HIVE_PER}% × (counted − 1)</code>. Counted = Scourge droids in income slots + Scourge in protocol slots + 5 if Scourge Prime is in a protocol slot + your Scourgedex prestiges. Every Scourge droid gets it; Scourge Prime applies it to every non-iconic droid in its bay. Iconics never get Hive Mind.</p>
        <p style="margin-top:6px"><b style="color:#fff">Final income</b> = sum of bay totals × (1 + collection bonus + other bonus + companion credit bonus + extra event/scrap bonus). Collection bonus comes from your Droidex checkboxes below.</p>
        <p style="margin-top:6px">This model does not count the four Upgrade Chip Station slots, Astromech mission slots, friends' visits, scrap station hits, traits on individual droids or temporary surges. Those can raise your real in-game income. Iconic shares and protocol stacking are estimates; use the per-droid cards for exact table values.</p>
      </div></details>`;
  }

  /* ---------- rebirth view ---------- */
  function addVariantForTier(tier) { return tier === 'kyber' ? 'kyberYellow' : tier; }

  function reqRowHtml(r, rb, s = state, compact = false) {
    const d = byId.get(r.id); if (!d) return '';
    const st = reqStatus(r.id, r.tier, s);
    const cls = st.ok ? 'ok' : st.best ? 'warn' : 'bad';
    const badgeClass = st.ok ? 'badge-green' : st.best ? 'badge-gold' : 'badge-red';
    const btn = st.ok ? '' : `<button class="btn btn-sm ${st.best ? 'btn-gold' : 'btn-rose'}" type="button" data-action="open-add" data-id="${esc(d.id)}" data-variant="${esc(addVariantForTier(r.tier))}">${st.best ? 'Upgrade' : '+ Add'}</button>`;
    return `<div class="req-row ${cls}">${face(d, r.tier, 'face-sm')}<div class="grow"><div class="req-name">${esc(d.name)} ${vchip(r.tier)} ${d.fusion ? `<span class="badge badge-fusion" data-fusion-tip="${esc(d.id)}">Fusion</span>` : ''}</div><div class="req-sub">${st.ok ? esc(reqStatusLabel(st, r.tier)) : st.best ? `You have ${esc(VARIANT_LABEL[st.best] || st.best)}. ${esc(VARIANT_LABEL[r.tier] || r.tier)} or better is needed.` : 'Not owned yet. Any higher finish or Scourge also counts.'}</div></div><div class="req-status"><span class="badge ${badgeClass}">${st.ok ? 'Ready' : st.best ? 'Needs upgrade' : 'Missing'}</span></div>${btn}</div>`;
  }

  function upReqChip(r, s = state) {
    const d = byId.get(r.id); if (!d) return '';
    const st = reqStatus(r.id, r.tier, s);
    const cls = st.ok ? 'ok' : st.best ? 'warn' : 'bad';
    const hint = st.ok ? (st.direct ? 'Ready' : 'Counts via ' + st.name) : st.best ? `Have ${VARIANT_LABEL[st.best]}` : 'Missing';
    return `<span class="up-req ${cls}" data-tip="droid" data-id="${esc(d.id)}" data-variant="${esc(r.tier)}" title="${esc(hint)}">${face(d, r.tier, 'face-xs')}<span>${esc(d.name)}</span>${vchip(r.tier)}</span>`;
  }

  function renderRebirth() {
    const s = state; const path = pathFor(s); const rb = nextRebirth(s);
    const allDone = path.filter(r => r.from < s.profile.rebirth);
    const upcoming = path.filter(r => r.from >= s.profile.rebirth);
    const ev = evaluateLayout(state.layout, s);
    const nextMissing = rb ? missingForRebirth(rb, s) : [];
    const missingList = nextMissingDroids(s);
    const keep = futureNeeds(s);
    const pathOpts = [1, 2, 3, 4, 5, 6].map(p => `<option value="${p}" ${p === s.profile.path ? 'selected' : ''}>Path ${p}</option>`).join('');
    const rbOpts = Array.from({ length: 51 }, (_, i) => `<option value="${i}" ${i === s.profile.rebirth ? 'selected' : ''}>${i === 50 ? '50 (complete)' : i}</option>`).join('');

    const nextCard = !rb ? `<div class="panel next-card"><span class="eyebrow">Path ${s.profile.path} complete</span><div class="next-title">All 50 rebirths done</div><p class="muted" style="margin-top:8px">You can Super Rebirth to start another path at rebirth 12 or later. Drop your rebirth count in the selector to plan the next run.</p></div>` : `
      <section class="panel next-card">
        <span class="eyebrow">Next on Path ${s.profile.path}</span>
        ${rb.from === s.profile.rebirth ? '' : '<div class="callout gold" style="margin-top:8px">Your saved rebirth count is behind this rebirth. Showing the first rebirth you still need.</div>'}
        <div class="next-title">Rebirth ${rb.from} → ${rb.to}</div>
        <div class="next-cost"><span class="muted">Credits</span><b>${esc(rb.creditsText)}</b><span class="muted">≈ ${fmtTime(rb.credits / Math.max(1, ev.totalCps))} at ${fmtRate(ev.totalCps)}</span></div>
        <div class="next-meta"><span class="badge ${nextMissing.length ? 'badge-red' : 'badge-green'}">${nextMissing.length ? nextMissing.length + ' missing' : 'All droids ready'}</span>${rb.unlocks && rb.unlocks !== '—' ? `<span class="badge badge-cyan">Unlocks: ${esc(rb.unlocks)}</span>` : ''}${rb.super && rb.super !== '—' ? `<span class="badge badge-violet">Super Rebirth: ${esc(rb.super)}</span>` : ''}</div>
        <div class="req-list">${rb.requirements.map(r => reqRowHtml(r, rb, s)).join('')}</div>
        <p class="field-hint" style="margin-top:10px">A higher finish always counts. Scourge counts for any finish, including Kyber. Since v1.38 a fusion droid also counts for the droids it is made from at the same finish or higher. Kyber requirements need an activated Kyber droid.</p>
      </section>`;

    const upcomingAfter = upcoming.filter(r => r.from > s.profile.rebirth).slice(0, 4);
    const upCards = upcomingAfter.map(r => {
      const miss = missingForRebirth(r, s).length;
      return `<div class="up-card"><h4>Rebirth ${r.from} → ${r.to} <span class="badge ${miss ? 'badge-muted' : 'badge-green'}">${miss ? miss + ' missing' : 'Ready'}</span><span class="cost">${esc(r.creditsText)}</span></h4><div class="up-reqs">${r.requirements.map(q => upReqChip(q, s)).join('')}</div><div class="muted" style="font-size:11px;margin-top:8px">${r.unlocks && r.unlocks !== '—' ? 'Unlocks ' + esc(r.unlocks) + ' · ' : ''}${r.super && r.super !== '—' ? 'Super Rebirth pays ' + esc(r.super) : ''}</div></div>`;
    }).join('');

    $('#tab-rebirth').innerHTML = `
      <div class="page-head"><div><span class="eyebrow">Rebirth planner</span><h1>Path ${s.profile.path}: what you need next</h1><p>Pick the path you are on. Requirements are checked against your owned inventory. A higher finish covers a lower one, and fusion droids count for their ingredients.</p></div>
        <div class="right"><div class="field" style="min-width:130px"><span class="field-label">Path</span><select id="rbPath" class="select" data-profile="path">${pathOpts}</select></div><div class="field" style="min-width:150px"><span class="field-label">Rebirths done</span><select id="rbCount" class="select" data-profile="rebirth">${rbOpts}</select></div></div></div>
      <div class="rebirth-top">${nextCard}
        <div class="stack">
          <section class="panel"><div class="panel-head"><div><span class="eyebrow">Look ahead</span><h2>The next four rebirths</h2><div class="sub">Save the droids that repeat. Gold and Diamond requirements often come back at a higher finish.</div></div></div><div class="upcoming-grid">${upCards || '<div class="empty-note">No later rebirths on this path.</div>'}</div></section>
          <section class="panel"><div class="panel-head"><div><span class="eyebrow">Needed next</span><h2>Droids still missing on this path</h2><div class="sub">First unmet requirement for each droid, in the order your path asks for it. Add or upgrade these first.</div></div><div class="right"><span class="badge badge-red">${missingList.length} still needed</span></div></div>
            ${missingList.length ? `<div class="rec-list">${missingList.slice(0, 10).map(m => { const d = byId.get(m.id); const st = reqStatus(m.id, m.tier, s); return `<div class="rec tone-${st.best ? 'gold' : 'rose'}"><div class="rec-ico">${face(d, m.tier, 'face-sm')}</div><div class="rec-body"><div class="rec-title">${esc(d.name)} · ${esc(VARIANT_LABEL[m.tier] || m.tier)} <span class="badge badge-muted">Rebirth ${m.rb}</span></div><div class="rec-text">${st.best ? `You have ${esc(VARIANT_LABEL[st.best] || st.best)}. Upgrade before rebirth ${m.rb}.` : `Not owned. Needed at rebirth ${m.rb} (credits ${esc(m.creditsText)}).`}</div><div class="rec-actions"><button class="btn btn-sm ${st.best ? 'btn-gold' : 'btn-rose'}" type="button" data-action="open-add" data-id="${esc(d.id)}" data-variant="${esc(addVariantForTier(m.tier))}">${st.best ? 'Add upgraded copy' : '+ Add droid'}</button></div></div></div>`; }).join('')}</div>${missingList.length > 10 ? `<p class="field-hint" style="margin-top:9px">Showing the first 10 of ${missingList.length}. The full list is in the table below.</p>` : ''}` : `<div class="empty-note">Nothing missing. You own every droid this path asks for.</div>`}
          </section>
        </div>
      </div>
      <section class="panel section-gap"><div class="panel-head"><div><span class="eyebrow">Keep list</span><h2>Every droid your remaining path needs</h2><div class="sub">At the highest finish each droid needs for the rest of this path. Line these up before a Super Rebirth so the next run goes faster.</div></div><div class="right"><span class="badge badge-green">${keep.filter(k => k.status.ok).length} ready</span><span class="badge badge-red">${keep.filter(k => !k.status.ok).length} missing</span></div></div>
        <div class="keep-grid">${keep.map(k => { const d = byId.get(k.id); const st = k.status; return `<div class="keep-item ${st.ok ? 'ok' : 'bad'}">${face(d, k.maxTier, 'face-sm')}<div class="grow"><div class="nm">${esc(d.name)}</div><div class="sb">${vchip(k.maxTier)}<span class="mono">R${k.firstRB}+</span>${d.fusion ? `<span class="badge badge-fusion" data-fusion-tip="${esc(d.id)}">Fusion</span>` : ''}</div></div><span class="badge ${st.ok ? 'badge-green' : st.best ? 'badge-gold' : 'badge-red'}">${st.ok ? (st.direct ? 'Ready' : 'Via ' + esc(st.name)) : st.best ? 'Upgrade' : 'Missing'}</span></div>`; }).join('')}</div>
      </section>
      <details class="panel section-gap" id="fullPathDetails"><summary>Show all 50 rebirths on Path ${s.profile.path}</summary><div style="padding:0 16px 16px"><div class="table-wrap"><table class="data"><thead><tr><th>Rebirth</th><th class="num">Credits</th><th>Droids needed</th><th>Unlocks</th><th>Super Rebirth</th></tr></thead><tbody>${path.map(r => { const cur = r.from === s.profile.rebirth; const done = r.from < s.profile.rebirth; return `<tr class="${cur ? 'is-current' : ''} ${done ? 'is-done' : ''}"><td><b>${r.from} → ${r.to}</b>${cur ? ' <span class="badge badge-gold">Next</span>' : ''}</td><td class="num">${esc(r.creditsText)}</td><td><div class="row-wrap" style="gap:5px">${r.requirements.map(q => { const d = byId.get(q.id); const st = reqStatus(q.id, q.tier, s); return `<span class="up-req ${st.ok ? 'ok' : st.best ? 'warn' : 'bad'}" data-tip="droid" data-id="${esc(d.id)}" data-variant="${esc(q.tier)}">${face(d, q.tier, 'face-xs')}<span>${esc(d.name)}</span>${vchip(q.tier)}</span>`; }).join('')}</div></td><td class="muted">${esc(r.unlocks || '—')}</td><td class="muted">${esc(r.super || '—')}</td></tr>`; }).join('')}</tbody></table></div></div></details>`;
  }

  /* ---------- droids catalog ---------- */
  const FINISH_SHOWCASE = ['default', 'rainbow', 'stellar', 'kyber', 'scourge'];
  const bestIncome = d => d.income ? Math.max(...PLACE_VARIANTS.map(v => d.income[v] || 0)) : 0;
  function perkRows(d, variants) {
    return variants.filter(v => d.perks && d.perks[v] && d.perks[v] !== '—').map(v => `<div class="perk-row"><span class="vchip v-${esc(v)}">${esc(VARIANT_LABEL[v] || v)}</span><span>${esc(d.perks[v])}</span></div>`).join('');
  }
  function incomeRows(d) {
    if (!d.income) return `<div class="empty-note">Iconic droids have no finish. In an income slot an iconic adds 15% (25% for R2-D2) of the non-iconic income in its bay, then the bay protocol multiplier applies. C-3PO and Scourge Prime go in a protocol slot instead.</div>`;
    return `<div class="income-grid">${PLACE_VARIANTS.map(v => `<div class="inc-row"><span class="vchip v-${esc(v)}">${esc(VARIANT_LABEL[v])}</span><span class="mono">${fmtRate(d.income[v])}</span></div>`).join('')}</div>`;
  }
  function protocolNote(d) {
    if (d.cls !== 'Protocol') return '';
    if (d.iconic) return `<div class="protocol-note"><b>Protocol credit slot:</b> ×3 total bay income.${d.id === 'scourge-prime' ? ' Also +5 Hive Mind and applies Hive Mind to every non-iconic droid in this bay.' : ''}</div>`;
    const ex = ['stellar', 'kyberYellow', 'scourge'].map(v => `<span class="badge badge-violet">${esc(VARIANT_LABEL[v])}: ${esc(protocolMultLabel({ id: d.id, variant: v }))}</span>`).join(' ');
    return `<div class="protocol-note"><b>Protocol credit slot:</b> bay multiplier = 1 + 4% × ${d.protocolPower} power × finish power${d.id === 'kl-nk' ? ' × 1.25 (KL-NK rule)' : ''}. Example results: ${ex}</div>`;
  }
  function recipeRows(d, s = state, compact = false) {
    if (!d.recipe) return '';
    return `<div class="recipe-flow">${d.recipe.map((p, i) => { const ing = byId.get(p.id); if (!ing) return ''; return `${i ? '<span class="recipe-plus">+</span>' : ''}<span class="recipe-part" data-tip="droid" data-id="${esc(ing.id)}" data-variant="default">${face(ing, 'default', 'face-xs')}<span>${p.count}× ${esc(ing.name)}</span></span>`; }).join('')}<span class="recipe-plus">=</span><span class="recipe-part result">${face(d, 'default', 'face-xs')}<span>${esc(d.name)}</span></span></div>${compact ? '' : '<div class="field-hint" style="margin-top:6px">All parts must share the same finish. The fusion result keeps that finish. Fusion droids count as each ingredient for rebirth at the same finish or higher.</div>'}`;
  }
  function usesSummary(d) {
    const uses = droidUsesInPaths(d.id);
    if (!uses.length) return '';
    const paths = [...new Set(uses.map(u => u.path))];
    return `<div class="use-line"><b>Rebirth uses:</b> ${paths.map(p => `Path ${p} ×${uses.filter(u => u.path === p).length}`).join(' · ')}</div>`;
  }
  function sourceLine(d) {
    if (!d.fusion) return '';
    const src = [...(FUSION_SOURCES.get(d.id) || [])].map(id => byId.get(id)?.name).filter(Boolean);
    return `<div class="use-line"><b>Counts as:</b> ${esc(src.join(', ') || 'its ingredients')} for rebirth at the same finish or higher.</div>`;
  }
  function catalogCard(d) {
    const uses = droidUsesInPaths(d.id);
    const keyVariants = FINISH_SHOWCASE.slice();
    if (d.income && d.income.kyberYellow && !keyVariants.includes('kyberYellow')) keyVariants.push('kyberYellow');
    const extraVariants = d.perks ? VARIANTS.map(v => v.key).filter(v => !keyVariants.includes(v) && d.perks[v] && d.perks[v] !== '—' && PLACE_VARIANTS.includes(v)) : [];
    const best = bestIncome(d);
    return `<article class="droid-card r-${esc(d.rarity)}" id="droid-${esc(d.id)}">
      <div class="droid-top"><span data-tip="droid" data-id="${esc(d.id)}" data-variant="${d.iconic ? 'iconic' : 'default'}">${face(d, d.iconic ? 'iconic' : 'default', 'face-xl')}</span>
        <div class="min0"><h3>${esc(d.name)} ${d.fusion ? `<span class="badge badge-fusion" data-fusion-tip="${esc(d.id)}">Fusion</span>` : ''}</h3><div class="droid-sub"><span class="rar r-${esc(d.rarity)}">${esc(d.rarity)}</span><span class="badge badge-muted">${esc(d.cls)}</span>${d.iconic ? '<span class="vchip v-iconic">Iconic</span>' : ''}${d.cls === 'Protocol' && !d.iconic ? `<span class="badge badge-violet">Protocol slot</span>` : ''}</div>
          <div class="droid-quick">${d.income ? `Best table income <b>${fmtRate(best)}</b>` : iconicRoleShort(d)}</div>
          ${uses.length ? `<div class="chip-line">${[...new Set(uses.map(u => u.path))].slice(0, 3).map(p => `<span class="badge badge-gold">Path ${p}</span>`).join('')}${new Set(uses.map(u => u.path)).size > 3 ? `<span class="badge badge-muted">+${new Set(uses.map(u => u.path)).size - 3}</span>` : ''}</div>` : ''}
        </div>
      </div>
      <div class="droid-body">
        ${incomeRows(d)}
        ${protocolNote(d)}
        <div class="perk-block"><div class="mini-head">Perks when companion <span class="dim">(enabled on the companion slot)</span></div>${perkRows(d, keyVariants) || '<div class="empty-note">No parsed perk for these finishes.</div>'}${extraVariants.length ? `<details class="perk-details"><summary>Other finishes (${extraVariants.length})</summary>${perkRows(d, extraVariants)}</details>` : ''}</div>
        ${d.recipe ? `<div class="perk-block"><div class="mini-head">Fusion recipe</div>${recipeRows(d, state, true)}${sourceLine(d)}</div>` : ''}
        ${d.iconic ? `<div class="perk-block"><div class="mini-head">How the iconic counts</div><div class="use-line">${esc(iconicRoleText(d))}</div><div class="use-line"><b>Companion perk:</b> ${esc(iconicCompanionPerk(d))}</div></div>` : ''}
        ${usesSummary(d)}
      </div>
      <div class="droid-actions"><button class="btn btn-cyan btn-sm" type="button" data-action="open-add" data-id="${esc(d.id)}" data-variant="${d.iconic ? 'iconic' : 'default'}">+ Add copy</button><button class="btn btn-ghost btn-sm" type="button" data-action="detail" data-id="${esc(d.id)}">Details &amp; all finishes</button></div>
    </article>`;
  }

  function filteredDroids() {
    const ui = state.ui; const q = (ui.catalogSearch || '').trim().toLowerCase();
    const list = D.droids.filter(d => {
      if (ui.catalogRarity !== 'all' && d.rarity !== ui.catalogRarity) return false;
      if (ui.catalogClass !== 'all' && d.cls !== ui.catalogClass) return false;
      if (ui.catalogFusion === 'fusion' && !d.fusion) return false;
      if (ui.catalogFusion === 'regular' && (d.fusion || d.iconic)) return false;
      if (ui.catalogFusion === 'iconic' && !d.iconic) return false;
      if (ui.catalogFusion === 'protocol' && d.cls !== 'Protocol') return false;
      if (q) { const hay = `${d.name} ${d.cls} ${d.rarity} ${d.iconic ? 'iconic' : ''} ${d.fusion ? 'fusion' : ''}`.toLowerCase(); if (!hay.includes(q)) return false; }
      return true;
    });
    const rank = d => RARITY_ORDER.indexOf(d.rarity);
    if (ui.catalogSort === 'income') list.sort((a, b) => bestIncome(b) - bestIncome(a) || rank(b) - rank(a));
    else if (ui.catalogSort === 'name') list.sort((a, b) => a.name.localeCompare(b.name));
    else if (ui.catalogSort === 'rarity') list.sort((a, b) => rank(b) - rank(a) || bestIncome(b) - bestIncome(a));
    else if (ui.catalogSort === 'fusion') list.sort((a, b) => (b.fusion ? 1 : 0) - (a.fusion ? 1 : 0) || bestIncome(b) - bestIncome(a));
    else list.sort((a, b) => (D.droids.indexOf(a)) - (D.droids.indexOf(b)));
    return list;
  }
  function catalogGridHtml() {
    const list = filteredDroids();
    if (!list.length) return `<div class="empty-note">No droid matches these filters. Clear the search or set the filters back to “All”.</div>`;
    return list.map(d => catalogCard(d)).join('');
  }

  function renderCatalog() {
    const ui = state.ui; const rarities = RARITY_ORDER.filter(r => D.droids.some(d => d.rarity === r));
    const classes = [...new Set(D.droids.map(d => d.cls))];
    $('#tab-droids').innerHTML = `
      <div class="page-head"><div><span class="eyebrow">Droid catalog</span><h1>All ${D.droids.length} droids</h1><p>Every droid with its face, exact income by finish, the perks it switches on as your companion, and the fusion recipe it belongs to. Hover a “Fusion” badge to see the recipe type at a glance.</p></div><div class="right"><span class="badge badge-gold">${nonIconics.length} income droids</span><span class="badge badge-violet">${flatIconics.length} iconics</span><span class="badge badge-cyan">${D.droids.filter(d => d.fusion).length} fusions</span></div></div>
      <section class="panel"><div class="toolbar">
        <div class="search-box" style="flex:1;min-width:200px"><input id="catalogSearch" class="input input-sm" type="text" placeholder="Search droid name, class or rarity…" value="${esc(ui.catalogSearch || '')}" data-ui="catalogSearch" autocomplete="off"></div>
        <select class="select select-sm" data-ui="catalogFusion" aria-label="Type filter"><option value="all" ${ui.catalogFusion === 'all' ? 'selected' : ''}>All types</option><option value="fusion" ${ui.catalogFusion === 'fusion' ? 'selected' : ''}>Fusion only</option><option value="regular" ${ui.catalogFusion === 'regular' ? 'selected' : ''}>Regular income</option><option value="iconic" ${ui.catalogFusion === 'iconic' ? 'selected' : ''}>Iconics</option><option value="protocol" ${ui.catalogFusion === 'protocol' ? 'selected' : ''}>Protocol class</option></select>
        <select class="select select-sm" data-ui="catalogRarity" aria-label="Rarity filter"><option value="all" ${ui.catalogRarity === 'all' ? 'selected' : ''}>All rarities</option>${rarities.map(r => `<option value="${esc(r)}" ${ui.catalogRarity === r ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select>
        <select class="select select-sm" data-ui="catalogClass" aria-label="Class filter"><option value="all" ${ui.catalogClass === 'all' ? 'selected' : ''}>All classes</option>${classes.map(c => `<option value="${esc(c)}" ${ui.catalogClass === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
        <select class="select select-sm" data-ui="catalogSort" aria-label="Sort order"><option value="dex" ${ui.catalogSort === 'dex' ? 'selected' : ''}>Droidex order</option><option value="income" ${ui.catalogSort === 'income' ? 'selected' : ''}>Income: high to low</option><option value="name" ${ui.catalogSort === 'name' ? 'selected' : ''}>Name A–Z</option><option value="rarity" ${ui.catalogSort === 'rarity' ? 'selected' : ''}>Rarity: high to low</option><option value="fusion" ${ui.catalogSort === 'fusion' ? 'selected' : ''}>Fusion first</option></select>
      </div><div class="result-line"><span id="catalogCount">${filteredDroids().length} of ${D.droids.length} droids shown</span><span class="muted">Hover any face or name for a quick card. Income values are base table values before slot and bay bonuses.</span></div><div class="card-grid" id="catalogGrid">${catalogGridHtml()}</div></section>`;
  }

  /* ---------- fusion view ---------- */
  function fusionCard(d) {
    const inv = state.inventory;
    const ready = PLACE_VARIANTS.filter(v => d.recipe.every(p => (inv[copyKey(p.id, v)] || 0) >= p.count));
    const hide = d.recipe.filter(p => !viewDroidFilterOk(p.id, state.ui.fusionRarity));
    return `<article class="fusion-card r-${esc(d.rarity)}">
      <div class="fusion-head"><span data-tip="droid" data-id="${esc(d.id)}" data-variant="default">${face(d, 'default', 'face-xl')}</span><div><h3>${esc(d.name)} <span class="badge badge-fusion" data-fusion-tip="${esc(d.id)}">Fusion</span></h3><div class="droid-sub"><span class="rar r-${esc(d.rarity)}">${esc(d.rarity)}</span><span class="badge badge-muted">${esc(d.cls)}</span>${d.cls === 'Protocol' ? '<span class="badge badge-violet">Protocol</span>' : ''}</div><div class="fusion-inc">Default <b>${fmtRate(d.income.default)}</b> · Stellar <b>${fmtRate(d.income.stellar)}</b> · Scourge <b>${fmtRate(d.income.scourge)}</b> · Kyber Yellow <b>${fmtRate(d.income.kyberYellow)}</b></div></div></div>
      <div class="fusion-body"><div class="mini-head">Recipe <span class="dim">(same finish for every part)</span></div>${recipeRows(d, state, true)}
        <div class="fusion-ready">${ready.length ? `<b>Parts ready at:</b> ${ready.map(v => vchip(v)).join(' ')} <button class="btn btn-xs btn-gold" type="button" data-action="fuse-ready" data-id="${esc(d.id)}" data-variant="${esc(ready[0])}">Fuse at ${esc(VARIANT_LABEL[ready[0]])}</button>` : `<span class="muted">No finish has all parts yet.</span>`}</div>
        ${hide.length && state.ui.fusionRarity !== 'all' ? `<div class="field-hint" style="margin-top:6px">Some parts are hidden by the rarity filter; they still count for the recipe.</div>` : ''}
        <div class="field-hint" style="margin-top:6px">${esc(d.notes && /fusion lab|unlock/i.test(d.notes) ? d.notes : 'Fuse in the Fusion Lab. Fusion droids count for each ingredient droid in rebirth requirements at the same finish or higher.')}</div>
      </div>
      <div class="fusion-actions"><button class="btn btn-ghost btn-sm" type="button" data-action="open-add" data-id="${esc(d.id)}" data-variant="default">+ Add finished droid</button><button class="btn btn-ghost btn-sm" type="button" data-action="detail" data-id="${esc(d.id)}">Full details</button></div>
    </article>`;
  }

  function renderFusion() {
    const fusions = D.droids.filter(d => d.fusion && d.recipe);
    const ready = findReadyFusions(state);
    const rar = state.ui.fusionRarity;
    const list = fusions.filter(d => {
      if (rar !== 'all' && d.rarity !== rar && !d.recipe.some(p => byId.get(p.id)?.rarity === rar)) return false;
      return true;
    });
    const readyHtml = ready.length ? `<div class="rec-list">${ready.slice(0, 12).map(f => { const d = f.droid; return `<div class="rec tone-violet"><div class="rec-ico">${face(d, f.variant, 'face-sm')}</div><div class="rec-body"><div class="rec-title">${esc(d.name)} at ${esc(VARIANT_LABEL[f.variant])} <span class="badge badge-fusion" data-fusion-tip="${esc(d.id)}">Fusion</span></div><div class="rec-text">Parts: ${d.recipe.map(p => `${p.count}× ${esc(byId.get(p.id).name)}`).join(' + ')}. Result income ${fmtRate(f.income)} before slot and bay bonuses.</div><div class="rec-actions"><button class="btn btn-sm btn-gold" type="button" data-action="fuse-ready" data-id="${esc(d.id)}" data-variant="${esc(f.variant)}">Fuse ${esc(VARIANT_LABEL[f.variant])} parts → add ${esc(d.name)}</button></div></div></div>`; }).join('')}</div>` : `<div class="empty-note">No fusion recipe has all parts at the same finish yet. Add ingredient copies at matching finishes, or use the cards below to see what each fusion needs.</div>`;
    $('#tab-fusion').innerHTML = `
      <div class="page-head"><div><span class="eyebrow">Fusion lab</span><h1>Fusion types and recipes</h1><p>${fusions.length} fusion droids. Hover a “Fusion” badge to identify the recipe type. The Fusion Lab unlocks at rebirth 3; every ingredient must share one finish.</p></div><div class="right"><span class="badge badge-violet">${ready.length} read${ready.length === 1 ? 'y' : 'y'} to fuse</span></div></div>
      <section class="panel"><div class="panel-head"><div><span class="eyebrow">Parts ready in your inventory</span><h2>You can fuse these now</h2><div class="sub">“Fuse” uses the ingredient copies from your inventory and adds one finished droid in return.</div></div></div>${readyHtml}</section>
      <section class="panel section-gap"><div class="panel-head"><div><span class="eyebrow">Recipe book</span><h2>All fusion droids</h2></div><div class="right"><select class="select select-sm" data-ui="fusionRarity" aria-label="Filter by rarity"><option value="all" ${rar === 'all' ? 'selected' : ''}>All rarities</option>${RARITY_ORDER.filter(r => fusions.some(d => d.rarity === r || d.recipe.some(p => byId.get(p.id)?.rarity === r))).map(r => `<option value="${esc(r)}" ${rar === r ? 'selected' : ''}>${esc(r)} or uses ${esc(r)}</option>`).join('')}</select></div></div><div class="fusion-grid">${list.map(d => fusionCard(d)).join('') || '<div class="empty-note">No fusion matches that filter.</div>'}</div></section>
      <section class="panel section-gap"><div class="panel-head"><div><span class="eyebrow">Fusion rules</span><h2>What carries over</h2></div></div><div class="formula-body"><p><b style="color:#fff">Finish:</b> all ingredients must have the same finish. The fusion droid gets that same finish, so a Scourge recipe needs every part as Scourge.</p><p style="margin-top:6px"><b style="color:#fff">Rebirth:</b> since v1.38 a fusion droid counts for its ingredient droids at the same finish or higher, for any path.</p><p style="margin-top:6px"><b style="color:#fff">Collections:</b> a fusion droid is its own Droidex card and its own Scourgedex entry. It does not mark its ingredients. It does add a new “different droid” to the 25-droid bonus when finished.</p><p style="margin-top:6px"><b style="color:#fff">Protocol:</b> LOM, KL-NK, PZ and SA-5 are protocol-class fusion droids. They belong in a protocol credit slot, not an income slot.</p></div></section>`;
  }
  function viewDroidFilterOk(id, rar) { if (rar === 'all') return true; const d = byId.get(id); return d && d.rarity === rar; }

  /* ---------- Droidex view ---------- */
  function dexActiveKey() { return state.ui.dexVariant === 'kyber' ? (state.ui.dexKyberColor || 'kyber') : state.ui.dexVariant; }
  function dexCardsCollected(s = state) {
    const dc = dexCounts(s);
    return DEX_BONUSES.reduce((sum, b) => sum + dc[b.key], 0) + flatIconics.filter(d => s.droidex[copyKey(d.id, 'iconic')]).length;
  }
  function dexGridHtml() {
    const variant = state.ui.dexVariant; const keyVariant = dexActiveKey();
    const q = (state.ui.dexSearch || '').trim().toLowerCase();
    let list, total;
    if (variant === 'iconic') { list = flatIconics; total = flatIconics.length; }
    else { list = nonIconics; total = nonIconics.length; }
    const markedAll = list.filter(d => state.droidex[copyKey(d.id, variant === 'iconic' ? 'iconic' : keyVariant)]).length;
    let shown = list.filter(d => !q || d.name.toLowerCase().includes(q));
    if (state.ui.dexOnlyMissing) shown = shown.filter(d => !state.droidex[copyKey(d.id, variant === 'iconic' ? 'iconic' : keyVariant)]);
    const head = `<div class="dex-grid-head"><span>${variant === 'iconic' ? 'Iconic droids' : esc(VARIANT_LABEL[keyVariant] || keyVariant) + ' entries'} · ${shown.length} shown</span><span class="badge ${markedAll === total ? 'badge-green' : 'badge-muted'}">${markedAll}/${total} marked${variant === 'iconic' ? ' iconics' : ''}</span></div>`;
    if (!shown.length) return head + `<div class="empty-note">No droid matches this filter. Turn off “Missing only” or clear the search.</div>`;
    return head + `<div class="dex-grid">${shown.map(d => { const k = copyKey(d.id, variant === 'iconic' ? 'iconic' : keyVariant); const on = !!state.droidex[k]; return `<label class="dex-card ${on ? 'on' : ''}" data-tip="droid" data-id="${esc(d.id)}" data-variant="${esc(variant === 'iconic' ? 'iconic' : keyVariant)}"><input type="checkbox" data-dex-key="${esc(k)}" ${on ? 'checked' : ''}><span class="dex-face">${face(d, variant === 'iconic' ? 'iconic' : keyVariant, 'face-sm')}</span><span class="dex-name">${esc(d.name)}</span>${d.fusion ? '<span class="dex-f" title="Fusion droid">F</span>' : ''}${d.cls === 'Protocol' ? '<span class="dex-p" title="Protocol droid">P</span>' : ''}<span class="dex-check" aria-hidden="true">${on ? '✓' : ''}</span></label>`; }).join('')}</div>`;
  }
  function renderDroidex() {
    const s = state; const dc = dexCounts(s); const sum = collectionPct(s); const collected = dexCardsCollected(s);
    const totalEntries = nonIconics.length * DEX_BONUSES.length + flatIconics.length;
    const variant = state.ui.dexVariant; const keyVariant = dexActiveKey();
    const iconCount = flatIconics.filter(d => s.droidex[copyKey(d.id, 'iconic')]).length;
    const tiles = DEX_BONUSES.map(b => { const n = dc[b.key]; const on = n >= 25; const sel = variant === b.key; return `<button class="dex-bonus ${on ? 'on' : ''} ${sel ? 'sel' : ''}" type="button" data-action="dex-variant" data-variant="${b.key}" aria-pressed="${sel}"><div class="dex-bonus-top"><span class="dex-bonus-name"><span class="vchip v-${esc(b.key)}">${esc(b.label)}</span></span><span class="dex-bonus-pct">+${b.pct}%</span></div><div class="dex-bonus-count">${n}<small> / 25 droids</small></div><div class="dex-progress"><i style="width:${Math.min(100, n / 25 * 100)}%"></i></div><div class="dex-bonus-state">${on ? 'Unlocked · +' + b.pct + '% credits' : (25 - n) + ' more to unlock'}</div></button>`; }).join('');
    const kyberChips = variant === 'kyber' ? `<div class="kyber-chips">${KYBER_CHIPS.map(c => `<button class="kyber-chip ${c.key === keyVariant ? 'on' : ''}" type="button" data-action="dex-variant" data-variant="${c.key}"><span class="vchip v-${c.key}">${c.short}</span>${esc(c.label)}</button>`).join('')}<span class="field-hint">Any Kyber colour counts as the same entry for the +400% bonus. Pick the colour you are marking.</span></div>` : '';
    const iconicTile = `<button class="dex-bonus dex-iconic-tile ${variant === 'iconic' ? 'sel' : ''}" type="button" data-action="dex-variant" data-variant="iconic" aria-pressed="${variant === 'iconic'}"><div class="dex-bonus-top"><span class="dex-bonus-name"><span class="vchip v-iconic">Iconics</span></span><span class="dex-bonus-pct">no bonus</span></div><div class="dex-bonus-count">${iconCount}<small> / ${flatIconics.length} iconics</small></div><div class="dex-progress"><i style="width:${Math.min(100, iconCount / flatIconics.length * 100)}%"></i></div><div class="dex-bonus-state">Count toward the total card tally only</div></button>`;
    $('#tab-droidex').innerHTML = `
      <div class="page-head"><div><span class="eyebrow">Droidex checklist</span><h1>Collection bonuses</h1><p>Mark every Droidex entry you have ever owned. Every 25 different droids in one finish unlocks a permanent credit bonus. Bonuses stay after a Super Rebirth, so this is the best long-term income upgrade.</p></div><div class="right"><span class="badge badge-gold">${collected}/${totalEntries} entries</span><span class="badge badge-green">+${fmtPct(sum)} total bonus</span></div></div>
      <section class="panel"><div class="panel-head"><div><span class="eyebrow">Summary</span><h2>Your collection bonus is +${fmtPct(sum)}</h2><div class="sub">Each row unlocks at 25 different non-iconic droids. It is applied automatically to the income estimate on the Base tab.</div></div></div>
        <div class="dex-summary"><div class="dex-total"><div class="dex-total-label">Total credits bonus</div><div class="dex-total-value">+${fmtPct(sum)}</div><div class="dex-total-sub">maximum +1,490% from all nine rows<br>Kyber row counts any colour</div></div><div class="dex-bonus-row">${tiles}${iconicTile}</div></div>
        <div class="callout" style="margin-top:12px">Iconic droids do not have a finish row. They are listed here so you can mark the 14 iconics in one place. Fusion droids are separate from their ingredients: each finished fusion droid adds one new “different droid” to its finish row.</div>
      </section>
      <section class="panel section-gap"><div class="panel-head"><div><span class="eyebrow">Checklist</span><h2>${variant === 'iconic' ? 'Iconic droids' : esc(VARIANT_LABEL[keyVariant] || keyVariant) + ' checklist'}</h2><div class="sub">${variant === 'kyber' ? 'Kyber countdown after the Scourge or Super Rebirth reset. A colour stays unlocked once you have activated it.' : variant === 'iconic' ? 'The 14 iconic droids in the game. No collection bonus; just for tracking.' : `Mark each droid you have owned at ${esc(VARIANT_LABEL[keyVariant] || keyVariant)}. The +${DEX_BONUSES.find(b => b.key === variant)?.pct || 0}% row unlocks at 25.`}</div></div><div class="right"><button class="btn btn-ghost btn-sm" type="button" data-action="dex-toggle-missing">${state.ui.dexOnlyMissing ? 'Show all' : 'Show missing only'}</button><button class="btn btn-gold btn-sm" type="button" data-action="dex-mark-all" data-variant="${variant === 'iconic' ? 'iconic' : keyVariant}">Mark all ${variant === 'iconic' ? 'iconics' : 'shown finish'}</button><button class="btn btn-ghost btn-sm" type="button" data-action="dex-clear-variant" data-variant="${variant === 'iconic' ? 'iconic' : keyVariant}">Clear this ${variant === 'iconic' ? 'tab' : 'finish'}</button></div></div>
        ${kyberChips}
        <div class="toolbar" style="margin-top:10px"><div class="search-box" style="flex:1;min-width:200px"><input class="input input-sm" type="text" placeholder="Search droids…" value="${esc(state.ui.dexSearch || '')}" data-ui="dexSearch" autocomplete="off"></div><span class="muted" style="font-size:11.5px">Hover a card to preview its income. Click to toggle the check mark.</span></div>
        <div id="dexGridWrap">${dexGridHtml()}</div>
      </section>`;
  }

  /* ---------- Scourgedex view ---------- */
  const SCG_REWARDS = [
    { at: 25, label: '200 Nova', icon: '◆' },
    { at: 45, label: 'Scourge base paint', icon: '▣' },
    { at: 70, label: '500 Nova', icon: '◆' },
    { at: 90, label: 'Scourge Prime base paint', icon: '★' },
  ];
  function nextScourgeWindow() {
    const now = new Date();
    const target = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 5, 0, 0, 0));
    const add = (5 - target.getUTCDay() + 7) % 7;
    target.setUTCDate(target.getUTCDate() + add);
    if (target.getTime() <= now.getTime()) target.setUTCDate(target.getUTCDate() + 7);
    const end = new Date(target.getTime() + 24 * 3600 * 1000);
    const fmt = d => d.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });
    return { start: fmt(target), end: fmt(end) };
  }
  function scgPageHtml(pageIndex, list) {
    return `<div class="scg-page"><div class="scg-page-head"><span class="badge badge-violet">Page ${pageIndex + 1}</span><span class="muted">${list.filter(d => state.scourgedex[d.id]).length}/${list.length} marked</span></div><div class="scg-page-grid">${list.map(d => { const on = !!state.scourgedex[d.id]; return `<label class="scg-card ${on ? 'on' : ''}" data-tip="droid" data-id="${esc(d.id)}" data-variant="scourge"><input type="checkbox" data-scg-id="${esc(d.id)}" ${on ? 'checked' : ''}><span class="scg-face">${face(d, 'scourge', 'face-md')}</span><span class="scg-name">${esc(d.name)}</span><span class="scg-tags">${d.fusion ? `<span class="badge badge-fusion" data-fusion-tip="${esc(d.id)}">F</span>` : ''}${d.cls === 'Protocol' ? '<span class="badge badge-violet">P</span>' : ''}</span></label>`; }).join('')}</div></div>`;
  }
  function scgGridHtml() {
    const q = (state.ui.scgSearch || '').trim().toLowerCase();
    if (q) {
      const list = nonIconics.filter(d => d.name.toLowerCase().includes(q));
      if (!list.length) return `<div class="empty-note">No Scourgedex entry matches that search.</div>`;
      return `<div class="scg-page-grid">${list.map(d => { const on = !!state.scourgedex[d.id]; return `<label class="scg-card ${on ? 'on' : ''}" data-tip="droid" data-id="${esc(d.id)}" data-variant="scourge"><input type="checkbox" data-scg-id="${esc(d.id)}" ${on ? 'checked' : ''}><span class="scg-face">${face(d, 'scourge', 'face-md')}</span><span class="scg-name">${esc(d.name)}</span><span class="scg-tags">${d.fusion ? `<span class="badge badge-fusion" data-fusion-tip="${esc(d.id)}">F</span>` : ''}${d.cls === 'Protocol' ? '<span class="badge badge-violet">P</span>' : ''}</span></label>`; }).join('')}</div>`;
    }
    let html = '', page = 0;
    for (let i = 0; i < nonIconics.length; i += 21) { html += scgPageHtml(page, nonIconics.slice(i, i + 21)); page += 1; }
    return html;
  }
  function renderScourgedex() {
    const s = state; const marked = nonIconics.filter(d => s.scourgedex[d.id]).length; const total = nonIconics.length;
    const nextReward = SCG_REWARDS.find(r => marked < r.at);
    const win = nextScourgeWindow();
    const ev = evaluateLayout(state.layout, s);
    const prestige = Math.max(0, parseInt(s.profile.prestige, 10) || 0);
    const nodes = SCG_REWARDS.map(r => { const done = marked >= r.at; return `<div class="reward-node ${done ? 'done' : 'pending'}"><div class="reward-marker">${done ? '✓' : r.icon}</div><div class="reward-at">${r.at} entries</div><div class="reward-label">${esc(r.label)}</div></div>`; }).join('');
    $('#tab-scourgedex').innerHTML = `
      <div class="page-head"><div><span class="eyebrow">Scourgedex &amp; Hive Mind</span><h1>Scourge checklist</h1><p>The Scourgedex tracks the ${total} non-iconic droids you have used in a Scourge run. Milestones give Nova and base paints. A full Scourgedex can prestige for a permanent Hive Mind stack.</p></div><div class="right"><span class="badge badge-violet">${marked}/${total} entries</span><span class="badge badge-gold">${s.profile.prestige ? prestige + ' prestige' + (prestige === 1 ? '' : 's') : 'No prestiges yet'}</span></div></div>
      <section class="panel"><div class="panel-head"><div><span class="eyebrow">Milestones</span><h2>${marked}/${total} Scourgedex entries</h2><div class="sub">${nextReward ? `${nextReward.at - marked} more to reach ${nextReward.at} entries: ${esc(nextReward.label)}.` : 'All four Scourgedex milestones are complete.'}</div></div><div class="right"><button class="btn btn-gold btn-sm" type="button" data-action="scg-mark-all">Mark all ${total}</button><button class="btn btn-ghost btn-sm" type="button" data-action="scg-clear">Clear checklist</button></div></div>
        <div class="reward-track">${nodes}<div class="reward-node prestige ${prestige ? 'done' : ''}"><div class="reward-marker">∞</div><div class="reward-at">101 entries + prestige</div><div class="reward-label">+1 permanent Hive Mind &amp; 500 Nova Crystals per prestige (Fridays only)</div></div></div>
        <div class="callout" style="margin-top:12px">Scourge runs every Friday for 24 hours, starting 05:00 UTC. Next window: <b>${esc(win.start)}</b> to <b>${esc(win.end)}</b> (shown in your local time).</div>
      </section>
      <div class="scg-top section-gap">
        <section class="panel"><div class="panel-head"><div><span class="eyebrow">Hive Mind math</span><h2>When Scourge beats the other finishes</h2><div class="sub">Hive Mind gives +${HIVE_PER}% income per other counted Scourge droid. Same droid, same bay, no class-match difference:</div></div></div>
          <div class="table-wrap" style="margin-top:8px"><table class="data"><thead><tr><th>Finish</th><th class="num">Multiplier vs inactive Kyber</th><th class="num">Scourge beats it at</th></tr></thead><tbody><tr><td><span class="vchip v-stellar">Stellar</span></td><td class="num">—</td><td class="num"><b>3 counted Scourge</b></td></tr><tr><td><span class="vchip v-kyberGreen">Kyber Green</span></td><td class="num">×3.00</td><td class="num"><b>27 counted Scourge</b></td></tr><tr><td><span class="vchip v-kyberBlue">Kyber Blue</span></td><td class="num">×3.25</td><td class="num"><b>30 counted Scourge</b></td></tr><tr><td><span class="vchip v-kyberPurple">Kyber Purple</span></td><td class="num">×3.60</td><td class="num"><b>34 counted Scourge</b></td></tr><tr><td><span class="vchip v-kyberYellow">Kyber Yellow</span></td><td class="num">×4.20</td><td class="num"><b>41 counted Scourge</b></td></tr></tbody></table></div>
          <p class="field-hint" style="margin-top:9px">A base with 31 income slots and Scourge Prime can place 31 Scourge droids + 1 for Scourge Prime + 5 for its passive = 37, plus 1 per prestige. That is why Scourge beats every colour except Yellow without prestiges.</p>
        </section>
        <section class="panel"><div class="panel-head"><div><span class="eyebrow">Live estimate</span><h2>Your current Hive Mind</h2></div></div>
          <div class="scg-kpis"><div class="scg-kpi"><span>Counted Scourge</span><b>${ev.hiveCount}</b><small>placed ${ev.placedScourge}${ev.spBay ? ' + Scourge Prime 5' : ''} + prestige ${prestige}</small></div><div class="scg-kpi"><span>Hive Mind multiplier</span><b>×${ev.hiveMult.toFixed(2)}</b><small>+${HIVE_PER}% per other counted Scourge</small></div><div class="scg-kpi"><span>Checklist progress</span><b>${marked}/${total}</b><small>${total - marked} entries remaining</small></div></div>
          <div class="field" style="margin-top:12px;max-width:230px"><label for="scgPrestige">Scourgedex prestiges</label><input id="scgPrestige" class="input" type="number" min="0" step="1" value="${prestige}" data-profile="prestige"><span class="field-hint">Each prestige adds +1 to the Hive Mind count above.</span></div>
        </section>
      </div>
      <section class="panel section-gap"><div class="panel-head"><div><span class="eyebrow">Scourgedex checklist</span><h2>All ${total} entries</h2><div class="sub">Five pages, seven droids per row. “F” marks a fusion droid, “P” marks a protocol droid. Hover any face for details; click to toggle.</div></div><div class="right"><div class="search-box" style="min-width:210px"><input class="input input-sm" type="text" placeholder="Search Scourgedex…" value="${esc(state.ui.scgSearch || '')}" data-ui="scgSearch" autocomplete="off"></div></div></div>
        <div id="scgGridWrap">${scgGridHtml()}</div>
      </section>`;
  }

  /* ---------- players (published bases) ---------- */
  const PUB_KEY = 'droidTycoonPublished.v1';
  const PLAYER_USER_RE = /^[a-z0-9_.-]{3,20}$/;
  const playerCtx = { q: '', results: null, searchSeq: 0, searchError: '', searchTimer: null, viewed: null, viewedUsername: '', viewError: '', loading: false, busy: false };

  function pubStore(v) {
    try { if (v) localStorage.setItem(PUB_KEY, JSON.stringify(v)); else localStorage.removeItem(PUB_KEY); } catch (e) { /* ignore */ }
  }
  function pubLoad() {
    try { const v = JSON.parse(localStorage.getItem(PUB_KEY) || 'null'); return v && v.username && v.key ? v : null; } catch (e) { return null; }
  }
  async function dtApi(query, opts) {
    const res = await fetch('api.php' + query, opts);
    let data = null;
    try { data = await res.json(); } catch (e) { /* not JSON */ }
    if (!res.ok) {
      const err = new Error((data && data.error) || ('Request failed (' + res.status + ')'));
      err.status = res.status; err.code = data && data.code;
      throw err;
    }
    return data;
  }
  function fmtAgo(iso) {
    const t = Date.parse(iso);
    if (!isFinite(t)) return 'unknown time';
    const sec = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (sec < 45) return 'just now';
    if (sec < 3600) return Math.floor(sec / 60) + ' min ago';
    if (sec < 86400) return Math.floor(sec / 3600) + ' h ago';
    if (sec < 86400 * 30) return Math.floor(sec / 86400) + ' d ago';
    return new Date(t).toLocaleDateString();
  }
  function buildPublishState() {
    return { version: 2, profile: state.profile, inventory: state.inventory, droidex: state.droidex, scourgedex: state.scourgedex, layout: state.layout };
  }
  function buildSummary() {
    const ev = evaluateLayout(state.layout, state);
    const own = inventoryEntries();
    return {
      income: Math.round(ev.totalCps * 100) / 100,
      multiplier: Math.round(ev.multiplier * 100) / 100,
      hive: Math.round(ev.hiveMult * 100) / 100,
      filled: ev.filled,
      types: own.length,
      copies: own.reduce((sum, e) => sum + e.count, 0),
      path: state.profile.path,
      rebirth: state.profile.rebirth,
      prestige: state.profile.prestige,
    };
  }
  async function publishMine() {
    if (playerCtx.busy) return;
    const input = $('#pubUser');
    const username = String(input ? input.value : '').trim().toLowerCase();
    if (!PLAYER_USER_RE.test(username)) { toast('Username needs 3-20 letters, digits, dot, dash or underscore.'); if (input) input.focus(); return; }
    if (!inventoryEntries().length) { toast('Add droids first. Your base is empty.'); return; }
    const pub = pubLoad();
    if (pub && pub.username !== username) { toast('This browser already publishes @' + pub.username + '. Remove it first to publish under another username.'); return; }
    const key = pub ? pub.key : '';
    const bodyTxt = JSON.stringify({ username, state: buildPublishState(), summary: buildSummary(), key });
    if (bodyTxt.length > 250000) { toast('Your base data is too large to publish.'); return; }
    playerCtx.busy = true;
    const btn = $('[data-action="player-publish"]');
    if (btn) btn.disabled = true;
    try {
      const res = await dtApi('?action=publish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: bodyTxt });
      pubStore({ username: res.username, key: res.key });
      toast('Published as @' + res.username + '. Players can find you in the Players tab.');
      if (playerCtx.viewedUsername === res.username) await loadPlayer(res.username, true);
      renderPlayers();
    } catch (err) {
      toast(err.message);
    } finally {
      playerCtx.busy = false;
      const b2 = $('[data-action="player-publish"]'); if (b2) b2.disabled = false;
    }
  }
  async function unpublishMine(username) {
    const pub = pubLoad();
    if (!pub || pub.username !== username) { toast('This browser does not hold the key for @' + username + '.'); return; }
    if (!confirmAction('Remove @' + username + ' from the player search? Your local save stays in this browser.')) return;
    if (playerCtx.busy) return;
    playerCtx.busy = true;
    try {
      await dtApi('?action=unpublish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, key: pub.key }) });
      pubStore(null);
      if (playerCtx.viewedUsername === username) { playerCtx.viewed = null; playerCtx.viewedUsername = ''; playerCtx.viewError = ''; }
      toast('Removed @' + username + ' from the player list.');
      renderPlayers();
    } catch (err) {
      toast(err.message);
    } finally { playerCtx.busy = false; }
  }
  async function searchPlayers(q) {
    const query = String(q || '').trim();
    const seq = ++playerCtx.searchSeq;
    playerCtx.searchError = '';
    if (query.length < 2) {
      playerCtx.results = null;
      const r = $('#playerResults'); if (r) r.innerHTML = playerResultsHtml();
      return;
    }
    playerCtx.results = null;
    const r = $('#playerResults'); if (r) r.innerHTML = '<div class="empty-note">Searching…</div>';
    try {
      const data = await dtApi('?action=search&q=' + encodeURIComponent(query));
      if (seq !== playerCtx.searchSeq) return;
      playerCtx.results = Array.isArray(data && data.results) ? data.results : [];
    } catch (err) {
      if (seq !== playerCtx.searchSeq) return;
      playerCtx.results = [];
      playerCtx.searchError = err.message || 'Search failed.';
    }
    const r2 = $('#playerResults'); if (r2) r2.innerHTML = playerResultsHtml();
  }
  async function loadPlayer(username, silent = false) {
    const u = String(username || '').trim().toLowerCase();
    if (!u) return;
    if (!silent) {
      playerCtx.viewed = null; playerCtx.viewedUsername = u; playerCtx.viewError = '';
      const v = $('#playerView'); if (v) v.innerHTML = `<div class="empty-note">Loading @${esc(u)}…</div>`;
    }
    playerCtx.loading = true;
    try {
      const rec = await dtApi('?action=profile&username=' + encodeURIComponent(u));
      if (playerCtx.viewedUsername !== u) return;
      const changed = !playerCtx.viewed || playerCtx.viewed.updated_at !== rec.updated_at;
      playerCtx.viewed = rec; playerCtx.viewError = '';
      if (changed) { const v = $('#playerView'); if (v) v.innerHTML = playerViewHtml(rec); }
    } catch (err) {
      if (playerCtx.viewedUsername !== u) return;
      if (silent && playerCtx.viewed) return;
      playerCtx.viewed = null; playerCtx.viewError = err.message || 'Player not found.';
      const v = $('#playerView'); if (v) v.innerHTML = `<div class="empty-note">@${esc(u)}: ${esc(playerCtx.viewError)}</div>`;
    } finally { playerCtx.loading = false; }
  }
  function playerResultsHtml() {
    const q = String(playerCtx.q || '').trim();
    if (q.length < 2) return '<div class="empty-note">Type at least 2 characters of a username or player name.</div>';
    if (playerCtx.results === null) return '<div class="empty-note">Searching…</div>';
    if (playerCtx.searchError) return `<div class="empty-note">Search failed: ${esc(playerCtx.searchError)}</div>`;
    if (!playerCtx.results.length) return `<div class="empty-note">No published base matches “${esc(q)}”.</div>`;
    return playerCtx.results.map(rec => {
      const sum = rec.summary || {};
      return `<button class="player-row" type="button" data-action="player-open" data-username="${esc(rec.username)}"><div class="grow"><div class="nm">${esc(rec.display_name || rec.username)} <span class="dim">@${esc(rec.username)}</span></div><div class="sb">${sum.income ? fmtRate(Number(sum.income) || 0) + ' · ' : ''}${sum.filled != null ? Number(sum.filled) + '/31 slots · ' : ''}${sum.types != null ? Number(sum.types) + ' droid types · ' : ''}Path ${Number(sum.path) || 1} · rebirth ${Number(sum.rebirth) || 0} · updated ${esc(fmtAgo(rec.updated_at))}</div></div><span class="go">View →</span></button>`;
    }).join('');
  }
  function roSlot(b, index, e, ev) {
    if (!e) return `<div class="slot ro is-empty"><span class="slot-empty-text">Empty ${esc(b.cls)} slot</span></div>`;
    const d = byId.get(e.id); if (!d) return '';
    const match = d.cls === b.cls;
    const getsHive = !d.iconic && (e.variant === 'scourge' || b.key === ev.spBay);
    let shown, share = '';
    if (d.iconic) { shown = '+' + iconicPctLabel(d); share = ' share'; }
    else {
      let raw = d.income[e.variant] || 0; if (match) raw *= 1.1; if (getsHive) raw *= ev.hiveMult;
      shown = fmtNum(raw); share = '/s';
    }
    return `<div class="slot ro" data-tip="droid" data-id="${esc(d.id)}" data-variant="${esc(e.variant)}">
      ${fusionMark(d)}
      ${face(d, e.variant, 'face-md')}
      <span class="slot-name">${esc(d.name)}</span>
      <span class="slot-income">${shown}${share}</span>
      <span class="slot-tags">${d.iconic ? '<span class="vchip v-iconic">Iconic</span>' : vchip(e.variant)}${match && !d.iconic ? '<span class="slot-tag lead">+10% match</span>' : ''}${getsHive ? '<span class="slot-tag hive">Hive</span>' : ''}${d.cls === 'Protocol' ? '<span class="slot-tag">Protocol</span>' : ''}</span>
    </div>`;
  }
  function roBayPanel(b, ev) {
    const bayEv = ev.bays[b.key];
    const p = ev.layout.protocols[b.key];
    const pD = p ? byId.get(p.id) : null;
    let proto;
    if (pD) {
      proto = `<div class="protocol-slot ro" data-tip="droid" data-id="${esc(pD.id)}" data-variant="${esc(p.variant)}">${face(pD, p.variant, 'face-sm')}<span><span class="p-name">${esc(pD.name)}</span><span class="p-sub" style="display:block">${esc(protocolSlotSub(p))}</span></span><span class="p-mult">${esc(protocolMultLabel(p))}<small>protocol credit slot</small></span></div>`;
    } else {
      proto = `<div class="protocol-slot ro is-empty"><span class="face face-sm" style="background:var(--surface2);color:var(--muted);display:grid;place-items:center">∅</span><span><span class="p-name">No protocol droid</span><span class="p-sub" style="display:block">This bay gets no protocol bonus</span></span><span class="p-mult">—<small>protocol credit slot</small></span></div>`;
    }
    return `<section class="bay bay-${b.key}">
      <div class="bay-head"><div class="bay-head-icon">${b.icon}</div><div><div class="bay-title">${esc(b.name)} <span class="badge badge-muted">${esc(b.cls)}</span></div><div class="bay-sub">${esc(b.blurb)} · ${bayEv.filled}/${b.slots} slots filled</div></div>
        <div class="bay-stats"><div class="bay-cps"><b>${fmtRate(bayEv.cps * ev.multiplier)}</b><span>${fmtNum(bayEv.base)}/s × ${trimNum(bayEv.protocolMult.toFixed(2))} bay × ${trimNum(ev.multiplier.toFixed(2))} credit</span></div></div></div>
      <div class="protocol-row"><span class="protocol-label">Protocol credit slot</span>${proto}</div>
      <div class="slot-grid">${Array.from({ length: b.slots }, (_, i) => roSlot(b, i, ev.layout[b.key][i], ev)).join('')}</div>
    </section>`;
  }
  function playerInventoryHtml(s) {
    const entries = inventoryEntries(s).sort((a, b) => (b.droid.income?.[b.variant] || 0) - (a.droid.income?.[a.variant] || 0) || a.droid.name.localeCompare(b.droid.name));
    if (!entries.length) return '<div class="empty-note">This player has not added any droids.</div>';
    const used = usageCounts(s.layout);
    const compKey = s.profile.companion;
    return `<div class="player-inv">${entries.map(e => {
      const d = e.droid; const onBase = used[e.key] || 0;
      const meta = d.income ? fmtRate(d.income[e.variant]) : `${d.iconicEffect || '15%'} iconic share`;
      return `<div class="inv-item">${face(d, e.variant, 'face-sm')}<div class="inv-info"><div class="inv-name">${esc(d.name)}</div><div class="inv-meta">${d.iconic ? '<span class="vchip v-iconic">Iconic</span>' : vchip(e.variant)}<span class="mono">${meta}</span>${onBase ? `<span class="badge badge-muted">${onBase} in base</span>` : ''}${compKey === e.key ? '<span class="badge badge-green">Companion</span>' : ''}</div></div><div class="inv-qty"><b>×${e.count}</b></div></div>`;
    }).join('')}</div>`;
  }
  function playerViewHtml(rec) {
    const s = normalizeState(rec.state);
    if (!s) return `<div class="empty-note">@${esc(rec.username)} has a save this planner cannot read.</div>`;
    if (!s.layout) s.layout = emptyLayout();
    s.layout = normalizeLayout(s.layout, s);
    const ev = evaluateLayout(s.layout, s);
    const cm = ev.credits;
    const comp = companionInfo(s);
    const own = inventoryEntries(s);
    const copies = own.reduce((sum, e) => sum + e.count, 0);
    const benchCount = benchFor(s.layout, s, availableCounts(s)).reduce((sum, e) => sum + e.count, 0);
    const dex = collectionPct(s);
    const scgCount = nonIconics.filter(d => s.scourgedex[d.id]).length;
    const prestige = Math.max(0, parseInt(s.profile.prestige, 10) || 0);
    const displayName = s.profile.name || rec.display_name || rec.username;
    return `<div class="panel-head"><div><span class="eyebrow">Live player base</span><h2>${esc(displayName)} <span class="dim">@${esc(rec.username)}</span></h2><div class="sub">Last updated ${esc(fmtAgo(rec.updated_at))}. This view refreshes by itself while it is open.</div></div><div class="right"><span class="badge badge-green">Live</span></div></div>
      <div class="kpi-row" style="margin-top:12px">
        <div class="kpi"><div class="kpi-glow"></div><div class="kpi-label">Estimated base income</div><div class="kpi-value">${fmtRate(ev.totalCps)}</div><div class="kpi-sub">${fmtRate(ev.totalCps * 60)} per min · before active play and events</div></div>
        <div class="kpi kpi-cyan"><div class="kpi-glow"></div><div class="kpi-label">Credit multiplier</div><div class="kpi-value">${trimNum(ev.multiplier.toFixed(2))}<small>×</small></div><div class="kpi-sub">Collection +${fmtPct(cm.collection)} · other +${fmtPct(cm.other)}<br>Companion &amp; event +${fmtPct(cm.auto + cm.extra)}</div></div>
        <div class="kpi kpi-violet"><div class="kpi-glow"></div><div class="kpi-label">Hive Mind</div><div class="kpi-value">×${ev.hiveMult.toFixed(2)}</div><div class="kpi-sub">${ev.hiveCount} counted · ${ev.placedScourge} placed${ev.spBay ? ' · Scourge Prime +5' : ''}</div></div>
        <div class="kpi kpi-green"><div class="kpi-glow"></div><div class="kpi-label">Base slots filled</div><div class="kpi-value">${ev.filled}<small>/ 31</small></div><div class="kpi-sub">Protocol slots ${ev.protocolUsed}/3 · ${benchCount} on bench<br>${copies} droid copies owned</div></div>
      </div>
      <section class="panel" style="margin-top:16px">
        <div class="panel-head"><div><span class="eyebrow">Base map</span><h2>${esc(displayName)}'s layout</h2><div class="sub">31 income slots across three bays and one protocol credit slot per bay. Read-only view of what this player published.</div></div></div>
        <div class="player-bays">${BAYS.map(b => roBayPanel(b, ev)).join('')}</div>
      </section>
      <div class="base-top" style="margin-top:16px">
        <section class="panel">
          <div class="panel-head"><div><span class="eyebrow">Player setup</span><h2>Path ${Number(s.profile.path) || 1} · rebirth ${Number(s.profile.rebirth) || 0}</h2><div class="sub">${prestige ? prestige + ' Scourgedex prestige' + (prestige === 1 ? '' : 's') : 'No Scourgedex prestiges'} · Droidex bonus +${fmtPct(dex)} · Scourgedex ${scgCount}/${nonIconics.length}</div></div></div>
          <div class="bonus-line"><span>Rebirth path</span><b>Path ${Number(s.profile.path) || 1}, rebirth ${Number(s.profile.rebirth) || 0}</b></div>
          <div class="bonus-line"><span>Other credit bonus</span><b>+${fmtPct(Number(s.profile.otherBonusPct) || 0)}</b></div>
          <div class="bonus-line"><span>Companion &amp; event bonus</span><b>+${fmtPct(cm.auto + cm.extra)}</b></div>
          <div class="bonus-line"><span>Droidex collection bonus</span><b>+${fmtPct(cm.collection)}</b></div>
          <div class="bonus-line total"><span>Total credit multiplier</span><b>${trimNum(ev.multiplier.toFixed(2))}×</b></div>
          <div class="companion-box ${comp.key ? '' : 'none'}" style="margin-top:12px">
            <div class="row" style="gap:9px">${comp.droid ? face(comp.droid, comp.variant, 'face-sm') : '<span class="face face-sm" style="display:grid;place-items:center;background:var(--surface2);color:var(--muted)">∅</span>'}<div><div style="font-weight:800;font-size:12.5px">${esc(comp.name)}${comp.droid && !comp.droid.iconic ? ' · ' + esc(VARIANT_LABEL[comp.variant]) : ''}</div><div class="muted" style="font-size:11px">${comp.creditPct ? `+${fmtPct(comp.creditPct)} credit multiplier applied` : comp.key ? 'Perk active on companion' : 'No perk enabled'}</div></div></div>
            <div class="perk-line">${comp.key ? `<b>Perk enabled:</b> ${esc(comp.perk)}` : esc(comp.perk)}</div>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><div><span class="eyebrow">Droid setup</span><h2>Owned droids</h2><div class="sub">${own.length} droid types, ${copies} copies in total. Droids marked “in base” are in the layout above.</div></div></div>
          ${playerInventoryHtml(s)}
        </section>
      </div>`;
  }
  function renderPlayers() {
    const root = $('#tab-players'); if (!root) return;
    const pub = pubLoad();
    const pubUser = pub ? pub.username : '';
    const prefill = pubUser || String(state.profile.name || '').toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, 20);
    let viewHtml;
    if (playerCtx.viewed) viewHtml = playerViewHtml(playerCtx.viewed);
    else if (playerCtx.viewedUsername && playerCtx.viewError) viewHtml = `<div class="empty-note">@${esc(playerCtx.viewedUsername)}: ${esc(playerCtx.viewError)}</div>`;
    else if (playerCtx.viewedUsername) viewHtml = `<div class="empty-note">Loading @${esc(playerCtx.viewedUsername)}…</div>`;
    else viewHtml = '<div class="empty-note">Search for a username above to see that player\'s base layout and droid setup. Use “Publish my base” to share your own.</div>';
    root.innerHTML = `
      <div class="page-head"><div><span class="eyebrow">Player bases</span><h1>Search players by username</h1><p>Publish your own base, then search any username to see that player's live layout: every bay, the protocol slots, their droid collection and income estimate. The view updates by itself when they publish a change.</p></div><div class="right">${pubUser ? `<span class="badge badge-green">Your base is live: @${esc(pubUser)}</span>` : ''}</div></div>
      <div class="base-top players-top">
        <section class="panel">
          <div class="panel-head"><div><span class="eyebrow">Publish my base</span><h2>${pubUser ? 'Update your public base' : 'Share your base'}</h2><div class="sub">Your username is how other players find you. Only your base layout, droid collection and profile stats are published.</div></div></div>
          <div class="field"><label for="pubUser">Username</label><input id="pubUser" class="input" type="text" maxlength="20" autocomplete="off" spellcheck="false" placeholder="3-20 letters, digits, . _ -" value="${esc(prefill)}"><span class="field-hint">3-20 characters. Letters, digits, dot, dash and underscore only.</span></div>
          <div class="row-wrap" style="margin-top:10px">
            <button class="btn btn-gold btn-sm" type="button" data-action="player-publish">${pubUser ? 'Update @' + esc(pubUser) : 'Publish my base'}</button>
            ${pubUser ? `<button class="btn btn-rose btn-sm" type="button" data-action="player-unpublish" data-username="${esc(pubUser)}">Remove from players</button>` : ''}
          </div>
          ${pubUser ? `<p class="field-hint" style="margin-top:8px">Published from this browser as @${esc(pubUser)}. After you change your droids or layout, press Update.</p>` : ''}
        </section>
        <section class="panel">
          <div class="panel-head"><div><span class="eyebrow">Find a player</span><h2>Username search</h2><div class="sub">Search by username or player name. Click a result to open that player's live base.</div></div></div>
          <div class="search-box"><input id="playerSearchInput" class="input" type="text" placeholder="Type a username…" value="${esc(playerCtx.q || '')}" autocomplete="off" spellcheck="false"></div>
          <div id="playerResults" class="player-results">${playerResultsHtml()}</div>
        </section>
      </div>
      <section class="panel section-gap" id="playerViewPanel" style="margin-top:16px">
        <div id="playerView">${viewHtml}</div>
      </section>`;
    if (playerCtx.viewedUsername && !playerCtx.viewed && !playerCtx.viewError && !playerCtx.loading) loadPlayer(playerCtx.viewedUsername);
  }

  /* ---------- tooltips ---------- */
  function droidTipHtml(d, variant) {
    const v = d.iconic ? 'iconic' : (PLACE_VARIANTS.includes(variant) ? variant : 'default');
    const sub = `${d.rarity} · ${d.cls}${d.iconic ? ' · Iconic' : ''}`;
    let html = `${d.fusion ? `<div class="tip-type">Fusion · ${esc(d.rarity)} ${esc(d.cls)}</div>` : ''}<div class="tip-head">${face(d, v, 'face-sm')}<div><div class="nm">${esc(d.name)}</div><div class="sb">${esc(sub)}</div></div></div>`;
    if (d.income) html += `<div class="tip-line"><b>${fmtRate(d.income[v] || 0)}</b> ${esc(VARIANT_LABEL[v] || v)} table income</div>`;
    else html += `<div class="tip-line">${iconicRoleShort(d)}</div>`;
    if (d.cls === 'Protocol' && !d.iconic) html += `<div class="tip-line">Protocol credit slot: <b>${esc(protocolMultLabel({ id: d.id, variant: v }))}</b> income.</div>`;
    if (d.iconic) html += `<div class="tip-line"><b>Companion perk:</b> ${esc(iconicCompanionPerk(d))}</div>`;
    else { const perk = (d.perks && (d.perks[v] || d.perks.stellar || d.perks.default)) || '—'; html += `<div class="tip-line"><b>Perk when companion:</b> ${esc(perk)}</div>`; }
    if (d.fusion && d.recipe) {
      const src = [...(FUSION_SOURCES.get(d.id) || [])].map(x => byId.get(x)?.name).filter(Boolean);
      html += `<div class="tip-recipe">${d.recipe.map((p, i) => { const ing = byId.get(p.id); if (!ing) return ''; return `${i ? '<span class="fc-op">+</span>' : ''}<span class="tip-part">${face(ing, 'default', 'face-xs')}${p.count}× ${esc(ing.name)}</span>`; }).join('')}</div><div class="tip-note">Fusion droid. Counts as ${esc(src.join(', ') || 'its ingredients')} for rebirth at the same finish or higher.</div>`;
    } else if (!d.iconic && d.cls !== 'Protocol') {
      const bay = BAYS.find(b => b.cls === d.cls);
      html += `<div class="tip-note">${bay ? `Class match: +10% income in ${esc(bay.name)}.` : ''}</div>`;
    }
    return html;
  }
  function fusionTipHtml(d) {
    const src = [...(FUSION_SOURCES.get(d.id) || [])].map(x => byId.get(x)?.name).filter(Boolean);
    return `<div class="tip-type">Fusion recipe</div><div class="tip-head">${face(d, 'default', 'face-sm')}<div><div class="nm">${esc(d.name)}</div><div class="sb">${esc(d.rarity)} · ${esc(d.cls)} · Fusion droid</div></div></div><div class="tip-recipe">${d.recipe.map((p, i) => { const ing = byId.get(p.id); if (!ing) return ''; return `${i ? '<span class="fc-op">+</span>' : ''}<span class="tip-part">${face(ing, 'default', 'face-xs')}${p.count}× ${esc(ing.name)}</span>`; }).join('')}</div><div class="tip-line">Stellar <b>${fmtRate(d.income.stellar)}</b> · Scourge <b>${fmtRate(d.income.scourge)}</b> · Kyber Yellow <b>${fmtRate(d.income.kyberYellow)}</b></div><div class="tip-note">All parts need the same finish. Counts as ${esc(src.join(', ') || 'its ingredients')} for rebirth at the same finish or higher.</div>`;
  }
  let tipAnchor = null, tipTimer = null;
  function hideTip() { const tip = $('#tooltip'); if (tip) { tip.hidden = true; tip.innerHTML = ''; } tipAnchor = null; }
  function showTipFor(el) {
    const tip = $('#tooltip'); if (!tip) return;
    let html = '';
    if (el.dataset.fusionTip) { const d = byId.get(el.dataset.fusionTip); if (!d || !d.recipe) return; html = fusionTipHtml(d); }
    else { const d = byId.get(el.dataset.id); if (!d) return; html = droidTipHtml(d, el.dataset.variant || ''); }
    tip.innerHTML = html; tip.hidden = false;
    tip.style.left = '0px'; tip.style.top = '0px';
    const r = el.getBoundingClientRect(); const tw = tip.offsetWidth, th = tip.offsetHeight;
    let left = Math.min(Math.max(8, r.left + r.width / 2 - tw / 2), window.innerWidth - tw - 8);
    let top = r.top - th - 10;
    if (top < 8) top = r.bottom + 10;
    if (top + th > window.innerHeight - 8) top = Math.max(8, window.innerHeight - th - 8);
    tip.style.left = Math.round(left) + 'px'; tip.style.top = Math.round(top) + 'px';
  }

  /* ---------- modal frame ---------- */
  function openModal(html, ctx) { hideTip(); modalCtx = ctx || {}; $('#modalBody').innerHTML = html; $('#modal').hidden = false; document.body.classList.add('modal-open'); }
  function closeModal(rerender = true) { $('#modal').hidden = true; $('#modalBody').innerHTML = ''; document.body.classList.remove('modal-open'); modalCtx = null; hideTip(); if (rerender) renderActive(); }

  /* ---------- droid detail modal ---------- */
  function factHtml(label, value) { return `<div class="fact"><span>${esc(label)}</span><b>${value}</b></div>`; }
  function openDetail(id) {
    const d = byId.get(id); if (!d) return;
    const uses = droidUsesInPaths(id);
    const variant = d.iconic ? 'iconic' : 'default';
    const perkKeys = VARIANTS.map(v => v.key).filter(v => d.perks && d.perks[v] && d.perks[v] !== '—');
    let facts = '';
    if (d.income) facts = factHtml('Best income', fmtRate(bestIncome(d))) + factHtml('Default', fmtRate(d.income.default)) + factHtml('Stellar', fmtRate(d.income.stellar)) + factHtml('Scourge', fmtRate(d.income.scourge));
    else facts = factHtml('Role', d.cls === 'Protocol' ? 'Protocol slot' : 'Income slot') + factHtml('Bay share', d.cls === 'Protocol' ? '×3' : '+' + iconicPctLabel(d)) + factHtml('Finish tiers', 'None');
    const usesHtml = uses.length ? `<div class="reborn-list">${uses.map(u => `<div class="reborn-row"><span class="badge badge-gold">Path ${u.path}</span><span>Rebirth ${u.rb - 1} → ${u.rb}</span>${vchip(u.tier)}</div>`).join('')}</div>` : `<div class="empty-note">No rebirth on any path asks for ${esc(d.name)} directly. Keep it for income, Droidex and Scourgedex.</div>`;
    const html = `
      <div class="detail-top"><span data-tip="droid" data-id="${esc(d.id)}" data-variant="${variant}">${face(d, variant, 'face-lg')}</span><div class="grow"><div class="detail-name">${esc(d.name)} ${d.fusion ? `<span class="badge badge-fusion" data-fusion-tip="${esc(d.id)}">Fusion</span>` : ''}</div><div class="detail-tags"><span class="rar r-${esc(d.rarity)}">${esc(d.rarity)}</span><span class="badge badge-muted">${esc(d.cls)}</span>${d.iconic ? '<span class="vchip v-iconic">Iconic</span>' : ''}${d.cls === 'Protocol' ? '<span class="badge badge-violet">Protocol credit slot</span>' : ''}</div><div class="detail-facts">${facts}</div></div></div>
      <div class="detail-section"><h4>Income by finish</h4>${incomeRows(d)}${protocolNote(d)}</div>
      <div class="detail-section"><h4>${d.iconic ? 'Iconic effect' : 'Perks when companion (all finishes)'}</h4>${d.iconic ? `<div class="use-line">${esc(iconicRoleText(d))}</div><div class="use-line"><b>Companion perk:</b> ${esc(iconicCompanionPerk(d))}</div>` : (perkRows(d, perkKeys) || '<div class="empty-note">No parsed perk for this droid.</div>')}</div>
      ${d.recipe ? `<div class="detail-section"><h4>Fusion recipe</h4><div class="detail-recipe">${recipeRows(d, state)}</div>${sourceLine(d)}</div>` : ''}
      <div class="detail-section"><h4>Rebirth requirements that use ${esc(d.name)}</h4>${usesHtml}</div>
      <div class="quick-add"><span class="muted" style="font-size:12px">Add this droid to your inventory to plan with it.</span><button class="btn btn-gold btn-sm" type="button" data-action="open-add" data-id="${esc(d.id)}" data-variant="${variant}">+ Add a copy</button><button class="btn btn-ghost btn-sm" type="button" data-action="close-modal">Close</button></div>`;
    openModal(html, { kind: 'detail', id });
  }

  /* ---------- add droids modal ---------- */
  function ownedCountFor(d) {
    if (d.iconic) return state.inventory[copyKey(d.id, 'iconic')] || 0;
    return Object.entries(state.inventory).reduce((sum, [k, c]) => { const p = parseKey(k); return p.id === d.id ? sum + (c > 0 ? c : 0) : sum; }, 0);
  }
  function addEditorHtml() {
    const sel = modalCtx && byId.get(modalCtx.id);
    if (!sel) return `<div class="empty-note" style="margin-top:12px">Pick a droid from the list below to add a copy.</div>`;
    const variant = sel.iconic ? 'iconic' : (PLACE_VARIANTS.includes(modalCtx.variant) ? modalCtx.variant : 'default');
    const key = copyKey(sel.id, variant); const owned = state.inventory[key] || 0;
    const preview = sel.iconic ? (sel.companionPerk || 'Iconic') : ((sel.perks && (sel.perks[variant] || sel.perks.default)) || '—');
    const selectHtml = sel.iconic ? `<span class="vchip v-iconic">Iconic · no finish</span>` : `<select class="select select-sm" id="addVariant" aria-label="Finish">${variantOptions(variant, false, true)}</select>`;
    return `<div class="quick-add" id="addEditor">${face(sel, variant, 'face-lg')}<div class="grow" style="flex:1;min-width:170px"><div class="req-name">${esc(sel.name)} ${sel.fusion ? `<span class="badge badge-fusion" data-fusion-tip="${esc(sel.id)}">Fusion</span>` : ''}</div><div class="inv-meta">${esc(sel.rarity)} · ${esc(sel.cls)}${sel.cls === 'Protocol' ? ' · protocol slot' : ''}</div><div style="margin-top:6px;max-width:200px">${selectHtml}</div><div class="field-hint" style="margin-top:5px">${sel.iconic ? `You own ${owned} iconic cop${owned === 1 ? 'y' : 'ies'}.` : `You own ${owned} cop${owned === 1 ? 'y' : 'ies'} at ${VARIANT_LABEL[variant]}. Perk: ${esc(preview)}`}</div></div><div class="inv-qty"><button class="icon-btn" type="button" data-action="modal-qty" data-delta="-1" aria-label="Less">−</button><b>${modalCtx.qty}</b><button class="icon-btn" type="button" data-action="modal-qty" data-delta="1" aria-label="More">+</button></div><button class="btn btn-gold btn-sm" type="button" data-action="modal-confirm-add">Add ${modalCtx.qty} to inventory</button></div>`;
  }
  function addResultsHtml(q) {
    const query = (q || '').trim().toLowerCase();
    const needSet = new Set(nextMissingDroids().map(m => m.id));
    let list = D.droids.filter(d => !query || `${d.name} ${d.cls} ${d.rarity} ${d.iconic ? 'iconic' : ''} ${d.fusion ? 'fusion' : ''}`.toLowerCase().includes(query));
    if (!query) {
      list = list.slice().sort((a, b) => ((needSet.has(b.id) ? 1 : 0) - (needSet.has(a.id) ? 1 : 0)) || ((ownedCountFor(b) > 0 ? 1 : 0) - (ownedCountFor(a) > 0 ? 1 : 0)) || (D.droids.indexOf(a) - D.droids.indexOf(b)));
    }
    if (!list.length) return `<div class="empty-note">No droid matches that search.</div>`;
    const total = list.length; const shown = list.slice(0, 80);
    return shown.map(d => {
      const variant = d.iconic ? 'iconic' : 'default';
      const owned = ownedCountFor(d);
      const perk = d.iconic ? iconicCompanionPerk(d) : ((d.perks && d.perks.default) || '—');
      const inc = d.income ? `<span class="inc">${fmtRate(d.income[variant])}</span>` : '';
      return `<div class="add-row"><span data-tip="droid" data-id="${esc(d.id)}" data-variant="${variant}">${face(d, variant, 'face-sm')}</span><div class="grow" data-tip="droid" data-id="${esc(d.id)}" data-variant="${variant}"><div class="nm">${esc(d.name)} ${d.fusion ? `<span class="badge badge-fusion">Fusion</span>` : ''}${needSet.has(d.id) ? '<span class="badge badge-gold">Path need</span>' : ''}</div><div class="sb">${esc(d.rarity)} · ${esc(d.cls)}${owned ? ` · owned ×${owned}` : ''}${d.cls === 'Protocol' ? ' · protocol slot' : ''} · ${esc(perk)}</div></div>${inc}<button class="btn btn-xs btn-cyan" type="button" data-action="add-pick" data-id="${esc(d.id)}">Select</button><button class="btn btn-xs btn-gold" type="button" data-action="add-quick" data-id="${esc(d.id)}">${d.iconic ? '+1 Iconic' : '+1 Default'}</button></div>`;
    }).join('') + (total > shown.length ? `<div class="empty-note">Showing the first ${shown.length} of ${total}. Type a name to narrow the list.</div>` : '');
  }
  function addModalHtml() {
    const q = modalCtx.search || '';
    return `<div class="modal-title">Add droids you own</div><div class="modal-sub">Pick a droid, choose the finish, then add a copy. Copies let the planner place droids, check rebirth requirements, and spot fusion parts.</div><div id="addEditorWrap">${addEditorHtml()}</div><div class="add-toolbar"><div class="search-box" style="flex:1"><input class="input input-sm" id="addSearch" type="text" placeholder="Search all ${D.droids.length} droids…" value="${esc(q)}" autocomplete="off"></div></div><div class="pick-section-title">${q ? 'Search results' : 'Needed on your path first, then all droids'}</div><div class="add-results" id="addResults">${addResultsHtml(q)}</div>`;
  }
  function openAdd(id, variant) {
    let sel = id ? byId.get(id) : null;
    if (!sel) { const rb = nextRebirth(); const miss = rb ? missingForRebirth(rb, state).map(r => byId.get(r.id)).filter(Boolean) : []; sel = miss[0] || null; }
    modalCtx = { kind: 'add', id: sel ? sel.id : '', variant: sel ? (sel.iconic ? 'iconic' : (PLACE_VARIANTS.includes(variant) ? variant : 'default')) : '', qty: 1, search: '' };
    openModal(addModalHtml(), modalCtx);
  }
  function addCopy(id, variant, qty) {
    const d = byId.get(id); if (!d) return false;
    const v = d.iconic ? 'iconic' : (PLACE_VARIANTS.includes(variant) ? variant : 'default');
    const key = copyKey(id, v); state.inventory[key] = (state.inventory[key] || 0) + qty; return true;
  }

  /* ---------- slot picker modal ---------- */
  function openPickSlot(bayKey, type, index) {
    const b = BAY_BY_KEY[bayKey]; if (!b) return;
    state.layout = normalizeLayout(state.layout, state);
    const baseEv = evaluateLayout(state.layout, state);
    const avail = availableCounts(state);
    const cm = baseEv.multiplier;
    let list = [], currentHtml = '', emptyText = '';
    if (type === 'protocol') {
      const cur = state.layout.protocols[b.key];
      const used = {}; for (const x of BAYS) { const p = state.layout.protocols[x.key]; if (p) used[copyKey(p.id, p.variant)] = 1; }
      const counts = { ...avail }; for (const k of Object.keys(used)) counts[k] = (counts[k] || 0) - 1;
      if (cur) counts[copyKey(cur.id, cur.variant)] = (counts[copyKey(cur.id, cur.variant)] || 0) + 1;
      for (const [k, c] of Object.entries(counts)) {
        if (!(c > 0)) continue; const { id, variant } = parseKey(k); const d = byId.get(id);
        if (!d || d.cls !== 'Protocol') continue;
        const l2 = cloneLayout(state.layout); l2.protocols[b.key] = { id, variant };
        const ev2 = evaluateLayout(l2, state);
        list.push({ id, variant, d, gain: ev2.totalCps - baseEv.totalCps, sub: `${variant === 'iconic' ? 'Iconic' : VARIANT_LABEL[variant]} · ${protocolSlotSub({ id, variant })}` });
      }
      list.sort((x, y) => y.gain - x.gain);
      if (cur) { const cd = byId.get(cur.id); currentHtml = `<div class="pick-section-title">Current protocol droid</div><div class="pick-row current">${face(cd, cur.variant, 'face-sm')}<div class="grow"><div class="nm">${esc(cd.name)}${cur.variant === 'iconic' ? ' <span class="vchip v-iconic">Iconic</span>' : ' ' + vchip(cur.variant)}</div><div class="sb">${esc(protocolSlotSub(cur))}</div></div><button class="btn btn-xs btn-rose" type="button" data-action="pick-clear">Remove</button></div>`; }
      emptyText = 'You own no free Protocol droid copies. Protocol droids are SA-5, LOM, PZ, TDA, KL-NK, C-3PO and Scourge Prime.';
    } else {
      if (!Array.isArray(state.layout[b.key])) state.layout[b.key] = emptySlots(b.slots);
      const cur = state.layout[b.key][index];
      const used = {}; for (const x of BAYS) for (const e of state.layout[x.key]) if (e) used[copyKey(e.id, e.variant)] = (used[copyKey(e.id, e.variant)] || 0) + 1;
      const counts = { ...avail }; for (const [k, n] of Object.entries(used)) counts[k] = (counts[k] || 0) - n;
      const pm = protocolMult(state.layout.protocols[b.key]);
      for (const [k, c] of Object.entries(counts)) {
        if (!(c > 0)) continue; const { id, variant } = parseKey(k); const d = byId.get(id);
        if (!d || d.cls === 'Protocol') continue;
        const l2 = cloneLayout(state.layout); l2[b.key][index] = { id, variant };
        const ev2 = evaluateLayout(l2, state);
        let sub;
        if (d.iconic) sub = iconicRolePlain(d) + ' · click to place it here';
        else {
          const match = d.cls === b.cls; const getsHive = variant === 'scourge' || b.key === ev2.spBay;
          const effective = bayValueFor(d, variant, b, pm, ev2.hiveMult, ev2.spBay) * ev2.multiplier;
          sub = `${VARIANT_LABEL[variant]} · ${d.cls}${match ? ' · class match +10%' : ''}${getsHive ? ' · Hive Mind' : ''} · ${fmtRate(effective)} effective`;
        }
        list.push({ id, variant, d, gain: ev2.totalCps - baseEv.totalCps, sub });
      }
      list.sort((x, y) => y.gain - x.gain);
      if (cur) { const cd = byId.get(cur.id); currentHtml = `<div class="pick-section-title">Current droid in this slot</div><div class="pick-row current">${face(cd, cur.variant, 'face-sm')}<div class="grow"><div class="nm">${esc(cd.name)}${cd.iconic ? ' <span class="vchip v-iconic">Iconic</span>' : ' ' + vchip(cur.variant)}</div><div class="sb">${cd.iconic ? esc(iconicRolePlain(cd)) : fmtRate(cd.income[cur.variant] || 0) + ' table income'}</div></div><button class="btn btn-xs btn-rose" type="button" data-action="pick-clear">Remove</button></div>`; }
      emptyText = 'You own no unused droids for this slot. Add more droids first.';
    }
    const shown = list.slice(0, 50);
    const rows = shown.map(c => `<button class="pick-row" type="button" data-action="pick-choose" data-id="${esc(c.id)}" data-variant="${esc(c.variant)}">${face(c.d, c.variant, 'face-sm')}<div class="grow"><div class="nm">${esc(c.d.name)}${c.variant === 'iconic' ? ' <span class="vchip v-iconic">Iconic</span>' : ' ' + vchip(c.variant)}${c.d.fusion ? ' <span class="badge badge-fusion">Fusion</span>' : ''}</div><div class="sb">${c.sub}</div></div><span class="gain ${c.gain < -0.5 ? 'neg' : ''}">${c.gain >= 0 ? '+' : ''}${fmtRate(c.gain)}</span></button>`).join('');
    const html = `<div class="modal-title">${esc(b.name)} · ${type === 'protocol' ? 'protocol credit slot' : 'income slot ' + (index + 1)}</div><div class="modal-sub">Pick a droid you own. The gain shows the change to your total credits per second, including bay and credit multipliers.</div>${currentHtml}<div class="pick-section-title">${type === 'protocol' ? 'Protocol droids available' : 'Best changes for this slot'}</div>${rows ? `<div class="pick-list">${rows}</div>${list.length > shown.length ? `<div class="field-hint" style="margin-top:7px">Showing the best ${shown.length} of ${list.length} owned options.</div>` : ''}` : `<div class="empty-note">${emptyText}</div><div class="quick-add"><span class="muted" style="font-size:12px">Add droids to your inventory to fill this slot.</span><button class="btn btn-gold btn-sm" type="button" data-action="open-add">Add droids</button></div>`}`;
    openModal(html, { kind: 'pick', bay: bayKey, type, index });
  }

  /* ---------- fusion action ---------- */
  function handleFuse(id, variant) {
    const d = byId.get(id); if (!d || !d.recipe || !PLACE_VARIANTS.includes(variant)) return;
    if (!d.recipe.every(p => (state.inventory[copyKey(p.id, variant)] || 0) >= p.count)) { toast('Parts are no longer ready at that finish.'); closeModal(false); renderActive(); return; }
    const partsTxt = d.recipe.map(p => `${p.count}× ${byId.get(p.id).name}`).join(' + ');
    const usesComp = d.recipe.some(p => state.profile.companion === copyKey(p.id, variant));
    if (!confirmAction(`Fuse ${d.name} at ${VARIANT_LABEL[variant]}?\n\nThis uses: ${partsTxt}.${usesComp ? '\nYour equipped companion is one of these parts and will be unequipped.' : ''}`)) return;
    for (const p of d.recipe) { const k = copyKey(p.id, variant); state.inventory[k] = (state.inventory[k] || 0) - p.count; if (state.inventory[k] <= 0) delete state.inventory[k]; }
    const rk = copyKey(d.id, variant); state.inventory[rk] = (state.inventory[rk] || 0) + 1;
    commit(`Fused ${d.name} at ${VARIANT_LABEL[variant]}. Added 1 copy to inventory.`);
  }

  /* ---------- tabs + rendering ---------- */
  const TAB_IDS = ['base', 'rebirth', 'droids', 'fusion', 'droidex', 'scourgedex', 'players'];
  function normalizeAll() {
    state.layout = normalizeLayout(state.layout, state);
    if (state.profile.companion && !(state.inventory[state.profile.companion] > 0)) state.profile.companion = '';
  }
  function syncTabs() {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('is-active', b.dataset.tab === activeTab));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('is-active', p.id === 'tab-' + activeTab));
  }
  function renderActive() {
    hideTip();
    normalizeAll();
    syncTabs();
    try {
      if (activeTab === 'base') renderBase();
      else if (activeTab === 'rebirth') renderRebirth();
      else if (activeTab === 'droids') renderCatalog();
      else if (activeTab === 'fusion') renderFusion();
      else if (activeTab === 'droidex') renderDroidex();
      else if (activeTab === 'scourgedex') renderScourgedex();
      else if (activeTab === 'players') renderPlayers();
    } catch (err) {
      console.error(err);
      const panel = document.getElementById('tab-' + activeTab);
      if (panel) panel.innerHTML = `<div class="panel"><h2>This view could not be drawn</h2><p class="muted" style="margin-top:6px">${esc(err && err.message ? err.message : String(err))}</p></div>`;
    }
  }
  function setTab(tab) {
    if (!TAB_IDS.includes(tab)) return;
    activeTab = tab; state.ui.activeTab = tab; save(); syncTabs(); renderActive();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function commit(msg) {
    normalizeAll(); state.ui.activeTab = activeTab; save(); renderActive();
    if (msg) toast(msg);
  }

  /* ---------- events ---------- */
  document.addEventListener('click', e => {
    const modal = $('#modal');
    if (e.target === modal) { closeModal(); return; }
    const el = e.target.closest ? e.target.closest('[data-action]') : null;
    if (!el) return;
    const action = el.dataset.action;
    switch (action) {
      case 'tab': setTab(el.dataset.tab); break;
      case 'close-modal': closeModal(); break;
      case 'load-demo': {
        if (inventoryEntries().length && !confirmAction('Replace your current save with the demo save? Your current inventory, profile and checklists will be overwritten.')) break;
        const keepTab = activeTab;
        state = demoState(); state.ui.activeTab = keepTab; activeTab = keepTab;
        save(); renderActive();
        toast('Demo save loaded: Path 1, rebirth 24, late-game base.');
        break;
      }
      case 'reset-save': {
        if (!confirmAction('Clear your saved data? This removes your profile, inventory, layout and checklists from this browser.')) break;
        state = blankState(); state.layout = emptyLayout(); activeTab = 'base'; state.ui.activeTab = 'base';
        save(); syncTabs(); renderActive();
        toast('Save cleared. Use “Add droids” or load the demo save.');
        window.scrollTo({ top: 0 });
        break;
      }
      case 'apply-optimal': {
        const res = optimizeLayout(state);
        const cps = evaluateLayout(res.layout, state).totalCps;
        state.layout = res.layout;
        commit(`Optimized layout applied: ${fmtRate(cps)} estimated income.`);
        break;
      }
      case 'pick-slot': openPickSlot(el.dataset.bay, el.dataset.type, parseInt(el.dataset.index, 10) || 0); break;
      case 'open-add': openAdd(el.dataset.id || '', el.dataset.variant || ''); break;
      case 'detail': openDetail(el.dataset.id); break;
      case 'equip-companion': {
        const key = el.dataset.key;
        if (!key || !(state.inventory[key] > 0)) break;
        state.profile.companion = key;
        const c = companionInfo(state);
        commit(`Companion equipped: ${c.name}${c.creditPct ? ' (+' + fmtPct(c.creditPct) + ' credits)' : ''}.`);
        break;
      }
      case 'scroll-bench': { const b = $('#benchPanel'); if (b) b.scrollIntoView({ behavior: 'smooth', block: 'start' }); break; }
      case 'inv-inc': case 'inv-dec': {
        const d = byId.get(el.dataset.id); if (!d || !el.dataset.variant) break;
        const key = copyKey(d.id, el.dataset.variant);
        if (action === 'inv-inc') state.inventory[key] = (state.inventory[key] || 0) + 1;
        else { const v = (state.inventory[key] || 0) - 1; if (v > 0) state.inventory[key] = v; else delete state.inventory[key]; }
        commit();
        break;
      }
      case 'clear-inventory': {
        if (!inventoryEntries().length) break;
        if (!confirmAction('Clear every droid from your inventory? Your profile, checklists and fusion results are kept.')) break;
        state.inventory = {}; state.profile.companion = ''; state.layout = emptyLayout();
        commit('Inventory cleared.');
        break;
      }
      case 'dex-variant': {
        const v = el.dataset.variant;
        if (v === 'kyber') { state.ui.dexVariant = 'kyber'; state.ui.dexKyberColor = state.ui.dexKyberColor || 'kyber'; }
        else if (KYBER_KEYS.includes(v)) { state.ui.dexVariant = 'kyber'; state.ui.dexKyberColor = v; }
        else state.ui.dexVariant = v;
        save(); renderActive();
        break;
      }
      case 'dex-toggle-missing': state.ui.dexOnlyMissing = !state.ui.dexOnlyMissing; save(); renderActive(); break;
      case 'dex-mark-all': {
        const keyV = el.dataset.variant;
        if (keyV === 'iconic') { flatIconics.forEach(d => { state.droidex[copyKey(d.id, 'iconic')] = true; }); commit(`All ${flatIconics.length} iconics marked.`); }
        else { const k = PLACE_VARIANTS.includes(keyV) ? keyV : 'default'; nonIconics.forEach(d => { state.droidex[copyKey(d.id, k)] = true; }); commit(`All ${nonIconics.length} ${VARIANT_LABEL[k] || k} entries marked.`); }
        break;
      }
      case 'dex-clear-variant': {
        const keyV = el.dataset.variant; let n = 0;
        const list = keyV === 'iconic' ? flatIconics : nonIconics.filter(d => PLACE_VARIANTS.includes(keyV));
        for (const d of list) { const k = copyKey(d.id, keyV === 'iconic' ? 'iconic' : keyV); if (state.droidex[k]) { delete state.droidex[k]; n += 1; } }
        commit(`Cleared ${n} ${keyV === 'iconic' ? 'iconic' : (VARIANT_LABEL[keyV] || keyV)} entries.`);
        break;
      }
      case 'scg-mark-all': nonIconics.forEach(d => { state.scourgedex[d.id] = true; }); commit(`All ${nonIconics.length} Scourgedex entries marked.`); break;
      case 'scg-clear': {
        if (!Object.keys(state.scourgedex).length) break;
        if (!confirmAction('Clear every Scourgedex check mark?')) break;
        state.scourgedex = {}; commit('Scourgedex checklist cleared.');
        break;
      }
      case 'fuse-ready': handleFuse(el.dataset.id, el.dataset.variant); break;
      case 'add-pick': {
        if (!modalCtx || modalCtx.kind !== 'add') break;
        const d = byId.get(el.dataset.id); if (!d) break;
        hideTip(); modalCtx.id = d.id; modalCtx.variant = d.iconic ? 'iconic' : 'default'; modalCtx.qty = 1;
        $('#modalBody').innerHTML = addModalHtml();
        const s = $('#addSearch'); if (s) s.focus();
        break;
      }
      case 'add-quick': {
        const d = byId.get(el.dataset.id); if (!d) break;
        const v = d.iconic ? 'iconic' : 'default';
        addCopy(d.id, v, 1); save();
        const wrap = $('#addEditorWrap'); if (wrap) wrap.innerHTML = addEditorHtml();
        const res = $('#addResults'); if (res && modalCtx) res.innerHTML = addResultsHtml(modalCtx.search || '');
        toast(`Added 1× ${d.name} (${d.iconic ? 'Iconic' : 'Default'}).`);
        break;
      }
      case 'modal-qty': {
        if (!modalCtx || modalCtx.kind !== 'add') break;
        const delta = parseInt(el.dataset.delta, 10) || 0;
        modalCtx.qty = Math.min(999, Math.max(1, (modalCtx.qty || 1) + delta));
        const w = $('#addEditorWrap'); if (w) w.innerHTML = addEditorHtml();
        break;
      }
      case 'modal-confirm-add': {
        if (!modalCtx || modalCtx.kind !== 'add') break;
        const d = byId.get(modalCtx.id); if (!d) break;
        const v = d.iconic ? 'iconic' : (PLACE_VARIANTS.includes(modalCtx.variant) ? modalCtx.variant : 'default');
        const qty = Math.min(999, Math.max(1, modalCtx.qty || 1));
        addCopy(d.id, v, qty); closeModal(false);
        commit(`Added ${qty}× ${d.name}${d.iconic ? '' : ' (' + VARIANT_LABEL[v] + ')'} to inventory.`);
        break;
      }
      case 'pick-choose': {
        if (!modalCtx || modalCtx.kind !== 'pick') break;
        const b = BAY_BY_KEY[modalCtx.bay]; const d = byId.get(el.dataset.id); const variant = el.dataset.variant;
        if (!b || !d || !variant) break;
        const isProto = modalCtx.type === 'protocol';
        if (isProto) state.layout.protocols[b.key] = { id: d.id, variant };
        else { if (!Array.isArray(state.layout[b.key])) state.layout[b.key] = emptySlots(b.slots); state.layout[b.key][modalCtx.index] = { id: d.id, variant }; }
        closeModal(false);
        commit(`Placed ${d.name} in ${b.name}${isProto ? ' protocol slot' : ''}.`);
        break;
      }
      case 'pick-clear': {
        if (!modalCtx || modalCtx.kind !== 'pick') break;
        const b = BAY_BY_KEY[modalCtx.bay]; if (!b) break;
        const isProto = modalCtx.type === 'protocol';
        if (isProto) state.layout.protocols[b.key] = null; else if (Array.isArray(state.layout[b.key])) state.layout[b.key][modalCtx.index] = null;
        closeModal(false);
        commit(`Cleared the ${isProto ? 'protocol credit slot' : 'income slot'} in ${b.name}.`);
        break;
      }
      case 'player-publish': publishMine(); break;
      case 'player-unpublish': unpublishMine(el.dataset.username); break;
      case 'player-open': loadPlayer(el.dataset.username); break;
      default: break;
    }
  });

  document.addEventListener('change', e => {
    const el = e.target; if (!el || !el.dataset) return;
    if (el.id === 'addVariant') { if (modalCtx && modalCtx.kind === 'add') { modalCtx.variant = el.value; const w = $('#addEditorWrap'); if (w) w.innerHTML = addEditorHtml(); } return; }
    if (el.dataset.dexKey) { if (el.checked) state.droidex[el.dataset.dexKey] = true; else delete state.droidex[el.dataset.dexKey]; commit(); return; }
    if (el.dataset.scgId) { if (el.checked) state.scourgedex[el.dataset.scgId] = true; else delete state.scourgedex[el.dataset.scgId]; commit(); return; }
    const prof = el.dataset.profile;
    if (prof) {
      const p = state.profile;
      if (prof === 'name') { p.name = el.value; save(); }
      else if (prof === 'path') { p.path = Math.min(6, Math.max(1, parseInt(el.value, 10) || 1)); commit(`Switched to Path ${p.path}.`); }
      else if (prof === 'rebirth') { p.rebirth = Math.min(50, Math.max(0, parseInt(el.value, 10) || 0)); commit(`Rebirth count set to ${p.rebirth}.`); }
      else if (prof === 'otherBonusPct') { p.otherBonusPct = Math.max(0, Math.round(Number(el.value) || 0)); commit(); }
      else if (prof === 'extraCompanionPct') { p.extraCompanionPct = Math.max(0, Math.round(Number(el.value) || 0)); commit(); }
      else if (prof === 'prestige') { p.prestige = Math.max(0, Math.floor(Number(el.value) || 0)); commit(`Scourgedex prestiges set to ${p.prestige}.`); }
      else if (prof === 'companion') { const k = el.value; if (!k || state.inventory[k] > 0) p.companion = k; const c = companionInfo(state); commit(k ? `Companion equipped: ${c.name}.` : 'Companion unequipped.'); }
      return;
    }
    if (el.dataset.ui) { state.ui[el.dataset.ui] = el.value; save(); renderActive(); }
  });

  document.addEventListener('input', e => {
    const el = e.target; if (!el || !el.dataset) return;
    if (el.id === 'addSearch') { if (modalCtx && modalCtx.kind === 'add') { modalCtx.search = el.value; const r = $('#addResults'); if (r) r.innerHTML = addResultsHtml(el.value); } return; }
    if (el.id === 'playerSearchInput') {
      playerCtx.q = el.value;
      clearTimeout(playerCtx.searchTimer);
      playerCtx.searchTimer = setTimeout(() => searchPlayers(el.value), 220);
      return;
    }
    if (el.dataset.profile === 'name') { state.profile.name = el.value; save(); return; }
    const field = el.dataset.ui; if (!field) return;
    state.ui[field] = el.value; hideTip();
    if (field === 'catalogSearch') {
      const g = $('#catalogGrid'); if (g) g.innerHTML = catalogGridHtml();
      const c = $('#catalogCount'); if (c) c.textContent = `${filteredDroids().length} of ${D.droids.length} droids shown`;
    } else if (field === 'invSearch') { const g = $('#inventoryList'); if (g) g.innerHTML = inventoryListHtml(); }
    else if (field === 'dexSearch') { const g = $('#dexGridWrap'); if (g) g.innerHTML = dexGridHtml(); }
    else if (field === 'scgSearch') { const g = $('#scgGridWrap'); if (g) g.innerHTML = scgGridHtml(); }
    save();
  });

  document.addEventListener('pointerover', e => {
    if (e.pointerType === 'touch') return;
    const el = e.target && e.target.closest ? e.target.closest('[data-tip="droid"], [data-fusion-tip]') : null;
    if (!el || el === tipAnchor) return;
    clearTimeout(tipTimer); tipAnchor = el; showTipFor(el);
  });
  document.addEventListener('pointerout', e => {
    const el = e.target && e.target.closest ? e.target.closest('[data-tip="droid"], [data-fusion-tip]') : null;
    if (!el) return;
    if (e.relatedTarget && el.contains(e.relatedTarget)) return;
    clearTimeout(tipTimer); tipTimer = setTimeout(() => { if (tipAnchor === el) hideTip(); }, 90);
  });
  window.addEventListener('scroll', () => { if (tipAnchor) hideTip(); }, true);
  window.addEventListener('resize', hideTip);
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const modal = $('#modal');
    if (modal && !modal.hidden) closeModal(); else hideTip();
  });

  /* ---------- init ---------- */
  function init() {
    state = loadState();
    activeTab = TAB_IDS.includes(state.ui.activeTab) ? state.ui.activeTab : 'base';
    if (!state.layout) state.layout = emptyLayout();
    state.layout = normalizeLayout(state.layout, state);
    if (state.profile.companion && !(state.inventory[state.profile.companion] > 0)) state.profile.companion = '';
    save(); syncTabs(); renderActive();
    window.setInterval(() => {
      if (activeTab === 'players' && playerCtx.viewedUsername && playerCtx.viewed && !playerCtx.busy && !playerCtx.loading && document.visibilityState !== 'hidden') {
        loadPlayer(playerCtx.viewedUsername, true);
      }
    }, 20000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
