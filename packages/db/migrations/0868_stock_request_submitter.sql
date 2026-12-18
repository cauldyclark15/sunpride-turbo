-- SP-0374: keep the actual submitter so approval remains independent of preparation.
alter table truck_weeks add column request_submission jsonb;

-- Recover only recorded submissions; never assume the creator was the submitter.
with latest as (
  select distinct on (entity_id) entity_id,subject,created_at
  from audit_logs where entity_type='truck_week' and action='stock_request.submit'
  order by entity_id,created_at desc,id desc
), carried as (
  update truck_weeks w set request_submission=jsonb_build_object(
    'profileId',p.id,'name',p.name,'at',(extract(epoch from a.created_at)*1000)::bigint)
  from latest a join profiles p on p.auth_subject=a.subject
  where w.id::text=a.entity_id and w.request_status='submitted'
    and w.request_submission is null
  returning w.id,w.request_submission
)
insert into audit_logs(subject,action,entity_type,entity_id,details)
select p.auth_subject,'stock_request.submitter_imported','truck_week',c.id,
  jsonb_build_object('submission',c.request_submission,'source','recorded submission')::text
from carried c join profiles p on p.id::text=c.request_submission->>'profileId';
