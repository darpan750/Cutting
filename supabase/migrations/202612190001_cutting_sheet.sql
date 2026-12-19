begin;

alter table public.lots
  add column sheet_size_ids integer[],
  add column lay_multiplier integer check (lay_multiplier between 1 and 100);

alter table public.fabric_batches
  add column p_count integer check (p_count between 0 and 100000000),
  add column sample_metres numeric(12,3) not null default 0 check (sample_metres between 0 and 100000000),
  add column other_metres numeric(12,3) not null default 0 check (other_metres between 0 and 100000000);

-- Keep the existing single-record writer (and old clients) working. The same
-- lot lock and revision checks cover changes to the additional roll fields.
create function public.edit_roll(lot text, expected integer, payload jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  revision integer;
begin
  revision := public.change_lot(lot,expected,'batch','update',payload);
  update public.fabric_batches set p_count = (payload->>'p_count')::integer,
    sample_metres = (payload->>'sample_metres')::numeric, other_metres = (payload->>'other_metres')::numeric
    where lot_no = upper(trim(lot)) and id = (payload->>'id')::uuid;
  return revision;
end $$;

-- One request per new worksheet. A duplicate, inactive size or invalid last
-- line rolls back the entire lot, including new catalogue sizes and audit rows.
create function public.save_cutting_sheet(sheet jsonb)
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
    insert into public.fabric_batches(lot_no,colour_id,batch_no,metres,p_count,sample_metres,other_metres)
      values(lot_key,shade,bale,(line->>'metres')::numeric,(line->>'p')::integer,
        (line->>'sample')::numeric,(line->>'other')::numeric) returning id into batch;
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

revoke execute on function public.save_cutting_sheet(jsonb), public.edit_roll(text,integer,jsonb) from public, anon, authenticated;
grant execute on function public.save_cutting_sheet(jsonb), public.edit_roll(text,integer,jsonb) to authenticated;

commit;
