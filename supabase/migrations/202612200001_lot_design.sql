begin;

alter table public.lots
  add column repeat_lot_no text not null default ''
    check (length(repeat_lot_no) <= 60 and repeat_lot_no <> lot_no),
  add column design_photo_id uuid;

-- Only the photo version goes into search results, realtime and audit records.
create table public.lot_photos (
  lot_no text primary key references public.lots(lot_no),
  jpeg bytea not null check (octet_length(jpeg) between 4 and 262144
    and substring(jpeg from 1 for 3) = decode('ffd8ff','hex')
    and substring(jpeg from octet_length(jpeg)-1) = decode('ffd9','hex'))
);
alter table public.lot_photos enable row level security;
revoke all on public.lot_photos from public, anon, authenticated;
grant select on public.lot_photos to authenticated;
create policy photo_read on public.lot_photos for select to authenticated
  using (exists (select 1 from public.lots l where l.lot_no = lot_photos.lot_no));

create function public.design_photo(lot text, photo_id uuid) returns text
language sql stable security invoker set search_path = '' as $$
  select replace(encode(p.jpeg,'base64'),chr(10),'')
  from public.lot_photos p join public.lots l using (lot_no)
  where p.lot_no = lot and l.design_photo_id = photo_id
$$;

-- Only the two authorized writers below call this after locking the lot.
-- An omitted image keeps the current one. An explicit null removes it.
create function cutting_private.write_design(lot_key text, data jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  ref text := upper(trim(coalesce(data->>'repeat_lot_no','')));
  photo text := data->>'design_photo';
  version_id uuid;
begin
  if ref = lot_key or length(ref) > 60 then
    raise exception 'Enter a different repeat lot number of up to 60 characters';
  end if;
  if data ? 'design_photo' then
    if photo is null then
      delete from public.lot_photos where lot_no = lot_key;
    else
      if length(photo) > 349528 or left(photo,4) <> '/9j/' then
        raise exception 'Choose a JPEG design photo up to 256 KB';
      end if;
      version_id := gen_random_uuid();
      insert into public.lot_photos(lot_no,jpeg) values(lot_key,decode(photo,'base64'))
        on conflict (lot_no) do update set jpeg = excluded.jpeg;
    end if;
  end if;
  update public.lots set
    repeat_lot_no = case when data ? 'repeat_lot_no' then ref else repeat_lot_no end,
    design_photo_id = case when data ? 'design_photo' then version_id else design_photo_id end
  where lot_no = lot_key and (data ? 'design_photo' or (data ? 'repeat_lot_no' and repeat_lot_no <> ref));
end $$;
revoke execute on function cutting_private.write_design(text,jsonb) from public, anon, authenticated;

create function public.save_cutting_design(sheet jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare
  lot_key text;
begin
  lot_key := public.save_cutting_sheet(sheet - 'design_photo' - 'repeat_lot_no');
  perform cutting_private.write_design(lot_key,sheet);
  return lot_key;
end $$;

create function public.save_lot_details(lot text, expected integer, payload jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  revision integer;
begin
  revision := public.change_lot(lot,expected,'lot',
    case when expected is null then 'create' else 'update' end,
    payload - 'design_photo' - 'repeat_lot_no');
  perform cutting_private.write_design(upper(trim(lot)),payload);
  return revision;
end $$;

revoke execute on function public.design_photo(text,uuid), public.save_cutting_design(jsonb),
  public.save_lot_details(text,integer,jsonb) from public, anon, authenticated;
grant execute on function public.design_photo(text,uuid), public.save_cutting_design(jsonb),
  public.save_lot_details(text,integer,jsonb) to authenticated;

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
          and strpos(lower(shade.name),lower(trim(colour))) > 0
      ))
      and (nullif(trim(term),'') is null or
        strpos(lower(concat_ws(' ', record.lot_no,record.repeat_lot_no,record.cutting_date,record.order_no,record.style_no)),lower(trim(term))) > 0
        or exists (select 1 from public.fabric_batches batch where batch.lot_no = record.lot_no
          and strpos(lower(concat_ws(' ',batch.batch_no,batch.barcode)),lower(trim(term))) > 0)
        or exists (select 1 from public.fabric_colours shade where shade.lot_no = record.lot_no
          and strpos(lower(shade.name),lower(trim(term))) > 0)
        or exists (select 1 from public.cuts cut where cut.lot_no = record.lot_no
          and strpos(cut.cut_on::text,trim(term)) > 0))
  ), page as (
    select * from matching order by updated_at desc, lot_no limit 25
      offset (greatest(0,least(coalesce(page_number,0),1000000))::bigint * 25)
  )
  select jsonb_build_object('count',(select count(*) from matching),'rows',coalesce((
    select jsonb_agg(to_jsonb(page) || jsonb_build_object('pieces',coalesce((select sum(pieces::bigint + balance_pieces)
      from public.cut_quantities quantity where quantity.lot_no = page.lot_no),0)) order by page.updated_at desc,page.lot_no)
    from page
  ),'[]'))
$$;

notify pgrst, 'reload schema';
commit;
