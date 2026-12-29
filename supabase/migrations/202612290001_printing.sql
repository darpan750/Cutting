begin;
create table cutting_private.printing_cards (
 lot_no text primary key references public.lots(lot_no) on update cascade on delete cascade,
 details jsonb not null,
 paid_state text not null default 'Pending' check (paid_state in ('Pending','Paid'))
);
alter table cutting_private.printing_cards enable row level security;
revoke all on cutting_private.printing_cards from public,anon,authenticated;

create function public.get_printing_card(lot text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if public.my_role() is distinct from 'admin' then
  raise exception 'Admin access required' using errcode='42501';
 end if;
 return (select jsonb_build_object('job_card',details,'job_payment',paid_state)
  from cutting_private.printing_cards where lot_no=upper(trim(lot)));
end $$;

create function public.save_printing_card(lot text,expected integer,card jsonb,payment text)
returns integer language plpgsql security definer set search_path='' as $$
declare target public.lots; item jsonb;
begin
 if public.my_role() is distinct from 'admin' then
  raise exception 'Admin access required' using errcode='42501';
 end if;
 select * into target from public.lots where lot_no=upper(trim(lot)) for update;
 if not found or target.archived then raise exception 'Lot unavailable'; end if;
 if expected is distinct from target.revision then raise exception 'Lot changed. Reload before saving.'; end if;
 if payment not in ('Pending','Paid') or (card is null and payment is null) then raise exception 'Invalid payment status'; end if;
 if card is null then
  update cutting_private.printing_cards set paid_state=payment where lot_no=target.lot_no;
  if not found then raise exception 'Create a printing card first'; end if;
 else
  if jsonb_typeof(card)<>'object' or octet_length(card::text)>100000
   or nullif(trim(card->>'worker'),'') is null
   or coalesce(card->>'issued_on','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   or coalesce(card->>'inward_on','') !~ '^([0-9]{4}-[0-9]{2}-[0-9]{2})?$'
   or (card->>'issued_on')::date > nullif(card->>'inward_on','')::date
   or coalesce(card->>'inward_pieces','') !~ '^[0-9]{0,9}$'
   or coalesce(card->>'samples','') !~ '^[0-9]{0,9}$'
   or jsonb_typeof(card->'prints') is distinct from 'array'
   or jsonb_array_length(card->'prints') not between 1 and 100
   or exists(select from jsonb_each(card-'prints') f where
    f.key not in ('worker','issued_on','inward_on','inward_pieces','samples','narration')
    or jsonb_typeof(f.value)<>'string' or length(f.value #>> '{}')>case when f.key='narration' then 3000 else 250 end)
  then raise exception 'Check printing card details'; end if;
  for item in select value from jsonb_array_elements(card->'prints') loop
   if jsonb_typeof(item)<>'object' or nullif(trim(item->>'placement'),'') is null
    or nullif(trim(item->>'type'),'') is null
    or coalesce(item->>'rate','') !~ '^[0-9]{1,6}([.][0-9]{1,2})?$'
    or exists(select from jsonb_each(item) f where f.key not in ('placement','type','recipe','rate')
      or jsonb_typeof(f.value)<>'string' or length(f.value #>> '{}')>250)
   then raise exception 'Check placement, print type, recipe and rate'; end if;
  end loop;
  insert into cutting_private.printing_cards as p(lot_no,details,paid_state)
   values(target.lot_no,card,coalesce(payment,'Pending'))
   on conflict(lot_no) do update set details=excluded.details,paid_state=coalesce(payment,p.paid_state);
 end if;
 update public.lots set revision=revision+1,updated_at=clock_timestamp(),updated_by=auth.uid()
 where lot_no=target.lot_no returning revision into expected;
 return expected;
end $$;
revoke all on function public.get_printing_card(text),public.save_printing_card(text,integer,jsonb,text) from public,anon;
grant execute on function public.get_printing_card(text),public.save_printing_card(text,integer,jsonb,text) to authenticated;
notify pgrst,'reload schema';
commit;
