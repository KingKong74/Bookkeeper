-- Each bank keeps its statement entry. The two opposite postings cancel in
-- the clearing account, including when the bank dates span a reporting boundary.
alter table public.transactions add column if not exists transfer_id uuid;
create index if not exists transactions_transfer on public.transactions(transfer_id) where transfer_id is not null;

-- Private undo data, written only by the matching function.
create table if not exists public.transfer_originals (
  transaction_id uuid primary key references public.transactions(id),
  transfer_id uuid not null,
  category_id uuid,
  journal_id uuid,
  lines jsonb not null
);
alter table public.transfer_originals enable row level security;
revoke all on public.transfer_originals from public, anon, authenticated;

create or replace function public.check_transfer_link()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.transfer_id is distinct from
    (select transfer_id from public.transfer_originals where transaction_id = new.id) then
    raise exception 'Use Match transfers to change a transfer link.';
  end if;
  if tg_op = 'UPDATE' and old.transfer_id is not null and new.transfer_id is not null
    and (old.amount,old.date,old.account_id,old.category_id,old.org_id,old.pending_import)
      is distinct from (new.amount,new.date,new.account_id,new.category_id,new.org_id,new.pending_import) then
    raise exception 'Unmatch the transfer before editing either side.';
  end if;
  return new;
end;
$$;
create or replace trigger check_transfer_link before insert or update on public.transactions
for each row when (new.transfer_id is not null) execute function public.check_transfer_link();
create or replace trigger check_transfer_unlink before update of transfer_id on public.transactions
for each row when (old.transfer_id is not null and new.transfer_id is null) execute function public.check_transfer_link();

-- Matching is a bank reconciliation action, not a merchant category correction.
create or replace trigger codex_allocation_correction after update of category_id on public.transactions
for each row when (old.category_id is distinct from new.category_id and old.transfer_id is not distinct from new.transfer_id)
execute function public.track_codex_correction();

create or replace function public.set_transfer_match(target_org uuid, outgoing uuid, incoming uuid,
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
  if auth.uid() is null or not exists (
    select 1 from public.memberships where org_id = target_org and user_id = auth.uid()
  ) then raise exception 'This organisation is unavailable.'; end if;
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
    to_jsonb(t),case when undo_id is null then 'Matched internal transfer' else 'Unmatched internal transfer' end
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
revoke execute on function public.set_transfer_match(uuid,uuid,uuid,timestamptz,timestamptz,uuid) from public,anon;
grant execute on function public.set_transfer_match(uuid,uuid,uuid,timestamptz,timestamptz,uuid) to authenticated;
