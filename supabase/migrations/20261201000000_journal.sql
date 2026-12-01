-- Journal: a morning check-in and an evening review, one row per person per day. Private to its owner.
create table if not exists public.journal_entries (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  entry_date date not null,
  in_control text[] not null default '{}' check (cardinality(in_control) <= 3),
  might_go_wrong text not null default '' check (char_length(might_go_wrong) <= 1000),
  did_well text not null default '' check (char_length(did_well) <= 2000),
  fell_short text not null default '' check (char_length(fell_short) <= 2000),
  do_better text not null default '' check (char_length(do_better) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, entry_date)
);

alter table public.journal_entries enable row level security;
drop policy if exists "own journal select" on public.journal_entries;
create policy "own journal select" on public.journal_entries for select using (user_id = auth.uid());
drop policy if exists "own journal insert" on public.journal_entries;
create policy "own journal insert" on public.journal_entries for insert with check (user_id = auth.uid());
drop policy if exists "own journal update" on public.journal_entries;
create policy "own journal update" on public.journal_entries for update using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "own journal delete" on public.journal_entries;
create policy "own journal delete" on public.journal_entries for delete using (user_id = auth.uid());

-- Where the daily quote comes from
alter table public.user_settings add column if not exists quote_source text not null default 'mixed'
  check (quote_source in ('stoic', 'gita', 'mixed'));
