-- SP-0377: route configuration edits and version retirement need their own
-- shared-index entries, not only a semantic event on the replacement row.
-- Retain existing evidence. Only future changes use this allowlisted capture.
create function audit_configuration_facts(r jsonb) returns jsonb language sql immutable as $$
  select (fiscal_audit_facts(r) - 'actor_profile_id') || coalesce(jsonb_object_agg(key,value),'{}')
  from jsonb_each(r) where key=any(array[
    'asset_tag','model','mdm_status','assigned_profile_id','channel_profile',
    'outlet_class','channel_code','app','radius_meters','max_accuracy_meters',
    'max_fix_age_ms','min_dwell_ms'
  ]);
$$;
create function audit_capture_configuration_change() returns trigger language plpgsql as $$
declare b jsonb; a jsonb; prior jsonb; r jsonb; actor_row jsonb;
begin
  if tg_op<>'INSERT' then prior=to_jsonb(old); b=audit_configuration_facts(prior); end if;
  if tg_op<>'DELETE' then a=audit_configuration_facts(to_jsonb(new)); end if;
  r=case when tg_op='DELETE' then prior else to_jsonb(new) end;
  -- A recorded publisher identifies INSERT only. Later changes require the
  -- current transaction's author, never the old version's original publisher.
  actor_row=case when tg_op='INSERT' then
    r || jsonb_build_object('actor_subject',coalesce(r->>'actor_subject',r->>'published_by'))
    else r end;
  insert into fiscal_audit_events(table_name,row_id,action,actor_subject,before_facts,after_facts)
  values(tg_table_name,r->>'id',tg_op,audit_change_actor(actor_row,prior,tg_op),b,a);
  return coalesce(new,old);
end; $$;

do $$ declare t text; old_capture record; begin
  foreach t in array array[
    'fleet_asset_versions','integrity_policy_versions','identity_providers',
    'call_flow_definitions','call_flow_policies','no_order_reasons','call_flow_channel_bindings'
  ] loop
    if to_regclass(t) is null then raise exception 'Missing audit authority: %',t; end if;
    -- Replace only the existing fiscal capture, not version/content guards or
    -- independently authored business history; one index row per source change.
    for old_capture in select tgname from pg_trigger where tgrelid=to_regclass(t)
      and not tgisinternal and tgfoid='fiscal_capture_change()'::regprocedure loop
      execute format('drop trigger %I on %I',old_capture.tgname,t);
    end loop;
    execute format('create trigger audit_capture_configuration after insert or update or delete on %I for each row execute function audit_capture_configuration_change()',t);
  end loop;
end; $$;
