begin;

-- New lots must start above all discarded revision numbers. This single counter
-- stores no lot identifiers. A stale editor can never write to a reused number.
alter table public.archive_signal add column next_revision integer not null default 1;

-- Identical to the original writer except for the initial revision on creation.
-- A shared lock keeps concurrent creates compatible and serializes them with purges.
create or replace function public.change_lot(lot text, expected integer, entity text, operation text, payload jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  permission public.book_role := public.my_role();
  current_lot public.lots;
  lot_input public.lots;
  batch_input public.fabric_batches;
  cut_input public.cuts;
  job_input public.jobwork;
  quantity public.cut_quantities;
  item_id uuid;
  affected_rows integer;
  item jsonb;
  size_keys integer[] := '{}';
  previous_extra jsonb;
begin
  if permission is null or permission = 'viewer' or
     (operation in ('delete','restore') and permission <> 'admin') then
    raise exception 'Your role cannot perform this action' using errcode = '42501';
  end if;
  if operation is null or operation not in ('create','update','delete','restore') or
     entity is null or entity not in ('lot','colour','batch','cut','jobwork') or
     (operation = 'restore' and entity <> 'lot') or jsonb_typeof(payload) is distinct from 'object' then
    raise exception 'Invalid change';
  end if;
  if pg_column_size(payload) > 200000 then raise exception 'Record is too large'; end if;
  lot := upper(trim(lot));

  if entity = 'lot' and operation = 'create' then
    lot_input := jsonb_populate_record(null::public.lots,payload);
    select next_revision into strict expected from public.archive_signal where id for share;
    insert into public.lots(lot_no,revision,cutting_date,order_no,style_no,fit,item,party,sort_no,register_no,cutting_master,
      remarks,extra,created_by,updated_by)
    values(lot,expected,lot_input.cutting_date,lot_input.order_no,lot_input.style_no,lot_input.fit,lot_input.item,lot_input.party,
      lot_input.sort_no,lot_input.register_no,lot_input.cutting_master,lot_input.remarks,
      cutting_private.valid_extra('lot',lot_input.extra,'{}'),auth.uid(),auth.uid());
    return expected;
  end if;

  select * into current_lot from public.lots where lot_no = lot for update;
  if not found or (current_lot.archived and (entity <> 'lot' or operation <> 'restore')) then
    raise exception 'This lot is unavailable' using errcode = 'P0002';
  end if;
  if expected is distinct from current_lot.revision then
    raise exception 'This lot changed on another device. Reload the lot before saving.' using errcode = '40001';
  end if;
  if entity <> 'lot' and operation <> 'create' then item_id := (payload->>'id')::uuid; end if;

  case entity
  when 'lot' then
    if operation in ('delete','restore') then
      update public.lots set archived = (operation = 'delete') where lot_no = lot;
      update public.archive_signal set changed_at = clock_timestamp() where id;
    else
      lot_input := jsonb_populate_record(current_lot,payload);
      if lot_input.status = 'complete' and not exists (
        select 1 from public.cut_quantities where lot_no = lot and pieces + balance_pieces > 0
      ) then raise exception 'Add cutting quantities before completing this lot'; end if;
      update public.lots set cutting_date = lot_input.cutting_date, order_no = lot_input.order_no,
        style_no = lot_input.style_no, fit = lot_input.fit, item = lot_input.item, party = lot_input.party,
        sort_no = lot_input.sort_no, register_no = lot_input.register_no, cutting_master = lot_input.cutting_master,
        remarks = lot_input.remarks, status = lot_input.status,
        extra = cutting_private.valid_extra('lot',lot_input.extra,current_lot.extra) where lot_no = lot;
    end if;
  when 'colour' then
    if operation = 'delete' then
      delete from public.fabric_colours where lot_no = lot and id = item_id;
    elsif operation = 'create' then
      insert into public.fabric_colours(lot_no,name) values(lot,trim(payload->>'name'));
    else
      update public.fabric_colours set name = trim(payload->>'name') where lot_no = lot and id = item_id;
    end if;
  when 'batch' then
    if operation = 'delete' then
      delete from public.fabric_batches where lot_no = lot and id = item_id;
    else
      if operation = 'update' then
        select * into batch_input from public.fabric_batches where lot_no = lot and id = item_id;
        if not found then raise exception 'Batch not found'; end if;
      end if;
      previous_extra := coalesce(batch_input.extra,'{}');
      batch_input := jsonb_populate_record(batch_input,payload);
      batch_input.extra := cutting_private.valid_extra('batch',batch_input.extra,previous_extra);
      if operation = 'create' then
        insert into public.fabric_batches(lot_no,colour_id,batch_no,barcode,supplier,bill_no,fabric,received_on,
          width_inches,shrink_length,shrink_width,roll_count,metres,remarks,extra)
        values(lot,batch_input.colour_id,trim(batch_input.batch_no),batch_input.barcode,batch_input.supplier,
          batch_input.bill_no,batch_input.fabric,batch_input.received_on,batch_input.width_inches,
          batch_input.shrink_length,batch_input.shrink_width,batch_input.roll_count,batch_input.metres,batch_input.remarks,batch_input.extra);
      else
        update public.fabric_batches set colour_id = batch_input.colour_id, batch_no = trim(batch_input.batch_no),
          barcode = batch_input.barcode, supplier = batch_input.supplier, bill_no = batch_input.bill_no,
          fabric = batch_input.fabric, received_on = batch_input.received_on, width_inches = batch_input.width_inches,
          shrink_length = batch_input.shrink_length, shrink_width = batch_input.shrink_width, roll_count = batch_input.roll_count,
          metres = batch_input.metres, remarks = batch_input.remarks, extra = batch_input.extra where lot_no = lot and id = item_id;
      end if;
    end if;
  when 'cut' then
    if operation = 'delete' then
      delete from public.cuts where lot_no = lot and id = item_id;
    else
      if operation = 'update' then
        select * into cut_input from public.cuts where lot_no = lot and id = item_id;
        if not found then raise exception 'Cut not found'; end if;
      end if;
      previous_extra := coalesce(cut_input.extra,'{}');
      cut_input := jsonb_populate_record(cut_input,payload);
      cut_input.extra := cutting_private.valid_extra('cut',cut_input.extra,previous_extra);
      if operation = 'create' then
        insert into public.cuts(lot_no,batch_id,cut_on,reference,method,layers,marker_metres,roll_metres,main_used,balance_used,waste_metres,remarks,extra)
        values(lot,cut_input.batch_id,cut_input.cut_on,cut_input.reference,cut_input.method,cut_input.layers,
          cut_input.marker_metres,cut_input.roll_metres,cut_input.main_used,cut_input.balance_used,cut_input.waste_metres,cut_input.remarks,cut_input.extra)
        returning id into item_id;
      else
        update public.cuts set batch_id = cut_input.batch_id, cut_on = cut_input.cut_on, reference = cut_input.reference,
          method = cut_input.method, layers = cut_input.layers, marker_metres = cut_input.marker_metres,
          roll_metres = cut_input.roll_metres, main_used = cut_input.main_used, balance_used = cut_input.balance_used,
          waste_metres = cut_input.waste_metres, remarks = cut_input.remarks, extra = cut_input.extra where lot_no = lot and id = item_id;
      end if;
      if jsonb_typeof(payload->'quantities') is distinct from 'array' or jsonb_array_length(payload->'quantities') > 250 then
        raise exception 'Provide up to 250 size rows';
      end if;
      for item in select value from jsonb_array_elements(payload->'quantities') loop
        quantity := jsonb_populate_record(null::public.cut_quantities,item);
        if quantity.size_id is null or quantity.size_id = any(size_keys) then raise exception 'Duplicate or missing size'; end if;
        if not exists (select 1 from public.sizes where id = quantity.size_id and active) and not exists (
          select 1 from public.cut_quantities where cut_id = item_id and size_id = quantity.size_id
        ) then raise exception 'A selected size is unavailable. Reload settings.'; end if;
        size_keys := array_append(size_keys,quantity.size_id);
        if cut_input.method = 'ratio' then quantity.pieces := quantity.ratio * cut_input.layers; end if;
        insert into public.cut_quantities(lot_no,cut_id,size_id,ratio,pieces,balance_pieces)
        values(lot,item_id,quantity.size_id,quantity.ratio,quantity.pieces,quantity.balance_pieces)
        on conflict (cut_id,size_id) do update set ratio = excluded.ratio, pieces = excluded.pieces, balance_pieces = excluded.balance_pieces
        where (cut_quantities.ratio,cut_quantities.pieces,cut_quantities.balance_pieces)
          is distinct from (excluded.ratio,excluded.pieces,excluded.balance_pieces);
      end loop;
      delete from public.cut_quantities where cut_id = item_id and not (size_id = any(size_keys));
    end if;
  when 'jobwork' then
    if operation = 'delete' then
      delete from public.jobwork where lot_no = lot and id = item_id;
    else
      if operation = 'update' then
        select * into job_input from public.jobwork where lot_no = lot and id = item_id;
        if not found then raise exception 'Jobwork row not found'; end if;
      end if;
      previous_extra := coalesce(job_input.extra,'{}');
      job_input := jsonb_populate_record(job_input,payload);
      job_input.extra := cutting_private.valid_extra('jobwork',job_input.extra,previous_extra);
      if operation = 'create' then
        insert into public.jobwork(lot_no,issued_on,work_type,worker,bundle,issued,received_on,received,damaged,rate,signed_by,remarks,extra)
        values(lot,job_input.issued_on,job_input.work_type,job_input.worker,job_input.bundle,job_input.issued,
          job_input.received_on,job_input.received,job_input.damaged,job_input.rate,job_input.signed_by,job_input.remarks,job_input.extra);
      else
        update public.jobwork set issued_on = job_input.issued_on, work_type = job_input.work_type, worker = job_input.worker,
          bundle = job_input.bundle, issued = job_input.issued, received_on = job_input.received_on, received = job_input.received,
          damaged = job_input.damaged, rate = job_input.rate, signed_by = job_input.signed_by, remarks = job_input.remarks,
          extra = job_input.extra where lot_no = lot and id = item_id;
      end if;
    end if;
  end case;

  get diagnostics affected_rows = row_count;
  if entity <> 'lot' and operation = 'delete' and affected_rows <> 1 then raise exception 'The record no longer exists'; end if;
  if entity = 'colour' and operation = 'update' and affected_rows <> 1 then raise exception 'Colour not found'; end if;
  update public.lots set revision = revision + 1, updated_by = auth.uid(), updated_at = clock_timestamp(),
    status = case when entity = 'cut' and status = 'complete' and not exists (
      select 1 from public.cut_quantities where lot_no = lot and pieces + balance_pieces > 0
    ) then 'open' else status end where lot_no = lot returning revision into expected;
  return expected;
end $$;

create or replace function cutting_private.audit_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  previous jsonb;
  current_row jsonb;
  actor text;
begin
  if tg_op <> 'INSERT' then previous := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then current_row := to_jsonb(new); end if;
  if previous is not distinct from current_row then return null; end if;
  if tg_table_name = 'lots' and tg_op = 'UPDATE' and
    (previous - array['revision','updated_at','updated_by']) = (current_row - array['revision','updated_at','updated_by']) then
    return null;
  end if;
  select display_name into actor from public.members where user_id = auth.uid();
  if tg_table_name = 'lots' and tg_op = 'DELETE' then
    -- No foreign key or deleted data may follow a number into its next use.
    insert into public.audit_history(actor_id,actor_name,entity,action)
      values (auth.uid(),coalesce(actor,'Database operator'),'lots','DELETE');
    return null;
  end if;
  insert into public.audit_history(lot_no, actor_id, actor_name, entity, action, before_data, after_data)
  values (coalesce(current_row,previous)->>'lot_no', auth.uid(), coalesce(actor, 'Database operator'),
          tg_table_name, tg_op, previous, current_row);
  return null;
end $$;

create function public.purge_archived_lot(lot text, expected integer, confirmation text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  target public.lots;
begin
  if public.my_role() is distinct from 'admin' then
    raise exception 'Only an admin can permanently delete archived lots.' using errcode = '42501';
  end if;
  if lot is null or confirmation is distinct from lot then
    raise exception 'Type the exact lot number to confirm deletion.' using errcode = '22023';
  end if;
  select * into target from public.lots where lot_no = lot for update;
  if not found or not target.archived then
    raise exception 'Only an archived lot can be permanently deleted.' using errcode = 'P0002';
  end if;
  if expected is distinct from target.revision then
    raise exception 'This lot changed. Reopen the archive and review it again.' using errcode = '40001';
  end if;

  update public.archive_signal set changed_at = clock_timestamp(),
    next_revision = greatest(next_revision,target.revision + 1) where id;
  if not found then raise exception 'Missing archive settings'; end if;

  delete from public.lot_photos where lot_no = lot;
  delete from public.jobwork where lot_no = lot;
  -- Quantities cascade from their parent cuts.
  delete from public.cuts where lot_no = lot;
  delete from public.fabric_batches where lot_no = lot;
  delete from public.fabric_colours where lot_no = lot;
  -- Remove the old snapshots, including the child delete events above.
  delete from public.audit_history where lot_no = lot;
  delete from public.lots where lot_no = lot and archived and revision = expected;
  if not found then raise exception 'Lot changed during deletion' using errcode = '40001'; end if;
  return lot;
end $$;

revoke execute on function public.purge_archived_lot(text,integer,text) from public, anon, authenticated;
grant execute on function public.purge_archived_lot(text,integer,text) to authenticated;

commit;
