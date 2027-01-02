import { DATA } from './data.js';
import { Game } from './engine.js';
import { handle, act, newRun, view, dayOf, monday, rulesFor, RULES, EVENT, Oops } from './core.js';
import { LOOK, defs, shirt, machine, hero, scenes, map } from './art.js';
import { CONFIG } from './config.js';
import { seasonImage } from './image.js';
import { OPEN, BRAND } from './brand.js';

const HERE = new URL('.', import.meta.url).href;

const $ = s => document.querySelector(s);
const app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode: play on without saving */ } };
const clubName = id => Game.club(id).name;
const niceDay = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
let toastTimer;
function toast(t) { const e = $('#toast'); e.textContent = t; e.className = 'on'; clearTimeout(toastTimer); toastTimer = setTimeout(() => { e.className = ''; }, 4000); }

// ---------- where games are saved ----------
// Guests keep everything in this browser. The preview adds sample rivals so the tables have people in them.
const SAMPLE = ['Kenji', 'Aoi', 'Marcus', 'Yui', 'Tom B', 'Sakura', 'Diego', 'Hana', 'Pete'];
function localStore(key, demo) {
  const db = read(key, null) || { name: '', runs: {} };
  const keep = () => write(key, db);
  const plus = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  return {
    seed: (day, n) => `open/${day}/${n}`,
    player: u => { if (!db.name) { db.name = u.name; keep(); } return { name: db.name }; },
    draw: (_d, _n, seed, club) => ({ seed, club }),
    runs: (_u, day) => structuredClone(db.runs[day] || []),
    create: (_u, day, n, state) => { const r = { n, state, ver: 1, done: false }; (db.runs[day] ||= []).push(r); keep(); return r; },
    save: (_u, day, n, ver, state, res) => { const r = db.runs[day].find(x => x.n === n); if (r.ver !== ver) return false; Object.assign(r, { state, ver: ver + 1, done: !!res, res }); keep(); return true; },
    board: (_u, from, to) => {
      const today = dayOf();
      if (demo && from > today) { from = plus(today, -13); to = today; } // the preview pretends the season is under way
      if (to > today) to = today;
      const row = (name, get, me) => {
        const all = [];
        for (let d = from; d <= to; d = plus(d, 1)) all.push(...get(d));
        return { name, me, pts: all.reduce((t, x) => t + x.pts, 0), played: all.length, unbeaten: all.filter(x => !x.l).length, best: Math.max(0, ...all.map(x => x.pts)) };
      };
      const rows = [row(db.name, d => (db.runs[d] || []).filter(r => r.done).map(r => r.res), true)];
      if (demo) for (const n of SAMPLE) rows.push(row(n, d => { const r = Game.rng(n + d); return Array.from({ length: Math.floor(r() * 4) }, () => ({ pts: Math.round(60 + r() * 42), l: r() < 0.06 ? 0 : 3 })); }));
      rows.sort((a, b) => b.pts - a.pts || b.unbeaten - a.unbeaten);
      rows.forEach((r, i) => { r.place = i && rows[i - 1].pts === r.pts && rows[i - 1].unbeaten === r.unbeaten ? rows[i - 1].place : i + 1; });
      return rows.filter(r => r.played);
    },
    rename: (_u, n) => { db.name = n; keep(); return true; },
    forget: (_u, day) => { if (db.runs[day]?.length) return false; db.name = ''; db.runs = {}; keep(); return true; },
    game: OPEN ? 'open' : 'patron', join: () => true,
  };
}

const online = CONFIG.url && CONFIG.key;
let sb = null, session = null, demoIn = CONFIG.demo && read('muhai.demo', false);
const signedIn = () => !!session || demoIn;
let guest;
async function api(action, args = {}) {
  if (!session) { guest ||= localStore(demoIn ? 'muhai.demo.v4' : 'muhai.guest.v4', demoIn); return handle(guest, { id: 'me', name: demoIn ? 'You' : 'Guest' }, action, args); }
  let res;
  try {
    const { data } = await sb.auth.getSession();
    res = await fetch(`${CONFIG.url}/functions/v1/muhai`, { method: 'POST', headers: { apikey: CONFIG.key, Authorization: `Bearer ${data.session?.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action, game: OPEN ? 'open' : 'patron', ...args }) });
  } catch { throw new Oops("Can’t reach the server. Check your connection and try again"); }
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Oops(out.error || 'Something went wrong. Try again');
  return out;
}

// ---------- state ----------
const old = read('muhai.v2', {});
const S = { club: old.club || 'FUK', shape: old.shape || '4-3-3', blind: !!old.blind, best: old.best || null, free: null, ...read('muhai.v3', {}) };
const save = () => write('muhai.v3', S);
const ui = { page: 'home', me: null, run: null, mode: '', shown: 38, span: 'week', rows: null, dot: '', confirm: '', out: '', rep: null };
let timer, busy = false;
const freeView = () => ({ ...view(S.free.run, 0), code: `${S.free.run.club}-${S.free.run.seed}` });
const label = () => (ui.mode === 'free' ? `Draw ${ui.run.code}` : `${niceDay(ui.me.day)}, draw ${ui.run.n}`);

// ---------- pages ----------
function season() {
  const d = ui.me.day;
  if (d < RULES.start) return `The competition starts on ${niceDay(RULES.start)}. Until then it’s a beta: scores go on a test table, and everyone starts from zero on the day.`;
  if (d > RULES.end) return 'The winter competition has finished. J1 is back!';
  return `Week ${weekNo()} of 7. Ends ${weekEnd()} your time${weekNo() < 7 ? ', then a new week starts from zero' : ', the day before J1 restarts'}.`;
}
// The public one-day special, in the viewer's own time.
const at = ms => new Date(ms).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
const opens = Date.parse(EVENT.day + 'T00:00:00+09:00'), closes = Date.parse(EVENT.closes), places = Date.parse(EVENT.week + 'T00:00:00+09:00');
const special = () => ({ soon: `It opens ${at(opens)} and closes ${at(closes)}, your time.`, live: `It closes ${at(closes)}, your time. Finish your season before then or it won’t count.`, over: ui.me.day < EVENT.week ? `That’s it, the special has finished. The top three get confirmed ${at(places)}, your time.` : 'The special has finished. Thanks for playing.' }[phase()]);
const phase = () => ui.me.phase || (Date.now() >= closes ? 'over' : ui.me.day < EVENT.day ? 'soon' : 'live');
const names = a => a.map(esc).join(', ').replace(/, ([^,]*)$/, ' and $1');
const weekNo = () => Math.floor((Date.parse(monday(ui.me.day)) - Date.parse(RULES.start)) / 6048e5) + 1;
// A week closes at midnight in Japan after its Sunday (or after the last day of the season).
function weekEnd() {
  const sunday = new Date(Date.parse(monday(ui.me.day) + 'T00:00:00+09:00') + 7 * 864e5), last = new Date(Date.parse(RULES.end + 'T00:00:00+09:00') + 864e5);
  return (sunday < last ? sunday : last).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
}
function ticket(d) {
  const cta = { new: 'Play', open: 'Carry on', done: 'See it again' }[d.status];
  return `<button class="ticket" data-a="draw" data-n="${d.n}" style="--c:${LOOK[d.club][0]}"><span class="stub">${shirt(d.club)}</span><span class="in"><span><span class="small">Draw ${d.n}</span><b>${esc(clubName(d.club))}</b><span class="small">${d.status === 'done' ? `${d.w}W ${d.d}D ${d.l}L, <strong>${d.pts} pts</strong>, ${Game.ord(d.pos)}` : LOOK[d.club][3]}</span></span><span class="cta ${d.status === 'done' ? 'done' : ''}">${cta}</span></span></button>`;
}
const beta = () => ui.me.day < RULES.start;
function board() {
  const spans = [['week', 'This week'], ...(!beta() && weekNo() > 1 ? [['last', 'Last week']] : []), ['today', 'Today'], ['all', beta() ? 'Beta' : 'All winter']], rows = ui.rows;
  const won = !OPEN && ui.span === 'last' && rows ? rows.filter(r => r.place === 1).map(r => esc(r.name)).join(' and ') : '';
  return `<div class="panel">${OPEN ? '' : `<div class="tabs">${spans.map(([k, t]) => `<button data-a="span" data-k="${k}" class="${ui.span === k ? 'on' : ''}" aria-pressed="${ui.span === k}">${t}</button>`).join('')}</div>`}
    ${OPEN && ui.me.through?.length ? `<p style="margin-bottom:8px">🏆 Through to the patrons’ game: <b>${names(ui.me.through)}</b></p>` : ''}${won ? `<p style="margin-bottom:8px">🏆 Week ${weekNo() - 1} winner: <b>${won}</b></p>` : ''}${!rows ? '<p>Loading the table…</p>' : rows.length ? `<table><thead><tr><th>#</th><th>Player</th><th class="n">Played</th><th class="n">Avg</th><th class="n opt">Unbeaten</th><th class="n">Pts</th></tr></thead><tbody>${rows.map(r => `<tr class="${r.me ? 'me' : ''}"><td>${r.place}</td><td>${esc(r.name)}</td><td class="n">${r.played}</td><td class="n">${(r.pts / r.played).toFixed(1)}</td><td class="n opt">${r.unbeaten}</td><td class="n"><b>${r.pts}</b></td></tr>`).join('')}</tbody></table>` : `<p>${OPEN && phase() === 'soon' ? 'The table starts empty when the special opens.' : 'Nobody has finished a season yet. Be first.'}</p>`}
    ${CONFIG.demo ? '<p class="small" style="margin-top:10px">Preview: the other players here are made up.</p>' : ''}</div>`;
}
const members = () => online || CONFIG.demo;
const privacy = '<p class="small" style="margin-top:10px">We keep your Discord name, email and picture link for sign-in, plus your results. Only your name and scores show on the leaderboard. You can delete everything from this page.</p>';
const prize = 'The top three who aren’t already patrons get into the patrons’ game, where the prizes are.';
const box = (h, p, b, more = '') => `<section class="band deep"><div class="wrap comp"><div><h2>${h}</h2><p style="margin:12px 0 18px;max-width:34em">${p}</p>${b}${more}</div></div></section>`;
function competition() {
  const go = '<button class="go" data-a="signin">Sign in with Discord</button>', free = '<a class="go" href="../gachaleven/">Play Gachaleven</a>';
  if (!signedIn()) return !members() ? '' : OPEN ? box('One day. One draw. Top three go through', `${phase() === 'over' ? '' : `It’s free and open to everyone. Sign in with Discord and you get one go at it. ${prize} `}${special()}`, go, privacy)
    : box('Patrons only', `Sign in with Discord to play. You get three draws a day, and every point you win counts towards that week’s leaderboard. ${season()}`, go, `${phase() === 'over' ? '' : '<p style="margin-top:14px">Not a patron? <a href="../gachaleven/">Gachaleven is a free one-day special</a>, and the top three get in here.</p>'}${privacy}`);
  if (ui.me.locked) return box('This one’s for patrons', 'Already a patron? Open the link from the patrons’ Discord channel and you’re in. ' + (phase() === 'over' ? '' : 'If not, Gachaleven is a free one-day special of the same game, and its top three get in here.'), phase() === 'over' ? '' : free, `<p style="margin-top:14px"><button type="button" class="text" data-a="forget">${ui.confirm === 'forget' ? 'This can’t be undone. Tap again' : 'Delete my account and results'}</button></p>`);
  const pass = OPEN && ui.me.pass === 'guest' ? '<p class="note">🏆 You finished in the top three, so you’re in the patrons’ game this week. <a href="../muhai/">Go and play it</a>.</p>'
    : !OPEN && ui.me.pass === 'guest' ? '<p class="note">🏆 You finished in the top three on Gachaleven, so you’re in with the patrons until the end of this week. Good luck.</p>'
    : !OPEN && ui.me.through?.length ? `<p class="note">This week’s guests from Gachaleven: <b>${names(ui.me.through)}</b></p>` : '';
  const t = ui.me.week, all = ui.me.total;
  return `<section class="band deep"><div class="wrap"><div class="head"><h2>Leaderboard</h2><p>${OPEN ? special() : season()}</p></div>${pass}
    <div class="comp">${board()}<div class="side"><div class="panel"><p class="small">${OPEN ? 'Your score' : 'Your week'}</p><p class="total">${t ? t.pts : 0}<span> pts</span></p><p>${t ? (OPEN ? Game.ord(t.place) : `${Game.ord(t.place)} after ${t.played} season${t.played === 1 ? '' : 's'}`) : 'Finish a season to get on the board'}</p>${all && !OPEN ? `<p class="small" style="margin-top:8px">${beta() ? 'Beta' : 'All winter'}: <b>${all.pts} pts</b>, ${Game.ord(all.place)}</p>` : ''}</div>
      <form class="panel" data-f="name"><div class="row"><label>Your name in the table<input type="text" name="name" id="pname" value="${esc(ui.me.name)}" maxlength="24" required></label><button class="alt">Save</button></div><button type="button" class="text" data-a="forget">${ui.confirm === 'forget' ? 'This can’t be undone. Tap again' : 'Delete my account and results'}</button></form>
      <p class="small">${OPEN ? prize : 'Every season you finish adds its points to your week. The weekly table decides the prize, and All winter keeps everything added up.'} Level on points? ${OPEN ? 'Goal difference decides it.' : 'Most unbeaten seasons, then goal difference.'}</p></div></div></div></section>`;
}
function dotInfo(games) {
  const id = ui.dot, l = LOOK[id];
  if (!l) return games ? 'Tap a club to see both games against them. Left half of the dot is home, right half is away.' : 'Tap a club to see where you’re off to.';
  const g = (games || []).filter(m => m.id === id);
  return `<b>${esc(clubName(id))}</b> <span lang="ja">${l[3]}</span><br>${l[4]}. Away-day food: ${l[5]}.${g.map(m => `<br>MW${m.mw}, ${m.home ? 'home' : 'away'}: <b>${m.f}-${m.g}</b>`).join('')}`;
}
function home() {
  const m = ui.me, gate = (members() && !signedIn()) || m.locked, left = (m.draws || []).filter(d => d.status !== 'done').length;
  return `<section class="hero">${hero()}<div><div class="wrap" style="position:static"><h1 tabindex="-1" class="${OPEN ? 'long' : ''}">${BRAND.h1}</h1></div></div></section>
  <section class="band"><div class="wrap"><p class="lead">${BRAND.lead}</p>${gate ? '' : OPEN && phase() !== 'live' ? `<div class="head"><h2>${phase() === 'soon' ? 'One day. One draw. Opening soon' : 'The special has finished'}</h2></div><p>${phase() === 'soon' ? `${special()} Get some practice in with free play below.` : 'You can still have a go on free play below.'}</p>` : `<div class="head">${OPEN ? `<h2>Your one draw</h2><p>${left ? 'One chance, so make it count.' : 'That’s you done. Good luck.'}</p>` : `<h2>Today’s three draws</h2><p>${left ? `${left} left today.` : 'All done for today.'} New ones at midnight in Japan (3pm UK).</p>`}</div>
    <div class="tickets">${m.draws.map(ticket).join('')}</div>
    <div class="opts"><label>Formation<select id="shape">${Object.keys(Game.SHAPES).map(s => `<option ${s === S.shape ? 'selected' : ''}>${s}</option>`).join('')}</select></label><label class="check"><input type="checkbox" id="blind" ${S.blind ? 'checked' : ''}>Hide ratings (hard mode)</label></div>`}</div></section>
  ${competition()}
  <section class="band"><div class="wrap away"><div>${map(DATA.clubs, '', [], ui.dot)}</div><div><h2>20 clubs, one unbeaten run</h2><p id="dot" style="margin-top:12px">${dotInfo()}</p></div></div></section>
  ${gate ? '' : `<section class="band deep"><div class="wrap"><h2>Free play</h2><p style="margin:8px 0 16px">As many goes as you like. These don’t count towards the leaderboard.${S.best ? ` Your best: ${S.best.w}W ${S.best.d}D ${S.best.l}L with ${esc(clubName(S.best.club))}.` : ''}</p>
    <div class="free"><form class="row" data-f="free"><label>Take over<select name="club" id="club">${DATA.clubs.map(c => `<option value="${c.id}" ${c.id === S.club ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label><button class="go">Play</button></form>
    <form class="row" data-f="code"><label>Play a friend’s draw code<input type="text" name="code" id="code" placeholder="FUK-7QK2M" autocomplete="off" required></label><button class="alt">Play</button></form></div>
    ${S.free && !S.free.run.done ? `<p style="margin-top:12px"><button class="text" data-a="resume">Carry on with ${esc(clubName(S.free.run.club))}</button></p>` : ''}</div></section>`}
  <section class="band"><div class="wrap"><h2 style="margin-bottom:14px">How it works</h2><ol class="how"><li>You take over a J1 club and keep one player from its current squad.</li><li>Every capsule holds a J.League Best XI from 2019 to 2026, or a current J1 squad. Take one player from it.</li><li>You get ${Game.REROLLS[rulesFor(ui.me.day)] === 2 ? 'two' : 'three'} skips. A capsule nobody fits from doesn’t use one up.</li><li>Players who share a club lift the whole team, whatever the year. It’s worth up to +5.</li><li>Then it’s 38 games on your club’s real 2026/27 fixture list. Everyone gets the same capsules, but the season is your own, so copying a mate’s XI won’t copy their results.</li></ol></div></section>`;
}
function pitch(r) {
  const n = Game.SHAPES[r.shape], link = Game.links(r.xi);
  return `<div><div class="pitch">${[3, 2, 1, 0].map(i => { const q = Game.POS[i], ps = r.xi.filter(p => p.q === q); return `<div class="line">${Array.from({ length: n[i] }, (_, k) => (ps[k] ? `<div class="slot">${shirt(ps[k].k, ps[k].r ?? '?')}<span>${esc(ps[k].n)}</span></div>` : `<div class="slot"><i>${q}</i></div>`)).join('')}</div>`; }).join('')}</div>
    <div class="info"><p><b>Club links +${link.bonus}</b>${link.bonus >= 5 ? ' (max)' : ''}</p><p>${link.groups.length ? link.groups.map(g => `${esc(clubName(g[0].k))} ×${g.length}`).join(', ') : 'Players who share a club lift the whole team. Any year counts.'}</p></div></div>`;
}
const sub = r => `<div class="wrap sub"><span>${esc(clubName(r.club))}</span><span>${esc(label())}</span></div>`;
function draft() {
  const r = ui.run, c = r.cap;
  return `${sub(r)}<div class="wrap draft"><section><div class="pull">${machine()}<div><p>${c ? esc(c.sub) : `Player ${r.xi.length + 1} of 11`}</p><h2 tabindex="-1">${c ? esc(c.title) : r.own ? 'Keep one' : 'Turn the crank'}</h2>
    <div class="acts">${!c ? `<button class="go" data-a="spin">${r.own ? 'Meet the squad' : 'Spin'}</button>` : r.own ? '' : c.fits ? `<button class="alt" data-a="skip" ${r.rr ? '' : 'disabled'}>Skip (${r.rr} left)</button>` : '<button class="go" data-a="skip">Nobody fits, spin again</button>'}</div></div></div>
    ${c ? `<div class="cards">${c.players.map((p, i) => {
      const w = Game.why(r.xi, r.shape, p), l = !w && r.xi.some(x => x.k === p.k);
      const h = [p.c, p.m && (c.title.startsWith('2026') ? 'Best Player' : 'MVP'), p.t && 'Top scorer', p.b > 1 && `${p.b}× Best XI`, p.g && `${p.g} goal${p.g > 1 ? 's' : ''}`, p.a && `${p.a} assist${p.a > 1 ? 's' : ''}`].filter(Boolean).join(' · ');
      return `<button class="card" data-a="pick" data-i="${i}" ${w ? 'disabled' : ''}><span class="pos">${p.q}</span>${shirt(p.k)}<span><b>${esc(p.n)}</b><span class="ja" lang="ja">${esc(p.j)}</span><small>${esc(w || h)}${l ? ' <span class="link">Club link</span>' : ''}</small></span><span class="r">${p.r ?? ''}</span></button>`;
    }).join('')}</div>` : `<p style="margin-top:16px">${r.own ? `You’re the new boss at ${esc(clubName(r.club))}. Pick one player from the current squad to build around.` : 'Best XI from 2019 to 2026, or a current J1 squad? Let’s see.'}</p>`}</section><section>${pitch(r)}</section></div>`;
}
function result() {
  const r = ui.run, s = r.s, k = ui.shown, all = k >= 38, g = s.games.slice(0, k), c = x => g.filter(m => m.res === x).length;
  const pos = r.table.findIndex(t => t.id === r.club) + 1, v = Game.verdict(s, pos), first = g.find(m => m.res === 'L'), last = g[k - 1];
  if (all && !ui.rep) ui.rep = Game.replays(r.xi, r.club);
  const clean = s.games.filter(m => !m.g).length;
  return `${all ? `<div class="frame">${scenes[v[2]]()}</div>` : ''}${sub(r)}<div class="wrap res"><section>
    <h1 class="kan" tabindex="-1" lang="ja">${all ? v[0] : `MW${k}`}</h1><p style="font-size:19px;font-weight:700;margin-top:8px">${all ? v[1] + (ui.mode === 'day' && signedIn() ? ` That’s ${s.pts} points ${OPEN ? 'on the board' : 'on your week'}.` : '') : first ? 'The run is over. Keep going.' : 'Still unbeaten…'}</p>
    <div class="rec"><span><b>${c('W')}</b>won</span><span><b>${c('D')}</b>drawn</span><span><b>${c('L')}</b>lost</span><span><b>${3 * c('W') + c('D')}</b>pts</span></div>
    ${!all && last ? `<div class="now">${shirt(last.id)}<span><b>${esc(last.opp)}</b> (${last.home ? 'H' : 'A'})<br><span class="small">${last.home ? 'At home' : `${LOOK[last.id][4]}, ${LOOK[last.id][5]}`}</span></span><span class="big">${last.f}-${last.g}</span></div>` : ''}
    <div class="grid">${s.games.map((m, i) => (i < k ? `<div class="g ${m.res}" title="MW${m.mw} ${esc(m.opp)} (${m.home ? 'H' : 'A'})">${m.f}-${m.g}</div>` : '<div class="g"></div>')).join('')}</div>
    <p class="key"><span><i style="background:var(--yel)"></i>Won</span><span><i style="background:#fff"></i>Drawn</span><span><i style="background:var(--red)"></i>Lost</span></p>
    <div class="acts">${all ? `<button class="go" data-a="saveimg">Save image</button><button class="go" data-a="copyimg">Copy image</button><button class="alt" data-a="share">Copy result as text</button><button class="alt" data-a="lineup">Copy lineup as text</button>${ui.mode === 'free' ? '<button class="alt" data-a="again">Play again</button>' : ''}<button class="alt" data-a="home">Back to draws</button>` : '<button class="alt" data-a="jump">Skip to the end</button>'}</div>${ui.out}
    <div style="margin-top:22px">${map(DATA.clubs, r.club, g, ui.dot)}<p id="dot">${dotInfo(g)}</p></div></section>
    <section class="stack">${all ? `<div class="panel"><h3>${first ? `First defeat: MW${first.mw}` : 'Nobody beat you'}</h3>${first ? `<p>${esc(first.opp)} (${first.home ? 'H' : 'A'}), ${first.f}-${first.g}</p>` : ''}<ul class="facts">${s.scorers.map(([n, x]) => `<li><b>${esc(n)}</b><span>${x} goals</span></li>`).join('')}<li><b>Clean sheets</b><span>${clean}</span></li><li><b>Goals for and against</b><span>${s.gf}-${s.ga}</span></li></ul></div>
      <div class="panel"><h3>Lucky or good?</h3><p style="margin-top:6px">We played this XI’s season ${ui.rep.n} more times. It averages <b>${ui.rep.pts} points</b> and goes unbeaten <b>${ui.rep.unbeaten < 1 ? 'less than 1' : Math.round(ui.rep.unbeaten)}%</b> of the time. You got ${s.pts}${s.pts > ui.rep.pts + 3 ? ', so the football gods were kind' : s.pts < ui.rep.pts - 3 ? ', so you were robbed' : ', about right'}.</p></div>` : ''}
      ${pitch(r)}
      ${all ? `<details class="panel"><summary><b>Final J1 table</b> (you finished ${Game.ord(pos)})</summary><table><thead><tr><th>#</th><th>Club</th><th class="n">W-D-L</th><th class="n">GD</th><th class="n">Pts</th></tr></thead><tbody>${r.table.map((t, i) => `<tr class="${t.id === r.club ? 'me' : ''}"><td>${i + 1}</td><td>${esc(t.name)}</td><td class="n">${t.w}-${t.d}-${t.l}</td><td class="n">${t.gf - t.ga}</td><td class="n">${t.pts}</td></tr>`).join('')}</tbody></table></details>` : ''}</section></div>`;
}

function draw(focus) {
  clearTimeout(timer);
  $('#who').innerHTML = signedIn() ? `<span>${esc(ui.me?.name)}</span><button class="text" data-a="signout">Sign out</button>` : online || CONFIG.demo ? '<button class="text" data-a="signin">Sign in</button>' : '';
  app.innerHTML = defs + (ui.page === 'home' ? home() : ui.run.done ? result() : draft());
  if (focus) { scrollTo(0, 0); app.querySelector('h1,h2')?.focus({ preventScroll: true }); }
  if (ui.page === 'run' && ui.run.done && ui.shown < 38) timer = setTimeout(() => { ui.shown++; draw(ui.shown === 38); }, calm ? 0 : 160);
}
async function goHome() {
  ui.page = 'home'; ui.run = null; ui.dot = ''; ui.confirm = '';
  ui.me = await api('me');
  draw(true); loadBoard();
}
async function loadBoard() {
  if (!signedIn() || ui.me.locked) return;
  const want = ui.span;
  ui.rows = null; draw();
  const { rows } = await api('board', { span: want });
  if (want === ui.span) { ui.rows = rows; if (ui.page === 'home') draw(); }
}
function show(run, mode, fresh) {
  Object.assign(ui, { page: 'run', run, mode, dot: '', out: '', rep: null, shown: run.done && fresh ? 0 : 38 });
  if (run.done && mode === 'free' && fresh && (!S.best || run.s.pts > S.best.pts)) { S.best = { w: run.s.w, d: run.s.d, l: run.s.l, pts: run.s.pts, club: run.club }; save(); }
  draw(true);
}
async function move(what, i) {
  if (ui.mode === 'free') { S.free.run = act(S.free.run, what, i); save(); show(freeView(), 'free', true); } else show(await api(what, { n: ui.run.n, i }), 'day', true);
}
function startFree(club, seed) { S.free = { run: newRun(seed, club, { shape: S.shape, blind: S.blind }) }; save(); show(freeView(), 'free'); }
const newSeed = () => Array.from(crypto.getRandomValues(new Uint8Array(5)), b => '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'[b % 32]).join('');
const copy = async t => { try { await navigator.clipboard.writeText(t); return true; } catch { return false; } };
const sure = k => { if (ui.confirm === k) { ui.confirm = ''; return true; } ui.confirm = k; draw(); return false; };

// The names sit behind a spoiler on the daily draws, because everyone gets the same capsules.
function lineupText() {
  const r = ui.run, hide = ui.mode === 'day' ? '||' : '', link = Game.links(r.xi);
  const rows = [['FWD', '🔴'], ['MID', '🟡'], ['DEF', '🔵'], ['GK', '🟠']].map(([q, dot]) => `${dot} **${q}** ${r.xi.filter(p => p.q === q).map(p => `${p.n} (${p.r})`).join(', ')}`);
  if (link.bonus) rows.push(`🔗 Club links +${link.bonus}: ${link.groups.map(g => `${clubName(g[0].k)} ×${g.length}`).join(', ')}`);
  return [`**${BRAND.tag} lineup** · ${label()} · ${r.shape}`, `${clubName(r.club)}: ${r.s.w}W ${r.s.d}D ${r.s.l}L · **${r.s.pts} pts**`, hide + rows.join('\n') + hide].join('\n');
}
async function copyOut(t, rows) {
  const ok = await copy(t);
  ui.out = `<p style="margin-top:12px">${ok ? 'Copied. Paste it anywhere you like.' : 'Select this and copy it:'}</p><textarea id="out" rows="${rows}" readonly aria-label="Text for Discord">${esc(t)}</textarea>`;
  draw(); if (!ok) $('#out').select();
}
// Kept so Save then Copy doesn't draw it twice.
let shot = { run: null };
function picture() {
  if (shot.run !== ui.run) shot = { run: ui.run, blob: seasonImage(ui.run, label()) };
  return shot.blob;
}
async function showImage(msg) {
  if (shot.url) URL.revokeObjectURL(shot.url);
  shot.url = URL.createObjectURL(await picture());
  ui.out = `<p style="margin-top:12px">${msg}${ui.mode === 'day' ? ' It shows your XI, so mark it as a spoiler in Discord.' : ''}</p><img src="${shot.url}" class="shot" alt="Your season: result, all 38 scores and your XI">`;
  draw();
}
const imageName = () => `${ui.mode === 'day' ? 'SPOILER_' : ''}${BRAND.file}-${label().toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`; // Discord hides files that start with SPOILER_
const on = {
  saveimg: async () => {
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(await picture()), download: imageName() });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 6e4);
    await showImage('Saved. Nothing downloaded? Press and hold the picture to save it.');
  },
  copyimg: async () => {
    let ok = true;
    // The picture goes in as a promise, because Safari only allows copying straight from the tap.
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': picture() })]); } catch { ok = false; }
    await showImage(ok ? 'Copied. Paste it into Discord.' : 'This browser won’t copy pictures. Press and hold it, or use Save image.');
  },
  home: goHome,
  draw: async b => { const d = ui.me.draws[b.dataset.n - 1]; show(await api('start', { n: d.n, shape: S.shape, blind: S.blind }), 'day'); },
  spin: async () => { const m = $('.machine'); m.classList.add('spin'); $('[data-a=spin]').disabled = true; await new Promise(r => setTimeout(r, calm ? 0 : 700)); await move('spin'); },
  skip: () => move('skip'),
  pick: b => move('pick', Number(b.dataset.i)),
  jump: () => { ui.shown = 38; draw(true); },
  resume: () => show(freeView(), 'free'),
  again: () => startFree(ui.run.club, newSeed()),
  share: () => { const r = ui.run; return copyOut(Game.share(r.s, r.club, label(), r.table.findIndex(x => x.id === r.club) + 1).replace('無敗 MUHAI', BRAND.tag) + (OPEN ? `\nPlay free: ${HERE}` : ''), OPEN ? 8 : 7); },
  lineup: () => copyOut(lineupText(), 9),
  span: b => { ui.span = b.dataset.k; return loadBoard(); },
  dot: b => { ui.dot = b.dataset.id; app.querySelectorAll('.dot').forEach(d => d.classList.toggle('sel', d === b)); $('#dot').innerHTML = dotInfo(ui.page === 'run' ? ui.run.s.games.slice(0, ui.shown) : null); },
  forget: async () => { if (!sure('forget')) return; await api('forget'); await on.signout(); toast('Deleted'); },
  signin: async () => {
    if (CONFIG.demo) { demoIn = true; write('muhai.demo', true); guest = null; return goHome(); }
    write('muhai.back', OPEN);
    const { error } = await sb.auth.signInWithOAuth({ provider: 'discord', options: { redirectTo: OPEN && !CONFIG.openSignIn ? new URL('../muhai/', HERE).href : HERE, scopes: 'identify' } });
    if (error) throw new Oops('Discord sign-in didn’t start. Try again');
  },
  signout: async () => { if (session) await sb.auth.signOut(); session = null; demoIn = false; write('muhai.demo', false); guest = null; return goHome(); },
};
const forms = {
  name: async f => { await api('name', { name: f.get('name') }); await goHome(); toast('Name saved'); },
  free: f => { S.club = f.get('club'); startFree(S.club, newSeed()); },
  code: f => { const m = String(f.get('code')).trim().toUpperCase().match(/([A-Z]{3})-([0-9A-Z]{5})$/); if (!m || !Game.club(m[1])) throw new Oops("That code doesn’t look right. It should be like FUK-7QK2M"); startFree(m[1], m[2]); },
};
async function run(fn) {
  if (busy) return;
  busy = true;
  try { await fn(); } catch (e) {
    if (!(e instanceof Oops)) console.error(e);
    toast(e instanceof Oops ? e.message : 'Something went wrong. Reload and try again');
    if (ui.page === 'run' && !ui.run.done) draw();
  } finally { busy = false; }
}
document.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b && !b.disabled) run(() => on[b.dataset.a](b)); });
document.addEventListener('keydown', e => { const d = e.target.closest?.('.dot'); if (d && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); on.dot(d); } });
document.addEventListener('submit', e => { e.preventDefault(); const f = e.target; run(() => forms[f.dataset.f](new FormData(f))); });
document.addEventListener('change', e => { if (e.target.id === 'shape') S.shape = e.target.value; else if (e.target.id === 'blind') S.blind = e.target.checked; else return; save(); });

// Until Supabase allows the public address (CONFIG.openSignIn), Discord returns to the patrons' page, which passes public players straight on.
const returning = /[#&?](code|access_token|error)=/.test(location.search + location.hash);
const passOn = !OPEN && returning && read('muhai.back', false); // index.html is already sending them there
if (!passOn) write('muhai.back', false);
// The patrons' link ends in #join=CODE. Keep it until they've signed in.
const invite = !OPEN && location.hash.match(/^#join=([\w-]+)$/);
if (invite) { write('muhai.join', invite[1]); history.replaceState(null, '', location.pathname); }
async function useInvite() {
  const code = !OPEN && session && read('muhai.join', '');
  if (!code) return;
  try { await api('join', { code }); } finally { write('muhai.join', ''); }
}

if (!passOn) run(async () => {
  if (online) {
    try {
      const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
      sb = createClient(CONFIG.url, CONFIG.key);
      session = (await sb.auth.getSession()).data.session;
    } catch { toast('Sign-in is down right now. You can still play as a guest'); }
  }
  let bad;
  try { await useInvite(); } catch (e) { bad = e; }
  try { await goHome(); } catch (e) { if (!session) throw e; session = null; await goHome(); throw e; }
  if (bad) throw bad;
});
