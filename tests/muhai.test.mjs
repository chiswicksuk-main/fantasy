// Rules tests. Set MUHAI_PG to a scratch Postgres URL to run the competition tests on the real SQL as well.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DATA } from '../muhai/data.js';
import { Game } from '../muhai/engine.js';
import { act, newRun, rulesFor, view, handle, sqlStore, monday, dayOf, Oops } from '../muhai/core.js';

const seeds = Array.from({ length: 60 }, (_, i) => 's' + i);
function finish(run) {
  let guard = 0;
  while (!run.done) {
    assert.ok(guard++ < 80, 'run never finishes');
    if (!run.open) { run = act(run, 'spin'); continue; }
    const v = view(run, 1), i = v.cap.players.findIndex(p => !Game.why(run.xi, run.shape, p));
    run = i < 0 ? act(run, 'skip') : act(run, 'pick', i);
  }
  return run;
}

test('every formation can be completed, with a full 20-club table', () => {
  for (const shape of Object.keys(Game.SHAPES)) for (const s of seeds) {
    const r = finish(newRun(s, DATA.clubs[s.length * 3 % 20].id, { shape })), v = view(r, 1);
    assert.equal(new Set(r.xi.map(p => p.n)).size, 11);
    assert.equal(v.table.length, 20);
    for (const t of v.table) assert.equal(t.w + t.d + t.l, 38);
    const me = v.table.find(t => t.id === r.club);
    assert.deepEqual([me.w, me.d, me.l, me.pts], [v.s.w, v.s.d, v.s.l, v.s.pts]);
  }
});

test('cheating moves are refused and nothing leaks', () => {
  let r = newRun('secret-seed', 'KAS', { blind: true }, 2);
  assert.throws(() => act(r, 'pick', 0), Oops);
  r = act(r, 'spin');
  assert.throws(() => act(r, 'skip'), Oops);
  assert.throws(() => act(r, 'pick', 99), Oops);
  assert.throws(() => act(r, 'pick', '__proto__'), Oops);
  const v = JSON.stringify(view(r, 1));
  assert.ok(!v.includes('secret-seed') && !v.includes('"r":'));
  r = act(r, 'pick', 0);
  assert.equal(r.rr, 2);
  while (r.rr) r = act(act(r, 'spin'), 'skip');
  r = act(r, 'spin');
  if (view(r, 1).cap.fits) assert.throws(() => act(r, 'skip'), /No skips/);
});

test('runs started on the old rules keep their capsules and skips', () => {
  const { v, ...old } = { ...newRun('mid-run', 'KAS', {}, 2), rr: 3 };
  let r = act(act(old, 'spin'), 'pick', 0);
  r = act(r, 'spin');
  assert.equal(view(r, 1).cap.title, Game.draw('mid-run', 1, 'KAS', 1).title);
  assert.equal(r.rr, 3); assert.equal(v, 2);
  const share = v => { let n = 0; for (let i = 0; i < 400; i++) n += Game.draw('x' + i, 1, 'KAS', v).kind === 'club'; return n / 400; };
  assert.equal(rulesFor(dayOf(Date.parse('2026-12-24T14:59:59Z'))), 1);
  assert.equal(rulesFor(dayOf(Date.parse('2026-12-24T15:00:00Z'))), 2);
  assert.equal(newRun('x', 'KAS', {}, 1).rr, 3);
  assert.ok(share(1) < 0.55 && share(2) > 0.6);
});

test('weeks start on Monday, days turn over in Japan', () => {
  assert.equal(monday('2027-01-03'), '2026-12-28');
  assert.equal(monday('2026-12-28'), '2026-12-28');
  assert.equal(dayOf(Date.parse('2026-12-28T15:00:00Z')), '2026-12-29');
});

test('competition on Postgres', { skip: !process.env.MUHAI_PG }, async () => {
  const { default: pg } = await import(process.env.MUHAI_PG_MODULE || 'pg');
  const db = new pg.Pool({ connectionString: process.env.MUHAI_PG });
  const sql = readFileSync(new URL('../supabase/muhai.sql', import.meta.url), 'utf8');
  await db.query(sql); await db.query(sql); // safe to run twice
  const rpc = async (n, a) => {
    const k = Object.keys(a);
    try { return (await db.query(`select ${n}(${k.map((x, i) => `${x} => $${i + 1}`).join()}) v`, k.map(x => a[x] && typeof a[x] === 'object' ? JSON.stringify(a[x]) : a[x]))).rows[0].v; }
    catch (e) { if (e.message.startsWith('OOPS:')) throw new Oops(e.message.slice(5)); throw e; }
  };
  const st = sqlStore(rpc), op = sqlStore(rpc, 'open'), id = n => `00000000-0000-0000-0000-00000000000${n}`;
  const U = [1, 2, 3].map(n => ({ id: id(n), name: 'Ken' }));
  for (const u of U) await db.query('insert into auth.users values ($1)', [u.id]);
  await db.query("insert into muhai_settings values ('join_code', 'let-me-in') on conflict (key) do update set value = excluded.value");
  assert.equal((await handle(st, U[0], 'me', {}, 1798426800000)).locked, true, 'strangers are locked out');
  for (const [w, x] of [['start', { n: 1 }], ['board', { span: 'week' }]]) await assert.rejects(handle(st, U[0], w, x, 1798426800000), /for patrons/);
  await assert.rejects(handle(st, U[0], 'join', { code: 'nope' }), /link/);
  await assert.rejects(handle(st, U[0], 'join', {}), /link/);
  await handle(st, U[1], 'me'); await db.query('truncate muhai_players cascade');
  for (const u of U) await handle(st, u, 'join', { code: 'let-me-in' });
  const T = d => Date.parse(d + 'T03:00:00Z');
  const play = async (u, n, t, s = st) => {
    let v = await handle(s, u, 'start', { n }, t);
    while (!v.done) {
      if (!v.cap) { v = await handle(s, u, 'spin', { n }, t); continue; }
      const i = v.cap.players.findIndex(p => !Game.why(v.xi, v.shape, p));
      v = await handle(s, u, i < 0 ? 'skip' : 'pick', { n, i }, t);
    }
    return v;
  };
  const mon = T('2026-12-28');
  const [a, b, c] = U;
  const m1 = await handle(st, a, 'me', {}, mon), m2 = await handle(st, b, 'me', {}, mon);
  assert.deepEqual(m1.draws.map(d => d.club), m2.draws.map(d => d.club), 'same clubs for everyone');
  assert.equal(m1.name, 'Ken'); assert.match(m2.name, /^Ken \d+$/);
  await handle(st, a, 'start', { n: 1 }, mon);
  await assert.rejects(handle(st, a, 'start', { n: 2 }, mon), /Finish/);
  await assert.rejects(handle(st, a, 'start', { n: 4 }, mon), Oops);
  const two = await Promise.allSettled([handle(st, a, 'spin', { n: 1 }, mon), handle(st, a, 'spin', { n: 1 }, mon)]);
  assert.equal(two.filter(x => x.status === 'fulfilled').length, 1, 'double tap makes one move');
  assert.equal((await st.runs(a.id, '2026-12-28'))[0].state.v, 2);
  const day1 = []; for (const n of [1, 2, 3]) day1.push(await play(a, n, mon));
  assert.equal((await play(a, 1, mon)).s.pts, day1[0].s.pts, 'no replaying a finished draw');
  const other = await play(b, 1, mon);
  assert.deepEqual(other.xi, day1[0].xi, 'same capsules for everyone');
  assert.notDeepEqual(other.s.games, day1[0].s.games, 'but your own season');
  const sum = day1.reduce((t, v) => t + v.s.pts, 0);
  let rows = (await handle(st, c, 'board', { span: 'today' }, mon)).rows;
  assert.equal(rows.length, 2, 'only people who have played are listed');
  assert.ok(rows.every(r => !r.me && !('player' in r)), 'no ids leak');
  const mine = async (span, t) => (await handle(st, a, 'board', { span }, t)).rows.find(r => r.me);
  assert.deepEqual([(await mine('today', mon)).pts, (await mine('today', mon)).played], [sum, 3], 'all three draws add up');
  const tue = (await play(a, 1, T('2026-12-29'))).s.pts, nextWeek = (await play(a, 1, T('2027-01-04'))).s.pts;
  assert.equal((await mine('week', T('2026-12-29'))).pts, sum + tue);
  assert.equal((await mine('week', T('2027-01-04'))).pts, nextWeek);
  assert.equal((await mine('all', T('2027-01-04'))).pts, sum + tue + nextWeek, 'cumulative across weeks');
  assert.deepEqual((await handle(st, a, 'me', {}, T('2027-01-04'))).total, { pts: sum + tue + nextWeek, place: 1, played: 5 });
  const last = async t => (await handle(st, a, 'board', { span: 'last' }, t)).rows.map(r => [r.place, r.pts]);
  const w1 = (await handle(st, a, 'board', { span: 'week' }, T('2027-01-03'))).rows.map(r => [r.place, r.pts]);
  assert.equal(w1.length, 2); assert.deepEqual(await last(T('2027-01-04')), w1, 'last week keeps the final table');
  assert.equal((await handle(st, a, 'me', {}, T('2027-01-04'))).week.pts, nextWeek, 'a new week starts from zero');
  assert.equal((await handle(st, a, 'me', {}, Date.parse('2027-01-03T14:59:00Z'))).week.pts, sum + tue, 'week one runs to 3pm UK on Sunday');
  assert.equal((await handle(st, a, 'me', {}, Date.parse('2027-01-03T15:00:00Z'))).week.pts, nextWeek);
  const late = (await play(a, 1, T('2027-02-13'))).s.pts;
  assert.ok(late >= 0); assert.equal((await handle(st, a, 'me', {}, T('2027-02-13'))).week, null, 'nothing counts after the last day');
  const warm = (await play(c, 1, T('2026-12-27'))).s.pts;
  assert.deepEqual((await handle(st, c, 'board', { span: 'all' }, T('2026-12-27'))).rows.map(r => r.pts), [warm], 'beta table shows warm-up seasons only'); assert.ok(!(await handle(st, c, 'board', { span: 'all' }, mon)).rows.some(r => r.me), 'warm-up seasons dont count');
  await db.query('update muhai_players set hidden = true where id = $1', [b.id]);
  assert.equal((await handle(st, a, 'board', { span: 'today' }, mon)).rows.length, 1, 'hidden players drop off');
  await assert.rejects(handle(st, b, 'name', { name: 'KEN' }, mon), /already/);
  await assert.rejects(handle(st, b, 'forget', {}, mon), /played today/);
  await handle(st, b, 'forget', {}, T('2026-12-30'));

  // The public special: one day, one draw, its own table, and the top three non-patrons join the patrons for the next week.
  const X = [4, 5, 6, 7, 8].map(n => ({ id: id(n), name: 'Open ' + n })), ev = T('2027-01-03'), Z = Date.parse;
  for (const u of X) await db.query('insert into auth.users values ($1)', [u.id]);
  await handle(op, X[0], 'me', {}, mon);
  await db.query("insert into muhai_runs (player, day, n, state, done, w, d, l, pts, gd, game) values ($1, '2027-01-01', 1, '{}', true, 38, 0, 0, 114, 99, 'open')", [X[0].id]);
  const soon = await handle(op, X[0], 'me', {}, Z('2027-01-02T14:59:00Z'));
  assert.equal(soon.phase, 'soon'); assert.equal(soon.draws.length, 0); assert.equal(soon.week, null, 'earlier scores dont count');
  await assert.rejects(handle(op, X[0], 'start', { n: 1 }, T('2027-01-02')), /hasn/);
  const before = (await handle(st, a, 'board', { span: 'week' }, ev)).rows;
  const first = await handle(op, X[0], 'me', {}, Z('2027-01-02T16:54:00Z')); assert.equal(first.phase, 'live'); assert.equal(first.draws.length, 1);
  await play(a, 1, ev, op);
  for (const u of X) await play(u, 1, ev, op);
  const slow = { id: id(9), name: 'Slow' }; await db.query('insert into auth.users values ($1)', [slow.id]);
  await handle(op, slow, 'start', { n: 1 }, Z('2027-01-03T11:59:00Z'));
  await assert.rejects(handle(op, slow, 'spin', { n: 1 }, Z('2027-01-03T12:00:00Z')), /finished/, 'shut at noon UK');
  await assert.rejects(handle(op, X[0], 'start', { n: 2 }, ev), /No such draw/);
  assert.deepEqual((await handle(st, a, 'board', { span: 'week' }, ev)).rows, before, 'open seasons never touch the patrons table');
  const rows3 = async () => (await handle(op, X[0], 'board', { span: 'week' }, Z('2027-01-03T13:00:00Z'))).rows.filter(r => r.name !== 'Ken');
  assert.equal((await rows3()).length, 5);
  const wait = await handle(op, X[0], 'me', {}, Z('2027-01-03T14:59:00Z')); assert.equal(wait.phase, 'over'); assert.equal(wait.through.length, 0, 'places wait until 3pm');
  for (const u of X) assert.equal((await handle(st, u, 'me', {}, Z('2027-01-03T14:59:00Z'))).locked, true);
  const cheat = (await rows3())[0].name; await db.query('update muhai_players set hidden = true where name = $1', [cheat]);
  const through = new Set((await rows3()).filter(r => r.name !== cheat).slice(0, 3).map(r => r.name)); assert.equal(through.size, 3);
  for (const u of X) {
    const m = await handle(st, u, 'me', {}, Z('2027-01-03T15:00:00Z'));
    assert.equal(m.pass || null, through.has(u.name) ? 'guest' : null, 'top three non-patrons from 3pm, next one up if somebody is hidden');
    assert.equal(!(await handle(st, u, 'me', {}, Z('2027-01-10T14:59:00Z'))).locked, through.has(u.name), 'for the whole week');
    assert.equal((await handle(st, u, 'me', {}, Z('2027-01-10T15:00:00Z'))).locked, true);
  }
  const done = await handle(op, X[0], 'me', {}, T('2027-01-12')); assert.equal(done.phase, 'over'); assert.equal(done.through.length, 3); assert.notEqual(done.pass, 'guest');
  assert.equal((await handle(st, a, 'me', {}, T('2027-01-05'))).draws.length, 3, 'patrons still get three');
  await assert.rejects(handle(st, X[1], 'forget', {}, ev), /played today/, 'playing the open game counts too');

  for (const role of ['anon', 'authenticated']) for (const q of ['select * from muhai_draws', 'select * from muhai_runs', `select muhai_forget('${a.id}')`, `select muhai_runs_for('${a.id}','2026-12-28')`, 'select * from muhai_settings', `select muhai_join('${a.id}','x')`]) {
    const k = await db.connect();
    try { await k.query(`set role ${role}`); await assert.rejects(k.query(q), /permission denied/, `${role}: ${q}`); } finally { await k.query('reset role'); k.release(); }
  }
  await db.end();
});
