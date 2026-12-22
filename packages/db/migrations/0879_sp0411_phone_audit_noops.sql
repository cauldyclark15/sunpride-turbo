-- SP-0411: phone contact/build reports do not change the recorded audit facts.
-- Leave other authorities and explicit phone/custody events unchanged. Existing
-- audit records remain append-only; the phone report hides their no-change rows.
create or replace function audit_capture_master_change() returns trigger language plpgsql as $$
declare b jsonb; a jsonb; prior jsonb; r jsonb; ref text := ''; key text;
begin
  if tg_op<>'INSERT' then prior=to_jsonb(old); b=fiscal_audit_facts(prior); end if;
  if tg_op<>'DELETE' then a=fiscal_audit_facts(to_jsonb(new)); end if;
  if tg_table_name='registered_devices' and tg_op='UPDATE' and b is not distinct from a then
    return new;
  end if;
  r=case when tg_op='DELETE' then prior else to_jsonb(new) end;
  foreach key in array tg_argv loop ref=concat_ws(':',nullif(ref,''),r->>key); end loop;
  insert into fiscal_audit_events(table_name,row_id,action,actor_subject,before_facts,after_facts)
  values(tg_table_name,ref,tg_op,audit_change_actor(r,prior,tg_op),b,a);
  return coalesce(new,old);
end; $$;
