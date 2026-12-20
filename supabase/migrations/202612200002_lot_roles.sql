begin;

-- Child rows, photos and the register queries already use the caller's lot visibility.
alter policy lot_read on public.lots using (
  (select public.my_role()) = 'admin' or
  (not archived and (
    (select public.my_role()) = 'staff' or
    ((select public.my_role()) = 'viewer' and status = 'complete')
  ))
);

-- An audit snapshot can include earlier, still-open versions of a closed lot.
alter policy audit_read on public.audit_history using (
  (select public.my_role()) = 'admin' or
  ((select public.my_role()) = 'staff' and exists (
    select 1 from public.lots where lots.lot_no = audit_history.lot_no and not archived
  ))
);

-- change_lot holds the lot lock and updates its revision for every child write.
-- Rejecting that update rolls back the entire transaction, including its audit rows.
create function cutting_private.guard_lot_status() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status = 'complete' and public.my_role() is distinct from 'admin' then
    raise exception 'This lot is closed. Only an admin can edit or reopen it.' using errcode = '42501';
  end if;
  if new.status is distinct from old.status then
    if public.my_role() is distinct from 'admin' then
      raise exception 'Only an admin can close a lot.' using errcode = '42501';
    end if;
    -- A reopened lot disappears from viewer subscriptions. Refresh without sending its contents.
    update public.archive_signal set changed_at = clock_timestamp() where id;
  end if;
  return new;
end $$;

revoke execute on function cutting_private.guard_lot_status() from public, anon, authenticated;
create trigger guard_lot_status before update on public.lots
  for each row execute function cutting_private.guard_lot_status();

commit;
