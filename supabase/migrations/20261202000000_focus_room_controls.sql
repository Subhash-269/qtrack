-- Focus rooms: the host can let other members control the timer.
-- Also: resuming after a pause of more than 15 minutes starts the pomodoro count again,
-- so a long break only comes after 4 focus blocks in a row.
alter table public.focus_room_members add column if not exists can_control boolean not null default false;

create or replace function public.can_control_focus_room(p_room uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from focus_rooms where id = p_room and host_id = auth.uid())
      or exists (select 1 from focus_room_members where room_id = p_room and user_id = auth.uid() and can_control)
$$;

create or replace function public.set_focus_room_control(p_room uuid, p_user uuid, p_on boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from focus_rooms where id = p_room and host_id = auth.uid()) then raise exception 'Only the room host can do that'; end if;
  update focus_room_members set can_control = coalesce(p_on, false) where room_id = p_room and user_id = p_user;
end $$;

create or replace function public.focus_room_action(p_room uuid, p_action text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r focus_rooms; np text; nr int; secs int;
begin
  select * into r from focus_rooms where id = p_room for update;
  if not found or not is_focus_room_member(p_room) then raise exception 'You are not in this room'; end if;
  if p_action in ('start', 'pause', 'skip') and not can_control_focus_room(p_room) then raise exception 'Ask the host to let you control the timer'; end if;

  if p_action = 'start' and r.state <> 'running' then
    update focus_rooms set state = 'running', ends_at = now() + make_interval(secs => left_seconds),
      round = case when phase = 'work' and updated_at < now() - interval '15 minutes' then 1 else round end,
      updated_at = now() where id = p_room returning * into r;
  elsif p_action = 'pause' and r.state = 'running' then
    update focus_rooms set state = 'paused', left_seconds = greatest(1, ceil(extract(epoch from ends_at - now()))::int), ends_at = null, updated_at = now() where id = p_room returning * into r;
  elsif p_action = 'skip' or (p_action = 'tick' and r.state = 'running' and r.ends_at <= now() + interval '3 seconds') then
    if r.phase = 'work' then
      np := case when r.round >= 4 then 'long_break' else 'short_break' end; nr := r.round;
    else
      np := 'work'; nr := case when r.phase = 'long_break' then 1 else least(r.round + 1, 4) end;
    end if;
    secs := case np when 'work' then 1500 when 'short_break' then 300 else 900 end;
    update focus_rooms set phase = np, round = nr, phase_seconds = secs, left_seconds = secs,
      ends_at = case when r.state = 'running' then now() + make_interval(secs => secs) else null end,
      updated_at = now() where id = p_room returning * into r;
  end if;
  return focus_room_json(r);
end $$;

revoke all on function public.set_focus_room_control(uuid, uuid, boolean) from public, anon;
grant execute on function public.set_focus_room_control(uuid, uuid, boolean) to authenticated;
