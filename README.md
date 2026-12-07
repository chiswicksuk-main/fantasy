# J1 Fantasy 2026/27

A lightweight, static fantasy football game for the **2026/27 Meiji Yasuda J1 League**, designed for mini-leagues of friends on Discord. No framework, no build step, and no backend required — everything runs from `index.html`, `style.css`, `engine.js`, `app.js`, and `data/*`, with automatic J.League stats updates via GitHub Actions.

## Run it locally

The page reads `data/*.json` and `data/stats_gw*.csv` with `fetch`, so serve the folder over HTTP:

```sh
python3 -m http.server 8000
# open http://localhost:8000 (or your LAN IP on a phone)
```

Run tests (Node 22+, zero dependencies):

```sh
node --test tests/*.test.mjs
```

## How to play (Discord mini-league workflow)

1. **Squad**: Pick 15 players (`2 GK`, `5 DEF`, `5 MID`, `3 FWD`) within `100.0m`, max 3 per club. Search by English or Japanese name, filter by club/position, and sort by **Price**, **Total Points**, **Form (last 3 GWs)**, or **Value (Pts/m)**. Tap any player's name to see their season stats, league ownership %, next 5 fixtures, and GW-by-GW breakdown.
2. **Lineup**: Tap a player, then tap another to swap. Your starting XI needs `1 GK`, `3–5 DEF`, `2–5 MID`, and `1–3 FWD`. Assign a **Captain (C)** (scores 2×) and a **Vice-Captain (V)** (steps in for 2× if your captain plays 0 minutes). Order your bench with `▲▼` for automatic substitutions.
3. **Sync via Discord (no overwriting friends)**:
   - On the **Lineup** or **League** tab, tap **Share to Discord** to copy a readable lineup summary + your compact `J1F1:...` team code into your Discord channel.
   - To pull in your friends' teams, copy one or several Discord messages containing `J1F1:...` codes and paste them into **League → Import Discord team code(s)**. Each manager is merged individually by ID and timestamp so nobody overwrites anyone else.
4. **Results & Discord Recap**:
   - Published gameweek stats (`data/stats_gwN.csv` listed in `data/stats_index.json`) sync automatically on open and power player Form & Total Points.
   - Tap **Copy Discord recap** in **Results** or **League** to copy a formatted standings table with rank arrows (`▲`/`▼`), GW winner, top captain, J1 Star of the week, and transfer hits directly into Discord.

## Scoring

| Event | GK | DEF | MID | FWD |
|---|---|---|---|---|
| Plays 1–59 min | 1 | 1 | 1 | 1 |
| Plays 60+ min | 2 | 2 | 2 | 2 |
| Goal | 6 | 6 | 5 | 4 |
| Assist | 3 | 3 | 3 | 3 |
| Clean sheet (60+ min, 0 conceded on pitch) | 4 | 4 | 1 | – |
| Every 3 saves | 1 | – | – | – |
| Yellow / Red | −1 / −3 | | | |
| Own goal / Pen missed | −2 / −2 | | | |
| Pen saved | 5 | | | |

## Automated J.League data pipeline (`tools/`)

All scripts use built-in Node 22 `fetch` with zero npm dependencies:

- **Sync all 38 rounds of fixtures & scores** (from `data.j-league.or.jp/SFMS01/`):
  ```sh
  node tools/sync-fixtures.mjs
  ```
- **Fetch matchweek player stats** (from official `www.jleague.jp` match pages → `data/stats_gwN.csv` + `data/stats_index.json`):
  ```sh
  node tools/fetch-gw-stats.mjs --latest   # latest completed round(s)
  node tools/fetch-gw-stats.mjs 18         # specific round
  node tools/fetch-gw-stats.mjs --from 16 --to 18
  ```
- **Verify & sync official 2026/27 club squads** (from `www.jleague.jp/club/{slug}/player/` → updates `tools/roster.csv` and rebuilds `data/players.json` while keeping hand-tuned roles/prices):
  ```sh
  node tools/sync-roster.mjs
  ```
- **Rebuild `data/players.json` after manual edits to `tools/roster.csv` or `data/seed.csv`**:
  ```sh
  node tools/build-players.mjs
  ```

## Hosting on GitHub Pages & Auto-Updates

Two GitHub Actions workflows are included in `.github/workflows/`:

1. **`deploy-pages.yml`**: Deploys the static site to GitHub Pages on push. Enable **Settings → Pages → Source: GitHub Actions** in your repository.
2. **`update-j1-data.yml`**: Runs every Sunday and Monday evening JST (and can be triggered manually with an optional GW number or roster sync toggle) to fetch the latest J1 fixtures & matchweek stats, run the test suite, and commit updated `data/` files so GitHub Pages refreshes automatically.
