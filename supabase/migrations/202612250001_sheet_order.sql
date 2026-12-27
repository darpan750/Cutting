begin;

-- Keep worksheet positions apart from production data and its audit history.
create table public.sheet_order (
  lot_no text not null references public.lots(lot_no) on delete cascade,
  entry_id uuid not null,
  position bigint not null,
  primary key(lot_no,entry_id)
);
alter table public.sheet_order enable row level security;
revoke all on public.sheet_order from public,anon,authenticated;
grant select on public.sheet_order to authenticated;
create policy visible_sheet_order on public.sheet_order for select to authenticated
  using (exists(select 1 from public.lots l where l.lot_no=sheet_order.lot_no));

-- Original INSERT sequence is stable even when multiple rows share one timestamp.
insert into public.sheet_order
select r.lot_no,r.id,row_number() over(partition by r.lot_no order by h.id,r.id)
from (select lot_no,id from public.fabric_batches union all select lot_no,id from public.cuts) r
left join public.audit_history h on h.lot_no=r.lot_no and h.entity in ('fabric_batches','cuts')
  and h.action='INSERT' and h.after_data->>'id'=r.id::text;

create function cutting_private.append_position() returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.sheet_order select new.lot_no,new.id,coalesce(max(position),0)+1
    from public.sheet_order where lot_no=new.lot_no;
  return new;
end $$;
create trigger append_batch_position after insert on public.fabric_batches
  for each row execute function cutting_private.append_position();
create trigger append_cut_position after insert on public.cuts
  for each row execute function cutting_private.append_position();

-- Keep the existing authenticated writers and report calculations intact.
do $migration$
declare
  writer text := pg_get_functiondef('public.save_fabric_sheet(jsonb,integer)'::regprocedure);
  reader text := pg_get_functiondef('public.lot_record(text)'::regprocedure);
  report text := pg_get_functiondef('public.fabric_report(text,date,date,text,text)'::regprocedure);
begin
  writer := replace(writer,'  rev integer;', '  rev integer; sheet_pos bigint := 0;');
  writer := replace(writer,'roll_map := roll_map ||', 'if not appending then
      sheet_pos := sheet_pos+1;
      update public.sheet_order set position=sheet_pos where lot_no=lot_key and entry_id=batch;
    end if;
    roll_map := roll_map ||');
  writer := replace(writer,'update public.cuts set mix=split', 'if not appending then
      sheet_pos := sheet_pos+1;
      update public.sheet_order set position=sheet_pos where lot_no=lot_key and entry_id=row_key;
    end if;
    update public.cuts set mix=split');
  reader := replace(reader,'item.received_on,item.batch_no,item.id','(select o.position from public.sheet_order o where o.lot_no=item.lot_no and o.entry_id=item.id),item.id');
  reader := replace(reader,'item.cut_on,item.reference,item.id','(select o.position from public.sheet_order o where o.lot_no=item.lot_no and o.entry_id=item.id),item.id');
  report := replace(report,'order by m.cut_on,m.reference,m.id','order by (select o.position from public.sheet_order o where o.lot_no=m.lot_no and o.entry_id=m.id),m.id');
  report := replace(report,'b.other_metres)) from public.fabric_batches b','b.other_metres) order by (select o.position from public.sheet_order o where o.lot_no=b.lot_no and o.entry_id=b.id),b.id) from public.fabric_batches b');
  if strpos(writer,'sheet_pos bigint')=0 or strpos(writer,'entry_id=batch')=0 or strpos(writer,'entry_id=row_key')=0
     or array_length(string_to_array(reader,'public.sheet_order'),1)<>3
     or array_length(string_to_array(report,'public.sheet_order'),1)<>3 then
    raise exception 'Unexpected worksheet function version';
  end if;
  execute writer;
  execute reader;
  execute report;
end $migration$;
notify pgrst,'reload schema';
commit;
