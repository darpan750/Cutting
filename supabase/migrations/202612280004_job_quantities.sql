begin;
do $migration$
declare
 writer text:=pg_get_functiondef('public.save_job_card(text,integer,jsonb,text)'::regprocedure);
begin
 writer:=replace(writer,$a$'inward_on','washer','rate'$a$,$b$'inward_on','washer','inward_pieces','samples','rate'$b$);
 writer:=replace(writer,'if exists (select 1 from jsonb_each(card) f',
 $check$if coalesce(card->>'inward_pieces','') !~ '^[0-9]{0,9}$' or coalesce(card->>'samples','') !~ '^[0-9]{0,9}$' then
  raise exception 'Enter non-negative whole pieces up to 999999999';
 end if;
 if exists (select 1 from jsonb_each(card) f$check$);
 if strpos(writer,$b$'washer','inward_pieces','samples','rate'$b$)=0 or strpos(writer,'Enter non-negative whole pieces')=0 then
  raise exception 'Unexpected job card version';
 end if;
 execute writer;
end $migration$;
commit;
