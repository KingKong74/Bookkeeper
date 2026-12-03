-- Codex allocates, the owner reviews the report (Auto-categorise "1a").
--
-- With codexAllocation.autoApply (default on) a saved Codex batch is POSTED straight to the
-- ledger instead of waiting as a suggestion, and each transaction gets a codex_allocations row
-- saying how it was decided: a saved rule, Codex's judgement (with a confidence), or a flagged
-- best guess. The Auto-categorise report reads these rows; "Looks right" sets reviewed_at,
-- "Wrong?" recategorises the transaction and the trigger below records the correction, so
-- accuracy ("kept as allocated") counts corrections made on any screen.
-- With autoApply off the batch behaves exactly as in 022 (pending suggestions to approve).

create table if not exists public.codex_allocations (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references public.organisations(id) on delete cascade,
  transaction_id uuid not null references public.transactions(id) on delete cascade,
  method         text not null check (method in ('rule', 'codex', 'flagged')),
  category_id    uuid references public.accounts(id) on delete set null,  -- applied; null = flagged, nothing applied
  rule_keyword   text,
  confidence     smallint check (confidence between 0 and 100),
  reason         text,
  review_flag    text check (review_flag in ('uncertain', 'transfer_refund', 'rule_conflict', 'unusual')),
  proposal       jsonb,  -- { keyword, category_id, note }: a rule Codex proposes; null once dismissed or accepted
  allocated_at   timestamptz not null default now(),
  reviewed_at    timestamptz,
  corrected_to   uuid,
  corrected_at   timestamptz,
  unique (org_id, transaction_id)
);
create index if not exists codex_allocations_org_time on public.codex_allocations (org_id, allocated_at desc);

alter table public.codex_allocations enable row level security;
drop policy if exists codex_allocations_select on public.codex_allocations;
create policy codex_allocations_select on public.codex_allocations for select
  using (org_id in (select public.my_org_ids()));
drop policy if exists codex_allocations_update on public.codex_allocations;
create policy codex_allocations_update on public.codex_allocations for update
  using (org_id in (select public.my_org_ids())) with check (org_id in (select public.my_org_ids()));
revoke all on public.codex_allocations from anon, authenticated;
grant select on public.codex_allocations to authenticated;
grant update (reviewed_at, proposal) on public.codex_allocations to authenticated;
grant all on public.codex_allocations to service_role;

-- A category change anywhere is a correction (or undoes one when moved back).
create or replace function public.track_codex_correction()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.codex_allocations a
  set corrected_to = case when new.category_id is not distinct from a.category_id then null else new.category_id end,
      corrected_at = case when new.category_id is not distinct from a.category_id then null else now() end
  where a.org_id = new.org_id and a.transaction_id = new.id;
  return new;
end;
$$;
revoke execute on function public.track_codex_correction() from public, anon, authenticated;

drop trigger if exists codex_allocation_correction on public.transactions;
create trigger codex_allocation_correction
  after update of category_id on public.transactions
  for each row when (old.category_id is distinct from new.category_id)
  execute function public.track_codex_correction();


-- The posting half of approve_suggestion_chunk (021), callable by the batch save. No auth
-- check here: callers check. Not executable by clients.
create or replace function public.post_category_allocations(target_org uuid, picks jsonb, audit_note text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  eligible jsonb;
  ledger_id uuid;
  line_order integer;
  posted_date date;
begin
  if jsonb_typeof(picks) is distinct from 'array' or jsonb_array_length(picks) > 50 then
    raise exception 'Approve up to 50 suggestions per batch.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(target_org::text, 0));
  perform 1 from public.pending_suggestions s
  where s.org_id = target_org and s.id in (
    select item.review_id from jsonb_to_recordset(picks) as item(review_id uuid)
  )
  order by s.id for update;
  select coalesce(jsonb_agg(to_jsonb(chosen)), '[]'::jsonb), max(chosen.date)
  into eligible, posted_date
  from (
    select t.id, t.date, t.amount, a.id as category_id, a.label as category_label,
      bank.id as bank_id, bank.name as bank_name, p.review_id, to_jsonb(t) as snapshot
    from public.transactions t
    join (
      select distinct on (item.transaction_id) item.*
      from jsonb_to_recordset(picks) as item(transaction_id uuid, category_id uuid, review_id uuid)
      order by item.transaction_id, item.category_id, item.review_id
    ) p on p.transaction_id = t.id
    join public.accounts a on a.id = p.category_id and a.org_id = target_org and a.is_active
      and a.label is not null and a.type is not null
      and not exists (select 1 from public.accounts c where c.parent_id = a.id and c.org_id = target_org and c.is_active)
    left join public.bank_accounts bank on bank.id = t.account_id and bank.org_id = target_org
    where t.org_id = target_org and t.category_id is null and not t.pending_import
      and (p.review_id is null or exists (
        select 1 from public.pending_suggestions s where s.id = p.review_id and s.source = 'codex'
          and s.org_id = target_org and s.transaction_id = t.id and s.suggested_cat_id = a.id
      ))
    order by t.id
    for update of t
  ) chosen;
  if posted_date is null then return jsonb_build_object('accepted', '[]'::jsonb); end if;

  select id into ledger_id from public.journal_entries
  where org_id = target_org and source = 'auto_category' and status = 'posted'
  order by created_at, id limit 1;
  if ledger_id is null then
    insert into public.journal_entries (org_id, date, description, source)
    values (target_org, posted_date, 'General Ledger — Auto Allocations', 'auto_category')
    returning id into ledger_id;
  end if;
  delete from public.journal_lines l using jsonb_to_recordset(eligible) as e(id uuid)
  where l.journal_entry_id = ledger_id and l.transaction_id = e.id;
  select coalesce(max(sort_order), -1) + 1 into line_order
  from public.journal_lines where journal_entry_id = ledger_id;

  insert into public.journal_lines
    (journal_entry_id, transaction_id, account_name, debit, credit, category_id, bank_account_id, sort_order)
  select ledger_id, e.id, lines.name, lines.debit, lines.credit, lines.category, lines.bank,
    line_order + (row_number() over (order by e.id, lines.position))::integer - 1
  from jsonb_to_recordset(eligible) as e(id uuid, amount numeric, category_id uuid, category_label text, bank_id uuid, bank_name text)
  cross join lateral (values
    (e.category_label, greatest(-e.amount, 0), greatest(e.amount, 0), e.category_id, null::uuid, 0),
    (coalesce(e.bank_name, 'Suspense / Clearing'), greatest(e.amount, 0), greatest(-e.amount, 0), null::uuid, e.bank_id, 1)
  ) lines(name, debit, credit, category, bank, position);

  update public.journal_entries set date = greatest(date, posted_date), updated_at = now() where id = ledger_id;
  update public.transactions t set category_id = e.category_id, journal_entry_id = ledger_id
  from jsonb_to_recordset(eligible) as e(id uuid, category_id uuid) where t.id = e.id;
  update public.pending_suggestions s set suggested_cat_id = null, reason = null
  from jsonb_to_recordset(eligible) as e(review_id uuid) where s.id = e.review_id;
  insert into public.transaction_audit (transaction_id, org_id, user_id, action, changed_fields, snapshot, note)
  select e.id, target_org, auth.uid(), 'category_changed',
    jsonb_build_object('category', jsonb_build_object('from', 'Unallocated', 'to', e.category_label)), e.snapshot,
    coalesce(audit_note, case when e.review_id is not null then 'Approved a Codex suggestion' else 'Approved a category suggestion' end)
  from jsonb_to_recordset(eligible) as e(id uuid, category_label text, review_id uuid, snapshot jsonb);

  return jsonb_build_object('journalId', ledger_id, 'accepted',
    (select jsonb_agg(id) from jsonb_to_recordset(eligible) as e(id uuid)));
end;
$$;
revoke execute on function public.post_category_allocations(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.post_category_allocations(uuid, jsonb, text) to service_role;

-- Same contract as 021; now a checked front door to the shared posting function.
create or replace function public.approve_suggestion_chunk(target_org uuid, picks jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  if target_org is null or auth.uid() is null or not exists (
    select 1 from public.memberships m where m.org_id = target_org and m.user_id = auth.uid()
  ) then
    raise exception 'This organisation is unavailable.';
  end if;
  return public.post_category_allocations(target_org, picks, null);
end;
$$;
revoke execute on function public.approve_suggestion_chunk(uuid, jsonb) from public, anon;
grant execute on function public.approve_suggestion_chunk(uuid, jsonb) to authenticated;


-- Re-reviewed only when explicitly requested once a codex_allocations row exists.
create or replace function public.get_codex_allocation_batch(target_org uuid)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  with config as (
    select settings->'codexAllocation' as value
    from public.organisations
    where id = target_org
  ), batch as (
    select t.id, t.description, t.amount
    from public.transactions t cross join config
    where t.org_id = target_org
      and t.category_id is null and not t.pending_import
      and (
        exists (select 1 from public.codex_allocation_requests q where q.org_id = target_org and q.transaction_id = t.id)
        or (t.import_hash like 'redbark:%' and config.value->'enabled' = 'true'::jsonb
          and t.date >= coalesce((config.value->>'startOn')::date, current_date)
          and not exists (select 1 from public.codex_allocations c where c.org_id = target_org and c.transaction_id = t.id))
      )
      and not exists (
        select 1 from public.pending_suggestions p
        where p.org_id = target_org and p.transaction_id = t.id and p.source <> 'merchant_intel'
      )
    order by exists (select 1 from public.codex_allocation_requests q
      where q.org_id = target_org and q.transaction_id = t.id) desc, t.date desc, t.id
    limit 24
  )
  select jsonb_build_object(
    'guidance', left(coalesce((select value->>'instructions' from config), ''), 6000),
    'transactions', coalesce((
      select jsonb_agg(to_jsonb(b) || jsonb_build_object('history', coalesce((
        select jsonb_agg(to_jsonb(h)) from (
          select recent.category_id, count(*) as examples,
            min(abs(recent.amount)) as min_amount, max(abs(recent.amount)) as max_amount
          from (
            select t.category_id, t.amount
            from public.transactions t
            where t.org_id = target_org and t.category_id is not null and not t.pending_import
              and lower(trim(t.description)) = lower(trim(b.description))
              and sign(t.amount) = sign(b.amount)
            order by t.date desc, t.id
            limit 12
          ) recent
          group by recent.category_id
          order by count(*) desc, recent.category_id
        ) h
      ), '[]'::jsonb)))
      from batch b
    ), '[]'::jsonb),
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'label', a.label, 'type', a.type, 'group', a.account_group) order by a.code, a.id)
      from public.accounts a where a.org_id = target_org and a.is_active and a.label is not null and a.type is not null
        and not exists (select 1 from public.accounts c where c.parent_id = a.id and c.org_id = target_org and c.is_active)
        and exists (select 1 from batch)
    ), '[]'::jsonb),
    'rules', coalesce((
      select jsonb_agg(jsonb_build_object(
        'keyword', r.keyword, 'categoryId', r.category_id, 'direction', r.direction,
        'amount', r.amt_exact, 'minimum', r.amt_min, 'maximum', r.amt_max
      ) order by r.sort_order, r.id)
      from public.auto_cat_rules r where r.org_id = target_org and exists (select 1 from batch)
    ), '[]'::jsonb)
  );
$$;


create or replace function public.save_codex_allocation_batch(target_org uuid, reviews jsonb)
returns void
language plpgsql security invoker set search_path = ''
as $$
declare
  auto boolean;
  chosen jsonb;
  posted jsonb;
begin
  select coalesce((o.settings->'codexAllocation'->>'autoApply')::boolean, true) into auto
  from public.organisations o where o.id = target_org;

  if not coalesce(auto, true) then
    -- Suggestion mode: unchanged from 022.
    insert into public.pending_suggestions
      (org_id, transaction_id, suggested_cat_id, confidence, reason, source, rule_note, review_flag)
    select target_org, t.id, a.id, 'medium', nullif(left(review.reason, 400), ''), 'codex', nullif(left(review.rule_note, 600), ''), review.review_flag
    from jsonb_to_recordset(reviews) as review(transaction_id uuid, category_id uuid, reason text, rule_note text, review_flag text)
    join public.transactions t on t.id = review.transaction_id and t.org_id = target_org
      and t.category_id is null and not t.pending_import
    left join public.accounts a on a.id = review.category_id and a.org_id = target_org and a.is_active
      and a.label is not null and a.type is not null
      and not exists (select 1 from public.accounts c where c.parent_id = a.id and c.org_id = target_org and c.is_active)
    join public.organisations o on o.id = t.org_id
    where exists (select 1 from public.codex_allocation_requests q where q.org_id = target_org and q.transaction_id = t.id)
      or (t.import_hash like 'redbark:%' and o.settings->'codexAllocation'->'enabled' = 'true'::jsonb
        and t.date >= coalesce((o.settings->'codexAllocation'->>'startOn')::date, current_date))
    on conflict (org_id, transaction_id) do update
      set suggested_cat_id = excluded.suggested_cat_id, suggested_payee = null,
          confidence = excluded.confidence, reason = excluded.reason, source = excluded.source, rule_note = excluded.rule_note, review_flag = excluded.review_flag
      where pending_suggestions.source = 'merchant_intel';
  else
    -- Decide what is eligible BEFORE posting (posting categorises the transactions).
    select coalesce(jsonb_agg(jsonb_build_object(
      'transaction_id', t.id, 'category_id', a.id,
      'method', case when review.review_flag in ('uncertain', 'transfer_refund', 'rule_conflict', 'unusual') then 'flagged'
                     when review.method = 'rule' then 'rule' else 'codex' end,
      'rule_keyword', nullif(left(trim(review.rule_keyword), 120), ''),
      'confidence', case when review.confidence is null then null else greatest(0, least(100, review.confidence)) end,
      'reason', nullif(left(review.reason, 400), ''),
      'review_flag', case when review.review_flag in ('uncertain', 'transfer_refund', 'rule_conflict', 'unusual') then review.review_flag end,
      'proposal', case when pc.id is not null and nullif(trim(review.proposal_keyword), '') is not null then jsonb_build_object(
        'keyword', lower(left(trim(review.proposal_keyword), 80)), 'category_id', pc.id,
        'note', nullif(left(review.rule_note, 600), '')) end
    )), '[]'::jsonb)
    into chosen
    from jsonb_to_recordset(reviews) as review(transaction_id uuid, category_id uuid, reason text, rule_note text, review_flag text,
      method text, rule_keyword text, confidence integer, proposal_keyword text, proposal_category_id uuid)
    join public.transactions t on t.id = review.transaction_id and t.org_id = target_org
      and t.category_id is null and not t.pending_import
    left join public.accounts a on a.id = review.category_id and a.org_id = target_org and a.is_active
      and a.label is not null and a.type is not null
      and not exists (select 1 from public.accounts c where c.parent_id = a.id and c.org_id = target_org and c.is_active)
    left join public.accounts pc on pc.id = review.proposal_category_id and pc.org_id = target_org and pc.is_active
      and pc.label is not null and pc.type is not null
      and not exists (select 1 from public.accounts c where c.parent_id = pc.id and c.org_id = target_org and c.is_active)
    join public.organisations o on o.id = t.org_id
    where exists (select 1 from public.codex_allocation_requests q where q.org_id = target_org and q.transaction_id = t.id)
      or (t.import_hash like 'redbark:%' and o.settings->'codexAllocation'->'enabled' = 'true'::jsonb
        and t.date >= coalesce((o.settings->'codexAllocation'->>'startOn')::date, current_date));

    posted := public.post_category_allocations(target_org,
      coalesce((select jsonb_agg(jsonb_build_object('transaction_id', c.transaction_id, 'category_id', c.category_id))
        from jsonb_to_recordset(chosen) as c(transaction_id uuid, category_id uuid) where c.category_id is not null), '[]'::jsonb),
      'Allocated by Codex');

    insert into public.codex_allocations as ca
      (org_id, transaction_id, method, category_id, rule_keyword, confidence, reason, review_flag, proposal, allocated_at)
    select target_org, c.transaction_id,
      -- Anything that could not be posted (no guess, or a category that went away) is flagged.
      case when coalesce(posted->'accepted', '[]'::jsonb) ? c.transaction_id::text then c.method else 'flagged' end,
      case when coalesce(posted->'accepted', '[]'::jsonb) ? c.transaction_id::text then c.category_id end,
      c.rule_keyword, c.confidence, c.reason,
      case when c.review_flag is null and not (coalesce(posted->'accepted', '[]'::jsonb) ? c.transaction_id::text)
           then 'uncertain' else c.review_flag end,
      c.proposal, now()
    from jsonb_to_recordset(chosen) as c(transaction_id uuid, category_id uuid, method text, rule_keyword text,
      confidence smallint, reason text, review_flag text, proposal jsonb)
    on conflict (org_id, transaction_id) do update
      set method = excluded.method, category_id = excluded.category_id, rule_keyword = excluded.rule_keyword,
          confidence = excluded.confidence, reason = excluded.reason, review_flag = excluded.review_flag,
          proposal = excluded.proposal, allocated_at = excluded.allocated_at,
          reviewed_at = null, corrected_to = null, corrected_at = null;
  end if;

  delete from public.codex_allocation_requests q
  where q.org_id = target_org and q.transaction_id in (
    select review.transaction_id from jsonb_to_recordset(reviews) as review(transaction_id uuid)
  );
end;
$$;
