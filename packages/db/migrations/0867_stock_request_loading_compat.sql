-- SP-0374: keep already approved loading requests visible to the encoder.
-- Retain their existing core/docnum transfer number; never reissue or retro-post stock.
with carried as (
  update truck_weeks w
  set request_status='approved',
      stock_transfer_number=l.number,
      request_approval=jsonb_build_object(
        'profileId',p.id,'name',p.name,
        'at',(extract(epoch from l.approved_at)*1000)::bigint),
      updated_at=now()
  from truck_week_loading l join profiles p on p.id=l.approved_by
  where w.id=l.week_id and w.request_status='draft'
    and w.stock_transfer_number is null and w.closed_report is null
  returning w.id,w.stock_transfer_number,w.request_approval
)
insert into audit_logs(subject,action,entity_type,entity_id,details)
select p.auth_subject,'stock_request.loading_imported','truck_week',c.id,
  jsonb_build_object('number',c.stock_transfer_number,'approval',c.request_approval,
    'source','existing loading approval')::text
from carried c join profiles p on p.id::text=c.request_approval->>'profileId';
