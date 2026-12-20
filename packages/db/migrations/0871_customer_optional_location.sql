-- SP-0384: submitting a customer does not depend on a location reading.
-- Keep explicit unsubmitted drafts and every approval/rejection/activity state.
create or replace view customer_lifecycle as
select o.id,
  case
    when o.enrolment_status='rejected' then 'not_approved'
    when o.status='prospect' or o.enrolment_status='provisional' then
      case when p.approval_requested=false then 'draft' else 'prospect' end
    else o.status
  end as customer_state
from outlets o left join customer_profiles p on p.outlet_id=o.id and p.deleted_at is null
where o.deleted_at is null;
