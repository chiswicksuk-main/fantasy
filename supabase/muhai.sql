-- Muhai competition. Paste into the Supabase SQL editor and run once (safe to run again).
-- Nothing here is reachable from the browser: only the "muhai" edge function can call it.

create table if not exists muhai_players (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null,
  hidden boolean not null default false, -- tick this in the Table Editor to take someone off the leaderboard
  created_at timestamptz not null default now()
);
create unique index if not exists muhai_players_name on muhai_players (lower(name));

create table if not exists muhai_draws (day date, n int, seed text not null, club text not null, primary key (day, n));

create table if not exists muhai_runs (
  player uuid references muhai_players (id) on delete cascade,
  day date, n int check (n between 1 and 3),
  state jsonb not null, ver int not null default 1, done boolean not null default false,
  w int, d int, l int, pts int, gd int,
  primary key (player, day, n)
);
create index if not exists muhai_runs_day on muhai_runs (day) where done;

alter table muhai_players enable row level security;
alter table muhai_draws enable row level security;
alter table muhai_runs enable row level security;
revoke all on muhai_players, muhai_draws, muhai_runs from anon, authenticated;

create or replace function muhai_player(p_id uuid, p_name text) returns json language plpgsql as $$
declare v text; k int := 1;
begin
  select name into v from muhai_players where id = p_id;
  while v is null loop
    begin
      insert into muhai_players (id, name) values (p_id, case when k = 1 then p_name else left(p_name, 19) || ' ' || (k + floor(random() * 9000)::int) end) returning name into v;
    exception when unique_violation then
      select name into v from muhai_players where id = p_id;
      k := k + 1;
    end;
  end loop;
  return json_build_object('name', v);
end $$;

create or replace function muhai_draw(p_day date, p_n int, p_seed text, p_club text) returns json language plpgsql as $$
begin
  insert into muhai_draws values (p_day, p_n, p_seed, p_club) on conflict do nothing;
  return (select json_build_object('seed', seed, 'club', club) from muhai_draws where day = p_day and n = p_n);
end $$;

create or replace function muhai_runs_for(p_player uuid, p_day date) returns json language sql as $$
  select coalesce(json_agg(json_build_object('n', n, 'state', state, 'ver', ver, 'done', done) order by n), '[]') from muhai_runs where player = p_player and day = p_day
$$;

create or replace function muhai_create(p_player uuid, p_day date, p_n int, p_state jsonb) returns json language plpgsql as $$
begin
  insert into muhai_runs (player, day, n, state) values (p_player, p_day, p_n, p_state) on conflict do nothing;
  return (select json_build_object('n', n, 'state', state, 'ver', ver, 'done', done) from muhai_runs where player = p_player and day = p_day and n = p_n);
end $$;

-- p_ver stops two tabs (or a double tap) from both making a move.
create or replace function muhai_save(p_player uuid, p_day date, p_n int, p_ver int, p_state jsonb, p_res jsonb) returns boolean language plpgsql as $$
begin
  update muhai_runs set state = p_state, ver = ver + 1, done = p_res is not null and p_res <> 'null'::jsonb,
    w = (p_res->>'w')::int, d = (p_res->>'d')::int, l = (p_res->>'l')::int, pts = (p_res->>'pts')::int, gd = (p_res->>'gd')::int
  where player = p_player and day = p_day and n = p_n and ver = p_ver and not done;
  return found;
end $$;

-- Cumulative table: every finished season in the window adds its points.
create or replace function muhai_board(p_player uuid, p_from date, p_to date) returns json language sql as $$
  with summed as (
    select player, sum(pts)::int pts, count(*)::int played, count(*) filter (where l = 0)::int unbeaten, sum(gd)::int gd, max(pts) best
    from muhai_runs where done and day between p_from and p_to group by player
  ), ranked as (
    select s.*, p.name, rank() over (order by s.pts desc, s.unbeaten desc, s.gd desc)::int place
    from summed s join muhai_players p on p.id = s.player where not p.hidden
  ), shown as (
    (select * from ranked order by place, lower(name) limit 200) union select * from ranked where player = p_player
  )
  select coalesce(json_agg(json_build_object('place', place, 'name', name, 'pts', pts, 'played', played, 'unbeaten', unbeaten, 'best', best, 'me', player = p_player) order by place, lower(name)), '[]') from shown
$$;

create or replace function muhai_rename(p_player uuid, p_name text) returns boolean language plpgsql as $$
begin
  update muhai_players set name = p_name where id = p_player;
  return found;
exception when unique_violation then return false;
end $$;

create or replace function muhai_forget(p_player uuid) returns boolean language plpgsql as $$
begin
  delete from muhai_players where id = p_player;
  return true;
end $$;

-- Only the server key may call these.
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'muhai\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
    execute format('alter function %s set search_path = public', f);
  end loop;
end $$;
grant all on muhai_players, muhai_draws, muhai_runs to service_role;
