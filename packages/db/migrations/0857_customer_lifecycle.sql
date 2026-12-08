-- SP-0300: reconcile presentation without rewriting approvals, inactivity, captures or receipts.
-- Legacy rejected rows retain their internal inactive status for old clients, but are never
-- presented as inactive customers. A submitted record without a usable pin remains a draft.
create view customer_lifecycle as
select o.id,
  case
    when o.enrolment_status='rejected' then 'not_approved'
    when o.status='prospect' or o.enrolment_status='provisional' then
      case when p.approval_requested=false or not exists (
        select 1 from outlet_pins pin where pin.outlet_id=o.id and pin.deleted_at is null
          and pin.status in ('pending','verified') and pin.effective_from<=statement_timestamp()
          and (pin.effective_to is null or pin.effective_to>statement_timestamp())
      ) then 'draft' else 'prospect' end
    else o.status
  end as customer_state
from outlets o left join customer_profiles p on p.outlet_id=o.id and p.deleted_at is null
where o.deleted_at is null;
