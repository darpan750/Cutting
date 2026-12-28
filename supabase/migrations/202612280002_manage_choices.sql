begin;
create function public.manage_worksheet_choice(category text, original text, replacement text)
returns void language plpgsql security definer set search_path='' as $$
declare
 defaults text[]:=case category
  when 'name' then array['LYCRA','NON LYCRA','LINEN']
  when 'fit' then array['STRAIGHT FIT','COMFORT FIT','WIDE LEG','SUPER WIDE LEG','BOOT CUT','BARREL FIT']
  when 'belt_type' then array['ROUND ELASTIC','3/4 ELASTIC','FIX BELT']
  when 'cutting_master' then array['DAULAT MASTER']
  when 'jobber' then array['FIROZ BHAI','VISHAL BHAI','SHARAD BHAI','NARESH BHAI','SANJAY BHAI','RANJAN BEN','AYODHYA']
 end;
 v text:=upper(trim(regexp_replace(replacement,'[[:space:]]+',' ','g')));
begin
 if public.my_role() is distinct from 'admin' then raise exception 'Admin access required' using errcode='42501'; end if;
 if defaults is null or original=any(defaults) then raise exception 'Only custom suggestions can be changed'; end if;
 if replacement is null then
  delete from public.worksheet_choices where field=category and label=original;
 else
  if length(v) not between 1 and (case when category='name' then 100 else 250 end) then raise exception 'Invalid dropdown value'; end if;
  if v=any(defaults) then raise exception 'This value already exists'; end if;
  update public.worksheet_choices set label=v where field=category and label=original;
 end if;
 if not found then raise exception 'This suggestion has already changed. Refresh and try again.' using errcode='40001'; end if;
 update public.book_settings set revision=revision+1 where id;
exception when unique_violation then raise exception 'This value already exists';
end $$;
revoke execute on function public.manage_worksheet_choice(text,text,text) from public,anon;
grant execute on function public.manage_worksheet_choice(text,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
