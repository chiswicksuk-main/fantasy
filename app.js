'use strict';

const E = window.J1Engine;
const {
  BUDGET, SQUAD_SIZE, SQUAD_SLOTS, MAX_MANAGERS, TRANSFER_HIT, MAX_GW, POSITIONS, STAT_HEADER,
  money, signed, shortName,
} = E;

const STORE_KEY = 'j1-fantasy.v1';

// ---------- Data (read-only, from data/*.json & published stats_gwN.csv) ----------

const DATA = {
  players: [],
  clubs: [],
  byId: new Map(),
  clubById: new Map(),
  fixtures: { gameweeks: [] },
  statsIndex: { availableGws: [], gwMeta: {} },
  publishedStats: {}, // gw -> { playerId -> statObj }
  seasonStats: new Map(), // playerId -> computed totals/form/ownership
};

const player = id => E.safePlayer(x => DATA.byId.get(x), id);
const hasPlayer = id => DATA.byId.has(id);

async function loadData() {
  const [players, fixtures] = await Promise.all([
    fetch('data/players.json', { cache: 'no-cache' }).then(r => r.json()),
    fetch('data/fixtures.json', { cache: 'no-cache' }).then(r => r.json()),
  ]);
  DATA.players = players.players;
  DATA.clubs = players.clubs;
  DATA.fixtures = fixtures;
  DATA.byId.clear();
  DATA.clubById.clear();
  for (const p of DATA.players) DATA.byId.set(p.id, p);
  for (const c of DATA.clubs) DATA.clubById.set(c.id, c);
}

async function syncPublishedStats({ silent = true } = {}) {
  let index;
  try {
    const res = await fetch('data/stats_index.json', { cache: 'no-cache' });
    if (!res.ok) return 0;
    index = await res.json();
  } catch {
    return 0;
  }
  DATA.statsIndex = index || { availableGws: [], gwMeta: {} };
  const gws = Array.isArray(index.availableGws) ? index.availableGws : [];
  let loadedCount = 0;

  await Promise.all(gws.map(async gw => {
    try {
      const res = await fetch(`data/stats_gw${gw}.csv`, { cache: 'no-cache' });
      if (!res.ok) return;
      const text = await res.text();
      const parsed = E.parseStats(text, hasPlayer);
      if (!Object.keys(parsed.stats).length) return;
      DATA.publishedStats[gw] = parsed.stats;
      loadedCount++;

      // Auto-populate league results for GWs where any manager has a frozen history snapshot
      // OR for currentGw if all matches in that GW are played and no local result exists yet.
      if (state) {
        const meta = index.gwMeta?.[gw];
        const anyHistory = state.managers.some(m => m.history && m.history[gw]);
        const isCompleteCurrent = gw === state.currentGw && meta && meta.total > 0 && meta.played >= meta.total;
        const existing = state.results[gw];
        const newerPublished = !existing || (existing.source === 'published' && existing.importedAt !== index.updatedAt);
        if ((anyHistory || isCompleteCurrent) && newerPublished) {
          if (gw === state.currentGw) {
            for (const m of state.managers) {
              if (m.confirmed && !m.history[gw]) m.history[gw] = E.snapshot(m);
            }
          }
          state.results[gw] = {
            stats: parsed.stats,
            unknownIds: parsed.unknown,
            importedAt: index.updatedAt || new Date().toISOString(),
            source: 'published',
          };
        }
      }
    } catch {
      // ignore missing/corrupt file
    }
  }));

  rebuildSeasonStats();
  if (state) save();
  if (!silent) {
    toast(loadedCount ? `Synced ${loadedCount} published gameweek(s)` : 'No published stats files found');
  }
  return loadedCount;
}

function rebuildSeasonStats() {
  const combined = { ...DATA.publishedStats };
  if (state && state.results) {
    for (const [gw, res] of Object.entries(state.results)) {
      if (res && res.stats) combined[gw] = res.stats;
    }
  }
  DATA.seasonStats = E.computePlayerSeasonStats(DATA.players, combined, state ? state.managers : []);
}

const pStats = id => DATA.seasonStats.get(id) || {
  totalPts: 0, form: 0, ppm: 0, appearances: 0, minutes: 0, goals: 0, assists: 0,
  cleanSheets: 0, saves: 0, yellow: 0, red: 0, ownGoals: 0, pensMissed: 0, pensSaved: 0,
  ownedBy: 0, ownershipPct: 0, gwsTracked: 0, byGw: [],
};

function fixtureText(clubId, gw) {
  const round = DATA.fixtures.gameweeks.find(g => g.gw === gw);
  const m = round && round.matches.find(x => x.home === clubId || x.away === clubId);
  if (!m) return '';
  return m.home === clubId ? `v ${m.away} (H)` : `v ${m.home} (A)`;
}

function upcomingFixtures(clubId, startGw, count = 5) {
  const out = [];
  for (let gw = startGw; gw <= MAX_GW && out.length < count; gw++) {
    const round = DATA.fixtures.gameweeks.find(g => g.gw === gw);
    const m = round && round.matches.find(x => x.home === clubId || x.away === clubId);
    if (!m) continue;
    const isHome = m.home === clubId;
    out.push({
      gw,
      opp: isHome ? m.away : m.home,
      venue: isHome ? 'H' : 'A',
      kickoff: m.kickoff || null,
      status: m.status || 'scheduled',
      score: m.status === 'played' ? (isHome ? `${m.homeScore}-${m.awayScore}` : `${m.awayScore}-${m.homeScore}`) : null,
    });
  }
  return out;
}

function gwDeadlineText(gw) {
  const round = DATA.fixtures.gameweeks.find(g => g.gw === gw);
  const iso = round?.deadline || round?.matches?.map(m => m.kickoff).filter(Boolean).sort()[0];
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  const diffMs = dt.getTime() - Date.now();
  const formatted = dt.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  if (diffMs <= 0) return `Started (${formatted})`;
  const hrs = Math.floor(diffMs / 3600_000);
  const days = Math.floor(hrs / 24);
  const remH = hrs % 24;
  const rel = days > 0 ? `in ${days}d ${remH}h` : hrs > 0 ? `in ${hrs}h` : `in ${Math.max(1, Math.floor(diffMs / 60_000))}m`;
  return `Deadline ${formatted} (${rel})`;
}

// ---------- Saved state (localStorage) ----------

let state;

function newState() {
  return {
    version: 1,
    currentGw: DATA.fixtures.currentGameweek || 1,
    activeId: null,
    managers: [],
    results: {},
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) return E.dropUnknownPlayers(JSON.parse(raw), hasPlayer, player);
  } catch {
    // storage blocked or corrupt: start fresh
  }
  return newState();
}

function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  catch { toast('Could not save – storage is full or blocked'); }
}

const activeManager = () => state.managers.find(m => m.id === state.activeId) || null;
const isLocked = () => Boolean(state.results[state.currentGw]);

function touchManager(m) {
  if (m) m.updatedAt = new Date().toISOString();
}

function newManager(name) {
  return {
    id: 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name,
    squad: [],
    confirmed: false,
    gwStartSquad: null,
    picks: { starters: [], bench: [], captain: null, viceCaptain: null },
    history: {},
    updatedAt: new Date().toISOString(),
  };
}

// ---------- Squad & Lineup actions ----------

const squadCost = m => E.squadCost(m, player);
const bank = m => E.bank(m, player);
const countBy = (ids, key) => E.countBy(ids, key, player);
const transfersMade = m => E.transfersMade(m);
const transferHit = m => E.transferHit(m);
const addBlocker = (m, p) => E.addBlocker(m, p, player);
const xiProblems = starters => E.xiProblems(starters, player);
const formation = starters => E.formation(starters, player);

function addPlayer(m, id) {
  const why = addBlocker(m, player(id));
  if (why) return toast(why);
  m.squad.push(id);
  E.fitNewPlayersIntoPicks(m, player);
  touchManager(m);
  rebuildSeasonStats();
  if (m.confirmed && transfersMade(m) > 1) toast(`Extra transfer: −${TRANSFER_HIT} pts`);
  save();
}

function removePlayer(m, id) {
  m.squad = m.squad.filter(x => x !== id);
  m.picks.starters = m.picks.starters.filter(x => x !== id);
  m.picks.bench = m.picks.bench.filter(x => x !== id);
  if (m.picks.captain === id) m.picks.captain = null;
  if (m.picks.viceCaptain === id) m.picks.viceCaptain = null;
  E.ensureCaptains(m.picks, player);
  touchManager(m);
  rebuildSeasonStats();
  save();
}

function confirmSquad(m) {
  if (m.squad.length !== SQUAD_SIZE) return;
  m.confirmed = true;
  m.gwStartSquad = [...m.squad];
  E.autoPick(m, player);
  touchManager(m);
  rebuildSeasonStats();
  save();
  toast('Squad saved. One free transfer per gameweek from now on.');
}

function swap(m, a, b) {
  const { starters, bench } = m.picks;
  const aStarts = starters.includes(a), bStarts = starters.includes(b);
  if (aStarts && bStarts) return toast('Pick a bench player to swap with');
  if (!aStarts && !bStarts) {
    const i = bench.indexOf(a), j = bench.indexOf(b);
    [bench[i], bench[j]] = [bench[j], bench[i]];
    touchManager(m);
    return save();
  }
  const out = aStarts ? a : b, inn = aStarts ? b : a;
  const next = starters.map(id => (id === out ? inn : id));
  const problems = xiProblems(next);
  if (starters.length === 11 && problems.length) return toast(`Not allowed: ${problems[0]}`);
  m.picks.starters = next;
  m.picks.bench = bench.map(id => (id === inn ? out : id));
  if (m.picks.captain === out) {
    m.picks.captain = inn;
    toast(`Captaincy moved to ${player(inn).name}`);
  }
  if (m.picks.viceCaptain === out) {
    m.picks.viceCaptain = inn;
  }
  E.ensureCaptains(m.picks, player);
  touchManager(m);
  save();
}

function moveBench(m, id, dir) {
  const b = m.picks.bench, i = b.indexOf(id), j = i + dir;
  if (j < 0 || j >= b.length) return;
  [b[i], b[j]] = [b[j], b[i]];
  touchManager(m);
  save();
}

function setCaptain(m, id) {
  if (!m.picks.starters.includes(id)) return;
  if (m.picks.viceCaptain === id) m.picks.viceCaptain = m.picks.captain;
  m.picks.captain = id;
  E.ensureCaptains(m.picks, player);
  touchManager(m);
  save();
}

function setViceCaptain(m, id) {
  if (!m.picks.starters.includes(id)) return;
  if (m.picks.captain === id) m.picks.captain = m.picks.viceCaptain;
  m.picks.viceCaptain = id;
  E.ensureCaptains(m.picks, player);
  touchManager(m);
  save();
}

// ---------- Scoring & Results ----------

const scoreGw = (m, gw) => E.scoreGw(m, gw, state.results, state.currentGw, player);
const scoredGws = () => Object.keys(state.results).map(Number).sort((a, b) => a - b);
const totalPoints = m => scoredGws().reduce((t, gw) => t + (scoreGw(m, gw)?.total || 0), 0);

function importStats(gw, text) {
  if (gw > state.currentGw) return toast(`GW ${gw} hasn't started – advance the gameweek first`);
  let parsed;
  try { parsed = E.parseStats(text, hasPlayer); } catch (e) { return toast(e.message); }
  const n = Object.keys(parsed.stats).length;
  if (!n) return toast('No known player ids in that file');
  if (gw === state.currentGw) {
    for (const m of state.managers) {
      if (m.confirmed && !m.history[gw]) m.history[gw] = E.snapshot(m);
    }
  }
  state.results[gw] = { stats: parsed.stats, unknownIds: parsed.unknown, importedAt: new Date().toISOString(), source: 'manual' };
  ui.resultsGw = gw;
  rebuildSeasonStats();
  save();
  render();
  toast(`GW ${gw}: ${n} players imported` + (parsed.unknown.length ? `, ${parsed.unknown.length} unknown ids skipped` : ''));
}

function statsTemplate() {
  const rows = DATA.players.map(p => `${p.id},0,0,0,0,0,0,0,0,0,0,"${p.name}",${p.club},${p.position}`);
  return `${STAT_HEADER},name,club,position\n${rows.join('\n')}\n`;
}

function advanceGw() {
  if (state.currentGw >= MAX_GW) return toast(`Season ends at GW ${MAX_GW}`);
  for (const m of state.managers) {
    if (m.confirmed && !m.history[state.currentGw]) m.history[state.currentGw] = E.snapshot(m);
    if (m.confirmed) {
      m.gwStartSquad = [...m.squad];
      touchManager(m);
    }
  }
  state.currentGw++;
  ui.selected = null;
  save();
  render();
  toast(`Now on gameweek ${state.currentGw}`);
}

// ---------- In-page dialogs ----------

let activeKeyHandler = null;

function openModal(html) {
  const modal = $('#modal');
  modal.innerHTML = `<div class="modal-box" role="dialog" aria-modal="true">${html}</div>`;
  modal.hidden = false;
  if (activeKeyHandler) document.removeEventListener('keydown', activeKeyHandler);
  activeKeyHandler = e => {
    if (e.key === 'Escape') closeModal();
  };
  document.addEventListener('keydown', activeKeyHandler);
  return modal;
}

function closeModal() {
  const modal = $('#modal');
  modal.hidden = true;
  modal.innerHTML = '';
  if (activeKeyHandler) {
    document.removeEventListener('keydown', activeKeyHandler);
    activeKeyHandler = null;
  }
}

function ask(message, { okText = 'OK', danger = false, value } = {}) {
  return new Promise(resolve => {
    const finish = val => {
      closeModal();
      resolve(val);
    };
    const modal = openModal(`<p>${esc(message)}</p>
      ${value !== undefined ? `<input id="modal-input" maxlength="24" value="${esc(value)}">` : ''}
      <div class="row end"><button data-modal="cancel">Cancel</button>
      <button data-modal="ok" class="${danger ? 'danger-fill' : 'primary'}">${esc(okText)}</button></div>`);
    const input = $('#modal-input');
    if (input) { input.focus(); input.select(); }
    if (activeKeyHandler) document.removeEventListener('keydown', activeKeyHandler);
    activeKeyHandler = e => {
      if (e.key === 'Escape') finish(null);
      else if (e.key === 'Enter') {
        e.preventDefault();
        finish(input ? input.value : true);
      }
    };
    document.addEventListener('keydown', activeKeyHandler);
    modal.onclick = e => {
      const b = e.target.closest('[data-modal]');
      if (!b && e.target !== modal) return;
      finish(b && b.dataset.modal === 'ok' ? (input ? input.value : true) : null);
    };
  });
}

function showFile(name, text, type, { title } = {}) {
  const modal = openModal(`<h2>${esc(title || name)}</h2>
    <textarea id="modal-text" rows="8" readonly>${esc(text)}</textarea>
    <div class="row wrap end">${type ? '<button data-modal="download">Download</button>' : ''}
    <button data-modal="copy" class="primary">Copy</button><button data-modal="close">Close</button></div>`);
  modal.onclick = e => {
    const b = e.target.closest('[data-modal]');
    if (!b) { if (e.target === modal) closeModal(); return; }
    if (b.dataset.modal === 'download') download(name, text, type);
    else if (b.dataset.modal === 'copy') {
      copyText(text, () => $('#modal-text')?.select());
    } else closeModal();
  };
}

function copyText(text, fallbackSelect) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(
      () => toast('Copied to clipboard'),
      () => { if (fallbackSelect) fallbackSelect(); toast('Select all and copy'); }
    );
  } else {
    if (fallbackSelect) fallbackSelect();
    toast('Select all and copy');
  }
}

function showRulesModal() {
  const sc = E.SCORING;
  const modal = openModal(`
    <div class="row between">
      <h2 style="margin:0">How to Play &amp; Scoring</h2>
      <button class="mini" data-modal="close" aria-label="Close">×</button>
    </div>
    <div class="rules-body">
      <h3>Quick start</h3>
      <ol class="rules-steps">
        <li><b>Build your squad (Squad tab):</b> Pick <b>${SQUAD_SIZE} players</b> (${SQUAD_SLOTS.GK} GK, ${SQUAD_SLOTS.DEF} DEF, ${SQUAD_SLOTS.MID} MID, ${SQUAD_SLOTS.FWD} FWD) within <b>${money(BUDGET)}m</b>, max <b>${E.MAX_PER_CLUB}</b> from any J1 club. Edits are unlimited until you tap <b>Save squad</b>.</li>
        <li><b>Set your XI &amp; Captains (Lineup tab):</b> Tap two players to swap them. Your starting XI needs <b>1 GK, 3–5 DEF, 2–5 MID, 1–3 FWD</b>. Assign a <b>Captain (C)</b> for 2× points and a <b>Vice-Captain (V)</b> as backup. Order your bench 1–4 with ▲▼.</li>
        <li><b>Transfers each week:</b> After saving your squad, you get <b>1 free transfer</b> per gameweek. Each extra transfer costs <b>−${TRANSFER_HIT} pts</b>. Undoing a transfer in the same week refunds it.</li>
        <li><b>Sync on Discord:</b> Before kickoff, tap <b>Share to Discord</b> and paste into your group chat. Copy friends' messages (containing <code>J1F1:...</code> codes) into <b>League → Import Discord team code(s)</b> to sync everyone without overwriting each other.</li>
      </ol>

      <h3>Scoring table</h3>
      <table class="rules-table">
        <thead>
          <tr>
            <th>Action</th>
            <th class="num"><span class="pos pos-GK">GK</span></th>
            <th class="num"><span class="pos pos-DEF">DEF</span></th>
            <th class="num"><span class="pos pos-MID">MID</span></th>
            <th class="num"><span class="pos pos-FWD">FWD</span></th>
          </tr>
        </thead>
        <tbody>
          <tr><td>Plays 1–59 mins</td><td class="num good">+${sc.played}</td><td class="num good">+${sc.played}</td><td class="num good">+${sc.played}</td><td class="num good">+${sc.played}</td></tr>
          <tr><td>Plays 60+ mins</td><td class="num good">+${sc.played60}</td><td class="num good">+${sc.played60}</td><td class="num good">+${sc.played60}</td><td class="num good">+${sc.played60}</td></tr>
          <tr><td>Goal scored</td><td class="num good">+${sc.goal.GK}</td><td class="num good">+${sc.goal.DEF}</td><td class="num good">+${sc.goal.MID}</td><td class="num good">+${sc.goal.FWD}</td></tr>
          <tr><td>Assist</td><td class="num good">+${sc.assist}</td><td class="num good">+${sc.assist}</td><td class="num good">+${sc.assist}</td><td class="num good">+${sc.assist}</td></tr>
          <tr><td>Clean sheet <span class="muted small">(60+ min)</span></td><td class="num good">+${sc.cleanSheet.GK}</td><td class="num good">+${sc.cleanSheet.DEF}</td><td class="num good">+${sc.cleanSheet.MID}</td><td class="num muted">–</td></tr>
          <tr><td>Every ${sc.savesPerPoint} saves</td><td class="num good">+1</td><td class="num muted">–</td><td class="num muted">–</td><td class="num muted">–</td></tr>
          <tr><td>Penalty saved</td><td class="num good">+${sc.penSaved}</td><td class="num good">+${sc.penSaved}</td><td class="num good">+${sc.penSaved}</td><td class="num good">+${sc.penSaved}</td></tr>
          <tr><td>Yellow card</td><td class="num bad">${sc.yellow}</td><td class="num bad">${sc.yellow}</td><td class="num bad">${sc.yellow}</td><td class="num bad">${sc.yellow}</td></tr>
          <tr><td>Red card / 2nd yellow</td><td class="num bad">${sc.red}</td><td class="num bad">${sc.red}</td><td class="num bad">${sc.red}</td><td class="num bad">${sc.red}</td></tr>
          <tr><td>Own goal</td><td class="num bad">${sc.ownGoal}</td><td class="num bad">${sc.ownGoal}</td><td class="num bad">${sc.ownGoal}</td><td class="num bad">${sc.ownGoal}</td></tr>
          <tr><td>Penalty missed</td><td class="num bad">${sc.penMissed}</td><td class="num bad">${sc.penMissed}</td><td class="num bad">${sc.penMissed}</td><td class="num bad">${sc.penMissed}</td></tr>
        </tbody>
      </table>

      <h3>Auto-subs, Captains &amp; Tips</h3>
      <ul class="rules-steps">
        <li><b>Auto-subs:</b> If a starter plays 0 minutes, your highest-ordered bench player who played comes on — as long as the formation stays legal (a GK only replaces a GK).</li>
        <li><b>Captain &amp; Vice-Captain:</b> Your Captain scores <b>2×</b>. If your Captain plays 0 minutes, your Vice-Captain gets <b>2×</b> instead.</li>
        <li><b>Clean sheets:</b> Awarded if a player plays 60+ minutes and their team concedes 0 goals while they are on the pitch.</li>
        <li><b>Player stats:</b> Tap any player's name anywhere in the app to check their Form (last 3 GWs), Total Points, ownership %, and next 5 fixtures.</li>
      </ul>
    </div>
    <div class="row end">
      <button class="primary" data-modal="close">Got it</button>
    </div>
  `);
  modal.querySelector('.modal-box')?.classList.add('rules-box');
  modal.onclick = e => {
    const b = e.target.closest('[data-modal]');
    if (!b && e.target !== modal) return;
    closeModal();
  };
}

function showPlayerModal(id) {
  const p = player(id);
  const st = pStats(id);
  const club = DATA.clubById.get(p.club);
  const nextFx = upcomingFixtures(p.club, state.currentGw, 5);
  const m = activeManager();
  const inSquad = m && m.squad.includes(id);
  const why = m && !inSquad ? addBlocker(m, p) : '';

  const fxHtml = nextFx.length
    ? `<div class="fx-ticker">${nextFx.map(f =>
      `<span class="fx-pill ${f.venue === 'H' ? 'home' : 'away'}"><small>GW${f.gw}</small><b>${f.opp} (${f.venue})</b></span>`
    ).join('')}</div>`
    : '<p class="muted small">No upcoming fixtures loaded.</p>';

  const gwRows = [...st.byGw].reverse().map(g => {
    const detail = g.stats
      ? g.parts.map(([k, v]) => `${esc(k)} ${signed(v)}`).join(' · ')
      : 'Did not play';
    const fx = fixtureText(p.club, g.gw);
    return `<tr class="${g.stats ? '' : 'dnp'}">
      <td><b>GW${g.gw}</b>${fx ? `<div class="small muted">${esc(fx)}</div>` : ''}</td>
      <td><div class="small muted">${detail}</div></td>
      <td class="num">${g.pts}</td>
    </tr>`;
  }).join('');

  const modal = openModal(`
    <div class="row between">
      <div>
        <span class="pos pos-${p.position}">${p.position}</span>
        ${p.number ? `<span class="chip">#${p.number}</span>` : ''}
        ${statusBadge(p)}
      </div>
      <button class="mini" data-modal="close" aria-label="Close">×</button>
    </div>
    <h2 style="margin:4px 0 0">${esc(p.name)}</h2>
    <div class="muted small">${esc(p.nameJa)} · ${esc(club ? club.name : p.club)} · <b>${money(p.price)}m</b> · Owned ${st.ownershipPct}% (${st.ownedBy})</div>
    ${p.note ? `<div class="note">${esc(p.note)}</div>` : ''}
    ${!p.verified ? '<div class="note">Marked unverified against official club announcements.</div>' : ''}
    <div class="stats4">
      <div><span class="label">Total</span><strong>${st.totalPts}</strong></div>
      <div><span class="label">Form</span><strong>${money(st.form)}</strong></div>
      <div><span class="label">Pts/m</span><strong>${money(st.ppm)}</strong></div>
      <div><span class="label">Mins</span><strong>${st.minutes}</strong></div>
    </div>
    <div class="stat-pills small muted">
      Apps: <b>${st.appearances}</b> · G: <b>${st.goals}</b> · A: <b>${st.assists}</b> · CS: <b>${st.cleanSheets}</b>${p.position === 'GK' ? ` · Saves: <b>${st.saves}</b>` : ''} · YC: <b>${st.yellow}</b>${st.red ? ` · RC: <b>${st.red}</b>` : ''}
    </div>
    <h3>Next fixtures</h3>
    ${fxHtml}
    ${st.byGw.length ? `<h3>Recent gameweeks</h3><div class="modal-scroll"><table class="pts"><tbody>${gwRows}</tbody></table></div>` : ''}
    <div class="row end" style="margin-top:10px">
      ${m && !isLocked() ? (inSquad
        ? `<button class="danger" data-modal="remove">Remove from squad</button>`
        : `<button class="primary" data-modal="add" ${why ? 'disabled' : ''}>${why ? esc(why) : `Add (${money(p.price)}m)`}</button>`)
        : ''}
      <button data-modal="close">Close</button>
    </div>
  `);

  modal.onclick = e => {
    const b = e.target.closest('[data-modal]');
    if (!b) { if (e.target === modal) closeModal(); return; }
    if (b.dataset.modal === 'add') { closeModal(); addPlayer(m, id); render(); }
    else if (b.dataset.modal === 'remove') { closeModal(); removePlayer(m, id); render(); }
    else closeModal();
  };
}

function showInspectManagerModal(managerId) {
  const m = state.managers.find(x => x.id === managerId);
  if (!m) return;
  const gws = scoredGws();
  const lastGw = gws[gws.length - 1];
  const sc = lastGw ? scoreGw(m, lastGw) : null;
  const picks = m.confirmed ? m.picks : null;

  let body = '';
  if (sc) {
    body = `<h3>GW ${lastGw} breakdown (${sc.total} pts${sc.hit ? `, −${sc.hit} hit` : ''})</h3>
      <div class="modal-scroll"><table class="pts"><tbody>${sc.lines.map(l => {
        const p = player(l.id);
        const capTag = l.id === sc.effectiveCaptain ? ` <b class="cap-inline">${sc.captainSource}×2</b>` : '';
        return `<tr class="${l.played ? '' : 'dnp'}">
          <td><span class="pos pos-${p.position}">${p.position}</span></td>
          <td>${esc(p.name)}${capTag}<div class="small muted">${l.played ? l.parts.map(([k, v]) => `${esc(k)} ${signed(v)}`).join(' · ') : 'DNP'}</div></td>
          <td class="num">${l.points}</td>
        </tr>`;
      }).join('')}</tbody></table></div>`;
  } else if (picks) {
    body = `<h3>GW ${state.currentGw} lineup (${formation(picks.starters)})</h3>
      <ul class="mgr-list">${picks.starters.map(id => {
        const p = player(id);
        const tag = id === picks.captain ? ' <b class="cap-inline">C</b>' : id === picks.viceCaptain ? ' <b class="vc-inline">V</b>' : '';
        return `<li><span><span class="pos pos-${p.position}">${p.position}</span> ${esc(p.name)}${tag}</span><span class="muted small">${p.club}</span></li>`;
      }).join('')}</ul>`;
  } else {
    body = `<p class="muted">Squad not saved yet (${m.squad.length}/${SQUAD_SIZE} picked).</p>`;
  }

  const modal = openModal(`
    <div class="row between">
      <h2>${esc(m.name)}</h2>
      <span class="chip">${totalPoints(m)} pts</span>
    </div>
    ${body}
    <div class="row end">
      <button class="primary" data-modal="switch">Switch to ${esc(m.name)}</button>
      <button data-modal="close">Close</button>
    </div>
  `);
  modal.onclick = e => {
    const b = e.target.closest('[data-modal]');
    if (!b) { if (e.target === modal) closeModal(); return; }
    if (b.dataset.modal === 'switch') {
      state.activeId = m.id;
      ui.selected = null;
      save();
      closeModal();
      render();
    } else closeModal();
  };
}

// ---------- File & Discord Export / Import ----------

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function importLeague(text) {
  // Automatically accept Discord J1F1:... share codes here too!
  if (/J1F1:[A-Za-z0-9_-]+/.test(text)) {
    return importManagerCodes(text);
  }
  let data;
  try { data = JSON.parse(text); } catch { return toast('Not a league file or team code'); }
  if (!data || !Array.isArray(data.managers)) return toast('Not a league file');
  const incoming = E.dropUnknownPlayers(data, hasPlayer, player);
  for (const m of incoming.managers) {
    const i = state.managers.findIndex(x => x.id === m.id);
    if (i >= 0) state.managers[i] = m;
    else if (state.managers.length < MAX_MANAGERS) state.managers.push(m);
    else toast(`League full – skipped ${m.name}`);
  }
  Object.assign(state.results, incoming.results || {});
  state.currentGw = Math.max(state.currentGw, incoming.currentGw || 1);
  if (!activeManager()) state.activeId = state.managers[0]?.id || null;
  rebuildSeasonStats();
  save();
  render();
  toast(`Imported ${incoming.managers.length} manager(s)`);
}

async function importManagerCodes(text) {
  const { payloads, invalidCount } = E.decodeManagerCodes(text);
  if (!payloads.length) {
    return toast(invalidCount ? 'Invalid team code' : 'No J1F1: team codes found in pasted text');
  }
  let added = 0, updated = 0, skipped = 0;
  for (const payload of payloads) {
    let res = E.mergeManagerPayload(state, payload, hasPlayer, player);
    if (res.status === 'older') {
      const ok = await ask(
        `Your local copy of ${res.managerName} is newer than this code. Overwrite it anyway?`,
        { okText: 'Overwrite', danger: true }
      );
      if (ok) res = E.mergeManagerPayload(state, payload, hasPlayer, player, { force: true });
      else { skipped++; continue; }
    }
    if (res.status === 'added') added++;
    else if (res.status === 'updated') updated++;
    else skipped++;
    if (payload.gw && payload.gw > state.currentGw) {
      state.currentGw = Math.min(MAX_GW, payload.gw);
    }
  }
  if (!activeManager()) state.activeId = state.managers[0]?.id || null;
  rebuildSeasonStats();
  save();
  render();
  const parts = [];
  if (added) parts.push(`${added} added`);
  if (updated) parts.push(`${updated} updated`);
  if (skipped) parts.push(`${skipped} skipped`);
  if (invalidCount) parts.push(`${invalidCount} invalid`);
  toast(`Discord sync: ${parts.join(', ') || 'nothing changed'}`);
}

// ---------- Rendering ----------

const ui = { tab: 'squad', search: '', club: '', pos: '', sort: 'price', selected: null, resultsGw: null };
const $ = sel => document.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 2800);
}

function render() {
  const m = activeManager();
  $('#manager-select').innerHTML = state.managers.length
    ? state.managers.map(x => `<option value="${x.id}" ${x.id === state.activeId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')
    : '<option>No managers</option>';
  $('#gw-chip').textContent = `GW ${state.currentGw}` + (isLocked() ? ' ✓' : '');
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === ui.tab));

  const view = $('#view');
  if (!m && ui.tab !== 'league') { view.innerHTML = welcomeView(); return; }
  view.innerHTML = { squad: squadView, lineup: lineupView, results: resultsView, league: leagueView }[ui.tab](m);
  if (ui.tab === 'squad') renderPlayerList(m);
}

function welcomeView() {
  const trackedGws = DATA.statsIndex.availableGws?.length || 0;
  return `<section class="card">
    <h2>Welcome to J1 Fantasy 26/27</h2>
    <p>Pick a 15-player squad of real J1 League players for 100m, set your captain &amp; vice-captain each round, and share teams with friends on Discord.</p>
    <form data-form="add-manager" class="row">
      <input name="name" placeholder="Your manager name" maxlength="24" required>
      <button class="primary">Start</button>
    </form>
    ${trackedGws ? `<p class="muted small">Loaded official J1 stats from ${trackedGws} recent round(s) to power player Form &amp; Total Points.</p>` : ''}
    <div class="row wrap" style="margin-top:10px">
      <button type="button" data-action="rules">Rules &amp; scoring guide</button>
      <button type="button" data-tab="league">Paste friend's Discord code</button>
    </div>
  </section>`;
}

function lockNote() {
  return isLocked()
    ? `<div class="note">GW ${state.currentGw} results are in, so changes are locked. Go to Results → “Start GW ${state.currentGw + 1}”.</div>`
    : '';
}

function squadView(m) {
  const pos = countBy(m.squad, 'position');
  const b = bank(m);
  const t = transfersMade(m);
  const dl = gwDeadlineText(state.currentGw);
  const slots = POSITIONS.map(p => `<span class="slot ${(pos[p] || 0) === SQUAD_SLOTS[p] ? 'full' : ''}">${p} ${pos[p] || 0}/${SQUAD_SLOTS[p]}</span>`).join('');
  const groups = POSITIONS.map(p => {
    const ids = m.squad.filter(id => player(id).position === p);
    return `<div class="sq-group"><div class="sq-label">${p}</div>${ids.map(id => {
      const pl = player(id);
      return `<span class="sq-chip"><button class="chip-link" data-action="player-info" data-id="${pl.id}">${esc(shortName(pl))}</button> <small>${pl.club} ${money(pl.price)}</small>
        ${isLocked() ? '' : `<button class="x" data-action="remove" data-id="${pl.id}" aria-label="Remove ${esc(pl.name)}">×</button>`}</span>`;
    }).join('') || '<span class="muted small">empty</span>'}</div>`;
  }).join('');

  return `${lockNote()}
  <section class="card budget">
    <div class="stats3">
      <div><span class="label">Bank</span><strong class="${b < 0 ? 'neg' : ''}">${money(b)}m</strong></div>
      <div><span class="label">Squad</span><strong>${m.squad.length}/${SQUAD_SIZE}</strong></div>
      <div><span class="label">Transfers</span><strong>${m.confirmed ? `${t}${transferHit(m) ? ` <span class="neg">−${transferHit(m)}</span>` : ' free'}` : 'unlimited'}</strong></div>
    </div>
    <div class="meter"><div style="width:${Math.min(100, (squadCost(m) / BUDGET) * 100)}%"></div></div>
    <div class="slots">${slots}</div>
    ${dl ? `<p class="muted small center" style="margin:8px 0 0">GW ${state.currentGw} · ${esc(dl)}</p>` : ''}
    ${!m.confirmed && m.squad.length === SQUAD_SIZE ? '<button class="primary wide" data-action="confirm">Save squad</button>' : ''}
    ${!m.confirmed && m.squad.length < SQUAD_SIZE ? '<p class="muted small">Changes are free until you save your first full squad. After that: 1 free transfer per gameweek, then −4 each.</p>' : ''}
  </section>
  <section class="card">
    <h2>My squad</h2>
    ${groups}
  </section>
  <section class="card">
    <h2>Players <span class="muted small">(tap a name for stats &amp; fixtures)</span></h2>
    <div class="filters">
      <input type="search" id="f-search" placeholder="Search name / 名前" value="${esc(ui.search)}">
      <div class="row">
        <select id="f-club"><option value="">All clubs</option>${DATA.clubs.map(c => `<option value="${c.id}" ${ui.club === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
        <select id="f-sort">
          <option value="price" ${ui.sort === 'price' ? 'selected' : ''}>Price ↓</option>
          <option value="cheap" ${ui.sort === 'cheap' ? 'selected' : ''}>Price ↑</option>
          <option value="points" ${ui.sort === 'points' ? 'selected' : ''}>Points ↓</option>
          <option value="form" ${ui.sort === 'form' ? 'selected' : ''}>Form ↓</option>
          <option value="value" ${ui.sort === 'value' ? 'selected' : ''}>Pts/m ↓</option>
          <option value="name" ${ui.sort === 'name' ? 'selected' : ''}>Name</option>
        </select>
      </div>
      <div class="pos-filter">${['', ...POSITIONS].map(p => `<button data-action="pos" data-pos="${p}" class="${ui.pos === p ? 'on' : ''}">${p || 'All'}</button>`).join('')}</div>
    </div>
    <div id="player-list"></div>
  </section>`;
}

function renderPlayerList(m) {
  const q = ui.search.trim().toLowerCase();
  let list = DATA.players.filter(p =>
    (!ui.club || p.club === ui.club) &&
    (!ui.pos || p.position === ui.pos) &&
    (!q || p.name.toLowerCase().includes(q) || (p.nameJa || '').includes(q)));

  const sorters = {
    price: (a, b) => b.price - a.price || pStats(b.id).totalPts - pStats(a.id).totalPts || a.name.localeCompare(b.name),
    cheap: (a, b) => a.price - b.price || pStats(b.id).totalPts - pStats(a.id).totalPts || a.name.localeCompare(b.name),
    points: (a, b) => pStats(b.id).totalPts - pStats(a.id).totalPts || b.price - a.price || a.name.localeCompare(b.name),
    form: (a, b) => pStats(b.id).form - pStats(a.id).form || pStats(b.id).totalPts - pStats(a.id).totalPts || a.name.localeCompare(b.name),
    value: (a, b) => pStats(b.id).ppm - pStats(a.id).ppm || pStats(b.id).totalPts - pStats(a.id).totalPts || a.name.localeCompare(b.name),
    name: (a, b) => a.name.localeCompare(b.name),
  };
  list.sort(sorters[ui.sort] || sorters.price);
  const total = list.length;
  list = list.slice(0, 120);
  const locked = isLocked();

  $('#player-list').innerHTML = list.map(p => {
    const inSquad = m.squad.includes(p.id);
    const why = inSquad ? '' : addBlocker(m, p);
    const fx = fixtureText(p.club, state.currentGw);
    const st = pStats(p.id);
    const statTag = st.gwsTracked
      ? `<div class="pstats"><span><b>${st.totalPts}</b> pts</span><span class="muted">F ${money(st.form)}</span></div>`
      : '';
    return `<div class="prow ${inSquad ? 'mine' : ''}">
      <span class="pos pos-${p.position}">${p.position}</span>
      <button class="pinfo pinfo-btn" data-action="player-info" data-id="${p.id}">
        <div class="pname">${esc(p.name)}${p.verified ? '' : ' <span class="unv" title="Not confirmed against official sources">unv</span>'}${statusBadge(p)}</div>
        <div class="psub">${esc(p.nameJa)} · ${p.club}${fx ? ` · ${fx}` : ''}${st.ownershipPct ? ` · ${st.ownershipPct}%` : ''}</div>
      </button>
      ${statTag}
      <div class="price">${money(p.price)}</div>
      ${locked ? '' : inSquad
        ? `<button class="btn-rm" data-action="remove" data-id="${p.id}" aria-label="Remove">−</button>`
        : `<button class="btn-add ${why ? 'blocked' : ''}" data-action="add" data-id="${p.id}" title="${esc(why || 'Add')}" aria-label="Add">+</button>`}
    </div>`;
  }).join('') + (total > list.length ? `<p class="muted small center">Showing ${list.length} of ${total}. Search or filter to see more.</p>` : '')
    + (total ? '' : '<p class="muted center">No players match.</p>');
}

function statusBadge(p) {
  if (p.status === 'injured') return ' <span class="st st-inj">INJ</span>';
  if (p.status === 'suspended') return ' <span class="st st-sus">SUS</span>';
  return '';
}

function lineupView(m) {
  if (!m.confirmed) {
    return `<section class="card"><h2>Lineup</h2><p>Build and save a full 15-player squad first.</p>
      <button class="primary" data-tab="squad">Go to squad</button></section>`;
  }
  const { starters, bench, captain, viceCaptain } = m.picks;
  const problems = xiProblems(starters);
  const dl = gwDeadlineText(state.currentGw);
  const sel = ui.selected && m.squad.includes(ui.selected) ? player(ui.selected) : null;
  const token = id => {
    const p = player(id);
    const badge = id === captain ? '<b class="cap">C</b>' : id === viceCaptain ? '<b class="vcap">V</b>' : '';
    return `<button class="tok ${ui.selected === id ? 'sel' : ''}" data-action="pick" data-id="${id}">
      <span class="shirt pos-${p.position}">${p.club}${badge}</span>
      <span class="tname">${esc(shortName(p))}</span>
      <span class="tfx">${esc(fixtureText(p.club, state.currentGw) || money(p.price))}</span>
    </button>`;
  };
  const rows = ['FWD', 'MID', 'DEF', 'GK'].map(pos =>
    `<div class="pitch-row">${starters.filter(id => player(id).position === pos).map(token).join('')}</div>`).join('');

  return `${lockNote()}
  <section class="card">
    <div class="row between">
      <div><h2>GW ${state.currentGw} lineup</h2>${dl ? `<div class="muted small">${esc(dl)}</div>` : ''}</div>
      <div class="row">
        <span class="chip">${formation(starters)}</span>
        <button class="mini primary" data-action="share-team">Share to Discord</button>
      </div>
    </div>
    ${m.squad.length < SQUAD_SIZE ? `<div class="note">Squad has ${m.squad.length}/15 players – finish your transfer.</div>` : ''}
    ${problems.length ? `<div class="note warn">${problems.map(esc).join('<br>')}</div>` : ''}
    <div class="actionbar">${sel
      ? `<span><b>${esc(sel.name)}</b> – tap another to swap</span>
         <span class="row wrap">
           ${starters.includes(sel.id) && sel.id !== captain ? '<button class="mini primary" data-action="captain">Captain</button>' : ''}
           ${starters.includes(sel.id) && sel.id !== viceCaptain ? '<button class="mini" data-action="vice">Vice</button>' : ''}
           <button class="mini" data-action="player-info" data-id="${sel.id}">Stats</button>
           <button class="mini" data-action="deselect">Cancel</button>
         </span>`
      : '<span class="muted">Tap a player to swap, view stats, or assign Captain (C) / Vice-Captain (V).</span>'}</div>
    <div class="pitch">${rows}</div>
    <h3>Bench <span class="muted small">(auto-subs in this order)</span></h3>
    <ol class="bench">${bench.map((id, i) => {
      const p = player(id);
      const fx = fixtureText(p.club, state.currentGw);
      return `<li class="${ui.selected === id ? 'sel' : ''}">
        <button class="bench-main" data-action="pick" data-id="${id}">
          <span class="pos pos-${p.position}">${p.position}</span> ${esc(p.name)} <small class="muted">${p.club}${fx ? ` · ${fx}` : ''}</small>
        </button>
        ${isLocked() ? '' : `<button class="mini" data-action="bench-up" data-id="${id}" ${i === 0 ? 'disabled' : ''} aria-label="Move up">▲</button>
        <button class="mini" data-action="bench-down" data-id="${id}" ${i === bench.length - 1 ? 'disabled' : ''} aria-label="Move down">▼</button>`}
      </li>`;
    }).join('')}</ol>
  </section>`;
}

function resultsView(m) {
  const gws = scoredGws();
  const gw = ui.resultsGw && state.results[ui.resultsGw] ? ui.resultsGw : gws[gws.length - 1];
  const score = gw ? scoreGw(m, gw) : null;
  const res = gw ? state.results[gw] : null;
  const pubGws = DATA.statsIndex.availableGws || [];

  const row = (l, counted) => {
    const p = player(l.id);
    const isEffCap = counted && l.id === score.effectiveCaptain;
    const isCapOrig = counted && l.id === score.captain;
    const isVcOrig = counted && l.id === score.viceCaptain;
    let badge = '';
    if (isEffCap) badge = ` <b class="cap-inline">${score.captainSource}×2</b>`;
    else if (isCapOrig) badge = ' <b class="cap-inline">C</b>';
    else if (isVcOrig) badge = ' <b class="vc-inline">V</b>';

    return `<tr class="${l.played ? '' : 'dnp'}">
      <td><span class="pos pos-${p.position}">${p.position}</span></td>
      <td><button class="link-btn" data-action="player-info" data-id="${p.id}">${esc(p.name)}</button>${counted && score.subs.some(s => s.in === l.id) ? ' <span class="subon">sub</span>' : ''}${badge}
        <div class="small muted">${l.played ? l.parts.map(([k, v]) => `${esc(k)} ${signed(v)}`).join(' · ') : 'Did not play'}</div></td>
      <td class="num">${counted ? l.points : `<span class="muted">${l.total}</span>`}</td>
    </tr>`;
  };

  return `<section class="card">
    <div class="row between"><h2>Gameweek ${state.currentGw}</h2>
      <button data-action="advance" ${state.currentGw >= MAX_GW ? 'disabled' : ''}>Start GW ${Math.min(MAX_GW, state.currentGw + 1)}</button></div>
    <p class="muted small">Published J1 stats sync automatically when available${pubGws.length ? ` (available: GW ${pubGws.join(', ')})` : ''}. You can also manually import any CSV below.</p>
    <div class="row wrap" style="margin-bottom:8px">
      <button type="button" class="primary" data-action="sync-published">Sync official stats</button>
      ${gw ? `<button type="button" data-action="discord-recap" data-gw="${gw}">Copy Discord GW${gw} recap</button>` : ''}
      <button type="button" data-action="rules">Scoring rules</button>
    </div>
    <details class="manual-import">
      <summary class="small muted">Manual CSV import / template</summary>
      <form data-form="import" class="stack" style="margin-top:8px">
        <label class="row">GW <input name="gw" type="number" min="1" max="${MAX_GW}" value="${state.currentGw}" class="gw-input"></label>
        <textarea name="csv" rows="4" placeholder="${STAT_HEADER}&#10;KAS-40,90,1,0,0,0,0,0,0,0,0"></textarea>
        <div class="row wrap">
          <button class="primary">Import pasted</button>
          <label class="filebtn">Upload CSV<input type="file" accept=".csv,text/csv,text/plain" data-action="stats-file" hidden></label>
          <button type="button" data-action="load-stats">Load data/stats_gwN.csv</button>
          <button type="button" data-action="template">Blank template</button>
        </div>
      </form>
    </details>
  </section>
  ${gws.length ? `<section class="card">
    <div class="row between"><h2>${esc(m.name)}</h2>
      <select data-action="results-gw">${gws.map(g => `<option value="${g}" ${g === gw ? 'selected' : ''}>GW ${g}</option>`).join('')}</select></div>
    ${score ? `
      <div class="stats3">
        <div><span class="label">Points</span><strong>${score.gross}</strong></div>
        <div><span class="label">Hit</span><strong class="${score.hit ? 'neg' : ''}">${score.hit ? `−${score.hit}` : '0'}</strong></div>
        <div><span class="label">GW total</span><strong>${score.total}</strong></div>
      </div>
      ${score.subs.length ? `<div class="note">Auto-subs: ${score.subs.map(s => `${esc(player(s.in).name)} on for ${esc(player(s.out).name)}`).join('; ')}</div>` : ''}
      ${score.captainSource === 'VC' ? `<div class="note">Captain did not play – Vice-Captain (${esc(player(score.viceCaptain).name)}) got 2× points!</div>` : ''}
      ${score.captainSource === 'none' ? '<div class="note">Neither Captain nor Vice-Captain played – no double points.</div>' : ''}
      <table class="pts"><tbody>${score.lines.map(l => row(l, true)).join('')}</tbody></table>
      <h3>Bench</h3>
      <table class="pts bench-pts"><tbody>${score.bench.map(l => row(l, false)).join('') || '<tr><td class="muted">All bench players used</td></tr>'}</tbody></table>`
      : `<p class="muted">${esc(m.name)} had no saved squad for GW ${gw}.</p>`}
    ${res.unknownIds?.length ? `<p class="small muted">Skipped unknown ids: ${res.unknownIds.slice(0, 20).map(esc).join(', ')}${res.unknownIds.length > 20 ? '…' : ''}</p>` : ''}
    <button class="danger small-btn" data-action="delete-results" data-gw="${gw}">Delete GW ${gw} results</button>
  </section>` : ''}`;
}

function leagueView(m) {
  const gws = scoredGws();
  const last = gws[gws.length - 1];
  const table = state.managers
    .map(x => ({ x, total: totalPoints(x), gw: last ? scoreGw(x, last)?.total ?? '–' : '–' }))
    .sort((a, b) => b.total - a.total);

  return `<section class="card">
    <div class="row between">
      <h2>Mini league</h2>
      ${last ? `<button class="mini primary" data-action="discord-recap" data-gw="${last}">Copy Discord recap</button>` : ''}
    </div>
    ${table.length ? `<table class="league"><thead><tr><th>#</th><th>Manager</th><th class="num">${last ? `GW${last}` : 'GW'}</th><th class="num">Total</th><th></th></tr></thead>
    <tbody>${table.map((r, i) => `<tr class="${r.x.id === state.activeId ? 'me' : ''}" data-action="activate" data-id="${r.x.id}">
      <td>${i + 1}</td><td>${esc(r.x.name)}${r.x.confirmed ? '' : ' <span class="muted small">(no squad)</span>'}</td>
      <td class="num">${r.gw}</td><td class="num"><b>${r.total}</b></td>
      <td class="num"><button class="mini" data-action="inspect" data-id="${r.x.id}">View</button></td></tr>`).join('')}</tbody></table>
    <p class="muted small">Tap a row to switch manager, or tap <b>View</b> to inspect their team.</p>` : '<p class="muted">No managers yet.</p>'}
  </section>
  <section class="card">
    <h2>Discord team sync</h2>
    <p class="muted small">Each friend copies their own <b>team code</b> (<code>J1F1:...</code>) into Discord. Paste one or several Discord messages below to merge everyone's teams without overwriting each other.</p>
    ${m ? `<div class="row wrap" style="margin-bottom:8px">
      <button class="primary" data-action="share-team">Copy ${esc(m.name)}'s team for Discord</button>
    </div>` : ''}
    <form data-form="import-codes" class="stack">
      <textarea name="codes" rows="3" placeholder="Paste one or more J1F1:... team codes (or whole Discord messages containing them)"></textarea>
      <button class="primary">Import Discord team code(s)</button>
    </form>
  </section>
  <section class="card">
    <h2>Managers <span class="muted small">${state.managers.length}/${MAX_MANAGERS}</span></h2>
    ${state.managers.length < MAX_MANAGERS ? `<form data-form="add-manager" class="row">
      <input name="name" placeholder="New manager name" maxlength="24" required>
      <button class="primary">Add</button></form>` : ''}
    <ul class="mgr-list">${state.managers.map(x => `<li>
      <span>${esc(x.name)}</span>
      <span><button class="mini" data-action="rename" data-id="${x.id}">Rename</button>
      <button class="mini danger" data-action="delete-manager" data-id="${x.id}">Delete</button></span></li>`).join('')}</ul>
  </section>
  <section class="card">
    <h2>Full backup / export</h2>
    <p class="muted small">Export or import the entire league JSON (all managers + all local results).</p>
    <div class="row wrap">
      <button data-action="export">Export league JSON</button>
      <label class="filebtn">Import league JSON<input type="file" accept=".json,application/json" data-action="league-file" hidden></label>
    </div>
    <form data-form="import-league" class="stack paste-league">
      <textarea name="json" rows="2" placeholder="…or paste a full league JSON here"></textarea>
      <button>Import pasted JSON</button>
    </form>
    <p class="muted small">${DATA.players.length} players · ${DATA.players.filter(p => !p.verified).length} unverified · ${DATA.statsIndex.availableGws?.length || 0} published GWs</p>
    <button class="danger small-btn" data-action="reset">Reset everything</button>
  </section>`;
}

// ---------- Events ----------

function onClick(e) {
  const el = e.target.closest('[data-action],[data-tab]');
  if (!el || el.disabled) return;
  if (el.dataset.tab && !el.dataset.action) {
    ui.tab = el.dataset.tab;
    ui.selected = null;
    render();
    window.scrollTo(0, 0);
    return;
  }
  const m = activeManager();
  const id = el.dataset.id;
  const locked = isLocked();
  const editing = ['add', 'remove', 'confirm', 'pick', 'captain', 'vice', 'bench-up', 'bench-down'];
  if (locked && editing.includes(el.dataset.action)) return toast('Locked – results are in for this gameweek');

  switch (el.dataset.action) {
    case 'rules':
      showRulesModal();
      return;
    case 'player-info':
      showPlayerModal(id);
      return;
    case 'inspect':
      e.stopPropagation();
      showInspectManagerModal(id);
      return;
    case 'add': addPlayer(m, id); break;
    case 'remove': removePlayer(m, id); break;
    case 'confirm': confirmSquad(m); break;
    case 'pos': ui.pos = el.dataset.pos; break;
    case 'pick':
      if (ui.selected && ui.selected !== id) { swap(m, ui.selected, id); ui.selected = null; }
      else ui.selected = ui.selected === id ? null : id;
      break;
    case 'deselect': ui.selected = null; break;
    case 'captain': setCaptain(m, ui.selected); ui.selected = null; break;
    case 'vice': setViceCaptain(m, ui.selected); ui.selected = null; break;
    case 'bench-up': moveBench(m, id, -1); break;
    case 'bench-down': moveBench(m, id, 1); break;
    case 'share-team': {
      if (!m) return;
      const msg = E.formatManagerForDiscord(m, state.currentGw, player, fixtureText);
      showFile(`${m.name}-gw${state.currentGw}.txt`, msg, null, { title: 'Share to Discord' });
      return;
    }
    case 'discord-recap': {
      const gw = Number(el.dataset.gw);
      const msg = E.formatDiscordRecap(state, gw, player);
      showFile(`gw${gw}-recap.txt`, msg, null, { title: `GW ${gw} Discord Recap` });
      return;
    }
    case 'sync-published':
      syncPublishedStats({ silent: false }).then(() => render());
      return;
    case 'advance': {
      if (state.currentGw >= MAX_GW) return toast(`Season ends at GW ${MAX_GW}`);
      const incomplete = state.managers.filter(x => x.confirmed && (x.squad.length < SQUAD_SIZE || xiProblems(x.picks.starters).length));
      const warn = incomplete.length
        ? ` Warning: ${incomplete.map(x => x.name).join(', ')} ha${incomplete.length > 1 ? 've' : 's'} an incomplete squad or invalid XI.`
        : '';
      ask(`Finish GW ${state.currentGw} and start GW ${state.currentGw + 1}? Lineups for GW ${state.currentGw} will be frozen.${warn}`,
        { okText: `Start GW ${state.currentGw + 1}` }).then(ok => ok && advanceGw());
      return;
    }
    case 'load-stats': {
      const gw = Number(document.querySelector('[name=gw]').value);
      fetch(`data/stats_gw${gw}.csv`, { cache: 'no-cache' })
        .then(r => { if (!r.ok) throw new Error(); return r.text(); })
        .then(text => importStats(gw, text))
        .catch(() => toast(`Couldn't load data/stats_gw${gw}.csv`));
      return;
    }
    case 'template': return showFile(`stats_gw${state.currentGw}.csv`, statsTemplate(), 'text/csv');
    case 'delete-results': {
      const delGw = Number(el.dataset.gw);
      ask(`Delete GW ${delGw} results?`, { okText: 'Delete', danger: true }).then(ok => {
        if (!ok) return;
        delete state.results[delGw];
        // Unfreeze currentGw history snapshots so edits made after deletion take effect on re-import!
        if (delGw === state.currentGw) {
          for (const mgr of state.managers) {
            if (mgr.history) delete mgr.history[delGw];
          }
        }
        ui.resultsGw = null;
        rebuildSeasonStats();
        save();
        render();
      });
      return;
    }
    case 'activate': state.activeId = id; ui.selected = null; save(); break;
    case 'rename': {
      const x = state.managers.find(y => y.id === id);
      ask('New name', { okText: 'Rename', value: x.name }).then(name => {
        if (!name || !name.trim()) return;
        x.name = name.trim().slice(0, 24);
        touchManager(x);
        save();
        render();
      });
      return;
    }
    case 'delete-manager': {
      const x = state.managers.find(y => y.id === id);
      ask(`Delete ${x.name} and their team?`, { okText: 'Delete', danger: true }).then(ok => {
        if (!ok) return;
        state.managers = state.managers.filter(y => y.id !== id);
        if (state.activeId === id) state.activeId = state.managers[0]?.id || null;
        rebuildSeasonStats();
        save();
        render();
      });
      return;
    }
    case 'export':
      return showFile('j1-fantasy-league.json', JSON.stringify(state), 'application/json');
    case 'reset':
      ask('Delete all managers and results on this device?', { okText: 'Delete all', danger: true }).then(ok => {
        if (!ok) return;
        state = newState();
        rebuildSeasonStats();
        save();
        render();
      });
      return;
    default: return;
  }
  render();
}

function onSubmit(e) {
  const form = e.target.closest('form[data-form]');
  if (!form) return;
  e.preventDefault();
  const data = new FormData(form);
  if (form.dataset.form === 'add-manager') {
    const name = String(data.get('name')).trim().slice(0, 24);
    if (!name) return;
    if (state.managers.length >= MAX_MANAGERS) return toast(`Max ${MAX_MANAGERS} managers`);
    const m = newManager(name);
    state.managers.push(m);
    state.activeId = m.id;
    ui.tab = 'squad';
    save();
    render();
  } else if (form.dataset.form === 'import-codes') {
    importManagerCodes(String(data.get('codes')));
    form.reset();
  } else if (form.dataset.form === 'import-league') {
    importLeague(String(data.get('json')));
    form.reset();
  } else if (form.dataset.form === 'import') {
    importStats(Number(data.get('gw')), String(data.get('csv')));
  }
}

function onChange(e) {
  const el = e.target;
  if (el.id === 'manager-select') { state.activeId = el.value; ui.selected = null; save(); render(); }
  else if (el.id === 'f-club') { ui.club = el.value; renderPlayerList(activeManager()); }
  else if (el.id === 'f-sort') { ui.sort = el.value; renderPlayerList(activeManager()); }
  else if (el.dataset.action === 'results-gw') { ui.resultsGw = Number(el.value); render(); }
  else if (el.dataset.action === 'stats-file' && el.files[0]) {
    const gw = Number(document.querySelector('[name=gw]').value);
    el.files[0].text().then(text => importStats(gw, text));
    el.value = '';
  } else if (el.dataset.action === 'league-file' && el.files[0]) {
    el.files[0].text().then(importLeague);
    el.value = '';
  }
}

function onInput(e) {
  if (e.target.id === 'f-search') { ui.search = e.target.value; renderPlayerList(activeManager()); }
}

async function start() {
  try {
    await loadData();
  } catch {
    $('#view').innerHTML = `<section class="card"><h2>Couldn't load data</h2>
      <p>The game reads <code>data/players.json</code> and <code>data/fixtures.json</code>. Browsers block that when the page is opened as a file, so serve the folder instead, e.g. <code>python3 -m http.server</code> and open <code>http://localhost:8000</code>.</p></section>`;
    return;
  }
  state = loadState();
  if (!activeManager()) state.activeId = state.managers[0]?.id || null;
  await syncPublishedStats({ silent: true });
  document.addEventListener('click', onClick);
  document.addEventListener('submit', onSubmit);
  document.addEventListener('change', onChange);
  document.addEventListener('input', onInput);
  render();
}

start();
