-- SP-0244: saving a draft and requesting approval are different transitions.
-- Existing complete waiting records retain their place in the review queue.
alter table customer_profiles add column approval_requested boolean not null default true;
update customer_profiles p set approval_requested=false
from outlets o where o.id=p.outlet_id and p.deleted_at is null
  and p.completeness='draft'
  and (o.status='prospect' or o.enrolment_status='provisional');
