// The competition rules. The same code runs in the browser (guests, free play) and on the server
// (signed-in players), so there's only one version of the truth.
import { DATA } from './data.js';
import { Game } from './engine.js';

// Finished seasons from `beta` until the day before `start` go on a separate beta table.
export const RULES = { draws: 3, beta: '2026-12-20', start: '2026-12-28', end: '2027-02-12' };

// The public game is a one-off special: one draw each on one Japan day, shut at `closes`. The best `winners` non-patrons
// then get the patrons' week that starts on `week`. Anyone hidden before that week starts misses out and the next one gets it.
export const EVENT = { day: '2027-01-03', closes: '2027-01-03T12:00:00Z', week: '2027-01-04', draws: 1, winners: 3 };

export class Oops extends Error {}
const need = (ok, msg) => { if (!ok) throw new Oops(msg); };

// Days run midnight to midnight in Japan. Weeks start on Monday.
export const dayOf = (now = Date.now()) => new Date(now).toLocaleDateString('en-CA', { timeZone: 'Asia/Tokyo' });
const shift = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const monday = day => shift(day, -((new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7));

// Harder draws start with the 25 December draws, which open at 3pm UK on the 24th.
export const rulesFor = day => (day >= '2026-12-25' ? 2 : 1);
export const newRun = (seed, club, o = {}, v = rulesFor(dayOf())) => ({ seed, club, shape: Object.hasOwn(Game.SHAPES, o.shape) ? o.shape : '4-3-3', blind: !!o.blind, i: 0, rr: Game.REROLLS[v], xi: [], open: false, done: false, v, luck: o.luck || '' });

export function act(run, what, i) {
  const r = structuredClone(run);
  need(!r.done, 'That season is already finished');
  const cap = Game.draw(r.seed, r.i, r.club, r.v);
  const fits = cap.players.some(p => !Game.why(r.xi, r.shape, p));
  if (what === 'spin') { need(!r.open, 'Capsule already open'); r.open = true; return r; }
  need(r.open, 'Open a capsule first');
  if (what === 'skip') {
    need(r.i > 0, 'You have to keep one of your own');
    if (fits) { need(r.rr > 0, 'No skips left'); r.rr--; }   // a capsule nobody fits from is free
  } else if (what === 'pick') {
    const p = Number.isInteger(i) ? cap.players[i] : null;
    need(p, 'No such player');
    const why = Game.why(r.xi, r.shape, p);
    need(!why, why);
    r.xi.push(p);
  } else need(false, 'Unknown move');
  r.i++; r.open = false; r.done = r.xi.length === 11;
  return r;
}

// `luck` is the player's id: same capsules for everyone, but copying a friend's XI doesn't copy their season.
export const outcome = r => { const seed = r.seed + '|' + r.luck, s = Game.season(r.xi, r.club, seed); return { s, table: Game.table(s, r.club, seed) }; };

// What the player is allowed to see. The seed never leaves, or people could look ahead.
export function view(r, n) {
  const hide = r.blind && !r.done;
  const p = x => { const { r: rating, ...rest } = x; return hide ? rest : x; };
  const cap = r.open ? Game.draw(r.seed, r.i, r.club, r.v) : null;
  return {
    n, club: r.club, shape: r.shape, blind: r.blind, rr: r.rr, own: r.i === 0, done: r.done, xi: r.xi.map(p),
    cap: cap && { ...cap, players: cap.players.map(p), fits: cap.players.some(x => !Game.why(r.xi, r.shape, x)) },
    ...(r.done ? outcome(r) : {}),
  };
}

const cleanName = s => { const t = String(s ?? '').normalize('NFKC').replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 24); need(t.length >= 2, 'Names need at least 2 characters'); return t; };
const secret = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(36)).join('');

// One request in, one answer out. `store` does the saving; `user` is { id, name }.
export async function handle(store, user, action, a = {}, now = Date.now()) {
  const day = dayOf(now);
  const mon = monday(day), clip = d => (day >= RULES.start && d > RULES.end ? RULES.end : d);
  const span = {
    today: [day, day],
    week: [mon, clip(shift(mon, 6))],            // the prize table: Monday to Sunday in Japan, then a fresh one
    last: [shift(mon, -7), clip(shift(mon, -1))],
    all: day < RULES.start ? [RULES.beta, shift(RULES.start, -1)] : [RULES.start, RULES.end],
  };
  const open = store.game === 'open', over = now >= Date.parse(EVENT.closes), live = !open || (day === EVENT.day && !over), count = open ? EVENT.draws : RULES.draws;
  if (open) for (const k in span) span[k] = [EVENT.day, EVENT.day];
  const deal = async n => {
    const seed = store.seed ? store.seed(day, n) : secret();
    return store.draw(day, n, seed, DATA.clubs[Math.floor(Game.rng('club/' + seed)() * 20)].id);
  };
  // The patrons' game is for patrons and the special's winners. Guests on their own device can play anything.
  const access = async () => {
    if (!store.access) return { pass: 'patron', through: [] };
    const week = EVENT.week, on = mon === week, due = day >= week;
    const r = await store.access(user.id, open && due ? week : mon, EVENT.day, EVENT.day, due && (open || on) ? EVENT.winners : 0);
    return { ...r, pass: r.pass === 'guest' && !on ? null : r.pass };
  };
  const me = async () => {
    const player = await store.player(user), { pass, through } = await access();
    if (store.game !== 'open' && !pass) return { name: player.name, day, locked: true };
    const runs = await store.runs(user.id, day);
    const mine = async s => { const r = (await store.board(user.id, ...span[s])).find(x => x.me); return r && r.played ? { pts: r.pts, place: r.place, played: r.played } : null; };
    const draws = [];
    for (let n = 1; live && n <= count; n++) {
      const run = runs.find(x => x.n === n), d = await deal(n);
      const r = run?.done ? outcome(run.state) : null;
      draws.push({ n, club: d.club, status: run ? (run.done ? 'done' : 'open') : 'new', ...(r && { w: r.s.w, d: r.s.d, l: r.s.l, pts: r.s.pts, pos: r.table.findIndex(t => t.id === d.club) + 1 }) });
    }
    return { name: player.name, day, draws, ...(open && { phase: live ? 'live' : over ? 'over' : 'soon' }), pass, through, week: await mine('week'), total: await mine('all') };
  };

  if (action !== 'me' && action !== 'forget') await store.player(user);
  if (store.game !== 'open' && ['start', 'spin', 'skip', 'pick', 'board'].includes(action)) need((await access()).pass, 'This game is for patrons');
  if (['start', 'spin', 'skip', 'pick'].includes(action)) need(live, over ? 'The special has finished' : 'The special hasn’t started yet');
  switch (action) {
    case 'me': return me();
    case 'start': {
      need(Number.isInteger(a.n) && a.n >= 1 && a.n <= count, 'No such draw');
      const runs = await store.runs(user.id, day), old = runs.find(x => x.n === a.n);
      if (old) return view(old.state, a.n);
      need(runs.every(x => x.done), 'Finish the season you started first');
      const d = await deal(a.n);
      return view((await store.create(user.id, day, a.n, newRun(d.seed, d.club, { shape: a.shape, blind: a.blind, luck: user.id }, rulesFor(day)))).state, a.n);
    }
    case 'spin': case 'skip': case 'pick': {
      const run = (await store.runs(user.id, day)).find(x => x.n === a.n);
      need(run, 'That draw has closed. New draws open at midnight in Japan');
      const next = act(run.state, action, a.i);
      const o = next.done ? outcome(next).s : null;
      need(await store.save(user.id, day, a.n, run.ver, next, o && { w: o.w, d: o.d, l: o.l, pts: o.pts, gd: o.gf - o.ga }), 'Already moved on in another tab. Reload to catch up');
      return view(next, a.n);
    }
    // The score is cumulative: every season you finish adds its points.
    case 'board': need(Object.hasOwn(span, a.span), 'Unknown table'); return { rows: await store.board(user.id, ...span[a.span]) };
    case 'name': { const n = cleanName(a.name); need(await store.rename(user.id, n), 'Someone already has that name'); return { name: n }; }
    case 'join': need(typeof a.code === 'string' && await store.join(user.id, a.code), 'That patron link isn’t right. Ask Matsu for the latest one'); return { ok: true };
    case 'forget': need(await store.forget(user.id, day), "You've played today, so try again after midnight in Japan"); return { ok: true };
    default: need(false, 'Unknown action');
  }
}

// `game` is 'patron' or 'open'. Same rules, separate draws and tables.
// Server storage: every call is one database function (see supabase/muhai.sql).
export const sqlStore = (rpc, game = 'patron') => ({
  game,
  player: u => rpc('muhai_player', { p_id: u.id, p_name: cleanName(((u.name || '') + '').trim().length > 1 ? u.name : 'Player') }),
  draw: (day, n, seed, club) => rpc('muhai_draw', { p_day: day, p_n: n, p_seed: seed, p_club: club, p_game: game }),
  runs: (u, day) => rpc('muhai_runs_for', { p_player: u, p_day: day, p_game: game }),
  create: (u, day, n, state) => rpc('muhai_create', { p_player: u, p_day: day, p_n: n, p_state: state, p_game: game }),
  save: (u, day, n, ver, state, res) => rpc('muhai_save', { p_player: u, p_day: day, p_n: n, p_ver: ver, p_state: state, p_res: res, p_game: game }),
  board: (u, from, to) => rpc('muhai_board', { p_player: u, p_from: from, p_to: to, p_game: game }),
  rename: (u, n) => rpc('muhai_rename', { p_player: u, p_name: n }),
  forget: (u, day) => rpc('muhai_forget', { p_player: u, p_day: day }),
  access: (u, week, from, to, top) => rpc('muhai_access', { p_player: u, p_week: week, p_from: from, p_to: to, p_top: top }),
  join: (u, code) => rpc('muhai_join', { p_player: u, p_code: code }),
});
