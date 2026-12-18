-- SP-0377: loading policies and later master seams found during the audit sweep.
-- The application already records some semantic events, but raw state changes
-- must still enter the shared append-only index in the same transaction.
-- Quantities, state and signed revision references are safe audit facts. Keep the
-- original allowlist; never include arbitrary facts/data/payload or auth fields.
create or replace function fiscal_audit_facts(row_data jsonb) returns jsonb language sql immutable as $$
 select coalesce(jsonb_object_agg(key,value),'{}') from jsonb_each(row_data) where key=any(array[
 'id','code','name','status','active','role','org_unit_id','channel','classification',
 'unit_price_centavos','total_centavos','discount_centavos','amount_centavos','amount_minor',
 'effective_from','effective_to','reason','reason_code','method','kind','variance_centavos',
 'expected_centavos','declared_centavos','quantity_base','unit_price_minor','total_minor',
 'source','source_type','source_id','sale_id','trip_id','product_id','price_list_id',
 'first_serial','last_serial','next_allocate','next_issue','registration_id','permit_reference',
 'evidence_reference','document_type','min_centavos','max_centavos','self_limit_centavos','approver_roles','offline_allowed',
 'entity_name','branch_name','tin','address','tax_basis_points','device_id','filed_at','acknowledged_at',
 'application_reference','document_id','request_id','actor_profile_id','decision','label','reference_label','enabled',
 'state','min_base','expected_base','actual_base','approved_base','counted_base','variance_base',
 'version','revision','content_hash','master_id','outlet_id','settlement_id','change_id','count_id',
 'base_uom_id','uom_id','numerator','denominator','quantity_scale','tracking_mode','allocation_policy'
 ]);
$$;

do $$ declare t text; keys text; begin
  foreach t in array array[
    'van_must_carry','van_trip_loads','van_trip_load_lines',
    'van_planned_loads','van_planned_load_lines','van_load_counts',
    'availability_releases','outlet_credit_terms'
  ] loop
    if to_regclass(t) is null then raise exception 'Missing audit authority: %',t; end if;
    select string_agg(quote_literal(a.attname),',' order by k.ordinality) into keys
    from pg_index i cross join lateral unnest(i.indkey) with ordinality k(attnum,ordinality)
    join pg_attribute a on a.attrelid=i.indrelid and a.attnum=k.attnum
    where i.indrelid=to_regclass(t) and i.indisprimary;
    if keys is null then raise exception 'Missing audit identity: %',t; end if;
    execute format('create trigger audit_capture_master after insert or update or delete on %I for each row execute function audit_capture_master_change(%s)',t,keys);
  end loop;
end; $$;
