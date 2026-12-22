# Droid Tycoon Base Command

Fan-made planner for Fortnite Star Wars: Droid Tycoon. Static page plus one small PHP file for shared player bases.

## One source of truth

This `droid-tycoon/` folder is the only place to edit the page. The live site is served from the `droidtycoon/` folder of the `WinterWonder-Debug/winterwonder.pro` repo, and that copy is only written by `tools/deploy.py`. Do not edit the repo copy by hand.

## Files

- `index.html`, `styles.css`, `app.js` - the page, theme and logic.
- `data.js` - droid, fusion and rebirth data. Generated; do not edit by hand.
- `assets/droids/` - droid face images.
- `api.php` - public JSON API for published player bases (Players tab).
- `index.php` - serves `index.html` when the site is opened as `/droidtycoon/`.
- `tools/extract_data.py` - builds `data.js` from DroidIndex pages.
- `tools/refresh_data.py` - downloads fresh DroidIndex pages, shows the diff, asks before applying.
- `tools/deploy.py` - copies this folder to the winterwonder.pro repo, commits and pushes.

## Update the game data

```sh
python tools/refresh_data.py --dry-run   # show new droids and changed values
python tools/refresh_data.py             # same, then asks [y/N] to apply
python tools/deploy.py                   # publish the updated data to winterwonder.pro
```

The helper downloads fresh DroidIndex pages, runs the extractor and lists new or removed droids, changed values, path changes and new images. It writes nothing until you answer `y`. It never commits or pushes. After you apply and check the page, run `deploy.py` to commit and push the new data.

If DroidIndex adds a new droid, the extractor stops with an error. Add the missing base value, recipe or perk override in `tools/extract_data.py`, then run the helper again.

## Deploy

```sh
python tools/deploy.py --dry-run   # show what would change
python tools/deploy.py             # sync, commit and push to winterwonder.pro
python tools/deploy.py --check     # exit 1 if the repo copy differs from this folder
```

The script raises the `?v=N` number of changed `styles.css`, `app.js` or `data.js` in `index.html`, mirrors this folder into the repo's `droidtycoon/`, commits and pushes. `api.php` and `index.php` must exist here and are copied with the rest. The live site updates after the server's next pull (about 1 minute).

## Local preview

```sh
cd droid-tycoon
python -m http.server 8777 --bind 127.0.0.1
```

Open `http://127.0.0.1:8777/`. The Players tab needs PHP and the site database, so it only works on the live site.
