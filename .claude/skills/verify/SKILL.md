---
name: verify
description: Run the fantasy game in a browser and play through the changed part. Use after changing app.js, engine.js, index.html or style.css, before opening a PR.
---

# Verify a change

1. Run `bash scripts/check.sh`.
2. Serve the folder in the background: `python3 -m http.server 8000`, then open `http://localhost:8000`. The page needs HTTP, because it fetches `data/`.
3. Use a fresh browser profile at 390px wide first (most players are on phones), then 1280px. With Python Playwright, launch with `executable_path="/usr/bin/google-chrome"` if no bundled browser is installed.
4. Use the changed part as a player would, and watch the console for errors.
5. Try something that should be refused: a fourth player from one club, a squad over 100.0m, or a broken `J1F1:` code. The game should say why and keep the existing squad.
6. Reload and check that the squad is still there.
7. Stop the server. Put the screenshots and what you tried in the PR.
