-- SP-0377: keep audit attribution on the current transaction, not a stale row editor.
create function audit_change_actor(r jsonb, prior jsonb, operation text) returns text language plpgsql stable as $$
declare actor text; candidate text;
begin
  actor=nullif(current_setting('sunpride.actor',true),'');
  if actor is not null then return actor; end if;
  if operation='INSERT' then
    actor=coalesce(r->>'updated_by',r->>'actor_subject');
    candidate=coalesce(r->>'actor_profile_id',r->>'requester_id',r->>'submitted_by',
      r->>'recorded_by',r->>'requested_by',r->>'entered_by',r->>'created_by');
    if actor is not null then return actor; end if;
    if candidate ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select auth_subject into actor from profiles where id=candidate::uuid;
    end if;
    return coalesce(actor,candidate,'system:unattributed');
  end if;
  if operation='UPDATE' then
    if r->>'updated_by' is distinct from prior->>'updated_by' then actor=r->>'updated_by'; end if;
    if actor is null and r->>'actor_subject' is distinct from prior->>'actor_subject' then actor=r->>'actor_subject'; end if;
  end if;
  return coalesce(actor,'system:unattributed');
end; $$;

create or replace function fiscal_capture_change() returns trigger language plpgsql as $$
declare b jsonb; a jsonb; prior jsonb; r jsonb;
begin
  if tg_op<>'INSERT' then prior=to_jsonb(old); b=fiscal_audit_facts(prior); end if;
  if tg_op<>'DELETE' then a=fiscal_audit_facts(to_jsonb(new)); end if;
  r=case when tg_op='DELETE' then prior else to_jsonb(new) end;
  insert into fiscal_audit_events(table_name,row_id,action,actor_subject,before_facts,after_facts)
  values(tg_table_name,coalesce(a->>'id',b->>'id','unknown'),tg_op,audit_change_actor(r,prior,tg_op),b,a);
  return coalesce(new,old);
end; $$;

create or replace function audit_capture_master_change() returns trigger language plpgsql as $$
declare b jsonb; a jsonb; prior jsonb; r jsonb; ref text := ''; key text;
begin
  if tg_op<>'INSERT' then prior=to_jsonb(old); b=fiscal_audit_facts(prior); end if;
  if tg_op<>'DELETE' then a=fiscal_audit_facts(to_jsonb(new)); end if;
  r=case when tg_op='DELETE' then prior else to_jsonb(new) end;
  foreach key in array tg_argv loop ref=concat_ws(':',nullif(ref,''),r->>key); end loop;
  insert into fiscal_audit_events(table_name,row_id,action,actor_subject,before_facts,after_facts)
  values(tg_table_name,ref,tg_op,audit_change_actor(r,prior,tg_op),b,a);
  return coalesce(new,old);
end; $$;
