"""Build droid-tycoon/data.js from the cached DroidIndex pages.

Usage: python droid-tycoon/tools/extract_data.py --src <cached-html-dir>
The cache must contain droids/<slug>.html, paths/path<N>.html and slugs.txt.
"""
from __future__ import annotations

import argparse
import html
import json
import re
from pathlib import Path

RARITIES = ["Common", "Rare", "Epic", "Legendary", "Mythic", "Iconic"]

# Income multipliers over the Default income, verified against DroidIndex rows.
MULT = {
    "Common":    {"default": 1, "gold": 2, "diamond": 4, "rainbow": 8, "beskar": 12, "galactic": 24, "stellar": 32, "kyber": 35.2},
    "Rare":      {"default": 1, "gold": 2, "diamond": 4, "rainbow": 8, "beskar": 12, "galactic": 24, "stellar": 32, "kyber": 35.2},
    "Epic":      {"default": 1, "gold": 2, "diamond": 4, "rainbow": 8, "beskar": 34, "galactic": 52, "stellar": 80, "kyber": 88},
    "Legendary": {"default": 1, "gold": 2, "diamond": 4, "rainbow": 8, "beskar": 24, "galactic": 60, "stellar": 150, "kyber": 165},
    "Mythic":    {"default": 1, "gold": 2, "diamond": 4, "rainbow": 8, "beskar": 16, "galactic": 44, "stellar": 125, "kyber": 137.5},
}
KYBER_COLOR_MULT = {"kyberGreen": 3.0, "kyberBlue": 3.25, "kyberPurple": 3.6, "kyberYellow": 4.2}
SCOURGE_MULT = 0.9  # of Stellar
FINISH_POWER = {"default": 1, "gold": 2, "diamond": 3, "rainbow": 4, "beskar": 5, "galactic": 6, "stellar": 7, "kyber": 8, "kyberGreen": 8, "kyberBlue": 8, "kyberPurple": 8, "kyberYellow": 8, "scourge": 7}

# Fusion recipes (v1.43, checked against Droid Tycoon Helper on Dec 20, 2026).
# Each entry: result slug -> [(ingredient slug, count), ...]
FUSIONS = {
    "lft-3r": [("gonk", 1), ("imperial-probe", 2)],
    "quad-sentry": [("r5", 2), ("id10", 1)],
    "ion-probe": [("mouse", 2), ("id10", 1)],
    "whl-ex": [("mouse", 2), ("arg", 1)],
    "zro-tec": [("id10", 2), ("2bb", 1)],
    "btl-r": [("b1-battle", 1), ("r9", 1), ("bdx-explorer", 1)],
    "n-ul": [("b1-heavy", 1), ("gunrunner", 1), ("bb", 1)],
    "scrp-r": [("gonk", 1), ("groundmech", 1), ("r6", 1)],
    "arm-core": [("arg", 2), ("b2-heavy", 1)],
    "opt-ar": [("r2", 2), ("b2-super", 1)],
    "strd-3": [("mph", 1), ("senate-hovercam", 2)],
    "bi-bit": [("egl", 1), ("r9", 2)],
    "ro-tor": [("bb9", 1), ("pit", 1), ("b1-battle", 1)],
    "fus-3": [("b-u4d", 2), ("r7", 1)],
    "orb-xl": [("cb", 1), ("gunrunner", 1), ("b2-rp", 1)],
    "qik-bit": [("groundmech", 2), ("bb9", 1)],
    "hv-ee": [("j09-4mn", 1), ("bb9", 2)],
    "tor-q": [("b2-rp", 1), ("kt", 2)],
    "riv-3t": [("kx", 1), ("ig", 1), ("ric", 1)],
    "lug-g": [("loadlifter", 1), ("id10", 1), ("r5", 1)],
    "low-mo": [("a-lt", 2), ("loadlifter", 1)],
    "axi-pod": [("ric", 1), ("bdx-explorer", 1), ("r7", 1)],
    "srv-o": [("b1-heavy", 2), ("ric-1200", 1)],
    "x-onk": [("gonk", 1), ("kx", 2)],
    "mo-tro": [("a-lt", 2), ("ecg", 1)],
    "skm-mr": [("snow-mouse", 1), ("a-lt", 2)],
    "ax-l": [("ig", 2), ("mph", 1)],
    "kl-nk": [("pz", 2), ("ric", 1)],
}

# Values that DroidIndex's table does not list yet (checked Dec 20-21, 2026).
BASE_OVERRIDES = {
    # DroidIndex does not print the lower rows for these newer fusion droids.
    # Bases are from Droid Tycoon Helper v1.43 (checked Dec 20, 2026).
    "kl-nk": {"default": 7000, "perks": {"default": "1200% Credit Multiplier", "gold": "1400% Credit Multiplier", "diamond": "1600% Credit Multiplier", "rainbow": "1800% Credit Multiplier", "beskar": "2000% Credit Multiplier", "galactic": "2200% Credit Multiplier", "stellar": "2400% Credit Multiplier", "kyber": "2600% Credit Multiplier", "kyberGreen": "2600% Credit Multiplier", "kyberBlue": "2600% Credit Multiplier", "kyberPurple": "2600% Credit Multiplier", "kyberYellow": "2600% Credit Multiplier", "scourge": "2400% Credit Multiplier"}},
    "ax-l": {"default": 12000}, "bi-bit": {"default": 960}, "hv-ee": {"default": 2250},
    "ion-probe": {"default": 16}, "lft-3r": {"default": 18}, "mo-tro": {"default": 11700},
    "quad-sentry": {"default": 17}, "skm-mr": {"default": 11100}, "strd-3": {"default": 1000},
    "tor-q": {"default": 2160},
    # LOW-MO: DroidIndex still shows 12.6K for the low rows (a copy of RIV-3T),
    # while its own high rows and the helper's v1.43 page agree with 11.7K.
    "low-mo": {"default": 11700},
}

FINISH_ORDER = ["default", "gold", "diamond", "rainbow", "beskar", "galactic", "stellar", "kyber"]
RARITY_INDEX = {"Common": 0, "Rare": 1, "Epic": 2, "Legendary": 3, "Mythic": 4}


def fallback_perks(cls: str, rarity: str, parsed: dict[str, str]) -> dict[str, str]:
    """Standard companion perks by class, rarity and finish (v1.43 tables)."""
    out: dict[str, str] = {}
    r = RARITY_INDEX[rarity]
    if cls == "Worker":
        vals = [round(0.2 + 0.2 * r + 0.2 * i, 1) for i in range(8)]
        for i, k in enumerate(FINISH_ORDER):
            out[k] = f"+{vals[i]:.1f}/sec Droid Crafting"
        for k in ("kyberGreen", "kyberBlue", "kyberPurple"):
            out[k] = out["kyber"]
        out["kyberYellow"] = f"+{vals[7] + 0.2:.1f}/sec Droid Crafting"
        out["scourge"] = out["stellar"]
    elif cls == "Astromech":
        vals = [1 + r + i for i in range(8)]
        for i, k in enumerate(FINISH_ORDER):
            out[k] = f"+{vals[i]} Pickaxe Level"
        for k in ("kyberGreen", "kyberBlue", "kyberPurple"):
            out[k] = out["kyber"]
        out["kyberYellow"] = f"+{vals[7] + 1} Pickaxe Level"
        out["scourge"] = out["stellar"]
    elif cls == "Battle":
        base = {0: 180, 1: 40, 2: 60, 3: 80, 4: 100}[r]
        vals = [base + 40 * i for i in range(8)]
        for i, k in enumerate(FINISH_ORDER):
            out[k] = f"+{vals[i]} Max Health"
        for k in ("kyberGreen", "kyberBlue", "kyberPurple"):
            out[k] = out["kyber"]
        out["kyberYellow"] = f"+{vals[7] + 40} Max Health"
        out["scourge"] = out["stellar"]
    for k, v in parsed.items():
        out[k] = v
    if not out.get("kyberYellow"):
        out["kyberYellow"] = out["kyber"]
    for k in ("kyberGreen", "kyberBlue", "kyberPurple"):
        if not out.get(k):
            out[k] = out["kyber"]
    if not out.get("scourge"):
        out["scourge"] = out["stellar"]
    return out

PROTOCOL_POWER = {"sa-5": 2, "lom": 3, "pz": 4, "tda": 5, "kl-nk": 5}

DISPLAY_NAMES = {"c-3p0": "C-3PO", "d-0": "D-O", "j09-4mn": "JO9-4MN"}
ICONIC_FIXES = {
    "r2-d2": {"companionPerk": "2× Assigned Astromech Mission Rewards", "iconicEffect": "15%"},
    "c-3p0": {"companionPerk": "2× Droid Sell Value", "iconicEffect": "15%", "notes": ["In a Protocol credit slot: ×3 total bay income."]},
    "scourge-prime": {"companionPerk": "Apply Hive Mind Bonus", "iconicEffect": "15%", "notes": ["In a Protocol credit slot: ×3 total bay income and +5 Hive Mind. Applies Hive Mind to every non-iconic droid in its bay."]},
    "d-0": {"companionPerk": "50% Fusion Time"},
    "dj-r3x": {"companionPerk": "2× World Mission Progress"},
    "bb-8": {"companionPerk": "2× Upgrade Chips"},
    "mister-bones": {"companionPerk": "2× Damage"},
    "c-3po": {"companionPerk": "2× Droid Sell Value", "iconicEffect": "15%", "notes": ["In a Protocol credit slot: ×3 total bay income."]},
    "b1-mercenary": {"companionPerk": "2× Kyber Crystals", "iconicEffect": "15%"},
    "b2emo": {"companionPerk": "2× Scrap Credits", "iconicEffect": "15%"},
    "boss-b9": {"companionPerk": "2× Syndicate Tokens from contracts", "iconicEffect": "15%"},
}


def strip_tags(s: str) -> str:
    s = re.sub(r"<script[\s\S]*?</script>", " ", s)
    s = re.sub(r"<style[\s\S]*?</style>", " ", s)
    s = re.sub(r"<[^>]+>", " ", s)
    s = html.unescape(s)
    return re.sub(r"\s+", " ", s).strip()


def cells(row_html: str) -> list[str]:
    return [strip_tags(c) for c in re.findall(r"<td[^>]*>([\s\S]*?)</td>", row_html)]


def parse_money(text: str) -> float:
    text = text.strip().replace(",", "")
    m = re.match(r"^([0-9.]+)\s*([KMBT]|Qa|Qi)?", text)
    if not m:
        raise ValueError(f"bad money: {text!r}")
    n = float(m.group(1))
    suffix = m.group(2) or ""
    scale = {"": 1, "K": 1e3, "M": 1e6, "B": 1e9, "T": 1e12, "Qa": 1e15, "Qi": 1e18}[suffix]
    return n * scale


def income_value(text: str) -> float | None:
    text = text.strip()
    m = re.match(r"^([0-9.]+)\s*([KMBT]?)/s$", text)
    if not m:
        return None
    scale = {"": 1, "K": 1e3, "M": 1e6, "B": 1e9, "T": 1e12}[m.group(2)]
    return float(m.group(1)) * scale


def parse_recipe_from_page(page: str, by_slug: dict) -> list[dict] | None:
    """Fallback parser for the recipe block on a droid page."""
    m = re.search(r"<h2>Fusion recipe</h2>([\s\S]*?)(?:<h2>|$)", page)
    if not m:
        return None
    block = m.group(1)
    parts = re.findall(r'<a href="/droids/([a-z0-9-]+)">[\s\S]*?</a>', block)
    counts: dict[str, int] = {}
    for slug in parts:
        counts[slug] = counts.get(slug, 0) + 1
    if sum(counts.values()) != 3:
        return None
    # The page prints each ingredient once; doubled ingredients appear twice in the recipe block.
    return [{"id": s, "count": c} for s, c in counts.items()]


def parse_droid(path: Path, slug: str, by_slug: dict) -> dict:
    raw = path.read_text(encoding="utf-8")
    text = strip_tags(raw)
    h1 = re.search(r"<h1[^>]*>([\s\S]*?)</h1>", raw)
    page_name = html.unescape(strip_tags(h1.group(1))) if h1 else slug.upper()
    name = DISPLAY_NAMES.get(slug, page_name)

    m = re.search(r"is an? (Common|Rare|Epic|Legendary|Mythic|Iconic) ([A-Za-z]+)( fusion)? droid", text)
    if not m:
        raise ValueError(f"{slug}: rarity/class not found")
    rarity, cls, is_fusion_text = m.group(1), m.group(2), bool(m.group(3))
    iconic = rarity == "Iconic"
    if slug in FUSIONS:
        is_fusion_text = True

    page_card = re.search(r"page (\d+), card (\d+) of the Default tab", text)
    dex_page = int(page_card.group(1)) if page_card else None
    dex_card = int(page_card.group(2)) if page_card else None

    tables = re.findall(r'<table class="guide-table">([\s\S]*?)</table>', raw)
    parsed_rows: list[list[str]] = []
    stats_table_idx = None
    for idx, table in enumerate(tables):
        head = strip_tags(re.search(r"<thead>([\s\S]*?)</thead>", table).group(1)) if "<thead>" in table else ""
        if "Variant" in head and "Income" in head and "Companion perk" in head:
            stats_table_idx = idx
            for row in re.findall(r"<tr>([\s\S]*?)</tr>", re.sub(r"<thead>[\s\S]*?</thead>", "", table)):
                parsed_rows.append(cells(row))
            break

    parsed_income: dict[str, float] = {}
    parsed_perks: dict[str, str] = {}
    prime_perks: dict[str, str] = {}
    for row in parsed_rows:
        if len(row) < 4:
            continue
        vname = row[0].lower().replace(" ", "").replace("(", "").replace(")", "").replace("-", "")
        vmap = {
            "default": "default", "gold": "gold", "diamond": "diamond", "rainbow": "rainbow",
            "beskar": "beskar", "galactic": "galactic", "stellar": "stellar",
            "kyberinactive": "kyber", "kybergreen": "kyberGreen", "kyberblue": "kyberBlue",
            "kyberpurple": "kyberPurple", "kyberyellow": "kyberYellow", "scourge": "scourge",
        }
        key = vmap.get(vname)
        if not key:
            continue
        val = income_value(row[1])
        if val is not None:
            parsed_income[key] = val
        if row[3] and row[3] != "—":
            parsed_perks[key] = row[3]

    protocol_bonus: dict[str, dict] = {}
    if cls == "Protocol" and not iconic:
        for table in tables:
            head = strip_tags(re.search(r"<thead>([\s\S]*?)</thead>", table).group(1)) if "<thead>" in table else ""
            if "Credits station" not in head:
                continue
            for row in re.findall(r"<tr>([\s\S]*?)</tr>", re.sub(r"<thead>[\s\S]*?</thead>", "", table)):
                row = cells(row)
                if len(row) < 3:
                    continue
                vn = row[0].lower()
                vmap = {"default": "default", "gold": "gold", "diamond": "diamond", "rainbow": "rainbow", "beskar": "beskar", "galactic": "galactic", "stellar": "stellar", "scourge": "scourge"}
                key = vmap.get(vn)
                if not key and vn.startswith("kyber"):
                    key = "kyber"
                if not key:
                    continue
                mult_m = re.search(r"([0-9.]+)", row[1].replace("×", ""))
                craft_m = re.search(r"([0-9.]+)", row[2].replace("+", ""))
                if mult_m:
                    protocol_bonus[key] = {"credits": float(mult_m.group(1)), "craft": float(craft_m.group(1)) if craft_m else None}

    notes: list[str] = []
    if iconic:
        effect = ""
        em = re.search(r"boosts? income by ([0-9]+%)|Boosts income by ([0-9]+%)", text)
        if em:
            effect = (em.group(1) or em.group(2))
        comp = ""
        cm = re.search(r"Companion ([^.]{2,70}?)\.", text)
        if cm:
            comp = cm.group(1).strip()
        specific = re.search(r"\| (?:Worker|Astromech|Battle|Protocol) slot \|([^|]+)\|", text)
        if specific:
            notes.append(specific.group(1).strip())
        fix = ICONIC_FIXES.get(slug, {})
        return {
            "id": slug, "name": name, "rarity": rarity, "cls": cls, "iconic": True, "fusion": False,
            "dexPage": dex_page, "dexCard": dex_card, "income": None, "base": None, "perks": {},
            "companionPerk": fix.get("companionPerk", comp), "iconicEffect": fix.get("iconicEffect", effect or "15%"),
            "protocolBonus": None, "protocolPower": None, "recipe": None, "notes": fix.get("notes", notes),
        }

    override = BASE_OVERRIDES.get(slug, {})
    base = override.get("default", parsed_income.get("default"))
    if base is None:
        raise ValueError(f"{slug}: no Default income row")
    mult = MULT[rarity]
    income = {k: base * v for k, v in mult.items()}
    for k, v in KYBER_COLOR_MULT.items():
        income[k] = income["kyber"] * v
    income["scourge"] = income["stellar"] * SCOURGE_MULT

    # Compare against the rows that the page does print and report differences.
    for key, page_val in parsed_income.items():
        calc = income.get(key)
        if calc is None:
            continue
        if abs(calc - page_val) > max(1.0, page_val * 0.011):
            notes.append(f"printed {key}={page_val:g} vs formula {calc:g}")

    perks = fallback_perks(cls, rarity, parsed_perks) if cls in ("Worker", "Astromech", "Battle") else dict(parsed_perks)
    perks.update(override.get("perks", {}))
    protocol_power = PROTOCOL_POWER.get(slug) if cls == "Protocol" else None

    recipe = None
    if is_fusion_text and slug in FUSIONS:
        recipe = [{"id": i, "count": c} for i, c in FUSIONS[slug]]

    return {
        "id": slug, "name": name, "rarity": rarity, "cls": cls, "iconic": False, "fusion": is_fusion_text,
        "dexPage": dex_page, "dexCard": dex_card, "income": income, "base": base, "perks": perks,
        "companionPerk": None, "iconicEffect": None, "protocolBonus": protocol_bonus or None,
        "protocolPower": protocol_power, "recipe": recipe, "notes": notes,
    }


def parse_path(path: Path) -> list[dict]:
    raw = path.read_text(encoding="utf-8")
    tier_map = {"BASE": "default", "GOLD": "gold", "DIA": "diamond", "RBW": "rainbow", "BSK": "beskar", "GLC": "galactic", "STL": "stellar", "KYB": "kyber", "SCN": "scourge", "SCG": "scourge"}
    candidates = []
    for table in re.findall(r'<table class="guide-table">([\s\S]*?)</table>', raw):
        rows = re.findall(r"<tr>([\s\S]*?)</tr>", re.sub(r"<thead>[\s\S]*?</thead>", "", table))
        out = []
        for row in rows:
            tds = re.findall(r"<td[^>]*>([\s\S]*?)</td>", row)
            if len(tds) < 5:
                continue
            first = strip_tags(tds[0])
            m = re.match(r"(\d+)\s*→\s*(\d+)", first)
            if not m:
                continue
            reqs = []
            for part in re.split(r'<span class="flex items-center gap-1\.5">', tds[2])[1:]:
                am = re.search(r'<a href="/droids/([a-z0-9-]+)">([\s\S]*?)</a>', part)
                tm = re.search(r'<span class="tier-[^"]*">([A-Z]+)</span>', part)
                if not am or not tm:
                    continue
                reqs.append({"id": am.group(1), "tier": tier_map.get(tm.group(1), tm.group(1).lower())})
            out.append({
                "from": int(m.group(1)), "to": int(m.group(2)),
                "creditsText": strip_tags(tds[1]), "credits": parse_money(strip_tags(tds[1])),
                "requirements": reqs, "unlocks": strip_tags(tds[3]), "super": strip_tags(tds[4]),
            })
        candidates.append(out)
    best = max(candidates, key=len)
    if len(best) != 50:
        raise ValueError(f"{path.name}: expected 50 rows, got {len(best)}")
    return best


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True)
    ap.add_argument("--out", default=str(Path(__file__).resolve().parents[1] / "data.js"))
    args = ap.parse_args()
    src = Path(args.src)
    slugs = [s.strip() for s in (src / "slugs.txt").read_text().splitlines() if s.strip()]
    droids = []
    failed = []
    for slug in slugs:
        try:
            droids.append(parse_droid(src / "droids" / f"{slug}.html", slug, {}))
        except Exception as exc:  # report every incomplete page at once
            failed.append((slug, str(exc)))
    if failed:
        for slug, exc in failed:
            print("FAIL", slug, "|", exc)
        raise SystemExit(f"{len(failed)} droid pages need base overrides")

    # Add recipes to every result and validate ingredients exist.
    by_id = {d["id"]: d for d in droids}
    for slug, parts in FUSIONS.items():
        if slug not in by_id:
            raise ValueError(f"recipe target not in droid list: {slug}")
        for ing, _ in parts:
            if ing not in by_id:
                raise ValueError(f"recipe ingredient not in droid list: {ing} ({slug})")
        by_id[slug]["recipe"] = [{"id": i, "count": c} for i, c in parts]
        by_id[slug]["fusion"] = True

    order = {"Common": 0, "Rare": 1, "Epic": 2, "Legendary": 3, "Mythic": 4, "Iconic": 5}
    droids.sort(key=lambda d: (order[d["rarity"]], d["dexPage"] or 9, d["dexCard"] or 99))

    paths = {str(n): parse_path(src / "paths" / f"path{n}.html") for n in range(1, 7)}

    # Face images are cached locally under assets/droids/<slug>.<ext>.
    icon_ext = {}
    card_file = src / "cardpaths.txt"
    if card_file.exists():
        for line in card_file.read_text().splitlines():
            m = re.search(r"/cards/droids/([a-z0-9-]+)\.(webp|png)$", line.strip())
            if m:
                icon_ext[m.group(1)] = m.group(2)
    for d in droids:
        ext = icon_ext.get(d["id"], "webp")
        d["icon"] = f"assets/droids/{d['id']}.{ext}"

    # Report.
    print(f"droids: {len(droids)} (iconic {sum(d['iconic'] for d in droids)}, fusion {sum(d['fusion'] for d in droids)})")
    for d in droids:
        if d["notes"]:
            print("NOTE", d["id"], "|", "; ".join(d["notes"]))
    rar = {}
    for d in droids:
        rar[d["rarity"]] = rar.get(d["rarity"], 0) + 1
    print("rarities:", rar)
    for n, p in paths.items():
        print(f"path {n}: {len(p)} rows, droid refs {sum(len(x['requirements']) for x in p)}")

    payload = {
        "meta": {
            "gameVersion": "1.43",
            "checked": "2026-12-21",
            "sources": [
                "DroidIndex droid, fusion and rebirth pages (Nov-Dec 2026)",
                "Droid Tycoon Helper v1.43 pages, checked Dec 20, 2026",
                "Droidex by dubtrackr protocol and Kyber guides (v1.40-v1.43)",
            ],
            "notes": [
                "Scourge runs every Friday from 05:00 UTC for 24 hours. The next window is Fri, Dec 25, 2026.",
                "Red Kyber opens Dec 26, 2026 at 1:00 PM PST and is not included in the income table yet.",
                "Kyber droids must be activated to count for a Kyber rebirth requirement.",
            ],
            "finishPower": FINISH_POWER,
        },
        "droids": droids,
        "paths": paths,
    }
    out = Path(args.out)
    out.write_text(
        "// Generated by tools/extract_data.py. Do not edit by hand.\nwindow.DT_DATA = "
        + json.dumps(payload, ensure_ascii=False, indent=1)
        + ";\n",
        encoding="utf-8",
    )
    print("wrote", out, out.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
