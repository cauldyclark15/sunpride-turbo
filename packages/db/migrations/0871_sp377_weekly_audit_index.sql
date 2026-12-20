-- SP-0377: cover the loading and signed-week authorities added after the first sweep.
-- Semantic truckweek events remain; these rows additionally index each persisted change.
-- Store only safe quantities, state and references, never signature strokes or full facts.
create function audit_weekly_facts(r jsonb) returns jsonb language sql immutable as $$
  select fiscal_audit_facts(r) || coalesce(jsonb_object_agg(key,value),'{}')
  from jsonb_each(r) where key=any(array[
    'organization_id','week_id','check_id','remittance_id','series_scope',
    'loaded_base','movement_id','number','closed_at','basis_hash','content_hash'
  ]);
$$;
create function audit_capture_weekly_change() returns trigger language plpgsql as $$
declare b jsonb; a jsonb; prior jsonb; r jsonb; actor_row jsonb; ref text := ''; key text;
begin
  if tg_op<>'INSERT' then prior=to_jsonb(old); b=audit_weekly_facts(prior); end if;
  if tg_op<>'DELETE' then a=audit_weekly_facts(to_jsonb(new)); end if;
  r=case when tg_op='DELETE' then prior else to_jsonb(new) end;
  foreach key in array tg_argv loop ref=concat_ws(':',nullif(ref,''),r->>key); end loop;
  -- Recorded INSERT authors are useful without context, but are never reused for later edits.
  actor_row=r || jsonb_build_object('actor_profile_id',coalesce(r->>'actor_profile_id',
    r->>'checker_id',r->>'manager_id',r->>'actor_id',r->>'approved_by',r->>'loaded_by'));
  insert into fiscal_audit_events(table_name,row_id,action,actor_subject,before_facts,after_facts)
  values(tg_table_name,ref,tg_op,audit_change_actor(actor_row,prior,tg_op),b,a);
  return coalesce(new,old);
end; $$;

do $$ declare t text; keys text; begin
  foreach t in array array[
    'stock_request_settings','truck_stock_reasons',
    'truck_week_loading','truck_week_loaded_lines','truck_week_checks',
    'truck_week_locks','truck_week_amendments','truck_week_remittances'
  ] loop
    if to_regclass(t) is null then raise exception 'Missing audit authority: %',t; end if;
    select string_agg(quote_literal(a.attname),',' order by k.ordinality) into keys
    from pg_index i cross join lateral unnest(i.indkey) with ordinality k(attnum,ordinality)
    join pg_attribute a on a.attrelid=i.indrelid and a.attnum=k.attnum
    where i.indrelid=to_regclass(t) and i.indisprimary;
    if keys is null then raise exception 'Missing audit identity: %',t; end if;
    execute format('create trigger audit_capture_weekly after insert or update or delete on %I for each row execute function audit_capture_weekly_change(%s)',t,keys);
  end loop;
end; $$;
