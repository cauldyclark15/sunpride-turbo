-- SP-0377: keep the specialized histories, but make audit_logs the shared index.
-- No historical rows are backfilled: their original actor cannot be reconstructed.
create function audit_index_fiscal_change() returns trigger language plpgsql as $$
begin
  insert into audit_logs(subject,action,entity_type,entity_id,details,created_at)
  values(new.actor_subject,'data.' || lower(new.action),new.table_name,new.row_id,
    jsonb_build_object('fiscalAuditId',new.id,'before',new.before_facts,'after',new.after_facts)::text,new.created_at);
  return new;
end; $$;
create trigger audit_index_fiscal_change after insert on fiscal_audit_events
  for each row execute function audit_index_fiscal_change();

-- Preserve the operation-keyed trip history; do not copy its arbitrary details
-- (which may include evidence, device credentials or approval codes).
create function audit_index_van_change() returns trigger language plpgsql as $$
declare actor text;
begin
  select auth_subject into actor from profiles where id=new.actor_profile_id;
  insert into audit_logs(subject,action,entity_type,entity_id,details,created_at)
  values(coalesce(actor,'system:unattributed'),new.kind,'van',new.entity_id,
    jsonb_build_object('vanAuditId',new.id,'tripId',new.trip_id)::text,new.created_at);
  return new;
end; $$;
create trigger audit_index_van_change after insert on van_audit_events
  for each row execute function audit_index_van_change();

-- Tables added after the original fiscal capture list were not all covered.
-- Use the same allowlisted facts, not raw customer, location, photo or auth data.
-- Pass every primary-key column so compound keys cannot collapse to "unknown".
create function audit_capture_master_change() returns trigger language plpgsql as $$
declare b jsonb; a jsonb; r jsonb; actor text; ref text := ''; key text;
begin
  if tg_op<>'INSERT' then b=fiscal_audit_facts(to_jsonb(old)); end if;
  if tg_op<>'DELETE' then a=fiscal_audit_facts(to_jsonb(new)); end if;
  r=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
  foreach key in array tg_argv loop
    ref=concat_ws(':',nullif(ref,''),r->>key);
  end loop;
  actor=coalesce(nullif(current_setting('sunpride.actor',true),''),
    r->>'updated_by',r->>'actor_subject');
  if actor is null then
    select auth_subject into actor from profiles where id::text=coalesce(
      r->>'actor_profile_id',r->>'submitted_by',r->>'recorded_by',
      case when tg_op='INSERT' then r->>'created_by' end);
  end if;
  insert into fiscal_audit_events(table_name,row_id,action,actor_subject,before_facts,after_facts)
  values(tg_table_name,ref,tg_op,coalesce(actor,'system:unattributed'),b,a);
  return coalesce(new,old);
end; $$;

do $$ declare t text; keys text; begin
  foreach t in array array[
    'org_unit_types','org_unit_parent_edges','position_standards','profiles',
    'employee_assignments','teams','team_memberships','team_versions',
    'territories','territory_ownerships','territory_salespeople','territory_coverage',
    'routes','route_territories','route_salespeople','territory_change_reasons',
    'customer_profiles','customer_ship_tos','customer_reference_values','customer_groups',
    'outlet_assignments','outlet_customer_links','outlet_pins','outlet_contacts',
    'outlet_class_decisions','outlet_survivors','outlet_code_settings',
    'master_definitions','master_versions','master_channel_aliases',
    'ph_regions','ph_provinces','ph_municipalities','ph_barangays','ph_postal_codes',
    'product_selling_uoms','product_barcodes','product_inventory_policies','product_catalogue_versions',
    'inventory_locations','inventory_reason_codes','price_conditions',
    'registered_devices','device_controls','device_handovers','field_master_changes',
    'vehicles','van_rosters','van_policy_versions','van_trips','van_approval_codes',
    'van_stock_count_lines','van_reconciliation_changes','van_reconciliation_decisions',
    'van_trip_observations','van_observation_decisions',
    'truck_weeks','truck_week_lines','truck_week_trips','truck_week_report_events',
    'field_cash_remittances'
  ] loop
    -- A missing authority is a migration failure, not silently skipped coverage.
    if to_regclass(t) is null then raise exception 'Missing audit authority: %',t; end if;
    if not exists(select 1 from pg_trigger where tgrelid=to_regclass(t)
      and tgfoid='fiscal_capture_change()'::regprocedure and not tgisinternal) then
      select string_agg(quote_literal(a.attname),',' order by k.ordinality) into keys
      from pg_index i cross join lateral unnest(i.indkey) with ordinality k(attnum,ordinality)
      join pg_attribute a on a.attrelid=i.indrelid and a.attnum=k.attnum
      where i.indrelid=to_regclass(t) and i.indisprimary;
      if keys is null then raise exception 'Missing audit identity: %',t; end if;
      execute format('create trigger audit_capture_master after insert or update or delete on %I for each row execute function audit_capture_master_change(%s)',t,keys);
    end if;
  end loop;
end; $$;

-- Row immutability triggers do not fire on TRUNCATE.
create function audit_refuse_truncate() returns trigger language plpgsql as $$
begin raise exception 'Audit is append-only'; end; $$;
create trigger audit_logs_no_truncate before truncate on audit_logs
  for each statement execute function audit_refuse_truncate();
create trigger fiscal_audit_no_truncate before truncate on fiscal_audit_events
  for each statement execute function audit_refuse_truncate();
create trigger van_audit_no_truncate before truncate on van_audit_events
  for each statement execute function audit_refuse_truncate();
