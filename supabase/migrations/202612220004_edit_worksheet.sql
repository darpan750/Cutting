begin;

-- Update the original lot in place. All children share its lock and revision.
-- Only explicit removals go through the admin-only delete path.
create function public.edit_cutting_sheet(sheet jsonb, expected integer)
returns text language plpgsql security definer set search_path = '' as $$
declare
  lot_key text := upper(trim(sheet->>'lot'));
  rev integer;
  item jsonb;
  q jsonb;
  amounts jsonb;
  size_key integer;
  label_value text;
  size_map jsonb := '{}';
  size_order integer[] := '{}';
  settings_revision integer;
  next_position integer;
  shade uuid;
  batch uuid;
  row_key uuid;
  roll_map jsonb := '{}';
  target text;
  operation text;
begin
  if expected is null or lot_key is null or jsonb_typeof(sheet->'details') is distinct from 'object'
      or pg_column_size(sheet)>3000000 then raise exception 'Invalid lot edit'; end if;
  rev := public.save_lot_details(lot_key,expected,(sheet->'details') - 'status' - 'archived');
  for item in select value from jsonb_array_elements(sheet->'fabrics') loop
    if coalesce(item->>'name','') not in ('LYCRA','NON LYCRA','LINEN') then raise exception 'Choose a fabric'; end if;
    rev := public.change_lot(lot_key,rev,'colour','update',item);
  end loop;
  if jsonb_array_length(sheet->'sizes') not between 1 and 250 then raise exception 'Check the size list'; end if;
  for label_value in select value from jsonb_array_elements_text(sheet->'sizes') loop
    if nullif(trim(label_value),'') is null or length(label_value)>24 or size_map ? lower(label_value) then
      raise exception 'Invalid or duplicate size';
    end if;
    select id into size_key from public.sizes where lower(label)=lower(label_value);
    if not found then
      select s.revision into settings_revision from public.book_settings s where id for update;
      select least(coalesce(max(position),0)+10,9999) into next_position from public.sizes;
      perform public.change_settings(settings_revision,'size',jsonb_build_object('label',label_value,'position',next_position));
      select id into strict size_key from public.sizes where label=trim(label_value);
    end if;
    size_order := array_append(size_order,size_key);
    size_map := size_map || jsonb_build_object(lower(label_value),size_key);
  end loop;
  update public.lots set sheet_size_ids=size_order,lay_multiplier=(sheet->>'multiplier')::integer where lot_no=lot_key;
  for item in select value from jsonb_array_elements(sheet->'rolls') loop
    row_key := (item->>'key')::uuid;
    if row_key is null or roll_map ? row_key::text then raise exception 'Invalid roll reference'; end if;
    shade := (item->>'colour_id')::uuid;
    if shade is null then
      select id into strict shade from public.fabric_colours where lot_no=lot_key;
    end if;
    if item ? 'id' then
      batch := (item->>'id')::uuid;
      if not exists(select 1 from public.fabric_batches where lot_no=lot_key and id=batch) then
        raise exception 'This roll is unavailable';
      end if;
    else
      insert into public.fabric_batches(lot_no,colour_id,batch_no,metres)
        values(lot_key,shade,trim(item->>'batch_no'),(item->>'metres')::numeric) returning id into batch;
    end if;
    rev := public.edit_roll(lot_key,rev,item || jsonb_build_object('id',batch,'colour_id',shade));
    roll_map := roll_map || jsonb_build_object(row_key::text,batch);
  end loop;
  for item in select value from jsonb_array_elements(sheet->'cuts') loop
    batch := (roll_map->>(item->>'roll'))::uuid;
    if batch is null then raise exception 'Choose a roll on every cutting entry'; end if;
    amounts := '[]';
    for q in select value from jsonb_array_elements(item->'quantities') loop
      size_key := (size_map->>lower(q->>'size'))::integer;
      if size_key is null then raise exception 'Unknown size'; end if;
      amounts := amounts || jsonb_build_object('size_id',size_key,'ratio',q->'ratio',
        'pieces',q->'pieces','balance_pieces',q->'balance_pieces');
    end loop;
    operation := case when item ? 'id' then 'update' else 'create' end;
    rev := public.change_lot(lot_key,rev,'cut',operation,item || jsonb_build_object('quantities',amounts,'batch_id',batch));
  end loop;
  for item in select value from jsonb_array_elements(sheet->'jobwork') loop
    operation := case when item ? 'id' then 'update' else 'create' end;
    rev := public.change_lot(lot_key,rev,'jobwork',operation,item);
  end loop;
  foreach target in array array['cut','batch','jobwork'] loop
    for item in select value from jsonb_array_elements(sheet->'removed'->target) loop
      rev := public.change_lot(lot_key,rev,target,'delete',jsonb_build_object('id',item));
    end loop;
  end loop;
  if exists(select 1 from public.fabric_batches where lot_no=lot_key group by lower(trim(batch_no)) having count(*)>1) then
    raise exception 'Each bale number must be unique within the lot';
  end if;
  return lot_key;
end $$;

revoke execute on function public.edit_cutting_sheet(jsonb,integer) from public,anon;
grant execute on function public.edit_cutting_sheet(jsonb,integer) to authenticated;
notify pgrst,'reload schema';
commit;
