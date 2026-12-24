begin;
create table cutting_private.job_cards (
  lot_no text primary key references public.lots(lot_no) on delete cascade,
  details jsonb not null,
  paid_state text not null default 'Pending' check (paid_state in ('Pending','Paid'))
);
revoke all on cutting_private.job_cards from public, anon, authenticated;
alter table cutting_private.job_cards enable row level security;

create function public.get_job_card(lot text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.my_role() is distinct from 'admin' then
    raise exception 'Admin access required' using errcode='42501';
  end if;
  return (select jsonb_build_object('job_card',details,'job_payment',paid_state)
    from cutting_private.job_cards where lot_no=upper(trim(lot)));
end $$;
revoke all on function public.get_job_card(text) from public,anon;
grant execute on function public.get_job_card(text) to authenticated;

create function public.save_job_card(lot text, expected integer, card jsonb, payment text)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  member_role public.book_role := public.my_role();
  target public.lots;
begin
  if member_role is distinct from 'admin' then
    raise exception 'Admin access required' using errcode='42501';
  end if;
  select * into target from public.lots where lot_no=upper(trim(lot)) for update;
  if not found or target.archived then raise exception 'Lot unavailable' using errcode='P0002'; end if;
  if expected is distinct from target.revision then
    raise exception 'This lot changed. Reload it before saving.' using errcode='40001';
  end if;
  if payment not in ('Pending','Paid') or (payment is null and card is null) then
    raise exception 'Invalid job card change';
  end if;
  if card is not null then
    if jsonb_typeof(card)<>'object' or octet_length(card::text)>100000 or
       nullif(trim(card->>'worker'),'') is null or
       (card->>'issued_on')::date is null or
       coalesce(card->>'rate','') !~ '^([0-9]{1,8}([.][0-9]{1,2})?)?$' then
      raise exception 'Check jobber, date and rate';
    end if;
    if exists (select 1 from jsonb_each(card) f
      where jsonb_typeof(f.value)<>'string' or length(f.value #>> '{}')>case when f.key='narration' then 3000 else 250 end or
      (f.key not in ('worker','issued_on','rate','narration','balance_thread','balance_colour')
       and f.key !~ '^(thread|interlock|bartek|zipper|size_label|inner_kaj|elastic)(_(status|date|removed))?$'
       and f.key !~ '^(no|thread|colour)_[0-9a-f-]{36}$')
      or (f.key ~ '_status$' and card->>f.key not in ('','OK','Not OK'))
      or (f.key ~ '_removed$' and card->>f.key not in ('','yes'))
      or (case when f.key ~ '_date$' and card->>f.key <> '' then (card->>f.key)::date is null else false end)) then
      raise exception 'Invalid job card fields';
    end if;
    insert into cutting_private.job_cards as j(lot_no,details,paid_state)
      values(target.lot_no,card,coalesce(payment,'Pending'))
      on conflict(lot_no) do update set details=excluded.details,paid_state=coalesce(payment,j.paid_state);
  else
    update cutting_private.job_cards set paid_state=payment where lot_no=target.lot_no;
    if not found then raise exception 'Create a job card first'; end if;
  end if;
  update public.lots set
    revision=revision+1, updated_at=clock_timestamp(), updated_by=auth.uid()
    where lot_no=target.lot_no returning revision into expected;
  return expected;
end $$;
revoke all on function public.save_job_card(text,integer,jsonb,text) from public,anon;
grant execute on function public.save_job_card(text,integer,jsonb,text) to authenticated;
notify pgrst,'reload schema';
commit;
