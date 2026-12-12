-- Keep ordinary Codex allocation running, but never post a transfer during a queue poll.
create or replace function public.get_codex_allocation_batch(target_org uuid)
returns jsonb language sql volatile security invoker set search_path = '' as $$
  select public.claim_codex_allocation_batch(target_org);
$$;
revoke all on function public.get_codex_allocation_batch(uuid) from public,anon,authenticated;
grant execute on function public.get_codex_allocation_batch(uuid) to service_role;
drop function if exists public.match_codex_transfers(uuid);

-- Dismiss just one proposed pairing. Another candidate for either entry remains eligible.
create table if not exists public.transfer_dismissals (
  org_id uuid not null references public.organisations(id) on delete cascade,
  outgoing uuid not null references public.transactions(id) on delete cascade,
  incoming uuid not null references public.transactions(id) on delete cascade,
  primary key (org_id,outgoing,incoming),
  check(outgoing<>incoming)
);
alter table public.transfer_dismissals enable row level security;
revoke all on public.transfer_dismissals from public, anon, authenticated;
grant select,insert on public.transfer_dismissals to authenticated;

drop policy if exists read_transfer_dismissals on public.transfer_dismissals;
create policy read_transfer_dismissals on public.transfer_dismissals for select to authenticated
using (org_id in (select public.my_org_ids()));
drop policy if exists dismiss_transfer on public.transfer_dismissals;
create policy dismiss_transfer on public.transfer_dismissals for insert to authenticated
with check (
  org_id in (select public.my_org_ids()) and exists (
    select 1 from public.transactions a join public.transactions b on b.org_id=a.org_id
    where a.org_id=transfer_dismissals.org_id and a.id=outgoing and b.id=incoming
      and a.amount<0 and a.amount=-b.amount and a.account_id<>b.account_id
      and a.transfer_id is null and b.transfer_id is null
  )
);

-- An explicit unmatch also closes this suggestion. Use the two undo rows before deletion.
create or replace function public.hide_unmatched_transfer()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.transfer_dismissals(org_id,outgoing,incoming)
  select a.org_id,a.id,b.id from public.transactions a join public.transactions b
    on b.org_id=a.org_id and b.transfer_id=a.transfer_id
  where a.transfer_id=old.transfer_id and a.id=old.transaction_id and a.amount<0 and b.amount>0
  on conflict do nothing;
  return old;
end;
$$;
create or replace trigger hide_unmatched_transfer before delete on public.transfer_originals
for each row execute function public.hide_unmatched_transfer();
