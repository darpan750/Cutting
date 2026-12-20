-- Place the smaller sizes before size 28 (position 10).
-- Keep existing IDs and respect inactive catalogue entries.
with changed as (
  insert into public.sizes (label, position)
  select n::text, (n - 12) / 2
  from generate_series(14, 26, 2) as sizes(n)
  on conflict (label) do update set position = excluded.position
  where public.sizes.active and public.sizes.position <> excluded.position
  returning id
)
update public.book_settings set revision = revision + 1
where id and exists (select 1 from changed);
