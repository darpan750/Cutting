begin;
alter table public.fabric_batches add column sort_no text check (length(sort_no)<=250);

create or replace function public.edit_roll(lot text, expected integer, payload jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  revision integer;
begin
  revision := public.change_lot(lot,expected,'batch','update',payload - 'sort_no');
  update public.fabric_batches set p_count = (payload->>'p_count')::integer,
    sample_metres = (payload->>'sample_metres')::numeric, other_metres = (payload->>'other_metres')::numeric,
    sort_no = case when payload ? 'sort_no' then nullif(trim(payload->>'sort_no'),'') else sort_no end
    where lot_no = upper(trim(lot)) and id = (payload->>'id')::uuid;
  return revision;
end $$;
notify pgrst,'reload schema';
commit;
