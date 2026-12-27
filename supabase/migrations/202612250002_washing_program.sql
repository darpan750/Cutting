begin;
alter table public.lots add column washing_program text not null default ''
  check (length(washing_program)<=4000);

create or replace function public.save_lot_details(lot text, expected integer, payload jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  revision integer;
begin
  revision := public.change_lot(lot,expected,'lot',
    case when expected is null then 'create' else 'update' end,
    payload - 'design_photo' - 'design_photo_2' - 'repeat_lot_no' - 'washing_program');
  perform cutting_private.write_design(upper(trim(lot)),payload);
  if payload ? 'washing_program' then
    update public.lots set washing_program=coalesce(payload->>'washing_program','')
      where lot_no=upper(trim(lot)) and washing_program is distinct from coalesce(payload->>'washing_program','');
  end if;
  return revision;
end $$;
notify pgrst,'reload schema';
commit;
