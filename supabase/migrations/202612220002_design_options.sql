begin;

-- Keep existing fabric relationships and photo access policies.
alter table public.lots
  add column belt_type text not null default '' check (belt_type in ('','ROUND ELASTIC','3/4 ELASTIC','FIX BELT')),
  add column design_photo_2_id uuid;

-- Either photo may be removed independently. Both stay outside lot and audit JSON.
alter table public.lot_photos
  alter column jpeg drop not null,
  add column jpeg_2 bytea check (octet_length(jpeg_2) between 4 and 262144
    and substring(jpeg_2 from 1 for 3) = decode('ffd8ff','hex')
    and substring(jpeg_2 from octet_length(jpeg_2)-1) = decode('ffd9','hex')),
  add constraint at_least_one_photo check (jpeg is not null or jpeg_2 is not null);

create or replace function public.design_photo(lot text, photo_id uuid) returns text
language sql stable security invoker set search_path = '' as $$
  select replace(encode(case when l.design_photo_id = photo_id then p.jpeg else p.jpeg_2 end,'base64'),chr(10),'')
  from public.lot_photos p join public.lots l using (lot_no)
  where p.lot_no = lot and (l.design_photo_id = photo_id or l.design_photo_2_id = photo_id)
$$;

-- Both callers have checked role, lot state and revision, and locked the row.
create or replace function cutting_private.write_design(lot_key text, data jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  ref text := upper(trim(coalesce(data->>'repeat_lot_no','')));
  fabric text := data->>'fabric_name';
  images bytea[];
  photo_key text;
  encoded text;
  slot integer;
begin
  if ref = lot_key or length(ref) > 60 then
    raise exception 'Enter a different repeat lot number of up to 60 characters';
  end if;
  if data ? 'fabric_name' then
    if fabric is null or fabric not in ('LYCRA','NON LYCRA','LINEN') then
      raise exception 'Choose a fabric from the list';
    end if;
    if (select count(*) from public.fabric_colours where lot_no = lot_key) > 1 then
      raise exception 'Use Fabrics to edit a lot with multiple fabrics';
    end if;
    update public.fabric_colours set name = fabric where lot_no = lot_key;
    if not found then
      insert into public.fabric_colours(lot_no,name) values(lot_key,fabric);
    end if;
  end if;
  if data ? 'design_photo' or data ? 'design_photo_2' then
    select array[jpeg,jpeg_2] into images from public.lot_photos where lot_no = lot_key;
    images := coalesce(images,array[null,null]::bytea[]);
    for slot in 1..2 loop
      photo_key := case when slot = 1 then 'design_photo' else 'design_photo_2' end;
      if data ? photo_key then
        encoded := data->>photo_key;
        if length(encoded) > 349528 or left(encoded,4) <> '/9j/' then
          raise exception 'Choose a JPEG design photo up to 256 KB';
        end if;
        images[slot] := decode(encoded,'base64');
      end if;
    end loop;
    if images[1] is null and images[2] is null then
      delete from public.lot_photos where lot_no = lot_key;
    else
      insert into public.lot_photos(lot_no,jpeg,jpeg_2) values(lot_key,images[1],images[2])
        on conflict (lot_no) do update set jpeg = excluded.jpeg, jpeg_2 = excluded.jpeg_2;
    end if;
  end if;
  update public.lots set
    belt_type = coalesce(data->>'belt_type',belt_type),
    repeat_lot_no = case when data ? 'repeat_lot_no' then ref else repeat_lot_no end,
    design_photo_id = case when not (data ? 'design_photo') then design_photo_id
      when images[1] is not null then gen_random_uuid() end,
    design_photo_2_id = case when not (data ? 'design_photo_2') then design_photo_2_id
      when images[2] is not null then gen_random_uuid() end
  where lot_no = lot_key and (data ? 'design_photo' or data ? 'design_photo_2'
    or data ? 'belt_type' or data ? 'repeat_lot_no');
end $$;

create or replace function public.save_cutting_design(sheet jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare
  lot_key text;
begin
  -- Older clients have no belt_type field and may still send a colour.
  if sheet ? 'belt_type' and (coalesce(sheet->>'colour','') not in ('LYCRA','NON LYCRA','LINEN')
      or coalesce(sheet->>'fit','') not in ('','STRAIGHT FIT','COMFORT FIT','WIDE LEG','SUPER WIDE LEG','BOOT CUT','BARREL FIT')) then
    raise exception 'Choose fabric and fit from the lists';
  end if;
  lot_key := public.save_cutting_sheet(sheet - 'design_photo' - 'design_photo_2' - 'repeat_lot_no');
  perform cutting_private.write_design(lot_key,sheet - 'fabric_name');
  return lot_key;
end $$;

create or replace function public.save_lot_details(lot text, expected integer, payload jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  revision integer;
begin
  revision := public.change_lot(lot,expected,'lot',
    case when expected is null then 'create' else 'update' end,
    payload - 'design_photo' - 'design_photo_2' - 'repeat_lot_no');
  perform cutting_private.write_design(upper(trim(lot)),payload);
  return revision;
end $$;

create or replace function public.change_field_layout(expected integer, hidden text[], labels jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  current_revision integer;
  optional_fields constant text[] := array[
    'lot.order_no','lot.style_no','lot.fit','lot.belt_type','lot.item','lot.party','lot.sort_no','lot.register_no','lot.cutting_master','lot.remarks',
    'batch.barcode','batch.supplier','batch.bill_no','batch.fabric','batch.received_on','batch.width_inches','batch.roll_count',
    'batch.shrink_length','batch.shrink_width','batch.remarks',
    'cut.reference','cut.roll_metres','cut.marker_metres','cut.remarks',
    'jobwork.bundle','jobwork.signed_by','jobwork.remarks'
  ];
  required_fields constant text[] := array[
    'lot.lot_no','lot.cutting_date','lot.status','colour.name','batch.colour_id','batch.batch_no','batch.metres',
    'cut.batch_id','cut.method','cut.cut_on','cut.layers','cut.main_used','cut.balance_used','cut.waste_metres',
    'cut.size_quantities','cut.pieces','cut.balance_pieces',
    'jobwork.issued_on','jobwork.work_type','jobwork.worker','jobwork.issued','jobwork.received_on','jobwork.received','jobwork.damaged','jobwork.rate'
  ];
begin
  if public.my_role() is distinct from 'admin' then raise exception 'Admin access required' using errcode = '42501'; end if;
  if hidden is null or cardinality(hidden) > cardinality(optional_fields) or
     exists (select 1 from unnest(hidden) as entry(field) where field is null or not (field = any(optional_fields))) then
    raise exception 'Only optional fields can be hidden' using errcode = '22023';
  end if;
  if jsonb_typeof(labels) is distinct from 'object' or exists (
    select 1 from jsonb_each(labels) as entry(field, label)
    where not (field = any(optional_fields || required_fields)) or jsonb_typeof(label) <> 'string'
      or length(trim(label #>> '{}')) not between 1 and 60
  ) then raise exception 'Field names must contain 1 to 60 characters' using errcode = '22023'; end if;
  select revision into current_revision from public.book_settings where id for update;
  if expected is distinct from current_revision then
    raise exception 'Settings changed on another device. Reload settings.' using errcode = '40001';
  end if;
  update public.book_settings set hidden_fields = array(select distinct field from unnest(hidden) as entry(field) order by field),field_labels = labels,
    revision = revision + 1 where id returning revision into current_revision;
  return current_revision;
end $$;

create or replace function public.lot_search(term text, start_on date, end_on date, style text, colour text,
  state text, page_number integer) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with matching as materialized (
    select record.* from public.lots record
    where record.archived = (coalesce(state,'') = 'archived')
      and (coalesce(state,'') not in ('open','complete') or record.status = state)
      and (start_on is null or record.cutting_date >= start_on) and (end_on is null or record.cutting_date <= end_on)
      and strpos(lower(record.style_no),lower(trim(coalesce(style,'')))) > 0
      and (nullif(trim(colour),'') is null or exists (
        select 1 from public.fabric_colours shade where shade.lot_no = record.lot_no
          and case when upper(trim(colour)) in ('LYCRA','NON LYCRA','LINEN') then lower(shade.name) = lower(trim(colour))
                   else strpos(lower(shade.name),lower(trim(colour))) > 0 end
      ))
      and (nullif(trim(term),'') is null or
        strpos(lower(concat_ws(' ', record.lot_no,record.repeat_lot_no,record.cutting_date,record.order_no,record.style_no,record.fit,record.belt_type)),lower(trim(term))) > 0
        or exists (select 1 from public.fabric_batches batch where batch.lot_no = record.lot_no
          and strpos(lower(concat_ws(' ',batch.batch_no,batch.barcode)),lower(trim(term))) > 0)
        or exists (select 1 from public.fabric_colours shade where shade.lot_no = record.lot_no
          and case when upper(trim(term)) in ('LYCRA','NON LYCRA','LINEN') then lower(shade.name) = lower(trim(term))
                   else strpos(lower(shade.name),lower(trim(term))) > 0 end)
        or exists (select 1 from public.cuts cut where cut.lot_no = record.lot_no
          and strpos(cut.cut_on::text,trim(term)) > 0))
  ), page as (
    select * from matching order by updated_at desc, lot_no limit 25
      offset (greatest(0,least(coalesce(page_number,0),1000000))::bigint * 25)
  )
  select jsonb_build_object('count',(select count(*) from matching),'rows',coalesce((
    select jsonb_agg(to_jsonb(page) || jsonb_build_object('fabrics',(
      select string_agg(f.name,', ' order by f.name) from public.fabric_colours f where f.lot_no=page.lot_no
    ),'pieces',coalesce((select sum(pieces::bigint + balance_pieces)
      from public.cut_quantities quantity where quantity.lot_no = page.lot_no),0)) order by page.updated_at desc,page.lot_no)
    from page
  ),'[]'))
$$;

notify pgrst, 'reload schema';
commit;
