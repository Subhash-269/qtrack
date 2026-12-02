-- Meeting series: a repeating meeting (e.g. every Tuesday's TA meeting) is one series with many
-- occurrences. Each occurrence keeps its own notes (meetings.meeting_notes); tasks, test cases and
-- notes link to the series by id instead of by title, so renaming never breaks the link.

create table if not exists public.meeting_series (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  created_at timestamptz not null default now()
);
create index if not exists meeting_series_user on public.meeting_series(user_id);

alter table public.meeting_series enable row level security;
drop policy if exists "own series select" on public.meeting_series;
create policy "own series select" on public.meeting_series for select using (user_id = auth.uid());
drop policy if exists "own series insert" on public.meeting_series;
create policy "own series insert" on public.meeting_series for insert with check (user_id = auth.uid());
drop policy if exists "own series update" on public.meeting_series;
create policy "own series update" on public.meeting_series for update using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "own series delete" on public.meeting_series;
create policy "own series delete" on public.meeting_series for delete using (user_id = auth.uid());

alter table public.meetings add column if not exists series_id uuid references public.meeting_series(id) on delete set null;
alter table public.issues add column if not exists meeting_series_id uuid references public.meeting_series(id) on delete set null;
alter table public.test_cases add column if not exists meeting_series_id uuid references public.meeting_series(id) on delete set null;
alter table public.notes add column if not exists meeting_series_id uuid references public.meeting_series(id) on delete set null;
create index if not exists meetings_series on public.meetings(series_id);
create index if not exists issues_meeting_series on public.issues(meeting_series_id);
create index if not exists test_cases_meeting_series on public.test_cases(meeting_series_id);
create index if not exists notes_meeting_series on public.notes(meeting_series_id);

-- Group existing meetings into series: same person, project and title
insert into public.meeting_series (user_id, project_id, title, created_at)
select distinct on (user_id, project_id, lower(trim(title))) user_id, project_id, trim(title), min(created_at) over (partition by user_id, project_id, lower(trim(title)))
from public.meetings
where trim(coalesce(title, '')) <> ''
  and not exists (select 1 from public.meeting_series s where s.user_id = meetings.user_id and s.project_id is not distinct from meetings.project_id and lower(s.title) = lower(trim(meetings.title)))
order by user_id, project_id, lower(trim(title)), meeting_date;

update public.meetings m set series_id = s.id
from public.meeting_series s
where m.series_id is null and s.user_id = m.user_id and s.project_id is not distinct from m.project_id and lower(s.title) = lower(trim(m.title));

-- Old links were the meeting's title (a JSON list of titles, or a plain string). Use the first one.
create or replace function pg_temp.first_meeting_tag(v text) returns text language plpgsql immutable as $$
begin
  if v is null or trim(v) in ('', '[]') then return null; end if;
  if left(trim(v), 1) = '[' then return lower(trim((v::jsonb) ->> 0)); end if;
  return lower(trim(v));
exception when others then return lower(trim(v));
end $$;

update public.issues i set meeting_series_id = (
  select s.id from public.meeting_series s
  where s.user_id = i.user_id and lower(s.title) = pg_temp.first_meeting_tag(i.meeting_tag)
  order by (s.project_id = i.project_id) desc nulls last, s.created_at limit 1)
where i.meeting_series_id is null and pg_temp.first_meeting_tag(i.meeting_tag) is not null;

update public.test_cases t set meeting_series_id = (
  select s.id from public.meeting_series s
  where s.user_id = t.user_id and lower(s.title) = pg_temp.first_meeting_tag(t.meeting_tag)
  order by (s.project_id = t.project_id) desc nulls last, s.created_at limit 1)
where t.meeting_series_id is null and pg_temp.first_meeting_tag(t.meeting_tag) is not null;

update public.notes n set meeting_series_id = (
  select s.id from public.meeting_series s
  where s.user_id = n.user_id and lower(s.title) = pg_temp.first_meeting_tag(n.meeting_tag)
  order by (s.project_id = n.project_id) desc nulls last, s.created_at limit 1)
where n.meeting_series_id is null and pg_temp.first_meeting_tag(n.meeting_tag) is not null;
