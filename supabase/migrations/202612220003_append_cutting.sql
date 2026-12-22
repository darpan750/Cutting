begin;

-- Append only new rows. The existing writer takes the lot lock, checks role,
-- archive state and revision and enforces the closed-lot rule for every save.
create function public.append_cutting_sheet(sheet jsonb, expected integer)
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
  roll_width numeric;
  pos integer;
  roll_key uuid;
begin
  if public.my_role() is null or public.my_role() = 'viewer' then
    raise exception 'Your role cannot create a cutting' using errcode = '42501';
  end if;
  if pg_column_size(sheet) > 2000000 or jsonb_typeof(sheet->'sizes') is distinct from 'array'
     or jsonb_typeof(sheet->'rolls') is distinct from 'array' or jsonb_typeof(sheet->'cuts') is distinct from 'array'
     or jsonb_array_length(sheet->'sizes') not between 1 and 250
     or jsonb_array_length(sheet->'rolls') + jsonb_array_length(sheet->'cuts') < 1 then
    raise exception 'Add fabric rolls or cutting entries';
  end if;
  if (sheet->>'shrink_length')::numeric not between 0 and 100
     or (sheet->>'shrink_width')::numeric not between 0 and 100 then
    raise exception 'Check shrinkage percentages';
  end if;

  revision := public.change_lot(lot_key,expected,'lot','update','{}'::jsonb);
  select coalesce(sheet_size_ids,'{}') into column_order from public.lots where lot_no=lot_key;
  if jsonb_array_length(sheet->'rolls') > 0 then
    select id into shade from public.fabric_colours
      where lot_no=lot_key and id=(sheet->>'fabric_id')::uuid;
    if shade is null then raise exception 'Select a fabric from this lot'; end if;
  end if;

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
      raise exception 'Choose an active size';
    end if;
    size_ids := size_ids || jsonb_build_object(lower(label_value),size_key);
    if not size_key = any(column_order) then column_order := array_append(column_order,size_key); end if;
  end loop;

  update public.lots set sheet_size_ids = column_order,
    lay_multiplier = coalesce(lay_multiplier,(sheet->>'multiplier')::integer)
    where lot_no=lot_key;

  for line in select value from jsonb_array_elements(sheet->'rolls') loop
    bale := trim(line->>'bale');
    roll_key := (line->>'key')::uuid;
    if roll_key is null or roll_ids ? roll_key::text or (line->>'metres')::numeric <= 0
      or (line->>'p')::integer not between 1 and 250
      or exists (select 1 from public.fabric_batches where lot_no=lot_key and
        (lower(batch_no)=lower(bale) or id=roll_key)) then
      raise exception 'Each bale needs a unique number and positive metres';
    end if;
    roll_width := case when line ? 'width_inches' then (line->>'width_inches')::numeric
                       else (sheet->>'width_inches')::numeric end;
    if roll_width not between 0.01 and 9999 or roll_width <> round(roll_width,2) then
      raise exception 'Check layer width for bale %',bale;
    end if;
    insert into public.fabric_batches(lot_no,colour_id,batch_no,metres,p_count,sample_metres,other_metres,
      width_inches,shrink_length,shrink_width)
      values(lot_key,shade,bale,(line->>'metres')::numeric,(line->>'p')::integer,
        (line->>'sample')::numeric,(line->>'other')::numeric,
        roll_width,(sheet->>'shrink_length')::numeric,
        (sheet->>'shrink_width')::numeric) returning id into batch;
    roll_ids := roll_ids || jsonb_build_object(roll_key::text,batch);
  end loop;

  select count(*) into pos from public.cuts where lot_no=lot_key;
  for line in select value from jsonb_array_elements(sheet->'cuts') loop
    pos := pos + 1;
    roll_key := (line->>'roll')::uuid;
    batch := coalesce((roll_ids->>roll_key::text)::uuid,
      (select id from public.fabric_batches where lot_no=lot_key and id=roll_key));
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
      'batch_id',batch,'cut_on',sheet->>'cutting_date','reference',
      (case when line->>'reference' like 'Balance %' then 'Balance ' else 'Cut ' end)||pos,'method','actual',
      'layers',line->'layers','marker_metres',line->'marker_metres','main_used',line->'main_used',
      'balance_used',line->'balance_used','waste_metres',0,'remarks',line->>'remarks','quantities',amounts));
  end loop;
  return lot_key;
end $$;


revoke execute on function public.append_cutting_sheet(jsonb,integer) from public, anon;
grant execute on function public.append_cutting_sheet(jsonb,integer) to authenticated;

-- Sort every digit run as a number before pagination. The full lot number
-- breaks ties between differently padded numbers, independently of edit time.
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
    select matching.*, array(
      select case when token[1] ~ '^[0-9]' then lpad(token[1],60,'0') else token[1] end
      from regexp_matches(matching.lot_no,'([0-9]+|[^0-9]+)','g') with ordinality as tokens(token,idx)
      order by idx
    ) as sort_parts from matching order by sort_parts,lot_no limit 25
      offset (greatest(0,least(coalesce(page_number,0),1000000))::bigint * 25)
  )
  select jsonb_build_object('count',(select count(*) from matching),'rows',coalesce((
    select jsonb_agg((to_jsonb(page) - 'sort_parts') || jsonb_build_object('fabrics',(
      select string_agg(f.name,', ' order by f.name) from public.fabric_colours f where f.lot_no=page.lot_no
    ),'pieces',coalesce((select sum(pieces::bigint + balance_pieces)
      from public.cut_quantities quantity where quantity.lot_no = page.lot_no),0)) order by page.sort_parts,page.lot_no)
    from page
  ),'[]'))
$$;

notify pgrst, 'reload schema';
commit;
