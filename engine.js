'use strict';

// Pure game rules, scoring, season stats, and Discord sync helpers.
// Loaded as a classic script in the browser (window.J1Engine) and importable in Node tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.J1Engine = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const BUDGET = 100;
  const SQUAD_SIZE = 15;
  const SQUAD_SLOTS = { GK: 2, DEF: 5, MID: 5, FWD: 3 };
  const MAX_PER_CLUB = 3;
  const XI_LIMITS = { GK: [1, 1], DEF: [3, 5], MID: [2, 5], FWD: [1, 3] };
  const MAX_MANAGERS = 8;
  const TRANSFER_HIT = 4;
  const MAX_GW = 38;
  const POSITIONS = ['GK', 'DEF', 'MID', 'FWD'];
  const SHARE_PREFIX = 'J1F1:';

  const SCORING = {
    played: 1,        // 1-59 minutes
    played60: 2,      // 60+ minutes
    goal: { GK: 6, DEF: 6, MID: 5, FWD: 4 },
    assist: 3,
    cleanSheet: { GK: 4, DEF: 4, MID: 1, FWD: 0 }, // needs 60+ minutes
    savesPerPoint: 3, // GK only
    yellow: -1,
    red: -3,
    ownGoal: -2,
    penMissed: -2,
    penSaved: 5,
  };

  // Stats CSV columns, with the header spellings we accept for each.
  const STAT_COLUMNS = {
    id: ['playerid', 'id', 'player'],
    minutes: ['minutes', 'mins', 'min'],
    goals: ['goals', 'goal', 'g'],
    assists: ['assists', 'assist', 'a'],
    cleanSheet: ['cleansheet', 'cleansheets', 'cs'],
    saves: ['saves', 'save'],
    yellow: ['yellow', 'yellows', 'yellowcard', 'yellowcards', 'yc'],
    red: ['red', 'reds', 'redcard', 'redcards', 'rc'],
    ownGoal: ['owngoal', 'owngoals', 'og'],
    pensMissed: ['pensmissed', 'penmissed', 'penaltiesmissed', 'penaltymissed'],
    pensSaved: ['penssaved', 'pensaved', 'penaltiessaved', 'penaltysaved'],
  };
  const STAT_HEADER = 'playerId,minutes,goals,assists,cleanSheet,saves,yellow,red,ownGoal,pensMissed,pensSaved';

  const round1 = n => Math.round(n * 10) / 10;
  const money = n => Number(n || 0).toFixed(1);
  const signed = n => (n > 0 ? `+${n}` : String(n));

  function shortName(p) {
    const parts = String(p.name || '').split(' ');
    return parts.length > 1 && !/^(Kim|Lee|Park|Cha|Oh|Eom|Yun|Na|Ko|Zhang)$/.test(parts[0])
      ? parts.slice(1).join(' ')
      : p.name;
  }

  function fallbackPlayer(id) {
    const club = String(id || '').split('-')[0] || '???';
    return { id, name: String(id), nameJa: '', club, position: 'MID', price: 0, status: 'unknown', verified: false };
  }

  function safePlayer(getPlayer, id) {
    return getPlayer(id) || fallbackPlayer(id);
  }

  function countBy(ids, key, getPlayer) {
    return ids.reduce((acc, id) => {
      const k = safePlayer(getPlayer, id)[key];
      acc[k] = (acc[k] || 0) + 1;
      return acc;
    }, {});
  }

  function squadCost(m, getPlayer) {
    return round1(m.squad.reduce((sum, id) => sum + safePlayer(getPlayer, id).price, 0));
  }

  function bank(m, getPlayer) {
    return round1(BUDGET - squadCost(m, getPlayer));
  }

  function transfersMade(m) {
    if (!m.confirmed || !m.gwStartSquad) return 0;
    return m.squad.filter(id => !m.gwStartSquad.includes(id)).length;
  }

  function transferHit(m) {
    return Math.max(0, transfersMade(m) - 1) * TRANSFER_HIT;
  }

  function addBlocker(m, p, getPlayer) {
    if (m.squad.includes(p.id)) return 'In squad';
    if (m.squad.length >= SQUAD_SIZE) return 'Squad full';
    if ((countBy(m.squad, 'position', getPlayer)[p.position] || 0) >= SQUAD_SLOTS[p.position]) return `${p.position} full`;
    if ((countBy(m.squad, 'club', getPlayer)[p.club] || 0) >= MAX_PER_CLUB) return `3 from ${p.club}`;
    if (p.price > bank(m, getPlayer) + 1e-9) return 'Too expensive';
    return '';
  }

  function xiProblems(starters, getPlayer) {
    const problems = [];
    if (starters.length !== 11) problems.push(`Pick 11 starters (now ${starters.length})`);
    const c = countBy(starters, 'position', getPlayer);
    for (const pos of POSITIONS) {
      const [min, max] = XI_LIMITS[pos];
      const n = c[pos] || 0;
      if (n < min || n > max) problems.push(`${pos}: ${min === max ? min : `${min}–${max}`} needed (now ${n})`);
    }
    return problems;
  }

  // Returns true if a partial starters array can still reach a legal 11-player formation.
  function canCompleteXi(starters, getPlayer) {
    if (starters.length > 11) return false;
    const c = countBy(starters, 'position', getPlayer);
    let minRemaining = 0;
    for (const pos of POSITIONS) {
      const [min, max] = XI_LIMITS[pos];
      const n = c[pos] || 0;
      if (n > max) return false;
      if (n < min) minRemaining += (min - n);
    }
    return minRemaining <= (11 - starters.length);
  }

  function formation(starters, getPlayer) {
    const c = countBy(starters, 'position', getPlayer);
    return `${c.DEF || 0}-${c.MID || 0}-${c.FWD || 0}`;
  }

  // Most expensive outfield starter (optionally excluding an ID, e.g. for vice-captain).
  function defaultCaptain(starters, getPlayer, excludeId = null) {
    const pool = starters.filter(id => id !== excludeId);
    return [...pool]
      .sort((a, b) => safePlayer(getPlayer, b).price - safePlayer(getPlayer, a).price)
      .find(id => safePlayer(getPlayer, id).position !== 'GK') || pool[0] || null;
  }

  function ensureCaptains(picks, getPlayer) {
    if (!picks.starters.includes(picks.captain)) {
      picks.captain = defaultCaptain(picks.starters, getPlayer);
    }
    if (!picks.starters.includes(picks.viceCaptain) || picks.viceCaptain === picks.captain) {
      picks.viceCaptain = defaultCaptain(picks.starters, getPlayer, picks.captain);
    }
  }

  function autoPick(m, getPlayer) {
    const byPrice = [...m.squad].sort((a, b) => safePlayer(getPlayer, b).price - safePlayer(getPlayer, a).price);
    const starters = [];
    const c = { GK: 0, DEF: 0, MID: 0, FWD: 0 };
    const take = id => { starters.push(id); c[safePlayer(getPlayer, id).position]++; };
    for (const pos of POSITIONS) {
      byPrice.filter(id => safePlayer(getPlayer, id).position === pos).slice(0, XI_LIMITS[pos][0]).forEach(take);
    }
    for (const id of byPrice) {
      if (starters.length === 11) break;
      const pos = safePlayer(getPlayer, id).position;
      if (!starters.includes(id) && c[pos] < XI_LIMITS[pos][1]) take(id);
    }
    const bench = byPrice.filter(id => !starters.includes(id))
      .sort((a, b) => (safePlayer(getPlayer, a).position === 'GK' ? -1 : 0) - (safePlayer(getPlayer, b).position === 'GK' ? -1 : 0));
    const captain = defaultCaptain(starters, getPlayer);
    const viceCaptain = defaultCaptain(starters, getPlayer, captain);
    m.picks = { starters, bench, captain, viceCaptain };
  }

  function fitNewPlayersIntoPicks(m, getPlayer) {
    if (!m.confirmed) return;
    const placed = new Set([...m.picks.starters, ...m.picks.bench]);
    for (const id of m.squad) {
      if (placed.has(id)) continue;
      const trial = [...m.picks.starters, id];
      if (canCompleteXi(trial, getPlayer)) m.picks.starters.push(id);
      else m.picks.bench.push(id);
    }
    // If starters still has < 11 and bench has a legal candidate, promote automatically when squad is full
    if (m.squad.length === SQUAD_SIZE && m.picks.starters.length < 11) {
      for (const b of [...m.picks.bench]) {
        if (m.picks.starters.length === 11) break;
        const trial = [...m.picks.starters, b];
        if (canCompleteXi(trial, getPlayer)) {
          m.picks.starters.push(b);
          m.picks.bench = m.picks.bench.filter(x => x !== b);
        }
      }
    }
    ensureCaptains(m.picks, getPlayer);
  }

  function dropUnknownPlayers(s, hasPlayer, getPlayer) {
    for (const m of (s.managers || [])) {
      m.squad = (m.squad || []).filter(id => hasPlayer(id));
      if (!m.picks) m.picks = { starters: [], bench: [], captain: null, viceCaptain: null };
      m.picks.starters = (m.picks.starters || []).filter(id => hasPlayer(id));
      m.picks.bench = (m.picks.bench || []).filter(id => hasPlayer(id));
      if (m.picks.captain && !hasPlayer(m.picks.captain)) m.picks.captain = null;
      if (m.picks.viceCaptain && !hasPlayer(m.picks.viceCaptain)) m.picks.viceCaptain = null;
      if (Array.isArray(m.gwStartSquad)) {
        m.gwStartSquad = m.gwStartSquad.filter(id => hasPlayer(id));
      }
      if (getPlayer) ensureCaptains(m.picks, getPlayer);
    }
    return s;
  }

  function snapshot(m) {
    return {
      squad: [...m.squad],
      starters: [...m.picks.starters],
      bench: [...m.picks.bench],
      captain: m.picks.captain,
      viceCaptain: m.picks.viceCaptain || null,
      transfers: transfersMade(m),
      hit: transferHit(m),
    };
  }

  // ---------- Scoring ----------

  function playerPoints(p, s) {
    const parts = [];
    if (!s || !(s.minutes > 0)) return { total: 0, parts, played: false };
    const add = (label, pts) => { if (pts) parts.push([label, pts]); };
    add(s.minutes >= 60 ? '60+ mins' : `${s.minutes} mins`, s.minutes >= 60 ? SCORING.played60 : SCORING.played);
    add(`Goal ×${s.goals}`, (s.goals || 0) * SCORING.goal[p.position]);
    add(`Assist ×${s.assists}`, (s.assists || 0) * SCORING.assist);
    if (s.cleanSheet && s.minutes >= 60) add('Clean sheet', SCORING.cleanSheet[p.position]);
    if (p.position === 'GK') add(`${s.saves} saves`, Math.floor((s.saves || 0) / SCORING.savesPerPoint));
    add('Yellow', (s.yellow || 0) * SCORING.yellow);
    add('Red', (s.red || 0) * SCORING.red);
    add(`Own goal ×${s.ownGoal}`, (s.ownGoal || 0) * SCORING.ownGoal);
    add(`Pen missed ×${s.pensMissed}`, (s.pensMissed || 0) * SCORING.penMissed);
    add(`Pen saved ×${s.pensSaved}`, (s.pensSaved || 0) * SCORING.penSaved);
    return { total: parts.reduce((t, [, v]) => t + v, 0), parts, played: true };
  }

  const minutesIn = (stats, id) => (stats && stats[id] ? stats[id].minutes : 0);

  function autoSubs(picks, stats, getPlayer) {
    const xi = [...(picks.starters || [])];
    const benchList = picks.bench || [];
    const used = new Set();
    const subs = [];
    xi.forEach((id, i) => {
      if (minutesIn(stats, id) > 0) return;
      for (const b of benchList) {
        if (used.has(b) || minutesIn(stats, b) === 0) continue;
        const goalkeeperSwap = safePlayer(getPlayer, id).position === 'GK';
        if (goalkeeperSwap !== (safePlayer(getPlayer, b).position === 'GK')) continue;
        const trial = xi.map((x, k) => (k === i ? b : x));
        if (!goalkeeperSwap && xiProblems(trial, getPlayer).length && !xiProblems(xi, getPlayer).length) continue;
        xi[i] = b;
        used.add(b);
        subs.push({ out: id, in: b });
        break;
      }
    });
    return { xi, subs, unused: benchList.filter(b => !used.has(b)) };
  }

  function picksForGw(m, gw, currentGw) {
    if (m.history && m.history[gw]) return m.history[gw];
    if (gw === currentGw && m.confirmed) return snapshot(m);
    return null;
  }

  function scoreGw(m, gw, results, currentGw, getPlayer) {
    const result = results[gw];
    const picks = picksForGw(m, gw, currentGw);
    if (!result || !picks) return null;
    const { xi, subs, unused } = autoSubs(picks, result.stats, getPlayer);

    const captainPlays = Boolean(picks.captain) && xi.includes(picks.captain) && minutesIn(result.stats, picks.captain) > 0;
    const vicePlays = Boolean(picks.viceCaptain) && xi.includes(picks.viceCaptain) && minutesIn(result.stats, picks.viceCaptain) > 0;
    const effectiveCaptain = captainPlays ? picks.captain : (vicePlays ? picks.viceCaptain : null);
    const captainSource = captainPlays ? 'C' : (vicePlays ? 'VC' : 'none');

    const line = (id, counts) => {
      const pts = playerPoints(safePlayer(getPlayer, id), result.stats[id]);
      const mult = counts && effectiveCaptain && id === effectiveCaptain ? 2 : 1;
      return { id, ...pts, mult, points: counts ? pts.total * mult : 0 };
    };
    const lines = xi.map(id => line(id, true));
    const bench = unused.map(id => line(id, false));
    const gross = lines.reduce((t, l) => t + l.points, 0);
    const hit = picks.hit || 0;
    return {
      lines,
      bench,
      subs,
      captain: picks.captain,
      viceCaptain: picks.viceCaptain || null,
      effectiveCaptain,
      captainPlays,
      captainSource,
      hit,
      gross,
      total: gross - hit,
    };
  }

  // ---------- CSV parsing ----------

  function parseCsv(text) {
    const rows = [];
    let row = [], field = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
        else if (c === '"') quoted = false;
        else field += c;
      } else if (c === '"') quoted = true;
      else if (c === ',' || c === '\t') { row.push(field); field = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(field); field = '';
        if (row.some(v => v.trim())) rows.push(row);
        row = [];
      } else field += c;
    }
    row.push(field);
    if (row.some(v => v.trim())) rows.push(row);
    return rows.map(r => r.map(v => v.trim()));
  }

  function parseStats(text, hasPlayer) {
    const rows = parseCsv(String(text || '').replace(/^\uFEFF/, ''));
    if (!rows.length) throw new Error('No rows found');
    const header = rows.shift().map(h => h.toLowerCase().replace(/[^a-z]/g, ''));
    const col = {};
    for (const [key, names] of Object.entries(STAT_COLUMNS)) {
      col[key] = header.findIndex(h => names.includes(h));
    }
    if (col.id < 0 || col.minutes < 0) throw new Error('Header needs at least playerId and minutes');
    const num = (r, key) => {
      if (col[key] < 0) return 0;
      const v = (r[col[key]] || '').toLowerCase();
      if (['true', 'yes', 'y'].includes(v)) return 1;
      return Math.max(0, parseInt(v, 10) || 0);
    };
    const stats = {}, unknown = [];
    for (const r of rows) {
      const id = r[col.id];
      if (!id) continue;
      if (!hasPlayer(id)) { unknown.push(id); continue; }
      stats[id] = Object.fromEntries(
        Object.keys(STAT_COLUMNS).filter(k => k !== 'id').map(k => [k, num(r, k)])
      );
    }
    return { stats, unknown };
  }

  // ---------- Season player aggregates (from all published + local GW stats) ----------

  function computePlayerSeasonStats(players, gwStatsByGw, managers) {
    const gws = Object.keys(gwStatsByGw || {}).map(Number).filter(n => !Number.isNaN(n)).sort((a, b) => a - b);
    const recentGws = gws.slice(-3);

    const ownershipCounts = new Map();
    const totalManagers = (managers || []).filter(m => m.squad && m.squad.length > 0).length;
    for (const m of (managers || [])) {
      for (const id of (m.squad || [])) {
        ownershipCounts.set(id, (ownershipCounts.get(id) || 0) + 1);
      }
    }

    const out = new Map();
    for (const p of players) {
      let totalPts = 0;
      let appearances = 0;
      let minutes = 0;
      let goals = 0;
      let assists = 0;
      let cleanSheets = 0;
      let saves = 0;
      let yellow = 0;
      let red = 0;
      let ownGoals = 0;
      let pensMissed = 0;
      let pensSaved = 0;
      let recentPts = 0;
      const byGw = [];

      for (const gw of gws) {
        const s = gwStatsByGw[gw]?.[p.id];
        const pts = playerPoints(p, s);
        if (pts.played) {
          appearances++;
          minutes += s.minutes || 0;
          goals += s.goals || 0;
          assists += s.assists || 0;
          if (s.cleanSheet && s.minutes >= 60) cleanSheets++;
          saves += s.saves || 0;
          yellow += s.yellow || 0;
          red += s.red || 0;
          ownGoals += s.ownGoal || 0;
          pensMissed += s.pensMissed || 0;
          pensSaved += s.pensSaved || 0;
          totalPts += pts.total;
          if (recentGws.includes(gw)) recentPts += pts.total;
          byGw.push({ gw, pts: pts.total, stats: s, parts: pts.parts });
        } else {
          byGw.push({ gw, pts: 0, stats: null, parts: [] });
        }
      }

      const form = recentGws.length ? round1(recentPts / recentGws.length) : 0;
      const ppm = p.price > 0 ? round1(totalPts / p.price) : 0;
      const ownedBy = ownershipCounts.get(p.id) || 0;
      const ownershipPct = totalManagers ? Math.round((ownedBy / totalManagers) * 100) : 0;

      out.set(p.id, {
        totalPts,
        form,
        ppm,
        appearances,
        minutes,
        goals,
        assists,
        cleanSheets,
        saves,
        yellow,
        red,
        ownGoals,
        pensMissed,
        pensSaved,
        ownedBy,
        ownershipPct,
        gwsTracked: gws.length,
        byGw,
      });
    }
    return out;
  }

  // ---------- Base64URL UTF-8 helpers (works in Browser + Node) ----------

  function utf8ToBase64Url(str) {
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(str, 'utf8').toString('base64url');
    }
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function base64UrlToUtf8(b64) {
    const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
    const std = b64.replace(/-/g, '+').replace(/_/g, '/') + pad;
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(std, 'base64').toString('utf8');
    }
    const bin = atob(std);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  // ---------- Per-manager Discord share codes ----------

  function encodeManagerCode(m, currentGw) {
    const payload = {
      v: 1,
      gw: currentGw,
      updatedAt: m.updatedAt || new Date().toISOString(),
      m: {
        id: m.id,
        name: m.name,
        squad: m.squad,
        confirmed: Boolean(m.confirmed),
        gwStartSquad: m.gwStartSquad || null,
        picks: {
          starters: m.picks?.starters || [],
          bench: m.picks?.bench || [],
          captain: m.picks?.captain || null,
          viceCaptain: m.picks?.viceCaptain || null,
        },
        history: m.history || {},
        updatedAt: m.updatedAt || new Date().toISOString(),
      },
    };
    return SHARE_PREFIX + utf8ToBase64Url(JSON.stringify(payload));
  }

  function decodeManagerCodes(text) {
    const raw = String(text || '');
    const tokens = [...raw.matchAll(/J1F1:([A-Za-z0-9_-]+)/g)].map(m => m[1]);
    const payloads = [];
    let invalidCount = 0;
    for (const tok of tokens) {
      try {
        const obj = JSON.parse(base64UrlToUtf8(tok));
        if (!obj || obj.v !== 1 || !obj.m || !obj.m.id || !obj.m.name || !Array.isArray(obj.m.squad)) {
          invalidCount++;
          continue;
        }
        payloads.push(obj);
      } catch {
        invalidCount++;
      }
    }
    return { payloads, invalidCount };
  }

  // Merge a single decoded manager payload into state without clobbering other managers.
  // Returns { status: 'added' | 'updated' | 'older' | 'full', managerName }.
  function mergeManagerPayload(state, payload, hasPlayer, getPlayer, { force = false } = {}) {
    const incoming = JSON.parse(JSON.stringify(payload.m));
    incoming.updatedAt = payload.updatedAt || incoming.updatedAt || new Date().toISOString();
    dropUnknownPlayers({ managers: [incoming] }, hasPlayer, getPlayer);

    const idx = state.managers.findIndex(x => x.id === incoming.id);
    if (idx >= 0) {
      const existing = state.managers[idx];
      if (!force && existing.updatedAt && incoming.updatedAt && existing.updatedAt > incoming.updatedAt) {
        return { status: 'older', managerName: incoming.name };
      }
      // Preserve any local history GWs the incoming copy doesn't have, while taking newer incoming GWs
      incoming.history = { ...(existing.history || {}), ...(incoming.history || {}) };
      state.managers[idx] = incoming;
      return { status: 'updated', managerName: incoming.name };
    }
    if (state.managers.length >= MAX_MANAGERS) {
      return { status: 'full', managerName: incoming.name };
    }
    state.managers.push(incoming);
    return { status: 'added', managerName: incoming.name };
  }

  // ---------- Discord text formatters ----------

  function formatManagerForDiscord(m, currentGw, getPlayer, fixtureTextFn) {
    const code = encodeManagerCode(m, currentGw);
    if (!m.confirmed) {
      return `**${m.name}** — GW${currentGw} (${m.squad.length}/${SQUAD_SIZE} picked)\n\`${code}\``;
    }
    const { starters, bench, captain, viceCaptain } = m.picks;
    const fmt = formation(starters, getPlayer);
    const byPos = pos => starters
      .filter(id => safePlayer(getPlayer, id).position === pos)
      .map(id => {
        const p = safePlayer(getPlayer, id);
        const tag = id === captain ? ' (C)' : id === viceCaptain ? ' (VC)' : '';
        return `${shortName(p)}${tag}`;
      })
      .join(', ');

    const benchStr = bench.map((id, i) => `${i + 1}. ${shortName(safePlayer(getPlayer, id))}`).join(' · ');
    const hit = transferHit(m);
    const trStr = `${transfersMade(m)} transfer${transfersMade(m) === 1 ? '' : 's'}${hit ? ` (−${hit} pts)` : ''}`;

    return [
      `⚽ **${m.name}** — GW${currentGw} (${fmt}) | ${trStr}`,
      `GK: ${byPos('GK')}`,
      `DEF: ${byPos('DEF')}`,
      `MID: ${byPos('MID')}`,
      `FWD: ${byPos('FWD')}`,
      `Bench: ${benchStr}`,
      `Sync code: \`${code}\``,
    ].join('\n');
  }

  function formatDiscordRecap(state, gw, getPlayer) {
    const scoredGws = Object.keys(state.results || {}).map(Number).sort((a, b) => a - b);
    const upTo = scoredGws.filter(g => g <= gw);
    const prevGws = scoredGws.filter(g => g < gw);

    const totalFor = (m, gwList) => gwList.reduce((sum, g) => sum + (scoreGw(m, g, state.results, state.currentGw, getPlayer)?.total || 0), 0);

    const prevRanks = new Map();
    if (prevGws.length) {
      [...state.managers]
        .map(m => ({ id: m.id, pts: totalFor(m, prevGws) }))
        .sort((a, b) => b.pts - a.pts)
        .forEach((r, i) => prevRanks.set(r.id, i + 1));
    }

    const rows = state.managers
      .map(m => {
        const sc = scoreGw(m, gw, state.results, state.currentGw, getPlayer);
        return {
          m,
          sc,
          gwPts: sc ? sc.total : null,
          total: totalFor(m, upTo),
        };
      })
      .sort((a, b) => b.total - a.total || (b.gwPts ?? -999) - (a.gwPts ?? -999));

    const nameWidth = Math.min(18, Math.max(7, ...rows.map(r => r.m.name.length)));
    const pad = (s, n) => String(s).slice(0, n).padEnd(n, ' ');
    const padL = (s, n) => String(s).padStart(n, ' ');

    const tableLines = [
      `#  Mv ${pad('Manager', nameWidth)}  ${padL(`GW${gw}`, 4)}  ${padL('Tot', 4)}`,
      '-'.repeat(nameWidth + 18),
    ];
    rows.forEach((r, i) => {
      const rank = i + 1;
      let mv = '· ';
      if (prevRanks.has(r.m.id)) {
        const diff = prevRanks.get(r.m.id) - rank;
        mv = diff > 0 ? `▲${diff}` : diff < 0 ? `▼${Math.abs(diff)}` : '· ';
      }
      tableLines.push(
        `${padL(rank, 2)} ${pad(mv, 2)} ${pad(r.m.name, nameWidth)}  ${padL(r.gwPts ?? '–', 4)}  ${padL(r.total, 4)}`
      );
    });

    const awards = [];
    const playedRows = rows.filter(r => r.sc);
    if (playedRows.length) {
      const gwBest = [...playedRows].sort((a, b) => b.sc.total - a.sc.total)[0];
      awards.push(`🏆 **GW${gw} Winner:** ${gwBest.m.name} (${gwBest.sc.total} pts)`);

      // Best captain haul
      const capHauls = playedRows
        .map(r => {
          const capLine = r.sc.lines.find(l => l.id === r.sc.effectiveCaptain);
          return capLine ? { manager: r.m.name, player: safePlayer(getPlayer, capLine.id), pts: capLine.points, src: r.sc.captainSource } : null;
        })
        .filter(Boolean)
        .sort((a, b) => b.pts - a.pts);
      if (capHauls.length && capHauls[0].pts > 0) {
        const top = capHauls[0];
        awards.push(`©️ **Top Captain:** ${top.player.name} (${top.pts} pts${top.src === 'VC' ? ' via VC' : ''}) — ${top.manager}`);
      }

      // Top scoring individual player across the GW stats
      const resStats = state.results[gw]?.stats || {};
      const topStar = Object.keys(resStats)
        .map(id => {
          const p = safePlayer(getPlayer, id);
          return { p, pts: playerPoints(p, resStats[id]).total };
        })
        .sort((a, b) => b.pts - a.pts)[0];
      if (topStar && topStar.pts > 0) {
        awards.push(`⭐ **J1 Star of GW${gw}:** ${topStar.p.name} (${topStar.p.club}) — ${topStar.pts} pts`);
      }

      // Transfer hits taken
      const hits = playedRows.filter(r => r.sc.hit > 0).map(r => `${r.m.name} (−${r.sc.hit})`);
      if (hits.length) awards.push(`💸 **Transfer Hits:** ${hits.join(', ')}`);
    }

    return [
      `⚽ **J1 Fantasy 26/27 — GW${gw} Recap**`,
      '```',
      ...tableLines,
      '```',
      ...awards,
    ].join('\n');
  }

  return {
    BUDGET,
    SQUAD_SIZE,
    SQUAD_SLOTS,
    MAX_PER_CLUB,
    XI_LIMITS,
    MAX_MANAGERS,
    TRANSFER_HIT,
    MAX_GW,
    POSITIONS,
    SCORING,
    STAT_COLUMNS,
    STAT_HEADER,
    SHARE_PREFIX,
    round1,
    money,
    signed,
    shortName,
    fallbackPlayer,
    safePlayer,
    countBy,
    squadCost,
    bank,
    transfersMade,
    transferHit,
    addBlocker,
    xiProblems,
    canCompleteXi,
    formation,
    defaultCaptain,
    ensureCaptains,
    autoPick,
    fitNewPlayersIntoPicks,
    dropUnknownPlayers,
    snapshot,
    playerPoints,
    minutesIn,
    autoSubs,
    picksForGw,
    scoreGw,
    parseCsv,
    parseStats,
    computePlayerSeasonStats,
    encodeManagerCode,
    decodeManagerCodes,
    mergeManagerPayload,
    formatManagerForDiscord,
    formatDiscordRecap,
  };
});
