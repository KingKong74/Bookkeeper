-- Dismissal belongs to this allocation only. A fresh guess needs its own review.
-- Only the report reads these fields. Keep proposals and agent history intact.
alter table public.codex_allocations
  add column if not exists flag_dismissed boolean not null default false,
  add column if not exists account_dismissed boolean not null default false,
  add column if not exists rule_dismissed boolean not null default false;
grant update (flag_dismissed, account_dismissed, rule_dismissed) on public.codex_allocations to authenticated;

create or replace function public.reset_codex_flag_dismissal()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.flag_dismissed := false;
  new.account_dismissed := false;
  new.rule_dismissed := false;
  return new;
end;
$$;

create or replace trigger reset_codex_flag_dismissal
before update of allocated_at on public.codex_allocations
for each row execute function public.reset_codex_flag_dismissal();
