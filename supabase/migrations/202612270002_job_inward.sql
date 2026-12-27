begin;
-- Keep the existing outward date key and private admin-only writer.
do $migration$
declare
  writer text := pg_get_functiondef('public.save_job_card(text,integer,jsonb,text)'::regprocedure);
begin
  writer := replace(writer,$old$'worker','issued_on','rate'$old$,$new$'worker','issued_on','inward_on','washer','rate'$new$);
  writer := replace(writer,'if exists (select 1 from jsonb_each(card) f',
    $dates$if nullif(card->>'inward_on','')::date < (card->>'issued_on')::date then
      raise exception 'Inward date cannot precede outward date';
    end if;
    if exists (select 1 from jsonb_each(card) f$dates$);
  if strpos(writer,$new$'issued_on','inward_on','washer','rate'$new$)=0 or strpos(writer,'Inward date cannot precede')=0 then
    raise exception 'Unexpected job card function version';
  end if;
  execute writer;
end $migration$;
notify pgrst,'reload schema';
commit;
