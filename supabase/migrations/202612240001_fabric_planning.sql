begin;

alter table public.lots add column size_groups jsonb not null default '[]';
alter table public.cuts add column mix jsonb not null default '{}',
  add column balance_rate numeric(12,3) check (balance_rate>0);

-- The primary batch FK covers one contributor. Protect the other sources too.
create function cutting_private.keep_mix_bales() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists(select from public.cuts where lot_no=old.lot_no and mix ? old.id::text) then
    raise exception 'Change the MIX split before removing this bale';
  end if;
  return old;
end $$;
create trigger keep_mix_bales before delete on public.fabric_batches
  for each row execute function cutting_private.keep_mix_bales();

-- Update the original lot in place. All children share its lock and revision.
-- Only explicit removals go through the admin-only delete path.
create function public.save_fabric_sheet(sheet jsonb, expected integer)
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
  split jsonb;
  source record;
  portion numeric;
  allocated numeric;
  rate numeric;
  leftovers bigint;
  prior_ids uuid[];
  group_ids integer[];
  assigned integer[] := '{}';
  plans jsonb := '[]';
  appending boolean := coalesce((sheet->>'append')::boolean,false);
begin
  if lot_key is null or jsonb_typeof(sheet->'groups') is distinct from 'array'
      or jsonb_typeof(sheet->'sizes') is distinct from 'array' or jsonb_typeof(sheet->'details') is distinct from 'object'
      or pg_column_size(sheet)>3000000 then raise exception 'Invalid lot edit'; end if;
  rev := public.save_lot_details(lot_key,expected,(sheet->'details') - 'status' - 'archived');
  if appending then
    select coalesce(jsonb_object_agg(id::text,id),'{}') into roll_map from public.fabric_batches where lot_no=lot_key;
    select coalesce(sheet_size_ids,'{}') into size_order from public.lots where lot_no=lot_key;
  end if;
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
    if not size_key=any(size_order) then size_order := array_append(size_order,size_key); end if;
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
  -- The lot lock above serializes additions, including legacy clients.
  select coalesce(array_agg(id),'{}') into prior_ids from public.cuts where lot_no=lot_key;
  for item in select value from jsonb_array_elements(sheet->'cuts') loop
    split := '{}';
    batch := (roll_map->>(item->>'roll'))::uuid;
    if item->>'roll'='MIX' then
      allocated := 0;
      for source in select * from jsonb_each_text(item->'mix') loop
        portion := coalesce(nullif(source.value,'')::numeric,0);
        if portion=0 then continue; end if;
        if not (roll_map ? source.key) or portion<0 or portion<>round(portion,3) then
          raise exception 'Invalid MIX bale or metres';
        end if;
        batch := (roll_map->>source.key)::uuid;
        split := split || jsonb_build_object(batch::text,portion);
        allocated := allocated+portion;
      end loop;
      select min(key)::uuid into batch from jsonb_each(split);
      if (select count(*) from jsonb_object_keys(split))<2 or
          allocated is distinct from (item->>'main_used')::numeric+(item->>'balance_used')::numeric+(item->>'waste_metres')::numeric then
        raise exception 'MIX must match the row fabric and use at least two bales';
      end if;
    end if;
    if batch is null then raise exception 'Choose a roll on every cutting entry'; end if;
    amounts := '[]';
    leftovers := 0;
    for q in select value from jsonb_array_elements(item->'quantities') loop
      size_key := (size_map->>lower(q->>'size'))::integer;
      if size_key is null then raise exception 'Unknown size'; end if;
      leftovers := leftovers+(q->>'balance_pieces')::integer;
      amounts := amounts || jsonb_build_object('size_id',size_key,'ratio',q->'ratio',
        'pieces',q->'pieces','balance_pieces',q->'balance_pieces');
    end loop;
    operation := case when item ? 'id' then 'update' else 'create' end;
    rate := (item->>'balance_rate')::numeric;
    if rate is not null and (rate<>round(rate,3) or leftovers<=0 or rate*leftovers is distinct from (item->>'balance_used')::numeric) then
      raise exception 'Check balance metres per piece';
    end if;
    rev := public.change_lot(lot_key,rev,'cut',operation,item || jsonb_build_object('quantities',amounts,'batch_id',batch));
    if operation='create' then
      select id into strict row_key from public.cuts where lot_no=lot_key and not id=any(prior_ids);
      prior_ids := array_append(prior_ids,row_key);
    else
      row_key := (item->>'id')::uuid;
    end if;
    update public.cuts set mix=split,balance_rate=rate where lot_no=lot_key and id=row_key;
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
  allocated := 0;
  for item in select value from jsonb_array_elements(sheet->'groups') loop
    group_ids := '{}';
    for label_value in select value from jsonb_array_elements_text(item->'sizes') loop
      select id into size_key from public.sizes where lower(label)=lower(label_value);
      if size_key is null or size_key=any(assigned) then raise exception 'Unknown or overlapping group size'; end if;
      group_ids := array_append(group_ids,size_key);
      assigned := array_append(assigned,size_key);
    end loop;
    portion := coalesce((item->>'metres')::numeric,0);
    if cardinality(group_ids)=0 or portion<=0 or portion<>round(portion,3) or length(item->>'name')>60 then
      raise exception 'Check group sizes and allocated metres';
    end if;
    allocated := allocated+portion;
    plans := plans || jsonb_build_object('name',trim(item->>'name'),'sizes',group_ids,'metres',portion);
  end loop;
  if allocated>(select coalesce(sum(metres),0) from public.fabric_batches where lot_no=lot_key) then
    raise exception 'Group metres exceed inward fabric';
  end if;
  update public.lots set size_groups=plans where lot_no=lot_key;
  return lot_key;
end $$;

revoke execute on function public.save_fabric_sheet(jsonb,integer) from public,anon;
grant execute on function public.save_fabric_sheet(jsonb,integer) to authenticated;

create function public.fabric_report(group_by text, start_on date, end_on date, lot_filter text, colour_filter text)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with visible as (
    select c.*,l.size_groups,
      case when c.mix <> '{}' and exists (
        select from public.fabric_batches other where other.lot_no=c.lot_no
        and c.mix ? other.id::text and other.colour_id<>b.colour_id
      ) then 'MIX' else f.name end as fabric_name,
      count(*) over(partition by c.lot_no) as full_count
    from public.cuts c join public.lots l using(lot_no)
      join public.fabric_batches b on b.id=c.batch_id
      join public.fabric_colours f on f.id=b.colour_id
    where not l.archived and (nullif(trim(lot_filter),'') is null or c.lot_no=upper(trim(lot_filter)))
  ), matched as (
    select * from visible where (start_on is null or cut_on>=start_on) and (end_on is null or cut_on<=end_on)
      and (nullif(trim(colour_filter),'') is null or lower(fabric_name)=lower(trim(colour_filter)))
  ), details as (
    select m.lot_no,case when count(*)=max(full_count) then (jsonb_agg(m.size_groups)->0) else null end as size_groups,
      (select jsonb_agg(jsonb_build_object('id',b.id,'batch_no',b.batch_no)) from public.fabric_batches b
        where b.lot_no=m.lot_no) as batches,
      jsonb_agg(jsonb_build_object('batch_id',m.batch_id,'mix',m.mix,'marker_metres',m.marker_metres,
        'layers',m.layers,'main_used',m.main_used,'balance_rate',m.balance_rate,'balance_used',m.balance_used,
        'quantities',coalesce((select jsonb_agg(jsonb_build_object('size_id',q.size_id,'pieces',q.pieces,
        'balance_pieces',q.balance_pieces)) from public.cut_quantities q where q.cut_id=m.id),'[]'))
        order by m.cut_on,m.reference,m.id) as cuts
    from matched m group by m.lot_no
  ), production as (
    select case group_by when 'lot' then cut.lot_no when 'date' then cut.cut_on::text
        when 'colour' then lower(cut.fabric_name) when 'size' then size.id::text else 'All production' end as group_key,
      case group_by when 'lot' then cut.lot_no when 'date' then cut.cut_on::text
        when 'colour' then cut.fabric_name when 'size' then size.label else 'All production' end as label,
      case when group_by = 'size' then size.position else 0 end as position,
      cut.id, quantity.pieces, quantity.balance_pieces
    from public.cut_quantities quantity join matched cut on cut.id=quantity.cut_id
      join public.sizes size on size.id=quantity.size_id
    where quantity.pieces+quantity.balance_pieces>0
  ), grouped as (
    select min(label) as label,min(position) as position,count(distinct id) as entries,
      sum(pieces::bigint) as main,sum(balance_pieces::bigint) as balance,sum(pieces::bigint + balance_pieces) as total
    from production group by group_key
  )
  select jsonb_build_object('details',coalesce((select jsonb_agg(details order by lot_no) from details),'[]'),
    'rows',coalesce((select jsonb_agg(to_jsonb(grouped) - 'position' order by position,label) from grouped),'[]'),
    'entries',count(distinct id),'main',coalesce(sum(pieces::bigint),0),'balance',coalesce(sum(balance_pieces::bigint),0),
    'total',coalesce(sum(pieces::bigint + balance_pieces),0)) from production
$$;
revoke execute on function public.fabric_report(text,date,date,text,text) from public,anon;
grant execute on function public.fabric_report(text,date,date,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
