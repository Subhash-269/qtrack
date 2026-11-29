-- Week planning: the day you mean to work on a task or test case, separate from its deadline,
-- and the user's week start (1 = Monday, 0 = Sunday).
alter table public.issues add column if not exists planned_for date;
alter table public.test_cases add column if not exists planned_for date;
create index if not exists issues_user_planned_idx on public.issues (user_id, planned_for);
create index if not exists test_cases_user_planned_idx on public.test_cases (user_id, planned_for);

alter table public.user_settings add column if not exists week_starts_on smallint not null default 1
  check (week_starts_on in (0, 1));
