-- 028: a runtime report for the Codex allocation worker.
--   codex_allocation_runs: one row per saved batch: when its transactions were claimed (027),
--     when it was saved, how many it reviewed and how they were decided, and the quality setting.
--   save_codex_allocation_batch is now a thin wrapper that records the run around the previous
--     function, renamed save_codex_allocation_batch_core. A later migration that changes the
--     saving logic should replace the _core function, not the wrapper.
--   codex_allocation_status(org): for members of the organisation: what is left in scope, what is
--     in flight, claims from failed batches waiting to expire, and the last 200 runs.

create table if not exists public.codex_allocation_runs (
  id           bigint generated always as identity primary key,
  org_id       uuid not null references public.organisations(id) on delete cascade,
  started_at   timestamptz,          -- the batch's claim time; null if the claim had gone
  finished_at  timestamptz not null default now(),
  reviewed     integer not null,
  by_rule      integer not null default 0,
  by_codex     integer not null default 0,
  flagged      integer not null default 0,
  suggested    integer not null default 0,  -- suggestion mode: left for approval
  new_accounts integer not null default 0,
  quality      text
);
create index if not exists codex_allocation_runs_org_time on public.codex_allocation_runs (org_id, finished_at desc);
alter table public.codex_allocation_runs enable row level security;
revoke all on public.codex_allocation_runs from anon, authenticated;
grant all on public.codex_allocation_runs to service_role;

do $$
begin
  if to_regprocedure('public.save_codex_allocation_batch_core(uuid, jsonb)') is null then
    alter function public.save_codex_allocation_batch(uuid, jsonb) rename to save_codex_allocation_batch_core;
  end if;
end;
$$;
revoke execute on function public.save_codex_allocation_batch_core(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_codex_allocation_batch_core(uuid, jsonb) to service_role;

create or replace function public.save_codex_allocation_batch(target_org uuid, reviews jsonb)
returns void
language plpgsql security invoker set search_path = ''
as $$
declare
  ids uuid[];
  began timestamptz;
begin
  select coalesce(array_agg(r.transaction_id), '{}') into ids
  from jsonb_to_recordset(reviews) as r(transaction_id uuid);
  select min(k.claimed_at) into began
  from public.codex_allocation_claims k where k.org_id = target_org and k.transaction_id = any(ids);

  perform public.save_codex_allocation_batch_core(target_org, reviews);

  if cardinality(ids) = 0 then return; end if;
  -- allocated_at = now() picks out exactly the rows this call wrote.
  insert into public.codex_allocation_runs
    (org_id, started_at, reviewed, by_rule, by_codex, flagged, suggested, new_accounts, quality)
  select target_org, began, cardinality(ids),
    count(*) filter (where c.method = 'rule'),
    count(*) filter (where c.method = 'codex'),
    count(*) filter (where c.method = 'flagged'),
    (select count(*) from public.pending_suggestions p
      where p.org_id = target_org and p.source = 'codex' and p.transaction_id = any(ids)),
    count(*) filter (where c.account_proposal is not null),
    (select coalesce(o.settings->'codexAllocation'->>'quality', 'fast') from public.organisations o where o.id = target_org)
  from public.codex_allocations c
  where c.org_id = target_org and c.transaction_id = any(ids) and c.allocated_at = now();
end;
$$;
revoke execute on function public.save_codex_allocation_batch(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_codex_allocation_batch(uuid, jsonb) to service_role;

create or replace function public.codex_allocation_status(target_org uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.memberships where org_id = target_org and user_id = auth.uid()) then
    raise exception 'This organisation is unavailable.';
  end if;
  return jsonb_build_object(
    'remaining', (
      select count(*)
      from public.transactions t join public.organisations o on o.id = t.org_id
      where t.org_id = target_org and t.category_id is null and not t.pending_import
        and (
          exists (select 1 from public.codex_allocation_requests q where q.org_id = target_org and q.transaction_id = t.id)
          or (t.import_hash like 'redbark:%' and o.settings->'codexAllocation'->'enabled' = 'true'::jsonb
            and t.date >= coalesce((o.settings->'codexAllocation'->>'startOn')::date, current_date)
            and not exists (select 1 from public.codex_allocations c where c.org_id = target_org and c.transaction_id = t.id)
            and not exists (select 1 from public.pending_suggestions p
              where p.org_id = target_org and p.transaction_id = t.id and p.source <> 'merchant_intel'))
        )),
    'queued', (select count(*) from public.codex_allocation_requests q where q.org_id = target_org),
    'inFlight', (select count(*) from public.codex_allocation_claims k
      where k.org_id = target_org and k.claimed_at > now() - interval '5 minutes'),
    'stalled', (select count(*) from public.codex_allocation_claims k
      where k.org_id = target_org and k.claimed_at <= now() - interval '5 minutes'),
    'now', now(),
    'runs', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.finished_at desc)
      from (
        select x.id, x.started_at, x.finished_at, x.reviewed, x.by_rule, x.by_codex, x.flagged,
          x.suggested, x.new_accounts, x.quality
        from public.codex_allocation_runs x
        where x.org_id = target_org
        order by x.finished_at desc
        limit 200
      ) r
    ), '[]'::jsonb)
  );
end;
$$;
revoke execute on function public.codex_allocation_status(uuid) from public, anon;
grant execute on function public.codex_allocation_status(uuid) to authenticated;
