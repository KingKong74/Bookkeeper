-- 027: parallel, larger Codex batches, and a quality setting.
--   codex_allocation_claims: a batch claims its transactions for 5 minutes, so several workers
--     can run at once without reviewing the same ones; saving releases the claim, and a failed
--     batch's claim simply expires.
--   get_codex_allocation_batch: up to 48 per batch (was 24), claimed under a per-organisation
--     lock. The payload is built by codex_allocation_batch_payload.
--   agent.quality (fast | balanced | thorough) from organisations.settings.codexAllocation.quality:
--     the worker's reasoning effort (low | medium | high).

create table if not exists public.codex_allocation_claims (
  org_id         uuid not null references public.organisations(id) on delete cascade,
  transaction_id uuid not null references public.transactions(id) on delete cascade,
  claimed_at     timestamptz not null default now(),
  primary key (org_id, transaction_id)
);
alter table public.codex_allocation_claims enable row level security;
revoke all on public.codex_allocation_claims from anon, authenticated;
grant all on public.codex_allocation_claims to service_role;


create or replace function public.codex_allocation_batch_payload(target_org uuid, ids uuid[])
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  with config as (
    select settings->'codexAllocation' as value
    from public.organisations
    where id = target_org
  ), batch as (
    select t.id, t.description, t.amount
    from public.transactions t
    where t.org_id = target_org and t.id = any(ids)
  )
  select jsonb_build_object(
    'guidance', left(concat_ws(E'\n',
      nullif(trim(coalesce((select value->>'instructions' from config), '')), ''),
      (select 'Facts about this business:' || E'\n' || string_agg('- ' || left(trim(f), 300), E'\n')
         from config, jsonb_array_elements_text(case when jsonb_typeof(config.value->'facts') = 'array'
           then config.value->'facts' else '[]'::jsonb end) f
         where trim(f) <> '')
    ), 6000),
    'agent', jsonb_build_object(
      'minConfidence', coalesce((select case when jsonb_typeof(value->'minConfidence') = 'number'
        then greatest(0, least(100, (value->>'minConfidence')::int)) end from config), 0),
      'proposeRules', coalesce((select value->'proposeRules' <> 'false'::jsonb from config), true),
      'quality', coalesce((select case when value->>'quality' in ('fast', 'balanced', 'thorough')
        then value->>'quality' end from config), 'fast')
    ),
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
    'corrections', coalesce((
      select jsonb_agg(jsonb_build_object('description', x.description, 'amount', x.amount,
        'fromCategoryId', x.category_id, 'toCategoryId', x.corrected_to) order by x.corrected_at desc)
      from (
        select t.description, t.amount, c.category_id, c.corrected_to, c.corrected_at
        from public.codex_allocations c join public.transactions t on t.id = c.transaction_id
        where c.org_id = target_org and c.corrected_to is not null and c.remember
          and exists (select 1 from batch)
        order by c.corrected_at desc
        limit 60
      ) x
    ), '[]'::jsonb),
    'suggestedAccounts', coalesce((
      select jsonb_agg(jsonb_build_object('label', x.label, 'type', x.type) order by x.label)
      from (
        select distinct on (lower(trim(c.account_proposal->>'label')))
          trim(c.account_proposal->>'label') as label, c.account_proposal->>'type' as type
        from public.codex_allocations c
        where c.org_id = target_org and c.account_proposal is not null and exists (select 1 from batch)
          and not exists (select 1 from public.accounts x where x.org_id = target_org and x.is_active
            and lower(trim(x.label)) = lower(trim(c.account_proposal->>'label')))
        order by lower(trim(c.account_proposal->>'label')), c.allocated_at desc
        limit 40
      ) x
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

revoke execute on function public.codex_allocation_batch_payload(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.codex_allocation_batch_payload(uuid, uuid[]) to service_role;


create or replace function public.get_codex_allocation_batch(target_org uuid)
returns jsonb
language plpgsql volatile security invoker set search_path = ''
as $$
declare
  ids uuid[];
begin
  -- One claimer at a time per organisation, so parallel workers never get the same transactions.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('codex-batch:' || target_org::text, 0));
  select coalesce(array_agg(picked.id), '{}') into ids from (
    with config as (
      select settings->'codexAllocation' as value from public.organisations where id = target_org
    )
    select t.id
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
          -- With automatic allocation, asking again replaces an old Codex suggestion.
          and not (p.source = 'codex' and coalesce((config.value->>'autoApply')::boolean, true)
            and exists (select 1 from public.codex_allocation_requests q where q.org_id = target_org and q.transaction_id = t.id))
      )
      and not exists (
        select 1 from public.codex_allocation_claims k
        where k.org_id = target_org and k.transaction_id = t.id and k.claimed_at > now() - interval '5 minutes'
      )
    order by exists (select 1 from public.codex_allocation_requests q
      where q.org_id = target_org and q.transaction_id = t.id) desc, t.date desc, t.id
    limit 48
  ) picked;
  insert into public.codex_allocation_claims (org_id, transaction_id)
  select target_org, unnest(ids)
  on conflict (org_id, transaction_id) do update set claimed_at = now();
  return public.codex_allocation_batch_payload(target_org, ids);
end;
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
        'note', nullif(left(review.rule_note, 600), '')) end,
      'account_proposal', case when nullif(trim(review.account_label), '') is not null
          and review.account_type in ('income', 'expense', 'asset', 'liability', 'equity')
          and not exists (select 1 from public.accounts x where x.org_id = target_org and x.is_active
            and lower(trim(x.label)) = lower(trim(review.account_label)))
        then jsonb_build_object('label', left(trim(review.account_label), 60), 'type', review.account_type,
          'note', nullif(left(trim(review.account_note), 300), '')) end
    )), '[]'::jsonb)
    into chosen
    from jsonb_to_recordset(reviews) as review(transaction_id uuid, category_id uuid, reason text, rule_note text, review_flag text,
      method text, rule_keyword text, confidence integer, proposal_keyword text, proposal_category_id uuid,
      account_label text, account_type text, account_note text)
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
      (org_id, transaction_id, method, category_id, rule_keyword, confidence, reason, review_flag, proposal, account_proposal, allocated_at)
    select target_org, c.transaction_id,
      -- Anything that could not be posted (no guess, or a category that went away) is flagged.
      case when coalesce(posted->'accepted', '[]'::jsonb) ? c.transaction_id::text then c.method else 'flagged' end,
      case when coalesce(posted->'accepted', '[]'::jsonb) ? c.transaction_id::text then c.category_id end,
      c.rule_keyword, c.confidence, c.reason,
      case when c.review_flag is null and not (coalesce(posted->'accepted', '[]'::jsonb) ? c.transaction_id::text)
           then 'uncertain' else c.review_flag end,
      c.proposal, c.account_proposal, now()
    from jsonb_to_recordset(chosen) as c(transaction_id uuid, category_id uuid, method text, rule_keyword text,
      confidence smallint, reason text, review_flag text, proposal jsonb, account_proposal jsonb)
    on conflict (org_id, transaction_id) do update
      set method = excluded.method, category_id = excluded.category_id, rule_keyword = excluded.rule_keyword,
          confidence = excluded.confidence, reason = excluded.reason, review_flag = excluded.review_flag,
          proposal = excluded.proposal, account_proposal = excluded.account_proposal, allocated_at = excluded.allocated_at,
          reviewed_at = null, corrected_to = null, corrected_at = null;

    -- Old suggestions (from suggestion mode) for what Codex has now allocated are superseded.
    delete from public.pending_suggestions p
    where p.org_id = target_org and p.source = 'codex'
      and p.transaction_id in (select c.transaction_id from jsonb_to_recordset(chosen) as c(transaction_id uuid));
  end if;

  delete from public.codex_allocation_requests q
  where q.org_id = target_org and q.transaction_id in (
    select review.transaction_id from jsonb_to_recordset(reviews) as review(transaction_id uuid)
  );
  delete from public.codex_allocation_claims k
  where k.org_id = target_org and k.transaction_id in (
    select review.transaction_id from jsonb_to_recordset(reviews) as review(transaction_id uuid)
  );
end;
$$;
