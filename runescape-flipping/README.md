# GE Flipper — RuneScape flipping simulator

Fan-made Old School RuneScape Grand Exchange flipping simulator with live prices from the [OSRS Wiki real-time prices API](https://oldschool.runescape.wiki/w/RuneScape:Real-time_Prices).

- `index.html` — the simulator: starting cash, 6 offer slots, 28-slot inventory, money pouch, item search with live prices, buy and sell offers that fill over time, light and dark mode.
- `tutorial.html` — the interactive tutorial: 7 lessons with live market widgets and a practice buy/sell offer that runs 30× faster.

## One source of truth

This `runescape-flipping/` folder is the only place to edit the site. The live site is served from the `runescapeflipping/` folder of the `WinterWonder-Debug/winterwonder.pro` repo, and that copy is only written by `tools/deploy.py`. Do not edit the repo copy by hand.

Live URL: <https://winterwonder.pro/runescapeflipping/>

## Files

- `index.html`, `tutorial.html` — the two pages, with the light/dark theme toggle.
- `styles.css` — page, panel, dialog, inventory and lesson styles (light + dark).
- `engine.js` — shared logic: 2% tax (5M cap, exempt list), margins, full/compact gp format, item categories, the offer fill model, rolling 4-hour buy limits, 28-slot inventory helpers. No DOM code.
- `market.js` — loads the item list and live prices from `prices.php`, with the item list cached in the browser for 24 hours.
- `app.js` — simulator page logic and rendering.
- `tutorial.js` — tutorial lessons, quizzes, and the practice market.
- `prices.php` — small PHP relay for the wiki API: adds the required descriptive User-Agent, caches responses on the server, gzips the JSON, and returns a clear JSON error when the wiki is down.
- `index.php` — serves `index.html` when the site is opened as `/runescapeflipping/`.
- `tools/preview.py` — local preview server (static files + the same price relay in Python, so PHP is not needed on your PC).
- `tools/test_engine.mjs` — Node checks for `engine.js` (tax, margins, fills, limits, inventory, categories).
- `tools/deploy.py` — copies this folder (without `tools/`) to the winterwonder.pro repo, bumps the `?v=N` cache values when assets change, commits and pushes.

## How prices work

1. The page asks `prices.php` for three things: `mapping` (item names, limits, icons), `latest` (instant buy `high` and instant sell `low` prices) and `1h` (1-hour averages and trade volume).
2. `prices.php` fetches them from `https://prices.runescape.wiki/api/v2/osrs/...` with the User-Agent `winterwonder-ge-flipper/1.0 (https://winterwonder.pro/runescapeflipping/; price relay)`.
3. Server cache times: `latest` 30 s, `1h` 120 s, `mapping` 24 h. The wiki asks for no more than about one request per minute per client; the page refreshes `latest` and `1h` every 60 seconds and only while the tab is visible.
4. If the wiki fails, the relay serves the last good copy (marked `X-Ge-Cache: stale`). If there is none, it returns HTTP 502 with a JSON error, and the page shows "Live prices are offline" and keeps the prices it already has.

Item icons are loaded from `oldschool.runescape.wiki/images/...`. Items with no live price are left out of the search list.

## How the simulator works

- **Starting cash:** 100K, 1M, 10M, 100M or a custom amount from 1,000 gp to 2,147,483,647 gp.
- **Offers:** 6 slots. A buy offer holds its coins until it fills. The coins are paid at the current instant-buy price when the offer crosses the spread, and the rest comes back. A sell offer holds its items. Completed offers free their slot and pay out at once.
- **Fill model:** an offer that meets the instant price fills at once. An offer inside the spread fills at a rate based on the last hour of trade volume and on how close the price is to the instant price. A buy price at or below the instant sell price (or a sell price at or above the instant buy price) is marked "Unlikely to fill". Offers end after 4 hours and return coins or items, as in the game.
- **Buy limit:** filled buys count in a rolling 4-hour window (browser clock). Open buy offers count their unfilled quantity too. No limit is listed for items the wiki mapping has no limit for.
- **Inventory:** 28 slots. One slot holds one item type, with a quantity. Click an item to open the sell dialog for it.
- **Tax:** 2% of each sale, rounded down, max 5M gp per item. Exempt items match the list on the [wiki Grand Exchange page](https://oldschool.runescape.wiki/w/Grand_Exchange).
- **Profit:** total wealth (pouch + inventory at instant-sell price + value held in offers) minus starting cash.
- **Saving:** the game and tutorial progress are stored in the browser (`ge-save-v1`, `ge-tutorial-v1`, `ge-mapping-v1`, `ge-theme`). The Reset button clears the game save. Nothing is sent to a server except the price requests.

The fill model is a teaching estimate, not a copy of Jagex's matching engine.

## Local preview

```sh
python runescape-flipping/tools/preview.py          # http://127.0.0.1:8788/
python runescape-flipping/tools/preview.py --port 8790
```

`preview.py` serves this folder and answers `prices.php?...` with the same caching rules as the PHP relay, so the live prices and icons work locally without PHP.

Engine tests:

```sh
node runescape-flipping/tools/test_engine.mjs
```

## Deploy

```sh
python runescape-flipping/tools/deploy.py --dry-run   # show what would change
python runescape-flipping/tools/deploy.py --check     # exit 1 if the repo copy differs
python runescape-flipping/tools/deploy.py             # sync, commit and push to winterwonder.pro
python runescape-flipping/tools/deploy.py --repo DIR --no-push   # test against a local clone
```

The script needs git with working GitHub credentials for `WinterWonder-Debug/winterwonder.pro`. It mirrors this folder (except `tools/`) into the repo's `runescapeflipping/`, raises the `?v=N` numbers in `index.html` and `tutorial.html` when assets changed, commits and pushes. `prices.php`, `index.php`, `index.html` and `tutorial.html` must exist here; the script stops if any is missing. The site updates after the server's next pull (about 1 minute).

If the server's PHP cannot reach `prices.runescape.wiki` (for example, outbound HTTPS disabled or no cURL and no `allow_url_fopen`), `prices.php` returns a 502 JSON error and the page shows "Live prices are offline". Check with `curl -sS "https://winterwonder.pro/runescapeflipping/prices.php?type=latest" | head -c 200` after deploy.

## Sources and attribution

- Prices and item data: OSRS Wiki real-time prices API (`https://prices.runescape.wiki/api/v2/osrs`).
- Tax rules and exempt items: OSRS Wiki Grand Exchange page (checked December 2026): 2% tax, rounded down, capped at 5M gp per item.
- Fan-made project. Not affiliated with Jagex.
