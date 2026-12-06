-- Priority matrix (Tasks > Matrix). Importance is the task's priority; urgency comes from the due date
-- unless you dragged the card, which is saved here. Overdue tasks always count as urgent.
alter table public.issues add column if not exists urgent_override boolean;          -- null = follow the due date
alter table public.issues add column if not exists matrix_sorted boolean not null default false; -- placed by you at least once
alter table public.issues add column if not exists snooze_until date;                -- "Hide for a week"
alter table public.user_settings add column if not exists urgent_days smallint not null default 2 check (urgent_days between 0 and 14);
