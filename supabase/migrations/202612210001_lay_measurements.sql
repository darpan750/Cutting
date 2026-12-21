begin;

-- Record the common lay measurements on each bale in the original save transaction.
-- Existing clients omit the optional fields and continue to save nulls.
create or replace function public.save_cutting_sheet(sheet jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  lot_key text := upper(trim(sheet->>'lot'));
  revision integer;
  settings_revision integer;
  shade uuid;
  batch uuid;
  roll_ids jsonb := '{}';
  size_ids jsonb := '{}';
  column_order integer[] := '{}';
  label_value text;
  size_key integer;
  size_active boolean;
  next_position integer;
  line jsonb;
  q jsonb;
  amounts jsonb;
  bale text;
  pos integer;
begin
  if public.my_role() is null or public.my_role() = 'viewer' then
    raise exception 'Your role cannot create a cutting' using errcode = '42501';
  end if;
  if pg_column_size(sheet) > 2000000 or jsonb_typeof(sheet->'sizes') is distinct from 'array'
     or jsonb_typeof(sheet->'rolls') is distinct from 'array' or jsonb_typeof(sheet->'cuts') is distinct from 'array'
     or jsonb_array_length(sheet->'sizes') not between 1 and 250
     or jsonb_array_length(sheet->'rolls') < 1 or jsonb_array_length(sheet->'cuts') < 1 then
    raise exception 'Provide a cutting sheet with rolls, sizes and pieces';
  end if;
  if (sheet->>'width_inches')::numeric not between 0.01 and 9999
     or (sheet->>'shrink_length')::numeric not between 0 and 100
     or (sheet->>'shrink_width')::numeric not between 0 and 100 then
    raise exception 'Check layer width and shrinkage percentages';
  end if;
  revision := public.change_lot(lot_key,null,'lot','create',jsonb_build_object(
    'cutting_date',sheet->>'cutting_date','sort_no',coalesce(sheet->>'sort_no',''),
    'fit',coalesce(sheet->>'fit',''),'order_no','','style_no','','item','','party','',
    'register_no','','cutting_master','','remarks','','extra','{}'::jsonb));
  insert into public.fabric_colours(lot_no,name) values(lot_key,trim(sheet->>'colour')) returning id into shade;

  for label_value in select value from jsonb_array_elements_text(sheet->'sizes') loop
    if nullif(trim(label_value),'') is null or length(label_value) > 24 or size_ids ? lower(label_value) then
      raise exception 'Duplicate or invalid size';
    end if;
    select id, active into size_key, size_active from public.sizes where lower(label) = lower(label_value);
    if not found then
      -- change_settings requires an admin and checks the catalogue limit.
      select s.revision into settings_revision from public.book_settings s where id for update;
      select least(coalesce(max(position),0)+10,9999) into next_position from public.sizes;
      perform public.change_settings(settings_revision,'size',jsonb_build_object('label',label_value,'position',next_position));
      select id into strict size_key from public.sizes where label = trim(label_value);
    elsif not size_active then
      raise exception 'An inactive size cannot be added to a new lot';
    end if;
    size_ids := size_ids || jsonb_build_object(lower(label_value),size_key);
    column_order := array_append(column_order,size_key);
  end loop;
  update public.lots set sheet_size_ids = column_order, lay_multiplier = (sheet->>'multiplier')::integer
    where lot_no = lot_key;

  for line in select value from jsonb_array_elements(sheet->'rolls') loop
    bale := trim(line->>'bale');
    if roll_ids ? lower(bale) or (line->>'metres')::numeric <= 0 then
      raise exception 'Each bale needs a unique number and positive metres';
    end if;
    insert into public.fabric_batches(lot_no,colour_id,batch_no,metres,p_count,sample_metres,other_metres,
      width_inches,shrink_length,shrink_width)
      values(lot_key,shade,bale,(line->>'metres')::numeric,(line->>'p')::integer,
        (line->>'sample')::numeric,(line->>'other')::numeric,
        (sheet->>'width_inches')::numeric,(sheet->>'shrink_length')::numeric,
        (sheet->>'shrink_width')::numeric) returning id into batch;
    roll_ids := roll_ids || jsonb_build_object(lower(bale),batch);
  end loop;

  pos := 0;
  for line in select value from jsonb_array_elements(sheet->'cuts') loop
    pos := pos + 1;
    batch := (roll_ids->>lower(line->>'bale'))::uuid;
    if batch is null or jsonb_typeof(line->'quantities') is distinct from 'array'
        or jsonb_array_length(line->'quantities') not between 1 and 250 then
      raise exception 'Check the bale and sizes on cutting line %',pos;
    end if;
    amounts := '[]';
    for q in select value from jsonb_array_elements(line->'quantities') loop
      size_key := (size_ids->>lower(q->>'size'))::integer;
      if size_key is null or (q->>'pieces')::integer + (q->>'balance_pieces')::integer <= 0 then
        raise exception 'Choose a valid size and positive quantity on line %',pos;
      end if;
      amounts := amounts || jsonb_build_object('size_id',size_key,'pieces',q->'pieces',
        'balance_pieces',q->'balance_pieces','ratio',0);
    end loop;
    revision := public.change_lot(lot_key,revision,'cut','create',jsonb_build_object(
      'batch_id',batch,'cut_on',sheet->>'cutting_date','reference',line->>'reference','method','actual',
      'layers',line->'layers','marker_metres',line->'marker_metres','main_used',line->'main_used',
      'balance_used',line->'balance_used','waste_metres',0,'remarks',line->>'remarks','quantities',amounts));
  end loop;
  return lot_key;
end $$;

-- A cut added to an existing lot can correct the selected bale's measurements.
-- change_lot authorizes and locks the lot before the bale update. Both commit together.
create function public.add_measured_cut(lot text, expected integer, payload jsonb, dimensions jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  next_revision integer;
begin
  next_revision := public.change_lot(lot,expected,'cut','create',payload);
  if jsonb_typeof(dimensions) is distinct from 'object'
     or (dimensions->>'width_inches')::numeric not between 0.01 and 9999
     or (dimensions->>'shrink_length')::numeric not between 0 and 100
     or (dimensions->>'shrink_width')::numeric not between 0 and 100 then
    raise exception 'Check layer width and shrinkage percentages';
  end if;
  update public.fabric_batches b set
    width_inches = case when dimensions ? 'width_inches' then (dimensions->>'width_inches')::numeric else b.width_inches end,
    shrink_length = case when dimensions ? 'shrink_length' then (dimensions->>'shrink_length')::numeric else b.shrink_length end,
    shrink_width = case when dimensions ? 'shrink_width' then (dimensions->>'shrink_width')::numeric else b.shrink_width end
  where b.lot_no = upper(trim(lot)) and b.id = (payload->>'batch_id')::uuid;
  if not found then raise exception 'Bale not found'; end if;
  return next_revision;
end $$;

revoke execute on function public.add_measured_cut(text,integer,jsonb,jsonb) from public, anon;
grant execute on function public.add_measured_cut(text,integer,jsonb,jsonb) to authenticated;

commit;
