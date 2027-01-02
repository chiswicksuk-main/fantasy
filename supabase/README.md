# Switching on Muhai sign-in and the leaderboard

Until this is done, anyone with the link can play as a guest, saved in their own browser. Once it's on, people have to sign in to play.

To take someone off the leaderboard: Table Editor > `muhai_players` > tick `hidden`.

1. **Create a Supabase project** (supabase.com). Any region; Tokyo or London is sensible.
2. **Create the tables.** SQL Editor > New query, paste all of `supabase/muhai.sql`, Run.
3. **Add the server.** Edge Functions > Deploy a new function > Via editor. Name it `muhai`, replace the code with all of `supabase/functions/muhai/index.ts`, Deploy. Leave "Verify JWT" on.
4. **Turn on Discord.** Authentication > Sign In / Providers > Discord, and copy the callback URL shown there. In discord.com/developers create an application, open OAuth2, add that URL as a redirect, then copy the Client ID and Client Secret back into Supabase. The secret goes in Supabase only, never in this repo.
5. **Allow the site.** Authentication > URL Configuration: set the Site URL to the live `/muhai/` address and add it to Redirect URLs.
6. **Connect the page.** Put the project URL and the *publishable* key in `muhai/config.js`. Both are meant to be public.

Season dates and draws a day are in `RULES` in `muhai/core.js`. After changing `muhai/core.js`, `engine.js` or `data.js`, run `node tools/build-muhai-server.mjs` and redeploy the function, or the page and server will disagree.

Free Supabase projects can be paused after a quiet week. Restore it from the dashboard, or move to a paid plan for the competition.

## Two games

`/muhai/` is for patrons, `/gachaleven/` is free for everyone. Same code and rules (the deploy step copies `muhai/*.js` and `style.css` into it), separate draws and leaderboards.

- **Patrons** are listed in `muhai_patrons`. New ones get in with the link `/muhai/#join=CODE`, where CODE is the `join_code` row in `muhai_settings`. Change that value if the link leaks. To remove someone, delete their row.
- **Gachaleven is a one-off special**, set by `EVENT` in `muhai/core.js`. Its top three non-patrons get into the patrons' game by themselves for the week in `EVENT.week` (`muhai_passes`). To drop a cheat, tick `hidden` on `muhai_players` before that week starts and the next player moves up.
- **Sign-in on Gachaleven:** add its address to Supabase's Redirect URLs, then set `openSignIn: true` in `muhai/config.js`. Until then sign-in passes through `/muhai/` for a moment.
