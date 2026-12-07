#!/usr/bin/env node
// Fetches official 2026/27 J1 match stats from www.jleague.jp for one or more
// gameweeks, maps players to data/players.json, writes data/stats_gwN.csv, and
// refreshes data/stats_index.json.
//
// Usage:
//   node tools/fetch-gw-stats.mjs 18           # fetch GW 18
//   node tools/fetch-gw-stats.mjs 16 17 18     # fetch GWs 16, 17, 18
//   node tools/fetch-gw-stats.mjs --latest     # fetch latest completed/updated GW(s)
//   node tools/fetch-gw-stats.mjs --from 15 --to 18

import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  fetchText,
  parseJleagueMatchPage,
  buildPlayerMatcher,
} from './jleague-lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const STAT_HEADER = 'playerId,minutes,goals,assists,cleanSheet,saves,yellow,red,ownGoal,pensMissed,pensSaved';

function readJson(rel) {
  return JSON.parse(readFileSync(join(root, rel), 'utf8'));
}

// Discover www.jleague.jp/match/j1/{year}/{id}/ URLs covering a set of dates.
async function findMatchUrlsForDates(dates) {
  const uniqueDates = [...new Set(dates)].sort();
  if (!uniqueDates.length) return [];

  // Group dates into contiguous windows (<= 7 days apart) to minimize requests
  const windows = [];
  for (const d of uniqueDates) {
    const last = windows[windows.length - 1];
    if (!last) {
      windows.push({ start: d, end: d });
    } else {
      const gapDays = (Date.parse(d) - Date.parse(last.end)) / 86400_000;
      if (gapDays <= 7) last.end = d;
      else windows.push({ start: d, end: d });
    }
  }

  const urls = new Set();
  for (const w of windows) {
    const searchUrl = `https://www.jleague.jp/j1/match/search-list/?period=custom&startdate=${w.start}&enddate=${w.end}`;
    const html = await fetchText(searchUrl);
    for (const m of html.matchAll(/\/match\/j1\/(202\d\/\d+)/g)) {
      urls.add(`https://www.jleague.jp/match/j1/${m[1]}/`);
    }
  }
  return [...urls].sort();
}

function updateStatsIndex(fixtures) {
  const dataDir = join(root, 'data');
  const files = readdirSync(dataDir);
  const availableGws = files
    .map(f => f.match(/^stats_gw(\d+)\.csv$/)?.[1])
    .filter(Boolean)
    .map(Number)
    .sort((a, b) => a - b);

  const gwMeta = {};
  for (const gw of availableGws) {
    const round = fixtures.gameweeks.find(g => g.gw === gw);
    const played = round ? round.matches.filter(m => m.status === 'played').length : 0;
    const total = round ? round.matches.length : 10;
    const csv = readFileSync(join(dataDir, `stats_gw${gw}.csv`), 'utf8');
    const players = Math.max(0, csv.trim().split('\n').length - 1);
    gwMeta[gw] = { played, total, players };
  }

  const index = {
    season: fixtures.season || '2026/27',
    updatedAt: new Date().toISOString(),
    availableGws,
    gwMeta,
  };
  writeFileSync(join(dataDir, 'stats_index.json'), JSON.stringify(index, null, 2) + '\n');
  console.log(`Updated data/stats_index.json (${availableGws.length} GWs: ${availableGws.join(', ') || 'none'}).`);
}

async function fetchGameweek(gw, fixtures, matchPlayer) {
  const round = fixtures.gameweeks.find(g => g.gw === gw);
  if (!round) throw new Error(`GW ${gw} not found in data/fixtures.json`);

  const playedFixtures = round.matches.filter(m => m.status === 'played' && m.kickoff);
  if (!playedFixtures.length) {
    console.log(`GW ${gw}: no played matches yet, skipping.`);
    return false;
  }

  const dates = playedFixtures.map(m => m.kickoff.slice(0, 10));
  const candidateUrls = await findMatchUrlsForDates(dates);
  console.log(`GW ${gw}: ${playedFixtures.length}/${round.matches.length} played fixtures, checking ${candidateUrls.length} candidate match pages...`);

  const fixturePairs = new Set(playedFixtures.map(m => `${m.home}:${m.away}`));
  const aggregated = new Map(); // playerId -> stat sums
  const unmatched = [];
  let matchedGames = 0;

  for (const url of candidateUrls) {
    const html = await fetchText(url);
    let parsed;
    try {
      parsed = parseJleagueMatchPage(html);
    } catch (err) {
      console.warn(`  Skipping ${url}: ${err.message}`);
      continue;
    }
    if (!parsed.played) continue;
    const pairKey = `${parsed.homeClub}:${parsed.awayClub}`;
    if (parsed.gw !== gw && !fixturePairs.has(pairKey)) continue;
    if (!fixturePairs.has(pairKey)) continue;

    matchedGames++;
    console.log(`  [${matchedGames}/${playedFixtures.length}] ${parsed.homeClub} ${parsed.homeScore}-${parsed.awayScore} ${parsed.awayClub} (${parsed.stats.length} players)`);

    for (const rec of parsed.stats) {
      const matched = matchPlayer(rec);
      if (!matched) {
        unmatched.push(rec);
        continue;
      }
      const prev = aggregated.get(matched.id) || {
        playerId: matched.id,
        minutes: 0,
        goals: 0,
        assists: 0,
        cleanSheet: 0,
        saves: 0,
        yellow: 0,
        red: 0,
        ownGoal: 0,
        pensMissed: 0,
        pensSaved: 0,
      };
      prev.minutes += rec.minutes;
      prev.goals += rec.goals;
      prev.assists += rec.assists;
      prev.cleanSheet += rec.cleanSheet;
      prev.saves += rec.saves;
      prev.yellow += rec.yellow;
      prev.red += rec.red;
      prev.ownGoal += rec.ownGoal;
      prev.pensMissed += rec.pensMissed;
      prev.pensSaved += rec.pensSaved;
      aggregated.set(matched.id, prev);
    }
  }

  if (!aggregated.size) {
    console.warn(`GW ${gw}: no player stats extracted.`);
    return false;
  }

  const rows = [...aggregated.values()]
    .sort((a, b) => a.playerId.localeCompare(b.playerId))
    .map(r => [
      r.playerId, r.minutes, r.goals, r.assists, r.cleanSheet,
      r.saves, r.yellow, r.red, r.ownGoal, r.pensMissed, r.pensSaved,
    ].join(','));

  const outPath = join(root, 'data', `stats_gw${gw}.csv`);
  writeFileSync(outPath, `${STAT_HEADER}\n${rows.join('\n')}\n`);
  console.log(`Wrote data/stats_gw${gw}.csv (${rows.length} players from ${matchedGames} matches).`);

  if (unmatched.length) {
    console.warn(`  Unmatched players in GW ${gw} (${unmatched.length}) — consider adding to tools/roster.csv:`);
    for (const u of unmatched) {
      console.warn(`    ${u.club} #${u.number ?? '?'} ${u.posRaw || '?'} ${u.nameJa} (${u.minutes}m, G:${u.goals}, A:${u.assists})`);
    }
  }
  return true;
}

async function main() {
  const args = process.argv.slice(2);
  const fixtures = readJson('data/fixtures.json');
  const playersData = readJson('data/players.json');
  const matchPlayer = buildPlayerMatcher(playersData.players);

  const gws = new Set();
  if (args.includes('--latest')) {
    const indexPath = join(root, 'data', 'stats_index.json');
    const existing = existsSync(indexPath) ? JSON.parse(readFileSync(indexPath, 'utf8')) : { availableGws: [], gwMeta: {} };
    // Fetch any played GW where played match count increased, or the latest 2 played GWs
    const playedGws = fixtures.gameweeks.filter(g => g.matches.some(m => m.status === 'played'));
    const recent = playedGws.slice(-2);
    for (const g of recent) gws.add(g.gw);
    for (const g of playedGws) {
      const playedNow = g.matches.filter(m => m.status === 'played').length;
      const meta = existing.gwMeta?.[g.gw];
      if (meta && playedNow > meta.played) gws.add(g.gw);
    }
  } else if (args.includes('--from')) {
    const from = Number(args[args.indexOf('--from') + 1]);
    const to = args.includes('--to') ? Number(args[args.indexOf('--to') + 1]) : from;
    for (let g = from; g <= to; g++) gws.add(g);
  } else {
    for (const a of args) {
      const n = Number(a);
      if (n >= 1 && n <= 38) gws.add(n);
    }
  }

  if (!gws.size) {
    console.error('Usage: node tools/fetch-gw-stats.mjs <gw...> | --latest | --from N --to M');
    process.exit(1);
  }

  for (const gw of [...gws].sort((a, b) => a - b)) {
    await fetchGameweek(gw, fixtures, matchPlayer);
  }
  updateStatsIndex(fixtures);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
