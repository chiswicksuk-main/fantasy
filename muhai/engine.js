// Rules, seeded draws and the season simulator. No page code in here.
import { DATA } from './data.js';

export const Game = (() => {
  const POS = ['GK', 'DEF', 'MID', 'FWD'];
  const SHAPES = { '4-3-3': [1, 4, 3, 3], '4-4-2': [1, 4, 4, 2], '3-4-3': [1, 3, 4, 3], '3-5-2': [1, 3, 5, 2], '4-5-1': [1, 4, 5, 1], '5-3-2': [1, 5, 3, 2], '4-2-4': [1, 4, 2, 4], '5-4-1': [1, 5, 4, 1] };
  const REROLLS = { 1: 3, 2: 2 }; // by rules version

  function hash(s) { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.codePointAt(0), 16777619); return h >>> 0; }
  function rng(seed) {
    let a = hash(seed);
    return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const club = id => DATA.clubs.find(c => c.id === id);

  // Draw number i for a seed. Draw 0 is always your own club; most later ones are current squads, the rest Best XIs.
  // `v` is the rules version a run started on. Version 2 has more ordinary squads, so it's harder.
  const SQUADS = { 1: 0.45, 2: 0.7 };
  function draw(seed, i, clubId, v = 1) {
    const cap = c => ({ kind: 'club', title: c.name, sub: '2026/27 squad', players: c.p });
    if (!i) return cap(club(clubId));
    const seen = [];
    let out;
    for (let k = 1; k <= i; k++) {           // no capsule comes up twice in a run
      const r = rng(`${seed}/${k}`);
      let key;
      do {
        key = r() < SQUADS[v] ? DATA.clubs[Math.floor(r() * 20)].id : DATA.years[Math.floor(r() * DATA.years.length)].y;
      } while (seen.includes(key) || key === clubId);
      seen.push(key);
      out = key;
    }
    if (club(out)) return cap(club(out));
    return { kind: 'year', title: String(out), sub: String(out).startsWith('2026') ? 'Best XI, 2026 special season' : 'J.League Best XI', players: DATA.years.find(y => y.y === out).p };
  }

  const left = (xi, shape) => SHAPES[shape].map((n, i) => n - xi.filter(p => p.q === POS[i]).length);
  function why(xi, shape, p) {
    if (xi.some(x => x.n === p.n)) return 'Already in your XI';
    return left(xi, shape)[POS.indexOf(p.q)] > 0 ? '' : `No ${p.q} spots left`;
  }

  // Club links: every extra player from the same club family helps the whole team, up to +5.
  function links(xi) {
    const m = {};
    for (const p of xi) (m[p.k] ||= []).push(p);
    const groups = Object.values(m).filter(g => g.length > 1).sort((a, b) => b.length - a.length);
    return { groups, bonus: Math.min(5, groups.reduce((t, g) => t + g.length - 1, 0)) };
  }
  const avg = (xi, q) => { const a = xi.filter(p => p.q === q); return a.length ? a.reduce((t, p) => t + p.r, 0) / a.length : 0; };
  function strength(xi) {
    const b = links(xi).bonus, [g, d, m, f] = POS.map(q => avg(xi, q));
    return { att: 0.55 * f + 0.35 * m + 0.1 * d + b, def: 0.25 * g + 0.5 * d + 0.25 * m + b };
  }

  function poisson(l, r) { const L = Math.exp(-l); let k = 0, p = 1; do { k++; p *= r(); } while (p > L); return k - 1; }
  function season(xi, clubId, seed) {
    const r = rng(`${seed}|${clubId}|${xi.map(p => p.n + p.r).sort().join()}`);
    const { att, def } = strength(xi);
    const mean = DATA.clubs.reduce((t, c) => t + c.gf, 0) / 20;
    const goals = {};
    const w = xi.map(p => ({ GK: 0, DEF: 0.5, MID: 2, FWD: 5 }[p.q]) * (p.r / 80) ** 3 * (p.t ? 1.4 : 1));
    const W = w.reduce((a, b) => a + b);
    const games = DATA.fixtures.map((gw, i) => {
      const [h, a] = gw.find(m => m.includes(clubId));
      const home = h === clubId, o = club(home ? a : h);
      const my = 1.45 * Math.exp(K.a * (att - K.p)) * (o.ga / mean) ** 0.7 * (home ? 1.12 : 0.92);
      const th = 1.25 * Math.exp(-K.d * (def - K.p)) * (o.gf / mean) ** 0.7 * (home ? 0.9 : 1.12);
      const f = poisson(my, r), g = poisson(th, r);
      for (let k = 0; k < f; k++) { let x = r() * W, j = 0; while (j < w.length - 1 && (x -= w[j]) > 0) j++; goals[xi[j].n] = (goals[xi[j].n] || 0) + 1; }
      return { mw: i + 1, opp: o.name, id: o.id, home, f, g, res: f > g ? 'W' : f === g ? 'D' : 'L' };
    });
    const n = x => games.filter(m => m.res === x).length;
    const W_ = n('W'), D = n('D'), L = n('L');
    return { games, w: W_, d: D, l: L, pts: 3 * W_ + D, gf: games.reduce((t, m) => t + m.f, 0), ga: games.reduce((t, m) => t + m.g, 0), scorers: Object.entries(goals).sort((a, b) => b[1] - a[1]).slice(0, 3) };
  }
  const K = { a: 0.07, d: 0.1, p: 83 };

  // The rest of the league plays its real fixture list too, so there's a proper final table.
  function table(s, clubId, seed) {
    const r = rng(`${seed}|${clubId}|table`);
    const mean = DATA.clubs.reduce((t, c) => t + c.gf, 0) / 20;
    const T = Object.fromEntries(DATA.clubs.map(c => [c.id, { id: c.id, name: c.name, w: 0, d: 0, l: 0, gf: 0, ga: 0 }]));
    const add = (id, f, g) => { const t = T[id]; t.gf += f; t.ga += g; t[f > g ? 'w' : f === g ? 'd' : 'l']++; };
    DATA.fixtures.forEach((gw, i) => gw.forEach(([h, a]) => {
      if (h === clubId || a === clubId) {
        const m = s.games[i];
        add(clubId, m.f, m.g); add(h === clubId ? a : h, m.g, m.f);
      } else {
        const H = club(h), A = club(a);
        const f = poisson(1.12 * mean * (H.gf / mean) ** 0.7 * (A.ga / mean) ** 0.7, r), g = poisson(0.9 * mean * (A.gf / mean) ** 0.7 * (H.ga / mean) ** 0.7, r);
        add(h, f, g); add(a, g, f);
      }
    }));
    return Object.values(T).map(t => ({ ...t, pts: 3 * t.w + t.d })).sort((a, b) => b.pts - a.pts || (b.gf - b.ga) - (a.gf - a.ga) || b.gf - a.gf);
  }

  // How good is this XI really? Replays the season many times to take the luck out.
  function replays(xi, clubId, n = 400) {
    let pts = 0, unbeaten = 0;
    for (let i = 0; i < n; i++) { const s = season(xi, clubId, `replay/${i}`); pts += s.pts; if (!s.l) unbeaten++; }
    return { n, pts: Math.round(pts / n), unbeaten: (100 * unbeaten) / n };
  }

  function verdict(s, pos) {
    if (s.w === 38) return ['完全制覇', 'Perfect. 38 wins from 38.', 'plate'];
    if (!s.l) return ['無敗', 'Unbeaten. The whole season.', 'plate'];
    if (pos === 1) return ['優勝', 'Champions! Just not invincible.', 'plate'];
    if (pos <= 3) return ['惜敗', 'So close to the title.', 'food'];
    if (pos <= 8) return ['上位', 'Top end of the table. Decent.', 'food'];
    if (pos <= 14) return ['中位', 'Mid-table. At least the yakisoba was good.', 'food'];
    if (pos <= 17) return ['残留', 'Survived. Just about.', 'rain'];
    return ['降格', "Relegated. It's a long train home.", 'rain'];
  }

  function share(s, clubId, label, pos) {
    const e = { W: '🟩', D: '🟨', L: '🟥' }, q = s.games.map(m => e[m.res]);
    const rows = []; for (let i = 0; i < 38; i += 10) rows.push(q.slice(i, i + 10).join(''));
    const first = s.games.find(m => m.res === 'L');
    return [`無敗 MUHAI · ${label}`, `${club(clubId).name}: ${s.w}W ${s.d}D ${s.l}L · ${s.pts} pts · finished ${ord(pos)}`, first ? `First defeat: MW${first.mw}, ${first.opp} (${first.home ? 'H' : 'A'}) ${first.f}-${first.g}` : 'Unbeaten!', ...rows].join('\n');
  }
  const ord = n => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');

  return { POS, SHAPES, REROLLS, K, rng, club, draw, left, why, links, strength, season, table, replays, verdict, share, ord };
})();
