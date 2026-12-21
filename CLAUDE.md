# J1 Fantasy: project rules

A static fantasy game for Matsu's Discord mini-leagues. `README.md` covers how it works and the data commands.

- Keep it dependency-free with no build step. That is what lets it run from GitHub Pages for nothing.
- The default branch is `claude/j1-fantasy-football-2v4dpd`, not `main`. Branch from it and open PRs against it. A push there deploys the site.
- Keep old `J1F1:` team codes and saved squads working, because friends' teams exist only in their browsers and in Discord messages. There is no server copy to restore.
- A scoring change alters past results for everyone, so ask Matsu first and update the table in `README.md`.
- `data/fixtures.json`, `data/players.json` and `data/stats_*` are written by the scripts in `tools/`. Fix the script, or `tools/roster.csv`, and rerun it.
- British English, no em dashes in text players see.
- Run `bash scripts/check.sh` before opening a PR, and use the `verify` skill after changing anything on screen.
