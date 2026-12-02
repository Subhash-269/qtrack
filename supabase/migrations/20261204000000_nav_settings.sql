-- Sidebar show/hide, saved to the account: { "hidden": ["files", ...], "projects": { "<project id>": { "files": true } } }
-- "hidden" applies to every project; a project entry overrides it (true = show, false = hide).
alter table public.user_settings add column if not exists nav jsonb not null default '{}'::jsonb;
