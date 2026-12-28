begin;
set local lock_timeout='5s';
do $$
declare r record; n integer:=0;
begin
 for r in select conrelid::regclass as rel,conname,pg_get_constraintdef(oid) as def
 from pg_constraint where contype='f' and confupdtype='a'
 and confrelid in ('public.lots'::regclass,'public.fabric_colours'::regclass,'public.fabric_batches'::regclass,'public.cuts'::regclass)
 and conrelid in ('public.fabric_colours'::regclass,'public.fabric_batches'::regclass,'public.cuts'::regclass,
 'public.cut_quantities'::regclass,'public.jobwork'::regclass,'public.audit_history'::regclass,
 'public.lot_photos'::regclass,'public.sheet_order'::regclass,'cutting_private.job_cards'::regclass)
 and pg_get_constraintdef(oid) like 'FOREIGN KEY (lot_no%'
 loop
  execute format('alter table %s drop constraint %I, add constraint %I %s on update cascade',r.rel,r.conname,r.conname,r.def);
  n:=n+1;
 end loop;
 if n<>9 then raise exception 'Unexpected lot references: %',n; end if;
end $$;
create function public.rename_cutting_lot(original text, expected integer, replacement text)
returns text language plpgsql security definer set search_path='' as $$
declare
 target text:=upper(trim(replacement));
 src public.lots%rowtype;
begin
 if public.my_role() is distinct from 'admin' then raise exception 'Admin access required' using errcode='42501'; end if;
 if target is null or length(target) not between 1 and 60 or target=original or target~'[[:cntrl:]]' then
  raise exception 'Enter a different lot number of up to 60 characters';
 end if;
 select * into src from public.lots where lot_no=original for update;
 if not found or src.archived or src.revision is distinct from expected then
  raise exception 'Lot changed or unavailable. Reopen the lot and try again.' using errcode='40001';
 end if;
 if src.repeat_lot_no=target then raise exception 'A lot cannot repeat itself. Correct the repeat lot first.'; end if;
 if exists(select 1 from public.lots where lot_no=target) then raise exception 'That lot number is already in use. Check the Cutting Book and archive.'; end if;
 update public.lots set lot_no=target,revision=revision+1,updated_at=clock_timestamp(),updated_by=auth.uid() where lot_no=original;
 update public.lots set repeat_lot_no=target,revision=revision+1,updated_at=clock_timestamp(),updated_by=auth.uid() where repeat_lot_no=original;
 update public.archive_signal set changed_at=clock_timestamp() where id;
 return target;
end $$;
revoke execute on function public.rename_cutting_lot(text,integer,text) from public,anon;
grant execute on function public.rename_cutting_lot(text,integer,text) to authenticated;
notify pgrst,'reload schema';
commit;
