-- Focus rooms: friends share one Pomodoro timer.
-- The room row holds the timer; who is online, reactions and break check-ins go over Realtime
-- (presence + broadcast on the channel "room:<id>"), so they are never stored.

create table if not exists public.focus_rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null check (char_length(name) between 1 and 60),
  host_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  phase text not null default 'work' check (phase in ('work', 'short_break', 'long_break')),
  state text not null default 'idle' check (state in ('idle', 'running', 'paused')),
  phase_seconds int not null default 1500,
  ends_at timestamptz,            -- set while running
  left_seconds int not null default 1500, -- used while idle or paused
  round int not null default 1 check (round between 1 and 4),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.focus_room_members (
  room_id uuid not null references public.focus_rooms(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
create index if not exists focus_room_members_user on public.focus_room_members(user_id);

alter table public.focus_rooms enable row level security;
alter table public.focus_room_members enable row level security;

create or replace function public.is_focus_room_member(p_room uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from focus_room_members where room_id = p_room and user_id = auth.uid())
$$;

-- Members can read their rooms and the member list. All writes go through the functions below.
drop policy if exists "members read rooms" on public.focus_rooms;
create policy "members read rooms" on public.focus_rooms for select using (public.is_focus_room_member(id));
drop policy if exists "members read members" on public.focus_room_members;
create policy "members read members" on public.focus_room_members for select using (public.is_focus_room_member(room_id));

-- Every function returns the room row plus the database clock, so clients can correct for clock drift.
create or replace function public.focus_room_json(r public.focus_rooms)
returns jsonb language sql stable as $$ select to_jsonb(r) || jsonb_build_object('server_now', now()) $$;

create or replace function public.create_focus_room(p_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r focus_rooms; c text;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  loop
    c := lower(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    exit when not exists (select 1 from focus_rooms where code = c);
  end loop;
  insert into focus_rooms (code, name, host_id) values (c, coalesce(nullif(trim(p_name), ''), 'Focus room'), auth.uid()) returning * into r;
  insert into focus_room_members (room_id, user_id) values (r.id, auth.uid());
  return focus_room_json(r);
end $$;

create or replace function public.join_focus_room(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r focus_rooms;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into r from focus_rooms where code = lower(trim(p_code));
  if not found then raise exception 'This room has ended or the link is wrong'; end if;
  if (select count(*) from focus_room_members where room_id = r.id) >= 20 then raise exception 'This room is full (20 people)'; end if;
  insert into focus_room_members (room_id, user_id) values (r.id, auth.uid()) on conflict do nothing;
  return focus_room_json(r);
end $$;

-- Leaving hands the room to the longest-present member, and deletes it when nobody is left.
create or replace function public.leave_focus_room(p_room uuid)
returns void language plpgsql security definer set search_path = public as $$
declare next_host uuid;
begin
  delete from focus_room_members where room_id = p_room and user_id = auth.uid();
  select user_id into next_host from focus_room_members where room_id = p_room order by joined_at limit 1;
  if next_host is null then delete from focus_rooms where id = p_room;
  else update focus_rooms set host_id = next_host, updated_at = now() where id = p_room and host_id = auth.uid();
  end if;
end $$;

-- start / pause / skip: host only. tick: any member, moves on once the phase has ended (safe to call twice).
create or replace function public.focus_room_action(p_room uuid, p_action text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r focus_rooms; np text; nr int; secs int;
begin
  select * into r from focus_rooms where id = p_room for update;
  if not found or not is_focus_room_member(p_room) then raise exception 'You are not in this room'; end if;
  if p_action in ('start', 'pause', 'skip') and r.host_id <> auth.uid() then raise exception 'Only the room host can do that'; end if;

  if p_action = 'start' and r.state <> 'running' then
    update focus_rooms set state = 'running', ends_at = now() + make_interval(secs => left_seconds), updated_at = now() where id = p_room returning * into r;
  elsif p_action = 'pause' and r.state = 'running' then
    update focus_rooms set state = 'paused', left_seconds = greatest(1, ceil(extract(epoch from ends_at - now()))::int), ends_at = null, updated_at = now() where id = p_room returning * into r;
  elsif p_action = 'skip' or (p_action = 'tick' and r.state = 'running' and r.ends_at <= now() + interval '3 seconds') then
    if r.phase = 'work' then
      np := case when r.round >= 4 then 'long_break' else 'short_break' end; nr := r.round;
    else
      np := 'work'; nr := case when r.phase = 'long_break' then 1 else least(r.round + 1, 4) end;
    end if;
    secs := case np when 'work' then 1500 when 'short_break' then 300 else 900 end;
    -- Phases follow on by themselves; a skip while paused stays paused
    update focus_rooms set phase = np, round = nr, phase_seconds = secs, left_seconds = secs,
      ends_at = case when r.state = 'running' then now() + make_interval(secs => secs) else null end,
      updated_at = now() where id = p_room returning * into r;
  end if;
  return focus_room_json(r);
end $$;

revoke all on function public.create_focus_room(text), public.join_focus_room(text), public.leave_focus_room(uuid), public.focus_room_action(uuid, text) from public, anon;
grant execute on function public.create_focus_room(text), public.join_focus_room(text), public.leave_focus_room(uuid), public.focus_room_action(uuid, text) to authenticated;
