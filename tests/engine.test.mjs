import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normName, eventMinute, buildPlayerMatcher } from '../tools/jleague-lib.mjs';

const require = createRequire(import.meta.url);
const E = require('../engine.js');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Build a synthetic 15-player pool for deterministic unit tests
const SAMPLE_PLAYERS = [
  { id: 'KAS-1', name: 'Tomoki Hayakawa', nameJa: '早川友基', club: 'KAS', position: 'GK', price: 10 },
  { id: 'MIT-1', name: 'Backup Keeper', nameJa: '控えGK', club: 'MIT', position: 'GK', price: 4 },
  { id: 'KAS-2', name: 'Koki Anzai', nameJa: '安西幸輝', club: 'KAS', position: 'DEF', price: 9 },
  { id: 'URA-2', name: 'Def Two', nameJa: 'DF2', club: 'URA', position: 'DEF', price: 6.5 },
  { id: 'FCT-3', name: 'Def Three', nameJa: 'DF3', club: 'FCT', position: 'DEF', price: 6.5 },
  { id: 'KOB-4', name: 'Def Four', nameJa: 'DF4', club: 'KOB', position: 'DEF', price: 4.5 },
  { id: 'MAC-5', name: 'Def Five', nameJa: 'DF5', club: 'MAC', position: 'DEF', price: 4.5 },
  { id: 'HIR-6', name: 'Mid One', nameJa: 'MF1', club: 'HIR', position: 'MID', price: 9.5 },
  { id: 'KAW-7', name: 'Mid Two', nameJa: 'MF2', club: 'KAW', position: 'MID', price: 7 },
  { id: 'YFM-8', name: 'Mid Three', nameJa: 'MF3', club: 'YFM', position: 'MID', price: 7 },
  { id: 'NAG-9', name: 'Mid Four', nameJa: 'MF4', club: 'NAG', position: 'MID', price: 5 },
  { id: 'GAM-10', name: 'Mid Five', nameJa: 'MF5', club: 'GAM', position: 'MID', price: 5 },
  { id: 'KAS-40', name: 'Yuma Suzuki', nameJa: '鈴木優磨', club: 'KAS', position: 'FWD', price: 14 },
  { id: 'KOB-10', name: 'Yuya Osako', nameJa: '大迫勇也', club: 'KOB', position: 'FWD', price: 10 },
  { id: 'CER-11', name: 'Bench Fwd', nameJa: 'FW3', club: 'CER', position: 'FWD', price: 4 },
  // Extra players for transfers
  { id: 'KSW-9', name: 'Transfer Fwd', nameJa: '移籍FW', club: 'KSW', position: 'FWD', price: 8 },
  { id: 'KSW-4', name: 'Transfer Def', nameJa: '移籍DF', club: 'KSW', position: 'DEF', price: 6 },
];
const byId = new Map(SAMPLE_PLAYERS.map(p => [p.id, p]));
const getPlayer = id => byId.get(id);
const hasPlayer = id => byId.has(id);

function makeConfirmedManager(id = 'm1', name = 'Alice') {
  const squad = SAMPLE_PLAYERS.slice(0, 15).map(p => p.id);
  const m = {
    id,
    name,
    squad: [...squad],
    confirmed: true,
    gwStartSquad: [...squad],
    picks: { starters: [], bench: [], captain: null, viceCaptain: null },
    history: {},
    updatedAt: '2026-12-07T00:00:00.000Z',
  };
  E.autoPick(m, getPlayer);
  return m;
}

test('playerPoints calculates all scoring events accurately', () => {
  // GK: 90m (+2), 1 goal (+6), CS (+4), 6 saves (+2), pen saved (+5), yellow (-1) = 18
  const gk = E.playerPoints(getPlayer('KAS-1'), {
    minutes: 90, goals: 1, assists: 0, cleanSheet: 1, saves: 6, yellow: 1, red: 0, ownGoal: 0, pensMissed: 0, pensSaved: 1,
  });
  assert.equal(gk.total, 18);
  assert.equal(gk.played, true);

  // DEF played 59m: no 60+ bonus, no CS even if flag=1 -> 1 pt
  const def59 = E.playerPoints(getPlayer('KAS-2'), {
    minutes: 59, goals: 0, assists: 0, cleanSheet: 1, saves: 0, yellow: 0, red: 0, ownGoal: 0, pensMissed: 0, pensSaved: 0,
  });
  assert.equal(def59.total, 1);

  // FWD: 90m (+2), 2 goals (+8), 1 assist (+3), pen missed (-2), own goal (-2), red (-3) = 6
  const fwd = E.playerPoints(getPlayer('KAS-40'), {
    minutes: 90, goals: 2, assists: 1, cleanSheet: 1, saves: 0, yellow: 0, red: 1, ownGoal: 1, pensMissed: 1, pensSaved: 0,
  });
  assert.equal(fwd.total, 6);

  // 0 minutes = 0 pts
  const dnp = E.playerPoints(getPlayer('KAS-40'), { minutes: 0, goals: 0 });
  assert.equal(dnp.total, 0);
  assert.equal(dnp.played, false);
});

test('autoPick assigns legal XI and distinct captain & vice-captain', () => {
  const m = makeConfirmedManager();
  assert.equal(m.picks.starters.length, 11);
  assert.equal(m.picks.bench.length, 4);
  assert.deepEqual(E.xiProblems(m.picks.starters, getPlayer), []);
  assert.ok(m.picks.captain);
  assert.ok(m.picks.viceCaptain);
  assert.notEqual(m.picks.captain, m.picks.viceCaptain);
});

test('scoreGw falls back to Vice-Captain when Captain does not play', () => {
  const m = makeConfirmedManager();
  m.picks.captain = 'KAS-40';
  m.picks.viceCaptain = 'KOB-10';
  const stats = {};
  for (const id of m.squad) stats[id] = { minutes: 90, goals: 0, assists: 0, cleanSheet: 0, saves: 0, yellow: 0, red: 0, ownGoal: 0, pensMissed: 0, pensSaved: 0 };
  stats['KAS-40'].minutes = 0; // captain DNP
  stats['KOB-10'].goals = 2;   // VC scores 2+8=10 -> 20 doubled

  const sc = E.scoreGw(m, 18, { 18: { stats } }, 18, getPlayer);
  assert.equal(sc.captainPlays, false);
  assert.equal(sc.captainSource, 'VC');
  assert.equal(sc.effectiveCaptain, 'KOB-10');
  const vcLine = sc.lines.find(l => l.id === 'KOB-10');
  assert.equal(vcLine.mult, 2);
  assert.equal(vcLine.points, 20);
  // Bench player came on for KAS-40
  assert.equal(sc.subs.length, 1);
  assert.equal(sc.subs[0].out, 'KAS-40');
});

test('autoSubs respects GK-only and minimum 3 DEF formation rule', () => {
  const picks = {
    starters: ['KAS-1', 'KAS-2', 'URA-2', 'FCT-3', 'HIR-6', 'KAW-7', 'YFM-8', 'NAG-9', 'GAM-10', 'KAS-40', 'KOB-10'], // 3-5-2
    bench: ['MIT-1', 'CER-11', 'KOB-4', 'MAC-5'], // GK, FWD, DEF, DEF
    captain: 'KAS-40',
    viceCaptain: 'KOB-10',
  };
  const stats = {};
  for (const id of [...picks.starters, ...picks.bench]) stats[id] = { minutes: 90 };
  stats['KAS-1'].minutes = 0; // GK DNP -> must be replaced by MIT-1
  stats['KAS-2'].minutes = 0; // DEF DNP in a 3-DEF line -> cannot take CER-11 (FWD), must skip to KOB-4 (DEF)

  const { xi, subs } = E.autoSubs(picks, stats, getPlayer);
  assert.deepEqual(E.xiProblems(xi, getPlayer), []);
  assert.deepEqual(subs, [
    { out: 'KAS-1', in: 'MIT-1' },
    { out: 'KAS-2', in: 'KOB-4' },
  ]);
});

test('fitNewPlayersIntoPicks never creates an illegal formation after transfers', () => {
  const m = makeConfirmedManager();
  // Set up a 3-5-2 XI
  m.picks.starters = ['KAS-1', 'KAS-2', 'URA-2', 'FCT-3', 'HIR-6', 'KAW-7', 'YFM-8', 'NAG-9', 'GAM-10', 'KAS-40', 'KOB-10'];
  m.picks.bench = ['MIT-1', 'KOB-4', 'MAC-5', 'CER-11'];

  // Remove starter DEF (KAS-2) and bench FWD (CER-11), then add Transfer Fwd first
  m.squad = m.squad.filter(id => id !== 'KAS-2' && id !== 'CER-11');
  m.picks.starters = m.picks.starters.filter(id => id !== 'KAS-2');
  m.picks.bench = m.picks.bench.filter(id => id !== 'CER-11');

  // Adding a 3rd FWD to starters would make 2 DEF + 5 MID + 3 FWD + 1 GK = 11 (illegal: only 2 DEF!)
  m.squad.push('KSW-9');
  E.fitNewPlayersIntoPicks(m, getPlayer);
  assert.equal(m.picks.starters.includes('KSW-9'), false, '3rd FWD must go to bench because 3rd DEF slot is required');
  assert.equal(m.picks.bench.includes('KSW-9'), true);

  // Now add Transfer Def -> should take the 11th starter spot for a valid 3-5-2!
  m.squad.push('KSW-4');
  E.fitNewPlayersIntoPicks(m, getPlayer);
  assert.equal(m.picks.starters.includes('KSW-4'), true);
  assert.deepEqual(E.xiProblems(m.picks.starters, getPlayer), []);
});

test('dropUnknownPlayers safely removes deleted IDs without crashing historical scoring', () => {
  const m = makeConfirmedManager();
  m.history[17] = { ...E.snapshot(m), starters: ['DELETED-99', ...m.picks.starters.slice(1)] };
  m.picks.captain = 'DELETED-99';
  m.squad.push('DELETED-99');

  E.dropUnknownPlayers({ managers: [m] }, hasPlayer, getPlayer);
  assert.equal(m.squad.includes('DELETED-99'), false);
  assert.notEqual(m.picks.captain, 'DELETED-99');

  // Historical GW scoring still succeeds via fallbackPlayer
  const sc = E.scoreGw(m, 17, { 17: { stats: { 'KAS-40': { minutes: 90, goals: 1 } } } }, 18, getPlayer);
  assert.ok(sc);
  assert.ok(sc.total >= 6);
});

test('Discord per-manager share codes round-trip, extract multiple codes from chat, and protect newer timestamps', () => {
  const alice = makeConfirmedManager('m-alice', 'Alice');
  const bob = makeConfirmedManager('m-bob', 'Bob');
  bob.updatedAt = '2026-12-07T02:00:00.000Z';

  const discordChat = [
    'Alice: here is my GW19 squad!',
    E.formatManagerForDiscord(alice, 19, getPlayer, () => 'v KOB (H)'),
    '',
    'Bob: locked mine in too',
    E.formatManagerForDiscord(bob, 19, getPlayer, () => 'v FCT (A)'),
  ].join('\n');

  const { payloads, invalidCount } = E.decodeManagerCodes(discordChat);
  assert.equal(invalidCount, 0);
  assert.equal(payloads.length, 2);

  const localState = { currentGw: 19, managers: [alice], results: {} };
  // Merge Bob -> added without clobbering Alice
  const rBob = E.mergeManagerPayload(localState, payloads[1], hasPlayer, getPlayer);
  assert.equal(rBob.status, 'added');
  assert.equal(localState.managers.length, 2);

  // Older timestamp for Bob should return 'older' instead of silently overwriting
  const olderBobPayload = { ...payloads[1], updatedAt: '2026-12-07T01:00:00.000Z' };
  const rOld = E.mergeManagerPayload(localState, olderBobPayload, hasPlayer, getPlayer);
  assert.equal(rOld.status, 'older');
});

test('formatDiscordRecap outputs table, rank deltas, and awards', () => {
  const alice = makeConfirmedManager('m-a', 'Alice');
  const bob = makeConfirmedManager('m-b', 'Bob');
  alice.picks.captain = 'KAS-40';
  bob.picks.captain = 'KOB-10';
  alice.history[17] = E.snapshot(alice);
  bob.history[17] = E.snapshot(bob);
  alice.history[18] = E.snapshot(alice);
  bob.history[18] = E.snapshot(bob);

  const state = {
    currentGw: 19,
    managers: [alice, bob],
    results: {
      17: { stats: { 'KOB-10': { minutes: 90, goals: 2 }, 'KAS-40': { minutes: 90 } } },
      18: { stats: { 'KAS-40': { minutes: 90, goals: 3 }, 'KOB-10': { minutes: 90 } } },
    },
  };
  const recap = E.formatDiscordRecap(state, 18, getPlayer);
  assert.match(recap, /GW18 Recap/);
  assert.match(recap, /Alice/);
  assert.match(recap, /Bob/);
  assert.match(recap, /Top Captain/);
  assert.match(recap, /J1 Star of GW18/);
});

test('computePlayerSeasonStats aggregates total points, form, and ownership', () => {
  const m = makeConfirmedManager();
  const gwStats = {
    16: { 'KAS-40': { minutes: 90, goals: 1, assists: 0 } }, // 6 pts
    17: { 'KAS-40': { minutes: 90, goals: 0, assists: 1 } }, // 5 pts
    18: { 'KAS-40': { minutes: 90, goals: 2, assists: 0 } }, // 10 pts
  };
  const map = E.computePlayerSeasonStats(SAMPLE_PLAYERS, gwStats, [m]);
  const yuma = map.get('KAS-40');
  assert.equal(yuma.totalPts, 21);
  assert.equal(yuma.form, 7);
  assert.equal(yuma.goals, 3);
  assert.equal(yuma.assists, 1);
  assert.equal(yuma.ownershipPct, 100);
});

test('jleague-lib kanji normalization and live data files integrity', () => {
  assert.equal(normName('髙橋 壱晟'), normName('高橋壱晟'));
  assert.equal(eventMinute({ period: '前半', time: 42 }), 42);
  assert.equal(eventMinute({ period: '後半', time: 0 }), 45);
  assert.equal(eventMinute({ period: '後半', time: 45, extraTime: 4 }), 90);

  // Verify live data files load cleanly and have valid structure
  const playersData = JSON.parse(readFileSync(join(root, 'data', 'players.json'), 'utf8'));
  const fixturesData = JSON.parse(readFileSync(join(root, 'data', 'fixtures.json'), 'utf8'));
  const statsIndex = JSON.parse(readFileSync(join(root, 'data', 'stats_index.json'), 'utf8'));

  assert.equal(playersData.clubs.length, 20);
  assert.ok(playersData.players.length >= 600);
  assert.equal(fixturesData.gameweeks.length, 38);
  assert.ok(statsIndex.availableGws.length >= 3);

  const realById = new Map(playersData.players.map(p => [p.id, p]));
  for (const gw of statsIndex.availableGws) {
    const csv = readFileSync(join(root, 'data', `stats_gw${gw}.csv`), 'utf8');
    const parsed = E.parseStats(csv, id => realById.has(id));
    assert.equal(parsed.unknown.length, 0, `GW${gw} stats CSV should have 0 unknown IDs`);
    assert.ok(Object.keys(parsed.stats).length > 150, `GW${gw} stats CSV should have >150 players`);
  }

  // Verify matcher finds a player with variant kanji
  const matcher = buildPlayerMatcher(playersData.players);
  const hit = matcher({ club: 'KOB', number: 17, nameJa: '髙橋 壱晟' });
  assert.ok(hit, 'Should match Kobe #17 Takahashi with variant kanji');
});
