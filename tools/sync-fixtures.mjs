#!/usr/bin/env node
// Syncs all 38 rounds of 2026/27 J1 League fixtures & results from
// https://data.j-league.or.jp/SFMS01/ into data/fixtures.json.
//
// Usage:
//   node tools/sync-fixtures.mjs

import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchText, parseSfms01Fixtures } from './jleague-lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SFMS01_URL = 'https://data.j-league.or.jp/SFMS01/search?competition_years=2026&competition_frame_ids=1&tv_relay_station_name=';

async function main() {
  console.log('Fetching 2026/27 J1 League schedule from data.j-league.or.jp...');
  const html = await fetchText(SFMS01_URL);
  const allMatches = parseSfms01Fixtures(html);
  if (!allMatches.length) {
    throw new Error('No matches parsed from SFMS01');
  }

  const byGw = new Map();
  for (let gw = 1; gw <= 38; gw++) byGw.set(gw, []);
  for (const m of allMatches) {
    if (!byGw.has(m.gw)) byGw.set(m.gw, []);
    const { gw, ...rest } = m;
    byGw.get(gw).push(rest);
  }

  // Sort matches within each GW by kickoff time and compute GW deadline
  const gameweeks = [...byGw.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([gw, matches]) => {
      matches.sort((a, b) => (a.kickoff || '9999').localeCompare(b.kickoff || '9999'));
      const dated = matches.map(m => m.kickoff).filter(Boolean).sort();
      return {
        gw,
        ...(dated.length ? { deadline: dated[0] } : {}),
        matches,
      };
    });

  // Determine currentGameweek: the next round that has upcoming (scheduled) matches
  // after the latest fully/mostly played round.
  const nowMs = Date.now();
  let currentGameweek = 1;
  // Find the first GW whose earliest unplayed match is in the future (or any unplayed GW with >= 5 scheduled matches)
  const nextUpcoming = gameweeks.find(g => {
    const scheduled = g.matches.filter(m => m.status === 'scheduled');
    if (scheduled.length < 5) return false; // skip old rounds with 1-2 postponed matches
    return scheduled.some(m => !m.kickoff || Date.parse(m.kickoff) > nowMs - 6 * 3600_000);
  });
  if (nextUpcoming) {
    currentGameweek = nextUpcoming.gw;
  } else {
    const lastPlayed = [...gameweeks].reverse().find(g => g.matches.some(m => m.status === 'played'));
    currentGameweek = lastPlayed ? lastPlayed.gw : 1;
  }

  const playedCount = allMatches.filter(m => m.status === 'played').length;
  const out = {
    season: '2026/27',
    currentGameweek,
    updatedAt: new Date().toISOString(),
    source: 'https://data.j-league.or.jp/SFMS01/',
    gameweeks,
  };

  // Pretty compact formatting: one match per line so git diffs stay readable.
  const lines = [
    '{',
    ` "season": ${JSON.stringify(out.season)},`,
    ` "currentGameweek": ${out.currentGameweek},`,
    ` "updatedAt": ${JSON.stringify(out.updatedAt)},`,
    ` "source": ${JSON.stringify(out.source)},`,
    ' "gameweeks": [',
  ];
  gameweeks.forEach((g, gi) => {
    const comma = gi < gameweeks.length - 1 ? ',' : '';
    const dl = g.deadline ? `"deadline": ${JSON.stringify(g.deadline)}, ` : '';
    if (!g.matches.length) {
      lines.push(`  {"gw": ${g.gw}, ${dl}"matches": []}${comma}`);
    } else {
      lines.push(`  {"gw": ${g.gw}, ${dl}"matches": [`);
      g.matches.forEach((m, mi) => {
        const mc = mi < g.matches.length - 1 ? ',' : '';
        lines.push(`    ${JSON.stringify(m)}${mc}`);
      });
      lines.push(`  ]}${comma}`);
    }
  });
  lines.push(' ]');
  lines.push('}');

  writeFileSync(join(root, 'data', 'fixtures.json'), lines.join('\n') + '\n');
  console.log(`Wrote data/fixtures.json: ${allMatches.length} matches across ${gameweeks.length} GWs (${playedCount} played, currentGameweek=${currentGameweek}).`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
