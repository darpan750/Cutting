begin;
alter table public.lots drop constraint lots_belt_type_check,
 add constraint lots_belt_type_check check(length(belt_type)<=250);
do $$
declare
 a text:=pg_get_functiondef('cutting_private.write_design(text,jsonb)'::regprocedure);
 b text:=pg_get_functiondef('public.save_fabric_sheet(jsonb,integer)'::regprocedure);
 c text:=pg_get_functiondef('public.save_cutting_design(jsonb)'::regprocedure);
begin
 a:=replace(a,$x$fabric not in ('LYCRA','NON LYCRA','LINEN')$x$,$x$trim(fabric)=''$x$);
 b:=replace(b,$x$coalesce(item->>'name','') not in ('LYCRA','NON LYCRA','LINEN')$x$,$x$trim(coalesce(item->>'name',''))=''$x$);
 c:=replace(c,$x$coalesce(sheet->>'colour','') not in ('LYCRA','NON LYCRA','LINEN')$x$,$x$trim(coalesce(sheet->>'colour',''))=''$x$);
 c:=replace(c,$x$coalesce(sheet->>'fit','') not in ('','STRAIGHT FIT','COMFORT FIT','WIDE LEG','SUPER WIDE LEG','BOOT CUT','BARREL FIT')$x$,$x$length(sheet->>'fit')>250$x$);
 if a||b||c like '%LYCRA%' or c like '%STRAIGHT FIT%' then raise exception 'Unexpected worksheet version'; end if;
 execute a; execute b; execute c;
end $$;
create table public.worksheet_choices(
 field text not null, label text not null check(length(label) between 1 and 250),
 primary key(field,label)
);
alter table public.worksheet_choices enable row level security;
revoke all on public.worksheet_choices from anon,authenticated,public;
grant select on public.worksheet_choices to authenticated;
create policy read_choices on public.worksheet_choices for select to authenticated using(public.my_role() in ('admin','staff'));
create function cutting_private.remember_choices() returns trigger language plpgsql set search_path='' as $$
declare k text; v text;
begin
 foreach k in array tg_argv loop
  if tg_op='UPDATE' and (to_jsonb(new)->>k) is not distinct from (to_jsonb(old)->>k) then continue; end if;
  v:=upper(trim(regexp_replace(to_jsonb(new)->>k,'[[:space:]]+',' ','g')));
  if length(v)>0 then
   insert into public.worksheet_choices values(k,v) on conflict do nothing;
  end if;
 end loop;
 return new;
end $$;
create trigger remember_lot after insert or update of fit,belt_type,cutting_master,jobber on public.lots
 for each row execute function cutting_private.remember_choices('fit','belt_type','cutting_master','jobber');
create trigger remember_fabric after insert or update of name on public.fabric_colours
 for each row execute function cutting_private.remember_choices('name');
create or replace function public.register_settings() returns jsonb
language sql stable security invoker set search_path='' as $$
 select to_jsonb(settings)||jsonb_build_object('sizes',coalesce((
 select jsonb_agg(to_jsonb(size) order by position,id) from public.sizes size
 ),'[]'),'suggestions',coalesce((select jsonb_object_agg(field,labels) from (
 select field,jsonb_agg(label order by label) labels from public.worksheet_choices group by field
 ) x),'{}')) from public.book_settings settings where id
$$;
commit;
