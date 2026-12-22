-- SP-0377: index the office-choice and live/test authorities added after the first audit sweep.
-- Preserve their specialized history; copy only classification and display facts, never full records.
-- No existing rows are backfilled or attributed to a guessed author.
create function audit_metadata_facts(r jsonb) returns jsonb language sql immutable as $$
  select (fiscal_audit_facts(r) - 'actor_profile_id') || coalesce(jsonb_object_agg(key,value),'{}')
  from jsonb_each(r) where key=any(array[
    'list','record_type','record_id','data_kind','before_kind','after_kind'
  ]);
$$;
create function audit_capture_metadata_change() returns trigger language plpgsql as $$
declare b jsonb; a jsonb; prior jsonb; r jsonb; actor_row jsonb; ref text := ''; key text;
begin
  if tg_op<>'INSERT' then prior=to_jsonb(old); b=audit_metadata_facts(prior); end if;
  if tg_op<>'DELETE' then a=audit_metadata_facts(to_jsonb(new)); end if;
  r=case when tg_op='DELETE' then prior else to_jsonb(new) end;
  foreach key in array tg_argv loop ref=concat_ws(':',nullif(ref,''),r->>key); end loop;
  actor_row=r || jsonb_build_object('actor_profile_id',coalesce(r->>'actor_profile_id',r->>'marked_by'));
  insert into fiscal_audit_events(table_name,row_id,action,actor_subject,before_facts,after_facts)
  values(tg_table_name,ref,tg_op,audit_change_actor(actor_row,prior,tg_op),b,a);
  return coalesce(new,old);
end; $$;

do $$ declare t text; keys text; begin
  foreach t in array array[
    'product_categories','form_choice_values','record_data_labels','record_data_label_events'
  ] loop
    if to_regclass(t) is null then raise exception 'Missing audit authority: %',t; end if;
    select string_agg(quote_literal(a.attname),',' order by k.ordinality) into keys
    from pg_index i cross join lateral unnest(i.indkey) with ordinality k(attnum,ordinality)
    join pg_attribute a on a.attrelid=i.indrelid and a.attnum=k.attnum
    where i.indrelid=to_regclass(t) and i.indisprimary;
    if keys is null then raise exception 'Missing audit identity: %',t; end if;
    execute format('create trigger audit_capture_metadata after insert or update or delete on %I for each row execute function audit_capture_metadata_change(%s)',t,keys);
  end loop;
end; $$;

create trigger record_data_label_events_immutable before update or delete on record_data_label_events
  for each row execute function fiscal_immutable();
create trigger record_data_label_events_no_truncate before truncate on record_data_label_events
  for each statement execute function audit_refuse_truncate();
