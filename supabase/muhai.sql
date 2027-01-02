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

-- Two games share these tables: 'patron' and the public 'open' one. They have separate draws, runs and leaderboards.
alter table muhai_draws add column if not exists game text not null default 'patron' check (game in ('patron', 'open'));
alter table muhai_runs add column if not exists game text not null default 'patron' check (game in ('patron', 'open'));
do $$ begin
  if (select count(*) from information_schema.key_column_usage where constraint_name = 'muhai_draws_pkey' and table_schema = 'public') = 2 then
    alter table muhai_draws drop constraint muhai_draws_pkey, add primary key (game, day, n);
    alter table muhai_runs drop constraint muhai_runs_pkey, add primary key (player, game, day, n);
  end if;
end $$;

-- Who may play the patrons' game: patrons for good, and the best non-patrons from the open special for the rest of that week.
do $$ begin
  if to_regclass('public.muhai_patrons') is null then
    create table muhai_patrons (player uuid primary key references muhai_players (id) on delete cascade, since timestamptz not null default now());
    insert into muhai_patrons (player) select id from muhai_players; -- everyone who was already playing
  end if;
end $$;
create table if not exists muhai_passes (week date, player uuid references muhai_players (id) on delete cascade, primary key (week, player));
create table if not exists muhai_settings (key text primary key, value text not null); -- 'join_code' is the code in the patrons' link
alter table muhai_patrons enable row level security;
alter table muhai_passes enable row level security;
alter table muhai_settings enable row level security;
revoke all on muhai_patrons, muhai_passes, muhai_settings from anon, authenticated;

-- Older versions without the game argument.
drop function if exists muhai_draw(date, int, text, text);
drop function if exists muhai_runs_for(uuid, date);
drop function if exists muhai_create(uuid, date, int, jsonb);
drop function if exists muhai_save(uuid, date, int, int, jsonb, jsonb);
drop function if exists muhai_board(uuid, date, date);
drop function if exists muhai_forget(uuid);
drop function if exists muhai_access(uuid, date, date, date);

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

create or replace function muhai_draw(p_day date, p_n int, p_seed text, p_club text, p_game text default 'patron') returns json language plpgsql as $$
begin
  insert into muhai_draws (day, n, seed, club, game) values (p_day, p_n, p_seed, p_club, p_game) on conflict do nothing;
  return (select json_build_object('seed', seed, 'club', club) from muhai_draws where game = p_game and day = p_day and n = p_n);
end $$;

create or replace function muhai_runs_for(p_player uuid, p_day date, p_game text default 'patron') returns json language sql as $$
  select coalesce(json_agg(json_build_object('n', n, 'state', state, 'ver', ver, 'done', done) order by n), '[]') from muhai_runs where player = p_player and game = p_game and day = p_day
$$;

create or replace function muhai_create(p_player uuid, p_day date, p_n int, p_state jsonb, p_game text default 'patron') returns json language plpgsql as $$
begin
  insert into muhai_runs (player, day, n, state, game) values (p_player, p_day, p_n, p_state, p_game) on conflict do nothing;
  return (select json_build_object('n', n, 'state', state, 'ver', ver, 'done', done) from muhai_runs where player = p_player and game = p_game and day = p_day and n = p_n);
end $$;

-- p_ver stops two tabs (or a double tap) from both making a move.
create or replace function muhai_save(p_player uuid, p_day date, p_n int, p_ver int, p_state jsonb, p_res jsonb, p_game text default 'patron') returns boolean language plpgsql as $$
begin
  update muhai_runs set state = p_state, ver = ver + 1, done = p_res is not null and p_res <> 'null'::jsonb,
    w = (p_res->>'w')::int, d = (p_res->>'d')::int, l = (p_res->>'l')::int, pts = (p_res->>'pts')::int, gd = (p_res->>'gd')::int
  where player = p_player and game = p_game and day = p_day and n = p_n and ver = p_ver and not done;
  return found;
end $$;

-- Cumulative table: every finished season in the window adds its points.
create or replace function muhai_board(p_player uuid, p_from date, p_to date, p_game text default 'patron') returns json language sql as $$
  with summed as (
    select player, sum(pts)::int pts, count(*)::int played, count(*) filter (where l = 0)::int unbeaten, sum(gd)::int gd, max(pts) best
    from muhai_runs where done and game = p_game and day between p_from and p_to group by player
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

-- Refused if they've played today, in either game, so nobody can delete and go again.
create or replace function muhai_forget(p_player uuid, p_day date default null) returns boolean language plpgsql as $$
begin
  if exists (select 1 from muhai_runs where player = p_player and day >= p_day) then return false; end if;
  delete from muhai_players where id = p_player;
  return true;
end $$;

-- Can this player use the patrons' game this week, and who came through from the open game?
-- The first call after the special hands out the passes, to the top p_top non-patrons on its table. 0 means none yet.
create or replace function muhai_access(p_player uuid, p_week date, p_from date, p_to date, p_top int default 0) returns json language plpgsql as $$
begin
  if p_top > 0 and not exists (select 1 from muhai_passes where week = p_week) then
    insert into muhai_passes (week, player)
    select p_week, player from (
      select r.player, rank() over (order by sum(r.pts) desc, count(*) filter (where r.l = 0) desc, sum(r.gd) desc) k
      from muhai_runs r join muhai_players p on p.id = r.player
      where r.done and r.game = 'open' and r.day between p_from and p_to and not p.hidden and r.player not in (select player from muhai_patrons)
      group by r.player) x
    where k <= p_top on conflict do nothing;
  end if;
  return json_build_object(
    'pass', case when exists (select 1 from muhai_patrons where player = p_player) then 'patron' when exists (select 1 from muhai_passes where week = p_week and player = p_player) then 'guest' end,
    'through', (select coalesce(json_agg(p.name order by lower(p.name)), '[]') from muhai_passes w join muhai_players p on p.id = w.player where w.week = p_week and not p.hidden));
end $$;

create or replace function muhai_join(p_player uuid, p_code text) returns boolean language plpgsql as $$
begin
  if not exists (select 1 from muhai_settings where key = 'join_code' and value = p_code) then return false; end if;
  insert into muhai_patrons (player) values (p_player) on conflict do nothing;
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
grant all on muhai_players, muhai_draws, muhai_runs, muhai_patrons, muhai_passes, muhai_settings to service_role;
