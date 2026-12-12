-- Share 033's atomic posting / undo implementation between the member RPC
-- and the allocation worker. The core is private, even to the service role.
create or replace function public.transfer_match_core(target_org uuid, outgoing uuid, incoming uuid,
  outgoing_version timestamptz, incoming_version timestamptz, undo_id uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  a public.transactions%rowtype;
  b public.transactions%rowtype;
  link uuid := gen_random_uuid();
  clearing uuid;
  ledger uuid;
  first_line int;
begin
  perform pg_advisory_xact_lock(hashtextextended(target_org::text, 0));
  select * into a from public.transactions where id=outgoing and org_id=target_org for update;
  select * into b from public.transactions where id=incoming and org_id=target_org for update;
  if a.id is null or b.id is null or a.amount >= 0 or a.amount <> -b.amount
    or a.updated_at is distinct from outgoing_version or b.updated_at is distinct from incoming_version
    or a.transfer_id is distinct from undo_id or b.transfer_id is distinct from undo_id then
    raise exception 'These entries changed. Refresh and check the pair again.';
  end if;
  if undo_id is null then
    if a.pending_import or b.pending_import or abs(a.date-b.date)>3 or not exists (
      select 1 from public.bank_accounts x join public.bank_accounts y on x.currency=y.currency and x.id<>y.id
      where x.org_id=target_org and y.org_id=target_org and x.id=a.account_id and y.id=b.account_id
    ) or exists (
      select 1 from public.journal_entries where id in (a.journal_entry_id,b.journal_entry_id)
        and (org_id<>target_org or source is distinct from 'auto_category' or status<>'posted')
    ) then raise exception 'These entries cannot be matched as an internal transfer.'; end if;

    select id into clearing from public.accounts where org_id=target_org and label='Internal transfers'
      and type='asset' and is_active and not exists (
        select 1 from public.accounts child where child.parent_id=accounts.id and child.is_active)
      order by created_at limit 1;
    if clearing is null then
      insert into public.accounts(org_id,label,type,account_group,colour)
      values(target_org,'Internal transfers','asset','Current assets','#487C81') returning id into clearing;
    end if;
    select id into ledger from public.journal_entries where org_id=target_org and source='auto_category'
      and status='posted' order by created_at,id limit 1;
    if ledger is null then
      insert into public.journal_entries(org_id,date,description,source)
      values(target_org,greatest(a.date,b.date),'General Ledger — Auto Allocations','auto_category') returning id into ledger;
    end if;
    insert into public.transfer_originals
    select t.id,link,t.category_id,t.journal_entry_id,coalesce((
      select jsonb_agg(to_jsonb(l)) from public.journal_lines l join public.journal_entries j on j.id=l.journal_entry_id
      where l.transaction_id=t.id and j.org_id=target_org and j.source='auto_category'
    ),'[]'::jsonb) from public.transactions t where t.id in (outgoing,incoming);
  end if;

  delete from public.journal_lines l using public.journal_entries j
  where l.journal_entry_id=j.id and j.org_id=target_org and j.source='auto_category'
    and l.transaction_id in (outgoing,incoming);

  insert into public.transaction_audit(transaction_id,org_id,user_id,action,changed_fields,snapshot,note)
  select t.id,target_org,auth.uid(),'category_changed',
    jsonb_build_object('transfer',jsonb_build_object('from',undo_id,'to',case when undo_id is null then link end)),
    to_jsonb(t),case when undo_id is null and auth.uid() is null then 'Codex matched internal transfer'
      when undo_id is null then 'Matched internal transfer' else 'Unmatched internal transfer' end
  from public.transactions t where t.id in (outgoing,incoming);

  if undo_id is not null then
    insert into public.journal_lines
    select l.* from public.transfer_originals o cross join lateral jsonb_populate_recordset(null::public.journal_lines,o.lines) l
    where o.transfer_id=undo_id and o.transaction_id in (outgoing,incoming);
    with restored as (
      delete from public.transfer_originals where transfer_id=undo_id and transaction_id in (outgoing,incoming) returning *
    )
    update public.transactions t set transfer_id=null, category_id=r.category_id,journal_entry_id=r.journal_id
    from restored r where t.id=r.transaction_id;
  else
    select coalesce(max(sort_order),-1)+1 into first_line from public.journal_lines where journal_entry_id=ledger;
    insert into public.journal_lines(journal_entry_id,transaction_id,account_name,debit,credit,category_id,bank_account_id,sort_order)
    select ledger,t.id,v.name,v.dr,v.cr,v.cat,v.bank,first_line+v.pos+case when t.amount>0 then 2 else 0 end
    from public.transactions t join public.bank_accounts x on x.id=t.account_id
    cross join lateral (values
      ('Internal transfers',greatest(-t.amount,0),greatest(t.amount,0),clearing,null::uuid,0),
      (x.name,greatest(t.amount,0),greatest(-t.amount,0),null::uuid,x.id,1)
    ) v(name,dr,cr,cat,bank,pos) where t.id in (outgoing,incoming);
    update public.journal_entries set date=greatest(date,a.date,b.date),updated_at=now() where id=ledger;
    update public.transactions set transfer_id=link,category_id=clearing,journal_entry_id=ledger where id in (outgoing,incoming);
  end if;
end;
$$;
revoke all on function public.transfer_match_core(uuid,uuid,uuid,timestamptz,timestamptz,uuid)
  from public, anon, authenticated, service_role;

create or replace function public.set_transfer_match(target_org uuid, outgoing uuid, incoming uuid,
  outgoing_version timestamptz, incoming_version timestamptz, undo_id uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.memberships where org_id = target_org and user_id = auth.uid()
  ) then raise exception 'This organisation is unavailable.'; end if;
  perform public.transfer_match_core(target_org,outgoing,incoming,outgoing_version,incoming_version,undo_id);
end;
$$;
revoke execute on function public.set_transfer_match(uuid,uuid,uuid,timestamptz,timestamptz,uuid) from public,anon;
grant execute on function public.set_transfer_match(uuid,uuid,uuid,timestamptz,timestamptz,uuid) to authenticated;

-- The queue runs this before ordinary allocation. Only consider new feed
-- entries or untouched Codex allocations when the other side arrives later.
create or replace function public.match_codex_transfers(target_org uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  cfg jsonb;
  pair record;
  matched integer := 0;
begin
  select settings->'codexAllocation' into cfg from public.organisations where id=target_org;
  if cfg->>'enabled' is distinct from 'true' or cfg->>'matchTransfers' is distinct from 'true'
    or coalesce(cfg->>'autoApply','true') <> 'true' then return 0; end if;
  perform pg_advisory_xact_lock(hashtextextended('codex-batch:' || target_org::text, 0));
  for pair in
    with eligible as (
      select t.id,t.account_id,t.date,t.amount,t.updated_at,t.category_id,lower(t.description) as description,
        bank.currency,bank.type
      from public.transactions t
      join public.bank_accounts bank on bank.id=t.account_id and bank.org_id=t.org_id
      left join public.codex_allocations ca on ca.transaction_id=t.id and ca.org_id=t.org_id
      where t.org_id=target_org and t.transfer_id is null and not t.pending_import
        and t.import_hash like 'redbark:%' and t.date>=coalesce((cfg->>'startOn')::date,current_date)
        and (t.category_id is null or t.category_id=ca.category_id)
        and ca.reviewed_at is null and ca.corrected_at is null
        and not exists (select from public.transaction_audit h where h.transaction_id=t.id
          and h.org_id=target_org and h.note='Unmatched internal transfer')
        and not exists (select from public.codex_allocation_claims k where k.transaction_id=t.id
          and k.org_id=target_org and k.claimed_at>now()-interval '5 minutes')
    ), candidates as (
      select a.id outgoing,b.id incoming,a.updated_at av,b.updated_at bv,
        count(*) over(partition by a.id) as outgoing_choices,
        count(*) over(partition by b.id) as incoming_choices
      from eligible a join eligible b on a.date=b.date and a.amount=-b.amount
        and a.currency=b.currency and a.account_id<>b.account_id
      where a.amount<0 and (a.category_id is null or b.category_id is null) and (
        (a.description ~ '^transfer to [0-9]+-[0-9]+ #[0-9]{6,}$'
          and b.description ~ '^transfer from [0-9]+-[0-9]+ #[0-9]{6,}$'
          and split_part(a.description,'#',2)=split_part(b.description,'#',2))
        or (b.type='credit_card' and b.description ~ '^payment thankyou [0-9]{6,}$'
          and a.description ~ '^payment to .+ #[0-9]{6,}$'
          -- Require three earlier matches with this payee and these exact banks.
          and 3 <= (
            select count(*) from public.transactions past
            join public.transactions card on card.transfer_id=past.transfer_id and card.org_id=past.org_id
            where past.org_id=target_org and past.account_id=a.account_id and card.account_id=b.account_id
              and past.amount<0 and past.date<a.date and past.date=card.date
              and split_part(lower(past.description),'#',1)=split_part(a.description,'#',1)
              and card.description ~* '^payment thankyou [0-9]{6,}$'
          ))
      )
    )
    select * from candidates where outgoing_choices=1 and incoming_choices=1 limit 48
  loop
    begin
      perform public.transfer_match_core(target_org,pair.outgoing,pair.incoming,pair.av,pair.bv,null);
      matched := matched+1;
    exception when raise_exception then
      -- Stale or ineligible pair. Do not block the rest of the queue.
      continue;
    end;
  end loop;
  return matched;
end;
$$;
revoke all on function public.match_codex_transfers(uuid) from public,anon,authenticated;
grant execute on function public.match_codex_transfers(uuid) to service_role;

do $$
begin
  if to_regprocedure('public.claim_codex_allocation_batch(uuid)') is null then
    alter function public.get_codex_allocation_batch(uuid) rename to claim_codex_allocation_batch;
  end if;
end;
$$;
revoke all on function public.claim_codex_allocation_batch(uuid) from public,anon,authenticated;
grant execute on function public.claim_codex_allocation_batch(uuid) to service_role;

create or replace function public.get_codex_allocation_batch(target_org uuid)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
begin
  perform public.match_codex_transfers(target_org);
  return public.claim_codex_allocation_batch(target_org);
end;
$$;
revoke all on function public.get_codex_allocation_batch(uuid) from public,anon,authenticated;
grant execute on function public.get_codex_allocation_batch(uuid) to service_role;
